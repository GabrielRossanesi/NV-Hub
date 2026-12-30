import { fetchAdDay, reportingPeriod } from './ads-providers';
import { openCredentials } from './ads-crypto';
import type { AdBreakdownKind, AdBreakdownRow, AdCredentials, PortalCampaignMetric } from './ads-types';
import { providerValue } from './ads-validation';
import { civilDate } from './civil-date';
import { activePortalClient, openPortalServices, type PortalAccess } from './portal-access';
import { portalModules } from './portal-policy';
import { portalAdAccounts, portalScope } from './portal-data';
import { portalPeriod } from './portal-period';
import prisma from './prisma';
import { serializable } from './transaction';
import { logServerError } from './action-errors';

const minute = 60_000;

export async function syncPortalAdSnapshots() {
  const now = new Date();
  const candidates = await prisma.adConnection.findMany({
    where: { timezone: { not: null }, AND: [
      { OR: [{ portalSyncAfter: null }, { portalSyncAfter: { lte: now } }] },
      { OR: (['meta', 'google'] as const).map(provider => ({ provider, client: { ...activePortalClient,
        contractedServices: { some: { ...openPortalServices(), portalModule: provider } } } })) },
    ] },
    select: { id: true, organizationId: true, clientId: true, provider: true, timezone: true, revision: true, accountId: true, credentials: true,
      portalSyncAfter: true, portalSyncFailures: true }, orderBy: [{ portalSyncAfter: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }], take: 8,
  });
  const work = await Promise.all(candidates.map(async account => {
    const binding = JSON.stringify([account.organizationId, account.clientId, account.provider, account.accountId]);
    const lease = new Date(now.getTime() + 5 * minute);
    const scope = { id: account.id, organizationId: account.organizationId, clientId: account.clientId, revision: account.revision };
    const eligible = { ...scope, client: { ...activePortalClient, contractedServices: { some: { ...openPortalServices(), portalModule: account.provider } } } };
    const claim = await prisma.adConnection.updateMany({ where: { ...eligible, portalSyncAfter: account.portalSyncAfter }, data: { portalSyncAfter: lease } });
    if (!claim.count) return 'skipped';
    const ownsLease = { ...eligible, portalSyncAfter: lease };
    try {
      const creds = openCredentials<AdCredentials>(account.credentials, binding);
      const day = reportingPeriod(account.timezone!).periodEnd;
      const report = await fetchAdDay(providerValue(account.provider), account.accountId, creds, day);
      if (reportingPeriod(report.timezone).periodEnd < day) throw new Error('O fuso da conta mudou. Sincronize a conexão no painel.');
      return await serializable(async tx => {
        const saved = await tx.adConnection.updateMany({ where: ownsLease, data: { portalSyncAfter: new Date(now.getTime() + 1200 * minute), portalSyncFailures: 0 } });
        if (!saved.count) return 'skipped';
        const key = { connectionId: account.id, day: civilDate(day) };
        const data = { currency: report.currency, timezone: report.timezone, accountReach: report.accountReach === undefined ? null : BigInt(report.accountReach),
          campaigns: { campaigns: report.campaigns, breakdowns: report.breakdowns ?? {} }, syncedAt: new Date() };
        await tx.adPortalSnapshot.upsert({ where: { connectionId_day: key }, create: { ...key, ...data }, update: data });
        return 'synced';
      });
    } catch (error) {
      const failures = Math.min(account.portalSyncFailures + 1, 12);
      await prisma.adConnection.updateMany({ where: ownsLease, data: { portalSyncFailures: failures, portalSyncAfter: new Date(now.getTime() + Math.min(720, 15 * 2 ** (failures - 1)) * minute) } });
      logServerError('portal.ads.sync', error);
      return 'failed';
    }
  }));
  return { synced: work.filter(result => result === 'synced').length, failed: work.filter(result => result === 'failed').length };
}

