import type { Prisma, TaskSchedule } from '@prisma/client';
import { parseOverrides, permissionDecision } from './access-policy';
import { getPlanDefaultFeatures } from './organization-policy';
import { logServerError } from './action-errors';
import prisma from './prisma';
import { serializable } from './transaction';
import { addTaskDays, frequencies, nextTaskOccurrence, operationalToday, parseTemplate, taskDay, type TaskFrequency, type TemplateStep } from './task-template-plan';
import type { PlanType } from '../types';

export class TaskTemplateInputError extends Error {}

export async function validateTemplateTargets(tx: Prisma.TransactionClient, organizationId: string, steps: TemplateStep[], clientId?: string | null) {
  if (clientId && !await tx.client.findFirst({
    where: { id: clientId, organizationId, archivedAt: null, status: { not: 'archived' } },
    select: { id: true },
  })) throw new TaskTemplateInputError('O cliente não está disponível neste espaço de trabalho.');

  const assignedIds = [...new Set(steps.map(step => step.assignedUserId).filter(Boolean))];
  if (!assignedIds.length) return;
  const members = await tx.member.count({
    where: { organizationId, userId: { in: assignedIds }, disabledAt: null, user: { disabledAt: null } },
  });
  if (members !== assignedIds.length) {
    throw new TaskTemplateInputError('Uma das etapas tem um responsável indisponível. Atualize o modelo e tente novamente.');
  }
}

export async function generateTemplateTasks(tx: Prisma.TransactionClient, input: {
  organizationId: string; templateId: string; key: string; authorId: string; clientId: string | null;
  steps: TemplateStep[]; date: Date; scheduleId?: string; auditAction: string;
}) {
  // The run and its tasks commit together. A repeated request returns the existing count.
  const run = await tx.taskTemplateRun.createMany({
    data: { organizationId: input.organizationId, templateId: input.templateId, key: input.key, taskCount: input.steps.length },
    skipDuplicates: true,
  });
  if (!run.count) {
    const previous = await tx.taskTemplateRun.findUniqueOrThrow({
      where: { organizationId_key: { organizationId: input.organizationId, key: input.key } },
      select: { taskCount: true },
    });
    return { count: previous.taskCount, repeated: true };
  }

  await validateTemplateTargets(tx, input.organizationId, input.steps, input.clientId);
  const tasks = await tx.task.createManyAndReturn({
    data: input.steps.map(step => ({
      organizationId: input.organizationId,
      clientId: input.clientId,
      assignedUserId: step.assignedUserId || null,
      title: step.title,
      description: step.description || null,
      priority: step.priority,
      status: 'pending',
      dueDate: addTaskDays(input.date, step.offset),
    })),
    select: { id: true },
  });
  await tx.auditLog.createMany({
    data: tasks.map(task => ({
      organizationId: input.organizationId,
      userId: input.authorId,
      target: task.id,
      action: input.auditAction,
      details: { templateId: input.templateId, scheduleId: input.scheduleId ?? null, occurrence: taskDay(input.date) },
    })),
  });
  return { count: tasks.length, repeated: false };
}

export async function scheduleAuthorCanWrite(tx: Prisma.TransactionClient, schedule: Pick<TaskSchedule, 'organizationId' | 'authorId' | 'clientId'>) {
  const organization = await tx.organization.findUnique({
    where: { id: schedule.organizationId },
    include: { features: { select: { tasks: true, clients: true } } },
  });
  if (!organization?.isActive || organization.archivedAt) return false;
  const member = await tx.member.findUnique({
    where: { organizationId_userId: { organizationId: schedule.organizationId, userId: schedule.authorId } },
    select: { role: true, disabledAt: true, permissionOverrides: true, user: { select: { disabledAt: true, mustChangePassword: true } } },
  });
  if (!member || member.disabledAt || member.user.disabledAt || member.user.mustChangePassword) return false;
  const defaults = getPlanDefaultFeatures(organization.planId as PlanType);
  const overrides = parseOverrides(member.permissionOverrides);
  return permissionDecision(member.role, 'tasks.write', overrides, organization.features?.tasks ?? defaults.tasks).allowed
    && (!schedule.clientId || permissionDecision(member.role, 'clients.read', overrides, organization.features?.clients ?? defaults.clients).allowed);
}

