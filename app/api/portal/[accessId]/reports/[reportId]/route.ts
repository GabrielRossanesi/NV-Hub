import { loadPortalAccess } from '../../../../../../lib/portal-access';
import { portalAdSummaries } from '../../../../../../lib/portal-ads';
import { portalOverview, portalReports } from '../../../../../../lib/portal-data';
import { portalPeriod } from '../../../../../../lib/portal-period';
import { portalModules, portalReportServices } from '../../../../../../lib/portal-policy';
import prisma from '../../../../../../lib/prisma';
import { taskDay } from '../../../../../../lib/task-template-plan';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

function csvCell(value: string) {
  const safe = /^[\s\p{C}]*[=+@-]|^[\t\r\n]/u.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function exportCsv(rows: string[][], filename: string) {
  return new Response('\uFEFF' + rows.map(row => row.map(csvCell).join(';')).join('\r\n'), {
    headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` },
  });
}

export async function GET(request: Request, { params }: { params: Promise<{ accessId: string; reportId: string }> }) {
  const { accessId, reportId } = await params;
  const result = await loadPortalAccess(accessId, 'reports');
  if (result.kind !== 'allowed' || !result.access.grants.export) return new Response(null, { status: 404, headers });
  if (reportId === 'resultados') {
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const period = portalPeriod(query);
    const { included } = portalReportServices(result.access.grants.reads, query.service);
    if (!included.length) return new Response(null, { status: 404, headers });
    const providers = (['meta', 'google'] as const).filter(provider => included.includes(provider));
    const [view, ads] = await Promise.all([portalOverview(result.access, { ...result.access.grants, reads: included }, period),
      portalAdSummaries(result.access, providers, query)]);
    const rows = [['Serviço', 'Indicador', 'Valor', 'Moeda', 'Início', 'Fim', 'Período', 'Origem', 'Fuso', 'Cobertura', 'Última sincronização (UTC)', 'Sincronização']];
    const add = (service: string, label: string, value: number | null | undefined, currency = '', previous = false) => {
      if (value != null) rows.push([service, label, String(value), currency, previous ? period.previousStart : period.start, previous ? period.previousEnd : period.end, previous ? 'Anterior' : 'Atual', '', '', '', '', '']);
    };
    if (included.includes('leads')) {
      add('Leads', 'Recebidos', view.total);
      add('Leads', 'Recebidos', view.previousTotal, '', true);
      add('Leads', 'Em atendimento', view.open);
      add('Leads', 'Convertidos', view.won);
      add('Leads', 'Atendidos', view.commercial?.contacted);
      add('Leads', 'Qualificados', view.commercial?.qualified);
      add('Leads', 'Tempo até atendimento em horas', view.commercial?.hours);
      add('Leads', 'Receita registrada', view.commercial?.revenue, 'BRL');
    }
    if (included.includes('social')) {
      add('Social Media', 'Publicadas', view.published);
      add('Social Media', 'Publicadas', view.previousPublished, '', true);
      add('Social Media', 'Programadas ou aprovadas', view.scheduled);
      add('Social Media', 'Aguardando aprovação', view.pending);
    }
    for (const { accounts } of ads) for (const account of accounts) {
      const name = [portalModules[account.provider], account.label || 'Conta de anúncios'].join(' / ');
      const metrics = account.totals;
      for (const [label, value] of [['Investimento', metrics?.spend], ['Impressões', metrics?.impressions],
        ['Cliques', metrics?.clicks], ['Conversões atribuídas', metrics?.conversions]] as const) {
        rows.push([name, label, value == null ? 'Indisponível' : String(value), account.currency ?? '',
          account.period.start, account.period.end, 'Atual', account.source, account.zone ?? '', account.timing,
          account.syncedAt?.toISOString() ?? '', account.failed ? 'Falha na última tentativa' : account.syncedAt ? 'Sincronizado' : 'Aguardando']);
      }
    }
    return exportCsv(rows, 'relatorio-de-resultados.csv');
  }
  const report = await prisma.clientPortalReport.findFirst({ where: { ...portalReports(result.access, result.access.grants.reads), id: reportId },
    select: { title: true, periodStart: true, periodEnd: true, body: true } });
  if (!report) return new Response(null, { status: 404, headers });
  const csv = [['Título', 'Início', 'Fim', 'Análise'], [report.title, taskDay(report.periodStart), taskDay(report.periodEnd), report.body]];
  return exportCsv(csv, 'relatorio.csv');
}
