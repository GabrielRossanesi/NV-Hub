import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
let assertions = 0;
const equal = (...args) => { assert.deepEqual(...args); assertions++; };
const rejects = async (...args) => { await assert.rejects(...args); assertions++; };
const throws = (...args) => { assert.throws(...args); assertions++; };
function load(file, imports = {}, globals = {}) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
  const testModule = { exports: {} };
  const sandbox = { module: testModule, exports: testModule.exports, require: name => name in imports ? imports[name] : require(name),
    Buffer, URL, URLSearchParams, Response, Request, AbortSignal, TextDecoder, process, console, ...globals };
  vm.runInNewContext(compiled, sandbox, { filename: file });
  return testModule.exports;
}
const validation = load('lib/ads-validation.ts');
equal(validation.accountIdValue('google', '123-456-7890'), '1234567890');
equal(validation.accountIdValue('meta', 'act_123456789'), '123456789');
throws(() => validation.accountIdValue('google', '1/../../customers'), /inválido/);
throws(() => validation.providerValue('other'), /inválida/);
throws(() => validation.credentialsValue('meta', { accessToken: 'secret\r\nx-injected: x' }), /credenciais/);
throws(() => validation.credentialsValue('google', { accessToken: 'wrong-kind' }), /credenciais/);
equal(JSON.stringify(validation.credentialsValue('meta', { accessToken: 'token', refreshToken: 'discard-me' })), '{"accessToken":"token"}');
throws(() => validation.budgetValue(-1), /inválido/);
equal(validation.budgetValue(''), null);
equal(validation.totals([{ spend: 100, clicks: 10, impressions: 1000, conversions: 2 }, { spend: 900, clicks: 90, impressions: 9000, conversions: 8 }]).cpc, 10);
equal(validation.totals([]).cpc, null);
equal(validation.totals([]).cpl, null);
const { buildTrafficOverview } = load('lib/ads-overview.ts', { './ads-validation': validation });
const checkedAt = new Date('2026-12-02T12:00:00Z');
const trafficAccount = { id: 'account', clientId: 'client', clientName: 'Cliente', label: 'Conta', provider: 'google',
  currency: 'BRL', budget: 100, amountDue: null, periodStart: '2026-11-02', periodEnd: '2026-12-01', lastSyncAt: checkedAt, syncFailed: false };
const [low, over, pending, stale, unbudgeted] = buildTrafficOverview([
  trafficAccount, { ...trafficAccount, id: 'over', currency: 'USD', provider: 'meta', amountDue: 25 },
  { ...trafficAccount, id: 'pending', lastSyncAt: null, syncFailed: true },
  { ...trafficAccount, id: 'stale', lastSyncAt: new Date('2026-11-30T12:00:00Z'), budget: 120 },
  { ...trafficAccount, id: 'unbudgeted', budget: null },
], [
  { connectionId: 'account', status: 'ENABLED', count: 2, spend: 70 },
  { connectionId: 'account', status: 'PAUSED', count: 1, spend: 10 },
  { connectionId: 'over', status: 'ACTIVE', count: 1, spend: 145 },
], checkedAt);
equal([low.active, low.count, low.remaining, ...low.notices], [2, 3, 20, 'low-budget']);
equal([over.currency, over.remaining, over.amountDue, ...over.notices], ['USD', -45, 25, 'over-budget']);
equal([pending.remaining, ...pending.notices], [null, 'sync-failed']);
equal([stale.remaining, ...stale.notices], [120, 'stale']);
equal([unbudgeted.remaining, ...unbudgeted.notices], [null]);
throws(() => validation.normalizeLead({ name: 'A', email: 'a@example.com' }), /externalId/);
throws(() => validation.normalizeLead({ externalId: '1', name: 'A', email: 'bad' }), /Email/);
throws(() => validation.normalizeLead({ externalId: '1', name: 'A', phone: '1', utm_campaign: 'x'.repeat(301) }), /utm_campaign/);
const cleanLead = validation.normalizeLead({ externalId: 'lead1', name: 'Pessoa', phone: '11999990000', organizationId: 'attacker', clientId: 'attacker', utm_source: 'google', campaignId: 'camp1', gclid: 'click1' });
equal(cleanLead.organizationId, undefined);
equal(cleanLead.clientId, undefined);
equal(cleanLead.campaignId, 'camp1');

