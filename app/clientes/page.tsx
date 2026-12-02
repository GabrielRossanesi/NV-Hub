import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import ModuleUnavailable from '../../components/module-unavailable';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { measureServerTiming } from '../../lib/performance';
import { getClients, getTenantMembers } from './actions';
import ClientesPageClient from './ClientesPageClient';

export default async function ClientesPage() {
  if (!isDatabaseDataMode) {
    return <ClientesPageClient />;
  }

  const context = await getCurrentDatabaseTenantContext();
  if (!context?.features.clients) return <ModuleUnavailable title="Clientes" description="Este recurso está desabilitado para sua organização. Consulte o administrador." />;
  const [clients, members] = await measureServerTiming('clients/data-total', () =>
    Promise.all([getClients(true), getTenantMembers()]),
  );

  return <ClientesPageClient initialClients={clients} initialMembers={members} />;
}
