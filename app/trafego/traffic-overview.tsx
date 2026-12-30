'use client';

import { choiceLabel } from '../../lib/choice-label';
import { ArrowUpRight, ChartNoAxesCombined, CircleAlert, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import ClientAds from '../../components/clients/client-ads';
import Badge from '../../components/ui/badge';
import MetricCard from '../../components/ui/metric-card';
import { PageHeader } from '../../components/ui/page-header';
import Select from '../../components/ui/select';
import { trafficNoticeLabels, type TrafficRow } from '../../lib/ads-overview';
import { leadQueueForClient } from '../../lib/lead-follow-up';

type ClientOption = { id: string; companyName: string };
const dateLabel = (date: string) => date.split('-').reverse().join('/');
const money = (value: number, currency: string) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value);
const clientHref = (id: string) => `/trafego?cliente=${encodeURIComponent(id)}`;
const platform = (provider: string) => provider === 'google' ? 'Google Ads' : 'Meta Ads';

function Balance({ row }: { row: TrafficRow }) {
  if (row.remaining === null || !row.currency) return <span className="text-foreground-muted">{row.budget === null ? 'Sem orçamento definido' : 'Aguardando relatório'}</span>;
  return <span className={row.remaining < 0 ? 'font-semibold text-danger' : 'font-semibold tabular-nums'}>
    {row.remaining < 0 ? `${money(-row.remaining, row.currency)} acima do orçamento` : `${money(row.remaining, row.currency)} restantes`}
  </span>;
}

function AccountNotice({ row, selected }: { row: TrafficRow; selected?: ClientOption }) {
  return <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
    <div className="min-w-0 grow">
      <p className="break-words text-sm font-semibold">{row.clientName} <span className="font-normal text-foreground-muted">· {platform(row.provider)} · {row.label}</span></p>
      <p className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-sm">
        {row.notices.map(notice => <Badge key={notice} variant={notice === 'over-budget' || notice === 'sync-failed' ? 'danger' : 'warning'}>{trafficNoticeLabels[notice]}</Badge>)}
        {row.remaining !== null && <Balance row={row} />}
      </p>
    </div>
    {!selected && <Link href={clientHref(row.clientId)} className="inline-flex items-center gap-1 rounded text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary">
      Abrir cliente <ArrowUpRight className="size-4" aria-hidden="true" />
    </Link>}
  </li>;
}

