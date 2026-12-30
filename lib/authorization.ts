import { permissionDecision } from './access-policy';
import prisma from './prisma';
import { validateTenantAccess } from './tenant';
import { getPlanDefaultFeatures, type OperationalFeature } from './organization-policy';
import type { Prisma } from '@prisma/client';

export async function requireTenantFeature(organizationId: string, feature: OperationalFeature, write = false) {
  const membership = await validateTenantAccess(organizationId);
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, include: { features: true } });
  if (!organization || !organization.isActive || organization.archivedAt) throw new Error('Organização indisponível.');
  const enabled = organization.features?.[feature] ?? getPlanDefaultFeatures(organization.planId as 'starter' | 'pro' | 'enterprise')[feature];
  if (!enabled) throw new Error('Este módulo está desabilitado para a organização.');
  if (!permissionDecision(membership.role, `${feature}.${write ? "write" : "read"}`, membership.permissionOverrides).allowed) throw new Error('Seu acesso não permite esta ação neste módulo.');
  return membership;
}

// Inside a transaction, pass its client so the lookup uses the reserved connection.
export async function resolveResponsible(organizationId: string, value?: string, db: Pick<Prisma.TransactionClient, 'member'> = prisma) {
  if (!value) return null;
  if (typeof value !== 'string') throw new Error('Responsável inválido.');
  const explicit = value.startsWith('id:');
  const target = explicit ? value.slice(3) : value;
  const members = await db.member.findMany({
    where: { organizationId, disabledAt: null, user: { disabledAt: null }, OR: explicit ? [{ userId: target }] : [{ userId: value }, { user: { name: value } }] },
    select: { userId: true, user: { select: { name: true } } },
  });
  if (members.length !== 1 || (explicit && members[0].userId !== target)) throw new Error('Responsável inválido ou ambíguo nesta organização.');
  return { id: members[0].userId, name: members[0].user.name };
}

export async function requireClientRelation(organizationId: string, clientId: string, db: Pick<Prisma.TransactionClient, 'client'> = prisma) {
  if (typeof clientId !== 'string' || !clientId.trim()) throw new Error('Cliente inválido ou de outra organização.');
  const client = await db.client.findFirst({ where: { id: clientId, organizationId, archivedAt: null, status: { not: 'archived' } } });
  if (!client) throw new Error('Cliente inválido ou de outra organização.');
  return client;
}

export function tenantAuditAction(action: string, membership: { viaOperatorBypass?: boolean }) {
  return membership.viaOperatorBypass ? `[SIMULACAO_OPERADOR] ${action}` : action;
}
