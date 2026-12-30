import { choiceLabel } from '../../../lib/choice-label';
import ModuleUnavailable from '../../../components/module-unavailable';
import prisma from '../../../lib/prisma';
import { operationalToday, parseTemplate, taskDay, type TaskFrequency } from '../../../lib/task-template-plan';
import { getCurrentDatabaseTenantContext } from '../../../lib/tenant-context-actions';
import { isTaskSchedulerEnabled } from '../../../lib/task-scheduler-config';
import TaskModels from './task-models';

export default async function TaskModelsPage() {
  const context = await getCurrentDatabaseTenantContext();
  if (!context?.features.tasks) return <ModuleUnavailable title="Modelos e recorrências" description="Este recurso está disponível nos espaços de trabalho com Tarefas habilitadas." />;

  const organizationId = context.organization.id;
  const [models, clients, members, services] = await Promise.all([
    prisma.taskTemplate.findMany({
      where: { organizationId, archivedAt: null },
      select: { id: true, name: true, steps: true, serviceId: true, schedules: {
        orderBy: [{ paused: 'asc' }, { nextDate: 'asc' }, { createdAt: 'desc' }],
        select: { id: true, clientId: true, frequency: true, startDate: true, endDate: true, nextDate: true, paused: true, issue: true },
      } },
      orderBy: { name: 'asc' },
    }),
    context.features.clients ? prisma.client.findMany({
      where: { organizationId, archivedAt: null, status: { not: 'archived' } },
      select: { id: true, companyName: true }, orderBy: { companyName: 'asc' },
    }) : [],
    prisma.member.findMany({
      where: { organizationId, disabledAt: null, user: { disabledAt: null } },
      select: { userId: true, user: { select: { name: true } } }, orderBy: { user: { name: 'asc' } },
    }),
    context.features.clients ? prisma.companyService.findMany({
      where: { organizationId },
      select: { id: true, name: true, archivedAt: true },
      orderBy: { name: 'asc' },
    }) : null,
  ]);

  return <TaskModels key={organizationId} workspaceId={organizationId} canWrite={!!context.writableFeatures?.includes('tasks')}
    canSchedule={!context.supportMode && !!context.writableFeatures?.includes('tasks')} schedulerEnabled={isTaskSchedulerEnabled()}
    today={taskDay(operationalToday())} clients={clients.map(client => ({ value: client.id, label: choiceLabel(client.companyName, client.id) }))}
    members={members.map(member => ({ value: member.userId, label: choiceLabel(member.user.name, member.userId) }))}
    services={services?.map(service => ({ value: service.id, label: service.name, active: !service.archivedAt })) ?? null}
    models={models.map(model => ({ id: model.id, serviceId: context.features.clients ? model.serviceId : null, ...parseTemplate(model), schedules: model.schedules.map(schedule => ({
      ...schedule,
      clientId: context.features.clients ? schedule.clientId : null,
      clientUnavailable: !!schedule.clientId && !clients.some(client => client.id === schedule.clientId),
      frequency: schedule.frequency as TaskFrequency,
      startDate: taskDay(schedule.startDate), endDate: schedule.endDate ? taskDay(schedule.endDate) : '',
      nextDate: schedule.nextDate ? taskDay(schedule.nextDate) : null,
    })) }))} />;
}
