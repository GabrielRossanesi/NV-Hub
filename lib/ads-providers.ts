import type { AdBreakdownRow, AdCredentials, AdPeriod, AdProvider, CampaignMetric, PortalAdReport } from './ads-types';
import { civilDate } from './civil-date';

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const str = (value: unknown) => typeof value === 'string' ? value : '';
function number(value: unknown) {
  if (value === undefined || value === null) return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error('A plataforma retornou métricas inválidas.');
  return parsed;
}
function integer(value: unknown) {
  const parsed = number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error('A plataforma retornou uma contagem inválida.');
  return parsed;
}
async function request(url: string, init: RequestInit = {}, explainError?: (payload: unknown) => string | undefined) {
  let response: Response;
  try { response = await fetch(url, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25_000) }); }
  catch { throw new Error('A plataforma não respondeu. Tente sincronizar novamente.'); }
  if (!response.ok) {
    if (response.status === 429) throw new Error('Limite da plataforma atingido. Aguarde antes de tentar novamente.');
    // Only return fixed explanations for known codes. Provider bodies may contain credentials.
    if (explainError && response.status < 500) {
      const message = explainError(await response.json().catch(() => null));
      if (message) throw new Error(message);
    }
    if ([401, 403].includes(response.status)) throw new Error('Acesso recusado. Verifique as credenciais e as permissões da conta.');
    throw new Error(`Não foi possível consultar a plataforma (HTTP ${response.status}). Verifique o ID da conta e a configuração da API.`);
  }
  try { return await response.json() as unknown; }
  catch { throw new Error('Resposta inválida da plataforma. Tente novamente.'); }
}
export function reportingPeriod(timezone: string, now = new Date()) {
  // Same 30 complete civil days in the ad account's timezone for both providers.
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: string) => parts.find(p => p.type === type)!.value;
  const today = new Date(`${part('year')}-${part('month')}-${part('day')}T00:00:00Z`);
  return { periodStart: new Date(today.getTime() - 30 * 86400000).toISOString().slice(0, 10), periodEnd: new Date(today.getTime() - 86400000).toISOString().slice(0, 10) };
}
export function parseGoogleCampaign(value: unknown): CampaignMetric {
  const record = row(value), campaign = row(record.campaign), metrics = row(record.metrics);
  return { externalId: str(campaign.id), name: str(campaign.name), status: str(campaign.status),
    spend: number(metrics.costMicros) / 1e6, clicks: integer(metrics.clicks), impressions: integer(metrics.impressions), conversions: number(metrics.conversions) };
}
export function parseMetaCampaign(value: unknown, insight: unknown): CampaignMetric {
  const campaign = row(value), metrics = row(insight);
  const actions = Array.isArray(metrics.actions) ? metrics.actions.map(row) : [];
  const lead = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'].map(type => actions.find(action => action.action_type === type)).find(Boolean);
  return { externalId: str(campaign.id), name: str(campaign.name), status: str(campaign.effective_status) || str(campaign.status),
    spend: number(metrics.spend), clicks: integer(metrics.clicks), impressions: integer(metrics.impressions), conversions: number(lead?.value) };
}
function googleOAuthError(payload: unknown) {
  switch (row(payload).error) {
    case 'invalid_client':
    case 'unauthorized_client':
      return 'O Google recusou o cliente OAuth. Confira se o Client ID e o Client Secret pertencem à mesma credencial no Google Cloud.';
    case 'invalid_grant':
      return 'O Google recusou o Refresh Token. Gere um novo com o mesmo Client ID e Client Secret e use a conta Google que tem acesso aos anúncios.';
  }
}

