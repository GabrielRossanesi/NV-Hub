import type { Prisma } from '@prisma/client';
import { cache } from 'react';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { auth } from './auth';
import { isDatabaseDataMode } from './data-mode';
import { getPlanDefaultFeatures } from './organization-policy';
import { portalGrants, type PortalModule } from './portal-policy';
import prisma from './prisma';
import { operationalToday } from './task-template-plan';

export const activePortalClient = {
  portalEnabled: true, status: { not: 'archived' }, archivedAt: null,
  organization: { isActive: true, archivedAt: null },
} satisfies Prisma.ClientWhereInput;

export const portalIdentity = { portalOnly: true, emailVerified: true, platformRole: null, mustChangePassword: false, disabledAt: null } satisfies Prisma.UserWhereInput;

export const getPortalSession = cache(async () => {
  if (!isDatabaseDataMode) return null;
  return auth.api.getSession({ headers: await headers(), query: { disableCookieCache: true, disableRefresh: true } });
});

export function portalAccessWhere(userId: string) {
  return { userId, status: 'active', user: { ...portalIdentity }, client: activePortalClient } satisfies Prisma.ClientPortalAccessWhereInput;
}

export function openPortalServices(today = operationalToday()) {
  return {
    portalPaused: false, service: { archivedAt: null },
    AND: [{ OR: [{ startsOn: null }, { startsOn: { lte: today } }] }, { OR: [{ endsOn: null }, { endsOn: { gte: today } }] }],
  } satisfies Prisma.ClientServiceWhereInput;
}

export const portalClientSelect = {
  companyName: true,
  organization: { select: { name: true, planId: true, portalBrand: true, features: { select: { clients: true, publications: true } } } },
} satisfies Prisma.ClientSelect;

export function portalFeatures(organization: { planId: string; features: { clients: boolean; publications: boolean } | null }) {
  return organization.features ?? getPlanDefaultFeatures(organization.planId as 'starter' | 'pro' | 'enterprise');
}

export function portalServiceSelect() {
  return { where: openPortalServices(), select: { portalModule: true, portalUrl: true, service: { select: { name: true } } } } satisfies Prisma.Client$contractedServicesArgs;
}

export async function resolvePortalAccess(db: Pick<Prisma.TransactionClient, 'clientPortalAccess'>, userId: string, id: string, sessionId: string) {
  const access = await db.clientPortalAccess.findFirst({
    where: { ...portalAccessWhere(userId), id, user: { ...portalIdentity, sessions: { some: { id: sessionId, expiresAt: { gt: new Date() } } } } },
    select: { id: true, organizationId: true, clientId: true, permissions: true, notifications: true, notificationsSeenAt: true,
      user: { select: { name: true, email: true, phone: true, profileVersion: true } },
      client: { select: { ...portalClientSelect, portalStages: true, contractedServices: portalServiceSelect() } } },
  });
  if (!access?.user || !portalFeatures(access.client.organization).clients) return null;
  return { ...access, user: access.user,
    grants: portalGrants(access.permissions, access.client.contractedServices.flatMap(service => service.portalModule ? [service.portalModule] : []), portalFeatures(access.client.organization).publications) };
}

export async function loadPortalAccess(id: string, module?: PortalModule) {
  const session = await getPortalSession();
  if (!session) return { kind: 'session' } as const;
  const access = id.length <= 128 ? await resolvePortalAccess(prisma, session.user.id, id, session.session.id) : null;
  if (!access || (module && !access.grants.reads.includes(module))) return { kind: 'denied' } as const;
  return { kind: 'allowed', access } as const;
}

export const requirePortalAccess = cache(async (id: string, module?: PortalModule) => {
  const result = await loadPortalAccess(id, module);
  if (result.kind === 'session') redirect('/portal/entrar');
  if (result.kind === 'denied') notFound();
  return result.access;
});

export type PortalAccess = Awaited<ReturnType<typeof requirePortalAccess>>;
