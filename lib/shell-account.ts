import { cache } from 'react';
import prisma from './prisma';
import { requirePersonalAccount } from './personal-account';
import { parsePreferences } from './account-preferences';
import { isDatabaseDataMode } from './data-mode';

export const getShellAccount = cache(async () => {
  if (!isDatabaseDataMode) return null;
  const session = await requirePersonalAccount();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: session.user.id }, select: { name: true, email: true, image: true, platformRole: true, preferences: true,
    memberships: { where: { disabledAt: null, organization: { isActive: true, archivedAt: null } }, select: { organizationId: true, organization: { select: { name: true, planId: true } } } } } });
  const supportCompany = session.session.supportOrganizationId ? await prisma.organization.findUnique({ where: { id: session.session.supportOrganizationId }, select: { name: true } }) : null;
  return { name: user.name, email: user.email, image: user.image, platformRole: user.platformRole, preferences: parsePreferences(user.preferences),
    preferencesSaved: user.preferences !== null,
    supportOrganizationId: session.session.supportOrganizationId ?? null,
    supportCompanyName: supportCompany?.name ?? null,
    organizations: user.memberships.map(m => ({ id: m.organizationId, name: m.organization.name, planId: m.organization.planId })) };
});
export type ShellAccount = Awaited<ReturnType<typeof getShellAccount>>;