export function aggregatePortalCampaigns(days: { campaigns: unknown }[]) {
  const rows = new Map<string, PortalCampaignMetric>();
  for (const day of days) {
    const data = adPayload(day.campaigns).campaigns;
    for (const record of data) {
      const previous = rows.get(record.externalId);
      const conversionValue = record.conversionValue == null || (previous && previous.conversionValue == null)
        ? undefined : record.conversionValue + (previous?.conversionValue ?? 0);
      rows.set(record.externalId, { ...record, spend: record.spend + (previous?.spend ?? 0), impressions: record.impressions + (previous?.impressions ?? 0),
        clicks: record.clicks + (previous?.clicks ?? 0), conversions: record.conversions + (previous?.conversions ?? 0), conversionValue });
    }
  }
  return [...rows.values()].sort((a, b) => b.spend - a.spend);
}

function adPayload(value: unknown): { campaigns: PortalCampaignMetric[]; breakdowns?: Partial<Record<AdBreakdownKind, AdBreakdownRow[]>> } {
  if (Array.isArray(value)) return { campaigns: value };
  if (value && typeof value === 'object' && 'campaigns' in value && Array.isArray(value.campaigns)) return value as ReturnType<typeof adPayload>;
  return { campaigns: [] };
}

function aggregateAdBreakdown(snapshots: { campaigns: unknown }[], kind: AdBreakdownKind) {
  const daily = snapshots.map(day => adPayload(day.campaigns).breakdowns?.[kind]);
  if (!daily.length || daily.some(rows => !Array.isArray(rows))) return null;
  const grouped = new Map<string, AdBreakdownRow>();
  for (const row of daily.flat()) {
    if (!row) continue;
    const previous = grouped.get(row.id);
    grouped.set(row.id, { ...row, clicks: row.clicks + (previous?.clicks ?? 0), impressions: row.impressions + (previous?.impressions ?? 0),
      spend: row.spend + (previous?.spend ?? 0), creative: row.creative ?? previous?.creative });
  }
  return [...grouped.values()].sort((a, b) => b.clicks - a.clicks);
}

type AdQuery = Record<string, string | string[] | undefined>;

export function adWindow(query: AdQuery, timezone: string | null, now = new Date()) {
  let zone = timezone;
  let yesterday: string;
  try {
    if (!zone) throw new Error();
    yesterday = reportingPeriod(zone, now).periodEnd;
  } catch {
    zone = null;
    yesterday = reportingPeriod('UTC', now).periodEnd;
  }
  const last = civilDate(yesterday);
  const today = new Date(last.getTime() + 86_400_000);
  const requested = portalPeriod(query, today);
  const rolling = ['last7', 'last15', 'last30'].includes(requested.preset);
  const period = rolling ? portalPeriod({ period: requested.preset }, last) : requested;
  const valid = !!zone && (query.period !== 'custom' || requested.preset === 'custom');
  return { period, zone, valid, complete: valid && period.end <= yesterday };
}

export const campaignTotals = (rows: PortalCampaignMetric[]) => rows.reduce((sum, row) => ({
  spend: sum.spend + row.spend, clicks: sum.clicks + row.clicks,
  impressions: sum.impressions + row.impressions, conversions: sum.conversions + row.conversions,
}), { spend: 0, clicks: 0, impressions: 0, conversions: 0 });

