import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import ModuleUnavailable from '../../components/module-unavailable';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { measureServerTiming } from '../../lib/performance';
import { clientPage, getTenantMembers } from './actions';
import ClientesPageClient from './ClientesPageClient';
import { filterParams, hasFilterParams } from '../../lib/workspace-views';
import { getWorkspaceState } from '../pendencias/workspace-actions';

export default async function ClientesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const filters = filterParams('clients', params);
  const intent = JSON.stringify(filters);
  if (!isDatabaseDataMode) {
    return <ClientesPageClient key={intent} initialFilters={filters} />;
  }

  const context = await getCurrentDatabaseTenantContext();
  if (!context?.features.clients) return <ModuleUnavailable title="Clientes" description="Este recurso está desabilitado para sua organização. Consulte o administrador." />;
  const [members, personal] = await measureServerTiming('clients/data-total', () =>
    Promise.all([getTenantMembers(), getWorkspaceState(context.organization.id)]),
  );

  const defaultId = personal.defaultViews.clients;
  const defaultFilters = !hasFilterParams(params) ? personal.views.clients?.find(view => view.id === defaultId)?.filters : undefined;
  const clients = await clientPage({ org: context.organization.id, filters: defaultFilters ?? filters }, 1);
  return <ClientesPageClient key={context.organization.id + intent + JSON.stringify(defaultFilters)} org={context.organization.id} initialClients={clients} initialMembers={members}
    initialFilters={defaultFilters ?? filters} savedViews={personal.views.clients} defaultView={defaultId} />;
}
