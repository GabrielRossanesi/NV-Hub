import { fetchAdDay, reportingPeriod } from './ads-providers';
import { openCredentials } from './ads-crypto';
import type { AdBreakdownKind, AdBreakdownRow, AdCredentials, PortalCampaignMetric } from './ads-types';
import { providerValue } from './ads-validation';
import { civilDate } from './civil-date';
import { activePortalClient, openPortalServices, type PortalAccess } from './portal-access';
import { portalScope } from './portal-data';
import type { portalPeriod } from './portal-period';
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
      const conversionValue = (record.conversionValue ?? 0) + (previous?.conversionValue ?? 0);
      rows.set(record.externalId, { ...record, spend: record.spend + (previous?.spend ?? 0), impressions: record.impressions + (previous?.impressions ?? 0),
        clicks: record.clicks + (previous?.clicks ?? 0), conversions: record.conversions + (previous?.conversions ?? 0), ...(conversionValue ? { conversionValue } : {}) });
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

export async function portalAdHistory(access: Pick<PortalAccess, 'organizationId' | 'clientId'>, provider: 'meta' | 'google', connectionId: string, period: ReturnType<typeof portalPeriod>, breakdown?: AdBreakdownKind) {
  const currentStart = civilDate(period.start), currentEnd = civilDate(period.end);
  const previousStart = civilDate(period.previousStart), previousEnd = civilDate(period.previousEnd);
  const connections = await prisma.adConnection.findMany({ where: { ...portalScope(access), provider, id: connectionId }, take: 1,
    select: { id: true, accountName: true, currency: true, timezone: true, periodStart: true, periodEnd: true, lastSyncAt: true, lastError: true, portalSyncFailures: true,
      campaigns: { select: { externalId: true, name: true, status: true, spend: true, impressions: true, clicks: true, conversions: true }, orderBy: { spend: 'desc' } },
      portalSnapshots: { where: { day: { gte: previousStart, lte: currentEnd } }, orderBy: { day: 'asc' }, select: { day: true, currency: true, timezone: true, campaigns: true, accountReach: true, syncedAt: true } } } });
  return connections.map(({ portalSnapshots, campaigns, ...account }) => {
    const current = portalSnapshots.filter(day => day.day >= currentStart);
    const previous = portalSnapshots.filter(day => day.day <= previousEnd);
    const currenciesAgree = (rows: typeof current) => rows.every(day => day.currency === account.currency && day.timezone === account.timezone);
    const covered = current.length === period.days && currenciesAgree(current);
    const comparable = covered && previous.length === period.days && currenciesAgree(previous);
    const fallback = !covered && !!account.lastSyncAt && !!account.periodStart && !!account.periodEnd && !!account.currency;
    return { ...account, covered, fallback, reach: covered && period.days === 1 ? current[0].accountReach : null, details: covered && breakdown ? aggregateAdBreakdown(current, breakdown) : null,
      current: covered ? aggregatePortalCampaigns(current) : fallback ? campaigns.map(row => ({ ...row, spend: Number(row.spend), impressions: Number(row.impressions), clicks: Number(row.clicks) } as PortalCampaignMetric)) : [],
      series: covered ? current.map(day => ({ day: day.day.toISOString().slice(0, 10), count: aggregatePortalCampaigns([day]).reduce((value, row) => value + row.clicks, 0) })) : [],
      previousSpend: comparable ? aggregatePortalCampaigns(previous).reduce((value, row) => value + row.spend, 0) : null,
      availableDays: current.length, lastDailySync: current.at(-1)?.syncedAt ?? null };
  });
}
