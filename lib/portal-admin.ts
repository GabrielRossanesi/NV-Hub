import type { Prisma } from '@prisma/client';
import { permissionDecision, parseOverrides } from './access-policy';
import { requireTenantFeature } from './authorization';
import { isDatabaseDataMode } from './data-mode';
import { portalFeatures } from './portal-access';
import { getActiveOrganizationId, getSession } from './tenant';

export async function portalManager(organizationId: string) {
  if (!isDatabaseDataMode) throw new Error('Portal indisponível.');
  const session = await getSession();
  if (!session || organizationId !== await getActiveOrganizationId(session)) throw new Error('Abra o espaço de trabalho correto.');
  const access = await requireTenantFeature(organizationId, 'clients', true);
  if (access.viaOperatorBypass || !['owner', 'admin'].includes(access.role)) throw new Error('A administração da empresa gerencia o portal.');
  return { sessionId: session.session.id, userId: session.user.id, organizationId };
}

export async function managedPortalClient(tx: Prisma.TransactionClient, manager: Awaited<ReturnType<typeof portalManager>>, clientId: string) {
  const { userId, sessionId, organizationId } = manager;
  const member = await tx.member.findFirst({ where: { organizationId, userId, disabledAt: null, role: { in: ['owner', 'admin'] },
    organization: { isActive: true, archivedAt: null }, user: { portalOnly: false, disabledAt: null, mustChangePassword: false,
      sessions: { some: { id: sessionId, expiresAt: { gt: new Date() }, activeOrganizationId: organizationId, supportOrganizationId: null } } } },
    select: { role: true, permissionOverrides: true, organization: { select: { planId: true, features: { select: { clients: true, publications: true } } } } } });
  if (!member || !permissionDecision(member.role, 'clients.write', parseOverrides(member.permissionOverrides), portalFeatures(member.organization).clients).allowed) throw new Error('Seu acesso mudou. Entre novamente.');
  const client = await tx.client.findFirst({ where: { id: clientId, organizationId, archivedAt: null, status: { not: 'archived' } },
    select: { id: true, organizationId: true, companyName: true, portalEnabled: true, portalStages: true } });
  if (!client) throw new Error('Cliente indisponível neste espaço de trabalho.');
  return { ...client, publicationsEnabled: portalFeatures(member.organization).publications };
}
