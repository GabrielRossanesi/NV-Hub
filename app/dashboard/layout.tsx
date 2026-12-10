import { getShellAccount } from '../../lib/shell-account';
import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getPlatformAccount, requireInternalPageSession } from '../../lib/tenant';
import { isPrivilegedRole, platformMfaVerified } from '../../lib/platform-security';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { getCurrentDatabaseTenantContext, type DatabaseTenantContext } from '../../lib/tenant-context-actions';
import { measureServerTiming } from '../../lib/performance';
import DashboardClientLayout from './DashboardClientLayout';

export const dynamic = 'force-dynamic';

export default async function ServerDashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  let tenantContext: DatabaseTenantContext | null = null;

  if (isDatabaseDataMode) {
    tenantContext = await measureServerTiming('app/layout-auth-context', async () => {
      const session = await requireInternalPageSession();
      const account = await getPlatformAccount(session.user.id);
      if (account?.mustChangePassword) redirect('/primeiro-acesso');
      if (account && isPrivilegedRole(account.platformRole) && !platformMfaVerified(account, session.session)) redirect('/seguranca');
      return getCurrentDatabaseTenantContext();
    });

    if (tenantContext?.mustChangePassword) {
      redirect('/primeiro-acesso');
    }
  }

  const account = await getShellAccount();
  return (
    <DashboardClientLayout initialTenantContext={tenantContext} account={account}>
      {children}
    </DashboardClientLayout>
  );
}
