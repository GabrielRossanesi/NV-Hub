'use server';

import { tenantAuditAction, requireTenantFeature, resolveResponsible } from '../../lib/authorization';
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
    organizationId: dbTask.organizationId,
    title: dbTask.title,
    clientId: dbTask.clientId || '',
    clientName: dbTask.client?.companyName || '',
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
      where: {
        organizationId: activeOrgId,
        ...(includeArchived ? {} : { status: { not: 'archived' } }),
      },
      select: {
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
}): Promise<TeamTask> {
  if (!isDatabaseDataMode) {
    throw new Error('Operação disponível apenas no modo database.');
  }

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado: Organização ativa não selecionada.');
  }

  const activeOrgId = session.session.activeOrganizationId;
  const executorId = session.user.id;
  const membership = await requireTenantFeature(activeOrgId, 'tasks', true);
  validateTaskInput(data);


  if (!data.title.trim()) {
    throw new Error('Título da tarefa é obrigatório.');
  }

  let resolvedClientId: string | null = null;
  if (data.clientId) {
    const client = await prisma.client.findFirst({
      where: { id: data.clientId, organizationId: activeOrgId },
    });
    if (!client) {
      throw new Error('Cliente inválido ou de outra organização.');
    }
    resolvedClientId = client.id;
  }

  const responsible = await resolveResponsible(activeOrgId, data.responsibleUser);
  const resolvedUserId = responsible?.id || null;

  const dbTask = await prisma.$transaction(async (tx) => {
    const record = await tx.task.create({
      data: {
        organizationId: activeOrgId,
        title: data.title,
        description: data.description || null,
        status: data.status || 'pending',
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

export async function updateTask(
  id: string,
  data: {
    title?: string;
    clientId?: string;
    responsibleUser?: string;
    dueDate?: string;
    priority?: TaskPriority;
    description?: string;
    status?: TaskStatus;
  }
): Promise<TeamTask> {
  if (!isDatabaseDataMode) {
    throw new Error('Operação disponível apenas no modo database.');
  }

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado: Organização ativa não selecionada.');
  }

  const activeOrgId = session.session.activeOrganizationId;
  const executorId = session.user.id;
  const membership = await requireTenantFeature(activeOrgId, 'tasks', true);
  validateTaskInput(data);


  const existingTask = await prisma.task.findFirst({
    where: { id, organizationId: activeOrgId },
  });
  if (!existingTask) {
    throw new Error('Tarefa não encontrada ou acesso negado.');
  }

  // Build prisma updates payload
  const updateData: {
    title?: string;
    description?: string | null;
    priority?: string;
    status?: string;
    dueDate?: Date | null;
    clientId?: string | null;
    assignedUserId?: string | null;
  } = {};
  if (data.title !== undefined) {
    if (!data.title.trim()) throw new Error('Título é obrigatório.');
    updateData.title = data.title;
  }
  if (data.description !== undefined) {
    updateData.description = data.description || null;
  }
  if (data.priority !== undefined) {
    updateData.priority = data.priority;
  }
  if (data.status !== undefined) {
    updateData.status = data.status;
  }
  if (data.dueDate !== undefined) {
    updateData.dueDate = data.dueDate ? civilDate(data.dueDate) : null;
  }
  if (data.clientId !== undefined) {
    if (data.clientId) {
      const client = await prisma.client.findFirst({
        where: { id: data.clientId, organizationId: activeOrgId },
      });
      if (!client) throw new Error('Cliente inválido.');
      updateData.clientId = client.id;
    } else {
      updateData.clientId = null;
    }
  }
  if (data.responsibleUser !== undefined) {
    const responsible = await resolveResponsible(activeOrgId, data.responsibleUser);
    updateData.assignedUserId = responsible?.id || null;
  }

  const dbTask = await prisma.$transaction(async (tx) => {
    const record = await tx.task.update({
      where: { id },
      data: updateData,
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
        action: tenantAuditAction('TASK_UPDATED', membership),
        target: record.id,
        organizationId: activeOrgId,
        userId: executorId,
      },
    });
    return record;
  });

  return mapDbTaskToTeamTask(dbTask);
}

export async function completeTask(id: string): Promise<TeamTask> {
  if (!isDatabaseDataMode) {
    throw new Error('Operação disponível apenas no modo database.');
  }

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado.');
  }

  const activeOrgId = session.session.activeOrganizationId;
  const executorId = session.user.id;
  const membership = await requireTenantFeature(activeOrgId, 'tasks', true);


  const task = await prisma.task.findFirst({
    where: { id, organizationId: activeOrgId },
  });
  if (!task) throw new Error('Tarefa não encontrada.');

  const dbTask = await prisma.$transaction(async (tx) => {
    const record = await tx.task.update({
      where: { id },
      data: {
        status: 'completed',
        completedAt: new Date(),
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
        action: tenantAuditAction('TASK_COMPLETED', membership),
        target: record.id,
        organizationId: activeOrgId,
        userId: executorId,
      },
    });
    return record;
  });

  return mapDbTaskToTeamTask(dbTask);
}

export async function reopenTask(id: string): Promise<TeamTask> {
  if (!isDatabaseDataMode) {
    throw new Error('Operação disponível apenas no modo database.');
  }

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado.');
  }

  const activeOrgId = session.session.activeOrganizationId;
  const executorId = session.user.id;
  const membership = await requireTenantFeature(activeOrgId, 'tasks', true);


  const task = await prisma.task.findFirst({
    where: { id, organizationId: activeOrgId },
  });
  if (!task) throw new Error('Tarefa não encontrada.');

  const dbTask = await prisma.$transaction(async (tx) => {
    const record = await tx.task.update({
      where: { id },
      data: {
        status: 'pending',
        completedAt: null,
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
        action: tenantAuditAction('TASK_REOPENED', membership),
        target: record.id,
        organizationId: activeOrgId,
        userId: executorId,
      },
    });
    return record;
  });

  return mapDbTaskToTeamTask(dbTask);
}

export async function archiveTask(id: string): Promise<TeamTask> {
  if (!isDatabaseDataMode) {
    throw new Error('Operação disponível apenas no modo database.');
  }

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado.');
  }

  const activeOrgId = session.session.activeOrganizationId;
  const executorId = session.user.id;
  const membership = await requireTenantFeature(activeOrgId, 'tasks', true);

  const task = await prisma.task.findFirst({
    where: { id, organizationId: activeOrgId },
  });
  if (!task) throw new Error('Tarefa não encontrada.');

  const dbTask = await prisma.$transaction(async (tx) => {
    const record = await tx.task.update({
      where: { id },
      data: {
        status: 'archived',
        archivedAt: new Date(),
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
        action: tenantAuditAction('TASK_ARCHIVED', membership),
        target: record.id,
        organizationId: activeOrgId,
        userId: executorId,
      },
    });
    return record;
  });

  return mapDbTaskToTeamTask(dbTask);
}

