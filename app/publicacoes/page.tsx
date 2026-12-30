import ModuleUnavailable from '../../components/module-unavailable';
// Server Component: resolve o modo de dados e busca os dados iniciais no servidor
// (modo database) num único passo de render, eliminando o waterfall de fetch
// client-side que causava o delay de 1-2s e o flash de estado vazio.

import { isDatabaseDataMode } from '../../lib/data-mode';
import { getTenantMembers } from '../clientes/actions';
import { publicationPage } from './actions';
import PublicacoesPageClient from './PublicacoesPageClient';
import PublicacoesSandboxClient from './PublicacoesSandboxClient';
import { measureServerTiming } from '../../lib/performance';
import { plannerDate } from '../../lib/planner';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import { filterParams, hasFilterParams } from '../../lib/workspace-views';
import { getWorkspaceState } from '../pendencias/workspace-actions';

export default async function PublicacoesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const plannerIntent = {
    publicationId: typeof params.publicacao === 'string' ? params.publicacao : undefined,
    date: typeof params.data === 'string' ? plannerDate(params.data) : undefined,
    create: params.nova === '1',
    filters: filterParams('publications', params),
  };
  if (!isDatabaseDataMode) {
    // Demo: dados vêm do store Zustand no cliente.
    return <PublicacoesSandboxClient plannerIntent={plannerIntent} />;
  }

  // Produção: uma única resolução de sessão/tenant (memoizada) alimenta as três
  // buscas em paralelo, entregues como props prontas ao componente cliente.
  const context = await getCurrentDatabaseTenantContext();
  if (!context?.features.publications) return <ModuleUnavailable title="Publicacoes" description="Este recurso está desabilitado para sua organização. Consulte o administrador." />;
  const [members, personal] = await measureServerTiming(
    'publications/data-total',
    () => Promise.all([
      getTenantMembers('publications'),
      getWorkspaceState(context.organization.id),
    ]),
  );

  const defaultId = personal.defaultViews.publications;
  const defaultFilters = !plannerIntent.publicationId && !plannerIntent.create && !hasFilterParams(params)
    ? personal.views.publications?.find(view => view.id === defaultId)?.filters : undefined;
  const publications = await publicationPage({ org: context.organization.id, filters: defaultFilters ?? plannerIntent.filters, focused: plannerIntent.publicationId ?? '' }, 1);
  return (
    <PublicacoesPageClient
      key={context.organization.id}
      plannerIntent={{ ...plannerIntent, filters: defaultFilters ?? plannerIntent.filters }}
      plannerEnabled={context?.features.tasks === true}
      org={context.organization.id}
      initialMembers={members}
      initialPublications={publications}
      savedViews={personal.views.publications ?? []}
      defaultView={defaultId}
    />
  );
}
