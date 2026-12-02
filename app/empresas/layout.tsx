import type { ReactNode } from 'react';
import DashboardLayout from '../dashboard/layout';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { guardPlatformPage } from '../../lib/platform-page';

export const dynamic = 'force-dynamic';

export default async function EmpresasLayout({
  children,
}: {
  children: ReactNode;
}) {
  if (isDatabaseDataMode) {
    await guardPlatformPage('companies');
  }

  return <DashboardLayout>{children}</DashboardLayout>;
}
