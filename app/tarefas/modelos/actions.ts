'use server';

import { createHash } from 'node:crypto';
import type { Prisma, TaskSchedule } from '@prisma/client';
import { tenantAuditAction, requireTenantFeature } from '../../../lib/authorization';
import { actionError, logServerError } from '../../../lib/action-errors';
import { isDatabaseDataMode } from '../../../lib/data-mode';
import { getActiveOrganizationId, getSession } from '../../../lib/tenant';
import { civilDate } from '../../../lib/civil-date';
import { serializable } from '../../../lib/transaction';
import { addTaskDays, operationalToday, nextTaskOccurrence, parseSchedule, parseTemplate, taskDay, type TaskFrequency, type TemplateStep } from '../../../lib/task-template-plan';
import { generateScheduleOccurrence, generateTemplateTasks, scheduleAuthorCanWrite, validateTemplateTargets } from '../../../lib/task-template-service';
import { isTaskSchedulerEnabled } from '../../../lib/task-scheduler-config';
import prisma from '../../../lib/prisma';

const requestIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function generateToday(tx: Prisma.TransactionClient, schedule: TaskSchedule, frequency: TaskFrequency, steps: TemplateStep[], today: Date) {
  if (schedule.paused || schedule.nextDate?.getTime() !== today.getTime()) return 0;
  const count = await generateScheduleOccurrence(tx, schedule, steps, today);
  await tx.taskSchedule.update({ where: { id: schedule.id }, data: {
    nextDate: nextTaskOccurrence(schedule.startDate, frequency, addTaskDays(today, 1), schedule.endDate),
  } });
  return count;
}

