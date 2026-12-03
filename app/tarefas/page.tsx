import ModuleUnavailable from '../../components/module-unavailable';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { measureServerTiming } from '../../lib/performance';
import { getClients } from '../clientes/actions';
import { getTasks, getOrganizationMembers } from './actions';
import TarefasPageClient from './TarefasPageClient';
import { getPlannerPublications } from '../publicacoes/actions';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import './planner.css';
import { emptyFilters, filterParams, hasFilterParams } from '../../lib/workspace-views';
import { getWorkspaceState } from '../pendencias/workspace-actions';

export default async function TarefasPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const initialFilters = filterParams('tasks', params);
  const focus = typeof params.tarefa === 'string' ? params.tarefa : undefined;
  const intent = JSON.stringify([initialFilters, focus]);
  if (!isDatabaseDataMode) {
    return <TarefasPageClient key={intent} initialFilters={initialFilters} initialTaskId={focus} forceList={initialFilters.status !== emptyFilters.status} />;
  }

  const context = await getCurrentDatabaseTenantContext();
  if (!context?.features.tasks) return <ModuleUnavailable title="Tarefas" description="Este recurso está desabilitado para sua organização. Consulte o administrador." />;
  const publicationsEnabled = context?.features.publications === true;
  const [tasks, clients, members, publicationSource, personal] = await measureServerTiming('tasks/data-total', () =>
    Promise.all([getTasks(true), context?.features.clients ? getClients(false) : Promise.resolve([]), getOrganizationMembers(), publicationsEnabled ? getPlannerPublications() : Promise.resolve({ publications: [], error: null }), getWorkspaceState(context.organization.id)]),
  );

  const defaultId = personal.defaultViews.tasks;
  const defaultFilters = !focus && !hasFilterParams(params) ? personal.views.tasks?.find(view => view.id === defaultId)?.filters : undefined;
  return (
    <TarefasPageClient
      key={context.organization.id + intent + JSON.stringify(defaultFilters)}
      initialFilters={defaultFilters ?? initialFilters}
      initialTaskId={tasks.some(task => task.id === focus) ? focus : undefined}
      forceList={!!defaultFilters || hasFilterParams(params)}
      savedViews={personal.views.tasks}
      defaultView={defaultId}
      initialTasks={tasks}
      initialClients={clients}
      initialMembers={members}
      initialPublications={publicationSource.publications}
      initialPublicationsError={publicationSource.error}
      publicationsEnabled={publicationsEnabled}
    />
  );
}
