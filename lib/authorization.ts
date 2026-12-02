import prisma from './prisma';
import { validateTenantAccess } from './tenant';
import { getPlanDefaultFeatures, writableRoles, type OperationalFeature } from './organization-policy';

export async function requireTenantFeature(organizationId: string, feature: OperationalFeature, write = false) {
  const membership = await validateTenantAccess(organizationId);
  if (write && !writableRoles.has(membership.role)) throw new Error('Seu papel permite apenas leitura.');
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, include: { features: true } });
  if (!organization || !organization.isActive || organization.archivedAt) throw new Error('Organização indisponível.');
  const enabled = organization.features?.[feature] ?? getPlanDefaultFeatures(organization.planId as 'starter' | 'pro' | 'enterprise')[feature];
  if (!enabled) throw new Error(`Módulo ${feature} desabilitado para esta organização.`);
  return membership;
}

export async function resolveResponsible(organizationId: string, value?: string) {
  if (!value) return null;
  const members = await prisma.member.findMany({
    where: { organizationId, OR: [{ userId: value }, { user: { name: value } }] },
    select: { userId: true, user: { select: { name: true } } },
  });
  if (members.length !== 1) throw new Error('Responsável inválido ou ambíguo nesta organização.');
  return { id: members[0].userId, name: members[0].user.name };
}

export async function requireClientRelation(organizationId: string, clientId: string) {
  const client = await prisma.client.findFirst({ where: { id: clientId, organizationId, archivedAt: null, status: { not: 'archived' } } });
  if (!client) throw new Error('Cliente inválido ou de outra organização.');
  return client;
}

export function tenantAuditAction(action: string, membership: { viaOperatorBypass?: boolean }) {
  return membership.viaOperatorBypass ? `[SIMULACAO_OPERADOR] ${action}` : action;
}
