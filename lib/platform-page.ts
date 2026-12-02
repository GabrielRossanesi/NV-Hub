import { forbidden, redirect } from 'next/navigation';
import { getSession, getPlatformAccount } from './tenant';
import { platformDecision } from './access-policy';
import { isPrivilegedRole, platformMfaVerified } from './platform-security';
export async function guardPlatformPage(action: Parameters<typeof platformDecision>[1]) {
  const session = await getSession(); if (!session) redirect('/login');
  const account = await getPlatformAccount(session.user.id);
  if (!account || account.disabledAt) forbidden();
  if (account.mustChangePassword) redirect('/primeiro-acesso');
  if (!platformDecision(account.platformRole, action)) forbidden();
  if (isPrivilegedRole(account.platformRole) && !platformMfaVerified(account, session.session)) redirect('/seguranca');
}
