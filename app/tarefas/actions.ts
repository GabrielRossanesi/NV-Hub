'use server';

import { pageScope, literal, newest, windowFor } from '../../lib/page-query';
import { openTaskStatuses, viewFilters, type ViewFilters } from '../../lib/workspace-views';
import { operationalToday } from '../../lib/task-template-plan';
import { plannerDate, moveDate } from '../../lib/planner';
import { claimIntent } from '../../lib/write-intent';
import { changedCompany, writeInContext, expectedCompany } from '../../lib/write-context';
import { requireClientRelation, tenantAuditAction, requireTenantFeature, resolveResponsible } from '../../lib/authorization';
import { civilDate } from '../../lib/civil-date';
import prisma from '../../lib/prisma';
import { getSession } from '../../lib/tenant';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { measureServerTiming } from '../../lib/performance';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import type { TeamTask, TaskStatus, TaskPriority, TaskNote } from '../../types';


function validateTaskInput(data: { status?: string; priority?: string }) {
  if (data.status !== undefined && !['pending', 'in_progress', 'in_review', 'completed', 'overdue', 'cancelled', 'archived'].includes(data.status)) throw new Error('Status de tarefa inválido.');
  if (data.priority !== undefined && !['low', 'medium', 'high', 'urgent'].includes(data.priority)) throw new Error('Prioridade inválida.');
}

// Map database Task to frontend TeamTask type
function mapDbTaskToTeamTask(dbTask: {
  version: number;
  completedAt: Date | null;
  id: string;
  organizationId: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueDate: Date | null;
  createdAt: Date;
  clientId: string | null;
  client?: { companyName: string } | null;
  assignedUserId?: string | null;
  assignedUser?: { name: string } | null;
  notes?: {
    id: string;
    authorName: string;
    content: string;
    createdAt: Date;
  }[];
}): TeamTask {
  return {
    id: dbTask.id,
    version: dbTask.version,
    completedAt: dbTask.completedAt?.toISOString(),
    organizationId: dbTask.organizationId,
    title: dbTask.title,
    clientId: dbTask.clientId || '',
    clientName: dbTask.client?.companyName || '',
    responsibleUserId: dbTask.assignedUserId || undefined,
    responsibleUser: dbTask.assignedUser?.name || '',
    dueDate: dbTask.dueDate ? dbTask.dueDate.toISOString().split('T')[0] : '',
    status: dbTask.status as TaskStatus,
    priority: dbTask.priority as TaskPriority,
    description: dbTask.description || '',
    createdAt: dbTask.createdAt.toISOString(),
    notes: (dbTask.notes || []).map((n) => ({
      id: n.id,
      authorName: n.authorName,
      content: n.content,
      createdAt: n.createdAt.toISOString(),
    })),
  };
}

