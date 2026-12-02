import { redirect } from 'next/navigation';
import { getSession, getPlatformAccount } from '../../lib/tenant';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import prisma from '../../lib/prisma';
import { parsePreferences } from '../../lib/account-preferences';
import { routeAllowed } from '../../lib/access-policy';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { isPrivilegedRole, platformMfaVerified } from '../../lib/platform-security';
export default async function StartPage() {
  if (!isDatabaseDataMode) redirect('/dashboard');
  const session = await getSession(); if (!session) redirect('/login');
  const account = await getPlatformAccount(session.user.id); if (!account || account.mustChangePassword) redirect('/primeiro-acesso');
  if (isPrivilegedRole(account.platformRole) && !platformMfaVerified(account, session.session)) redirect('/seguranca');
  const [context, user] = await Promise.all([getCurrentDatabaseTenantContext(), prisma.user.findUniqueOrThrow({ where: { id: session.user.id }, select: { preferences: true } })]);
  const home = parsePreferences(user.preferences).home;
  if (!context) redirect(isPrivilegedRole(account.platformRole) ? '/admin' : '/perfil');
  redirect(routeAllowed(home, context.features, account.platformRole) ? home : '/dashboard');
}
