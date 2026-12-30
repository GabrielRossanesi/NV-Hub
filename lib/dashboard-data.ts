import { choiceLabel } from './choice-label';
import prisma from './prisma';
import { newest } from './page-query';
import { approvalStatuses, openTaskStatuses } from './workspace-views';
import type { ClientStatus, TaskPriority, TaskStatus, Publication } from '../types';

// Internal server queries. The dashboard page passes only the active tenant
// and schedules each module independently after checking its read permission.
export async function clientMetrics(organizationId: string) {
  const where = { organizationId, status: { in: ['active', 'onboarding'] } };
  const [total, clients] = await Promise.all([
    prisma.client.count({ where }),
    prisma.client.findMany({ where, take: 5, orderBy: [...newest()],
      select: { id: true, companyName: true, status: true, document: true, responsibleUser: true } }),
  ]);
  return { total, rows: clients.map(c => ({ id: c.id, companyName: c.companyName, commercialStatus: c.status as ClientStatus,
    cnpj: c.document ?? '', responsibleUser: c.responsibleUser ?? '' })) };
}

export async function taskMetrics(organizationId: string, today: Date, showTeam: boolean) {
  const [groups, tasks] = await Promise.all([
    prisma.$queryRaw<{ id: string | null; name: string | null; open: number; completed: number; late: number }[]>`
      SELECT CASE WHEN ${showTeam} THEN u.name END AS name, u.id,
        count(*) FILTER (WHERE t.status <> 'completed')::int AS open,
        count(*) FILTER (WHERE t.status = 'completed')::int AS completed,
        count(*) FILTER (WHERE t.status = 'overdue' OR (t.status <> 'completed' AND t."dueDate" < ${today}))::int AS late
      FROM task t LEFT JOIN "user" u ON ${showTeam} AND u.id = t."assignedUserId"
      WHERE t."organizationId"=${organizationId} AND t.status IN ('pending','in_progress','in_review','overdue','completed') GROUP BY 1, 2`,
    prisma.task.findMany({ where: { organizationId, status: { in: openTaskStatuses } },
      orderBy: [{ dueDate: 'asc' }, ...newest()], take: 5,
      select: { id: true, title: true, dueDate: true, status: true, priority: true,
        client: { select: { companyName: true } }, assignedUser: { select: { name: true } } } }),
  ]);
  return { open: groups.reduce((n, g) => n + g.open, 0), late: groups.reduce((n, g) => n + g.late, 0),
    team: groups.flatMap(g => g.name ? [{ name: choiceLabel(g.name, g.id ?? undefined), total: g.open + g.completed, completed: g.completed }] : []),
    rows: tasks.map(t => ({ id: t.id, title: t.title, dueDate: t.dueDate?.toISOString().slice(0, 10) ?? '',
      priority: t.priority as TaskPriority, status: t.status as TaskStatus, clientName: t.client?.companyName ?? '',
      responsibleUser: t.assignedUser?.name ?? '' })) };
}

export async function publicationMetrics(organizationId: string) {
  const where = { organizationId, archivedAt: null, status: { in: [...approvalStatuses, 'changes_requested'] } };
  const [counts, rows] = await Promise.all([
    prisma.publication.groupBy({ by: ['status'], where, _count: true }),
    prisma.publication.findMany({ where, take: 4, orderBy: [{ scheduledDate: 'asc' }, ...newest()],
      select: { id: true, scheduledDate: true, companyName: true, clientName: true, status: true } }),
  ]);
  return { awaiting: counts.reduce((n, g) => n + (approvalStatuses.includes(g.status) ? g._count : 0), 0),
    revisions: counts.find(g => g.status === 'changes_requested')?._count ?? 0,
    rows: rows.map(p => ({ ...p, status: p.status as Publication['status'] })) };
}
