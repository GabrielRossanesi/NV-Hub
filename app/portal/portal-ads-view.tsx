import { operationalToday } from '../../lib/task-template-plan';
import type { PortalAccess } from '../../lib/portal-access';
import { portalAdHistory } from '../../lib/portal-ads';
import { portalAdAccounts } from '../../lib/portal-data';
import { portalPage, portalParam, portalPeriod } from '../../lib/portal-period';
import { portalModules, portalPath } from '../../lib/portal-policy';
import PortalChart from './portal-chart';
import { DateRange, Metric, PeriodFilter, PortalEmpty, PortalPager, PortalTitle } from './portal-ui';

const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2 });
const statuses: Record<string, string> = { ACTIVE: 'Ativa', ENABLED: 'Ativa', PAUSED: 'Pausada', REMOVED: 'Encerrada', DELETED: 'Encerrada', ARCHIVED: 'Arquivada' };
const types: Record<string, string> = { SEARCH: 'Pesquisa', DISPLAY: 'Display', PERFORMANCE_MAX: 'Performance Max', VIDEO: 'Vídeo', DEMAND_GEN: 'Geração de Demanda' };
const breakdownLabels = { adSets: 'Conjuntos de anúncios', ads: 'Anúncios', keywords: 'Palavras-chave', searchTerms: 'Termos de pesquisa' } as const;

