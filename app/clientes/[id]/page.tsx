import { getCurrentDatabaseTenantContext } from '../../../lib/tenant-context-actions';
import { isDatabaseDataMode } from '../../../lib/data-mode';
import { profileHeader } from '../actions';
import ClientProfile from './ClientProfile';

export default async function ClientPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  if (!isDatabaseDataMode) return <ClientProfile key={id} />;
  const context = await getCurrentDatabaseTenantContext();
  const org = context?.organization.id;
  const header = org && context.features.clients ? await profileHeader({ org, clientId: id }).catch(() => null) : null;
  return <ClientProfile key={JSON.stringify([org, id])} header={header} tab={typeof tab === 'string' ? tab : undefined} />;
}
