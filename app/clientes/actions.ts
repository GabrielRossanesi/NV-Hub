'use server';

import { claimIntent } from '../../lib/write-intent';
import { tenantAuditAction, requireTenantFeature, resolveResponsible } from '../../lib/authorization';
import { logServerError, actionError } from '../../lib/action-errors';
import { enforceClientLimit } from '../../lib/client-limit';
import prisma from '../../lib/prisma';
import { writeInContext, expectedCompany } from '../../lib/write-context';
import { getSession, getActiveOrganizationId } from '../../lib/tenant';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { measureServerTiming } from '../../lib/performance';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import type { Client, ClientStatus, TaskStatus, TaskPriority } from '../../types';
import { operationalToday, taskDay } from '../../lib/task-template-plan';
import { approvalStatuses, openTaskStatuses } from '../../lib/workspace-views';


// Map database Client model to frontend Client type
function mapDbClientToClient(dbClient: {
  id: string;
  organizationId: string;
  companyName: string;
  document: string | null;
  documentType: string | null;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  notes: string | null;
  responsibleUser: string | null;
  createdAt: Date;
}): Client {
  return {
    id: dbClient.id,
    organizationId: dbClient.organizationId,
    name: dbClient.contactName || '',
    companyName: dbClient.companyName,
    cnpj: dbClient.document || '',
    phone: dbClient.phone || '',
    email: dbClient.email || '',
    responsibleUser: dbClient.responsibleUser || '',
    commercialStatus: dbClient.status as ClientStatus,
    notes: dbClient.notes || '',
    createdAt: dbClient.createdAt.toISOString(),
  };
}

export async function getClients(includeArchived = false): Promise<Client[]> {
  if (!isDatabaseDataMode) return [];

  try {
    const tenantContext = await getCurrentDatabaseTenantContext();
    if (!tenantContext) throw new Error('Unauthorized tenant context.');
    if (tenantContext.features.clients === false) {
      throw new Error('Clients module is disabled for this organization.');
    }
    const activeOrgId = tenantContext.organization.id;
    await requireTenantFeature(activeOrgId, 'clients');

    const dbClients = await measureServerTiming('clients/query', () =>
      prisma.client.findMany({
        where: {
          organizationId: activeOrgId,
          ...(includeArchived ? {} : { status: { not: 'archived' } }),
        },
        select: {
          id: true,
          organizationId: true,
          companyName: true,
          document: true,
          documentType: true,
          contactName: true,
          email: true,
          phone: true,
          status: true,
          notes: true,
          responsibleUser: true,
          createdAt: true,
        },
        orderBy: {
          createdAt: 'desc',
        },
      }),
      { includeArchived },
    );

    return dbClients.map(mapDbClientToClient);
  } catch (err) {
    logServerError('Error fetching clients:', err);
    throw new Error('Não foi possível carregar os dados. Tente novamente.');
  }
}

export async function createClient(data: {
  name: string;
  companyName: string;
  cnpj?: string;
  phone?: string;
  email?: string;
  responsibleUser?: string;
  commercialStatus: ClientStatus;
  notes?: string;
}, expectedOrg: string, intent: string): Promise<{ success: boolean; data?: Client; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Operação disponível apenas no modo database.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = expectedCompany(session, expectedOrg);
    const executorId = session.user.id;
    const membership = await requireTenantFeature(activeOrgId, 'clients', true);


    if (!['lead', 'onboarding', 'active', 'inactive', 'archived'].includes(data.commercialStatus)) throw new Error('Status de cliente inválido.');
    // Validate required fields
    if (!data.companyName.trim()) {
      return { success: false, error: 'Nome da empresa / Razão social é obrigatório.' };
    }
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
      return { success: false, error: 'Formato de e-mail inválido.' };
    }

    const dbClient = await writeInContext({ session, expectedOrg, membership }, async tx => {
      const receipt = await claimIntent(tx, activeOrgId, executorId, 'client', intent, data);
      if (receipt.replay) return tx.client.findFirstOrThrow({ where: { id: receipt.resultId, organizationId: activeOrgId } });
      if (data.commercialStatus !== 'archived') await enforceClientLimit(tx, activeOrgId);
      const record = await tx.client.create({
        data: {
          id: receipt.resultId,
          organizationId: activeOrgId,
          companyName: data.companyName,
          contactName: data.name,
          document: data.cnpj || null,
          documentType: data.cnpj ? (/^\d{11}$/.test(data.cnpj.replace(/[.\s/\-]/g, '')) ? 'cpf' : 'cnpj') : null,
          phone: data.phone || null,
          email: data.email || null,
          status: data.commercialStatus,
          archivedAt: data.commercialStatus === 'archived' ? new Date() : null,
          notes: data.notes || null,
          responsibleUser: (await resolveResponsible(activeOrgId, data.responsibleUser, tx))?.name || null,
        },
      });

      // Create Audit Log
      await tx.auditLog.create({
        data: {
          action: tenantAuditAction('CLIENT_CREATED', membership),
          target: record.id,
          organizationId: activeOrgId,
          userId: executorId,
        },
      });
      return record;
    });

    return { success: true, data: mapDbClientToClient(dbClient) };
  } catch (error) {
    logServerError('Error in createClient server action:', error);
    return {
      success: false,
      error: actionError(error, 'Não foi possível cadastrar o cliente. Verifique os dados e tente novamente.')
    };
  }
}