function googleAdsError(payload: unknown) {
  const details = row(row(payload).error).details;
  if (!Array.isArray(details)) return;
  const codes = details.flatMap(detail => {
    const { errors, reason } = row(detail);
    const adsCodes = Array.isArray(errors) ? errors.flatMap(item => Object.values(row(row(item).errorCode))) : [];
    return [reason, ...adsCodes];
  });
  if (codes.includes('CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION')) return 'O projeto Google Cloud só tem acesso a contas de teste. Solicite acesso Explorer ou superior na Visão geral da Google Ads API.';
  if (codes.includes('SERVICE_DISABLED')) return 'Ative a Google Ads API no projeto Google Cloud onde você criou as credenciais OAuth.';
  if (codes.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')) return 'Gere um novo Refresh Token com a permissão https://www.googleapis.com/auth/adwords.';
  if (codes.includes('USER_PERMISSION_DENIED') || codes.includes('INVALID_LOGIN_CUSTOMER_ID_SERVING_CUSTOMER_ID_COMBINATION')) {
    return 'O Google recusou o acesso à conta de anúncios. Confira se o e-mail autorizado tem acesso a ela e se o ID da gerenciadora (MCC) está correto, quando aplicável.';
  }
  if (codes.includes('CLIENT_CUSTOMER_ID_INVALID') || codes.includes('CUSTOMER_NOT_FOUND')) return 'O Google não encontrou a conta de anúncios. Confira o ID da conta do cliente e o ID da gerenciadora, se utilizado.';
}

async function googleReport(accountId: string, credentials: AdCredentials, daily?: AdPeriod): Promise<PortalAdReport> {
  const version = process.env.GOOGLE_ADS_API_VERSION || 'v26';
  if (!/^v\d+$/.test(version)) throw new Error('Versão da API Google inválida no servidor.');
  const token = row(await request('https://oauth2.googleapis.com/token', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: credentials.clientId!, client_secret: credentials.clientSecret!, refresh_token: credentials.refreshToken!, grant_type: 'refresh_token' }) }, googleOAuthError));
  if (!str(token.access_token)) throw new Error('O Google não concedeu acesso. Gere uma nova autorização.');
  const headers: Record<string, string> = { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' };
  if (credentials.loginCustomerId) headers['login-customer-id'] = credentials.loginCustomerId;
  const search = async (query: string) => {
    const data = await request(`https://googleads.googleapis.com/${version}/customers/${accountId}/googleAds:searchStream`, { method: 'POST', headers, body: JSON.stringify({ query }) }, googleAdsError);
    if (!Array.isArray(data)) throw new Error('Resposta inválida do Google Ads.');
    return data.flatMap(batch => Array.isArray(row(batch).results) ? row(batch).results as unknown[] : []);
  };
  const customer = row(row((await search('SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone FROM customer LIMIT 1'))[0]).customer);
  const currency = str(customer.currencyCode), timezone = str(customer.timeZone);
  if (!/^[A-Z]{3}$/.test(currency) || !timezone) throw new Error('Não foi possível identificar a moeda e o fuso da conta.');
  const period = daily ?? reportingPeriod(timezone);
  const typeField = daily ? ', campaign.advertising_channel_type' : '';
  const dateFilter = `segments.date BETWEEN '${period.periodStart}' AND '${period.periodEnd}'`;
  const breakdown = async (resource: 'keyword_view' | 'search_term_view'): Promise<AdBreakdownRow[] | undefined> => {
    try {
      const field = resource === 'keyword_view' ? 'ad_group_criterion.keyword.text' : 'search_term_view.search_term';
      const results = await search(`SELECT ${field}, campaign.name, campaign.id, metrics.impressions, metrics.clicks, metrics.cost_micros FROM ${resource} WHERE ${dateFilter} ORDER BY metrics.clicks DESC LIMIT 250`);
      return results.flatMap(value => {
        const record = row(value), item = row(record.metrics), campaign = row(record.campaign);
        const label = resource === 'keyword_view' ? str(row(row(record.adGroupCriterion).keyword).text) : str(row(record.searchTermView).searchTerm);
        return label ? [{ id: `${str(campaign.id)}:${label}`, label, campaign: str(campaign.name), clicks: integer(item.clicks), impressions: integer(item.impressions), spend: number(item.costMicros) / 1e6 }] : [];
      });
    } catch { return undefined; }
  };
  const [inventory, metrics, keywords, searchTerms] = await Promise.all([
    search(`SELECT campaign.id, campaign.name, campaign.status${typeField} FROM campaign WHERE campaign.status != 'REMOVED'`),
    search(`SELECT campaign.id, campaign.name, campaign.status${typeField}, metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions${daily ? ', metrics.conversions_value' : ''} FROM campaign WHERE ${dateFilter}`),
    daily ? breakdown('keyword_view') : undefined,
    daily ? breakdown('search_term_view') : undefined,
  ]);
  const parse = (value: unknown) => {
    const item = parseGoogleCampaign(value), type = str(row(row(value).campaign).advertisingChannelType);
    const conversionValue = row(row(value).metrics).conversionsValue;
    return { ...item, ...(daily && type ? { campaignType: type } : {}), ...(daily && conversionValue != null && conversionValue !== '' ? { conversionValue: number(conversionValue) } : {}) };
  };
  const merged = new Map(inventory.map(value => { const item = parse(value); return [item.externalId, item]; }));
  for (const value of metrics) { const item = parse(value); merged.set(item.externalId, item); }
  const campaigns = [...merged.values()];
  return { accountName: str(customer.descriptiveName) || accountId, currency, timezone, ...period, amountDue: null, campaigns,
    ...(daily ? { breakdowns: { ...(keywords ? { keywords } : {}), ...(searchTerms ? { searchTerms } : {}) } } : {}) };
}
async function metaReport(accountId: string, credentials: AdCredentials, daily?: AdPeriod): Promise<PortalAdReport> {
  const version = process.env.META_ADS_API_VERSION || 'v27.0';
  if (!/^v\d+\.0$/.test(version)) throw new Error('Versão da API Meta inválida no servidor.');
  const root = `https://graph.facebook.com/${version}/act_${accountId}`;
  const headers = { Authorization: `Bearer ${credentials.accessToken}` };
  const get = (path: string, params: Record<string, string>) => request(`${root}${path}?${new URLSearchParams(params)}`, { headers });
  const account = row(await get('', { fields: 'id,name,currency,timezone_name,balance' }));
  const currency = str(account.currency), timezone = str(account.timezone_name);
  if (!/^[A-Z]{3}$/.test(currency) || !timezone) throw new Error('Não foi possível identificar a moeda e o fuso da conta.');
  const period = daily ?? reportingPeriod(timezone);
  const list = async (path: string, params: Record<string, string>, maxItems?: number) => {
    const items: unknown[] = [];
    let after = '';
    for (let page = 0; page < 100; page++) {
      const data = row(await get(path, { ...params, limit: '500', ...(after ? { after } : {}) }));
      if (!Array.isArray(data.data)) throw new Error('Resposta inválida da Meta.');
      items.push(...data.data);
      if (maxItems && items.length >= maxItems) return items.slice(0, maxItems);
      const paging = row(data.paging);
      if (!paging.next) return items;
      const next = str(row(paging.cursors).after);
      if (!next || next === after) throw new Error('A Meta retornou uma paginação incompleta. Tente novamente.');
      after = next;
    }
    throw new Error('A conta excedeu o limite de consulta. Nenhum resultado parcial foi salvo.');
  };
  const timeRange = JSON.stringify({ since: period.periodStart, until: period.periodEnd });
  const detail = async (level: 'adset' | 'ad'): Promise<AdBreakdownRow[] | undefined> => {
    try {
      const results = await list('/insights', { level, fields: `${level}_id,${level}_name,campaign_name,spend,clicks,impressions`, time_range: timeRange }, 250);
      const assets = level === 'ad' ? await list('/ads', { fields: 'id,creative{name,title}' }, 250).catch(() => []) : [];
      const creatives = new Map(assets.map(value => [str(row(value).id), str(row(row(value).creative).title) || str(row(row(value).creative).name)]));
      return results.flatMap(value => {
        const record = row(value), id = str(record[`${level}_id`]), creative = creatives.get(id);
        return id ? [{ id, label: str(record[`${level}_name`]) || id, campaign: str(record.campaign_name), clicks: integer(record.clicks), impressions: integer(record.impressions), spend: number(record.spend), ...(creative ? { creative } : {}) }] : [];
      });
    } catch { return undefined; }
  };
  const [campaigns, insights, accountInsights, adSets, ads] = await Promise.all([
    list('/campaigns', { fields: 'id,name,status,effective_status' }),
    list('/insights', { level: 'campaign', fields: 'campaign_id,spend,clicks,impressions,actions', time_range: timeRange }),
    daily ? list('/insights', { level: 'account', fields: 'reach', time_range: timeRange }).catch(() => []) : [],
    daily ? detail('adset') : undefined, daily ? detail('ad') : undefined,
  ]);
  const metrics = new Map(insights.map(value => [str(row(value).campaign_id), value]));
  // Include insight-only campaigns as well, so historical spend is never silently lost.
  const seen = new Set(campaigns.map(value => str(row(value).id)));
  for (const insight of insights) if (!seen.has(str(row(insight).campaign_id))) campaigns.push({ id: row(insight).campaign_id, name: `Campanha ${row(insight).campaign_id}`, status: 'UNKNOWN' });
  return { accountName: str(account.name) || accountId, currency, timezone, ...period,
    ...(row(accountInsights[0]).reach == null ? {} : { accountReach: integer(row(accountInsights[0]).reach) }),
    ...(daily ? { breakdowns: { ...(adSets ? { adSets } : {}), ...(ads ? { ads } : {}) } } : {}),
    amountDue: account.balance === undefined ? null : number(account.balance) / metaCurrencyOffset(currency),
    campaigns: campaigns.map(value => parseMetaCampaign(value, metrics.get(str(row(value).id)))) };
}
export async function fetchAdReport(provider: AdProvider, accountId: string, credentials: AdCredentials) {
  return provider === 'google' ? googleReport(accountId, credentials) : metaReport(accountId, credentials);
}

export async function fetchAdDay(provider: AdProvider, accountId: string, credentials: AdCredentials, day: string) {
  civilDate(day);
  const period = { periodStart: day, periodEnd: day };
  return provider === 'google' ? googleReport(accountId, credentials, period) : metaReport(accountId, credentials, period);
}

export function metaCurrencyOffset(currency: string) {
  return ['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND'].includes(currency) ? 1 : 100;
}
