'use server';

import { Prisma } from '@prisma/client';
import { pageScope, windowFor, literal } from '../../lib/page-query';
import { viewFilters, type ViewFilters } from '../../lib/workspace-views';
import { claimIntent } from '../../lib/write-intent';
import { tenantAuditAction, requireTenantFeature, resolveResponsible } from '../../lib/authorization';
import { logServerError, actionError } from '../../lib/action-errors';
import { clientLimits } from '../../lib/organization-policy';
import { enforceClientLimit } from '../../lib/client-limit';
import prisma from '../../lib/prisma';
import { writeInContext, expectedCompany } from '../../lib/write-context';
import { getSession, getActiveOrganizationId } from '../../lib/tenant';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { measureServerTiming } from '../../lib/performance';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import type { Client, ClientStatus, TaskStatus, TaskPriority } from '../../types';
import { operationalToday, taskDay } from '../../lib/task-template-plan';
import { approvalStatuses, openTaskStatuses, publicationHref, taskHref } from '../../lib/workspace-views';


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
  responsibleUserId?: string | null;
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
    responsibleUserId: dbClient.responsibleUserId || undefined,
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
        take: 24,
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
          responsibleUser: true, responsibleUserId: true,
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
      const responsible = await resolveResponsible(activeOrgId, data.responsibleUser, tx);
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
          ...(responsible !== undefined && { responsibleUser: responsible?.name || null, responsibleUserId: responsible?.id ?? null }),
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
      const responsible = data.responsibleUser === 'keep' ? undefined : await resolveResponsible(activeOrgId, data.responsibleUser, tx);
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
          ...(responsible !== undefined && { responsibleUser: responsible?.name || null, responsibleUserId: responsible?.id ?? null }),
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
    if (!['clients', 'publications'].includes(feature) || !tenantContext.features[feature]) throw new Error('Acesso indisponível.');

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

export async function clientChoices({ org, search, selected }: { org: string; search: string; selected: string }, requested: number) {
  await pageScope(org, 'clients');
  if (typeof selected !== 'string') throw new Error('Cliente inválido.');
  const base = { organizationId: org, archivedAt: null, status: { not: 'archived' } };
  const where = { ...base, companyName: { contains: literal(search.trim().slice(0, 140)), mode: 'insensitive' as const } };
  const select = { id: true, companyName: true, contactName: true };
  const info = windowFor(await prisma.client.count({ where }), requested);
  const rows = await prisma.client.findMany({ where, select, take: info.take, skip: info.skip, orderBy: [{ companyName: 'asc' }, { id: 'asc' }] });
  if (selected && !rows.some(row => row.id === selected)) {
    const current = await prisma.client.findFirst({ where: { ...base, id: selected }, select });
    if (current) rows.unshift(current);
  }
  return { ...info, rows: rows.map(({ id, companyName, contactName }) => ({ id, companyName, name: contactName ?? '', logoUrl: undefined })) };
}

export async function clientPage(query: { org: string; filters: ViewFilters }, requested: number) {
  const { org } = query;
  const { organization } = await pageScope(org, 'clients');
  const { search, status } = viewFilters('clients', query.filters);
  const pattern = '%' + literal(search) + '%';
  const digits = /^[\d.\-/\s]+$/.test(search) ? search.replace(/\D/g, '') : '';
  const match = Prisma.sql`"organizationId" = ${org} ${search ? Prisma.sql`AND (
    "companyName" ILIKE ${pattern} OR "contactName" ILIKE ${pattern} OR email ILIKE ${pattern}
    ${digits ? Prisma.sql`OR regexp_replace(document, '[^0-9]', '', 'g') LIKE ${'%' + digits + '%'}` : Prisma.empty})` : Prisma.empty}`;
  const condition = status === 'all' ? Prisma.sql`status <> 'archived'`
    : status === 'portfolio' ? Prisma.sql`status IN ('active', 'onboarding')` : Prisma.sql`status = ${status}`;
  const result = await prisma.$transaction(async tx => {
    const groups = await tx.$queryRaw<{ status: string; n: number }[]>`
      SELECT status, count(*)::int n FROM client WHERE ${match} GROUP BY status`;
    const counts: Record<string, number> = { all: 0, portfolio: 0 };
    for (const group of groups) {
      counts[group.status] = group.n;
      if (group.status !== 'archived') counts.all += group.n;
      if (['active', 'onboarding'].includes(group.status)) counts.portfolio += group.n;
    }
    const info = windowFor(counts[status] ?? 0, requested);
    const rows = await tx.$queryRaw<Parameters<typeof mapDbClientToClient>[0][]>`
      SELECT id, "organizationId", "companyName", document, "documentType", "contactName", email, phone,
        status, notes, "responsibleUser", "responsibleUserId", "createdAt" FROM client WHERE ${match} AND ${condition}
      ORDER BY "createdAt" DESC, id DESC LIMIT ${info.take} OFFSET ${info.skip}`;
    const used = search ? await tx.client.count({ where: { organizationId: org, status: { not: 'archived' } } }) : counts.all;
    return { ...info, rows: rows.map(mapDbClientToClient), counts, used, limit: clientLimits[organization.planId] ?? clientLimits.starter };
  }, { isolationLevel: 'RepeatableRead' });
  return { ...result, signals: await getClientSignals(org, result.rows.map(row => row.id)) };
}