const previousKey = process.env.NVHUB_INTEGRATIONS_KEY;
process.env.NVHUB_INTEGRATIONS_KEY = '11'.repeat(32);
const crypto = load('lib/ads-crypto.ts');
const cipher = crypto.sealCredentials({ accessToken: 'do-not-expose' }, 'org:client:meta:account');
equal(cipher.includes('do-not-expose'), false);
equal(crypto.openCredentials(cipher, 'org:client:meta:account').accessToken, 'do-not-expose');
throws(() => crypto.openCredentials(cipher, 'another-org:client:meta:account'), /Reconecte/);
throws(() => crypto.openCredentials(cipher.slice(0, -8) + 'aaaaaaaa', 'org:client:meta:account'), /Reconecte/);
equal(crypto.hashCaptureKey('sample').length, 64);
equal(crypto.captureKey().length, 43);
delete process.env.NVHUB_INTEGRATIONS_KEY;
throws(() => crypto.sealCredentials({}, 'context'), /chave/);
process.env.NVHUB_INTEGRATIONS_KEY = '11'.repeat(32);

let requests = [];
let fetchImpl;
const providers = load('lib/ads-providers.ts', { './civil-date': load('lib/civil-date.ts') }, { fetch: async (url, init) => {
  requests.push({ url, init }); return fetchImpl(url, init);
} });
equal(providers.reportingPeriod('America/Sao_Paulo', new Date('2026-12-02T01:00:00Z')).periodEnd, '2026-11-30');
equal(providers.reportingPeriod('Asia/Tokyo', new Date('2026-12-02T01:00:00Z')).periodEnd, '2026-12-01');
equal(providers.parseGoogleCampaign({ campaign: { id: '1', name: 'A', status: 'ENABLED' }, metrics: { costMicros: '12345678', clicks: '20', impressions: '100', conversions: 2.5 } }).spend, 12.345678);
equal(providers.parseMetaCampaign({ id: '1', status: 'ACTIVE' }, { actions: [{ action_type: 'lead', value: '5' }, { action_type: 'offsite_conversion.fb_pixel_lead', value: '5' }] }).conversions, 5);
equal(providers.metaCurrencyOffset('BRL'), 100);
equal(providers.metaCurrencyOffset('JPY'), 1);
throws(() => providers.parseGoogleCampaign({ metrics: { clicks: '999999999999999999' } }), /contagem inválida/);
fetchImpl = async () => new Response('secret-provider-error', { status: 403 });
await rejects(() => providers.fetchAdReport('meta', '123456', { accessToken: 'secret' }), /Acesso recusado/);
equal(requests[0].url.includes('secret'), false);
equal(requests[0].init.headers.Authorization, 'Bearer secret');
fetchImpl = async () => new Response('{}', { status: 429 });
await rejects(() => providers.fetchAdReport('meta', '123456', { accessToken: 'secret' }), /Limite/);
requests = [];
fetchImpl = async url => {
  const parsed = new URL(url);
  if (parsed.pathname.endsWith('/act_123456')) return Response.json({ name: 'Conta', currency: 'BRL', timezone_name: 'America/Sao_Paulo', balance: '1234' });
  if (parsed.pathname.endsWith('/campaigns')) {
    if (!parsed.searchParams.get('after')) return Response.json({ data: [{ id: '1', name: 'Ativa sem cliques', effective_status: 'ACTIVE' }], paging: { next: 'https://evil.test/steal-token', cursors: { after: 'page2' } } });
    return Response.json({ data: [{ id: '2', name: 'Pausada', effective_status: 'PAUSED' }] });
  }
  return Response.json({ data: [{ campaign_id: '2', spend: '25', clicks: '5', impressions: '500' }, { campaign_id: '3', spend: '5', clicks: '1', impressions: '100' }] });
};
const report = await providers.fetchAdReport('meta', '123456', { accessToken: 'secret' });
equal(report.campaigns.length, 3);
equal(report.campaigns[0].spend, 0);
equal(report.amountDue, 12.34);
equal(validation.totals(report.campaigns).spend, 30);
equal(requests.every(req => req.url.startsWith('https://graph.facebook.com/')), true);
equal(requests.some(req => req.url.includes('after=page2')), true);
fetchImpl = async url => {
  if (url.includes('/campaigns')) return Response.json({ data: [], paging: { next: 'x', cursors: { after: 'repeat' } } });
  if (url.includes('/insights')) return Response.json({ data: [] });
  return Response.json({ currency: 'BRL', timezone_name: 'UTC' });
};
await rejects(() => providers.fetchAdReport('meta', '123456', { accessToken: 'secret' }), /paginação incompleta/);
fetchImpl = async url => {
  const parsed = new URL(url);
  if (parsed.pathname.endsWith('/act_123456')) return Response.json({ currency: 'BRL', timezone_name: 'America/Sao_Paulo' });
  if (parsed.pathname.endsWith('/campaigns')) return Response.json({ data: [{ id: 'c1', name: 'Campanha' }] });
  if (parsed.pathname.endsWith('/ads')) return Response.json({ data: [{ id: 'ad1', creative: { title: 'Criativo' } }] });
  equal(JSON.parse(parsed.searchParams.get('time_range')).since, '2026-12-05');
  const level = parsed.searchParams.get('level');
  const data = { account: [{ reach: '90' }], campaign: [{ campaign_id: 'c1', spend: '20', clicks: '3', impressions: '120' }],
    adset: [{ adset_id: 'set1', adset_name: 'Conjunto', spend: '20' }], ad: [{ ad_id: 'ad1', ad_name: 'Anúncio', spend: '20' }] };
  return Response.json({ data: data[level] });
};
const metaDay = await providers.fetchAdDay('meta', '123456', { accessToken: 'secret' }, '2026-12-05');
equal(metaDay.accountReach, 90);
equal(metaDay.breakdowns.adSets[0].label, 'Conjunto');
equal(metaDay.breakdowns.ads[0].creative, 'Criativo');
fetchImpl = async (url, init) => {
  if (url.includes('oauth2')) return Response.json({ access_token: 'short-lived' });
  const query = JSON.parse(init.body).query;
  if (query.includes('FROM customer')) return Response.json([{ results: [{ customer: { id: '1234567890', descriptiveName: 'Google', currencyCode: 'USD', timeZone: 'UTC' } }] }]);
  if (!query.includes('metrics.')) return Response.json([{ results: [{ campaign: { id: '1', name: 'Ativa sem métricas', status: 'ENABLED' } }] }]);
  return Response.json([{ results: [{ campaign: { id: '2', name: 'Removida', status: 'REMOVED' }, metrics: { costMicros: '5000000', clicks: '1', impressions: '10', conversions: 0 } }] }]);
};
const googleCredentials = { clientId: 'oauth-client', clientSecret: 'secret', refreshToken: 'refresh' };
equal(JSON.stringify(validation.credentialsValue('google', googleCredentials)), JSON.stringify(googleCredentials));
equal(JSON.stringify(validation.credentialsValue('google', { ...googleCredentials, developerToken: 'legacy' })), JSON.stringify(googleCredentials));
const google = await providers.fetchAdReport('google', '1234567890', { ...googleCredentials, loginCustomerId: '9999999999' });
equal(google.campaigns.length, 2);
equal(validation.totals(google.campaigns).spend, 5);
equal(requests.at(-1).init.headers['login-customer-id'], '9999999999');
equal(requests.at(-1).init.headers['developer-token'], undefined);
await providers.fetchAdReport('google', '1234567890', { ...googleCredentials, developerToken: 'legacy' });
equal(requests.at(-1).init.headers['developer-token'], undefined);
equal(requests.at(-1).init.headers['login-customer-id'], undefined);
fetchImpl = async (url, init) => {
  if (url.includes('oauth2')) return Response.json({ access_token: 'short-lived' });
  const query = JSON.parse(init.body).query;
  if (query.includes('FROM customer')) return Response.json([{ results: [{ customer: { id: '1234567890', currencyCode: 'BRL', timeZone: 'UTC' } }] }]);
  if (query.includes('FROM search_term_view')) return Response.json([{ results: [{ searchTermView: { searchTerm: 'busca exemplo' }, campaign: { id: '2' }, metrics: { clicks: '2' } }] }]);
  if (query.includes('FROM keyword_view')) return Response.json([{ results: [{ adGroupCriterion: { keyword: { text: 'termo exemplo' } }, campaign: { id: '2' }, metrics: { clicks: '4' } }] }]);
  return Response.json([{ results: [{ campaign: { id: '2', advertisingChannelType: 'SEARCH', status: 'ENABLED' }, metrics: { costMicros: '1000000', conversionsValue: 4 } }] }]);
};
const googleDay = await providers.fetchAdDay('google', '1234567890', googleCredentials, '2026-12-05');
equal(googleDay.campaigns[0].campaignType, 'SEARCH');
equal(googleDay.campaigns[0].conversionValue, 4);
equal(googleDay.breakdowns.keywords[0].label, 'termo exemplo');
equal(googleDay.breakdowns.searchTerms[0].label, 'busca exemplo');
await rejects(() => providers.fetchAdDay('google', '1234567890', googleCredentials, '2026-12-50'), /Data inválida/);
fetchImpl = async () => Response.json({ error: 'invalid_grant', error_description: 'private-payload' }, { status: 400 });
await rejects(() => providers.fetchAdReport('google', '1234567890', googleCredentials),
  error => /recusou o Refresh Token/.test(error.message) && !error.message.includes('private-payload'));
