'use server';

import type { Prisma, TaskSchedule } from '@prisma/client';
import { tenantAuditAction, requireTenantFeature } from '../../../lib/authorization';
import { actionError, logServerError } from '../../../lib/action-errors';
import { isDatabaseDataMode } from '../../../lib/data-mode';
import { getActiveOrganizationId, getSession } from '../../../lib/tenant';
import { civilDate } from '../../../lib/civil-date';
import { serializable } from '../../../lib/transaction';
import { addTaskDays, operationalToday, nextTaskOccurrence, parseSchedule, parseTemplate, type TaskFrequency, type TemplateStep } from '../../../lib/task-template-plan';
import { generateScheduleOccurrence, generateTemplateTasks, scheduleAuthorCanWrite, validateTemplateTargets } from '../../../lib/task-template-service';
import { isTaskSchedulerEnabled } from '../../../lib/task-scheduler-config';

const requestIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function generateToday(tx: Prisma.TransactionClient, schedule: TaskSchedule, frequency: TaskFrequency, steps: TemplateStep[], today: Date) {
  if (schedule.paused || schedule.nextDate?.getTime() !== today.getTime()) return 0;
  const count = await generateScheduleOccurrence(tx, schedule, steps, today);
  await tx.taskSchedule.update({ where: { id: schedule.id }, data: {
    nextDate: nextTaskOccurrence(schedule.startDate, frequency, addTaskDays(today, 1), schedule.endDate),
  } });
  return count;
}

async function perform<T>(workspaceId: string, operation: (tx: Prisma.TransactionClient, organizationId: string, userId: string, audit: (action: string) => string) => Promise<T>, options?: { clientId?: string; recurring?: boolean }) {
  try {
    if (!isDatabaseDataMode) throw new Error('Modelos estão disponíveis no ambiente com banco.');
    const session = await getSession();
    if (!session) throw new Error('Entre na sua conta para continuar.');
    const organizationId = await getActiveOrganizationId(session);
    if (workspaceId !== organizationId) throw new Error('O espaço de trabalho mudou. Reabra o formulário.');
    const membership = await requireTenantFeature(organizationId, 'tasks', true);
    if (options?.recurring && membership.viaOperatorBypass) throw new Error('Um membro da organização precisa ativar a recorrência.');
    if (options?.clientId) await requireTenantFeature(organizationId, 'clients');
    const data = await serializable(tx => operation(tx, organizationId, session.user.id, action => tenantAuditAction(action, membership)));
    return { ok: true as const, data };
  } catch (error) {
    logServerError('tasks.templates.write', error);
    return { ok: false as const, error: actionError(error, 'Não foi possível salvar. Tente novamente.') };
  }
}

async function findTemplate(tx: Prisma.TransactionClient, organizationId: string, id: string) {
  const template = await tx.taskTemplate.findFirst({ where: { id, organizationId, archivedAt: null } });
  if (!template) throw new Error('Modelo indisponível neste espaço de trabalho.');
  return template;
}

export async function saveTaskTemplate(input: { workspaceId: string; id?: string; name: string; steps: TemplateStep[] }) {
  return perform(input.workspaceId, async (tx, organizationId, userId, audit) => {
    const data = parseTemplate(input);
    await validateTemplateTargets(tx, organizationId, data.steps);
    const template = input.id
      ? await tx.taskTemplate.update({ where: { id: input.id, organizationId, archivedAt: null }, data })
      : await tx.taskTemplate.create({ data: { ...data, organizationId } });
    await tx.auditLog.create({ data: { organizationId, userId, target: template.id, action: audit(input.id ? 'TASK_TEMPLATE_UPDATED' : 'TASK_TEMPLATE_CREATED') } });
    return template.id;
  });
}

export async function archiveTaskTemplate(workspaceId: string, id: string) {
  return perform(workspaceId, async (tx, organizationId, userId, audit) => {
    await findTemplate(tx, organizationId, id);
    await tx.taskTemplate.update({ where: { id, organizationId }, data: { archivedAt: new Date() } });
    await tx.taskSchedule.updateMany({
      where: { templateId: id, organizationId, nextDate: { not: null } },
      data: { paused: true, issue: 'O modelo foi arquivado.' },
    });
    await tx.auditLog.create({ data: { organizationId, userId, target: id, action: audit('TASK_TEMPLATE_ARCHIVED') } });
  });
}

