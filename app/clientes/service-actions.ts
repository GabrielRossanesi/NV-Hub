'use server';

import type { Prisma } from '@prisma/client';
import { permissionDecision } from '../../lib/access-policy';
import { actionError, logServerError } from '../../lib/action-errors';
import { requireTenantFeature, tenantAuditAction } from '../../lib/authorization';
import { suggestedServiceNames, type CatalogChange, type ClientServicesView, type CompanyServiceView } from '../../lib/company-services';
import { isDatabaseDataMode } from '../../lib/data-mode';
import prisma from '../../lib/prisma';
import { getActiveOrganizationId, validateTenantAccess } from '../../lib/tenant';
import { serializable } from '../../lib/transaction';

const serviceSelect = { id: true, name: true, archivedAt: true } as const;

type ServicesDb = Pick<Prisma.TransactionClient, 'companyService' | 'client'>;

function serviceView(service: { id: string; name: string; archivedAt: Date | null }): CompanyServiceView {
  return { id: service.id, name: service.name, active: service.archivedAt === null };
}

function failure(error: unknown) {
  logServerError('client.services', error);
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  if (code === 'P2002') return { success: false as const, error: 'Já existe um serviço com esse nome. Confira também os inativos.' };
  if (code === 'P2021' || code === 'P2022') return { success: false as const, error: 'O catálogo de serviços precisa ser ativado no banco deste ambiente.' };
  return { success: false as const, error: actionError(error, 'Não foi possível acessar os serviços. Tente novamente.') };
}

async function activeOrganization(expectedId: string) {
  if (!isDatabaseDataMode) throw new Error('Serviços contratados estão disponíveis no ambiente conectado ao banco.');
  const id = await getActiveOrganizationId();
  if (id !== expectedId) throw new Error('A empresa selecionada mudou. Atualize a página para continuar.');
  return id;
}

async function readCatalog(db: ServicesDb, organizationId: string, onlyActive = false) {
  const services = await db.companyService.findMany({
    where: { organizationId, ...(onlyActive ? { archivedAt: null } : {}) },
    select: serviceSelect,
    orderBy: [{ nameKey: 'asc' }, { id: 'asc' }],
  });
  return services.map(serviceView);
}

function serviceName(value: unknown) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Informe um nome de 2 a 100 caracteres.');
  const name = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 100) throw new Error('Informe um nome de 2 a 100 caracteres.');
  return { name, nameKey: name.normalize('NFKC').toLocaleLowerCase('pt-BR') };
}

export async function getCompanyServices(expectedOrganizationId: string) {
  try {
    const organizationId = await activeOrganization(expectedOrganizationId);
    await validateTenantAccess(organizationId);
    return { success: true as const, services: await readCatalog(prisma, organizationId) };
  } catch (error) {
    return failure(error);
  }
}

export async function changeCompanyServices(expectedOrganizationId: string, change: CatalogChange) {
  try {
    const organizationId = await activeOrganization(expectedOrganizationId);
    const member = await validateTenantAccess(organizationId);
    if (member.role !== 'admin' && member.role !== 'owner') throw new Error('Somente administradores podem alterar o catálogo.');
    if (!change || typeof change !== 'object') throw new Error('Alteração de catálogo inválida.');
    const services = await serializable(async tx => {
      if (change.type === 'suggestions') {
        const { count } = await tx.companyService.createMany({
          data: suggestedServiceNames.map(name => ({ organizationId, ...serviceName(name) })),
          skipDuplicates: true,
        });
        if (count) await tx.auditLog.create({ data: {
          organizationId, userId: member.userId, action: tenantAuditAction('COMPANY_SERVICES_SUGGESTED', member), details: { count },
        } });
      } else if (change.type === 'save' || change.type === 'availability') {
        let id = change.id;
        if (change.type === 'save' && id === undefined) {
          const service = await tx.companyService.create({ data: { organizationId, ...serviceName(change.name) }, select: { id: true } });
          id = service.id;
        } else {
          if (typeof id !== 'string' || !id || (change.type === 'availability' && typeof change.active !== 'boolean')) {
            throw new Error('Serviço inválido.');
          }
          const { count } = await tx.companyService.updateMany({
            where: { organizationId, id },
            data: change.type === 'save' ? serviceName(change.name) : { archivedAt: change.active ? null : new Date() },
          });
          if (!count) throw new Error('Serviço não encontrado nesta empresa.');
        }
        await tx.auditLog.create({ data: {
          organizationId, userId: member.userId, target: id,
          action: tenantAuditAction(change.type === 'save' ? 'COMPANY_SERVICE_SAVED' : change.active ? 'COMPANY_SERVICE_ACTIVATED' : 'COMPANY_SERVICE_ARCHIVED', member),
        } });
      } else {
        throw new Error('Alteração de catálogo inválida.');
      }
      return readCatalog(tx, organizationId);
    });
    return { success: true as const, services };
  } catch (error) {
    return failure(error);
  }
}

