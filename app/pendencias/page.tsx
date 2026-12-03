import ModuleUnavailable from '../../components/module-unavailable';
import prisma from '../../lib/prisma';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import { getSession } from '../../lib/tenant';
import { addTaskDays, operationalToday, taskDay } from '../../lib/task-template-plan';
import { approvalStatuses, openTaskStatuses, publicationHref, taskHref } from '../../lib/workspace-views';
import { getWorkspaceState } from './workspace-actions';
import WorkQueue, { type WorkItem } from './work-queue';

export default async function PendingPage() {
  const [context, session] = await Promise.all([getCurrentDatabaseTenantContext(), getSession()]);
  if (!session || !context || (!context.features.tasks && !context.features.publications)) {
    return <ModuleUnavailable title="Pendências" description="Ative Tarefas ou Publicações para acessar as pendências do espaço de trabalho." />;
  }
  const organizationId = context.organization.id;
  const today = operationalToday();
  const [tasks, publications, state] = await Promise.all([
    context.features.tasks ? prisma.task.findMany({
      where: { organizationId, archivedAt: null, status: { in: openTaskStatuses },
        OR: [{ assignedUserId: session.user.id }, { dueDate: { lt: addTaskDays(today, 1) } }, { status: 'overdue' }] },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      select: { id: true, title: true, dueDate: true, status: true, assignedUserId: true, createdAt: true },
    }) : [],
    context.features.publications ? prisma.publication.findMany({
      where: { organizationId, archivedAt: null, status: { in: [...approvalStatuses, 'changes_requested'] } },
      orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }],
      select: { id: true, companyName: true, clientName: true, scheduledDate: true, status: true, updatedAt: true },
    }) : [],
    getWorkspaceState(organizationId),
  ]);
  const items: WorkItem[] = tasks.map(task => {
    const late = task.status === 'overdue' || !!(task.dueDate && task.dueDate < today);
    const date = task.dueDate ? taskDay(task.dueDate) : '';
    const due = date === taskDay(today);
    return { id: `task:${task.id}:${late ? 'late' : due ? 'due' : 'assigned'}:${date || taskDay(task.createdAt)}`, title: task.title,
      category: late ? 'Atrasada' : due ? 'Vence hoje' : 'Atribuída a você', href: taskHref(task.id), date, tone: late ? 'danger' : due ? 'warning' : 'info' };
  });
  for (const publication of publications) {
    const revision = publication.status === 'changes_requested';
    items.push({
      id: `publication:${publication.id}:${revision ? 'revision' : 'approval'}:${publication.updatedAt.getTime()}`,
      title: publication.companyName || publication.clientName || 'Publicação', category: revision ? 'Alteração solicitada' : 'Aguardando aprovação',
      date: publication.scheduledDate, href: publicationHref(publication.id), tone: 'warning',
    });
  }
  items.sort((a, b) => Number(b.tone === 'danger') - Number(a.tone === 'danger') || (a.date || '9999').localeCompare(b.date || '9999'));
  return <WorkQueue key={organizationId} workspaceId={organizationId} personal={!context.supportMode} items={items} initialResolved={state.resolved} />;
}
