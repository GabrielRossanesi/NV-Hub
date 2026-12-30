import Link from 'next/link';
import { notFound } from 'next/navigation';
import { civilDate } from '../../lib/civil-date';
import type { PortalAccess } from '../../lib/portal-access';
import { portalReports } from '../../lib/portal-data';
import { portalPage, portalParam, portalPeriod } from '../../lib/portal-period';
import { isPortalModule, portalModules, portalPath, portalReportServices } from '../../lib/portal-policy';
import prisma from '../../lib/prisma';
import { taskDay } from '../../lib/task-template-plan';
import { PrintReport } from './portal-forms';
import PortalOverviewPage from './portal-overview';
import { DateRange, PeriodFilter, PortalEmpty, PortalPager, PortalTitle } from './portal-ui';

type Query = Record<string, string | string[] | undefined>;

export async function PortalReportList({ access, query }: { access: PortalAccess; query: Query }) {
  const period = portalPeriod(query), page = portalPage(query), base = portalPath(access.id, 'reports');
  const selectedModule = portalParam(query, 'service');
  const services = access.grants.reads.filter(value => value !== 'reports');
  const service = isPortalModule(selectedModule) && selectedModule !== 'reports' && services.includes(selectedModule) ? selectedModule : '';
  const rows = await prisma.clientPortalReport.findMany({ where: { ...portalReports(access, access.grants.reads),
    periodStart: { lte: civilDate(period.end) }, periodEnd: { gte: civilDate(period.start) }, ...(service ? { modules: { has: service } } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 20, take: 21,
    select: { id: true, title: true, periodStart: true, periodEnd: true } });
  return <><PortalTitle title="Relatórios"><Link href={`${base}/resultados`} className="text-sm font-semibold text-primary hover:underline">Gerar relatório de resultados</Link></PortalTitle>
    <PeriodFilter value={period}>{!!services.length && <label className="grid gap-1 text-sm font-medium">Serviço<select name="service" defaultValue={service} className="min-h-10 rounded border border-input bg-surface px-2"><option value="">Todos</option>{services.map(id => <option key={id} value={id}>{portalModules[id]}</option>)}</select></label>}</PeriodFilter>
    {!rows.length ? <PortalEmpty>A equipe ainda não disponibilizou relatórios para os filtros selecionados.</PortalEmpty> :
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">{rows.slice(0, 20).map(row => <li key={row.id} className="px-4 py-3">
        <Link href={`${base}/${encodeURIComponent(row.id)}`} prefetch={false} className="break-words font-semibold text-primary hover:underline">{row.title}</Link><DateRange start={taskDay(row.periodStart)} end={taskDay(row.periodEnd)} />
      </li>)}</ul>}
    <PortalPager base={base} page={page} more={rows.length > 20} query={query} />
  </>;
}

export function PortalResultsReport({ access, query }: { access: PortalAccess; query: Query }) {
  const period = portalPeriod(query);
  const { services, service, included } = portalReportServices(access.grants.reads, portalParam(query, 'service'));
  const exportQuery = new URLSearchParams({ period: period.preset, from: period.start, to: period.end, ...(service ? { service } : {}) });
  const brand = access.client.organization.portalBrand;
  return <><PortalTitle title="Relatório de resultados"><div className="portal-no-print flex flex-wrap items-center gap-3">
    <Link href={portalPath(access.id, 'reports')} className="text-sm font-semibold text-primary hover:underline">Voltar aos relatórios</Link>
    {access.grants.export && included.length > 0 && <><a className="text-sm font-semibold text-primary hover:underline" href={`/api/portal/${encodeURIComponent(access.id)}/reports/resultados?${exportQuery}`}>Baixar CSV</a><PrintReport /></>}
  </div></PortalTitle>
  <div className="portal-card space-y-1"><p className="font-semibold">{brand?.name || access.client.organization.name} · {access.client.companyName}</p><DateRange start={period.start} end={period.end} />
    <small className="text-foreground-muted">Período de comparação</small><DateRange start={period.previousStart} end={period.previousEnd} /></div>
  <PeriodFilter value={period}>{!!services.length && <label className="grid gap-1 text-sm font-medium">Serviço<select name="service" defaultValue={service ?? ''} className="min-h-10 rounded border border-input bg-surface px-2"><option value="">Todos</option>{services.map(id => <option key={id} value={id}>{portalModules[id]}</option>)}</select></label>}</PeriodFilter>
  {included.length ? <PortalOverviewPage access={{ ...access, grants: { ...access.grants, reads: included } }} period={period} query={query} embedded /> : <PortalEmpty>A equipe ainda não liberou serviços com indicadores para este acesso.</PortalEmpty>}
  </>;
}

export async function PortalReportDetail({ access, id }: { access: PortalAccess; id: string }) {
  const row = await prisma.clientPortalReport.findFirst({ where: { ...portalReports(access, access.grants.reads), id },
    select: { title: true, body: true, periodStart: true, periodEnd: true, modules: true } });
  if (!row) notFound();
  const brand = access.client.organization.portalBrand;
  return <><PortalTitle title={row.title}><div className="portal-no-print flex flex-wrap items-center gap-3">
    <Link href={portalPath(access.id, 'reports')} className="text-sm font-semibold text-primary hover:underline">Voltar aos relatórios</Link>
    {access.grants.export && <><a className="text-sm font-semibold text-primary hover:underline" href={`/api/portal/${encodeURIComponent(access.id)}/reports/${encodeURIComponent(id)}`}>Baixar CSV</a><PrintReport /></>}
  </div></PortalTitle>
    <article className="portal-card space-y-3"><header className="space-y-2 border-b border-border pb-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {brand?.logo && <img src={brand.logo} alt="" className="size-12 object-contain" />}
      <p className="font-semibold">{brand?.name || access.client.organization.name} · {access.client.companyName}</p>
      <DateRange start={taskDay(row.periodStart)} end={taskDay(row.periodEnd)} />
      {!!row.modules.length && <p className="text-sm text-foreground-muted">{row.modules.filter(isPortalModule).map(module => portalModules[module]).join(', ')}</p>}
    </header><p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{row.body}</p></article>
  </>;
}