fetchImpl = async () => Response.json({ error: 'invalid_client' }, { status: 401 });
await rejects(() => providers.fetchAdReport('google', '1234567890', googleCredentials), /Confira se o Client ID e o Client Secret/);
for (const [code, expected] of [
  ['CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION', /acesso Explorer/],
  ['USER_PERMISSION_DENIED', /ID da gerenciadora/],
]) {
  fetchImpl = async url => url.includes('oauth2')
    ? Response.json({ access_token: 'short-lived' })
    : Response.json({ error: { details: [{ errors: [{ errorCode: { authorizationError: code } }] }] } }, { status: 403 });
  await rejects(() => providers.fetchAdReport('google', '1234567890', googleCredentials), expected);
}

// Execute the actual server actions against scope-checking adapters.
let role = 'owner', tenant = 'org1', feature = true, readDenied = false, calls = [], rateAllowed = true;
let snapshotDeletes = 0, versionConflict = true, providerFailure = false, storageReady = true, companyQueryFailure = false;
const connection = { id: 'conn1', organizationId: 'org1', clientId: 'client1', revision: 0, provider: 'meta', accountId: '123456', credentials: 'server-secret' };
const db = {
  adConnection: {
    findMany: async args => { calls.push(['findMany', args]); return []; },
    findFirst: async args => { calls.push(['findFirst', args]); return args.where.organizationId === 'org1' && args.where.clientId === 'client1' && args.where.id === 'conn1' ? connection : null; },
    deleteMany: async args => { calls.push(['deleteMany', args]); return { count: args.where.organizationId === 'org1' && args.where.clientId === 'client1' && args.where.id === 'conn1' ? 1 : 0 }; },
    updateMany: async args => { calls.push(['updateMany', args]); return { count: args.where.revision === undefined || !versionConflict ? 1 : 0 }; },
    upsert: async args => { calls.push(['upsert', args]); return connection; },
    update: async args => { calls.push(['update', args]); return connection; },
  },
  leadIntake: { findUnique: async () => null }, capturedLead: { findMany: async () => [], count: async () => 0 },
  adCampaign: { deleteMany: async () => { snapshotDeletes++; }, createMany: async args => { calls.push(['campaigns', args]); } },
  auditLog: { create: async args => { calls.push(['audit', args]); } },
  organization: { findUniqueOrThrow: async () => ({ name: 'Empresa', slug: 'empresa', planId: 'pro', features: { clients: true } }), update: async args => { calls.push(['company', args]); } },
  client: { findMany: async () => { if (companyQueryFailure) throw Error('Database temporarily unavailable'); return []; } },
};
const actions = load('app/clientes/ads-actions.ts', {
  '../../lib/prisma': db, '../../lib/tenant': { getActiveOrganizationId: async () => tenant, validateTenantAccess: async () => ({ role, userId: 'user1' }) },
  '../../lib/authorization': {
    requireTenantFeature: async (org, featureName, write) => { calls.push(['authorize', org, featureName, write]); if (!feature || readDenied || write && role === 'viewer') throw Error('Acesso negado'); return { role, userId: 'user1' }; },
    requireClientRelation: async (org, client) => { if (!['client1', 'client2'].includes(client) || !['org1', 'org2'].includes(org)) throw Error('Cliente inválido'); }, tenantAuditAction: action => action,
  }, '../../lib/data-mode': { isDatabaseDataMode: true }, '../../lib/ads-validation': validation,
  '../../lib/ads-crypto': { encryptionReady: () => storageReady, openCredentials: () => ({ accessToken: 'secret' }), sealCredentials: () => { if (!storageReady) throw Error('Configure a chave'); return 'ciphertext'; } },
  '../../lib/ads-providers': { fetchAdReport: async () => { if (providerFailure) throw Error('Provider refused credentials'); return report; } }, '../../lib/transaction': { serializable: async fn => fn(db) },
  '../../lib/action-errors': { actionError: error => error.message, logServerError: () => {} },
  '../../lib/rate-limit': { checkRateLimit: async () => ({ allowed: rateAllowed }) },
  '../../lib/access-policy': { permissionDecision: () => ({ allowed: !readDenied }) },
  '../../lib/organization-policy': { getPlanDefaultFeatures: () => ({ clients: true }) },
});
equal((await actions.getClientAds('client1')).success, true);
equal(calls.find(call => call[0] === 'findMany')[1].where.organizationId, 'org1');
equal(calls.find(call => call[0] === 'findMany')[1].select.credentials, undefined);
readDenied = true; equal((await actions.getClientAds('client1')).success, false); readDenied = false;
role = 'viewer'; equal((await actions.disconnectAdAccount('client1', 'conn1')).success, false);
role = 'member'; equal((await actions.disconnectAdAccount('client1', 'conn1')).success, false);
role = 'owner'; tenant = 'org2'; equal((await actions.disconnectAdAccount('client1', 'conn1')).success, false);
tenant = 'org1'; equal((await actions.disconnectAdAccount('client2', 'conn1')).success, false);
equal((await actions.syncAdAccount('client2', 'conn1')).success, false);
equal((await actions.syncAdAccount('client1', 'conn1')).success, false); // Version conflict preserves snapshot.
equal(snapshotDeletes, 0);
equal(calls.some(call => call[0] === 'updateMany' && call[1].where.revision === 0 && call[1].where.organizationId === 'org1'), true);
rateAllowed = false; equal((await actions.syncAdAccount('client1', 'conn1')).success, false); rateAllowed = true;
feature = false; equal((await actions.getClientAds('client1')).success, false); feature = true;
equal((await actions.disconnectAdAccount('client1', 'conn1')).success, true);
equal(calls.some(call => call[0] === 'audit'), true);
versionConflict = false;
equal((await actions.syncAdAccount('client1', 'conn1')).success, true);
equal(snapshotDeletes, 1);
equal((await actions.updateAdBudget('client1', 'conn1', -10)).success, false);
equal((await actions.updateAdBudget('client1', 'conn1', 500)).success, true);
const beforeConnect = calls.filter(call => call[0] === 'upsert').length;
storageReady = false;
equal((await actions.connectAdAccount('client1', { provider: 'meta', accountId: '123456', credentials: { accessToken: 'token' } })).success, false);
storageReady = true; providerFailure = true;
equal((await actions.connectAdAccount('client1', { provider: 'meta', accountId: '123456', credentials: { accessToken: 'token' } })).success, false);
equal(calls.filter(call => call[0] === 'upsert').length, beforeConnect);
providerFailure = false;
equal((await actions.connectAdAccount('client1', { provider: 'meta', accountId: '123456', credentials: { accessToken: 'token' } })).success, true);
const savedConnection = calls.find(call => call[0] === 'upsert')[1];
equal(savedConnection.create.organizationId, 'org1');
equal(savedConnection.create.clientId, 'client1');
equal(savedConnection.create.credentials, 'ciphertext');
equal(savedConnection.update.budget, undefined, 'Reconnection must preserve the budget when no replacement was supplied');
equal((await actions.connectAdAccount('client1', { provider: 'google', accountId: '123-456-7890', credentials: googleCredentials })).success, true);
equal(calls.filter(call => call[0] === 'upsert').at(-1)[1].create.accountId, '1234567890');
equal((await actions.saveCompanySettings('Empresa atualizada')).success, true);
equal((await actions.saveCompanySettings('x')).success, false);
role = 'viewer'; equal((await actions.saveCompanySettings('Empresa')).success, false); role = 'owner';
equal((await actions.getCompanySettings()).organization.name, 'Empresa');
companyQueryFailure = true; await rejects(() => actions.getCompanySettings(), /Database temporarily/); companyQueryFailure = false;

