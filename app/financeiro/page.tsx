import { isDatabaseDataMode } from '../../lib/data-mode';
import ModuleUnavailable from '../../components/module-unavailable';
import SandboxPage from './SandboxPage';
import { ArrowUpRight, Download, Landmark, Plus } from 'lucide-react';
import Link from 'next/link';
import Badge from '../../components/ui/badge';
import Button from '../../components/ui/button';
import EmptyState from '../../components/ui/empty-state';
import Input from '../../components/ui/input';
import MetricCard from '../../components/ui/metric-card';
import MobileDisclosure from '../../components/ui/mobile-disclosure';
import { PageHeader } from '../../components/ui/page-header';
import Select from '../../components/ui/select';
import Table, { TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { formatDateBR } from '../../lib/date';
import prisma from '../../lib/prisma';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import { operationalToday, taskDay } from '../../lib/task-template-plan';
import { financeFilters, financeKinds, financeMoney, financeParams, financeStatus, financeStatuses, type FinanceKind } from '../../lib/tenant-finance';
import { financeTitleSelect, financeTitleWhere, getFinanceSummary } from '../../lib/tenant-finance-data';

const tones = { open: 'muted', overdue: 'danger', partial: 'info', settled: 'success', cancelled: 'muted' } as const;
const linkStyle = 'rounded text-sm font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary';
const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const pageSize = 25;

export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!isDatabaseDataMode) return <SandboxPage />;
  const context = await getCurrentDatabaseTenantContext();
  if (!context?.features.financial) return <ModuleUnavailable title="Financeiro" description="O Financeiro precisa estar habilitado para sua empresa e disponível para o seu acesso." />;
  const organizationId = context.organization.id;
  const canWrite = !!context.writableFeatures?.includes('financial');
  const params = await searchParams;
  const today = operationalToday();
  const todayKey = taskDay(today);
  const filters = financeFilters(params, todayKey);
  const cashflow = params.visao === 'fluxo';
  const month = filters.month === 'todos' ? todayKey.slice(0, 7) : filters.month;
  const requestedPage = typeof params.pagina === 'string' && /^\d{1,6}$/.test(params.pagina) ? Math.max(1, Number(params.pagina)) : 1;
  const where = financeTitleWhere(organizationId, filters, today);
  const [summary, { total, page, rows }] = await Promise.all([
    getFinanceSummary(organizationId, month, today),
    cashflow ? { total: 0, page: 1, rows: [] } : prisma.$transaction(async tx => {
      const total = await tx.financialTitle.count({ where });
      const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
      const rows = total ? await tx.financialTitle.findMany({ where, select: financeTitleSelect, skip: (page - 1) * pageSize, take: pageSize,
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }] }) : [];
      return { total, page, rows };
    }, { isolationLevel: 'RepeatableRead' }),
  ]);
  const route = (extra: Record<string, string>) => {
    const query = financeParams(filters);
    for (const [key, value] of Object.entries(extra)) query.set(key, value);
    return '/financeiro?' + query.toString();
  };
  const label = monthName.format(new Date(month + '-01T00:00:00.000Z'));
  const result = summary.received - summary.paid;
  const expected = summary.toReceive - summary.toPay;
  return <div className="space-y-6">
    <PageHeader variant="operational" title="Financeiro" description="Contas a pagar, a receber e movimento de caixa da sua empresa."
      actions={canWrite && <Link href="/financeiro/novo" className="nv-button inline-flex min-h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-primary"><Plus className="size-4" aria-hidden="true" /> Novo lançamento</Link>} />

    <section aria-label="Resumo financeiro" className="space-y-3">
      <h2 className="text-section-title font-semibold">Resumo de {label}</h2>
      <p className="text-xs text-foreground-muted">Resumo mensal de toda a empresa. Os filtros abaixo afetam a lista e o CSV. Os atrasos já fazem parte dos saldos em aberto de seus respectivos meses.</p>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border [overflow-wrap:anywhere] xl:grid-cols-4">
        <MetricCard variant="strip" title="Recebido" value={financeMoney(summary.received)} />
        <MetricCard variant="strip" title="Pago" value={financeMoney(summary.paid)} />
        <MetricCard variant="strip" title="A receber no mês" value={financeMoney(summary.toReceive)} />
        <MetricCard variant="strip" title="A pagar no mês" value={financeMoney(summary.toPay)} />
      </div>
      {(summary.overdueReceivables > 0 || summary.overduePayables > 0) && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-surface-subtle px-4 py-3 text-sm">
        <strong className="text-danger">Em atraso, todos os meses</strong>
        {summary.overdueReceivables > 0 && <Link className={linkStyle} href={route({ visao: 'titulos', mes: 'todos', tipo: 'receivable', situacao: 'all', vencimento: 'overdue', busca: '' })}>A receber {financeMoney(summary.overdueReceivables)}</Link>}
        {summary.overduePayables > 0 && <Link className={linkStyle} href={route({ visao: 'titulos', mes: 'todos', tipo: 'payable', situacao: 'all', vencimento: 'overdue', busca: '' })}>A pagar {financeMoney(summary.overduePayables)}</Link>}
      </div>}
    </section>

    <nav aria-label="Visões financeiras" className="flex flex-wrap gap-2 border-b border-border">
      {[['titulos', 'Lançamentos'], ['fluxo', 'Fluxo de caixa']].map(([value, title]) => {
        const selected = (value === 'fluxo') === cashflow;
        return <Link key={value} href={route({ visao: value })} aria-current={selected ? 'page' : undefined}
          className={`min-h-10 border-b-2 px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-primary ${selected ? 'border-primary text-primary' : 'border-transparent text-foreground-muted hover:text-foreground'}`}>{title}</Link>;
      })}
    </nav>

    <MobileDisclosure title="Filtros do financeiro" summary={filters.month === 'todos' && !cashflow ? 'Todos os meses' : label} className="p-4" contentClassName="pt-3">
      <form action="/financeiro" method="get" key={JSON.stringify([filters, cashflow])} className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <input type="hidden" name="visao" value={cashflow ? 'fluxo' : 'titulos'} />
        <Input label="Mês de referência" type="month" name="mes" defaultValue={filters.month === 'todos' && !cashflow ? '' : month} min="1900-01" max="2100-12" />
        {!cashflow && <>
          <Select label="Tipo de lançamento" name="tipo" defaultValue={filters.kind} options={[{ value: 'all', label: 'A pagar e a receber' }, ...Object.entries(financeKinds).map(([value, label]) => ({ value, label }))]} />
          <Select label="Pagamento" name="situacao" defaultValue={filters.status} options={[{ value: 'all', label: 'Todos' }, { value: 'balance', label: 'Com saldo em aberto' }, ...Object.entries(financeStatuses).map(([value, label]) => ({ value, label }))]} />
          <Select label="Vencimento" name="vencimento" defaultValue={filters.due} options={[{ value: 'all', label: 'Todos' }, { value: 'overdue', label: 'Vencido' }, { value: 'current', label: 'Hoje ou a vencer' }]} />
          <Input label="Buscar lançamento" name="busca" defaultValue={filters.search} placeholder="Descrição, categoria ou contraparte" maxLength={140} />
        </>}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit">Filtrar</Button>
          {!cashflow && <Link className={linkStyle} href={route({ mes: 'todos' })}>Todos os meses</Link>}
          <Link className={linkStyle} href={cashflow ? '/financeiro?visao=fluxo' : '/financeiro'}>Limpar filtros</Link>
        </div>
      </form>
    </MobileDisclosure>

    {cashflow ? <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-section-title font-semibold">Fluxo de caixa</h2>
        <a href={`/financeiro/exportar?mes=${month}&arquivo=baixas`} className={`inline-flex items-center gap-1.5 ${linkStyle}`}><Download className="size-4" aria-hidden="true" /> Exportar baixas do mês</a>
      </div>
      <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2">
        <MetricCard variant="strip" title="Movimento líquido realizado" value={financeMoney(result)} tone={result < 0 ? 'danger' : 'neutral'} description="Recebimentos menos pagamentos" />
        <MetricCard variant="strip" title="Movimento líquido projetado" value={financeMoney(result + expected)} tone={result + expected < 0 ? 'danger' : 'neutral'} description="Realizado mais o movimento em aberto do mês" />
      </div>
      <p className="text-caption text-foreground-muted">O movimento líquido mostra entradas menos saídas do período. As baixas usam a data efetiva e os valores em aberto usam o vencimento.</p>
      {summary.days.length > 0 ? <Table variant="operational" regionLabel="Movimentos por dia">
        <TableHeader><TableRow><TableHead>Dia</TableHead><TableHead>Recebido</TableHead><TableHead>Pago</TableHead><TableHead>A receber</TableHead><TableHead>A pagar</TableHead></TableRow></TableHeader>
        <TableBody>{summary.days.map(day => <TableRow key={day.date}><TableCell>{formatDateBR(day.date)}</TableCell>
          <TableCell className="tabular-nums">{financeMoney(day.received)}</TableCell><TableCell className="tabular-nums">{financeMoney(day.paid)}</TableCell>
          <TableCell className="tabular-nums">{financeMoney(day.toReceive)}</TableCell><TableCell className="tabular-nums">{financeMoney(day.toPay)}</TableCell></TableRow>)}</TableBody>
      </Table> : <EmptyState compact title="Nenhum movimento neste mês" description="Lançamentos em aberto e baixas realizadas aparecem no dia correspondente." />}
    </section> : <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-section-title font-semibold">Lançamentos <span className="ml-1 text-sm font-medium text-foreground-muted">({total})</span></h2>
        <a href={`/financeiro/exportar?${financeParams(filters)}`} className={`inline-flex items-center gap-1.5 ${linkStyle}`}><Download className="size-4" aria-hidden="true" /> Exportar lançamentos</a>
      </div>
      {rows.length ? <Table variant="operational" regionLabel="Lançamentos financeiros">
        <TableHeader><TableRow><TableHead>Lançamento</TableHead><TableHead>Vencimento</TableHead><TableHead>Valor</TableHead><TableHead>Em aberto</TableHead><TableHead>Situação</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map(row => {
          const due = taskDay(row.dueDate);
          const status = financeStatus({ ...row, dueDate: due }, todayKey);
          return <TableRow key={row.id}>
            <TableCell className="min-w-0"><Link href={`/financeiro/${row.id}`} className={`inline-flex items-center gap-1 break-words ${linkStyle}`}>{row.title} <ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" /></Link>
              <span className="mt-0.5 block break-words text-caption text-foreground-muted">{[financeKinds[row.kind as FinanceKind], row.category, row.counterparty, row.seriesCount ? `${row.seriesIndex}/${row.seriesCount}` : ''].filter(Boolean).join(' · ')}</span></TableCell>
            <TableCell className={status.overdue ? 'text-danger' : ''}>{formatDateBR(due)}</TableCell>
            <TableCell className="tabular-nums">{financeMoney(row.amountCents)}</TableCell>
            <TableCell className="tabular-nums">{financeMoney(row.cancelledAt ? 0 : row.amountCents - row.settledCents)}</TableCell>
            <TableCell><Badge variant={tones[status.overdue ? 'overdue' : status.payment]}>{status.label}</Badge></TableCell>
          </TableRow>;
        })}</TableBody>
      </Table> : <EmptyState compact icon={<Landmark className="size-5" />} title={summary.entryCount ? 'Nenhum lançamento com estes filtros' : 'Nenhum lançamento cadastrado'}
        description={summary.entryCount ? 'Altere os filtros ou consulte todos os meses.' : 'Cadastre uma conta a pagar ou a receber para começar.'}
        href={!summary.entryCount && canWrite ? '/financeiro/novo' : undefined} actionLabel="Novo lançamento" />}
      {total > pageSize && <nav aria-label="Paginação de lançamentos" className="flex flex-wrap items-center justify-between gap-2 py-2">
        <p className="text-caption text-foreground-muted">Página {page} de {Math.ceil(total / pageSize)}</p>
        <div className="flex gap-4">{page > 1 && <Link className={linkStyle} href={route({ pagina: String(page - 1) })}>Anterior</Link>}
          {page * pageSize < total && <Link className={linkStyle} href={route({ pagina: String(page + 1) })}>Próxima</Link>}</div>
      </nav>}
    </section>}
  </div>;
}
