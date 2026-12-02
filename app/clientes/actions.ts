'use server';

import { tenantAuditAction, requireTenantFeature, resolveResponsible } from '../../lib/authorization';
import { logServerError, actionError } from '../../lib/action-errors';
import { enforceClientLimit } from '../../lib/client-limit';
import { serializable } from '../../lib/transaction';
import prisma from '../../lib/prisma';
import { getSession, getActiveOrganizationId } from '../../lib/tenant';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { measureServerTiming } from '../../lib/performance';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import type { Client, ClientStatus, TaskStatus, TaskPriority } from '../../types';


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
}): Promise<{ success: boolean; data?: Client; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Operação disponível apenas no modo database.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = await getActiveOrganizationId(session);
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

    const dbClient = await serializable(async (tx) => {
      if (data.commercialStatus !== 'archived') await enforceClientLimit(tx, activeOrgId);
      const record = await tx.client.create({
        data: {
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
  }
): Promise<{ success: boolean; data?: Client; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Operação disponível apenas no modo database.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = await getActiveOrganizationId(session);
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

    const dbClient = await serializable(async (tx) => {
      if (existingClient.status === 'archived' && data.commercialStatus !== 'archived') await enforceClientLimit(tx, activeOrgId);
      const record = await tx.client.update({
        where: { id },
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

export async function archiveClient(id: string): Promise<{ success: boolean; data?: Client; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Operação disponível apenas no modo database.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = await getActiveOrganizationId(session);
    const executorId = session.user.id;
    const membership = await requireTenantFeature(activeOrgId, 'clients', true);

    const existingClient = await prisma.client.findFirst({
      where: { id, organizationId: activeOrgId }
    });
    if (!existingClient) {
      return { success: false, error: 'Cliente não encontrado ou acesso negado.' };
    }

    const dbClient = await serializable(async (tx) => {
      const record = await tx.client.update({
        where: { id },
        data: {
          status: 'archived',
          archivedAt: new Date(),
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

export async function restoreClient(id: string): Promise<{ success: boolean; data?: Client; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Operação disponível apenas no modo database.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = await getActiveOrganizationId(session);
    const executorId = session.user.id;
    const membership = await requireTenantFeature(activeOrgId, 'clients', true);

    const existingClient = await prisma.client.findFirst({
      where: { id, organizationId: activeOrgId }
    });
    if (!existingClient) {
      return { success: false, error: 'Cliente não encontrado ou acesso negado.' };
    }

    const dbClient = await serializable(async (tx) => {
      if (existingClient.status === 'archived') await enforceClientLimit(tx, activeOrgId);
      const record = await tx.client.update({
        where: { id },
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
    const features = await prisma.organizationFeature.findUnique({ where: { organizationId: activeOrgId } });
    const dbTasks = features?.tasks === false ? [] : await prisma.task.findMany({
      where: {
        clientId,
        organizationId: activeOrgId,
        archivedAt: null,
      },
      include: {
        assignedUser: true,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    const tasks = dbTasks.map((t) => ({
      id: t.id,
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

    // 3. Fetch History (Audit Logs)
    const dbAuditLogs = await prisma.auditLog.findMany({
      where: {
        target: clientId,
        organizationId: activeOrgId,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    const actorIds = [...new Set(dbAuditLogs.flatMap(log => log.userId ? [log.userId] : []))];
    const actors = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } }) : [];
    const actorNames = new Map(actors.map(actor => [actor.id, actor.name]));
    const history = dbAuditLogs.map((log) => ({
      id: log.id,
      title: log.action === 'CLIENT_CREATED' ? 'Cliente Cadastrado' : log.action === 'CLIENT_UPDATED' ? 'Cadastro Atualizado' : log.action,
      description: `Ação realizada por ${log.userId ? actorNames.get(log.userId) ?? 'Usuário removido' : 'Cliente externo'}`,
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
    };
  } catch (error) {
    logServerError('Error in getClientProfileDbData:', error);
    return {
      success: false,
      error: actionError(error, 'Erro ao obter dados do cliente.')
    };
  }
}
