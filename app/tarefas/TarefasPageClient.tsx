'use client';
import { useUnsaved } from '../../hooks/useUnsaved';
import { choiceLabel } from '../../lib/choice-label';
import { useWriteIntent } from '../../hooks/useWriteIntent';
import { notify } from '../../lib/notifications';

import { useFormOrganization } from '../../hooks/useFormOrganization';
import { submitTask } from '../../lib/task-command';
import { useWritePermission } from '../../hooks/useWritePermission';
import React, { useState } from 'react';
import { Plus, Check, Clock, LayoutList, Calendar, Repeat2 } from 'lucide-react';
import Link from 'next/link';
import SavedViews from '../../components/ui/saved-views';
import { emptyFilters, openTaskStatuses, type SavedView, type ViewFilters } from '../../lib/workspace-views';
import { operationalToday, taskDay } from '../../lib/task-template-plan';
import { useTenantStore } from '../../lib/store';
import dynamic from 'next/dynamic';
const TaskCalendar = dynamic(() => import('../../components/ui/task-calendar'));
import OperationalPlanner from '../../components/ui/operational-planner';
import { useMounted } from '../../hooks/useMounted';
import { PageHeader as UIHeader } from '../../components/ui/page-header';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import Textarea from '../../components/ui/textarea';
import Select from '../../components/ui/select';
import Modal from '../../components/ui/modal';
import MobileDisclosure from '../../components/ui/mobile-disclosure';
import Card from '../../components/ui/card';
import Table, { TableHeader, TableBody, TableRow, TableHead, TableCell } from '../../components/ui/table';
import StatusBadge from '../../components/ui/status-badge';
import EmptyState from '../../components/ui/empty-state';
import SearchInput from '../../components/ui/search-input';
import TableToolbar from '../../components/ui/table-toolbar';
import { formatDateBR } from '../../lib/date';
import DatePicker from '../../components/ui/date-picker';
import { TaskPriority, TaskStatus, TeamTask } from '../../types';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { useServerPage } from '../../components/ui/server-page';
import { useClientOptions } from '../../components/ui/client-options';
import { dateKey } from '../../lib/planner';
import { taskPage } from './actions';
import type { plannerPage } from './planner-actions';

