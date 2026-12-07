export type AdProvider = 'google' | 'meta';
export type AdCredentials = {
  accessToken?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  loginCustomerId?: string;
};
export type CampaignMetric = {
  externalId: string;
  name: string;
  status: string;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
};
export type PortalCampaignMetric = CampaignMetric & { campaignType?: string; conversionValue?: number };
export type AdBreakdownKind = 'adSets' | 'ads' | 'keywords' | 'searchTerms';
export type AdBreakdownRow = { id: string; label: string; campaign: string; clicks: number; impressions: number; spend: number; creative?: string };
export type AdPeriod = { periodStart: string; periodEnd: string };
export type PortalAdReport = AdReport & { campaigns: PortalCampaignMetric[]; accountReach?: number; breakdowns?: Partial<Record<AdBreakdownKind, AdBreakdownRow[]>> };
export type AdReport = {
  accountName: string;
  currency: string;
  timezone: string;
  periodStart: string;
  periodEnd: string;
  amountDue: number | null;
  campaigns: CampaignMetric[];
};
export type AdConnectionView = {
  id: string;
  provider: AdProvider;
  accountId: string;
  accountName: string | null;
  currency: string | null;
  timezone: string | null;
  budget: number | null;
  amountDue: number | null;
  lastSyncAt: string | null;
  lastError: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  campaigns: CampaignMetric[];
};
export type CapturedLeadView = {
  id: string; name: string; email: string | null; phone: string | null;
  source: string | null; medium: string | null; campaign: string | null;
  campaignId: string | null; gclid: string | null; fbclid: string | null; createdAt: string;
};
export type ClientAdsView = {
  canManage: boolean; encryptionReady: boolean; intakeEnabled: boolean;
  connections: AdConnectionView[]; leads: CapturedLeadView[]; leadCount: number;
};