async function perform<T>(workspaceId: string, operation: (tx: Prisma.TransactionClient, organizationId: string, userId: string, audit: (action: string) => string) => Promise<T>, options?: { clientId?: string; clientAccess?: boolean; recurring?: boolean }) {
  try {
    if (!isDatabaseDataMode) throw new Error('Modelos estão disponíveis no ambiente com banco.');
    const session = await getSession();
    if (!session) throw new Error('Entre na sua conta para continuar.');
    const organizationId = await getActiveOrganizationId(session);
    if (workspaceId !== organizationId) throw new Error('O espaço de trabalho mudou. Reabra o formulário.');
    const membership = await requireTenantFeature(organizationId, 'tasks', true);
    if (options?.recurring && membership.viaOperatorBypass) throw new Error('Um membro da organização precisa ativar a recorrência.');
    if (options?.clientId || options?.clientAccess) await requireTenantFeature(organizationId, 'clients');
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

export async function saveTaskTemplate(input: { workspaceId: string; id?: string; name: string; steps: TemplateStep[]; serviceId?: string | null }) {
  return perform(input.workspaceId, async (tx, organizationId, userId, audit) => {
    const data = parseTemplate(input);
    const serviceId = input.serviceId;
    if (serviceId !== undefined && serviceId !== null && (typeof serviceId !== 'string' || !serviceId || serviceId.length > 64)) {
      throw new Error('Selecione um serviço válido.');
    }
    if (serviceId && !await tx.companyService.findFirst({
      where: { id: serviceId, organizationId, archivedAt: null },
      select: { id: true },
    })) throw new Error('O serviço não está disponível neste espaço de trabalho.');
    const values = { ...data, serviceId };
    await validateTemplateTargets(tx, organizationId, data.steps);
    const template = input.id
      ? await tx.taskTemplate.update({ where: { id: input.id, organizationId, archivedAt: null }, data: values })
      : await tx.taskTemplate.create({ data: { ...values, organizationId } });
    await tx.auditLog.create({ data: { organizationId, userId, target: template.id, action: audit(input.id ? 'TASK_TEMPLATE_UPDATED' : 'TASK_TEMPLATE_CREATED') } });
    return template.id;
  }, { clientAccess: input.serviceId !== undefined });
}

function onboardingTemplateScope(organizationId: string, clientId: string): Prisma.TaskTemplateWhereInput {
  return {
    organizationId, archivedAt: null,
    service: { is: { clientLinks: { some: {
      organizationId, clientId,
      client: { archivedAt: null, status: { in: ['active', 'onboarding'] } },
    } } } },
  };
}

const onboardingKey = (clientId: string, templateId: string) => `onboarding:${clientId}:${templateId}`;
const templateRevision = (serviceId: string | null, model: ReturnType<typeof parseTemplate>) =>
  createHash('sha256').update(JSON.stringify([serviceId, model])).digest('hex');

export async function getClientOnboardingModels(workspaceId: string, clientId: string) {
  try {
    if (!isDatabaseDataMode) throw new Error('Onboarding está disponível no ambiente com banco.');
    if (typeof clientId !== 'string' || !clientId || clientId.length > 64) throw new Error('Cliente inválido.');
    const organizationId = await getActiveOrganizationId();
    if (workspaceId !== organizationId) throw new Error('O espaço de trabalho mudou. Reabra o formulário.');
    await requireTenantFeature(organizationId, 'clients');
    await requireTenantFeature(organizationId, 'tasks', true);
    const models = await prisma.taskTemplate.findMany({
      where: onboardingTemplateScope(organizationId, clientId),
      select: { id: true, name: true, steps: true, serviceId: true, service: { select: { name: true } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const [runs, members] = models.length ? await Promise.all([
      prisma.taskTemplateRun.findMany({
        where: { organizationId, key: { startsWith: `onboarding:${clientId}:` } }, select: { key: true },
      }),
      prisma.member.findMany({
        where: { organizationId, disabledAt: null, user: { disabledAt: null } },
        select: { userId: true, user: { select: { name: true } } },
      }),
    ]) : [[], []];
    const configured = models.length > 0 || !!await prisma.clientService.findFirst({
      where: { organizationId, clientId, client: { archivedAt: null, status: { in: ['active', 'onboarding'] } },
        service: { archivedAt: null } }, select: { serviceId: true },
    });
    const generated = new Set(runs.map(run => run.key));
    const names = new Map(members.map(member => [member.userId, member.user.name]));
    return { ok: true as const, data: {
      today: taskDay(operationalToday()), configured,
      members: members.map(m => ({ id: m.userId, name: m.user.name })),
      models: models.map(model => {
        const parsed = parseTemplate(model);
        return {
          id: model.id, name: parsed.name, serviceName: model.service?.name ?? '', revision: templateRevision(model.serviceId, parsed),
          generated: generated.has(onboardingKey(clientId, model.id)),
          steps: parsed.steps.map(step => ({
            assignedUserId: step.assignedUserId, title: step.title, description: step.description, offset: step.offset, priority: step.priority,
            responsible: names.get(step.assignedUserId) ?? (step.assignedUserId ? 'Responsável indisponível' : 'Sem responsável'),
            unavailable: Boolean(step.assignedUserId) && !names.has(step.assignedUserId),
          })),
        };
      }),
    } };
  } catch (error) {
    logServerError('tasks.onboarding.read', error);
    return { ok: false as const, error: actionError(error, 'Não foi possível carregar os modelos de onboarding.') };
  }
}

export async function generateClientOnboarding(input: { workspaceId: string; clientId: string; templateId: string; date: string; revision: string;
  overrides?: { assignedUserId: string; description: string; offset: number }[] }) {
  return perform(input.workspaceId, async (tx, organizationId, userId, audit) => {
    if (typeof input.clientId !== 'string' || !input.clientId || input.clientId.length > 64
      || typeof input.templateId !== 'string' || !input.templateId || input.templateId.length > 64) {
      throw new Error('Cliente ou modelo inválido.');
    }
    const template = await tx.taskTemplate.findFirst({
      where: { ...onboardingTemplateScope(organizationId, input.clientId), id: input.templateId },
    });
    if (!template) throw new Error('Este modelo não está disponível para os serviços do cliente. Atualize a prévia.');
    const key = onboardingKey(input.clientId, template.id);
    const existing = await tx.taskTemplateRun.findUnique({
      where: { organizationId_key: { organizationId, key } }, select: { taskCount: true },
    });
    if (existing) return { count: existing.taskCount, repeated: true };
    const parsed = parseTemplate(template);
    if (templateRevision(template.serviceId, parsed) !== input.revision) {
      throw new Error('O modelo mudou. Atualize a prévia antes de gerar.');
    }
    const changes = input.overrides;
    if (changes !== undefined && (!Array.isArray(changes) || changes.length !== parsed.steps.length)) {
      throw new Error('Confira as etapas da prévia.');
    }
    // Keep the title, priority, number and order from the current template revision.
    const steps = !changes ? parsed.steps : parseTemplate({ name: parsed.name, steps: parsed.steps.map((step, i) => ({
      ...step, description: changes[i]?.description, assignedUserId: changes[i]?.assignedUserId, offset: changes[i]?.offset,
    })) }).steps;
    return generateTemplateTasks(tx, {
      organizationId, authorId: userId, templateId: template.id, key, clientId: input.clientId,
      steps, date: civilDate(input.date), auditAction: audit('TASK_CREATED'),
    });
  }, { clientAccess: true });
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
