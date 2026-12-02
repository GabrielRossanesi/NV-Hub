import { notFound, redirect } from 'next/navigation';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { isPrivilegedRole, platformMfaVerified } from '../../lib/platform-security';
import { getPlatformAccount, getSession } from '../../lib/tenant';
import SecurityEnrollment from './SecurityEnrollment';

export default async function SecurityPage() {
  if (!isDatabaseDataMode) notFound();
  const session = await getSession();
  if (!session) redirect('/login');

  const account = await getPlatformAccount(session.user.id);
  if (account?.mustChangePassword) redirect('/primeiro-acesso');
  if (!account || !isPrivilegedRole(account.platformRole) || platformMfaVerified(account, session.session)) redirect('/dashboard');

  return <SecurityEnrollment alreadyEnrolled={account.twoFactorEnabled} />;
}