export async function taskPage(query: { org: string; filters: ViewFilters; calendar: string }, requested: number) {
  const { org, calendar } = query;
  await pageScope(org, 'tasks');
  const { search, person, status } = viewFilters('tasks', query.filters);
  const term = { contains: literal(search), mode: 'insensitive' as const };
  const today = operationalToday();
  const late = { status: { in: openTaskStatuses }, OR: [{ status: 'overdue' }, { dueDate: { lt: today } }] };
  const filter = status === 'overdue' ? late : { status: status === 'all' ? { not: 'archived' } : status === 'open' ? { in: openTaskStatuses } : status };
  const where = { organizationId: org, AND: [filter],
    ...(person !== 'all' && (person.startsWith('id:') ? { assignedUserId: person.slice(3) } : { assignedUser: { name: person } })),
    ...(search && { OR: [{ title: term }, { description: term }, { client: { companyName: term } }] }) };
  if (calendar && plannerDate(calendar) !== calendar) throw new Error('Período inválido.');
  return prisma.$transaction(async tx => {
    const stats = await tx.$queryRaw<{ id: string | null; name: string | null; total: number; completed: number; late: number }[]>`
      SELECT u.id, u.name, count(*)::int total, count(*) FILTER (WHERE t.status='completed')::int completed,
        count(*) FILTER (WHERE t.status='overdue' OR (t.status IN ('pending','in_progress','in_review') AND t."dueDate" < ${today}))::int late
      FROM task t LEFT JOIN "user" u ON u.id=t."assignedUserId"
      WHERE t."organizationId"=${org} AND t.status<>'archived' GROUP BY u.id, u.name`;
    const total = stats.reduce((sum, row) => sum + row.total, 0);
    const info = windowFor(!search && status === 'all' && person === 'all' ? total : await tx.task.count({ where }), requested);
    const rows = await tx.task.findMany({
      where: { ...where, ...(calendar && { dueDate: { gte: new Date(calendar), lt: new Date(moveDate(calendar, 42)) } }) },
      ...(!calendar && { take: info.take, skip: info.skip }), orderBy: [...newest()],
      select: { id: true, organizationId: true, version: true, title: true, description: true, priority: true, status: true,
        assignedUserId: true, dueDate: true, completedAt: true, createdAt: true, clientId: true, client: { select: { companyName: true } }, assignedUser: { select: { name: true } } },
    });
    return { ...info, rows: rows.map(mapDbTaskToTeamTask), stats, all: total,
      completed: stats.reduce((sum, row) => sum + row.completed, 0), late: stats.reduce((sum, row) => sum + row.late, 0) };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function taskDetail({ org, id }: { org: string; id: string }) {
  await pageScope(org, 'tasks');
  if (!id || typeof id !== 'string') throw new Error('Tarefa inválida.');
  const row = await prisma.task.findFirst({ where: { organizationId: org, id },
    include: { client: { select: { companyName: true } }, assignedUser: { select: { name: true } },
      notes: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, content: true, authorName: true, createdAt: true } } } });
  if (!row) throw new Error('Tarefa indisponível.');
  return { ...windowFor(1, 1), row: mapDbTaskToTeamTask(row) };
}

export async function getTasks(includeArchived = false, includeNotes = true): Promise<TeamTask[]> {
  if (!isDatabaseDataMode) return [];

  const tenantContext = await getCurrentDatabaseTenantContext();
  if (!tenantContext) throw new Error('Unauthorized tenant context.');
  if (tenantContext.features.tasks === false) {
    throw new Error('Tasks module is disabled for this organization.');
  }
  const activeOrgId = tenantContext.organization.id;
  await requireTenantFeature(activeOrgId, 'tasks');

  const dbTasks = await measureServerTiming('tasks/query', () =>
    prisma.task.findMany({
      take: 24,
      where: {
        organizationId: activeOrgId,
        ...(includeArchived ? {} : { status: { not: 'archived' } }),
      },
      select: {
        version: true, completedAt: true,
        id: true,
        organizationId: true,
        title: true,
        description: true,
        status: true,
        priority: true,
        dueDate: true,
        createdAt: true,
        clientId: true,
        client: {
          select: { companyName: true },
        },
        assignedUser: {
          select: { name: true },
        },
        notes: includeNotes ? {
          select: {
            id: true,
            authorName: true,
            content: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        } : undefined,
      },
      orderBy: {
        createdAt: 'desc',
      },
    }),
    { includeArchived, includeNotes },
  );

  return dbTasks.map(mapDbTaskToTeamTask);
}

export async function getTaskById(id: string): Promise<TeamTask | null> {
  if (!isDatabaseDataMode) return null;

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado: Organização ativa não selecionada.');
  }

  const activeOrgId = session.session.activeOrganizationId;
  await requireTenantFeature(activeOrgId, 'tasks', false);


  const dbTask = await prisma.task.findFirst({
    where: { id, organizationId: activeOrgId },
    include: {
      client: true,
      assignedUser: true,
      notes: {
        orderBy: { createdAt: 'asc' },
      },
    },
  });

  if (!dbTask) return null;
  return mapDbTaskToTeamTask(dbTask);
}

export async function createTask(data: {
  title: string;
  clientId?: string;
  responsibleUser?: string; // resolved to user ID or user name
  dueDate?: string;
  priority: TaskPriority;
  description?: string;
  status?: TaskStatus;
}, expectedOrg: string, intent: string): Promise<TeamTask> {
  if (!isDatabaseDataMode) {
    throw new Error('Operação disponível apenas no modo database.');
  }

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado: Organização ativa não selecionada.');
  }

  const activeOrgId = expectedCompany(session, expectedOrg);
  const executorId = session.user.id;
  const membership = await requireTenantFeature(activeOrgId, 'tasks', true);
  validateTaskInput(data);


  if (!data.title.trim()) {
    throw new Error('Título da tarefa é obrigatório.');
  }

  const dbTask = await writeInContext({ session, expectedOrg, membership, clientId: data.clientId }, async tx => {
    const receipt = await claimIntent(tx, activeOrgId, executorId, 'task', intent, data);
    if (receipt.replay) return tx.task.findFirstOrThrow({
      where: { id: receipt.resultId, organizationId: activeOrgId },
      include: { client: true, assignedUser: true, notes: { orderBy: { createdAt: 'asc' } } },
    });
    const resolvedClientId = data.clientId ? (await requireClientRelation(activeOrgId, data.clientId, tx)).id : null;
    const responsible = await resolveResponsible(activeOrgId, data.responsibleUser, tx);
    const resolvedUserId = responsible?.id ?? null;
    const record = await tx.task.create({
      data: {
        id: receipt.resultId,
        organizationId: activeOrgId,
        title: data.title,
        description: data.description || null,
        status: data.status || 'pending',
        completedAt: data.status === 'completed' ? new Date() : null,
        archivedAt: data.status === 'archived' ? new Date() : null,
        priority: data.priority,
        dueDate: data.dueDate ? civilDate(data.dueDate) : null,
        clientId: resolvedClientId,
        assignedUserId: resolvedUserId,
      },
      include: {
        client: true,
        assignedUser: true,
        notes: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    await tx.auditLog.create({
      data: {
        action: tenantAuditAction('TASK_CREATED', membership),
        target: record.id,
        organizationId: activeOrgId,
        userId: executorId,
      },
    });
    return record;
  });

  return mapDbTaskToTeamTask(dbTask);
}

type TaskEdit = Partial<Pick<TeamTask, 'title' | 'clientId' | 'responsibleUser' | 'dueDate' | 'priority' | 'description' | 'status'>>;
const conflict = 'Esta tarefa foi atualizada por outro usuário. Revise as alterações antes de salvar novamente.';

export async function updateTask(id: string, data: TaskEdit, version: number, expectedOrg: string): Promise<TeamTask> {
  if (!isDatabaseDataMode) throw new Error('Operação indisponível.');
  const session = await getSession();
  if (!session) throw new Error('Entre novamente.');
  const organizationId = expectedCompany(session, expectedOrg);
  const membership = await requireTenantFeature(organizationId, 'tasks', true);
  validateTaskInput(data);
  if (typeof id !== 'string' || !id.trim()) throw new Error('Tarefa indisponível.');
  if (!Number.isSafeInteger(version) || version < 0) throw new Error(conflict);
  if (data.title !== undefined && !data.title.trim()) throw new Error('Título é obrigatório.');

  return writeInContext({ session, expectedOrg, membership, clientId: data.clientId }, async tx => {
    const before = await tx.task.findFirst({ where: { id, organizationId } });
    if (!before) throw new Error('Tarefa indisponível.');
    if (before.version !== version) throw new Error(conflict);
    const status = data.status ?? before.status;
    const changed = status !== before.status;
    if (!changed && Object.keys(data).every(key => key === 'status')) {
      return mapDbTaskToTeamTask(await tx.task.findUniqueOrThrow({ where: { id, organizationId }, include: taskRelations }));
    }
    const clientId = data.clientId === undefined ? undefined
      : data.clientId ? (await requireClientRelation(organizationId, data.clientId, tx)).id : null;
    const assignedUserId = data.responsibleUser === undefined ? undefined
      : (await resolveResponsible(organizationId, data.responsibleUser, tx))?.id ?? null;
    const result = await tx.task.updateMany({
      where: { id, organizationId, version },
      data: {
        version: { increment: 1 }, clientId, assignedUserId,
        title: data.title, description: data.description === undefined ? undefined : data.description || null,
        priority: data.priority, dueDate: data.dueDate === undefined ? undefined : data.dueDate ? civilDate(data.dueDate) : null,
        status, completedAt: changed ? status === 'completed' ? new Date() : null : undefined,
        archivedAt: changed ? status === 'archived' ? new Date() : null : undefined,
      },
    });
    if (result.count !== 1) throw new Error(conflict);
    const event = !changed ? 'TASK_UPDATED' : status === 'completed' ? 'TASK_COMPLETED'
      : status === 'archived' ? 'TASK_ARCHIVED' : before.status === 'archived' ? 'TASK_RESTORED'
        : before.status === 'completed' ? 'TASK_REOPENED' : 'TASK_UPDATED';
    await tx.auditLog.create({ data: {
      action: tenantAuditAction(event, membership), target: id, organizationId, userId: session.user.id,
      details: { previousStatus: before.status, status, version: version + 1 },
    } });
    return mapDbTaskToTeamTask(await tx.task.findUniqueOrThrow({ where: { id, organizationId }, include: taskRelations }));
  });
}

const taskRelations = { client: true, assignedUser: true, notes: { orderBy: { createdAt: 'asc' } } } as const;

export async function completeTask(id: string, version: number, expectedOrg: string) {
  return updateTask(id, { status: 'completed' }, version, expectedOrg);
}

export async function reopenTask(id: string, version: number, expectedOrg: string) {
  return updateTask(id, { status: 'pending' }, version, expectedOrg);
}

export async function archiveTask(id: string, version: number, expectedOrg: string) {
  return updateTask(id, { status: 'archived' }, version, expectedOrg);
}

export async function restoreTask(id: string, version: number, expectedOrg: string) {
  return updateTask(id, { status: 'pending' }, version, expectedOrg);
}

export async function addTaskNote(taskId: string, content: string, expectedOrg: string, intent: string): Promise<TaskNote> {
  if (typeof taskId !== 'string' || !taskId.trim()) throw new Error('Tarefa indisponível.');
  if (!isDatabaseDataMode) {
    throw new Error('Operação disponível apenas no modo database.');
  }

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado.');
  }

  const activeOrgId = expectedCompany(session, expectedOrg);
  const executorId = session.user.id;
  const membership = await requireTenantFeature(activeOrgId, 'tasks', true);


  if (!content.trim()) {
    throw new Error('Observação não pode ser vazia.');
  }

  const dbNote = await writeInContext({ session, expectedOrg, membership }, async tx => {
    if (!await tx.task.findFirst({ where: { id: taskId, organizationId: activeOrgId, archivedAt: null } })) throw new Error('Tarefa indisponível.');
    const receipt = await claimIntent(tx, activeOrgId, executorId, 'task-note', intent, { taskId, content });
    if (receipt.replay) return tx.taskNote.findFirstOrThrow({ where: { id: receipt.resultId, organizationId: activeOrgId, taskId } });
    const record = await tx.taskNote.create({
      data: {
        id: receipt.resultId,
        organizationId: activeOrgId,
        taskId,
        authorUserId: executorId,
        authorName: session.user.name || 'Usuário',
        content: content.trim(),
      },
    });

    await tx.auditLog.create({
      data: {
        action: tenantAuditAction('TASK_NOTE_ADDED', membership),
        target: taskId,
        organizationId: activeOrgId,
        userId: executorId,
      },
    });
    return record;
  });

  return {
    id: dbNote.id,
    authorName: dbNote.authorName,
    content: dbNote.content,
    createdAt: dbNote.createdAt.toISOString(),
  };
}

// Return expected business errors explicitly. Production Server Actions redact uncaught exceptions.
export async function writeTask(expectedOrg: string, command:
  | { kind: 'create'; intent: string; data: Parameters<typeof createTask>[0] }
  | { kind: 'update'; id: string; version: number; data: TaskEdit }
  | { kind: 'note'; intent: string; id: string; content: string }) {
  try {
    if (command.kind === 'create') await createTask(command.data, expectedOrg, command.intent);
    else if (command.kind === 'note') await addTaskNote(command.id, command.content, expectedOrg, command.intent);
    else if (command.kind === 'update') await updateTask(command.id, command.data, command.version, expectedOrg);
    else throw new Error('Operação inválida.');
    return { success: true as const };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const known = message === conflict || message === changedCompany || /^(Cliente inválido|Responsável inválido|Título |Tarefa indisponível|Prioridade inválida|Status inválido)/.test(message);
    return { success: false as const, conflict: message === conflict,
      error: known ? message : 'Não foi possível salvar. Confira sua permissão e tente novamente.' };
  }
}

export async function getTaskNotes(taskId: string): Promise<TaskNote[]> {
  if (!isDatabaseDataMode) return [];

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado.');
  }

  const activeOrgId = session.session.activeOrganizationId;
  await requireTenantFeature(activeOrgId, 'tasks', false);


  const task = await prisma.task.findFirst({
    where: { id: taskId, organizationId: activeOrgId },
  });
  if (!task) throw new Error('Tarefa não encontrada.');

  const dbNotes = await prisma.taskNote.findMany({
    where: { taskId, organizationId: activeOrgId },
    orderBy: { createdAt: 'asc' },
  });

  return dbNotes.map((n) => ({
    id: n.id,
    authorName: n.authorName,
    content: n.content,
    createdAt: n.createdAt.toISOString(),
  }));
}

export async function getOrganizationMembers() {
  if (!isDatabaseDataMode) return [];

  const tenantContext = await getCurrentDatabaseTenantContext();
  if (!tenantContext) {
    throw new Error('Não autorizado.');
  }
  if (!tenantContext.features.tasks) throw new Error('Acesso indisponível.');

  const members = await prisma.member.findMany({
    where: { organizationId: tenantContext.organization.id, disabledAt: null, user: { disabledAt: null } },
    select: {
      role: true,
      user: { select: { id: true, name: true } },
    },
  });

  return members.map((m) => ({
    id: m.user.id,
    name: m.user.name,
    role: m.role,
  }));
}