export async function updateClient(
  id: string,
  data: {
    name: string;
    companyName: string;
    cnpj?: string;
    phone?: string;
    email?: string;
    responsibleUser?: string;
    commercialStatus: ClientStatus;
    notes?: string;
  },
  expectedOrg: string,
): Promise<{ success: boolean; data?: Client; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Operação disponível apenas no modo database.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = expectedCompany(session, expectedOrg);
    const executorId = session.user.id;
    const membership = await requireTenantFeature(activeOrgId, 'clients', true);


    if (!['lead', 'onboarding', 'active', 'inactive', 'archived'].includes(data.commercialStatus)) throw new Error('Status de cliente inválido.');
    // Validate required fields
    if (!data.companyName.trim()) {
      return { success: false, error: 'Nome da empresa / Razão social é obrigatório.' };
    }
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
      return { success: false, error: 'Formato de e-mail inválido.' };
    }

    // Update client with multi-tenant check
    const existingClient = await prisma.client.findFirst({
      where: { id, organizationId: activeOrgId }
    });
    if (!existingClient) {
      return { success: false, error: 'Cliente não encontrado ou acesso negado.' };
    }

    const dbClient = await writeInContext({ session, expectedOrg, membership }, async tx => {
      if (existingClient.status === 'archived' && data.commercialStatus !== 'archived') await enforceClientLimit(tx, activeOrgId);
      const record = await tx.client.update({
        where: { id, organizationId: activeOrgId },
        data: {
          companyName: data.companyName,
          contactName: data.name,
          document: data.cnpj || null,
          documentType: data.cnpj ? (/^\d{11}$/.test(data.cnpj.replace(/[.\s/\-]/g, '')) ? 'cpf' : 'cnpj') : null,
          phone: data.phone || null,
          email: data.email || null,
          status: data.commercialStatus,
          archivedAt: data.commercialStatus === 'archived' ? new Date() : null,
          notes: data.notes || null,
          responsibleUser: (await resolveResponsible(activeOrgId, data.responsibleUser, tx))?.name || null,
        },
      });

      // Create Audit Log
      await tx.auditLog.create({
        data: {
          action: tenantAuditAction('CLIENT_UPDATED', membership),
          target: record.id,
          organizationId: activeOrgId,
          userId: executorId,
        },
      });
      return record;
    });

    return { success: true, data: mapDbClientToClient(dbClient) };
  } catch (error) {
    logServerError('Error in updateClient server action:', error);
    return {
      success: false,
      error: actionError(error, 'Não foi possível atualizar o cliente. Tente novamente.')
    };
  }
}

export async function archiveClient(id: string, expectedOrg: string): Promise<{ success: boolean; data?: Client; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Operação disponível apenas no modo database.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = expectedCompany(session, expectedOrg);
    const executorId = session.user.id;
    const membership = await requireTenantFeature(activeOrgId, 'clients', true);

    const existingClient = await prisma.client.findFirst({
      where: { id, organizationId: activeOrgId }
    });
    if (!existingClient) {
      return { success: false, error: 'Cliente não encontrado ou acesso negado.' };
    }

    const dbClient = await writeInContext({ session, expectedOrg, membership }, async tx => {
      const record = await tx.client.update({
        where: { id, organizationId: activeOrgId },
        data: {
          status: 'archived',
          archivedAt: new Date(),
          portalTokenHash: null,
          portalExpiresAt: null,
        },
      });

      // Create Audit Log
      await tx.auditLog.create({
        data: {
          action: tenantAuditAction('CLIENT_ARCHIVED', membership),
          target: record.id,
          organizationId: activeOrgId,
          userId: executorId,
        },
      });
      return record;
    });

    return { success: true, data: mapDbClientToClient(dbClient) };
  } catch (error) {
    logServerError('Error in archiveClient server action:', error);
    return {
      success: false,
      error: actionError(error, 'Erro ao arquivar cliente.')
    };
  }
}

