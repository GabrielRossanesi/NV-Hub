import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const nativeRequire = createRequire(import.meta.url);
const mocks = new Map();
const modules = new Map();
const mockedPackages = { 'next/headers': { headers: async () => new Headers() }, 'next/cache': { revalidatePath: () => {} } };

function load(relative) {
  const path = resolve(root, relative.endsWith('.ts') ? relative : `${relative}.ts`);
  if (mocks.has(path)) return mocks.get(path);
  if (modules.has(path)) return modules.get(path);
  const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  const compiled = { exports: {} };
  new Function('exports', 'require', 'module', outputText)(compiled.exports, key => key.startsWith('.') ? load(resolve(dirname(path), key)) : mockedPackages[key] ?? nativeRequire(key), compiled);
  modules.set(path, compiled.exports);
  return compiled.exports;
}

const stub = (file, value) => mocks.set(resolve(root, file), value);
stub('lib/auth.ts', { auth: { api: { getSession: async () => session } } });
stub('lib/data-mode.ts', { isDatabaseDataMode: true });
stub('lib/action-errors.ts', { actionError: e => e.message, logServerError: () => {} });
stub('lib/prisma.ts', { __esModule: true, default: {} });
stub('lib/transaction.ts', { serializable: async callback => callback(db) });
stub('lib/rate-limit.ts', { checkRateLimit: async () => ({ allowed: true }), getClientIp: async () => 'test' });

const policy = load('lib/portal-policy');
assert.deepEqual(policy.portalGrants(['social', 'meta', 'editLeads', 'approve'], ['social', 'leads'], true), { reads: ['social'], approve: true, editLeads: false, export: false });
assert.deepEqual(policy.portalGrants(['social', 'meta', 'leads', 'reports', 'editLeads', 'export'], ['social', 'meta', 'reports', 'leads'], false),
  { reads: ['meta', 'leads', 'reports'], approve: false, editLeads: true, export: true });
assert.throws(() => policy.parsePortalPermissions(['team.write']));
assert.throws(() => policy.portalServiceUrl('javascript:0'));

const period = load('lib/portal-period');
assert.deepEqual(period.portalPeriod({ period: 'previous' }, new Date('2026-12-07')), {
  preset: 'previous', start: '2026-11-01', end: '2026-11-30', days: 30, previousStart: '2026-10-02', previousEnd: '2026-10-31',
});
assert.equal(period.portalPeriod({ period: 'custom', from: '2026-11-31', to: '2026-12-07' }, new Date('2026-12-07')).preset, 'last30');

let session = { user: { id: 'external-a' }, session: { id: 'session-a' } };
let clientLive = true, orgLive = true, realSession = true, accessStatus = 'active', accountExclusive = true;
let modulesActive = ['social', 'leads'], permissions = ['social', 'approve', 'leads', 'editLeads'];
let lead = { id: 'lead-a', organizationId: 'org-a', clientId: 'client-a', version: 0, status: 'new', portalStage: null, quality: null, lossReason: null,
  saleValue: null, convertedAt: null, nextAction: null, nextActionDate: null, firstContactAt: null, lastContactAt: null };
