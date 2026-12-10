import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
function load(file, imports = {}) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } });
  const loaded = { exports: {} };
  vm.runInNewContext(outputText, {
    module: loaded, exports: loaded.exports, require: key => Object.hasOwn(imports, key) ? imports[key] : require(key),
    Buffer, Request, Response, URL, Date, Uint8Array,
  }, { filename: file });
  return loaded.exports;
}

const views = load('lib/workspace-views.ts');
assert.equal(views.filterParams('tasks', { status: 'overdue' }).status, 'overdue');
assert.equal(views.filterParams('clients', { status: 'overdue' }).status, 'all');
assert.equal(views.filterParams('publications', { status: ['archived'] }).status, 'all');
assert.equal(views.viewFilters('publications', { search: '  fila  ', person: '  pessoa  ' }).person, 'pessoa');
assert(views.hasFilterParams({ status: 'all' }));
assert(!views.hasFilterParams({ publicacao: 'x' }));
assert.equal(views.taskHref('a&b'), '/tarefas?tarefa=a%26b');

const portal = load('lib/client-portal.ts');
assert.equal(portal.portalImage('javascript:alert(0)'), null);
assert.equal(portal.portalImage('data:image/svg+xml;base64,cG9ydGFs'), null);
assert.equal(portal.portalImage('https://user:pass@example.test/x.png'), null);
assert.equal(portal.portalImage('https://example.test/abc.png'), 'https://example.test/abc.png');

const token = 'p'.repeat(43);
const stored = portal.portalHash(token);
let isRevoked = false;
let isLimited = false;
const image = 'data:image/png;base64,eA==';
const item = { id: 'pub-a', caption: 'Pauta autorizada', status: 'pending_approval', scheduledDate: '2026-12-01',
  approvalToken: 'approval-fixture', clientComments: null, imageUrl: image, creatives: [] };
function checkScope(where) {
  assert.equal(where.clientId, 'client-a');
  assert.equal(where.organizationId, 'org-a');
  assert.equal(where.archivedAt, null);
  assert(!where.status.in.includes('draft'));
  assert.equal(where.scheduledDate.startsWith, '2026-12-');
}
const portalRoute = load('app/api/client-portal/route.ts', {
  '../../../lib/client-portal': portal,
  '../../../lib/data-mode': { isDatabaseDataMode: true },
  '../../../lib/organization-policy': { getPlanDefaultFeatures: () => ({ clients: true, publications: true }) },
  '../../../lib/prisma': { $transaction: fn => fn({
    client: { findFirst: async ({ where }) => {
      assert.equal(where.archivedAt, null);
      assert.equal(where.organization.isActive, true);
      assert(where.portalExpiresAt.gt instanceof Date);
      return !isRevoked && where.portalTokenHash === stored ? { id: 'client-a', organizationId: 'org-a', companyName: 'Negócio QA', organization: { planId: 'pro' } } : null;
    } },
    publication: {
      findMany: async ({ where }) => { checkScope(where); return [item]; },
      findFirst: async ({ where }) => { checkScope(where); return where.id === item.id ? item : null; },
    },
  }) },
  '../../../lib/publication-approval': { approvalExpiry: () => new Date(4102444800000).toISOString(), approvalUrl: key => `/a#${key}` },
  '../../../lib/publication-media-store': { publicationImageResponse: () => assert.fail('The legacy preview must use its inline image.') },
  '../../../lib/rate-limit': { getClientIp: async () => 'fixture', checkRateLimit: async () => ({ allowed: !isLimited, retryAfterSec: 30 }) },
  '../../../lib/task-template-plan': { operationalToday: () => new Date('2026-12-02'), taskDay: date => date.toISOString().slice(0, 10) },
  '../../../lib/action-errors': { logServerError: () => {} },
});
const call = payload => portalRoute.POST(new Request('https://portal.example/api/client-portal', { method: 'POST', body: JSON.stringify(payload) }));
assert.equal((await call({ token: 'invalid' })).status, 404);
assert.equal((await call({ token: 'x'.repeat(43) })).status, 404);
assert.equal((await call({ token, month: '2026-13' })).status, 400);
const response = await call({ token });
assert.equal(response.status, 200);
assert.match(response.headers.get('Cache-Control'), /no-store/);
const data = await response.json();
assert.equal(data.publications.length, 1);
assert.equal(data.publications[0].image, null, 'Embedded images are fetched separately');
assert.equal(data.publications[0].embeddedImage, true);
assert.equal(data.publications[0].approval, '/a#approval-fixture');
assert(!('organizationId' in data));
assert.equal((await call({ token, preview: 'another-client-post' })).status, 404);
const preview = await call({ token, preview: item.id });
assert.equal(preview.headers.get('Content-Type'), 'image/png');
assert.equal(await preview.text(), 'x');
isRevoked = true;
assert.equal((await call({ token })).status, 404);
isRevoked = false;
isLimited = true;
assert.equal((await call({ token })).status, 429);
console.log('Workspace filters and portal scope, expiry, revocation, media and rate-limit checks passed.');