export async function restoreClient(id: string, expectedOrg: string): Promise<{ success: boolean; data?: Client; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Operação disponível apenas no modo database.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = expectedCompany(session, expectedOrg);
    const executorId = session.user.id;
    const membership = await requireTenantFeature(activeOrgId, 'clients', true);

    const existingClient = await prisma.client.findFirst({
      where: { id, organizationId: activeOrgId }
    });
    if (!existingClient) {
      return { success: false, error: 'Cliente não encontrado ou acesso negado.' };
    }

    const dbClient = await writeInContext({ session, expectedOrg, membership }, async tx => {
      if (existingClient.status === 'archived') await enforceClientLimit(tx, activeOrgId);
      const record = await tx.client.update({
        where: { id, organizationId: activeOrgId },
        data: {
          status: 'active',
          archivedAt: null,
        },
      });

      // Create Audit Log
      await tx.auditLog.create({
        data: {
          action: tenantAuditAction('CLIENT_RESTORED', membership),
          target: record.id,
          organizationId: activeOrgId,
          userId: executorId,
        },
      });
      return record;
    });

    return { success: true, data: mapDbClientToClient(dbClient) };
  } catch (error) {
    logServerError('Error in restoreClient server action:', error);
    return {
      success: false,
      error: actionError(error, 'Erro ao restaurar cliente.')
    };
  }
}

export async function getTenantMembers(feature: 'clients' | 'publications' = 'clients'): Promise<{ id: string; name: string }[]> {
  if (!isDatabaseDataMode) return [];

  try {
    const tenantContext = await getCurrentDatabaseTenantContext();
    if (!tenantContext) throw new Error('Unauthorized tenant context.');
    const activeOrgId = tenantContext.organization.id;
    await requireTenantFeature(activeOrgId, feature);

    const members = await measureServerTiming('members/query', () =>
      prisma.member.findMany({
        where: { organizationId: activeOrgId, disabledAt: null, user: { disabledAt: null } },
        select: {
        user: {
          select: {
            id: true,
            name: true,
          },
        },
        },
        orderBy: {
          createdAt: 'asc',
        },
      }),
    );

    return members
      .map((m) => ({
        id: m.user.id,
        name: m.user.name || 'Sem nome',
      }))
      .filter((u) => u.name);
  } catch (error) {
    logServerError('Error fetching tenant members:', error);
    throw new Error('Não foi possível carregar os dados. Tente novamente.');
  }
}

export async function getClientById(clientId: string): Promise<Client | null> {
  if (!isDatabaseDataMode) return null;

  try {
    const activeOrgId = await getActiveOrganizationId();
    await requireTenantFeature(activeOrgId, 'clients', false);

    const client = await prisma.client.findFirst({
      where: {
        id: clientId,
        organizationId: activeOrgId,
        archivedAt: null,
      },
    });

    if (!client) return null;
    return mapDbClientToClient(client);
  } catch (error) {
    logServerError('Error in getClientById:', error);
    throw new Error('Não foi possível carregar o cliente. Tente novamente.');
  }
}

export async function getClientSignals() {
  const context = await getCurrentDatabaseTenantContext();
  if (!context?.features.clients || (!context.features.tasks && !context.features.publications)) return {};
  const today = operationalToday();
  const clients = await prisma.client.findMany({
    where: { organizationId: context.organization.id, archivedAt: null, status: { not: 'archived' } },
    select: {
      id: true,
      tasks: context.features.tasks ? { where: { archivedAt: null, status: { in: openTaskStatuses, not: 'overdue' }, dueDate: { gte: today } }, take: 1,
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], select: { id: true, title: true, dueDate: true } } : false,
      _count: { select: {
        tasks: context.features.tasks ? { where: { archivedAt: null, status: { in: openTaskStatuses }, OR: [{ status: 'overdue' }, { dueDate: { lt: today } }] } } : false,
        publications: context.features.publications ? { where: { archivedAt: null, status: { in: approvalStatuses } } } : false,
      } },
    },
  });
  return Object.fromEntries(clients.map(({ id, tasks, _count }) => {
    const next = tasks?.[0];
    return [id, { next: next?.dueDate ? { id: next.id, title: next.title, date: taskDay(next.dueDate) } : null, late: _count.tasks ?? 0, pending: _count.publications ?? 0 }];
  }));
}