export async function generateScheduleOccurrence(tx: Prisma.TransactionClient, schedule: TaskSchedule, steps: TemplateStep[], date: Date) {
  const result = await generateTemplateTasks(tx, {
    organizationId: schedule.organizationId,
    templateId: schedule.templateId,
    key: `schedule:${schedule.id}:${taskDay(date)}`,
    scheduleId: schedule.id,
    authorId: schedule.authorId,
    clientId: schedule.clientId,
    steps,
    date,
    auditAction: 'TASK_CREATED',
  });
  return result.repeated ? 0 : result.count;
}

export async function runTaskSchedule(id: string, today: Date) {
  return serializable(async tx => {
    const schedule = await tx.taskSchedule.findUnique({
      where: { id },
      include: { template: { select: { name: true, steps: true, archivedAt: true } } },
    });
    if (!schedule || schedule.paused || !schedule.nextDate || schedule.nextDate > today) return 0;

    const pause = async (issue: string) => {
      await tx.taskSchedule.update({ where: { id }, data: { paused: true, issue } });
      return 0;
    };
    if (schedule.template.archivedAt) return pause('O modelo foi arquivado.');
    if (!await scheduleAuthorCanWrite(tx, schedule)) return pause('A pessoa que ativou a rotina perdeu o acesso. Um membro autorizado pode retomá-la.');
    if (!Object.hasOwn(frequencies, schedule.frequency)) return pause('Selecione uma frequência válida para retomar.');
    const frequency = schedule.frequency as TaskFrequency;
    const { steps } = parseTemplate(schedule.template);
    try {
      await validateTemplateTargets(tx, schedule.organizationId, steps, schedule.clientId);
    } catch (error) {
      if (error instanceof TaskTemplateInputError) return pause(error.message);
      throw error;
    }

    let date: Date | null = schedule.nextDate;
    let generated = 0;
    // Backfill missed occurrences in bounded transactions.
    for (let batch = 0; batch < 7 && date && date <= today; batch++) {
      generated += await generateScheduleOccurrence(tx, schedule, steps, date);
      date = nextTaskOccurrence(schedule.startDate, frequency, addTaskDays(date, 1), schedule.endDate);
    }
    await tx.taskSchedule.update({ where: { id }, data: { nextDate: date } });
    return generated;
  });
}

export async function runDueTaskSchedules() {
  const today = operationalToday();
  const deadline = Date.now() + 45_000;
  let generated = 0;
  let failed = 0;
  let after: { id: string; nextDate: Date } | undefined;
  while (Date.now() < deadline) {
    const schedules = await prisma.taskSchedule.findMany({
      where: {
        paused: false,
        nextDate: { lte: today },
        ...(after ? { OR: [{ nextDate: { gt: after.nextDate } }, { nextDate: after.nextDate, id: { gt: after.id } }] } : {}),
      },
      orderBy: [{ nextDate: 'asc' }, { id: 'asc' }],
      take: 20,
      select: { id: true, nextDate: true },
    });
    if (!schedules.length) break;
    for (const schedule of schedules) {
      if (Date.now() >= deadline) return { generated, failed, remaining: true };
      try {
        generated += await runTaskSchedule(schedule.id, today);
      } catch (error) {
        failed++;
        logServerError('tasks.schedule.run', error);
      }
    }
    const last = schedules.at(-1)!;
    after = { id: last.id, nextDate: last.nextDate! };
  }
  const remaining = await prisma.taskSchedule.count({ where: { paused: false, nextDate: { lte: today } } });
  return { generated, failed, remaining: remaining > 0 };
}