export default function TrafficOverview({ rows, clients, selected }: { rows: TrafficRow[]; clients: ClientOption[]; selected?: ClientOption }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const attention = rows.filter(row => row.notices.length > 0).sort((first, second) =>
    Number(second.notices.includes('over-budget') || second.notices.includes('sync-failed')) -
    Number(first.notices.includes('over-budget') || first.notices.includes('sync-failed')));
  const connectedClients = new Set(rows.map(row => row.clientId)).size;
  const active = rows.reduce((sum, row) => sum + row.active, 0);
  const campaigns = rows.reduce((sum, row) => sum + row.count, 0);

  return <div className="space-y-6">
    <PageHeader variant="operational" title="Tráfego pago" description="Acompanhe as campanhas e o orçamento das contas de anúncios dos seus clientes."
      actions={<><Link href={leadQueueForClient(selected?.id)} className="nv-button inline-flex min-h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-primary">Atendimento de leads <ArrowUpRight className="size-4" aria-hidden="true" /></Link><div className="w-full sm:w-64">
        <Select label="Filtrar por cliente" value={selected?.id ?? ''} disabled={pending || !clients.length} placeholder="Todos os clientes"
          options={clients.map(client => ({ value: client.id, label: choiceLabel(client.companyName, client.id) }))}
          onChange={event => {
            const id = event.target.value;
            startTransition(() => router.push(id ? clientHref(id) : '/trafego', { scroll: false }));
          }} />
      </div></>} />
    <div aria-busy={pending} className="space-y-6">
      {pending && <p role="status" className="sr-only">Atualizando o filtro de clientes…</p>}
      <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
        {selected
          ? <MetricCard variant="strip" title="Contas conectadas" value={rows.length} icon={<Users className="size-4" />} />
          : <MetricCard variant="strip" title="Clientes com contas conectadas" value={connectedClients} description={`${rows.length} ${rows.length === 1 ? 'conta conectada' : 'contas conectadas'}`} icon={<Users className="size-4" />} />}
        <MetricCard variant="strip" title="Campanhas ativas" value={active} description={`${campaigns} no último relatório das contas`} icon={<ChartNoAxesCombined className="size-4" />} />
        <MetricCard variant="strip" title="Contas que precisam de atenção" value={attention.length} tone={attention.length ? 'warning' : 'neutral'} icon={<CircleAlert className="size-4" />} />
      </div>
      <section aria-labelledby="traffic-notices" className="overflow-hidden rounded-lg border border-border bg-surface">
        <header className="border-b border-border px-4 py-4 sm:px-5">
          <h2 id="traffic-notices" className="text-section-title font-semibold">Avisos</h2>
        </header>
        {attention.length ? <>
          <ul className="divide-y divide-border">{attention.slice(0, 5).map(row => <AccountNotice key={row.id} row={row} selected={selected} />)}</ul>
          {attention.length > 5 && <details className="border-t border-border">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-primary focus-visible:outline-2 focus-visible:outline-primary sm:px-5">Ver mais {attention.length - 5} {attention.length === 6 ? 'conta' : 'contas'}</summary>
            <ul className="divide-y divide-border">{attention.slice(5).map(row => <AccountNotice key={row.id} row={row} selected={selected} />)}</ul>
          </details>}
        </> : <p className="px-4 py-4 text-sm text-foreground-muted sm:px-5">{rows.length ? 'Nenhuma conta precisa de atenção no momento.' : 'Os avisos aparecem quando houver contas conectadas.'}</p>}
      </section>
      {!selected && <section aria-labelledby="traffic-accounts" className="overflow-hidden rounded-lg border border-border bg-surface">
        <header className="border-b border-border px-4 py-4 sm:px-5">
          <h2 id="traffic-accounts" className="text-section-title font-semibold">Contas por cliente</h2>
          <p className="mt-1 text-sm text-foreground-muted">Orçamento restante calculado com o investimento dos últimos 30 dias completos de cada relatório.</p>
        </header>
        {rows.length ? <ul className="divide-y divide-border">{rows.map(row => <li key={row.id} className="grid gap-2 px-4 py-4 text-sm sm:grid-cols-2 sm:gap-4 sm:px-5 xl:grid-cols-[minmax(0,1.25fr)_1fr_1fr_auto] xl:items-center">
          <div className="min-w-0">
            <h3 className="break-words font-semibold">{row.clientName}</h3>
            <p className="mt-1 break-words text-caption text-foreground-muted">{platform(row.provider)} · {row.label}</p>
          </div>
          <div>
            <p>{row.hasReport ? `${row.active} ${row.active === 1 ? 'ativa' : 'ativas'} de ${row.count} ${row.count === 1 ? 'campanha' : 'campanhas'}` : 'Sem relatório'}</p>
            {row.periodStart && row.periodEnd && <p className="mt-1 text-caption text-foreground-muted">Consolidado · {dateLabel(row.periodStart)} a {dateLabel(row.periodEnd)} · {row.currency}</p>}
            {row.lastSyncAt && <p className="mt-1 text-caption text-foreground-muted">Sincronização · {new Date(row.lastSyncAt).toLocaleString('pt-BR', { timeZone: row.timezone || 'UTC' })} · {row.timezone || 'UTC'}</p>}
          </div>
          <div>
            <p><Balance row={row} /></p>
            {row.amountDue !== null && row.currency && <p className="mt-1 text-caption text-foreground-muted">Valor a pagar na Meta · {money(row.amountDue, row.currency)}</p>}
          </div>
          <Link href={clientHref(row.clientId)} className="inline-flex w-fit items-center gap-1 self-center rounded text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary">Ver campanhas <ArrowUpRight className="size-4" aria-hidden="true" /></Link>
        </li>)}</ul> : <p className="px-4 py-6 text-sm text-foreground-muted sm:px-5">{clients.length ? 'Selecione um cliente para abrir o módulo e conectar uma conta do Google Ads ou da Meta Ads.' : 'Cadastre um cliente para conectar a primeira conta de anúncios.'}</p>}
      </section>}
      {selected && <section aria-label={`Campanhas de ${selected.companyName}`} className="space-y-4">
        <h2 className="break-words text-section-title font-semibold">{selected.companyName}</h2>
        <ClientAds key={selected.id} clientId={selected.id} databaseMode onAccountsChange={() => router.refresh()} />
      </section>}
    </div>
  </div>;
}