async function getClientSignals(org: string, ids: string[]) {
  const context = await getCurrentDatabaseTenantContext();
  if (!ids.length || context?.organization.id !== org || !context.features.clients || (!context.features.tasks && !context.features.publications)) return {};
  const today = operationalToday();
  const clients = await prisma.client.findMany({
    where: { id: { in: ids }, organizationId: org, archivedAt: null, status: { not: 'archived' } },
    select: {
      id: true,
      tasks: context.features.tasks ? { where: { organizationId: org, archivedAt: null, status: { in: openTaskStatuses, not: 'overdue' }, dueDate: { gte: today } }, take: 1,
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], select: { id: true, title: true, dueDate: true } } : false,
      _count: { select: {
        tasks: context.features.tasks ? { where: { organizationId: org, archivedAt: null, status: { in: openTaskStatuses }, OR: [{ status: 'overdue' }, { dueDate: { lt: today } }] } } : false,
        publications: context.features.publications ? { where: { organizationId: org, archivedAt: null, status: { in: approvalStatuses } } } : false,
      } },
    },
  });
  return Object.fromEntries(clients.map(({ id, tasks, _count }) => {
    const next = tasks?.[0];
    return [id, { next: next?.dueDate ? { id: next.id, title: next.title, date: taskDay(next.dueDate) } : null, late: _count.tasks ?? 0, pending: _count.publications ?? 0 }];
  }));
}

type ProfileKey = { org: string; clientId: string };

export async function profileMembers({ org }: { org: string }) {
  await pageScope(org, 'clients');
  await pageScope(org, 'tasks');
  return { ...windowFor(1, 1), members: await getTenantMembers() };
}

export async function profileSummary({ org, clientId }: ProfileKey) {
  const { features } = await pageScope(org, 'clients');
  if (!clientId || typeof clientId !== 'string') throw new Error('Cliente inválido.');
  const today = operationalToday();
  const where = { organizationId: org, archivedAt: null };
  const record = await prisma.client.findFirst({
    where: { ...where, id: clientId },
    select: {
      id: true, _count: { select: {
        tasks: features.tasks ? { where } : false,
        publications: features.publications ? { where: { ...where, status: { in: approvalStatuses } } } : false,
      } },
      tasks: features.tasks ? { where: { ...where, status: { in: openTaskStatuses, not: 'overdue' }, dueDate: { gte: today } },
        select: { title: true, id: true, dueDate: true }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: 1 } : false,
      publications: features.publications ? { where: { ...where, status: { notIn: ['posted','published','archived'] }, scheduledDate: { gte: taskDay(today) } },
        select: { id: true, scheduledDate: true }, orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }], take: 1 } : false,
    },
  });
  if (!record) throw new Error('Cliente indisponível.');
  const late = features.tasks ? await prisma.task.count({ where: { ...where, clientId, status: { in: openTaskStatuses },
    OR: [{ status: 'overdue' }, { dueDate: { lt: today } }] } }) : 0;
  const task = record.tasks?.[0], publication = record.publications?.[0];
  const next = [
    ...(task?.dueDate ? [{ date: taskDay(task.dueDate), label: task.title, href: taskHref(task.id) }] : []),
    ...(publication ? [{ date: publication.scheduledDate, label: 'Publicação', href: publicationHref(publication.id) }] : []),
  ].sort((a, b) => a.date.localeCompare(b.date))[0];
  return { ...windowFor(1, 1), late, next, pending: record._count?.publications ?? 0, taskCount: record._count?.tasks ?? 0 };
}

export async function profileHeader(key: ProfileKey) {
  const { org, clientId } = key;
  if (!clientId || typeof clientId !== 'string') throw new Error('Cliente inválido.');
  const { features } = await pageScope(org, 'clients');
  const [client, summary] = await Promise.all([
    prisma.client.findFirstOrThrow({ where: { id: clientId, organizationId: org, archivedAt: null },
      select: { id: true, organizationId: true, companyName: true, document: true, documentType: true, contactName: true,
        email: true, phone: true, status: true, notes: true, responsibleUser: true, responsibleUserId: true, createdAt: true, portalExpiresAt: true } }),
    profileSummary(key),
  ]);
  return { client: mapDbClientToClient(client), summary, tasks: features.tasks, publications: features.publications,
    expiry: features.publications ? client.portalExpiresAt?.toISOString() ?? null : null };
}