export async function portalAdHistory(access: Pick<PortalAccess, 'organizationId' | 'clientId'>, provider: 'meta' | 'google', connectionId: string,
  window: ReturnType<typeof adWindow>, breakdown?: AdBreakdownKind, summary = false) {
  const { period, zone, valid, complete } = window;
  const currentStart = civilDate(period.start), currentEnd = civilDate(period.end);
  const previousStart = civilDate(period.previousStart), previousEnd = civilDate(period.previousEnd);
  const connections = await prisma.adConnection.findMany({ where: { ...portalScope(access), provider, id: connectionId }, take: 1,
    select: { id: true, accountName: true, currency: true, timezone: true, periodStart: true, periodEnd: true, lastSyncAt: true, lastError: true, portalSyncFailures: true,
      campaigns: { select: { externalId: true, name: true, status: true, spend: true, impressions: true, clicks: true, conversions: true }, orderBy: { spend: 'desc' } },
      portalSnapshots: { where: { day: { gte: summary ? currentStart : previousStart, lte: currentEnd } }, orderBy: { day: 'asc' }, select: { day: true, currency: true, timezone: true, campaigns: true, accountReach: true, syncedAt: true } } } });
  return connections.map(({ portalSnapshots, campaigns, ...account }) => {
    const current = portalSnapshots.filter(day => day.day >= currentStart);
    const previous = portalSnapshots.filter(day => day.day <= previousEnd);
    const usable = valid && account.timezone === zone && !!account.currency && /^[A-Z]{3}$/.test(account.currency);
    const currenciesAgree = (rows: typeof current) => usable && rows.every(day =>
      day.currency === account.currency && day.timezone === zone && (Array.isArray(day.campaigns) ||
        (day.campaigns && typeof day.campaigns === 'object' && 'campaigns' in day.campaigns && Array.isArray(day.campaigns.campaigns))));
    const covered = current.length === period.days && currenciesAgree(current);
    const comparable = covered && previous.length === period.days && currenciesAgree(previous);
    const fallback = !covered && usable && !!account.lastSyncAt && account.periodStart === period.start && account.periodEnd === period.end;
    const source = covered ? 'Diário' : fallback ? 'Consolidado' : 'Indisponível';
    const lastDailySync = current.reduce<Date | null>((last, row) => !last || row.syncedAt > last ? row.syncedAt : last, null);
    const syncedAt = covered ? lastDailySync : fallback ? account.lastSyncAt : [lastDailySync, account.lastSyncAt]
      .reduce<Date | null>((last, date) => date && (!last || date > last) ? date : last, null);
    const freshness = syncedAt && zone ? syncedAt.toLocaleString('pt-BR', { timeZone: zone }) : 'Sem sincronização';
    const timing = !valid ? 'Confira o fuso e as datas' : complete ? 'Dias completos' : 'Inclui dia em andamento';
    return { ...account, covered, fallback, source, valid, syncedAt, freshness, timing, zone, period, reach: covered && period.days === 1 ? current[0].accountReach : null, details: covered && breakdown ? aggregateAdBreakdown(current, breakdown) : null,
      current: covered ? aggregatePortalCampaigns(current) : fallback ? campaigns.map(row => ({ ...row, spend: Number(row.spend), impressions: Number(row.impressions), clicks: Number(row.clicks) } as PortalCampaignMetric)) : [],
      series: covered && !summary ? current.map(day => ({ day: day.day.toISOString().slice(0, 10), count: aggregatePortalCampaigns([day]).reduce((value, row) => value + row.clicks, 0) })) : [],
      previousSpend: comparable ? aggregatePortalCampaigns(previous).reduce((value, row) => value + row.spend, 0) : null,
      availableDays: current.length, lastDailySync };
  });
}

export async function portalAdSummaries(access: Pick<PortalAccess, 'organizationId' | 'clientId'>, providers: ('meta' | 'google')[],
  query: AdQuery, now = new Date()) {
  return Promise.all(providers.map(async provider => {
    const accounts = await portalAdAccounts(access, provider);
    const summaries = await Promise.all(accounts.map(async account => {
      const window = adWindow(query, account.timezone, now);
      const [row] = await portalAdHistory(access, provider, account.id, window, undefined, true);
      if (!row) return null;
      const totals = row.covered || row.fallback ? campaignTotals(row.current) : null;
      return { id: row.id, provider, label: row.accountName, currency: row.currency, totals, valid: row.valid, source: row.source,
        zone: row.zone, period: row.period, syncedAt: row.syncedAt, freshness: row.freshness, timing: row.timing,
        failed: !!(row.lastError || row.portalSyncFailures) };
    }));
    return { provider, accounts: summaries.filter(row => row !== null) };
  }));
}

type AdSummary = Awaited<ReturnType<typeof portalAdSummaries>>[number]['accounts'][number];

export function adCsvRows(account: AdSummary) {
  const name = [portalModules[account.provider], account.label || 'Conta de anúncios'].join(' / ');
  const metrics = account.totals;
  return ([['Investimento', metrics?.spend], ['Impressões', metrics?.impressions],
    ['Cliques', metrics?.clicks], ['Conversões atribuídas', metrics?.conversions]] as const).map(([label, value]) => [
    name, label, value == null ? 'Indisponível' : String(value), account.currency ?? '',
    account.valid ? account.period.start : '', account.valid ? account.period.end : '', 'Atual', account.source,
    account.zone ?? '', account.timing, account.syncedAt?.toISOString() ?? '',
    account.failed ? 'Falha na última tentativa' : account.syncedAt ? 'Sincronizado' : 'Aguardando',
  ]);
}
