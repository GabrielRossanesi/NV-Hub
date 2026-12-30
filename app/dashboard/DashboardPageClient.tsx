'use client';
import type { clientMetrics, taskMetrics, publicationMetrics } from '../../lib/dashboard-data';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, CalendarDays } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTenantStore } from '../../lib/store';
import { useMounted } from '../../hooks/useMounted';
import { useDatabaseTenantContext } from '../../hooks/useDatabaseTenantContext';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { formatDateBR } from '../../lib/date';
import Card from '../../components/ui/card';
import EmptyState from '../../components/ui/empty-state';
import ErrorState from '../../components/ui/error-state';
import MetricCard from '../../components/ui/metric-card';
import PageHeader from '../../components/ui/page-header';
import PageLoadingSkeleton from '../../components/ui/page-loading-skeleton';
import StatusBadge from '../../components/ui/status-badge';
import type { FinancialEntry, TeamTask } from '../../types';
import { financeMoney } from '../../lib/tenant-finance';
import type { FinanceSummary as RealFinanceSummary } from '../../lib/tenant-finance-data';
import { approvalStatuses, publicationHref, taskHref } from '../../lib/workspace-views';

const timezone = 'America/Sao_Paulo';
const dateKey = new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
const longDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeZone: timezone });
const monthLabel = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: timezone });
const shortDate = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: timezone });
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function isOpenTask(task: Pick<TeamTask, 'status'>) {
  return task.status === 'pending' || task.status === 'in_progress' || task.status === 'in_review' || task.status === 'overdue';
}

function isLateTask(task: Pick<TeamTask, 'status' | 'dueDate'>, today: string) {
  return task.status === 'overdue' || Boolean(task.dueDate && task.dueDate.slice(0, 10) < today);
}

