import Link from 'next/link';
import { civilDate } from '../../lib/civil-date';
import type { PortalAccess } from '../../lib/portal-access';
import { portalAdAccounts, portalAdSummaries, portalOverview } from '../../lib/portal-data';
import type { portalPeriod } from '../../lib/portal-period';
import { portalModules, portalPath } from '../../lib/portal-policy';
import { taskDay } from '../../lib/task-template-plan';
import PortalChart from './portal-chart';
import { DateRange, Metric, PeriodFilter, PortalEmpty, PortalTitle } from './portal-ui';

const percentage = (above: number | undefined, total: number) => above !== undefined && total > 0 ? new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 }).format(above / total) : null;
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export default async function PortalOverviewPage({ access, period, preview = false, embedded = false }: { access: PortalAccess; period: ReturnType<typeof portalPeriod>; preview?: boolean; embedded?: boolean }) {
  const { reads } = access.grants;
  const activeProviders = (['meta', 'google'] as const).filter(provider => reads.includes(provider));
  const [view, ads, adSummaries] = await Promise.all([portalOverview(access, access.grants, period),
    Promise.all(activeProviders.map(async provider => ({ provider, accounts: await portalAdAccounts(access, provider) }))),
    portalAdSummaries(access, activeProviders, period.start, period.end)]);
  const counts = new Map(view.days.map(point => [point.day, point.count]));
  const data = Array.from({ length: period.days }, (_, index) => {
    const date = civilDate(period.start); date.setUTCDate(date.getUTCDate() + index);
    const day = taskDay(date);
    return { day, count: counts.get(day) ?? 0 };
  });
  return <>{!embedded && <PortalTitle title="Visão geral"><DateRange start={period.start} end={period.end} className="portal-period-label" /></PortalTitle>}
    {!preview && !embedded && !!reads.length && <PeriodFilter value={period} />}
    {!reads.length && <PortalEmpty>Seu acesso está ativo. A equipe ainda não disponibilizou módulos para esta conta.</PortalEmpty>}
    {reads.includes('leads') && <>
      <section className="portal-card space-y-3"><h2 className="font-semibold">Resultados comerciais</h2><p className="text-xs text-foreground-muted">Leads recebidos no período e situação atual no CRM.</p>
        <dl className="portal-metric-grid">
          <Metric title="Leads recebidos" value={view.total} previous={view.previousTotal} />
          <Metric title="Em atendimento" value={view.open} /><Metric title="Convertidos" value={view.won} />
          <Metric title="Conversão em vendas" value={percentage(view.won, view.total)} />
          <Metric title="Taxa de atendimento" value={percentage(view.commercial?.contacted, view.total)} help="Contatos com atendimento registrado entre os leads recebidos." />
          <Metric title="Taxa de qualificação" value={percentage(view.commercial?.qualified, view.total)} />
          <Metric title="Tempo até o primeiro contato" value={view.commercial?.hours == null ? null : `${view.commercial.hours.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} h`} />
          <Metric title="Receita registrada" value={view.commercial?.revenue == null ? null : money.format(view.commercial.revenue)} />
        </dl>
      </section>
      {!!view.total && <PortalChart title="Leads recebidos por dia" data={data} />}
      {!!view.losses.length && <section className="portal-card space-y-2"><h2 className="font-semibold">Principais motivos de perda</h2><dl className="divide-y divide-border">{view.losses.map(loss => <div className="flex justify-between gap-3 py-2 text-sm" key={loss.lossReason}>
        <dt className="min-w-0 break-words">{loss.lossReason}</dt><dd className="tabular-nums">{loss._count.lossReason}</dd></div>)}</dl></section>}
    </>}
    {reads.includes('social') && <section className="portal-card space-y-3"><h2 className="font-semibold">Publicações</h2>
      <dl className="grid gap-2 sm:grid-cols-3"><Metric title="Publicadas" value={view.published} previous={view.previousPublished} /><Metric title="Programadas ou aprovadas" value={view.scheduled} /><Metric title="Aguardando aprovação" value={view.pending} /></dl>
    </section>}
    {ads.length > 0 && <section className="portal-card space-y-3"><h2 className="font-semibold">Campanhas de anúncios</h2>
      <ul className="divide-y divide-border">{ads.map(({ provider, accounts }) => <li key={provider} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
        {preview ? <span>{portalModules[provider]}</span> : <Link className="font-semibold text-primary hover:underline" prefetch={false} href={portalPath(access.id, provider)}>{portalModules[provider]}</Link>}
        <span className="text-foreground-muted">{accounts.length ? `${accounts.length} ${accounts.length === 1 ? 'conta vinculada' : 'contas vinculadas'}` : 'Aguardando conexão'}</span>
      </li>)}</ul>
      {adSummaries.map(account => {
        const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: account.currency });
        return <div className="space-y-2 border-t border-border pt-3" key={account.id}><h3 className="text-sm font-semibold">{portalModules[account.provider]} · {account.label || 'Conta de anúncios'}</h3>
          <dl className="portal-metric-grid"><Metric title="Investimento" value={money.format(account.spend)} /><Metric title="Impressões" value={account.impressions} />
            <Metric title="Cliques" value={account.clicks} /><Metric title="Conversões atribuídas" value={account.conversions} />
            <Metric title="Taxa de cliques" value={percentage(account.clicks, account.impressions)} /><Metric title="Custo por clique" value={account.clicks ? money.format(account.spend / account.clicks) : null} />
            <Metric title="Custo por mil impressões" value={account.impressions ? money.format(account.spend * 1000 / account.impressions) : null} />
            {account.provider === 'meta' && <Metric title="Custo por lead atribuído pela Meta" value={account.conversions ? money.format(account.spend / account.conversions) : null} />}</dl>
        </div>;
      })}
    </section>}
    {!embedded && access.client.contractedServices.length > 0 && <section className="portal-card space-y-3"><h2 className="font-semibold">Serviços ativos</h2>
      <ul className="flex flex-wrap gap-2">{access.client.contractedServices.map((link, index) => <li key={`${link.service.name}:${index}`} className="rounded bg-surface-subtle px-3 py-1.5 text-sm">{link.service.name}</li>)}</ul>
    </section>}
  </>;
}
