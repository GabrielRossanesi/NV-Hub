import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import ts from 'typescript';
import { DynamicServerError } from 'next/dist/client/components/hooks-server-context.js';

// Executa os módulos reais; apenas I/O (Prisma, sessão, headers, timing) é substituído.
// Não lê .env, não carrega PrismaClient e não abre conexões de rede/banco.
const state = {};
const serverLogs = [];
const originalConsoleError = console.error;
console.error = (...args) => {
  if (args[0] === 'nvhub.operation.failed') serverLogs.push(JSON.stringify(args));
  else originalConsoleError(...args);
};
const date = new Date();
const token = () => `approval_${Date.now().toString(36)}_${'a'.repeat(48)}`;
function reset() {
  Object.assign(state, {
    organizations: ['A', 'B'].map(id => ({ id, name: id, slug: id, planId: 'pro', isActive: true, archivedAt: null, createdAt: date, features: { clients: true, tasks: true, publications: true } })),
    users: [{ id: 'uA', portalOnly: false, name: 'Pessoa A', email: 'a@example.invalid', mustChangePassword: false, platformRole: null, profileVersion: 0, image: null }, { id: 'uB', portalOnly: false, name: 'Pessoa B', email: 'b@example.invalid', mustChangePassword: false, platformRole: null }],
    members: [{ id: 'mA', organizationId: 'A', userId: 'uA', role: 'member', disabledAt: null, version: 0 }, { id: 'mB', organizationId: 'B', userId: 'uB', role: 'owner', disabledAt: null, version: 0 }],
    clients: ['A', 'B'].map(org => ({ id: `c${org}`, organizationId: org, companyName: org, contactName: org, status: 'active', archivedAt: null, responsibleUser: null, createdAt: date })),
    tasks: [{ id: 'tB', version: 0, organizationId: 'B', title: 'Privada', status: 'pending', priority: 'medium', createdAt: date }],
    decisions: [], publications: [{ id: 'pA', revision: 1, updatedAt: date, imageUrl: 'https://example.invalid/image.png', organizationId: 'A', clientId: 'cA', companyName: 'A', caption: 'Teste', approvalToken: token(), status: 'pending_approval', archivedAt: null, clientComments: null, createdAt: date }],
    sessions: [{ id: 'sA', createdAt: date, userId: 'uA', activeOrganizationId: 'A', expiresAt: new Date(Date.now() + 3600000) }, { id: 'other', createdAt: date, userId: 'uA', activeOrganizationId: 'A', expiresAt: new Date(Date.now() + 3600000) }],
    accounts: [{ userId: 'uA', providerId: 'credential', password: 'old' }],
    personalEvents: [], auditLogs: [], notes: [], failAudit: false, failReads: false, sessionUser: 'uA', omitPlatformRoleFromAuthSession: false, enforceSingleConnection: false,
    headersError: null, authError: null, sessionCalls: 0,
  });
}
const user = id => state.users.find(u => u.id === id);
const org = id => state.organizations.find(o => o.id === id);
const testPassword = 'Test fixture passphrase';
function privilege(role = 'operator') {
  user('uA').platformRole = role;
  user('uA').twoFactorEnabled = true;
  state.sessions[0].mfaVerified = true;
}
function enrich(row, model) {
  if (!row) return null;
  if (model === 'members') return { ...row, user: user(row.userId), organization: org(row.organizationId) };
  if (model === 'users') return { ...row, memberships: state.members.filter(m => m.userId === row.id).map(m => ({ ...m, organization: org(m.organizationId) })) };
  if (model === 'publications') return { ...row, organization: org(row.organizationId), client: state.clients.find(c => c.id === row.clientId) };
  if (model === 'tasks') return { ...row, client: state.clients.find(c => c.id === row.clientId), assignedUser: user(row.assignedUserId), notes: [] };
  return { ...row, organization: org(row.organizationId) };
}
function matches(row, where = {}) {
  return Object.entries(where).every(([key, value]) => {
    if (value === undefined) return true;
    if (key === 'OR') return value.some(condition => matches(row, condition));
    if (key === 'organizationId_userId') return matches(row, value);
    if (key === 'memberships' && value?.some) return state.members.some(member => member.userId === row.id && matches(member, value.some));
    if (key === 'user') return matches(user(row.userId), value);
    if (key === 'organization') return matches(org(row.organizationId), value);
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      if ('in' in value) return value.in.includes(row?.[key]);
      if ('lt' in value) return row?.[key] < value.lt;
      if ('startsWith' in value) return row?.[key]?.startsWith(value.startsWith);
      if ('not' in value) return row[key] !== value.not;
      if ('gt' in value) return row[key] > value.gt;
      return matches(row[key], value);
    }
    if (value instanceof Date) return row?.[key]?.getTime() === value.getTime();
    return (row?.[key] ?? null) === value;
  });
}
const db = { writeIntent: { createMany: async () => ({ count: 1 }) } };
for (const [model, collection] of Object.entries({ organization: 'organizations', user: 'users', member: 'members', client: 'clients', task: 'tasks', publication: 'publications', publicationDecision: 'decisions', session: 'sessions', account: 'accounts', auditLog: 'auditLogs', personalEvent: 'personalEvents', taskNote: 'notes' })) {
  db[model] = {
    async findUnique({ where }) { return enrich((state[collection] || []).find(row => matches(row, where)), collection); },
    async findUniqueOrThrow({ where }) { const row = await this.findUnique({ where }); if (!row) throw new Error('Missing test record'); return row; },
    async delete({ where }) { const index = state[collection].findIndex(row => matches(row, where)); if (index < 0) throw new Error('Missing test record'); return state[collection].splice(index, 1)[0]; },
    async findFirst({ where }) { return this.findUnique({ where }); },
    async findMany({ where, orderBy, take } = {}) {
      if (state.failReads && collection === 'clients') throw Object.assign(new Error('SECRET_DATABASE_URL'), { code: 'P1001' });
      let rows = (state[collection] || []).filter(row => matches(row, where));
      const sorts = orderBy ? Array.isArray(orderBy) ? orderBy : [orderBy] : [];
      rows = rows.toSorted((a, b) => { for (const sort of sorts) for (const [key, direction] of Object.entries(sort)) { if (a[key] < b[key]) return direction === 'desc' ? 1 : -1; if (a[key] > b[key]) return direction === 'desc' ? -1 : 1; } return 0; });
      return (take === undefined ? rows : rows.slice(0, take)).map(row => enrich(row, collection));
    },
    async count({ where }) { return (state[collection] || []).filter(row => matches(row, where)).length; },
    async create({ data }) {
      if (collection === 'auditLogs' && state.failAudit) throw Object.assign(new Error('SECRET_DATABASE_URL'), { code: 'P2000' });
      const row = { id: `${model}-${(state[collection] || []).length}`, createdAt: new Date(), archivedAt: null, updatedAt: new Date(),
        ...(model === 'task' ? { version: 0 } : model === 'publication' ? { revision: 1 } : {}), ...data };
      (state[collection] ||= []).push(row);
      return enrich(row, collection);
    },
    async createMany({ data }) {
      for (const row of data) await this.create({ data: row });
      return { count: data.length };
    },
    async update({ where, data }) {
      const row = (state[collection] || []).find(row => matches(row, where));
      if (!row) throw new Error('Missing test record');
      Object.assign(row, Object.fromEntries(Object.entries(data).filter(([,v]) => v !== undefined).map(([key, value]) => [key, value && typeof value === "object" && "increment" in value ? (row[key] || 0) + value.increment : value])));
      return enrich(row, collection);
    },
    async updateMany({ where, data }) {
      const rows = (state[collection] || []).filter(row => matches(row, where));
      rows.forEach(row => Object.assign(row, Object.fromEntries(Object.entries(data).filter(([,v]) => v !== undefined).map(([key, value]) => [key, value && typeof value === "object" && "increment" in value ? (row[key] || 0) + value.increment : value]))));
      return { count: rows.length };
    },
    async deleteMany({ where }) {
      const before = state[collection].length;
      state[collection] = state[collection].filter(row => !matches(row, where));
      return { count: before - state[collection].length };
    },
  };
}
db.organizationFeature = {
  async findUnique({ where }) { return org(where.organizationId)?.features ?? null; },
  async upsert({ where, create, update }) {
    assert.equal(create.organizationId, where.organizationId);
    for (const data of [create, update]) {
      assert.equal('integrations' in data, false);
      assert.equal('publicProposal' in data, false);
    }
    const organization = org(where.organizationId);
    const { organizationId, ...features } = create;
    organization.features = organization.features ? { ...organization.features, ...update } : features;
    return { organizationId, ...organization.features };
  },
};
let queue = Promise.resolve();
let transactionActive = false;
const transactionMemberFindMany = db.member.findMany;
db.member.findMany = async args => {
  if (state.enforceSingleConnection && transactionActive) throw Object.assign(new Error('Query outside the reserved transaction connection'), { code: 'P2028' });
  return transactionMemberFindMany(args);
};
db.$transaction = async operation => {
  let release;
  const previous = queue;
  queue = new Promise(resolve => { release = resolve; });
  await previous;
  const snapshot = structuredClone(state);
  const tx = { ...db, member: { ...db.member, findMany: transactionMemberFindMany },
    async $queryRaw(sql) {
      // Este dublê valida o uso do bloqueio. A concorrência é testada no PostgreSQL.
      assert.match(sql.join('?'), /FOR SHARE OF s, u, o/);
      return [{ ok: 1 }];
    } };
  transactionActive = true;
  try { return await operation(tx); }
  catch (error) { Object.assign(state, snapshot); throw error; }
  finally { transactionActive = false; release(); }
};
globalThis.__nvhubSecurity = { db, state, getSession: async () => {
  state.sessionCalls++;
  if (state.authError) throw state.authError;
  if (!state.sessionUser) return null;
  const sessionUser = { ...user(state.sessionUser) };
  if (state.omitPlatformRoleFromAuthSession) delete sessionUser.platformRole;
  return { user: sessionUser, session: { ...state.sessions.find(s => s.userId === state.sessionUser), expiresAt: new Date(Date.now() + 3600000) } };
} };
const asUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const mocks = new Map([
  [resolve('lib/profile-photo.ts'), 'export async function normalizeProfilePhoto() { throw new Error("Photo decoder is covered separately"); }'],
  [resolve('lib/prisma.ts'), 'export default globalThis.__nvhubSecurity.db;'],
  [resolve('lib/auth.ts'), 'export const auth = { api: { getSession: () => globalThis.__nvhubSecurity.getSession() } };'],
  [resolve('lib/performance.ts'), 'export const measureServerTiming = (_name, fn) => fn();'],
  [resolve('lib/rate-limit.ts'), 'export const checkRateLimit = () => ({ allowed: true }); export const getClientIp = async () => "synthetic";'],
  ['next/cache', 'export const revalidatePath = () => {};'],
  ['next/navigation', 'export const redirect = path => { throw new Error(`redirect:${path}`); }; export const forbidden = () => { throw new Error("forbidden"); };'],
  ['next/headers', 'export const headers = async () => { if (globalThis.__nvhubSecurity.state.headersError) throw globalThis.__nvhubSecurity.state.headersError; return new Headers(); };'],
  ['react', 'export const cache = fn => fn;'],
  ['better-auth/crypto', 'export const hashPassword = async value => { globalThis.__nvhubSecurity.afterPasswordHash?.(); return "synthetic-hash:" + value; };'],
  ['@prisma/client', 'export const Prisma = { TransactionIsolationLevel: { Serializable: "Serializable" } };'],
  ['better-auth/next-js', 'export const toNextJsHandler = () => ({ GET: async () => Response.json(null), POST: async () => Response.json({ success: true }) });'],
]);
const cache = new Map();
async function moduleUrl(path) {
  if (cache.has(path)) return cache.get(path);
  if (mocks.has(path)) { const url = asUrl(mocks.get(path)); cache.set(path, url); return url; }
  const source = await readFile(path, 'utf8');
  let { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  const imports = [...outputText.matchAll(/from\s+['"]([^'"]+)['"]/g)];
  for (const match of imports) {
    const specifier = match[1];
    if (specifier === 'crypto' || specifier.startsWith('node:')) continue;
    const dependency = specifier.startsWith('.') ? resolve(dirname(path), `${specifier}.ts`) : specifier;
    const url = !specifier.startsWith('.') && !mocks.has(dependency) ? import.meta.resolve(specifier) : await moduleUrl(dependency);
    outputText = outputText.replaceAll(`'${specifier}'`, JSON.stringify(url)).replaceAll(`"${specifier}"`, JSON.stringify(url));
  }
  const url = asUrl(outputText);
  cache.set(path, url);
  return url;
}
const load = async path => import(await moduleUrl(resolve(path)));
// Existing authorization cases each represent an independent user intent.
const withIntent = fn => (...args) => fn(...args, crypto.randomUUID());
const clientActions = await load('app/clientes/actions.ts');
const taskActions = await load('app/tarefas/actions.ts');
const publicationActions = await load('app/publicacoes/actions.ts');
const clients = { ...clientActions, createClient: withIntent(clientActions.createClient) };
const tasks = { ...taskActions, createTask: withIntent(taskActions.createTask), addTaskNote: withIntent(taskActions.addTaskNote) };
const publications = { ...publicationActions, createRealPublication: withIntent(publicationActions.createRealPublication) };
const tenant = await load('lib/tenant.ts');
const passwords = await load('app/primeiro-acesso/actions.ts');
const operator = await load('app/empresas/actions.ts');
const authRoute = await load('app/api/auth/[...better-auth]/route.ts');
const support = await load('app/admin/context-actions.ts');
const administration = await load('app/admin/actions.ts');
const teamAccess = await load('lib/administration.ts');
const { guardPlatformPage } = await load('lib/platform-page.ts');
const profile = await load('app/perfil/actions.ts');
const policy = await load('lib/access-policy.ts');
const { serializable } = await load('lib/transaction.ts');
const isolation = await load('lib/demo-isolation.ts');
const { civilDate } = await load('lib/civil-date.ts');
const { effectiveDatabaseFeatures, getPlanDefaultFeatures } = await load('lib/organization-policy.ts');
const clientPayload = { name: 'Contato sintético', companyName: 'Empresa sintética', commercialStatus: 'active' };
const publicationPayload = { expectedVersion: date.toISOString(), clientId: 'cA', clientName: 'forjado', companyName: 'forjado', imageUrl: 'https://example.invalid/image.png', images: ['https://example.invalid/image.png'], postType: 'single_image', caption: 'Legenda', scheduledDate: '2026-10-08', responsibleUser: '', platform: 'instagram', channels: ['instagram'] };
let passed = 0;
async function test(name, fn) {
  reset();
  try { await fn(); passed++; console.log(`OK ${name}`); }
  catch (error) { console.error(`FAIL ${name}: ${error.message}`); process.exitCode = 1; }
}
const denyResult = async operation => { const result = await operation(); assert.equal(result.success, false); return result; };
await test('sinal real de prerenderização do Next passa sem log de falha de sessão', async () => {
  const signal = new DynamicServerError('headers');
  state.headersError = signal;
  const before = serverLogs.length;
  await assert.rejects(() => tenant.getSession(), error => error === signal);
  assert.equal(state.sessionCalls, 0);
  assert.equal(serverLogs.length, before);
});
await test('sessão anônima retorna null sem registrar erro', async () => {
  state.sessionUser = null;
  const before = serverLogs.length;
  assert.equal(await tenant.getSession(), null);
  assert.equal(state.sessionCalls, 1);
  assert.equal(serverLogs.length, before);
});
await test('página interna sem sessão redireciona para o login', async () => {
  state.sessionUser = null;
  await assert.rejects(() => tenant.requireInternalPageSession(), /^Error: redirect:\/login$/);
});
await test('sessão do portal redireciona páginas sem autorizar ações internas', async () => {
  user('uA').portalOnly = true;
  assert.equal(await tenant.getSession(), null);
  await assert.rejects(() => tenant.validateTenantAccess('A'), /Unauthorized: Session not found/);
  await assert.rejects(() => tenant.requireInternalPageSession(), /^Error: redirect:\/portal\/area$/);
  await assert.rejects(() => tenant.redirectPortalAccount(), /^Error: redirect:\/portal\/area$/);
});
await test('falha real de autenticação continua bloqueando e sendo registrada sem segredos', async () => {
  state.authError = Object.assign(new Error('SECRET_AUTH_DATABASE_URL'), { code: 'P1001' });
  const before = serverLogs.length;
  await assert.rejects(() => tenant.getSession(), /Não foi possível verificar sua sessão/);
  assert.equal(serverLogs.length, before + 1);
  assert.ok(serverLogs.at(-1).includes('session.load'));
  assert.ok(serverLogs.at(-1).includes('P1001'));
  assert.equal(serverLogs.at(-1).includes('SECRET_AUTH_DATABASE_URL'), false);
});
for (const role of ['viewer', 'unrecognized']) await test(`${role}: todas as mutações operacionais recusadas`, async () => {
  state.members[0].role = role;
  state.tasks.push({ ...state.tasks[0], id: 'tA', organizationId: 'A' });
  for (const operation of [() => clients.createClient(clientPayload, 'A'), () => clients.updateClient('cA', clientPayload, 'A'), () => clients.archiveClient('cA', 'A'), () => clients.restoreClient('cA', 'A'), () => publications.createRealPublication(publicationPayload, 'A'), () => publications.archivePublication('pA', 'A'), () => publications.restorePublication('pA', 'A'), () => publications.updatePublicationAction('pA', publicationPayload, 'A'), () => publications.regeneratePublicationApprovalLinkAction('pA', 'A', 1, date.toISOString())]) await denyResult(operation);
  for (const operation of [() => tasks.createTask({ title: 'Tarefa', priority: 'medium' }, 'A'), () => tasks.updateTask('tA', { title: 'Outra' }, 0, 'A'), () => tasks.completeTask('tA', 0, 'A'), () => tasks.reopenTask('tA', 0, 'A'), () => tasks.archiveTask('tA', 0, 'A'), () => tasks.restoreTask('tA', 0, 'A'), () => tasks.addTaskNote('tA', 'Nota', 'A')]) await assert.rejects(operation);
  assert.equal(state.auditLogs.length, 0); assert.equal(state.clients.length, 2);
});
await test('viewer mantém consulta autorizada nos três módulos', async () => {
  state.members[0].role = 'viewer';
  state.tasks.push({ ...state.tasks[0], id: 'tA', organizationId: 'A' });
  assert.equal((await clients.getClients()).length, 1);
  assert.equal((await tasks.getTasks()).length, 1);
  assert.equal((await publications.getRealPublications()).length, 1);
});
for (const role of ['owner', 'admin', 'member']) await test(`${role}: actions autorizadas funcionam com fixtures`, async () => {
  state.members[0].role = role;
  const client = await clients.createClient({ ...clientPayload, responsibleUser: 'uA' }, 'A');
  assert.equal(client.success, true); assert.equal(client.data.responsibleUser, 'Pessoa A');
  const task = await tasks.createTask({ title: 'Tarefa permitida', clientId: client.data.id, responsibleUser: 'uA', priority: 'medium', dueDate: '2026-10-08' }, 'A');
  assert.equal(task.responsibleUser, 'Pessoa A');
  assert.equal((await tasks.completeTask(task.id, 0, 'A')).status, 'completed');
  assert.equal((await tasks.archiveTask(task.id, 1, 'A')).status, 'archived');
  assert.equal((await tasks.restoreTask(task.id, 2, 'A')).status, 'pending');
  assert.equal((await tasks.addTaskNote(task.id, 'Nota permitida', 'A')).content, 'Nota permitida');
  assert.equal((await publications.createRealPublication({ ...publicationPayload, clientId: client.data.id, responsibleUser: 'uA' }, 'A')).success, true);
  assert.equal(state.auditLogs.length, 7);
});
await test('sem sessão: não lê e não escreve', async () => { state.sessionUser = null; await assert.rejects(() => clients.getClients()); await denyResult(() => clients.createClient(clientPayload, 'A')); });
await test('sem vínculo: não lê e não escreve', async () => { state.members = state.members.filter(m => m.userId !== 'uA'); await assert.rejects(() => tenant.validateTenantAccess('A')); await denyResult(() => clients.createClient(clientPayload, 'A')); });
await test('organização suspensa bloqueia leitura e escrita', async () => { org('A').isActive = false; await assert.rejects(() => clients.getClients()); await denyResult(() => publications.createRealPublication(publicationPayload, 'A')); });
await test('operador simula apenas organização ativa e não ignora suspensão', async () => {
  privilege(); state.sessions[0].supportOrganizationId = 'A'; state.members = state.members.filter(m => m.userId !== 'uA');
  assert.equal((await tenant.validateTenantAccess('A')).viaOperatorBypass, true);
  await assert.rejects(() => tenant.validateTenantAccess('B'));
  org('A').isActive = false; await assert.rejects(() => tenant.validateTenantAccess('A'));
});
await test('empresa A não associa publicação ao cliente B', async () => { await denyResult(() => publications.createRealPublication({ ...publicationPayload, clientId: 'cB' }, 'A')); assert.equal(state.publications.length, 1); });
await test('empresa A não altera cliente ou tarefa B', async () => { await denyResult(() => clients.updateClient('cB', clientPayload, 'A')); await assert.rejects(() => tasks.updateTask('tB', { title: 'Ataque' }, 0, 'A')); assert.equal(state.tasks[0].title, 'Privada'); });
await test('leituras de clientes, tarefas e publicações excluem organização B', async () => {
  state.publications.push({ ...state.publications[0], id: 'pB', organizationId: 'B', clientId: 'cB' });
  assert.deepEqual((await clients.getClients()).map(client => client.id), ['cA']);
  assert.equal((await tasks.getTasks()).length, 0);
  assert.equal(await tasks.getTaskById('tB'), null);
  assert.deepEqual((await publications.getRealPublications()).map(publication => publication.id), ['pA']);
});
await test('IDs de publicação B não permitem editar, arquivar, restaurar ou renovar', async () => {
  state.publications.push({ ...state.publications[0], id: 'pB', organizationId: 'B', clientId: 'cB' });
  for (const operation of [() => publications.updatePublicationAction('pB', publicationPayload, 'A'), () => publications.archivePublication('pB', 'A'), () => publications.restorePublication('pB', 'A'), () => publications.regeneratePublicationApprovalLinkAction('pB', 'A', 1, date.toISOString())]) await denyResult(operation);
  assert.equal(state.auditLogs.length, 0);
});
await test('organização ativa manipulada não concede acesso nem permite set-active alheio', async () => {
  const response = await authRoute.POST(new Request('https://example.invalid/api/auth/organization/set-active', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ organizationId: 'B' }) }));
  assert.equal(response.status, 403);
  state.sessions[0].activeOrganizationId = 'B';
  await assert.rejects(() => clients.getClients());
  await denyResult(() => clients.createClient(clientPayload, 'A'));
});
await test('operador simulando não contorna features dos três módulos', async () => {
  privilege(); state.sessions[0].supportOrganizationId = 'A'; state.members = state.members.filter(member => member.userId !== 'uA');
  org('A').features = { clients: false, tasks: false, publications: false };
  await denyResult(() => clients.createClient(clientPayload, 'A'));
  await assert.rejects(() => tasks.createTask({ title: 'Tarefa', priority: 'medium' }, 'A'));
  await denyResult(() => publications.createRealPublication(publicationPayload, 'A'));
});
await test('responsáveis de outra organização são recusados', async () => {
  await denyResult(() => publications.createRealPublication({ ...publicationPayload, responsibleUser: 'uB' }, 'A'));
  await denyResult(() => clients.createClient({ ...clientPayload, responsibleUser: 'uB' }, 'A'));
  await assert.rejects(() => tasks.createTask({ title: 'Tarefa', priority: 'medium', responsibleUser: 'uB' }, 'A'));
});
await test('pool de uma conexão reproduz query global dentro da transação', async () => {
  state.enforceSingleConnection = true;
  await assert.rejects(() => serializable(() => db.member.findMany({ where: { organizationId: 'A' } })), error => error.code === 'P2028');
});
for (const responsibleUser of ['uA', 'Pessoa A']) await test(`cadastro com responsável por ${responsibleUser === 'uA' ? 'ID' : 'nome'} usa a conexão da transação`, async () => {
  state.enforceSingleConnection = true;
  const result = await clients.createClient({ ...clientPayload, responsibleUser }, 'A');
  assert.equal(result.success, true, result.error);
  assert.equal(result.data.responsibleUser, 'Pessoa A');
  assert.equal(state.clients.length, 3);
  assert.equal(state.auditLogs.length, 1);
  assert.equal(state.auditLogs[0].action, 'CLIENT_CREATED');
});
await test('edição com responsável usa a conexão da transação e preserva auditoria', async () => {
  state.enforceSingleConnection = true;
  const result = await clients.updateClient('cA', { ...clientPayload, responsibleUser: 'Pessoa A' }, 'A');
  assert.equal(result.success, true, result.error);
  assert.equal(result.data.responsibleUser, 'Pessoa A');
  assert.equal(state.auditLogs.at(-1).action, 'CLIENT_UPDATED');
});
await test('pool único mantém responsável opcional e valida escopo e ambiguidade', async () => {
  state.enforceSingleConnection = true;
  const result = await clients.createClient(clientPayload, 'A');
  assert.equal(result.success, true, result.error);
  assert.equal(result.data.responsibleUser, '');
  for (const operation of [data => clients.createClient(data, 'A'), data => clients.updateClient('cA', data, 'A')]) {
    const before = JSON.stringify({ clients: state.clients, audit: state.auditLogs });
    await denyResult(() => operation({ ...clientPayload, responsibleUser: 'uB' }));
    user('uB').name = 'Pessoa A';
    await denyResult(() => operation({ ...clientPayload, responsibleUser: 'uB' }));
    state.members.push({ id: 'ambiguous', userId: 'uB', organizationId: 'A', role: 'member' });
    await denyResult(() => operation({ ...clientPayload, responsibleUser: 'Pessoa A' }));
    state.members.pop();
    assert.equal(JSON.stringify({ clients: state.clients, audit: state.auditLogs }), before);
  }
});
await test('falha na auditoria reverte cliente com responsável em pool único', async () => {
  state.enforceSingleConnection = true; state.failAudit = true;
  const before = JSON.stringify(state.clients);
  await denyResult(() => clients.createClient({ ...clientPayload, responsibleUser: 'uA' }, 'A'));
  await denyResult(() => clients.updateClient('cA', { ...clientPayload, responsibleUser: 'uA' }, 'A'));
  assert.equal(JSON.stringify(state.clients), before);
  assert.equal(state.auditLogs.length, 0);
});
for (const feature of ['clients', 'tasks', 'publications']) await test(`feature ${feature}: bloqueia consulta, criação, arquivo e restauração`, async () => {
  org('A').features[feature] = false;
  if (feature === 'clients') { await assert.rejects(() => clients.getClients()); for (const fn of [() => clients.createClient(clientPayload, 'A'), () => clients.updateClient('cA', clientPayload, 'A'), () => clients.archiveClient('cA', 'A'), () => clients.restoreClient('cA', 'A')]) await denyResult(fn); }
  if (feature === 'tasks') for (const fn of [() => tasks.getTasks(), () => tasks.createTask({ title: 'T', priority: 'medium' }, 'A'), () => tasks.updateTask('tB', {}, 0, 'A'), () => tasks.archiveTask('tB', 0, 'A'), () => tasks.restoreTask('tB', 0, 'A')]) await assert.rejects(fn);
  if (feature === 'publications') { await assert.rejects(() => publications.getRealPublications()); for (const fn of [() => publications.createRealPublication(publicationPayload, 'A'), () => publications.archivePublication('pA', 'A'), () => publications.restorePublication('pA', 'A')]) await denyResult(fn); }
});
await test('feature ausente usa o padrão Starter também nas actions', async () => { org('A').planId = 'starter'; org('A').features = null; await denyResult(() => publications.createRealPublication(publicationPayload, 'A')); });
await test('criação canonicaliza o cliente e não inventa responsável', async () => {
  const result = await publications.createRealPublication(publicationPayload, 'A'); assert.equal(result.success, true); assert.equal(result.data.companyName, 'A'); assert.equal(result.data.responsibleUser, ''); assert.equal(state.auditLogs.length, 1);
});
await test('link válido aprova sem login e registra autor externo', async () => {
  state.sessionUser = null; const value = state.publications[0].approvalToken;
  const dto = await publications.getPublicationByApprovalToken(value); assert.equal(dto.id, 'pA');
  for (const field of ['organization', 'organizationId', 'clientId', 'clientName', 'responsibleUser', 'archivedBy', 'imageFileName', 'imageSize', 'imageMimeType', 'userId', 'ipAddress']) assert.equal(field in dto, false, `DTO público não deve expor ${field}`);
  assert.equal((await publications.approvePublicationByTokenAction(value, 1)).success, true); assert.equal(state.publications[0].status, 'approved'); assert.equal(state.auditLogs[0].userId, null);
});
for (const condition of ['expired', 'archived', 'suspended', 'disabled', 'invalid']) await test(`link ${condition} não consulta nem decide`, async () => {
  const pub = state.publications[0];
  if (condition === 'expired') pub.approvalToken = `approval_${(Date.now() - 25 * 3600000).toString(36)}_${'a'.repeat(48)}`;
  if (condition === 'archived') pub.archivedAt = new Date();
  if (condition === 'suspended') org('A').isActive = false;
  if (condition === 'disabled') org('A').features.publications = false;
  if (condition === 'invalid') pub.approvalToken = 'forged';
  assert.equal(await publications.readPublicApproval(pub.approvalToken), condition === 'expired' ? 'expired' : null);
  assert.equal(await publications.getPublicationByApprovalToken(pub.approvalToken), null);
  await denyResult(() => publications.approvePublicationByTokenAction(pub.approvalToken, 1)); assert.equal(state.auditLogs.length, 0);
});
await test('reenvio idêntico é idempotente; decisão oposta é recusada', async () => {
  const value = state.publications[0].approvalToken;
  assert.equal((await publications.requestPublicationChangesByTokenAction(value, 'Ajustar', 1)).success, true);
  assert.equal((await publications.requestPublicationChangesByTokenAction(value, 'Ajustar', 1)).success, true);
  await denyResult(() => publications.approvePublicationByTokenAction(value, 1)); assert.equal(state.auditLogs.length, 1);
});
await test('duas decisões concorrentes produzem apenas uma decisão e um log', async () => {
  const value = state.publications[0].approvalToken;
  const results = await Promise.all([publications.approvePublicationByTokenAction(value, 1), publications.requestPublicationChangesByTokenAction(value, 'Ajustar', 1)]);
  assert.equal(results.filter(r => r.success).length, 1); assert.equal(state.auditLogs.length, 1);
});
await test('renovação revoga token anterior', async () => {
  const old = state.publications[0].approvalToken;
  assert.equal((await publications.regeneratePublicationApprovalLinkAction('pA', 'A', 1, date.toISOString())).success, true);
  assert.notEqual(state.publications[0].approvalToken, old); await denyResult(() => publications.approvePublicationByTokenAction(old, 1));
});
await test('falha de auditoria desfaz decisão pública', async () => {
  state.failAudit = true; const result = await denyResult(() => publications.approvePublicationByTokenAction(state.publications[0].approvalToken, 1));
  assert.equal(state.publications[0].status, 'pending_approval'); assert.equal(result.error.includes('SECRET'), false);
});
await test('falha de auditoria desfaz criação de cliente e tarefa', async () => {
  state.failAudit = true; await denyResult(() => clients.createClient(clientPayload, 'A')); assert.equal(state.clients.length, 2);
  await assert.rejects(() => tasks.createTask({ title: 'Tarefa', priority: 'medium' }, 'A')); assert.equal(state.tasks.length, 1);
});
await test('erro de banco não vira lista vazia', async () => { state.failReads = true; await assert.rejects(() => clients.getClients(), /carregar/); });
await test('primeira senha bloqueia chamadas diretas e administração', async () => { user('uA').mustChangePassword = true; privilege(); await denyResult(() => clients.createClient(clientPayload, 'A')); await assert.rejects(() => operator.getRealOrganizations()); });
await test('provisionamento de empresa exige primeira senha no payload do novo usuário', async () => {
  privilege();
  const result = await operator.createRealOrganization({ name: 'Homologação sintética', slug: 'sintetica', planId: 'pro', isActive: true, features: org('A').features }, { name: 'Novo owner', email: 'owner@example.invalid', passwordRaw: testPassword, role: 'owner' });
  assert.equal(user(result.userId).mustChangePassword, true);
});
await test('salvar empresa grava os módulos com e sem configuração anterior', async () => {
  privilege();
  org('B').features = null;
  const input = { name: 'Empresa atualizada', slug: 'empresa-atualizada', planId: 'enterprise', isActive: true };
  const features = { ...getPlanDefaultFeatures('enterprise'), financial: false };
  for (const id of ['A', 'B']) {
    assert.equal((await operator.updateRealOrganization(id, { ...input, slug: `${input.slug}-${id.toLowerCase()}` }, features)).success, true);
    assert.equal(org(id).name, input.name);
    assert.equal(org(id).features.financial, false);
    assert.equal(state.auditLogs.at(-1).action, 'ORGANIZATION_UPDATED');
  }
  state.failAudit = true;
  const failure = await denyResult(() => operator.updateRealOrganization('A', { ...input, name: 'Não persistir' }, { ...features, financial: true }));
  assert.match(failure.error, /Não foi possível salvar a empresa/);
  assert.equal(org('A').name, input.name);
  assert.equal(org('A').features.financial, false);
});
await test('provisionamento de usuário exige primeira senha mesmo com opt-out antigo', async () => {
  privilege();
  const result = await operator.createOrganizationUser('A', { name: 'Novo membro', email: 'novo@example.invalid', passwordRaw: testPassword, role: 'member', mustChange: false });
  assert.equal(user(result.userId).mustChangePassword, true);
});
await test('troca inicial revoga outras sessões e libera operação', async () => {
  user('uA').mustChangePassword = true; assert.equal((await passwords.changeFirstPasswordAction(testPassword, testPassword)).success, true);
  assert.equal(user('uA').mustChangePassword, false); assert.deepEqual(state.sessions.map(s => s.id), ['sA']); assert.equal(state.auditLogs.length, 1);
});
await test('primeira senha concorrente aceita apenas uma troca e um log', async () => {
  user('uA').mustChangePassword = true;
  const results = await Promise.allSettled([
    passwords.changeFirstPasswordAction('Test fixture passphrase A', 'Test fixture passphrase A'),
    passwords.changeFirstPasswordAction('Test fixture passphrase B', 'Test fixture passphrase B'),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(state.auditLogs.filter(log => log.action === 'USER_FIRST_PASSWORD_CHANGED').length, 1);
});
await test('primeira senha recusa sessão revogada durante o hash', async () => {
  user('uA').mustChangePassword = true;
  globalThis.__nvhubSecurity.afterPasswordHash = () => {
    state.sessions = state.sessions.filter(session => session.id !== 'sA');
  };
  try { await assert.rejects(() => passwords.changeFirstPasswordAction(testPassword, testPassword), /revogada/); }
  finally { delete globalThis.__nvhubSecurity.afterPasswordHash; }
  assert.equal(user('uA').mustChangePassword, true);
  assert.equal(state.accounts[0].password, 'old');
  assert.equal(state.auditLogs.length, 0);
});
await test('primeira senha recusa sessão expirada mesmo com sessão em cache', async () => {
  user('uA').mustChangePassword = true;
  state.sessions[0].expiresAt = new Date(Date.now() - 1000);
  await assert.rejects(() => passwords.changeFirstPasswordAction(testPassword, testPassword), /expirada/);
  assert.equal(user('uA').mustChangePassword, true);
  assert.equal(state.accounts[0].password, 'old');
});
await test('falha de auditoria desfaz senha, flag e revogação das sessões', async () => {
  user('uA').mustChangePassword = true; state.failAudit = true;
  await assert.rejects(() => passwords.changeFirstPasswordAction(testPassword, testPassword));
  assert.equal(user('uA').mustChangePassword, true);
  assert.equal(state.accounts[0].password, 'old');
  assert.equal(state.sessions.length, 2);
  assert.equal(state.auditLogs.length, 0);
});
await test('reset administrativo exige nova troca e revoga todas as sessões', async () => {
  privilege();
  state.accounts.push({ userId: 'uB', providerId: 'credential', password: 'old' });
  state.sessions.push({ id: 'sB', userId: 'uB' });
  await operator.resetOrganizationUserPassword('uB', testPassword, false);
  assert.equal(user('uB').mustChangePassword, true);
  assert.equal(state.sessions.some(session => session.userId === 'uB'), false);
  assert.equal(state.sessions.some(session => session.id === 'sA'), true);
});
await test('viewer, planner e dashboard recebem publicações sem credenciais de decisão', async () => {
  state.members[0].role = 'viewer';
  const [viewerPublication] = await publications.getRealPublications();
  assert.equal(viewerPublication.id, 'pA');
  assert.equal(viewerPublication.approvalToken, undefined);
  assert.equal(viewerPublication.approvalLink, '');
  state.members[0].role = 'member';
  const [published] = await publications.getRealPublications();
  assert.equal(published.approvalLink, `/a#${state.publications[0].approvalToken}`);
  for (const source of [(await publications.getPlannerPublications()).publications, await publications.getPublicationSummaries()]) {
    assert.equal(source[0].approvalToken, undefined);
    assert.equal(source[0].approvalLink, '');
  }
});
await test('sessão privilegiada precisa ter verificado MFA', async () => {
  privilege();
  state.sessions[0].mfaVerified = false;
  await assert.rejects(() => operator.getRealOrganizations(), /segundo fator/);
  await assert.rejects(() => tenant.validateTenantAccess('A'), /segundo fator/);
  state.sessions[0].mfaVerified = true;
  assert.equal((await tenant.validatePlatformOperatorAccess()).session.mfaVerified, true);
});
await test('operador não redefine credencial de outra conta privilegiada', async () => {
  privilege();
  user('uB').platformRole = 'platform_admin';
  await assert.rejects(() => operator.resetOrganizationUserPassword('uB', testPassword), /recuperação/);
  assert.equal(state.auditLogs.length, 0);
});
await test('primeiro acesso recusa senha curta sem alterar a conta', async () => {
  user('uA').mustChangePassword = true;
  await assert.rejects(() => passwords.changeFirstPasswordAction('Senha123!', 'Senha123!'), /15/);
  assert.equal(state.accounts[0].password, 'old');
  assert.equal(user('uA').mustChangePassword, true);
});
await test('arquivamento em massa valida acesso de escrita, sessão e módulo', async () => {
  state.members[0].role = 'viewer';
  await denyResult(() => publications.archivePublications(['pA'], 'A'));
  state.members[0].role = 'member'; org('A').features.publications = false;
  await denyResult(() => publications.archivePublications(['pA'], 'A'));
  org('A').features.publications = true; state.sessionUser = null;
  await denyResult(() => publications.archivePublications(['pA'], 'A'));
  assert.equal(state.publications[0].status, 'pending_approval');
});
await test('arquivamento em massa recusa seleção de outra empresa sem alteração parcial', async () => {
  state.publications.push({ ...state.publications[0], id: 'pB', organizationId: 'B' });
  await denyResult(() => publications.archivePublications(['pA', 'pB'], 'A'));
  assert(state.publications.every(row => row.status === 'pending_approval'));
  assert.equal(state.auditLogs.length, 0);
});
await test('arquivamento em massa valida limite e IDs antes de gravar', async () => {
  for (const ids of [null, [], [''], [1], Array(201).fill('pA'), ['inexistente']]) await denyResult(() => publications.archivePublications(ids, 'A'));
  assert.equal(state.publications[0].status, 'pending_approval');
});
await test('arquivamento em massa é idempotente e audita cada publicação uma vez', async () => {
  state.publications.push({ ...state.publications[0], id: 'pA2' });
  assert.equal((await publications.archivePublications(['pA', 'pA2', 'pA'], 'A')).success, true);
  assert(state.publications.every(row => row.status === 'archived' && row.archivedBy === 'uA'));
  const archivedAt = state.publications[0].archivedAt;
  assert.equal(state.auditLogs.length, 2);
  assert.equal((await publications.archivePublications(['pA', 'pA2'], 'A')).success, true);
  assert.equal(state.auditLogs.length, 2);
  assert.equal(state.publications[0].archivedAt, archivedAt);
  assert.equal(await publications.getPublicationByApprovalToken(state.publications[0].approvalToken), null);
});
await test('falha de auditoria reverte todo o arquivamento em massa', async () => {
  state.publications.push({ ...state.publications[0], id: 'pA2' }); state.failAudit = true;
  await denyResult(() => publications.archivePublications(['pA', 'pA2'], 'A'));
  assert(state.publications.every(row => row.status === 'pending_approval' && row.archivedAt === null));
  assert.equal(state.auditLogs.length, 0);
});
await test('restauração em massa exige sessão, escrita e módulo habilitado', async () => {
  state.publications[0].status = 'archived'; state.publications[0].archivedAt = date;
  state.members[0].role = 'viewer'; await denyResult(() => publications.restorePublications(['pA'], 'A'));
  state.members[0].role = 'member'; org('A').features.publications = false;
  await denyResult(() => publications.restorePublications(['pA'], 'A'));
  org('A').features.publications = true; state.sessionUser = null;
  await denyResult(() => publications.restorePublications(['pA'], 'A'));
  assert.equal(state.publications[0].status, 'archived'); assert.equal(state.auditLogs.length, 0);
});
await test('restauração em massa recusa seleção alheia ou ausente sem gravação parcial', async () => {
  state.publications[0].status = 'archived'; state.publications[0].archivedAt = date;
  state.publications.push({ ...state.publications[0], id: 'pB', organizationId: 'B' });
  for (const id of ['pB', 'ausente']) await denyResult(() => publications.restorePublications(['pA', id], 'A'));
  assert(state.publications.every(row => row.status === 'archived'));
  assert.equal(state.auditLogs.length, 0);
});
await test('restauração em massa recusa IDs inválidos e mais de 200 registros', async () => {
  for (const ids of [null, [], [''], [1], ['a'.repeat(129)], Array(201).fill('pA')]) await denyResult(() => publications.restorePublications(ids, 'A'));
  assert.equal(state.auditLogs.length, 0);
});
await test('restauração em massa renova tokens distintos e preserva conteúdo e mídia', async () => {
  Object.assign(state.publications[0], { status: 'archived', archivedAt: null, archivedBy: 'uA', clientComments: 'Ajuste anterior',
    imageUrl: 'https://example.invalid/original.png', images: ['https://example.invalid/original.png'], channels: ['instagram'] });
  state.publications.push({ ...state.publications[0], id: 'pA2', status: 'approved', archivedAt: date });
  const originals = structuredClone(state.publications);
  const result = await publications.restorePublications(['pA', 'pA2', 'pA'], 'A');
  assert.equal(result.success, true); assert.equal(result.data.length, 2);
  assert.equal(state.auditLogs.length, 2);
  assert.notEqual(state.publications[0].approvalToken, state.publications[1].approvalToken);
  for (const [index, pub] of state.publications.entries()) {
    assert.equal(pub.status, 'pending_approval'); assert.equal(pub.archivedAt, null); assert.equal(pub.archivedBy, null); assert.equal(pub.clientComments, null);
    assert.notEqual(pub.approvalToken, originals[index].approvalToken);
    for (const key of ['caption', 'clientId', 'imageUrl', 'images', 'channels', 'scheduledDate', 'responsibleUser']) assert.deepEqual(pub[key], originals[index][key]);
    assert.equal(await publications.getPublicationByApprovalToken(originals[index].approvalToken), null);
  }
});
await test('restauração em massa concorrente é idempotente e preserva publicação já aprovada', async () => {
  state.publications.push({ ...state.publications[0], id: 'pApproved', status: 'approved' });
  state.publications[0].status = 'archived'; state.publications[0].archivedAt = date;
  const approved = structuredClone(state.publications[1]);
  const results = await Promise.all([publications.restorePublications(['pA', 'pApproved'], 'A'), publications.restorePublications(['pA'], 'A')]);
  assert(results.every(result => result.success)); assert.equal(state.auditLogs.length, 1);
  assert.deepEqual(state.publications[1], approved);
  const restoredToken = state.publications[0].approvalToken;
  assert.equal((await publications.restorePublications(['pA'], 'A')).success, true);
  assert.equal(state.publications[0].approvalToken, restoredToken); assert.equal(state.auditLogs.length, 1);
});
await test('falha de auditoria reverte restauração em massa e mantém tokens anteriores', async () => {
  Object.assign(state.publications[0], { status: 'archived', archivedAt: date });
  state.publications.push({ ...state.publications[0], id: 'pA2' });
  const before = structuredClone(state.publications); state.failAudit = true;
  await denyResult(() => publications.restorePublications(['pA', 'pA2'], 'A'));
  assert.deepEqual(state.publications, before); assert.equal(state.auditLogs.length, 0);
});
await test('restauração aceita o limite de 200 publicações com auditorias e tokens distintos', async () => {
  const template = state.publications[0];
  state.publications = Array.from({ length: 200 }, (_, index) => ({ ...template, id: `batch-${index}`, status: 'archived', archivedAt: date }));
  const result = await publications.restorePublications(state.publications.map(row => row.id), 'A');
  assert.equal(result.success, true); assert.equal(result.data.length, 200); assert.equal(state.auditLogs.length, 200);
  assert.equal(new Set(state.publications.map(row => row.approvalToken)).size, 200);
});
await test('restaurar cliente respeita limite existente', async () => {
  org('A').planId = 'starter'; state.clients[0].status = 'archived'; state.clients[0].archivedAt = date;
  state.clients.push(...[1, 2, 3].map(n => ({ id: `limit${n}`, organizationId: 'A', status: 'active' })));
  await denyResult(() => clients.restoreClient('cA', 'A')); assert.equal(state.clients[0].status, 'archived');
});
await test('store no modo real elimina dados e recusa sucesso fictício', async () => {
  let saved = false;
  const result = isolation.isolateDemoStore({ clients: [{ id: 'fake' }], publications: [{ id: 'fake' }], financialEntries: [{ amount: 25000 }], currentUser: { name: 'Ana Silva' }, save: () => { saved = true; }, toggleSidebar: () => 'ok' });
  assert.deepEqual(result.clients, []); assert.deepEqual(result.publications, []); assert.deepEqual(result.financialEntries, []); assert.equal(result.currentUser.name, ''); assert.throws(() => result.save()); assert.equal(saved, false); assert.equal(result.toggleSidebar(), 'ok');
});
await test('contexto efetivo respeita a adesão ao Financeiro e oculta módulos sem persistência', async () => { const flags = effectiveDatabaseFeatures({ clients: true, tasks: true, publications: true, financial: true, proposals: true }); assert.equal(flags.financial, true); assert.equal(effectiveDatabaseFeatures({ ...flags, financial: false }).financial, false); assert.equal(flags.proposals, false); assert.equal(flags.tasks, true); });
await test('datas civis válidas e inválidas', async () => { assert.equal(civilDate('2026-10-08').toISOString(), '2026-10-08T00:00:00.000Z'); assert.throws(() => civilDate('2026-02-30')); assert.throws(() => civilDate('2026-10-08T00:00:00Z')); });
await test('produção bloqueia sandbox mesmo com opt-in e host enganoso', async () => {
  const original = { node: process.env.NODE_ENV, mode: process.env.NEXT_PUBLIC_DATA_MODE, vercel: process.env.VERCEL };
  const source = await readFile(resolve('lib/data-mode.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
  process.env.NEXT_PUBLIC_DATA_MODE = 'sandbox'; process.env.NODE_ENV = 'production';
  assert.equal((await import(asUrl(compiled + '\n// production'))).isDatabaseDataMode, true);
  process.env.NODE_ENV = 'development'; process.env.VERCEL = '0'; globalThis.window = { location: { hostname: 'localhost.attacker.invalid' } };
  assert.equal((await import(asUrl(compiled + '\n// deceptive-host'))).isDatabaseDataMode, true);
  globalThis.window.location.hostname = 'localhost';
  assert.equal((await import(asUrl(compiled + '\n// local-demo'))).isSandboxDataMode, true);
  delete globalThis.window;
  for (const [key, value] of Object.entries({ NODE_ENV: original.node, NEXT_PUBLIC_DATA_MODE: original.mode, VERCEL: original.vercel })) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
});
await test('decisões idênticas concorrentes são idempotentes', async () => {
  const value = state.publications[0].approvalToken;
  const results = await Promise.all([publications.approvePublicationByTokenAction(value, 1), publications.approvePublicationByTokenAction(value, 1)]);
  assert.equal(results.every(result => result.success), true); assert.equal(state.auditLogs.length, 1);
});
await test('arquivar e restaurar revoga link antigo', async () => {
  const value = state.publications[0].approvalToken;
  assert.equal((await publications.archivePublication('pA', 'A')).success, true);
  await denyResult(() => publications.approvePublicationByTokenAction(value, 1));
  assert.equal((await publications.restorePublication('pA', 'A')).success, true);
  assert.notEqual(state.publications[0].approvalToken, value);
  await denyResult(() => publications.approvePublicationByTokenAction(value, 1));
});
await test('edição revoga aprovação do conteúdo anterior', async () => {
  const value = state.publications[0].approvalToken;
  assert.equal((await publications.updatePublicationAction('pA', publicationPayload, 'A')).success, true);
  await denyResult(() => publications.approvePublicationByTokenAction(value, 1));
});
await test('última vaga do plano não permite duas criações concorrentes', async () => {
  org('A').planId = 'starter'; state.clients.push({ id: 'last', organizationId: 'A', status: 'active' });
  const results = await Promise.all([clients.createClient(clientPayload, 'A'), clients.createClient(clientPayload, 'A')]);
  assert.equal(results.filter(result => result.success).length, 1);
  assert.equal(state.clients.filter(client => client.organizationId === 'A').length, 3);
});
await test('datas e enums manipulados são recusados no servidor', async () => {
  await assert.rejects(() => tasks.createTask({ title: 'Tarefa', priority: 'root' }, 'A'));
  await assert.rejects(() => tasks.createTask({ title: 'Tarefa', priority: 'medium', dueDate: '2026-02-30' }, 'A'));
  await denyResult(() => clients.createClient({ ...clientPayload, commercialStatus: 'root' }, 'A'));
  await denyResult(() => publications.createRealPublication({ ...publicationPayload, scheduledDate: '' }, 'A'));
});
await test('upload incompatível e payload excessivo são recusados', async () => {
  const singleUpload = { ...publicationPayload, imageUrl: 'data:image/png;base64,' + Buffer.alloc(500 * 1024).toString('base64'), images: [] };
  assert.ok(Buffer.byteLength(JSON.stringify(singleUpload)) < 1024 * 1024, 'Upload anunciado deve caber na Server Action de 1 MB');
  await denyResult(() => publications.createRealPublication({ ...publicationPayload, imageUrl: 'data:image/svg+xml;base64,PHN2Zz4=', images: [] }, 'A'));
  await denyResult(() => publications.createRealPublication({ ...publicationPayload, imageUrl: 'data:image/png;base64,' + 'a'.repeat(800000), images: [] }, 'A'));
});
await test('conflito P2034 é repetido com limite', async () => {
  const transaction = db.$transaction; let attempts = 0;
  db.$transaction = async (...args) => { if (++attempts < 3) throw Object.assign(new Error('serialization'), { code: 'P2034' }); return transaction(...args); };
  try { assert.equal(await serializable(async () => 'ok'), 'ok'); assert.equal(attempts, 3); }
  finally { db.$transaction = transaction; }
});
await test('sem conta credential não libera primeira senha', async () => {
  user('uA').mustChangePassword = true; state.accounts = [];
  await assert.rejects(() => passwords.changeFirstPasswordAction(testPassword, testPassword));
  assert.equal(user('uA').mustChangePassword, true); assert.equal(state.sessions.length, 2);
});
await test('rotas genéricas de organização não contornam as actions auditadas', async () => {
  assert.equal((await authRoute.GET(new Request('https://example.invalid/api/auth/organization/get-full-organization'))).status, 403);
  assert.equal((await authRoute.POST(new Request('https://example.invalid/api/auth/organization/update', { method: 'POST' }))).status, 403);
});
await test('primeira senha também bloqueia mutações da API de autenticação', async () => {
  user('uA').mustChangePassword = true;
  assert.equal((await authRoute.POST(new Request('https://example.invalid/api/auth/update-user', { method: 'POST' }))).status, 403);
});
await test('logs operacionais não incluem mensagens do driver nem segredos', async () => {
  assert.ok(serverLogs.length > 0); assert.equal(serverLogs.some(line => line.includes('SECRET_DATABASE_URL')), false);
});
await test('plataforma não herda suporte pela organização ativa', async () => {
  privilege(); state.members = [];
  await assert.rejects(() => tenant.validateTenantAccess('A'));
  await support.startCompanySupport('A');
  assert.equal(state.sessions[0].supportOrganizationId, 'A');
  assert.equal((await tenant.validateTenantAccess('A')).role, 'viewer');
  await denyResult(() => clients.createClient(clientPayload, 'A'));
});
await test('suporte do administrador grava com identidade real auditada', async () => {
  privilege('platform_admin'); state.members = [];
  await support.startCompanySupport('A');
  const created = await clients.createClient(clientPayload, 'A'); assert.equal(created.success, true);
  assert.equal(state.auditLogs.at(-1).userId, 'uA'); assert.match(state.auditLogs.at(-1).action, /SIMULACAO_OPERADOR/);
});
await test('suporte do operador bloqueia criar e alterar equipe antes de qualquer escrita', async () => {
  privilege(); state.omitPlatformRoleFromAuthSession = true; await support.startCompanySupport('B');
  const before = JSON.stringify({ users: state.users, members: state.members, events: state.personalEvents, audit: state.auditLogs });
  assert.equal((await teamAccess.requireTeam('B')).platform, true);
  assert.equal((await administration.getTeamDirectory()).readOnly, true);
  await assert.rejects(() => administration.createDirectoryUser({ organizationId: 'B', name: 'QA', email: 'qa@example.invalid', password: testPassword, role: 'viewer' }), /somente leitura/);
  await assert.rejects(() => administration.saveMembership({ memberId: 'mB', version: 0, role: 'viewer', disabled: false, overrides: {}, delegations: {}, reason: 'Teste de bloqueio' }), /somente leitura/);
  assert.equal(JSON.stringify({ users: state.users, members: state.members, events: state.personalEvents, audit: state.auditLogs }), before);
  await support.stopCompanySupport();
  assert.equal((await teamAccess.requireTeam('B', true)).platform, true);
});
await test('suporte do administrador preserva gestão de equipe e operador não perde gestão fora do suporte', async () => {
  privilege('platform_admin'); await support.startCompanySupport('B');
  assert.equal((await teamAccess.requireTeam('B', true)).platform, true);
  assert.equal((await administration.getTeamDirectory()).readOnly, false);
  privilege();
  assert.equal((await teamAccess.requireTeam('A', true)).platform, true);
});
await test('sair do suporte restaura vínculo anterior e remove concessão temporária', async () => {
  privilege(); await support.startCompanySupport('B'); await support.stopCompanySupport();
  assert.equal(state.sessions[0].activeOrganizationId, 'A'); assert.equal(state.sessions[0].supportOrganizationId, null);
  await assert.rejects(() => tenant.validateTenantAccess('B'));
});
await test('sair do suporte sem vínculo anterior limpa organização ativa', async () => {
  privilege(); state.members = []; await support.startCompanySupport('B'); await support.stopCompanySupport();
  assert.equal(state.sessions[0].activeOrganizationId, null);
});
await test('membro comum não inicia suporte nem seleciona empresa alheia', async () => {
  await assert.rejects(() => support.startCompanySupport('B')); await assert.rejects(() => support.selectWorkspace('B'));
});
await test('empresa suspensa não permite suporte', async () => {
  privilege(); org('B').isActive = false; await assert.rejects(() => support.startCompanySupport('B'));
});
await test('vínculo desativado bloqueia leituras, gravações e troca de workspace', async () => {
  state.members[0].disabledAt = date; await assert.rejects(() => clients.getClients()); await denyResult(() => clients.createClient(clientPayload, 'A')); await assert.rejects(() => support.selectWorkspace('A'));
});
await test('negação de consulta bloqueia escrita mesmo com exceção permitir', async () => {
  state.members[0].permissionOverrides = { 'clients.read': 'deny', 'clients.write': 'allow' };
  await assert.rejects(() => clients.getClients()); await denyResult(() => clients.createClient(clientPayload, 'A'));
});
await test('exceção de escrita permite leitor e registra ação real', async () => {
  state.members[0].role = 'viewer'; state.members[0].permissionOverrides = { 'clients.write': 'allow' };
  assert.equal((await clients.createClient(clientPayload, 'A')).success, true);
});
await test('exceção não contorna módulo desabilitado', async () => {
  state.members[0].permissionOverrides = { 'clients.write': 'allow' }; org('A').features.clients = false;
  await denyResult(() => clients.createClient(clientPayload, 'A'));
});
await test('operador não consulta matriz restrita nem cadastra operador', async () => {
  assert.equal(policy.platformDecision('operator', 'permissions'), false); privilege();
  await assert.rejects(() => guardPlatformPage('permissions'), /^Error: forbidden$/);
  assert.equal((await administration.getUserDirectory()).executorPlatformRole, 'operator');
  await assert.rejects(() => administration.createDirectoryUser({ name: 'Fixture', email: 'new@example.invalid', password: testPassword, role: 'member', platformRole: 'operator' }));
});
await test('matriz exige MFA e o diretório identifica administrador pelo banco', async () => {
  privilege('platform_admin'); state.omitPlatformRoleFromAuthSession = true;
  state.sessions[0].mfaVerified = false;
  await assert.rejects(() => guardPlatformPage('permissions'), /redirect:\/seguranca/);
  await assert.rejects(() => administration.getUserDirectory(), /segundo fator/);
  state.sessions[0].mfaVerified = true;
  await guardPlatformPage('permissions');
  assert.equal((await administration.getUserDirectory()).executorPlatformRole, 'platform_admin');
});
const updateAccess = patch => ({ memberId: 'mB', version: 0, role: 'member', disabled: false, overrides: {}, delegations: {}, reason: 'Teste de acesso', ...patch });
await test('diretório recarrega exceções e delegações gravadas pelo administrador', async () => {
  privilege('platform_admin'); state.omitPlatformRoleFromAuthSession = true;
  const overrides = { 'clients.write': 'deny' };
  const delegations = { 'tasks.read': true };
  await administration.saveMembership(updateAccess({ role: 'owner', overrides, delegations }));
  const directory = await administration.getUserDirectory();
  const membership = directory.users.find(entry => entry.id === 'uB').memberships.find(entry => entry.id === 'mB');
  assert.deepEqual(membership.permissionOverrides, overrides);
  assert.deepEqual(membership.delegations, delegations);
  assert.equal(membership.permissionLocks['clients.write'], true);
  assert.equal(membership.version, 1);
});
await test('proteção contra última conta proprietária', async () => {
  privilege('platform_admin'); await assert.rejects(() => administration.saveMembership(updateAccess({})), /proprietário/);
});
await test('proteção contra alteração da própria conta', async () => {
  privilege('platform_admin'); await assert.rejects(() => administration.saveMembership(updateAccess({ memberId: 'mA' })), /própria conta/);
});
await test('alteração simultânea de vínculo exige nova versão', async () => {
  privilege('platform_admin'); state.members[1].version = 2;
  await assert.rejects(() => administration.saveMembership(updateAccess({})), /Recarregue/);
});
await test('salvar acesso atualiza versão e registra motivo e executor', async () => {
  privilege('platform_admin'); state.members[1].role = 'member';
  await administration.saveMembership(updateAccess({ role: 'viewer', reason: 'Ajuste autorizado' }));
  assert.equal(state.members[1].version, 1); assert.equal(state.members[1].role, 'viewer');
  assert.equal(state.auditLogs.at(-1).details.reason, 'Ajuste autorizado'); assert.equal(state.auditLogs.at(-1).userId, 'uA');
});
await test('duas gravações com mesma versão produzem só uma alteração', async () => {
  privilege('platform_admin'); state.members[1].role = 'member';
  const results = await Promise.allSettled([administration.saveMembership(updateAccess({ role: 'viewer' })), administration.saveMembership(updateAccess({ role: 'admin' }))]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1); assert.equal(state.members[1].version, 1);
});
await test('remoção de vínculo preserva conta e outro vínculo', async () => {
  privilege('platform_admin'); state.members[1].role = 'member'; state.members.push({ id: 'mB2', userId: 'uB', organizationId: 'A', role: 'viewer' });
  await administration.saveMembership(updateAccess({ remove: true }));
  assert.ok(user('uB')); assert.ok(state.members.find(m => m.id === 'mB2')); assert.equal(state.members.some(m => m.id === 'mB'), false);
});
await test('gestor local respeita escopo, hierarquia e delegação SaaS', async () => {
  state.members[0].role = 'owner'; org('A').features.team = true;
  state.members.push({ id: 'mB2', userId: 'uB', organizationId: 'A', role: 'viewer', version: 0 });
  await assert.rejects(() => administration.saveMembership(updateAccess({}))); // Another organization.
  await assert.rejects(() => administration.saveMembership(updateAccess({ memberId: 'mB2', overrides: { 'clients.write': 'allow' }, role: 'viewer' })), /delegação/);
  state.members[0].delegations = { 'clients.write': true };
  await administration.saveMembership(updateAccess({ memberId: 'mB2', overrides: { 'clients.write': 'allow' }, role: 'viewer' }));
  assert.equal(state.members.find(m => m.id === 'mB2').permissionOverrides['clients.write'], 'allow');
});
await test('mudança de cargo não contorna delegação bloqueada', async () => {
  state.members[0].role = 'owner'; org('A').features.team = true;
  state.members.push({ id: 'mB2', userId: 'uB', organizationId: 'A', role: 'viewer', version: 0 });
  await assert.rejects(() => administration.saveMembership(updateAccess({ memberId: 'mB2', role: 'member' })), /delegação/);
});
await test('gestor não desbloqueia negação do SaaS nem concede delegação', async () => {
  state.members[0].role = 'owner'; org('A').features.team = true; state.members[0].delegations = { 'clients.write': true };
  state.members.push({ id: 'mB2', userId: 'uB', organizationId: 'A', role: 'viewer', version: 0, permissionOverrides: { 'clients.write': 'deny' } });
  await assert.rejects(() => administration.saveMembership(updateAccess({ memberId: 'mB2', role: 'viewer', overrides: { 'clients.write': 'allow' } })), /delegação/);
  await assert.rejects(() => administration.saveMembership(updateAccess({ memberId: 'mB2', role: 'viewer', overrides: { 'clients.write': 'deny' }, delegations: { 'clients.write': true } })), /plataforma/);
});
await test('perfil seleciona identidade pela sessão e usa versão', async () => {
  assert.equal((await profile.savePersonalProfile({ name: 'Novo nome', phone: '+55 11 99999-0000', image: null, version: 0, userId: 'uB' })).success, true);
  assert.equal(user('uA').name, 'Novo nome'); assert.equal(user('uB').name, 'Pessoa B'); assert.equal(user('uA').profileVersion, 1);
  const stale = await denyResult(() => profile.savePersonalProfile({ name: 'Nome antigo', phone: '', image: null, version: 0 }));
  assert.match(stale.error, /Recarregue/);
});
await test('perfil não aceita foto arbitrária nem telefone inválido', async () => {
  await denyResult(() => profile.savePersonalProfile({ name: 'Pessoa', phone: '', image: 'javascript:alert(1)', version: 0 }));
  await denyResult(() => profile.savePersonalProfile({ name: 'Pessoa', phone: 'script', image: null, version: 0 }));
});
await test('preferência administrativa usa papel real mesmo sem campo na sessão Auth', async () => {
  privilege('platform_admin'); state.omitPlatformRoleFromAuthSession = true;
  const value = { theme: 'system', density: 'compact', sidebarCollapsed: true, home: '/admin' };
  const result = await profile.savePersonalPreferences(value);
  assert.equal(result.success, true); assert.deepEqual(user('uA').preferences, value);
  assert.equal(state.personalEvents.at(-1).action, 'PREFERENCES_UPDATED');
});
await test('preferência administrativa negada mantém os valores anteriores e devolve erro público', async () => {
  const value = { theme: 'dark', density: 'comfortable', sidebarCollapsed: false, home: '/admin' };
  const result = await denyResult(() => profile.savePersonalPreferences(value));
  assert.match(result.error, /não está disponível/);
  assert.equal(user('uA').preferences, undefined); assert.equal(state.personalEvents.length, 0);
});
await test('sessões pessoais não expõem tokens ou sessões de outra identidade', async () => {
  state.sessions.push({ id: 'sB', userId: 'uB', expiresAt: new Date(Date.now() + 3600000), token: 'SECRET' });
  const sessions = await profile.getPersonalSessions(); assert.equal(sessions.length, 2); assert.equal(sessions.some(s => s.id === 'sB'), false); assert.equal(sessions.some(s => 'token' in s), false);
});
await test('cursor de atividade alheia é recusado', async () => {
  state.personalEvents.push({ id: 'foreign', userId: 'uB', action: 'PRIVATE', createdAt: date });
  await assert.rejects(() => profile.getPersonalActivity('foreign'));
});
await test('rotas e matriz compartilham dependência consultar antes de gravar', async () => {
  for (const { key } of policy.permissionCatalog.filter(p => p.key.endsWith('.write'))) {
    assert.equal(policy.permissionDecision('member', key, { [key.replace('.write', '.read')]: 'deny', [key]: 'allow' }).allowed, false);
  }
});
await test('atividade pessoal filtra identidade e pagina sem duplicar', async () => {
  for (let i = 0; i < 24; i++) state.personalEvents.push({ id: `e${String(i).padStart(2, '0')}`, userId: 'uA', createdAt: date, action: 'PROFILE_UPDATED' });
  state.personalEvents.push({ id: 'foreign', userId: 'uB', createdAt: date, action: 'PRIVATE' });
  const first = await profile.getPersonalActivity(); assert.equal(first.events.length, 20); assert.ok(first.nextCursor);
  const second = await profile.getPersonalActivity(first.nextCursor); assert.equal(second.events.length, 4); assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.events, ...second.events].map(e => e.id)).size, 24);
  assert.equal(first.events.some(e => e.id === 'foreign'), false);
});
await test('conta desativada não lê nem grava operação ou perfil', async () => {
  user('uA').disabledAt = date;
  await assert.rejects(() => clients.getClients()); await denyResult(() => clients.createClient(clientPayload, 'A')); await assert.rejects(() => profile.getPersonalProfile());
});
await test('somente administrador altera situação de operador e revoga sessões', async () => {
  privilege('platform_admin'); user('uB').platformRole = 'operator'; user('uB').profileVersion = 0;
  state.sessions.push({ id: 'sB', userId: 'uB' });
  await administration.savePlatformOperator({ userId: 'uB', version: 0, disabled: true, reason: 'Acesso suspenso' });
  assert.ok(user('uB').disabledAt); assert.equal(state.sessions.some(s => s.userId === 'uB'), false);
  assert.equal(state.personalEvents.at(-1).details.targetUserId, 'uB');
  await assert.rejects(() => administration.savePlatformOperator({ userId: 'uA', version: 0, disabled: true, reason: 'Teste' }));
});
await test('operador não altera situação de outro operador', async () => {
  privilege(); user('uB').platformRole = 'operator';
  await assert.rejects(() => administration.savePlatformOperator({ userId: 'uB', version: 0, disabled: true, reason: 'Teste' }));
});
await test('rota genérica de perfil não contorna validação de foto e versão', async () => {
  const response = await authRoute.POST(new Request('https://example.invalid/api/auth/update-user', { method: 'POST', body: JSON.stringify({ name: 'Teste' }) }));
  assert.equal(response.status, 403); assert.equal(user('uA').name, 'Pessoa A');
});
await test('gestor pode desfazer sua própria negação delegada sem remover bloqueio SaaS', async () => {
  state.members[0].role = 'owner'; org('A').features.team = true;
  state.members[0].delegations = { 'clients.write': true };
  state.members.push({ id: 'mB2', userId: 'uB', organizationId: 'A', role: 'member', version: 0 });
  await administration.saveMembership(updateAccess({ memberId: 'mB2', role: 'member', overrides: { 'clients.write': 'deny' } }));
  assert.equal(state.members.find(m => m.id === 'mB2').permissionLocks['clients.write'], false);
  await administration.saveMembership(updateAccess({ memberId: 'mB2', version: 1, role: 'member', overrides: {} }));
  assert.equal(state.members.find(m => m.id === 'mB2').permissionOverrides['clients.write'], undefined);
});
function prepareTeamPasswordReset() {
  org('A').features.team = true;
  state.members[0].role = 'owner';
  Object.assign(state.members[1], { organizationId: 'A', role: 'member' });
  state.accounts.push({ userId: 'uB', providerId: 'credential', password: 'old' });
  state.sessions.push({ id: 'sB', userId: 'uB', expiresAt: new Date(Date.now() + 3600000) });
}
await test('gestor gera senha aleatória, revoga sessões e exige troca pelo destinatário', async () => {
  prepareTeamPasswordReset();
  const result = await administration.generateUserTemporaryPassword('uB', 'A');
  assert.match(result.password, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(state.accounts.find(a => a.userId === 'uB').password, `synthetic-hash:${result.password}`);
  assert.equal(user('uB').mustChangePassword, true);
  assert.equal(state.sessions.some(s => s.userId === 'uB'), false);
  assert.equal(state.sessions.some(s => s.userId === 'uA'), true);
  assert.equal(state.auditLogs.at(-1).action, 'ORGANIZATION_USER_PASSWORD_RESET');
  assert.equal(state.auditLogs.at(-1).organizationId, 'A');
  assert.equal(JSON.stringify(state.auditLogs).includes(result.password), false);
  state.sessionUser = 'uB';
  state.sessions.push({ id: 'newB', userId: 'uB', activeOrganizationId: 'A', expiresAt: new Date(Date.now() + 3600000) });
  await assert.rejects(() => tenant.validateTenantAccess('A'), /senha inicial/);
  await passwords.changeFirstPasswordAction(testPassword, testPassword);
  assert.equal(user('uB').mustChangePassword, false);
  assert.equal((await tenant.validateTenantAccess('A')).userId, 'uB');
});
for (const role of ['owner', 'admin']) await test(`${role} redefine apenas contas abaixo da sua hierarquia`, async () => {
  prepareTeamPasswordReset(); state.members[0].role = role;
  state.members[1].role = role;
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'), /hierarquia/);
  state.members[1].role = 'member';
  assert.ok((await administration.generateUserTemporaryPassword('uB', 'A')).password);
});
await test('gestor não redefine conta própria, privilegiada, alheia ou com outros vínculos', async () => {
  prepareTeamPasswordReset();
  await assert.rejects(() => administration.generateUserTemporaryPassword('uA', 'A'), /própria/);
  user('uB').platformRole = 'operator';
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'), /recuperação/);
  user('uB').platformRole = null;
  state.members[1].organizationId = 'B';
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'), /indisponível/);
  state.members.push({ id: 'secondB', organizationId: 'A', userId: 'uB', role: 'member' });
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'), /outros vínculos/);
  assert.equal(state.accounts.find(a => a.userId === 'uB').password, 'old');
  assert.equal(state.auditLogs.length, 0);
});
await test('reset de equipe respeita negação, módulo desabilitado e papel sem gestão', async () => {
  prepareTeamPasswordReset();
  state.members[0].permissionOverrides = { 'team.write': 'deny' };
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'));
  state.members[0].permissionOverrides = {};
  org('A').features.team = false;
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'));
  org('A').features.team = true; state.members[0].role = 'member';
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'));
  assert.equal(state.auditLogs.length, 0);
});
await test('reset da equipe revalida sessão e permissões após hash', async () => {
  prepareTeamPasswordReset();
  globalThis.__nvhubSecurity.afterPasswordHash = () => { state.members[0].permissionOverrides = { 'team.write': 'deny' }; };
  try { await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'), /gerenciar senhas/); }
  finally { delete globalThis.__nvhubSecurity.afterPasswordHash; }
  state.members[0].permissionOverrides = {};
  globalThis.__nvhubSecurity.afterPasswordHash = () => { state.sessions = state.sessions.filter(s => s.userId !== 'uA'); };
  try { await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'), /acesso mudou/); }
  finally { delete globalThis.__nvhubSecurity.afterPasswordHash; }
  assert.equal(state.accounts.find(a => a.userId === 'uB').password, 'old');
});
await test('falha de auditoria ou credencial ausente desfaz reset da equipe', async () => {
  prepareTeamPasswordReset(); state.failAudit = true;
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'));
  assert.equal(state.accounts.find(a => a.userId === 'uB').password, 'old');
  assert.equal(user('uB').mustChangePassword, false);
  assert.equal(state.sessions.some(s => s.userId === 'uB'), true);
  state.failAudit = false; state.accounts = state.accounts.filter(a => a.userId !== 'uB');
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'), /Conta de senha/);
  assert.equal(state.auditLogs.length, 0);
});
await test('diretório da equipe mostra restrições sem expor outros vínculos', async () => {
  prepareTeamPasswordReset();
  let directory = await administration.getTeamDirectory();
  assert.equal(directory.users.find(u => u.id === 'uB').passwordResetRestriction, null);
  state.members.push({ id: 'foreignB', organizationId: 'B', userId: 'uB', role: 'owner' });
  directory = await administration.getTeamDirectory();
  const target = directory.users.find(u => u.id === 'uB');
  assert.match(target.passwordResetRestriction, /outros vínculos/);
  assert.deepEqual(target.memberships.map(m => m.organizationId), ['A']);
  assert.equal('password' in target, false);
});
await test('geração administrativa mantém MFA e suporte do operador somente leitura', async () => {
  prepareTeamPasswordReset(); privilege();
  state.sessions[0].mfaVerified = false;
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB'), /segundo fator/);
  state.sessions[0].mfaVerified = true;
  await support.startCompanySupport('A');
  await assert.rejects(() => administration.generateUserTemporaryPassword('uB', 'A'), /somente leitura/);
  await support.stopCompanySupport();
  assert.ok((await administration.generateUserTemporaryPassword('uB')).password);
});
await test('diretório usa papel verificado para recuperação de operador', async () => {
  prepareTeamPasswordReset(); privilege('platform_admin');
  user('uB').platformRole = 'operator'; state.omitPlatformRoleFromAuthSession = true;
  assert.equal((await administration.getUserDirectory()).users.find(u => u.id === 'uB').passwordResetRestriction, null);
});
const taskInput = { title: 'Versão inicial', description: 'Anterior', priority: 'medium', clientId: 'cA' };
await test('duas edições da mesma tarefa preservam a primeira e exigem nova confirmação', async () => {
  const { id, version } = await tasks.createTask(taskInput, 'A');
  await assert.rejects(() => tasks.updateTask(undefined, { title: 'Ausente' }, version, 'A'));
  const results = await Promise.all([
    tasks.writeTask('A', { kind: 'update', id, version, data: { title: 'Título atual' } }),
    tasks.writeTask('A', { kind: 'update', id, version, data: { ...taskInput, description: 'Local' } }),
  ]);
  assert.equal(results.filter(r => r.success).length, 1);
  assert.equal(results.filter(r => r.conflict).length, 1);
  const current = await tasks.getTaskById(id);
  assert.equal(current.title, 'Título atual');
  assert.equal(current.description, 'Anterior');
  await assert.rejects(() => tasks.completeTask(id, version, 'A'), /atualizada/);
  await tasks.updateTask(id, { description: 'Local' }, current.version, 'A');
  assert.equal((await tasks.getTaskById(id)).title, 'Título atual');
});
await test('transições unificadas com data, evento único, falha de log e revogação', async () => {
  const { id } = await tasks.createTask(taskInput, 'A');
  await tasks.updateTask(id, { status: 'completed' }, 0, 'A');
  await tasks.completeTask(id, 1, 'A');
  assert(state.tasks.find(t => t.id === id).completedAt instanceof Date);
  state.failAudit = true;
  await assert.rejects(() => tasks.reopenTask(id, 1, 'A'));
  assert.equal(state.tasks.find(t => t.id === id).status, 'completed');
  state.failAudit = false;
  await tasks.reopenTask(id, 1, 'A');
  const row = state.tasks.find(t => t.id === id);
  assert.equal(row.completedAt, null);
  assert.equal(row.description, taskInput.description);
  state.members[0].role = 'viewer';
  await assert.rejects(() => tasks.updateTask(id, { title: 'Bloqueado' }, 2, 'A'));
  assert.equal(state.tasks.find(t => t.id === id).version, 2);
  assert.deepEqual(state.auditLogs.map(r => r.action), ['TASK_CREATED', 'TASK_COMPLETED', 'TASK_REOPENED']);
});
await test('duas empresas válidas, aba desatualizada não direciona gravações para outra empresa', async () => {
  state.members.push({ id: 'mAB', userId: 'uA', organizationId: 'B', role: 'admin', version: 0 });
  const { id } = await tasks.createTask(taskInput, 'A');
  state.sessions[0].activeOrganizationId = 'B';
  const snapshot = structuredClone(state.auditLogs);
  for (const request of [
    tasks.writeTask('A', { kind: 'create', intent: crypto.randomUUID(), data: { title: 'Local', priority: 'medium' } }),
    tasks.writeTask('A', { kind: 'update', id, version: 0, data: { title: 'Local' } }),
    clients.createClient(clientPayload, 'A'), clients.updateClient('cA', clientPayload, 'A'),
    publications.createRealPublication(publicationPayload, 'A'),
    publications.updatePublicationAction('pA', publicationPayload, 'A'),
    publications.regeneratePublicationApprovalLinkAction('pA', 'A', 1, date.toISOString()),
  ]) assert.match((await request).error, /empresa ativa/);
  await assert.rejects(() => tasks.createTask(taskInput, 'B'), /Cliente inválido/);
  await assert.rejects(() => tasks.createTask(taskInput));
  assert.deepEqual(state.auditLogs, snapshot);
  assert.equal(state.tasks.length, 2);
  assert.equal(state.clients.length, 2);
  state.sessions[0].activeOrganizationId = 'A';
  assert.equal((await clients.createClient(clientPayload, 'A')).success, true);
  assert.equal(state.clients.at(-1).organizationId, 'A');
});
for (const [field, changes] of Object.entries({
  legenda: { caption: 'Nova' }, canais: { channels: ['instagram','facebook'] },
  mídia: { imageUrl: 'https://example.invalid/b.png', images: ['https://example.invalid/b.png'] },
  carrossel: { images: [...publicationPayload.images, 'https://example.invalid/b.png'], postType: 'carousel' },
})) await test('revisão obsoleta após alterar ' + field, async () => {
  const initial = (await publications.createRealPublication(publicationPayload, 'A')).data;
  const changed = await publications.updatePublicationAction(initial.id, {
    ...publicationPayload, expectedVersion: initial.updatedAt, ...changes,
  }, 'A');
  assert.equal(changed.data.revision, 2);
  const link = changed.data.approvalToken;
  await denyResult(() => publications.approvePublicationByTokenAction(initial.approvalToken, 1));
  await denyResult(() => publications.approvePublicationByTokenAction(link, 1));
  await denyResult(() => publications.requestPublicationChangesByTokenAction(link, 'Antigo', 1));
  assert.equal(state.decisions.length, 0);
  assert.equal((await publications.approvePublicationByTokenAction(link, 2)).success, true);
  assert.equal(state.decisions[0].revision, 2);
});
await test('aprovação exige mídia estrutural e cliente disponível, ajustes continuam possíveis', async () => {
  const pub = state.publications[0];
  pub.imageUrl = null;
  await denyResult(() => publications.approvePublicationByTokenAction(pub.approvalToken, 1));
  state.clients[0].status = 'archived';
  assert.equal(await publications.readPublicApproval(pub.approvalToken), null);
  await denyResult(() => publications.requestPublicationChangesByTokenAction(pub.approvalToken, 'Bloqueado', 1));
  state.clients[0].status = 'active';
  assert.equal((await publications.requestPublicationChangesByTokenAction(pub.approvalToken, 'Sem imagem', 1)).success, true);
  assert.equal(state.decisions.length, 1);
});
await test('histórico público permanece restrito após renovar, editar, arquivar e restaurar', async () => {
  await denyResult(() => publications.createRealPublication({ ...publicationPayload, clientId: undefined }, 'A'));
  const old = state.publications[0].approvalToken;
  for (let i = 0; i < 2; i++) assert.equal((await publications.requestPublicationChangesByTokenAction(old, 'Ajuste', 1)).success, true);
  const renewed = await publications.regeneratePublicationApprovalLinkAction('pA', 'A', 1, date.toISOString());
  assert.equal(renewed.data.revision, 1);
  assert.equal(renewed.data.status, 'changes_requested');
  assert.equal(renewed.data.clientComments, 'Ajuste');
  await denyResult(() => publications.regeneratePublicationApprovalLinkAction('pA', 'A', 1, date.toISOString()));
  const edited = await publications.updatePublicationAction('pA', { ...publicationPayload, expectedVersion: renewed.data.updatedAt }, 'A');
  assert.equal(edited.data.revision, 2);
  assert.equal((await publications.archivePublication('pA', 'A')).success, true);
  const restored = await publications.restorePublication('pA', 'A');
  assert.equal(restored.data.revision, 3);
  assert.equal(restored.data.clientComments, undefined);
  const { rows } = await publications.getPublicationHistory('pA', 'A', 0, 'cA');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].authorId, null);
  assert.equal(rows[0].comment, 'Ajuste');
  assert.equal(rows[0].revision, 1);
  assert.equal((await publications.getPublicationHistory('pA', 'A', 0, 'cB')).rows.length, 0);
  assert.equal(await publications.getPublicationHistory('pA', 'B', 0), null);
  assert(!JSON.stringify(await publications.readPublicApproval(restored.data.approvalToken)).includes('Ajuste'));
  org('A').features.publications = false;
  assert.equal(await publications.getPublicationHistory('pA', 'A', 0), null);
});
console.log(`${passed} security fixture scenarios passed (no database).`);
console.error = originalConsoleError;
delete globalThis.__nvhubSecurity;