async function readClient(db: ServicesDb, organizationId: string, clientId: string) {
  if (typeof clientId !== 'string' || !clientId) throw new Error('Cliente inválido.');
  const client = await db.client.findFirst({
    where: { organizationId, id: clientId, archivedAt: null, status: { not: 'archived' } },
    select: { status: true, contractedServices: { select: { service: { select: serviceSelect } } } },
  });
  if (!client) throw new Error('Cliente não encontrado nesta empresa.');
  return {
    isActive: client.status === 'active',
    assigned: client.contractedServices.map(({ service }) => serviceView(service)).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
  };
}

export async function getClientServices(expectedOrganizationId: string, clientId: string) {
  try {
    const organizationId = await activeOrganization(expectedOrganizationId);
    const member = await requireTenantFeature(organizationId, 'clients');
    const client = await readClient(prisma, organizationId, clientId);
    const canManage = client.isActive && permissionDecision(member.role, 'clients.write', member.permissionOverrides).allowed;
    const data: ClientServicesView = { ...client, canManage, available: canManage ? await readCatalog(prisma, organizationId, true) : [] };
    return { success: true as const, data };
  } catch (error) {
    return failure(error);
  }
}

function serviceIds(value: unknown) {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string' || !id || id.length > 64)) throw new Error('Seleção de serviços inválida.');
  return new Set(value as string[]);
}

function sameSelection(a: Set<string>, b: Set<string>) {
  return a.size === b.size && [...a].every(id => b.has(id));
}

export async function saveClientServices(expectedOrganizationId: string, clientId: string, selectedIds: string[], previousIds: string[]) {
  try {
    const organizationId = await activeOrganization(expectedOrganizationId);
    const member = await requireTenantFeature(organizationId, 'clients', true);
    const selected = serviceIds(selectedIds);
    const previous = serviceIds(previousIds);
    const data = await serializable(async tx => {
      const client = await readClient(tx, organizationId, clientId);
      if (!client.isActive) throw new Error('Ative o cliente para editar os serviços contratados.');
      const current = new Set(client.assigned.map(service => service.id));
      const available = await readCatalog(tx, organizationId, true);
      const view: ClientServicesView = { ...client, available, canManage: true };
      if (sameSelection(current, selected)) return view;
      if (!sameSelection(current, previous)) throw new Error('Os serviços deste cliente mudaram. Clique em Atualizar seleção e tente novamente.');

      const added = [...selected].filter(id => !current.has(id));
      const removed = [...current].filter(id => !selected.has(id));
      const availableIds = new Set(available.map(service => service.id));
      if (added.some(id => !availableIds.has(id))) throw new Error('Um serviço selecionado deixou de estar disponível. Clique em Atualizar seleção para revisar.');

      if (removed.length) await tx.clientService.deleteMany({ where: { organizationId, clientId, serviceId: { in: removed } } });
      if (added.length) await tx.clientService.createMany({ data: added.map(serviceId => ({ organizationId, clientId, serviceId })) });
      await tx.auditLog.create({ data: {
        organizationId, userId: member.userId, target: clientId,
        action: tenantAuditAction('CLIENT_SERVICES_UPDATED', member), details: { added, removed },
      } });
      const assigned = [...client.assigned.filter(service => selected.has(service.id)), ...available.filter(service => added.includes(service.id))]
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      return { ...view, assigned };
    });
    return { success: true as const, data };
  } catch (error) {
    return failure(error);
  }
}
