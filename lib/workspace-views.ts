export const viewModules = ['tasks', 'publications', 'clients'] as const;
export type ViewModule = typeof viewModules[number];
export type ViewFilters = { search: string; status: string; person: string };
export type SavedView = { id: string; name: string; filters: ViewFilters };
export const emptyFilters: ViewFilters = { search: '', status: 'all', person: 'all' };
const statuses: Record<ViewModule, string[]> = {
  tasks: ['all', 'open', 'overdue', 'pending', 'in_progress', 'in_review', 'completed', 'cancelled', 'archived'],
  publications: ['all', 'awaiting_approval', 'pending_approval', 'ready_for_approval', 'approved', 'changes_requested', 'scheduled', 'published', 'archived'],
  clients: ['all', 'portfolio', 'lead', 'onboarding', 'active', 'inactive', 'archived'],
};

export function viewFilters(module: ViewModule, value: Partial<ViewFilters>): ViewFilters {
  return {
    search: typeof value.search === 'string' ? value.search.slice(0, 140).trim() : '',
    status: typeof value.status === 'string' && statuses[module].includes(value.status) ? value.status : 'all',
    person: typeof value.person === 'string' ? value.person.slice(0, 160).trim() || 'all' : 'all',
  };
}

export function filterParams(module: ViewModule, params: Record<string, string | string[] | undefined>) {
  return viewFilters(module, { status: typeof params.status === 'string' ? params.status : undefined,
    search: typeof params.busca === 'string' ? params.busca : undefined, person: typeof params.responsavel === 'string' ? params.responsavel : undefined });
}

export function hasFilterParams(params: Record<string, string | string[] | undefined>) {
  return ['status', 'busca', 'responsavel'].some(key => Object.hasOwn(params, key));
}

export function taskHref(id: string) { return `/tarefas?tarefa=${encodeURIComponent(id)}`; }
export function publicationHref(id: string) { return `/publicacoes?publicacao=${encodeURIComponent(id)}`; }
export const openTaskStatuses = ['pending', 'in_progress', 'in_review', 'overdue'];
export const approvalStatuses = ['pending_approval', 'ready_for_approval'];