export async function restoreTask(id: string): Promise<TeamTask> {
  if (!isDatabaseDataMode) {
    throw new Error('Operação disponível apenas no modo database.');
  }

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado.');
  }

  const activeOrgId = session.session.activeOrganizationId;
  const executorId = session.user.id;
  const membership = await requireTenantFeature(activeOrgId, 'tasks', true);

  const task = await prisma.task.findFirst({
    where: { id, organizationId: activeOrgId },
  });
  if (!task) throw new Error('Tarefa não encontrada.');

  const dbTask = await prisma.$transaction(async (tx) => {
    const record = await tx.task.update({
      where: { id },
      data: {
        status: 'pending',
        archivedAt: null,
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
        action: tenantAuditAction('TASK_RESTORED', membership),
        target: record.id,
        organizationId: activeOrgId,
        userId: executorId,
      },
    });
    return record;
  });

  return mapDbTaskToTeamTask(dbTask);
}

export async function addTaskNote(taskId: string, content: string): Promise<TaskNote> {
  if (!isDatabaseDataMode) {
    throw new Error('Operação disponível apenas no modo database.');
  }

  const session = await getSession();
  if (!session || !session.session.activeOrganizationId) {
    throw new Error('Não autorizado.');
  }

  const activeOrgId = session.session.activeOrganizationId;
  const executorId = session.user.id;
  const membership = await requireTenantFeature(activeOrgId, 'tasks', true);


  if (!content.trim()) {
    throw new Error('Observação não pode ser vazia.');
  }

  const task = await prisma.task.findFirst({
    where: { id: taskId, organizationId: activeOrgId },
  });
  if (!task) throw new Error('Tarefa não encontrada.');

  const dbNote = await prisma.$transaction(async (tx) => {
    const record = await tx.taskNote.create({
      data: {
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
  await requireTenantFeature(tenantContext.organization.id, 'tasks');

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
