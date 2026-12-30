import ModuleUnavailable from '../../components/module-unavailable';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { measureServerTiming } from '../../lib/performance';
import { plannerPage } from './planner-actions';
import { operationalToday, taskDay } from '../../lib/task-template-plan';
import { taskPage, getOrganizationMembers } from './actions';
import TarefasPageClient from './TarefasPageClient';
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
  const org = context.organization.id;
  const [members, personal] = await measureServerTiming('tasks/data-total', () =>
    Promise.all([getOrganizationMembers(), getWorkspaceState(org)]));
  const defaultId = personal.defaultViews.tasks;
  const defaultFilters = !focus && !hasFilterParams(params) ? personal.views.tasks?.find(view => view.id === defaultId)?.filters : undefined;
  const list = !!defaultFilters || hasFilterParams(params);
  const today = taskDay(operationalToday());
  const filters = defaultFilters ?? initialFilters;
  const tasks = list ? await taskPage({ org, filters, calendar: '' }, 1) : undefined;
  const planner = !list ? await plannerPage({ org, today, selectedDate: today, period: 'week', scope: 'day',
    search: '', kind: 'all', client: 'all', responsible: 'all', showDone: false }, 1) : undefined;
  return (
    <TarefasPageClient
      key={context.organization.id + intent + JSON.stringify(defaultFilters)}
      initialFilters={defaultFilters ?? initialFilters}
      initialTaskId={focus}
      forceList={!!defaultFilters || hasFilterParams(params)}
      savedViews={personal.views.tasks}
      defaultView={defaultId}
      initialTasks={tasks}
      org={org} initialPlanner={planner} initialDay={today}
      initialMembers={members}
      publicationsEnabled={publicationsEnabled}
    />
  );
}