export async function getClientProfileDbData(clientId: string) {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Apenas em modo database.' };
  }

  try {
    const activeOrgId = await getActiveOrganizationId();
    await requireTenantFeature(activeOrgId, 'clients', false);

    // 1. Fetch Client
    const client = await getClientById(clientId);
    if (!client) {
      return { success: false, error: 'Cliente não encontrado ou não pertence à organização ativa.' };
    }

    // 2. Fetch Tasks
    const context = await getCurrentDatabaseTenantContext();
    const features = context?.organization.id === activeOrgId ? context.features : null;
    const [dbTasks, clientPublications, portal] = await Promise.all([features?.tasks ? prisma.task.findMany({
      where: {
        clientId,
        organizationId: activeOrgId,
        archivedAt: null,
      },
      include: { assignedUser: { select: { name: true } } },
      orderBy: {
        createdAt: 'desc',
      },
    }) : [], features?.publications ? prisma.publication.findMany({
      where: { clientId, organizationId: activeOrgId, archivedAt: null, status: { not: 'archived' } },
      select: { id: true, revision: true, scheduledDate: true, status: true, caption: true, createdAt: true, updatedAt: true },
      orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }],
    }) : [], features?.publications ? prisma.client.findFirst({ where: { id: clientId, organizationId: activeOrgId },
      select: { portalExpiresAt: true } }) : null]);

    const tasks = dbTasks.map((t) => ({
      id: t.id,
      version: t.version,
      organizationId: t.organizationId,
      clientId: t.clientId || '',
      clientName: client.companyName,
      title: t.title,
      description: t.description || '',
      status: t.status as TaskStatus,
      priority: t.priority as TaskPriority,
      dueDate: t.dueDate ? t.dueDate.toISOString().split('T')[0] : '',
      completedAt: t.completedAt ? t.completedAt.toISOString() : undefined,
      responsibleUser: t.assignedUser?.name || '',
      createdAt: t.createdAt.toISOString(),
    }));

    const targets = [clientId, ...tasks.map(task => task.id), ...clientPublications.map(publication => publication.id)];
    // 3. Fetch recent history for this client's visible records.
    const dbAuditLogs = await prisma.auditLog.findMany({
      where: {
        target: { in: targets },
        organizationId: activeOrgId,
      },
      orderBy: {
        createdAt: 'desc',
      },
      take: 50,
    });

    const actorIds = [...new Set(dbAuditLogs.flatMap(log => log.userId ? [log.userId] : []))];
    const actors = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } }) : [];
    const actorNames = new Map(actors.map(actor => [actor.id, actor.name]));
    const labels: Record<string, string> = {
      CLIENT_CREATED: 'Cliente cadastrado', CLIENT_UPDATED: 'Cadastro atualizado', TASK_CREATED: 'Tarefa criada',
      CLIENT_SERVICES_UPDATED: 'Serviços contratados atualizados',
      TASK_UPDATED: 'Tarefa atualizada', TASK_COMPLETED: 'Tarefa concluída', TASK_REOPENED: 'Tarefa reaberta',
      PUBLICATION_CREATED: 'Publicação criada', PUBLICATION_UPDATED: 'Publicação atualizada',
      PUBLIC_APPROVAL_APPROVED_EXTERNAL: 'Publicação aprovada', PUBLIC_APPROVAL_CHANGES_REQUESTED_EXTERNAL: 'Alteração solicitada',
      CLIENT_PORTAL_LINK_CREATED: 'Link do portal gerado', CLIENT_PORTAL_LINK_REVOKED: 'Acesso ao portal revogado',
    };
    const taskNames = new Map(tasks.map(task => [task.id, task.title]));
    const history = dbAuditLogs.map((log) => ({
      id: log.id,
      title: labels[log.action.replace(/^\[SIMULACAO_OPERADOR\] /, '').split(':')[0]] ?? 'Registro atualizado',
      description: [log.target ? taskNames.get(log.target) : null, log.userId ? actorNames.get(log.userId) ?? 'Usuário removido' : 'Cliente externo'].filter(Boolean).join(' · '),
      type: 'client_created' as const,
      organizationId: log.organizationId,
      clientId,
      createdAt: log.createdAt.toISOString(),
    }));

    return {
      success: true,
      client,
      tasks,
      history,
      publications: clientPublications.map(publication => ({ ...publication, createdAt: publication.createdAt.toISOString(), updatedAt: publication.updatedAt.toISOString() })),
      tasksEnabled: !!features?.tasks,
      publicationsEnabled: !!features?.publications,
      portalExpiresAt: portal?.portalExpiresAt?.toISOString() ?? null,
    };
  } catch (error) {
    logServerError('Error in getClientProfileDbData:', error);
    return {
      success: false,
      error: actionError(error, 'Erro ao obter dados do cliente.')
    };
  }
}
