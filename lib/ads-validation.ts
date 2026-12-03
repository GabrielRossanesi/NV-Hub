import type { AdCredentials, AdProvider, CampaignMetric } from './ads-types';

export function isActiveCampaign(status: string) {
  return status === 'ACTIVE' || status === 'ENABLED';
}

export function providerValue(value: unknown): AdProvider {
  if (value !== 'google' && value !== 'meta') throw new Error('Plataforma inválida.');
  return value;
}
export function accountIdValue(provider: AdProvider, value: unknown) {
  if (typeof value !== 'string') throw new Error('Informe o ID da conta de anúncios.');
  const normalized = value.trim().replace(provider === 'google' ? /-/g : /^act_/, '');
  if (!(provider === 'google' ? /^\d{10}$/ : /^\d{5,30}$/).test(normalized)) throw new Error('ID da conta de anúncios inválido.');
  return normalized;
}
export function credentialsValue(provider: AdProvider, value: AdCredentials): AdCredentials {
  if (!value || typeof value !== 'object') throw new Error('Informe as credenciais.');
  const required = provider === 'meta' ? ['accessToken'] : ['clientId', 'clientSecret', 'refreshToken', 'developerToken'];
  const clean: Record<string, string> = {};
  for (const key of [...required, ...(provider === 'google' ? ['loginCustomerId'] : [])]) {
    const raw = value[key as keyof AdCredentials];
    if (key === 'loginCustomerId' && !raw) continue;
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 8192 || /[\r\n\x00-\x1f]/.test(raw)) throw new Error('Preencha as credenciais da plataforma.');
    clean[key] = key === 'loginCustomerId' ? accountIdValue('google', raw) : raw.trim();
  }
  return clean;
}
export function budgetValue(value: unknown) {
  if (value === null || value === '' || value === undefined) return null;
  const budget = Number(value);
  if (!Number.isFinite(budget) || budget < 0 || budget > 1e12) throw new Error('Orçamento inválido.');
  return Math.round(budget * 100) / 100;
}
export function totals(campaigns: CampaignMetric[]) {
  const values = campaigns.reduce((acc, item) => ({
    spend: acc.spend + item.spend, clicks: acc.clicks + item.clicks,
    impressions: acc.impressions + item.impressions, conversions: acc.conversions + item.conversions,
  }), { spend: 0, clicks: 0, impressions: 0, conversions: 0 });
  return { ...values, cpc: values.clicks ? values.spend / values.clicks : null,
    cpm: values.impressions ? values.spend / values.impressions * 1000 : null,
    ctr: values.impressions ? values.clicks / values.impressions * 100 : null,
    cpl: values.conversions ? values.spend / values.conversions : null };
}
export function normalizeLead(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Payload inválido.');
  const record = input as Record<string, unknown>;
  const text = (key: string, max = 300) => {
    if (record[key] === undefined || record[key] === null || record[key] === '') return null;
    if (typeof record[key] !== 'string' || record[key].length > max || /[\x00-\x1f]/.test(record[key] as string)) throw new Error(`Campo inválido: ${key}.`);
    return (record[key] as string).trim() || null;
  };
  const externalId = text('externalId', 160), name = text('name', 160);
  const email = text('email', 254), phone = text('phone', 40);
  if (!externalId || !name || (!email && !phone)) throw new Error('Informe externalId, name e email ou phone.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Email inválido.');
  return { externalId, name, email, phone, source: text('utm_source'), medium: text('utm_medium'),
    campaign: text('utm_campaign'), campaignId: text('campaignId'), content: text('utm_content'),
    term: text('utm_term'), gclid: text('gclid', 1024), fbclid: text('fbclid', 1024) };
}