export default async function PortalAdsView({ access, provider, query }: { access: PortalAccess; provider: 'meta' | 'google'; query: Record<string, string | string[] | undefined> }) {
  const today = operationalToday();
  const period = portalPeriod(query, portalParam(query, 'period') ? today : new Date(today.getTime() - 86_400_000));
  const accounts = await portalAdAccounts(access, provider);
  const chosen = accounts.find(account => account.id === portalParam(query, 'account')) ?? accounts[0];
  const availableBreakdowns: AdBreakdownKind[] = provider === 'meta' ? ['adSets', 'ads'] : ['keywords', 'searchTerms'];
  const breakdown = availableBreakdowns.find(kind => kind === portalParam(query, 'detail'));
  const selected = chosen && (await portalAdHistory(access, provider, chosen.id, period, breakdown))[0];
  const page = portalPage(query), pageSize = 25;
  const resultLabel = provider === 'meta' ? 'Conversões de lead atribuídas' : 'Conversões atribuídas';
  const scopeBase = portalPath(access.id, provider);
  const campaigns = selected?.current ?? [];
  const hasData = selected?.covered || selected?.fallback;
  const totals = campaigns.reduce((values, row) => ({ spend: values.spend + row.spend, clicks: values.clicks + row.clicks, impressions: values.impressions + row.impressions, conversions: values.conversions + row.conversions }), { spend: 0, clicks: 0, impressions: 0, conversions: 0 });
  const conversionValue = campaigns.reduce((sum, row) => sum + (row.conversionValue ?? 0), 0);
  const money = (value: number) => selected?.currency ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: selected.currency }).format(value) : number.format(value);
  return <><PortalTitle title={portalModules[provider]} />
    {!selected ? <PortalEmpty>Nenhuma conta vinculada. Os resultados aparecem após a conexão e a primeira sincronização da agência.</PortalEmpty> : <>
      <PeriodFilter value={period}><label className="grid gap-1 text-sm font-medium">Conta<select name="account" defaultValue={selected.id} className="min-h-10 rounded border border-input bg-surface px-2">{accounts.map((account, i) => <option key={account.id} value={account.id}>{account.accountName || `Conta ${i + 1}`}</option>)}</select></label></PeriodFilter>
      <section className="portal-card space-y-3"><div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="font-semibold">Resultados de {portalModules[provider]}</h2>
          {(selected.covered || selected.fallback) && <DateRange start={selected.covered ? period.start : selected.periodStart!} end={selected.covered ? period.end : selected.periodEnd!} />}</div>
        <p className="text-xs text-foreground-muted">{selected.lastError || selected.portalSyncFailures ? 'Falha na última sincronização' : selected.lastDailySync || selected.lastSyncAt ? `Atualizado em ${(selected.lastDailySync ?? selected.lastSyncAt)!.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : 'Aguardando sincronização'}</p>
      </div>
      {!selected.covered && <p className="text-sm text-foreground-muted">{selected.fallback ? 'Período solicitado sem cobertura completa. Exibindo o último período consolidado.' : 'As métricas estarão disponíveis quando o período for sincronizado.'}</p>}
      {hasData && <dl className="grid sm:grid-cols-3 lg:grid-cols-4">
        <Metric title="Investimento" value={money(totals.spend)} /><Metric title="Impressões" value={number.format(totals.impressions)} />
        <Metric title="Cliques" value={number.format(totals.clicks)} /><Metric title={resultLabel} value={number.format(totals.conversions)} help="Resultados atribuídos pela plataforma de anúncios." />
        <Metric title="Taxa de cliques (CTR)" value={totals.impressions ? percent.format(totals.clicks / totals.impressions) : null} />
        <Metric title="Custo por clique (CPC)" value={totals.clicks ? money(totals.spend / totals.clicks) : null} />
        <Metric title="Custo por mil impressões (CPM)" value={totals.impressions ? money(totals.spend * 1000 / totals.impressions) : null} />
        <Metric title="Custo por resultado" value={totals.conversions ? money(totals.spend / totals.conversions) : null} />
        {provider === 'google' ? <><Metric title="Taxa de conversão por clique" value={totals.clicks ? percent.format(totals.conversions / totals.clicks) : null} />
          <Metric title="Retorno sobre anúncios (ROAS)" value={conversionValue > 0 && totals.spend > 0 ? `${number.format(conversionValue / totals.spend)}×` : null} help="Valor de conversão informado pelo Google dividido pelo investimento. Consulte a configuração de receita da conta." /></> : <>
          <Metric title="Alcance único" value={selected.reach == null ? null : number.format(selected.reach)} help="Disponível para um dia sincronizado, sem somar pessoas entre dias." />
          <Metric title="Frequência" value={selected.reach ? number.format(totals.impressions / Number(selected.reach)) : null} />
        </>}
      </dl>}
      {selected.previousSpend !== null && <p className="text-sm text-foreground-muted">Investimento no período anterior: {money(selected.previousSpend)}</p>}
      </section>
      {!!selected.series.length && <PortalChart title="Cliques por dia" data={selected.series} />}
      <nav aria-label="Nível de detalhamento" className="flex flex-wrap gap-2 text-sm">
        {[undefined, ...availableBreakdowns].map(kind => {
          const params = new URLSearchParams({ account: selected.id, period: period.preset, from: period.start, to: period.end });
          if (kind) params.set('detail', kind);
          return <Link key={kind ?? 'campaigns'} prefetch={false} aria-current={breakdown === kind ? 'page' : undefined} className="rounded border border-border bg-surface px-3 py-2 font-semibold text-primary hover:bg-surface-subtle" href={`${scopeBase}?${params}`}>{kind ? breakdownLabels[kind] : 'Campanhas'}</Link>;
        })}
      </nav>
      {breakdown && (selected.details?.length ? <section className="portal-card space-y-3"><h2 className="font-semibold">{breakdownLabels[breakdown]}</h2>
        <p className="text-xs text-foreground-muted">Até 250 registros diários fornecidos pela plataforma.</p>
        <div className="portal-scroll overflow-auto" role="region" aria-label={breakdownLabels[breakdown]} tabIndex={0}>
          <table className="min-w-[32rem] w-full text-left text-sm"><thead><tr className="border-b border-border text-xs text-foreground-muted">{['Nome', 'Campanha', 'Investimento', 'Impressões', 'Cliques'].map(label => <th scope="col" className="px-2 py-2" key={label}>{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-border">{selected.details.slice((page - 1) * pageSize, page * pageSize).map(row => <tr key={row.id}>
              <th scope="row" className="max-w-72 wrap-anywhere px-2 py-2 font-medium">{row.label}{row.creative && <span className="block text-xs text-foreground-muted">{row.creative}</span>}</th>
              <td className="px-2 py-2">{row.campaign}</td><td className="px-2 py-2">{money(row.spend)}</td><td className="px-2 py-2">{number.format(row.impressions)}</td><td className="px-2 py-2">{number.format(row.clicks)}</td>
            </tr>)}</tbody></table>
        </div><PortalPager base={scopeBase} page={page} more={selected.details.length > page * pageSize} query={{ ...query, account: selected.id }} />
      </section> : <PortalEmpty>{selected.details ? 'A plataforma não retornou itens para este período.' : 'Este detalhamento ainda está indisponível para o período selecionado.'}</PortalEmpty>)}
      {!breakdown && !!campaigns.length && <section className="portal-card space-y-3"><h2 className="font-semibold">Campanhas</h2>
        <div className="portal-scroll overflow-auto" role="region" aria-label="Desempenho por campanha" tabIndex={0}>
          <table className="w-full min-w-[37rem] text-left text-sm"><thead><tr className="border-b border-border text-xs text-foreground-muted">{['Campanha', 'Status', 'Investimento', 'Impressões', 'Cliques', 'Conversões'].map(label => <th key={label} scope="col" className="px-2 py-2">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-border">{campaigns.slice((page - 1) * pageSize, page * pageSize).map(row => <tr key={row.externalId}>
              <th scope="row" className="max-w-72 wrap-anywhere px-2 py-2 font-medium">{row.name}{row.campaignType && <span className="block text-xs text-foreground-muted">{types[row.campaignType] ?? row.campaignType}</span>}</th>
              <td className="px-2 py-2">{statuses[row.status] ?? 'Indisponível'}</td><td className="px-2 py-2">{money(row.spend)}</td><td className="px-2 py-2">{number.format(row.impressions)}</td><td className="px-2 py-2">{number.format(row.clicks)}</td><td className="px-2 py-2">{number.format(row.conversions)}</td>
            </tr>)}</tbody></table>
        </div><PortalPager base={scopeBase} page={page} more={campaigns.length > page * pageSize} query={{ ...query, account: selected.id }} />
      </section>}
    </>}
  </>;
}
import Link from 'next/link';
import type { AdBreakdownKind } from '../../lib/ads-types';