export async function profileTab({ org, clientId, tab }: ProfileKey & { tab: string }, requested: number) {
  const { features } = await pageScope(org, 'clients');
  if (!clientId || typeof clientId !== 'string') throw new Error('Cliente inválido.');
  const where = { organizationId: org, clientId, archivedAt: null };
  const pubWhere = { ...where, status: { not: 'archived' } };
  return prisma.$transaction(async tx => {
    await tx.client.findFirstOrThrow({ where: { id: clientId, organizationId: org, archivedAt: null }, select: { id: true } });
    if (tab === 'tarefas' && features.tasks) {
      const info = windowFor(await tx.task.count({ where }), requested);
      const tasks = await tx.task.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: info.take, skip: info.skip,
        select: { id: true, version: true, title: true, description: true, dueDate: true, status: true, priority: true,
          assignedUser: { select: { name: true } } } });
      return { ...info, tasks: tasks.map(({ assignedUser, ...t }) => ({ ...t, responsibleUser: assignedUser?.name ?? '',
        status: t.status as TaskStatus, priority: t.priority as TaskPriority, dueDate: t.dueDate ? taskDay(t.dueDate) : '' })) };
    }
    if (tab === 'publicacoes' && features.publications) {
      const info = windowFor(await tx.publication.count({ where: pubWhere }), requested);
      const publications = await tx.publication.findMany({ where: pubWhere, orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }],
        take: info.take, skip: info.skip, select: { id: true, revision: true, scheduledDate: true, status: true, caption: true } });
      return { ...info, publications };
    }
    if (tab !== 'historico') throw new Error('Aba indisponível.');
    const targets = Prisma.sql`a."organizationId"=${org} AND (a.target=${clientId}
      ${features.tasks ? Prisma.sql`OR EXISTS (SELECT 1 FROM task t WHERE t.id=a.target AND t."organizationId"=${org}
        AND t."clientId"=${clientId} AND t."archivedAt" IS NULL)` : Prisma.empty}
      ${features.publications ? Prisma.sql`OR EXISTS (SELECT 1 FROM publication p WHERE p.id=a.target AND p."organizationId"=${org}
        AND p."clientId"=${clientId} AND p."archivedAt" IS NULL AND p.status<>'archived')` : Prisma.empty})`;
    const [count] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int n FROM audit_log a WHERE ${targets}`;
    const info = windowFor(count.n, requested);
    const rows = await tx.$queryRaw<{ id: string; action: string; actor: string; title: string | null; createdAt: Date }[]>`
      SELECT a.id, a.action, a."createdAt", CASE WHEN a."userId" IS NULL THEN 'Cliente externo' ELSE coalesce(u.name,'Usuário removido') END actor,
        ${features.tasks ? Prisma.sql`(SELECT title FROM task WHERE id=a.target AND "organizationId"=${org} AND "clientId"=${clientId} AND "archivedAt" IS NULL)` : Prisma.sql`NULL`} title
      FROM audit_log a LEFT JOIN "user" u ON a."userId"=u.id WHERE ${targets}
      ORDER BY a."createdAt" DESC, a.id DESC LIMIT ${info.take} OFFSET ${info.skip}`;
    const labels: Record<string, string> = {
      CLIENT_CREATED: 'Cliente cadastrado', CLIENT_UPDATED: 'Cadastro atualizado', TASK_CREATED: 'Tarefa criada',
      CLIENT_SERVICES_UPDATED: 'Serviços contratados atualizados',
      TASK_UPDATED: 'Tarefa atualizada', TASK_COMPLETED: 'Tarefa concluída', TASK_REOPENED: 'Tarefa reaberta',
      PUBLICATION_CREATED: 'Publicação criada', PUBLICATION_UPDATED: 'Publicação atualizada',
      PUBLIC_APPROVAL_APPROVED_EXTERNAL: 'Publicação aprovada', PUBLIC_APPROVAL_CHANGES_REQUESTED_EXTERNAL: 'Alteração solicitada',
      CLIENT_PORTAL_LINK_CREATED: 'Link do portal gerado', CLIENT_PORTAL_LINK_REVOKED: 'Acesso ao portal revogado',
    };
    return { ...info, history: rows.map(row => ({ id: row.id,
      title: labels[row.action.replace(/^\[SIMULACAO_OPERADOR\] /, '').split(':')[0]] ?? 'Registro atualizado',
      description: [row.title, row.actor].filter(Boolean).join(' · '), createdAt: row.createdAt.toISOString() })) };
  }, { isolationLevel: 'RepeatableRead' });
}
