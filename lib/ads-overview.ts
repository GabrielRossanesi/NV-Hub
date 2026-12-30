import { isActiveCampaign } from './ads-validation';

export type TrafficAccount = {
  id: string; clientId: string; clientName: string; provider: string; label: string;
  currency: string | null; budget: number | null; amountDue: number | null;
  timezone: string | null;
  lastSyncAt: Date | null; syncFailed: boolean; periodStart: string | null; periodEnd: string | null;
};

type CampaignGroup = { connectionId: string; status: string; count: number; spend: number };
export type TrafficNotice = 'sync-failed' | 'not-synced' | 'stale' | 'over-budget' | 'low-budget';
export const trafficNoticeLabels: Record<TrafficNotice, string> = {
  'sync-failed': 'Falha na última sincronização',
  'not-synced': 'Aguardando sincronização',
  stale: 'Dados desatualizados',
  'over-budget': 'Orçamento excedido',
  'low-budget': 'Orçamento no fim',
};

export function buildTrafficOverview(accounts: TrafficAccount[], groups: CampaignGroup[], now = new Date()) {
  const campaignTotals = new Map<string, { count: number; active: number; spend: number }>();
  for (const group of groups) {
    const total = campaignTotals.get(group.connectionId) ?? { count: 0, active: 0, spend: 0 };
    total.count += group.count;
    if (isActiveCampaign(group.status)) total.active += group.count;
    total.spend += group.spend;
    campaignTotals.set(group.connectionId, total);
  }

  return accounts.map(({ lastSyncAt, syncFailed, ...account }) => {
    const total = campaignTotals.get(account.id) ?? { count: 0, active: 0, spend: 0 };
    const hasReport = !!(lastSyncAt && account.periodStart && account.periodEnd);
    const remaining = hasReport && account.budget !== null && account.currency
      ? Math.round((account.budget - total.spend) * 100) / 100 : null;
    const notices: TrafficNotice[] = [];
    if (syncFailed) notices.push('sync-failed');
    else if (!hasReport) notices.push('not-synced');
    else if (lastSyncAt && now.getTime() - lastSyncAt.getTime() >= 48 * 60 * 60 * 1000) notices.push('stale');
    if (remaining !== null && account.budget !== null) {
      if (remaining < 0) notices.push('over-budget');
      else if (remaining <= account.budget * 0.2) notices.push('low-budget');
    }
    return { ...account, ...total, remaining, notices, hasReport, lastSyncAt: lastSyncAt?.toISOString() ?? null };
  });
}

export type TrafficRow = ReturnType<typeof buildTrafficOverview>[number];