// Execute the actual HTTP handler: key isolation, tenant lifecycle and idempotency.
const leads = new Map();
let intakeEnabled = true, orgActive = true, clientArchived = false, limited = false;
const intakeKey = crypto.captureKey(), intakeHash = crypto.hashCaptureKey(intakeKey);
const endpoint = load('app/api/leads/capture/route.ts', {
  '../../../../lib/ads-crypto': crypto, '../../../../lib/ads-validation': validation,
  '../../../../lib/rate-limit': { getClientIp: async () => '127.0.0.1', checkRateLimit: async () => ({ allowed: !limited, retryAfterSec: 30 }) },
  '../../../../lib/organization-policy': { getPlanDefaultFeatures: () => ({ clients: true }) },
  '../../../../lib/transaction': { serializable: async fn => fn({
    leadIntake: { findUnique: async ({ where }) => intakeEnabled && where.keyHash === intakeHash ? { organizationId: 'org1', clientId: 'client1', client: { archivedAt: clientArchived ? new Date() : null, status: 'active', organization: { isActive: orgActive, archivedAt: null, features: { clients: true } } } } : null },
    capturedLead: { upsert: async args => { const { create } = args; leads.set(create.externalId, leads.get(create.externalId) || create); } },
  }) }, '../../../../lib/data-mode': { isDatabaseDataMode: true }, '../../../../lib/action-errors': { logServerError: () => {} },
});
const post = (payload, key = intakeKey, headers = {}) => endpoint.POST(new Request('https://hub.example/api/leads/capture', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...headers }, body: typeof payload === 'string' ? payload : JSON.stringify(payload) }));
const payload = { externalId: 'lead1', name: 'Contato', email: 'contact@example.com', utm_source: 'google', campaignId: 'campaign1', clientId: 'attacker', organizationId: 'attacker' };
equal((await post(payload)).status, 202);
equal((await post({ ...payload, name: 'Reenvio' })).status, 202);
equal(leads.size, 1);
equal(leads.get('lead1').name, 'Contato');
equal(leads.get('lead1').clientId, 'client1');
equal(leads.get('lead1').organizationId, 'org1');
equal((await post(payload, crypto.captureKey())).status, 401);
equal((await post(payload, 'not-a-key')).status, 401);
intakeEnabled = false; equal((await post(payload)).status, 401); intakeEnabled = true;
orgActive = false; equal((await post(payload)).status, 401); orgActive = true;
clientArchived = true; equal((await post(payload)).status, 401); clientArchived = false;
limited = true; const limit = await post(payload); equal(limit.status, 429); equal(limit.headers.get('Retry-After'), '30'); limited = false;
equal((await post('{invalid')).status, 400);
equal((await post({ ...payload, notes: 'a'.repeat(20000) })).status, 400);
equal((await post(payload, intakeKey, { 'content-type': 'text/plain' })).status, 400);
equal((await post({ name: 'Missing external id' })).status, 400);
equal((await post(payload)).headers.get('Cache-Control'), 'no-store');