export default function TarefasPageClient({
  initialTasks,
  org = '', initialPlanner, initialDay,
  initialMembers,
  initialFilters = emptyFilters,
  savedViews = [],
  defaultView,
  initialTaskId,
  forceList,
  publicationsEnabled: dbPublicationsEnabled = false,
}: {
  initialTasks?: Awaited<ReturnType<typeof taskPage>>;
  initialPlanner?: Awaited<ReturnType<typeof plannerPage>>;
  org?: string;
  initialDay?: string;
  initialMembers?: { id: string; name: string; role: string }[];
  publicationsEnabled?: boolean;
  initialFilters?: ViewFilters;
  savedViews?: SavedView[];
  defaultView?: string;
  initialTaskId?: string;
  forceList?: boolean;
}) {
  const mounted = useMounted();
  const canWrite = useWritePermission('tasks');
  const isDatabaseMode = isDatabaseDataMode;
  const expectedOrg = useFormOrganization();
  const intent = useWriteIntent();

  // Sandbox Store
  const sandboxStore = useTenantStore();

  // Database States
  const dbMembers = initialMembers ?? [];
  const [isLoading, setIsLoading] = useState(false);

  // Common UI States
  const [searchTerm, setSearchTerm] = useState(initialFilters.search);
  const [statusFilter, setStatusFilter] = useState(initialFilters.status);
  const [respFilter, setRespFilter] = useState(initialFilters.person);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [plannerTaskId, setPlannerTaskId] = useState<string | null>(initialTaskId ?? null);
  const [viewMode, setViewMode] = useState<'list' | 'calendar' | 'planner'>(() => {
    if (forceList) return 'list';
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('nv_hub_tasks_planner_view');
      if (saved === 'list' || saved === 'calendar') {
        return saved;
      }
    }
    return 'planner';
  });

  // Form States
  const [taskTitle, setTaskTitle] = useState('');
  const [selectedClientId, setSelectedClientId] = useState('');
  const [taskResp, setTaskResp] = useState(isDatabaseDataMode ? '' : 'Ana Silva');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('medium');
  const [taskDueDate, setTaskDueDate] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskChecked, setTaskChecked] = useState(false);
  const [taskError, setTaskError] = useState('');

  const handleSetViewMode = (mode: 'list' | 'calendar' | 'planner') => {
    if (mode === 'planner' && viewMode !== mode) setRevision(value => value + 1);
    if (viewMode === mode) return;
    setViewMode(mode);
    if (typeof window !== 'undefined') {
      localStorage.setItem('nv_hub_tasks_planner_view', mode);
    }
  };

  const [revision, setRevision] = useState(0);
  const [month, setMonth] = useState(() => new Date());
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  first.setDate(1 - first.getDay());
  const options = useClientOptions(isDatabaseMode && isModalOpen, selectedClientId);
  const query = { org, filters: { search: searchTerm, status: statusFilter, person: respFilter },
    calendar: viewMode === 'calendar' ? dateKey(first) : '', mode: viewMode };
  const page = useServerPage(initialTasks, query, taskPage, !!org && viewMode !== 'planner',
    { ...query, calendar: '', mode: 'list' });
  const refreshTasks = () => {
    setRevision(value => value + 1);
    if (viewMode !== 'planner') page.reload();
  };
  const dbTasks = page.data?.rows ?? [];
  const stats = page.data?.stats;
  const byId = new Map(stats?.map(row => [row.id, row]));

  const [taskDirty, setTaskDirty] = useState(false);
  useUnsaved(isModalOpen && taskDirty);

  if (!mounted) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-primary" />
      </div>
    );
  }

  // Active models mapping based on mode
  const activeTasks = isDatabaseMode ? dbTasks : sandboxStore.tasks;
  const activeClients = isDatabaseMode ? options.rows : sandboxStore.clients;
  const activeTeamMembers = isDatabaseMode ? dbMembers : sandboxStore.teamMembers;
  const activePublications = isDatabaseMode ? [] : sandboxStore.publications;
  const publicationsEnabled = isDatabaseMode ? dbPublicationsEnabled : sandboxStore.currentFeatures.publications;
  const closeNewTask = () => {
    if (isLoading || ((taskDirty || taskTitle.trim() || taskDesc.trim()) && !window.confirm('Descartar a tarefa ainda não salva?'))) return;
    setTaskDirty(false);
    setTaskDueDate('');
    setTaskPriority('medium');
    setSelectedClientId('');
    setTaskTitle('');
    setTaskDesc('');
    setIsModalOpen(false);
  };
  const openNewTask = (date?: string) => {
    intent.reset();
    setTaskDirty(false);
    setTaskChecked(false);
    setTaskError('');
    if (date) setTaskDueDate(date);
    if (!isDatabaseMode && !selectedClientId) setSelectedClientId(activeClients[0]?.id || '');
    setTaskResp(isDatabaseMode && activeTeamMembers[0] ? 'id:' + activeTeamMembers[0].id : activeTeamMembers[0]?.name || '');
    setIsModalOpen(true);
  };

  // Filter tasks
  const today = taskDay(operationalToday());
  const isOverdue = (task: TeamTask) => openTaskStatuses.includes(task.status) && (task.status === 'overdue' || !!(task.dueDate && task.dueDate.slice(0, 10) < today));
  const filteredTasks = page.data ? dbTasks : activeTasks.filter((t) => {
    const matchesSearch =
      t.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      t.clientName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (t.description && t.description.toLowerCase().includes(searchTerm.toLowerCase()));

    const matchesStatus = statusFilter === 'all'
      ? t.status !== 'archived'
      : statusFilter === 'open' ? openTaskStatuses.includes(t.status)
        : statusFilter === 'overdue' ? isOverdue(t) : t.status === statusFilter;

    const matchesResp = respFilter === 'all' || t.responsibleUser === respFilter;

    return matchesSearch && matchesStatus && matchesResp;
  });

  // Handlers for Task Actions (Database & Sandbox unified)
  const changeStatus = (id: string, status: TaskStatus, version?: number) => submitTask(expectedOrg, {
    kind: 'update', id, version: version ?? activeTasks.find(task => task.id === id)?.version ?? -1, data: { status },
  });

  const handleUpdateTaskStatus = async (taskId: string, status: TaskStatus, version?: number) => {
    if (isDatabaseMode) {
      setIsLoading(true);
      const finishSaving = notify.saving();
      try {
        await changeStatus(taskId, status, version);
        refreshTasks();
        notify.success('Alteração salva.');
      } catch (err) {
        notify.error(err instanceof Error ? err.message : 'Erro ao atualizar tarefa.');
        return false;
      } finally {
        finishSaving();
        setIsLoading(false);
      }
    } else {
      sandboxStore.updateTaskStatus(taskId, status);
    }
    return true;
  };

  const handleUpdateTask = async (taskId: string, updates: Partial<TeamTask>) => {
    if (isDatabaseMode) {
      setIsLoading(true);
      const finishSaving = notify.saving();
      try {
        await submitTask(expectedOrg, { kind: 'update', id: taskId, version: updates.version ?? -1, data: {
          title: updates.title,
          description: updates.description,
          clientId: updates.clientId,
          responsibleUser: updates.responsibleUser,
          dueDate: updates.dueDate,
          priority: updates.priority,
          status: updates.status,
        } });
        refreshTasks();
        notify.success('Alteração salva.');
      } finally {
        finishSaving();
        setIsLoading(false);
      }
    } else {
      sandboxStore.updateTask(taskId, updates);
    }
    return true;
  };

  const handleArchiveTask = async (taskId: string) => {
    if (!window.confirm('Tem certeza que deseja arquivar esta tarefa?')) return;
    setIsLoading(true);
      const finishSaving = notify.saving();
    try {
      await changeStatus(taskId, 'archived');
      refreshTasks();
        notify.success('Alteração salva.');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Erro ao arquivar tarefa.');
    } finally {
      finishSaving();
        setIsLoading(false);
    }
  };

  const handleRestoreTask = async (taskId: string) => {
    setIsLoading(true);
      const finishSaving = notify.saving();
    try {
      await changeStatus(taskId, 'pending');
      refreshTasks();
        notify.success('Alteração salva.');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Erro ao restaurar tarefa.');
    } finally {
      finishSaving();
        setIsLoading(false);
    }
  };

  const handleAddTaskNote = async (taskId: string, content: string) => {
    if (isDatabaseMode) {
      setIsLoading(true);
      const finishSaving = notify.saving();
      try {
        await submitTask(expectedOrg, { kind: 'note', id: taskId, content, intent: intent.key(taskId) });
        refreshTasks();
        intent.reset(taskId);
        notify.success('Alteração salva.');
      } finally {
        finishSaving();
        setIsLoading(false);
      }
    } else {
      sandboxStore.addTaskNote(taskId, content);
    }
    return true;
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || !canWrite) return;
    setTaskChecked(true);
    setTaskError('');
    if (!taskTitle.trim() || (!isDatabaseMode && (!selectedClientId || !taskDueDate))) return;

    if (isDatabaseMode) {
      setIsLoading(true);
      const finishSaving = notify.saving();
      try {
        await submitTask(expectedOrg, { kind: 'create', intent: intent.key(), data: {
          title: taskTitle,
          clientId: selectedClientId || undefined,
          responsibleUser: taskResp || undefined,
          dueDate: taskDueDate || undefined,
          priority: taskPriority,
          description: taskDesc || undefined,
          status: 'pending'
        } });

        refreshTasks();

        // Reset states
        setTaskTitle('');
        setSelectedClientId('');
        setTaskResp(isDatabaseMode ? '' : 'Ana Silva');
        setTaskPriority('medium');
        setTaskDueDate('');
        setTaskDesc('');
        setIsModalOpen(false);
        notify.success('Tarefa criada.');
      } catch (err) {
        setTaskError(err instanceof Error ? err.message : 'Não foi possível criar a tarefa.');
      } finally {
        finishSaving();
        setIsLoading(false);
      }
    } else {
      const client = activeClients.find(c => c.id === selectedClientId);
      if (!taskTitle || !client || !taskDueDate) {
        notify.error('Preencha todos os campos obrigatórios no modo sandbox.');
        return;
      }

      const result = sandboxStore.addTask({
        title: taskTitle,
        clientId: client.id,
        clientName: client.companyName,
        responsibleUser: taskResp,
        dueDate: taskDueDate,
        status: 'pending',
        priority: taskPriority,
        description: taskDesc
      });

      if (!result) {
        notify.error('Limite do Plano Atingido! Faça o upgrade do seu plano nas Configurações para continuar.');
        return;
      }

      setTaskTitle('');
      setSelectedClientId('');
      setTaskResp(isDatabaseMode ? '' : 'Ana Silva');
      setTaskPriority('medium');
      setTaskDueDate('');
      setTaskDesc('');
      setIsModalOpen(false);
    }
  };

  // Calculations
  const totalTasks = page.data?.all ?? activeTasks.filter(t => t.status !== 'archived').length;
  const completedTasks = page.data?.completed ?? activeTasks.filter(t => t.status === 'completed').length;
  const percentCompleted = totalTasks ? Math.round((completedTasks / totalTasks) * 100) : 0;
  const overdueTasks = page.data?.late ?? activeTasks.filter(isOverdue).length;

  // Leaderboard statistics mapping
  const teamStats = activeTeamMembers.map((m) => {
    const memberTasks = stats ? [] : activeTasks.filter(t => t.responsibleUser === m.name && t.status !== 'archived');
    const completed = byId.get(m.id)?.completed ?? memberTasks.filter(t => t.status === 'completed').length;
    const total = byId.get(m.id)?.total ?? memberTasks.length;
    return {
      name: choiceLabel(m.name, m.id),
      role: m.role,
      completed,
      total,
      percent: total ? Math.round((completed / total) * 100) : 0
    };
  });

  const clientOptions = activeClients.map(c => ({ value: c.id, label: choiceLabel(c.companyName, c.id) }));
  const teamOptions = activeTeamMembers.map(m => ({ value: isDatabaseMode ? 'id:' + m.id : m.name, label: choiceLabel(m.name, m.id) }));

  const priorityOptions = [
    { value: 'low', label: 'Baixa' },
    { value: 'medium', label: 'Média' },
    { value: 'high', label: 'Alta' },
    { value: 'urgent', label: 'Urgente' }
  ];

  const statusFiltersList = isDatabaseMode
    ? ['all', 'open', 'overdue', 'pending', 'in_progress', 'in_review', 'completed', 'cancelled', 'archived']
    : ['all', 'open', 'overdue', 'pending', 'in_progress', 'completed'];
  const hasTaskFilters = Boolean(searchTerm.trim()) || statusFilter !== 'all' || respFilter !== 'all';
  const clearTaskFilters = () => {
    setSearchTerm('');
    setStatusFilter('all');
    setRespFilter('all');
  };

  return (
    <div className="nv-tasks-page space-y-6">
      {/* Page Header */}
      <UIHeader
        variant="operational"
        title="Tarefas"
        actions={
          <>{isDatabaseMode && <Link href="/tarefas/modelos" className="nv-button inline-flex h-10 items-center gap-2 rounded-md border border-border px-4 text-sm font-semibold hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-primary"><Repeat2 className="h-4 w-4" aria-hidden="true" /> Modelos e recorrências</Link>}<Button disabled={!canWrite} onClick={() => openNewTask()} className="flex items-center gap-2">
            <Plus className="h-4 w-4" aria-hidden="true" /> Nova tarefa
          </Button></>
        }
      />

      <div className="flex items-center gap-1 border-b border-border" aria-label="Visualização das atividades">
        {([{ value: 'planner', label: 'Planner', icon: Calendar }, { value: 'list', label: 'Lista de tarefas', icon: LayoutList }] as const).map(item => <button key={item.value} type="button" aria-pressed={item.value === 'planner' ? viewMode === 'planner' : viewMode !== 'planner'} onClick={() => handleSetViewMode(item.value)} className={`flex min-h-11 items-center gap-2 border-b-2 px-4 text-label font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 ${(item.value === 'planner' ? viewMode === 'planner' : viewMode !== 'planner') ? 'border-primary text-foreground' : 'border-transparent text-foreground-muted hover:text-foreground'}`}><item.icon className="h-4 w-4" aria-hidden="true" />{item.label}</button>)}
      </div>

      {viewMode === 'planner' && <OperationalPlanner org={org} initialDay={initialDay} revision={revision} initial={initialPlanner} tasks={activeTasks} publications={activePublications} publicationsEnabled={publicationsEnabled} clients={activeClients} members={activeTeamMembers} onOpenTask={setPlannerTaskId} onCreateTask={openNewTask} />}
      {plannerTaskId && <TaskCalendar org={org} revision={revision} key={plannerTaskId} allowUnassigned={isDatabaseMode} detailTaskId={plannerTaskId} onDetailClose={() => setPlannerTaskId(null)} tasks={activeTasks} updateTaskStatus={handleUpdateTaskStatus} clients={activeClients} teamMembers={activeTeamMembers} updateTask={handleUpdateTask} addTaskNote={handleAddTaskNote} />}

      {viewMode !== 'planner' && org && !page.data ? page.controls : viewMode !== 'planner' && <>

      <dl aria-label="Resumo das tarefas" className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border md:grid-cols-4">
        {[
          { label: 'Total de tarefas', value: totalTasks },
          { label: 'Concluídas', value: completedTasks },
          { label: 'Progresso geral', value: `${percentCompleted}%` },
          { label: 'Em atraso', value: overdueTasks, attention: overdueTasks > 0 },
        ].map(({ label, value, attention }) => (
          <div key={label} className="min-w-0 bg-surface p-card">
            <dt className="text-label font-medium text-foreground-secondary">{label}</dt>
            <dd className={`mt-1 text-xl font-semibold tabular-nums ${attention ? 'text-danger' : 'text-foreground'}`}>{value}</dd>
          </div>
        ))}
      </dl>

      <div className="nv-task-layout grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
        {/* Sidebar Leaders & Filter */}
        <div className="nv-task-context space-y-6 lg:col-span-1">
          {/* View Toggle */}
          <Card className="p-1.5 flex gap-1">
            <button
              aria-pressed={viewMode === 'list'}
              onClick={() => handleSetViewMode('list')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" /> Lista
            </button>
            <button
              aria-pressed={viewMode === 'calendar'}
              onClick={() => handleSetViewMode('calendar')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                viewMode === 'calendar'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Calendar className="h-3.5 w-3.5" /> Calendário
            </button>
          </Card>

          {/* Responsible Filter */}
          <MobileDisclosure title="Filtro por Equipe" summary={respFilter === 'all' ? 'Toda a equipe' : teamOptions.find(item => item.value === respFilter)?.label ?? (respFilter.startsWith('id:') ? 'Indisponível' : respFilter)} className="p-4 space-y-3" contentClassName="space-y-1">
              <button
                onClick={() => setRespFilter('all')}
                className={`w-full text-left px-3 py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                  respFilter === 'all'
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/30'
                }`}
              >
                Todos os Membros
              </button>
              {activeTeamMembers.map((m) => (
                <button
                  key={m.id || m.name}
                  onClick={() => setRespFilter(isDatabaseMode ? 'id:' + m.id : m.name)}
                  className={`w-full text-left px-3 py-2 text-xs font-semibold rounded-lg transition-all flex items-center justify-between cursor-pointer ${
                    respFilter === (isDatabaseMode ? 'id:' + m.id : m.name)
                      ? 'bg-primary/10 text-primary'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/30'
                  }`}
                >
                  <span>{choiceLabel(m.name, m.id)}</span>
                </button>
              ))}
          </MobileDisclosure>

          {/* Team Leaderboard stats */}
          <MobileDisclosure title="Produtividade" summary={`${completedTasks} de ${totalTasks} tarefas concluídas`} className="nv-task-productivity p-4 space-y-4" contentClassName="space-y-3">
              {teamStats.map((item) => (
                <div key={item.name} className="space-y-1">
                  <div className="flex justify-between text-xs font-medium">
                    <span className="text-foreground">{item.name}</span>
                    <span className="text-muted-foreground">{item.completed}/{item.total}</span>
                  </div>
                  <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full bg-primary rounded-full transition-all duration-500"
                      style={{ width: `${item.percent}%` }}
                    />
                  </div>
                </div>
              ))}
          </MobileDisclosure>
        </div>

        {/* Tasks Container */}
        <div className="nv-task-workspace lg:col-span-3 space-y-4">
          <TableToolbar
            search={<SearchInput label="Buscar tarefas" placeholder="Tarefa, cliente ou descrição" value={searchTerm} onChange={event => setSearchTerm(event.target.value)} onClear={() => setSearchTerm('')} />}
            resultSummary={<span aria-live="polite" className="tabular-nums">{page.data?.total ?? filteredTasks.length} {(page.data?.total ?? filteredTasks.length) === 1 ? 'tarefa encontrada' : 'tarefas encontradas'}</span>}
            actions={<div className="flex flex-wrap items-end gap-2">
              {isDatabaseMode && <SavedViews module="tasks" initial={savedViews} initialDefault={defaultView} filters={{ search: searchTerm, status: statusFilter, person: respFilter }} onApply={filters => {
                setSearchTerm(filters.search); setStatusFilter(filters.status); setRespFilter(filters.person);
              }} />}
              {hasTaskFilters && <Button type="button" variant="ghost" size="sm" onClick={clearTaskFilters}>Limpar filtros</Button>}
            </div>}
            filters={<div role="group" aria-label="Status da tarefa" className="flex min-w-0 flex-wrap gap-1.5">
              {statusFiltersList.map((statusKey) => (
                <button
                  key={statusKey}
                  type="button"
                  aria-pressed={statusFilter === statusKey}
                  onClick={() => setStatusFilter(statusKey)}
                  className={`min-h-9 rounded-md border px-2.5 text-label font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                    statusFilter === statusKey
                      ? 'border-primary/25 bg-primary-subtle text-primary'
                      : 'border-transparent text-foreground-secondary hover:bg-surface-subtle'
                  }`}
                >
                  {statusKey === 'all' && 'Todas'}
                  {statusKey === 'open' && 'Abertas'}
                  {statusKey === 'overdue' && 'Em atraso'}
                  {statusKey === 'pending' && 'Pendentes'}
                  {statusKey === 'in_progress' && 'Em andamento'}
                  {statusKey === 'in_review' && 'Em revisão'}
                  {statusKey === 'completed' && 'Concluídas'}
                  {statusKey === 'cancelled' && 'Canceladas'}
                  {statusKey === 'archived' && 'Arquivadas'}
                </button>
              ))}
            </div>}
          />

          {(viewMode === 'list' || page.pending || page.error) && page.controls}
          {/* Tasks List or Calendar */}
          {viewMode === 'calendar' ? (
            <TaskCalendar org={org} revision={revision} month={month} onMonth={setMonth}
              allowUnassigned={isDatabaseMode}
              tasks={filteredTasks}
              updateTaskStatus={handleUpdateTaskStatus}
              clients={activeClients}
              teamMembers={activeTeamMembers}
              updateTask={handleUpdateTask}
              addTaskNote={handleAddTaskNote}
            />
          ) : (
            <div>
                {page.pending || page.error ? null : filteredTasks.length === 0 ? (
                  <div>
                    <EmptyState
                      title={hasTaskFilters ? 'Nenhuma tarefa para os filtros selecionados' : 'Nenhuma tarefa cadastrada'}
                      actionLabel={hasTaskFilters ? 'Limpar filtros' : 'Nova tarefa'}
                      onAction={hasTaskFilters ? clearTaskFilters : canWrite ? () => openNewTask() : undefined}
                    />
                  </div>
                ) : (
                  <>
                    {/* Desktop Table View */}
                    <div className="hidden md:block">
                      <Table variant="operational" regionLabel="Tabela de tarefas">
                        <TableHeader>
                          <TableRow>
                            <TableHead>Tarefa</TableHead>
                            <TableHead>Responsável</TableHead>
                            <TableHead>Prazo</TableHead>
                            <TableHead>Prioridade</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead className="text-right">Ação</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredTasks.map((task) => (
                            <TableRow key={task.id}>
                              <TableCell>
                                <div className="font-semibold text-foreground" title={task.description || task.title}>{task.title}</div>
                                <div className="mt-0.5 text-caption text-foreground-muted">{task.clientName || 'Sem cliente'}</div>
                              </TableCell>
                              <TableCell className="text-xs text-foreground font-medium">{choiceLabel(task.responsibleUser, task.responsibleUserId) || 'Não atribuído'}</TableCell>
                              <TableCell className="text-xs text-muted-foreground py-4.5">
                                <div className="flex items-center gap-1">
                                  <Clock className="h-3.5 w-3.5" />
                                  {formatDateBR(task.dueDate) || 'Sem prazo'}
                                </div>
                              </TableCell>
                              <TableCell><StatusBadge type="priority" status={task.priority} /></TableCell>
                              <TableCell><StatusBadge type="task" status={task.status} /></TableCell>
                              <TableCell className="text-right">
                                <div className="flex justify-end gap-1.5 items-center">
                                  {task.status !== 'completed' && task.status !== 'archived' && (
                                    <Button disabled={!canWrite}
                                      variant="outline"
                                      size="sm"
                                      onClick={() => handleUpdateTaskStatus(task.id, 'completed')}
                                      className="h-9 text-xs gap-1 task-complete hover:bg-success/5"
                                    >
                                      <Check className="h-3.5 w-3.5 text-success" /> Concluir
                                    </Button>
                                  )}
                                  {task.status === 'completed' && (
                                    <Button disabled={!canWrite}
                                      variant="outline"
                                      size="sm"
                                      onClick={() => handleUpdateTaskStatus(task.id, 'pending')}
                                      className="h-8 text-xs gap-1 border-warning/30 hover:bg-warning/5 text-warning-foreground"
                                    >
                                      Reabrir
                                    </Button>
                                  )}
                                  {isDatabaseMode && (
                                    <>
                                      {task.status === 'archived' ? (
                                        <Button disabled={!canWrite}
                                          variant="outline"
                                          size="sm"
                                          onClick={() => handleRestoreTask(task.id)}
                                          className="h-8 text-xs gap-1 task-complete hover:bg-success/5"
                                        >
                                          Restaurar
                                        </Button>
                                      ) : (
                                        <Button disabled={!canWrite}
                                          variant="outline"
                                          size="sm"
                                          onClick={() => handleArchiveTask(task.id)}
                                          className="h-8 text-xs gap-1 border-danger/30 hover:bg-danger/5 text-danger-foreground"
                                        >
                                          Arquivar
                                        </Button>
                                      )}
                                    </>
                                  )}
                                  {!isDatabaseMode && task.status === 'completed' && (
                                    <span className="text-xs font-semibold text-success flex items-center gap-1 justify-end">
                                      <Check className="h-3.5 w-3.5" /> Concluída
                                    </span>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>

                    {/* Mobile Card List View */}
                    <div className="nv-task-mobile-list divide-y divide-border rounded-lg border border-border bg-surface md:hidden">
                      {filteredTasks.map((task) => (
                        <div key={task.id} className="p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-semibold text-foreground text-sm leading-snug">{task.title}</div>
                              <div className="mt-0.5 text-caption text-foreground-muted">{task.clientName || 'Sem cliente'}</div>
                            </div>
                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <StatusBadge type="task" status={task.status} />
                              <StatusBadge type="priority" status={task.priority} />
                            </div>
                          </div>

                          {task.description && (
                            <p className="text-xs text-muted-foreground bg-muted/20 p-2.5 rounded-lg border border-border/40 leading-relaxed">
                              {task.description}
                            </p>
                          )}

                          <div className="flex items-center justify-between text-xs py-1.5 border-t border-border/10">
                            <div className="flex items-center gap-1 text-muted-foreground">
                              <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {formatDateBR(task.dueDate) || 'Sem prazo'}
                            </div>
                            <span className="min-w-0 break-words font-medium text-foreground">{choiceLabel(task.responsibleUser, task.responsibleUserId) || 'Sem responsável'}</span>
                          </div>

                          <div className="flex gap-2 pt-1">
                            {task.status !== 'completed' && task.status !== 'archived' && (
                              <Button disabled={!canWrite}
                                variant="outline"
                                size="sm"
                                onClick={() => handleUpdateTaskStatus(task.id, 'completed')}
                                className="h-9 flex-1 justify-center text-xs gap-1.5 task-complete hover:bg-success/5"
                              >
                                <Check className="h-3.5 w-3.5 text-success" /> Concluir
                              </Button>
                            )}
                            {task.status === 'completed' && (
                              <Button disabled={!canWrite}
                                variant="outline"
                                size="sm"
                                onClick={() => handleUpdateTaskStatus(task.id, 'pending')}
                                className="h-9 flex-1 justify-center text-xs gap-1.5 border-warning/30 hover:bg-warning/5 text-warning-foreground"
                              >
                                Reabrir
                              </Button>
                            )}
                            {isDatabaseMode && (
                              <>
                                {task.status === 'archived' ? (
                                  <Button disabled={!canWrite}
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleRestoreTask(task.id)}
                                    className="h-9 px-3 border-success/30 text-success hover:bg-success/5"
                                  >
                                    Restaurar
                                  </Button>
                                ) : (
                                  <Button disabled={!canWrite}
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleArchiveTask(task.id)}
                                    className="h-9 px-3 border-danger/30 text-danger hover:bg-danger/5"
                                  >
                                    Arquivar
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
            </div>
          )}
        </div>
      </div>

      </>}
      {/* Creation Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={closeNewTask}
        title="Cadastrar Nova Tarefa"
        description={isDatabaseMode ? "Preencha os detalhes e atribua a um colaborador." : "Preencha os dados da tarefa para a equipe."}
        footer={<>{taskError && <p role="alert" className="w-full self-center text-sm text-danger sm:mr-auto sm:w-auto">{taskError}</p>}
          <Button type="button" variant="outline" disabled={isLoading} onClick={closeNewTask}>Cancelar</Button>
          <Button form="task-editor" disabled={!canWrite} type="submit" isLoading={isLoading}>Gravar tarefa</Button></>}
      >
        <form id="task-editor" onChangeCapture={() => setTaskDirty(true)} onSubmit={handleCreateTask} noValidate>
          <fieldset disabled={isLoading} className="min-w-0 space-y-4 pt-2">
          {(!isDatabaseMode && !sandboxStore.checkLimit('tasks')) && (
            <div className="p-3 bg-danger/10 border border-danger/20 text-danger text-xs font-semibold rounded-lg">
              Aviso: O limite de tarefas do seu plano foi atingido. Faça o upgrade nas Configurações para continuar.
            </div>
          )}
          <Input
            label="Título da Tarefa"
            type="text"
            placeholder="Ex: Agendar posts de lançamento de Junho"
            value={taskTitle}
            onChange={(e) => setTaskTitle(e.target.value)}
            error={taskChecked && !taskTitle.trim() ? 'Informe o título da tarefa.' : undefined}
            required
          />

          {options.tools}
          <Select
            label="Selecione o Cliente Vinculado"
            options={[
              ...(isDatabaseMode ? [{ value: '', label: 'Sem cliente (Opcional)' }] : []),
              ...clientOptions
            ]}
            value={selectedClientId}
            onChange={(e) => setSelectedClientId(e.target.value)}
            error={taskChecked && !isDatabaseMode && !selectedClientId ? 'Selecione um cliente.' : undefined}
            required={!isDatabaseMode}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Responsável na Equipe"
              options={teamOptions}
              value={taskResp}
              onChange={(e) => setTaskResp(e.target.value)}
            />
            <Select
              label="Prioridade"
              options={priorityOptions}
              value={taskPriority}
              onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
            />
          </div>

          <DatePicker
            label={isDatabaseMode ? "Prazo de Entrega (Opcional)" : "Prazo de Entrega"}
            value={taskDueDate}
            onChange={(e) => { setTaskDirty(true); setTaskDueDate(e.target.value); }}
            error={taskChecked && !isDatabaseMode && !taskDueDate ? 'Selecione um prazo.' : undefined}
            required={!isDatabaseMode}
          />

          <Textarea
            label="Descrição Detalhada / Instruções"
            placeholder="Forneça instruções adicionais sobre o que deve ser feito..."
            value={taskDesc}
            onChange={(e) => setTaskDesc(e.target.value)}
            rows={4}
          />


          </fieldset>
        </form>
      </Modal>
    </div>
  );
}
