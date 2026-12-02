import { getShellAccount } from '../../lib/shell-account';
import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getPlatformAccount, getSession } from '../../lib/tenant';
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
    const result = await measureServerTiming('app/layout-auth-context', async () => {
      const session = await getSession();
      const account = session ? await getPlatformAccount(session.user.id) : null;
      if (account?.mustChangePassword) redirect('/primeiro-acesso');
      if (session && account && isPrivilegedRole(account.platformRole) && !platformMfaVerified(account, session.session)) redirect('/seguranca');
      const context = session ? await getCurrentDatabaseTenantContext() : null;
      return { session, context };
    });

    const { session, context } = result;
    if (!session) {
      redirect('/login');
    }

    if (context?.mustChangePassword) {
      redirect('/primeiro-acesso');
    }

    tenantContext = context;
  }

  const account = await getShellAccount();
  return (
    <DashboardClientLayout initialTenantContext={tenantContext} account={account}>
      {children}
    </DashboardClientLayout>
  );
}