const proxy = load('proxy.ts', {
  'next/server': { NextResponse: { next: () => ({ kind: 'next' }), redirect: url => ({ kind: 'redirect', location: String(url) }) } },
  'better-auth/cookies': { getSessionCookie: () => null }, './lib/data-mode': { isDatabaseDataMode: true },
}).proxy;
for (const pathname of ['/api/leads/capture', '/api/leads/capture/other', '/api/leads', '/api/admin/private', '/clientes/client1']) {
  equal(proxy({ nextUrl: { pathname }, url: `https://hub.example${pathname}` }).kind, pathname === '/api/leads/capture' ? 'next' : 'redirect', 'Only the exact API-key capture endpoint bypasses the session-cookie backstop');
}

// Render the actual profile function: even closed modal children are evaluated.
// Real-mode store methods deliberately throw, so the profile must never call them.
for (const databaseMode of [true, false]) {
  const file = 'app/clientes/[id]/ClientProfile.tsx';
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const componentStub = new Proxy({ __esModule: true, default: () => null }, { get: (target, key) => key in target ? target[key] : () => null });
  const imports = Object.fromEntries(ast.statements.filter(ts.isImportDeclaration).map(node => [node.moduleSpecifier.text, componentStub]));
  let demoCalls = 0;
  const client = { id: 'client1', organizationId: 'org1', companyName: 'Cliente QA', createdAt: '2026-12-02T00:00:00Z', commercialStatus: 'active' };
  const react = { createElement: (type, props, ...children) => ({ type, props, children }), useEffect: () => {}, useCallback: callback => callback,
    useState: initial => [initial, () => {}] };
  Object.assign(imports, {
    react,
    '../../../components/ui/server-page': { useServerPage: data => ({ data, controls: null }) },
    'next/navigation': { useParams: () => ({ id: 'client1' }), useRouter: () => ({ push: () => {} }) },
    '../../../hooks/useMounted': { useMounted: () => true }, '../../../hooks/useWritePermission': { useWritePermission: () => true },
    '../../../lib/data-mode': { isDatabaseDataMode: databaseMode },
    '../../../lib/workspace-views': load('lib/workspace-views.ts'),
    '../../../lib/task-template-plan': { operationalToday: () => new Date('2026-12-02T00:00:00Z'), taskDay: date => date.toISOString().slice(0, 10) },
    '../../../lib/store': { useTenantStore: () => ({ clients: [client], proposals: [], contracts: [], charges: [], onboardings: [], publications: [], tasks: [], historyEvents: [], teamMembers: [],
      checkLimit: () => { demoCalls++; if (databaseMode) throw Error('Operação demonstrativa indisponível no modo real.'); return false; } }) },
  });
  const rendered = load(file, imports).default({ header: databaseMode ? { client, tasks:true, publications:true, summary:{taskCount:0,pending:0,late:0} } : null });
  equal(!!rendered, true, 'The populated client profile must render without invoking disabled store functions');
  equal(demoCalls, databaseMode ? 0 : 1, 'Only sandbox profiles consult the demo task limit');
}

if (previousKey === undefined) delete process.env.NVHUB_INTEGRATIONS_KEY; else process.env.NVHUB_INTEGRATIONS_KEY = previousKey;
console.log(`Client Ads: ${assertions} checks passed (validation, encryption, providers, tenant actions, HTTP capture). No external APIs or database modified.`);