function Panel({
  title,
  description,
  href,
  linkLabel,
  children,
}: {
  title: string;
  description?: string;
  href?: string;
  linkLabel?: string;
  children: React.ReactNode;
}) {
  const titleId = React.useId();
  return (
    <section className="min-w-0" aria-labelledby={titleId}>
      <Card variant="panel" className="h-full">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-card py-3">
          <div>
            <h2 id={titleId} className="text-section-title font-semibold tracking-tight">{title}</h2>
            {description && <p className="mt-0.5 text-caption text-foreground-muted">{description}</p>}
          </div>
          {href && (
            <Link href={href} className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-label font-semibold text-foreground-secondary transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              {linkLabel} <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
        {children}
      </Card>
    </section>
  );
}

function FinanceSummary({ entries, today }: { entries: FinancialEntry[]; today: string }) {
  const isOutstanding = (entry: FinancialEntry) => entry.status !== 'paid' && entry.status !== 'cancelled';
  const outstanding = entries.filter(isOutstanding);
  const openValue = (entry: FinancialEntry) => entry.type === 'receivable' ? entry.amount - (entry.paidAmount || 0) : entry.amount;
  const overdue = outstanding.filter(entry => entry.status === 'overdue' || entry.dueDate.slice(0, 10) < today);
  const expectedResult = entries
    .filter(entry => entry.status !== 'cancelled' && entry.dueDate.startsWith(today.slice(0, 7)))
    .reduce((sum, entry) => sum + (entry.type === 'receivable' ? entry.amount : -entry.amount), 0);
  const totals = [
    { label: 'A receber em aberto', value: outstanding.filter(entry => entry.type === 'receivable').reduce((sum, entry) => sum + openValue(entry), 0) },
    { label: 'A pagar em aberto', value: outstanding.filter(entry => entry.type === 'payable').reduce((sum, entry) => sum + openValue(entry), 0) },
    { label: 'Saldo vencido', value: overdue.reduce((sum, entry) => sum + openValue(entry), 0), attention: overdue.length > 0 },
    { label: 'Resultado previsto no mês', value: expectedResult, attention: expectedResult < 0 },
  ];

  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-b-lg bg-border lg:grid-cols-4">
      {totals.map(({ label, value, attention }) => (
        <div key={label} className="min-w-0 bg-surface p-card">
          <dt className="text-label font-medium text-foreground-secondary">{label}</dt>
          <dd className={`mt-1 break-words text-lg font-semibold tracking-tight tabular-nums ${attention ? 'text-danger' : 'text-foreground'}`}>{brl.format(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function DashboardPageClient({
  initialClients,
  initialTasks,
  initialPublications = null,
  initialFinance = null,
}: {
  initialClients: Awaited<ReturnType<typeof clientMetrics>> | null;
  initialTasks: Awaited<ReturnType<typeof taskMetrics>> | null;
  initialPublications?: Awaited<ReturnType<typeof publicationMetrics>> | null;
  initialFinance?: Pick<RealFinanceSummary, 'received' | 'paid' | 'toReceive' | 'toPay' | 'entryCount'> | null;
}) {
  const router = useRouter();
  const mounted = useMounted();
  const store = useTenantStore();
  const { context, error: tenantContextError } = useDatabaseTenantContext();
  const isDatabaseMode = isDatabaseDataMode;

  if (!isDatabaseMode && !mounted) return <PageLoadingSkeleton />;

  const features = isDatabaseMode ? context?.features : store.currentFeatures;
  const hasWorkspace = isDatabaseMode ? Boolean(context && !tenantContextError) : Boolean(store.currentOrganization);
  const showTasks = hasWorkspace && Boolean(features?.tasks);
  const showClients = hasWorkspace && Boolean(features?.clients);
  const showPublications = hasWorkspace && Boolean(features?.publications);
  const showFinancial = hasWorkspace && Boolean(features?.financial);
  const activeTasks = isDatabaseMode ? initialTasks?.rows : store.tasks;
  const activeClients = isDatabaseMode ? initialClients?.rows : store.clients;
  const publications = isDatabaseMode ? initialPublications?.rows : store.publications;
  const showHistory = hasWorkspace && !isDatabaseMode && Boolean(features?.history);
  const showTeam = showTasks && Boolean(features?.team);

  const now = new Date();
  const today = dateKey.format(now);
  const openTasks = activeTasks?.filter(isOpenTask) ?? [];
  const overdueTasks = initialTasks?.late ?? openTasks.filter(task => isLateTask(task, today)).length;
  const upcomingTasks = [...openTasks].sort((a, b) => (
    (a.dueDate || '9999').localeCompare(b.dueDate || '9999')
  )).slice(0, 5);
  const portfolio = activeClients?.filter(client => client.commercialStatus === 'active' || client.commercialStatus === 'onboarding') ?? [];
  const awaitingApproval = initialPublications?.awaiting ?? publications?.filter(item => approvalStatuses.includes(item.status)).length ?? 0;
  const revisions = initialPublications?.revisions ?? publications?.filter(item => item.status === 'changes_requested').length ?? 0;
  const publicationQueue = publications?.filter(item => approvalStatuses.includes(item.status) || item.status === 'changes_requested')
    .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate)).slice(0, 4) ?? [];
  const activity = showHistory ? store.historyEvents.slice(0, 5) : [];

  const team = new Map<string, { total: number; completed: number }>();
  if (showTeam && initialTasks) {
    for (const row of initialTasks.team) team.set(row.name, row);
  } else if (showTeam) {
    for (const task of activeTasks ?? []) {
      if (!task.responsibleUser || (!isOpenTask(task) && task.status !== 'completed')) continue;
      const totals = team.get(task.responsibleUser) ?? { total: 0, completed: 0 };
      totals.total += 1;
      if (task.status === 'completed') totals.completed += 1;
      team.set(task.responsibleUser, totals);
    }
  }

  const metrics = [
    ...(showTasks ? [
      { title: 'Tarefas em atraso', value: activeTasks ? overdueTasks : '—', tone: overdueTasks ? 'danger' as const : 'neutral' as const, href: '/tarefas?status=overdue' },
      { title: 'Tarefas abertas', value: activeTasks ? initialTasks?.open ?? openTasks.length : '—', tone: 'neutral' as const, href: '/tarefas?status=open' },
    ] : []),
    ...(showClients ? [{ title: 'Clientes na carteira ativa', value: activeClients ? initialClients?.total ?? portfolio.length : '—', tone: 'neutral' as const, href: '/clientes?status=portfolio' }] : []),
    ...(showPublications ? [{ title: 'Publicações para aprovar', value: publications ? awaitingApproval : '—', tone: awaitingApproval ? 'warning' as const : 'neutral' as const, href: '/publicacoes?status=awaiting_approval' }] : []),
  ];
  const metricsColumns = ['grid-cols-1', 'grid-cols-1', 'grid-cols-2', 'grid-cols-2 md:grid-cols-3', 'grid-cols-2 md:grid-cols-4'][metrics.length];
  const flow = [
    ...(!isDatabaseMode && features?.proposals ? [
      { title: 'Propostas em análise', value: store.proposals.filter(item => item.status === 'sent' || item.status === 'viewed').length, href: '/propostas' },
      { title: 'Propostas aceitas', value: store.proposals.filter(item => item.status === 'accepted').length, href: '/propostas' },
    ] : []),
    ...(!isDatabaseMode && features?.contracts ? [{ title: 'Assinaturas pendentes', value: store.contracts.filter(item => item.status === 'pending_signatures').length, href: '/contratos' }] : []),
    ...(!isDatabaseMode && features?.charges ? [
      { title: 'Cobranças pendentes', value: store.charges.filter(item => item.status === 'pending').length, href: '/cobrancas' },
      { title: 'Cobranças pagas', value: store.charges.filter(item => item.status === 'paid').length, href: '/cobrancas' },
    ] : []),
    ...(!isDatabaseMode && features?.onboarding ? [{ title: 'Onboardings ativos', value: store.onboardings.filter(item => item.steps.completed !== 'completed').length, href: '/onboarding' }] : []),
    ...(showPublications && publications ? [{ title: 'Alterações solicitadas em publicações', value: revisions, href: '/publicacoes?status=changes_requested' }] : []),
  ];
  const unavailableSources = [
    showTasks && !activeTasks && 'tarefas',
    showClients && !activeClients && 'clientes',
    showPublications && !publications && 'publicações',
  ].filter((name): name is string => Boolean(name));
  const action = showTasks ? { href: '/tarefas', label: 'Abrir tarefas' }
    : showClients ? { href: '/clientes', label: 'Abrir clientes' }
    : showPublications ? { href: '/publicacoes', label: 'Abrir publicações' }
    : null;

  return (
    <div className="w-full space-y-section">
      <PageHeader
        variant="operational"
        title="Dashboard"
        description={`${longDate.format(now)}${isDatabaseMode ? '' : ' · Sandbox'}`}
        actions={<>
          {isDatabaseMode && (showTasks || showPublications || showClients) && <Link href="/pendencias" className="nv-button inline-flex min-h-10 items-center rounded-md border border-border px-4 text-sm font-semibold transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-primary">Pendências</Link>}
          {action && <Link href={action.href} className="nv-button inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-primary px-4 text-body-small font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            {action.label} <ArrowRight className="size-4" aria-hidden="true" />
          </Link>}
        </>}
      />

      {!hasWorkspace && (
        <ErrorState compact title="Workspace indisponível" description="Não foi possível confirmar a organização ativa." onRetry={() => router.refresh()} />
      )}
      {unavailableSources.length > 0 && (
        <ErrorState compact description={`Falha ao carregar ${unavailableSources.join(', ')}.`} onRetry={() => router.refresh()} />
      )}
      {hasWorkspace && metrics.length === 0 && flow.length === 0 && !showFinancial && !showHistory && (
        <EmptyState title="Nenhum indicador disponível" description="Os indicadores aparecem quando os módulos correspondentes estão habilitados no workspace." />
      )}

      {metrics.length > 0 && (
        <section aria-labelledby="dashboard-indicators" className="space-y-3">
          <h2 id="dashboard-indicators" className="text-section-title font-semibold tracking-tight">Indicadores da operação</h2>
          <div className={`grid ${metricsColumns} gap-px overflow-hidden rounded-lg border border-border bg-border shadow-subtle`}>
            {metrics.map(metric => (
              <MetricCard key={metric.title} {...metric} variant="strip" description={metric.value === '—' ? 'Indisponível' : undefined} />
            ))}
          </div>
        </section>
      )}

      {(showTasks || showClients) && (
        <div className={`grid gap-4 ${showTasks && showClients ? 'xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]' : ''}`}>
          {showTasks && (
            <Panel title="Tarefas abertas por prazo" href="/tarefas" linkLabel="Ver tarefas">
              {!activeTasks ? (
                <p className="p-card text-body-small text-foreground-muted">Não foi possível consultar os prazos.</p>
              ) : upcomingTasks.length === 0 ? (
                <div className="p-card"><EmptyState compact title="Nenhuma tarefa aberta" href="/tarefas" actionLabel="Abrir tarefas" /></div>
              ) : (
                <ul className="divide-y divide-border px-card">
                  {upcomingTasks.map(task => {
                    const overdue = isLateTask(task, today);
                    const dueToday = !overdue && task.dueDate?.slice(0, 10) === today;
                    return (
                      <li key={task.id} className="grid min-w-0 gap-2.5 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                        <div className="min-w-0">
                          <Link className="break-words text-sm font-semibold hover:text-primary hover:underline" href={taskHref(task.id)}>{task.title}</Link>
                          <p className="mt-0.5 break-words text-caption text-foreground-muted">{task.clientName || 'Sem cliente'} / {task.responsibleUser || 'Sem responsável'}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                          <span className={`inline-flex items-center gap-1 text-label tabular-nums ${overdue ? 'font-semibold text-danger' : dueToday ? 'font-semibold text-warning' : 'text-foreground-secondary'}`}>
                            <CalendarDays className="size-3.5" aria-hidden="true" />
                            {dueToday ? 'Vence hoje' : formatDateBR(task.dueDate) || 'Sem prazo'}
                          </span>
                          <StatusBadge type="priority" status={task.priority} />
                          <StatusBadge type="task" status={overdue ? 'overdue' : task.status} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          )}

          {showClients && (
            <Panel title="Carteira ativa" description="Clientes ativos e em onboarding" href="/clientes" linkLabel="Ver clientes">
              {!activeClients ? (
                <p className="p-card text-body-small text-foreground-muted">Não foi possível consultar a carteira.</p>
              ) : portfolio.length === 0 ? (
                <div className="p-card"><EmptyState compact title="Nenhum cliente na carteira ativa" href="/clientes" actionLabel="Abrir clientes" /></div>
              ) : (
                <ul className="divide-y divide-border px-card">
                  {portfolio.slice(0, 5).map(client => (
                    <li key={client.id}>
                      <Link prefetch={false} href={`/clientes/${client.id}`} className="group flex min-h-14 items-center justify-between gap-3 rounded-sm py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                        <div className="min-w-0">
                          <p className="break-words text-sm font-semibold transition-colors group-hover:text-primary">{client.companyName}</p>
                          <p className="mt-0.5 break-words text-caption text-foreground-muted">{client.responsibleUser || client.cnpj || 'Sem responsável'}</p>
                        </div>
                        <StatusBadge type="client" status={client.commercialStatus} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
        </div>
      )}

      {(flow.length > 0 || showFinancial) && (
        <div className={`grid items-start gap-4 ${flow.length > 0 && showFinancial ? 'xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]' : ''}`}>
          {flow.length > 0 && (
            <Panel title={!isDatabaseMode && (features?.proposals || features?.charges) ? 'Pendências e conclusões por área' : 'Pendências por área'}>
              <ul className="divide-y divide-border px-card">
                {flow.map(({ title, value, href }) => (
                  <li key={title}>
                    <Link href={href} className="group flex min-h-11 items-center justify-between gap-3 rounded-sm py-2.5 text-body-small focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                      <span className="font-medium text-foreground-secondary group-hover:text-primary">{title}</span>
                      <span className="flex items-center gap-3 font-semibold tabular-nums">{value}<ArrowRight className="size-3.5 text-foreground-muted" aria-hidden="true" /></span>
                    </Link>
                  </li>
                ))}
              </ul>
              {showPublications && publicationQueue.length > 0 && <ul aria-label="Publicações com pendências" className="divide-y divide-border border-t border-border px-card">
                {publicationQueue.map(publication => <li key={publication.id}>
                  <Link prefetch={false} href={publicationHref(publication.id)} className="flex min-h-12 flex-wrap items-center justify-between gap-2 rounded-sm py-2 text-sm hover:text-primary focus-visible:outline-2 focus-visible:outline-primary">
                    <span className="min-w-0 break-words font-medium">{publication.companyName || publication.clientName || 'Publicação'}</span>
                    <StatusBadge type="publication" status={publication.status} />
                  </Link>
                </li>)}
              </ul>}
            </Panel>
          )}
          {showFinancial && (
            <Panel title="Resumo financeiro" description={`Movimento e vencimentos de ${monthLabel.format(now)}`} href="/financeiro" linkLabel="Abrir financeiro">
              {isDatabaseMode ? (
                initialFinance?.entryCount ? <dl className="grid grid-cols-2 gap-4 p-card text-sm">
                  {([['Recebido', initialFinance.received], ['Pago', initialFinance.paid], ['A receber', initialFinance.toReceive], ['A pagar', initialFinance.toPay]] as const).map(([title, amount]) =>
                    <div key={title}><dt className="text-caption text-foreground-muted">{title}</dt><dd className="mt-1 break-words font-semibold tabular-nums">{financeMoney(amount)}</dd></div>)}
                </dl> : initialFinance ? <div className="p-card"><EmptyState compact title="Nenhum lançamento financeiro" href="/financeiro" actionLabel="Abrir financeiro" /></div>
                  : <p className="p-card text-body-small text-foreground-muted">Não foi possível consultar o resumo financeiro.</p>
              ) : store.financialEntries.length > 0 ? (
                <FinanceSummary entries={store.financialEntries} today={today} />
              ) : (
                <div className="p-card"><EmptyState compact title="Nenhum lançamento financeiro" href="/financeiro" actionLabel="Abrir financeiro" /></div>
              )}
            </Panel>
          )}
        </div>
      )}

      {((showTeam && team.size > 0) || showHistory) && (
        <div className="grid gap-4 xl:grid-cols-2">
          {showTeam && team.size > 0 && (
            <Panel title="Tarefas por responsável" description="Concluídas / abertas e concluídas">
              <ul className="divide-y divide-border px-card">
                {Array.from(team).sort(([a], [b]) => a.localeCompare(b, 'pt-BR')).map(([name, { completed, total }]) => (
                  <li key={name} className="flex justify-between gap-3 py-3 text-body-small">
                    <span className="break-words font-medium">{name}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-foreground-secondary">{completed}/{total}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {showHistory && (
            <Panel title="Atividade recente" href="/historico" linkLabel="Ver histórico">
              {activity.length === 0 ? (
                <div className="p-card"><EmptyState compact title="Nenhuma atividade registrada" /></div>
              ) : (
                <ol className="divide-y divide-border px-card">
                  {activity.map(event => (
                    <li key={event.id} className="py-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-1">
                        <p className="text-body-small font-semibold">{event.title}</p>
                        <time className="text-caption tabular-nums text-foreground-muted" dateTime={event.createdAt}>{shortDate.format(new Date(event.createdAt))}</time>
                      </div>
                      <p className="mt-0.5 break-words text-caption text-foreground-muted">{event.description}</p>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