export async function applyTaskTemplate(input: { workspaceId: string; templateId: string; clientId: string; date: string; requestId: string }) {
  return perform(input.workspaceId, async (tx, organizationId, userId, audit) => {
    if (!requestIdPattern.test(input.requestId)) throw new Error('Solicitação inválida. Abra o formulário novamente.');
    const template = await findTemplate(tx, organizationId, input.templateId);
    return generateTemplateTasks(tx, {
      organizationId, authorId: userId, templateId: template.id,
      key: `manual:${userId}:${template.id}:${input.requestId}`,
      clientId: input.clientId || null,
      steps: parseTemplate(template).steps,
      date: civilDate(input.date),
      auditAction: audit('TASK_CREATED'),
    });
  }, { clientId: input.clientId });
}

export async function saveTaskSchedule(input: { id?: string; requestId?: string; templateId: string; clientId: string; frequency: string; startDate: string; endDate: string; workspaceId: string }) {
  return perform(input.workspaceId, async (tx, organizationId, userId, audit) => {
    const template = await findTemplate(tx, organizationId, input.templateId);
    const data = parseSchedule(input);
    const today = operationalToday();
    if (!input.id && data.startDate < today) throw new Error('Escolha uma data inicial a partir de hoje.');
    const nextDate = nextTaskOccurrence(data.startDate, data.frequency, today, data.endDate);
    if (!nextDate) throw new Error('Escolha uma data final que inclua a próxima ocorrência.');
    const clientId = input.clientId || null;
    const { steps } = parseTemplate(template);
    await validateTemplateTargets(tx, organizationId, steps, clientId);
    const values = { ...data, nextDate, clientId, authorId: userId, issue: null };
    const pauseForSetup = !isTaskSchedulerEnabled() ? { paused: true } : {};
    const id = input.id ?? input.requestId;
    if (!id || (!input.id && !requestIdPattern.test(id))) throw new Error('Solicitação inválida. Abra o formulário novamente.');
    const where = { id, organizationId, templateId: template.id };
    if (!input.id) {
      const created = await tx.taskSchedule.createMany({ data: { ...values, ...where, ...pauseForSetup }, skipDuplicates: true });
      if (!created.count) {
        const existing = await tx.taskSchedule.findFirstOrThrow({ where: { ...where, authorId: userId }, select: { paused: true } });
        return { count: 0, paused: existing.paused };
      }
    }
    const schedule = input.id
      ? await tx.taskSchedule.update({ where, data: { ...values, ...pauseForSetup } })
      : await tx.taskSchedule.findUniqueOrThrow({ where });
    await tx.auditLog.create({ data: { organizationId, userId, target: id, action: audit(input.id ? 'TASK_SCHEDULE_UPDATED' : 'TASK_SCHEDULE_CREATED') } });
    return { count: await generateToday(tx, schedule, data.frequency, steps, today), paused: schedule.paused };
  }, { recurring: true, clientId: input.clientId });
}

export async function setTaskSchedulePaused(workspaceId: string, id: string, paused: boolean) {
  return perform(workspaceId, async (tx, organizationId, userId, audit) => {
    if (typeof paused !== 'boolean') throw new Error('Estado de recorrência inválido.');
    if (!paused && !isTaskSchedulerEnabled()) throw new Error('A geração automática está desativada neste ambiente.');
    const schedule = await tx.taskSchedule.findFirst({ where: { id, organizationId } });
    if (!schedule || !schedule.nextDate) throw new Error('Recorrência indisponível.');
    const template = await findTemplate(tx, organizationId, schedule.templateId);
    const { steps } = parseTemplate(template);
    if (!paused) {
      if (!await scheduleAuthorCanWrite(tx, { ...schedule, authorId: userId })) throw new Error('Seu acesso não permite retomar esta recorrência.');
      await validateTemplateTargets(tx, organizationId, steps, schedule.clientId);
    }
    const plan = parseSchedule({
      frequency: schedule.frequency,
      startDate: schedule.startDate.toISOString().slice(0, 10),
      endDate: schedule.endDate?.toISOString().slice(0, 10) ?? '',
    });
    const today = operationalToday();
    const nextDate = paused ? schedule.nextDate : nextTaskOccurrence(plan.startDate, plan.frequency, today, plan.endDate);
    const updated = await tx.taskSchedule.update({ where: { id, organizationId }, data: {
      paused: paused && !!nextDate, nextDate, issue: null, ...(paused ? {} : { authorId: userId }),
    } });
    await tx.auditLog.create({ data: { organizationId, userId, target: id, action: audit(paused ? 'TASK_SCHEDULE_PAUSED' : 'TASK_SCHEDULE_RESUMED') } });
    return { count: await generateToday(tx, updated, plan.frequency, steps, today), ended: !nextDate };
  }, { recurring: true });
}
