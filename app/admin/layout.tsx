import type { ReactNode } from 'react';
import DashboardLayout from '../dashboard/layout';
import { guardPlatformPage } from '../../lib/platform-page';
import { isDatabaseDataMode } from '../../lib/data-mode';
export const dynamic = 'force-dynamic';
export default async function AdminLayout({ children }: { children: ReactNode }) {
  if (isDatabaseDataMode) await guardPlatformPage('overview');
  return <DashboardLayout>{children}</DashboardLayout>;
}