let postStatus = 'pending_approval';
const activities = [], audits = [], decisions = [];
const db = {
  writeIntent: { createMany: async () => ({ count: 1 }) },
  clientPortalAccess: { findFirst: async ({ where }) => {
    assert.equal(where.user.portalOnly, true);
    assert.equal(where.client.organization.isActive, true);
    assert.equal(where.client.portalEnabled, true);
    assert.equal(where.status, 'active');
    if (where.id !== 'access-a' || where.userId !== 'external-a' || where.user.sessions.some.id !== 'session-a' || !clientLive || !orgLive || !realSession || !accountExclusive || accessStatus !== 'active') return null;
    return { id: 'access-a', organizationId: 'org-a', clientId: 'client-a', permissions, user: { name: 'Pessoa A' },
      client: { organization: { planId: 'pro', features: null }, contractedServices: modulesActive.map(portalModule => ({ portalModule, service: { name: portalModule } })) } };
  } },
  capturedLead: { findFirst: async ({ where }) => {
    assert.equal(where.organizationId, 'org-a'); assert.equal(where.clientId, 'client-a');
    return where.id === lead.id ? lead : null;
  }, updateMany: async ({ where, data }) => {
    assert.equal(where.organizationId, 'org-a'); assert.equal(where.clientId, 'client-a'); assert.equal(where.version, lead.version);
    lead = { ...lead, ...data, version: lead.version + 1 };
    return { count: 1 };
  } },
  publication: { findFirst: async ({ where }) => {
    assert.equal(where.organizationId, 'org-a'); assert.equal(where.clientId, 'client-a');
    return where.id === 'post-a' ? { id: where.id, organizationId: 'org-a', clientId: 'client-a', status: postStatus,
      revision: 2, archivedAt: null, imageUrl: 'https://example.invalid/image.png' } : null;
  }, updateMany: async ({ where, data }) => {
    assert.equal(where.organizationId, 'org-a'); assert.equal(where.clientId, 'client-a'); assert.equal(where.status, 'pending_approval');
    assert.equal(where.revision, 2);
    if (postStatus !== where.status) return { count: 0 };
    postStatus = data.status;
    return { count: 1 };
  } },
  publicationDecision: {
    create: async ({ data }) => decisions.push(data),
    findFirst: async ({ where }) => decisions.find(row => Object.entries(where).every(([key, value]) => row[key] === value)),
  },
  leadActivity: { create: async ({ data }) => activities.push(data) },
  auditLog: { create: async ({ data }) => audits.push(data) },
};
stub('lib/prisma.ts', { __esModule: true, default: db });
const portal = load('lib/portal-access');
const sessionAuthorization = (accessId = 'access-a') => portal.resolvePortalAccess(db, 'external-a', accessId, 'session-a');
const access = await sessionAuthorization();
assert.deepEqual(access.grants.reads, ['social', 'leads']);
assert.equal(await sessionAuthorization('access-for-other-client-in-org-a'), null);
assert.equal(await sessionAuthorization('access-for-other-org'), null);
orgLive = false; assert.equal(await sessionAuthorization(), null); orgLive = true;
clientLive = false; assert.equal(await sessionAuthorization(), null); clientLive = true;
realSession = false; assert.equal(await sessionAuthorization(), null); realSession = true;
accountExclusive = false; assert.equal(await sessionAuthorization(), null); accountExclusive = true;
accessStatus = 'revoked'; assert.equal(await sessionAuthorization(), null); accessStatus = 'active';
modulesActive = ['social'];
assert.equal((await sessionAuthorization()).grants.editLeads, false);
assert.equal((await portal.loadPortalAccess('access-a', 'meta')).kind, 'denied');
assert.equal((await portal.loadPortalAccess('access-a', 'reports')).kind, 'denied');
modulesActive = ['social', 'leads'];
const { savePortalLead, decidePortalPublication } = load('app/portal/customer-actions');
const leadForm = new FormData(); leadForm.set('intent', crypto.randomUUID()); leadForm.set('version', '0'); leadForm.set('stage', 'working'); leadForm.set('contact', 'on'); leadForm.set('note', 'Atendimento retornado.');
permissions = ['social', 'approve', 'leads'];
assert.equal((await savePortalLead('access-a', 'lead-a', leadForm)).success, false);
permissions.push('editLeads');
assert.equal((await savePortalLead('access-a', 'lead-from-other-client', leadForm)).success, false);
assert.equal((await savePortalLead('access-a', 'lead-a', leadForm)).success, true);
assert.equal(lead.status, 'in_progress'); assert.equal(lead.version, 1); assert(lead.firstContactAt);
assert.equal(activities.length, 1); assert.equal(activities[0].actorName, 'Pessoa A');
assert.equal(activities[0].kind, 'update'); assert.equal(activities[0].visibleInPortal, true);
assert.equal((await savePortalLead('access-a', 'lead-a', leadForm)).success, false);
const decision = new FormData(); decision.set('intent', crypto.randomUUID()); decision.set('decision', 'approved');
decision.set('revision', '1');
for (const value of ['approved', 'changes_requested', 'comment']) {
  decision.set('decision', value);
  decision.set('comment', 'Texto da revisão anterior');
  assert.match((await decidePortalPublication('access-a', 'post-a', decision)).error, /atualizada/);
}
assert.equal(decisions.length, 0);
assert.equal(postStatus, 'pending_approval');
decision.set('revision', '2');
decision.set('decision', 'approved');
decision.delete('comment');
permissions = ['social', 'leads'];
assert.equal((await decidePortalPublication('access-a', 'post-a', decision)).success, false);
permissions.push('approve');
assert.equal((await decidePortalPublication('access-a', undefined, decision)).success, false);
assert.equal((await decidePortalPublication('access-a', 'post-for-other-client', decision)).success, false);
assert.equal((await decidePortalPublication('access-a', 'post-a', decision)).success, true);
assert.equal(postStatus, 'approved');
assert.equal((await decidePortalPublication('access-a', 'post-a', decision)).success, true);
assert.equal(decisions.length, 1);
assert.equal(decisions[0].authorId, 'external-a');
assert.equal(decisions[0].revision, 2);
decision.set('decision', 'changes_requested');
decision.set('comment', 'Decisão incompatível');
assert.equal((await decidePortalPublication('access-a', 'post-a', decision)).success, false);
assert.equal(audits.length, 2);
session = { user: { id: 'external-b' }, session: { id: 'session-b' } };
assert.equal((await portal.loadPortalAccess('access-a', 'leads')).kind, 'denied');

const data = load('lib/portal-data');
assert.deepEqual(data.portalReports(access, ['social', 'reports']).NOT.modules.hasSome, ['meta', 'google', 'leads', 'sites']);
assert.equal(data.portalPublications(access).clientId, 'client-a');
console.log('Portal policy, scoped authorization, lead and approval flows passed with synthetic fixtures.');
