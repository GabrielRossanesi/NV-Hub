import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import ts from 'typescript';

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
    users: [{ id: 'uA', name: 'Pessoa A', email: 'a@example.invalid', mustChangePassword: false, platformRole: null }, { id: 'uB', name: 'Pessoa B', email: 'b@example.invalid', mustChangePassword: false, platformRole: null }],
    members: [{ id: 'mA', organizationId: 'A', userId: 'uA', role: 'member' }, { id: 'mB', organizationId: 'B', userId: 'uB', role: 'owner' }],
    clients: ['A', 'B'].map(org => ({ id: `c${org}`, organizationId: org, companyName: org, contactName: org, status: 'active', archivedAt: null, responsibleUser: null, createdAt: date })),
    tasks: [{ id: 'tB', organizationId: 'B', title: 'Privada', status: 'pending', priority: 'medium', createdAt: date }],
    publications: [{ id: 'pA', organizationId: 'A', clientId: 'cA', companyName: 'A', caption: 'Teste', approvalToken: token(), status: 'pending_approval', archivedAt: null, clientComments: null, createdAt: date }],
    sessions: [{ id: 'sA', userId: 'uA', activeOrganizationId: 'A', expiresAt: new Date(Date.now() + 3600000) }, { id: 'other', userId: 'uA', activeOrganizationId: 'A', expiresAt: new Date(Date.now() + 3600000) }],
    accounts: [{ userId: 'uA', providerId: 'credential', password: 'old' }],
    auditLogs: [], notes: [], failAudit: false, failReads: false, sessionUser: 'uA',
  });
}
const user = id => state.users.find(u => u.id === id);
const org = id => state.organizations.find(o => o.id === id);
function enrich(row, model) {
  if (!row) return null;
  if (model === 'members') return { ...row, user: user(row.userId), organization: org(row.organizationId) };
  if (model === 'users') return { ...row, memberships: state.members.filter(m => m.userId === row.id) };
  if (model === 'tasks') return { ...row, client: state.clients.find(c => c.id === row.clientId), assignedUser: user(row.assignedUserId), notes: [] };
  return { ...row, organization: org(row.organizationId) };
}
function matches(row, where = {}) {
  return Object.entries(where).every(([key, value]) => {
    if (value === undefined) return true;
    if (key === 'OR') return value.some(condition => matches(row, condition));
    if (key === 'organizationId_userId') return matches(row, value);
    if (key === 'user') return matches(user(row.userId), value);
    if (key === 'organization') return matches(org(row.organizationId), value);
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      if ('not' in value) return row[key] !== value.not;
      if ('gt' in value) return row[key] > value.gt;
      return matches(row[key], value);
    }
    return (row?.[key] ?? null) === value;
  });
}
const db = {};
for (const [model, collection] of Object.entries({ organization: 'organizations', user: 'users', member: 'members', client: 'clients', task: 'tasks', publication: 'publications', session: 'sessions', account: 'accounts', auditLog: 'auditLogs', taskNote: 'notes' })) {
  db[model] = {
    async findUnique({ where }) { return enrich((state[collection] || []).find(row => matches(row, where)), collection); },
    async findFirst({ where }) { return this.findUnique({ where }); },
    async findMany({ where } = {}) {
      if (state.failReads && collection === 'clients') throw Object.assign(new Error('SECRET_DATABASE_URL'), { code: 'P1001' });
      return (state[collection] || []).filter(row => matches(row, where)).map(row => enrich(row, collection));
    },
    async count({ where }) { return (state[collection] || []).filter(row => matches(row, where)).length; },
    async create({ data }) {
      if (collection === 'auditLogs' && state.failAudit) throw Object.assign(new Error('SECRET_DATABASE_URL'), { code: 'P2000' });
      const row = { id: `${model}-${(state[collection] || []).length}`, createdAt: new Date(), archivedAt: null, ...data };
      (state[collection] ||= []).push(row);
      return enrich(row, collection);
    },
    async update({ where, data }) {
      const row = (state[collection] || []).find(row => matches(row, where));
      if (!row) throw new Error('Missing test record');
      Object.assign(row, data);
      return enrich(row, collection);
    },
    async updateMany({ where, data }) {
      const rows = (state[collection] || []).filter(row => matches(row, where));
      rows.forEach(row => Object.assign(row, data));
      return { count: rows.length };
    },
    async deleteMany({ where }) {
      const before = state[collection].length;
      state[collection] = state[collection].filter(row => !matches(row, where));
      return { count: before - state[collection].length };
    },
  };
}
db.organizationFeature = { async findUnique({ where }) { return org(where.organizationId)?.features ?? null; } };
let queue = Promise.resolve();
db.$transaction = async operation => {
  let release;
  const previous = queue;
  queue = new Promise(resolve => { release = resolve; });
  await previous;
  const snapshot = structuredClone(state);
  try { return await operation(db); }
  catch (error) { Object.assign(state, snapshot); throw error; }
  finally { release(); }
};
globalThis.__nvhubSecurity = { db, state, getSession: async () => {
  if (!state.sessionUser) return null;
  return { user: user(state.sessionUser), session: { ...state.sessions.find(s => s.userId === state.sessionUser), expiresAt: new Date(Date.now() + 3600000) } };
} };
const asUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const mocks = new Map([
  [resolve('lib/prisma.ts'), 'export default globalThis.__nvhubSecurity.db;'],
  [resolve('lib/auth.ts'), 'export const auth = { api: { getSession: () => globalThis.__nvhubSecurity.getSession() } };'],
  [resolve('lib/performance.ts'), 'export const measureServerTiming = (_name, fn) => fn();'],
  [resolve('lib/rate-limit.ts'), 'export const checkRateLimit = () => ({ allowed: true }); export const getClientIp = async () => "synthetic";'],
  ['next/headers', 'export const headers = async () => new Headers();'],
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
    const url = await moduleUrl(dependency);
    outputText = outputText.replaceAll(`'${specifier}'`, JSON.stringify(url)).replaceAll(`"${specifier}"`, JSON.stringify(url));
  }
  const url = asUrl(outputText);
  cache.set(path, url);
  return url;
}
const load = async path => import(await moduleUrl(resolve(path)));
const clients = await load('app/clientes/actions.ts');
const tasks = await load('app/tarefas/actions.ts');
const publications = await load('app/publicacoes/actions.ts');
const tenant = await load('lib/tenant.ts');
const passwords = await load('app/primeiro-acesso/actions.ts');
const operator = await load('app/empresas/actions.ts');
const authRoute = await load('app/api/auth/[...better-auth]/route.ts');
const { serializable } = await load('lib/transaction.ts');
const isolation = await load('lib/demo-isolation.ts');
const { civilDate } = await load('lib/civil-date.ts');
const { effectiveDatabaseFeatures } = await load('lib/organization-policy.ts');
const clientPayload = { name: 'Contato sintético', companyName: 'Empresa sintética', commercialStatus: 'active' };
const publicationPayload = { clientId: 'cA', clientName: 'forjado', companyName: 'forjado', imageUrl: 'https://example.invalid/image.png', images: ['https://example.invalid/image.png'], postType: 'single_image', caption: 'Legenda', scheduledDate: '2026-10-08', responsibleUser: '', platform: 'instagram', channels: ['instagram'] };
let passed = 0;
async function test(name, fn) {
  reset();
  try { await fn(); passed++; console.log(`OK ${name}`); }
  catch (error) { console.error(`FAIL ${name}: ${error.message}`); process.exitCode = 1; }
}
const denyResult = async operation => { const result = await operation(); assert.equal(result.success, false); return result; };
for (const role of ['viewer', 'unrecognized']) await test(`${role}: todas as mutações operacionais recusadas`, async () => {
  state.members[0].role = role;
  state.tasks.push({ ...state.tasks[0], id: 'tA', organizationId: 'A' });
  for (const operation of [() => clients.createClient(clientPayload), () => clients.updateClient('cA', clientPayload), () => clients.archiveClient('cA'), () => clients.restoreClient('cA'), () => publications.createRealPublication(publicationPayload), () => publications.archivePublication('pA'), () => publications.restorePublication('pA'), () => publications.updatePublicationAction('pA', publicationPayload), () => publications.regeneratePublicationApprovalLinkAction('pA')]) await denyResult(operation);
  for (const operation of [() => tasks.createTask({ title: 'Tarefa', priority: 'medium' }), () => tasks.updateTask('tA', { title: 'Outra' }), () => tasks.completeTask('tA'), () => tasks.reopenTask('tA'), () => tasks.archiveTask('tA'), () => tasks.restoreTask('tA'), () => tasks.addTaskNote('tA', 'Nota')]) await assert.rejects(operation);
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
  const client = await clients.createClient({ ...clientPayload, responsibleUser: 'uA' });
  assert.equal(client.success, true); assert.equal(client.data.responsibleUser, 'Pessoa A');
  const task = await tasks.createTask({ title: 'Tarefa permitida', clientId: client.data.id, responsibleUser: 'uA', priority: 'medium', dueDate: '2026-10-08' });
  assert.equal(task.responsibleUser, 'Pessoa A');
  assert.equal((await tasks.completeTask(task.id)).status, 'completed');
  assert.equal((await tasks.archiveTask(task.id)).status, 'archived');
  assert.equal((await tasks.restoreTask(task.id)).status, 'pending');
  assert.equal((await tasks.addTaskNote(task.id, 'Nota permitida')).content, 'Nota permitida');
  assert.equal((await publications.createRealPublication({ ...publicationPayload, clientId: client.data.id, responsibleUser: 'uA' })).success, true);
  assert.equal(state.auditLogs.length, 7);
});
await test('sem sessão: não lê e não escreve', async () => { state.sessionUser = null; await assert.rejects(() => clients.getClients()); await denyResult(() => clients.createClient(clientPayload)); });
await test('sem vínculo: não lê e não escreve', async () => { state.members = state.members.filter(m => m.userId !== 'uA'); await assert.rejects(() => tenant.validateTenantAccess('A')); await denyResult(() => clients.createClient(clientPayload)); });
await test('organização suspensa bloqueia leitura e escrita', async () => { org('A').isActive = false; await assert.rejects(() => clients.getClients()); await denyResult(() => publications.createRealPublication(publicationPayload)); });
await test('operador simula apenas organização ativa e não ignora suspensão', async () => {
  user('uA').platformRole = 'operator'; state.members = state.members.filter(m => m.userId !== 'uA');
  assert.equal((await tenant.validateTenantAccess('A')).viaOperatorBypass, true);
  await assert.rejects(() => tenant.validateTenantAccess('B'));
  org('A').isActive = false; await assert.rejects(() => tenant.validateTenantAccess('A'));
});
await test('empresa A não associa publicação ao cliente B', async () => { await denyResult(() => publications.createRealPublication({ ...publicationPayload, clientId: 'cB' })); assert.equal(state.publications.length, 1); });
await test('empresa A não altera cliente ou tarefa B', async () => { await denyResult(() => clients.updateClient('cB', clientPayload)); await assert.rejects(() => tasks.updateTask('tB', { title: 'Ataque' })); assert.equal(state.tasks[0].title, 'Privada'); });
await test('leituras de clientes, tarefas e publicações excluem organização B', async () => {
  state.publications.push({ ...state.publications[0], id: 'pB', organizationId: 'B', clientId: 'cB' });
  assert.deepEqual((await clients.getClients()).map(client => client.id), ['cA']);
  assert.equal((await tasks.getTasks()).length, 0);
  assert.equal(await tasks.getTaskById('tB'), null);
  assert.deepEqual((await publications.getRealPublications()).map(publication => publication.id), ['pA']);
});
await test('IDs de publicação B não permitem editar, arquivar, restaurar ou renovar', async () => {
  state.publications.push({ ...state.publications[0], id: 'pB', organizationId: 'B', clientId: 'cB' });
  for (const operation of [() => publications.updatePublicationAction('pB', publicationPayload), () => publications.archivePublication('pB'), () => publications.restorePublication('pB'), () => publications.regeneratePublicationApprovalLinkAction('pB')]) await denyResult(operation);
  assert.equal(state.auditLogs.length, 0);
});
await test('organização ativa manipulada não concede acesso nem permite set-active alheio', async () => {
  const response = await authRoute.POST(new Request('https://example.invalid/api/auth/organization/set-active', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ organizationId: 'B' }) }));
  assert.equal(response.status, 403);
  state.sessions[0].activeOrganizationId = 'B';
  await assert.rejects(() => clients.getClients());
  await denyResult(() => clients.createClient(clientPayload));
});
await test('operador simulando não contorna features dos três módulos', async () => {
  user('uA').platformRole = 'operator'; state.members = state.members.filter(member => member.userId !== 'uA');
  org('A').features = { clients: false, tasks: false, publications: false };
  await denyResult(() => clients.createClient(clientPayload));
  await assert.rejects(() => tasks.createTask({ title: 'Tarefa', priority: 'medium' }));
  await denyResult(() => publications.createRealPublication(publicationPayload));
});
await test('responsáveis de outra organização são recusados', async () => {
  await denyResult(() => publications.createRealPublication({ ...publicationPayload, responsibleUser: 'uB' }));
  await denyResult(() => clients.createClient({ ...clientPayload, responsibleUser: 'uB' }));
  await assert.rejects(() => tasks.createTask({ title: 'Tarefa', priority: 'medium', responsibleUser: 'uB' }));
});
for (const feature of ['clients', 'tasks', 'publications']) await test(`feature ${feature}: bloqueia consulta, criação, arquivo e restauração`, async () => {
  org('A').features[feature] = false;
  if (feature === 'clients') { await assert.rejects(() => clients.getClients()); for (const fn of [() => clients.createClient(clientPayload), () => clients.updateClient('cA', clientPayload), () => clients.archiveClient('cA'), () => clients.restoreClient('cA')]) await denyResult(fn); }
  if (feature === 'tasks') for (const fn of [() => tasks.getTasks(), () => tasks.createTask({ title: 'T', priority: 'medium' }), () => tasks.updateTask('tB', {}), () => tasks.archiveTask('tB'), () => tasks.restoreTask('tB')]) await assert.rejects(fn);
  if (feature === 'publications') { await assert.rejects(() => publications.getRealPublications()); for (const fn of [() => publications.createRealPublication(publicationPayload), () => publications.archivePublication('pA'), () => publications.restorePublication('pA')]) await denyResult(fn); }
});
await test('feature ausente usa o padrão Starter também nas actions', async () => { org('A').planId = 'starter'; org('A').features = null; await denyResult(() => publications.createRealPublication(publicationPayload)); });
await test('criação canonicaliza o cliente e não inventa responsável', async () => {
  const result = await publications.createRealPublication(publicationPayload); assert.equal(result.success, true); assert.equal(result.data.companyName, 'A'); assert.equal(result.data.responsibleUser, ''); assert.equal(state.auditLogs.length, 1);
});
await test('link válido aprova sem login e registra autor externo', async () => {
  state.sessionUser = null; const value = state.publications[0].approvalToken;
  const dto = await publications.getPublicationByApprovalToken(value); assert.equal(dto.id, 'pA');
  for (const field of ['organization', 'organizationId', 'clientId', 'clientName', 'responsibleUser', 'archivedBy', 'imageFileName', 'imageSize', 'imageMimeType', 'userId', 'ipAddress']) assert.equal(field in dto, false, `DTO público não deve expor ${field}`);
  assert.equal((await publications.approvePublicationByTokenAction(value)).success, true); assert.equal(state.publications[0].status, 'approved'); assert.equal(state.auditLogs[0].userId, null);
});
for (const condition of ['expired', 'archived', 'suspended', 'disabled', 'invalid']) await test(`link ${condition} não consulta nem decide`, async () => {
  const pub = state.publications[0];
  if (condition === 'expired') pub.approvalToken = `approval_${(Date.now() - 25 * 3600000).toString(36)}_${'a'.repeat(48)}`;
  if (condition === 'archived') pub.archivedAt = new Date();
  if (condition === 'suspended') org('A').isActive = false;
  if (condition === 'disabled') org('A').features.publications = false;
  if (condition === 'invalid') pub.approvalToken = 'forged';
  assert.equal(await publications.getPublicationByApprovalToken(pub.approvalToken), null);
  await denyResult(() => publications.approvePublicationByTokenAction(pub.approvalToken)); assert.equal(state.auditLogs.length, 0);
});
await test('reenvio idêntico é idempotente; decisão oposta é recusada', async () => {
  const value = state.publications[0].approvalToken;
  assert.equal((await publications.requestPublicationChangesByTokenAction(value, 'Ajustar')).success, true);
  assert.equal((await publications.requestPublicationChangesByTokenAction(value, 'Ajustar')).success, true);
  await denyResult(() => publications.approvePublicationByTokenAction(value)); assert.equal(state.auditLogs.length, 1);
});
await test('duas decisões concorrentes produzem apenas uma decisão e um log', async () => {
  const value = state.publications[0].approvalToken;
  const results = await Promise.all([publications.approvePublicationByTokenAction(value), publications.requestPublicationChangesByTokenAction(value, 'Ajustar')]);
  assert.equal(results.filter(r => r.success).length, 1); assert.equal(state.auditLogs.length, 1);
});
await test('renovação revoga token anterior', async () => {
  const old = state.publications[0].approvalToken;
  assert.equal((await publications.regeneratePublicationApprovalLinkAction('pA')).success, true);
  assert.notEqual(state.publications[0].approvalToken, old); await denyResult(() => publications.approvePublicationByTokenAction(old));
});
await test('falha de auditoria desfaz decisão pública', async () => {
  state.failAudit = true; const result = await denyResult(() => publications.approvePublicationByTokenAction(state.publications[0].approvalToken));
  assert.equal(state.publications[0].status, 'pending_approval'); assert.equal(result.error.includes('SECRET'), false);
});
await test('falha de auditoria desfaz criação de cliente e tarefa', async () => {
  state.failAudit = true; await denyResult(() => clients.createClient(clientPayload)); assert.equal(state.clients.length, 2);
  await assert.rejects(() => tasks.createTask({ title: 'Tarefa', priority: 'medium' })); assert.equal(state.tasks.length, 1);
});
await test('erro de banco não vira lista vazia', async () => { state.failReads = true; await assert.rejects(() => clients.getClients(), /carregar/); });
await test('primeira senha bloqueia chamadas diretas e administração', async () => { user('uA').mustChangePassword = true; user('uA').platformRole = 'operator'; await denyResult(() => clients.createClient(clientPayload)); await assert.rejects(() => operator.getRealOrganizations()); });
await test('provisionamento de empresa exige primeira senha no payload do novo usuário', async () => {
  user('uA').platformRole = 'operator';
  const result = await operator.createRealOrganization({ name: 'Homologação sintética', slug: 'sintetica', planId: 'pro', isActive: true, features: org('A').features }, { name: 'Novo owner', email: 'owner@example.invalid', passwordRaw: 'Senha123!', role: 'owner' });
  assert.equal(user(result.userId).mustChangePassword, true);
});
await test('provisionamento de usuário exige primeira senha mesmo com opt-out antigo', async () => {
  user('uA').platformRole = 'operator';
  const result = await operator.createOrganizationUser('A', { name: 'Novo membro', email: 'novo@example.invalid', passwordRaw: 'Senha123!', role: 'member', mustChange: false });
  assert.equal(user(result.userId).mustChangePassword, true);
});
await test('troca inicial revoga outras sessões e libera operação', async () => {
  user('uA').mustChangePassword = true; assert.equal((await passwords.changeFirstPasswordAction('Senha123!', 'Senha123!')).success, true);
  assert.equal(user('uA').mustChangePassword, false); assert.deepEqual(state.sessions.map(s => s.id), ['sA']); assert.equal(state.auditLogs.length, 1);
});
await test('primeira senha concorrente aceita apenas uma troca e um log', async () => {
  user('uA').mustChangePassword = true;
  const results = await Promise.allSettled([
    passwords.changeFirstPasswordAction('SenhaA123!', 'SenhaA123!'),
    passwords.changeFirstPasswordAction('SenhaB123!', 'SenhaB123!'),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(state.auditLogs.filter(log => log.action === 'USER_FIRST_PASSWORD_CHANGED').length, 1);
});
await test('primeira senha recusa sessão revogada durante o hash', async () => {
  user('uA').mustChangePassword = true;
  globalThis.__nvhubSecurity.afterPasswordHash = () => {
    state.sessions = state.sessions.filter(session => session.id !== 'sA');
  };
  try { await assert.rejects(() => passwords.changeFirstPasswordAction('Senha123!', 'Senha123!'), /revogada/); }
  finally { delete globalThis.__nvhubSecurity.afterPasswordHash; }
  assert.equal(user('uA').mustChangePassword, true);
  assert.equal(state.accounts[0].password, 'old');
  assert.equal(state.auditLogs.length, 0);
});
await test('primeira senha recusa sessão expirada mesmo com sessão em cache', async () => {
  user('uA').mustChangePassword = true;
  state.sessions[0].expiresAt = new Date(Date.now() - 1000);
  await assert.rejects(() => passwords.changeFirstPasswordAction('Senha123!', 'Senha123!'), /expirada/);
  assert.equal(user('uA').mustChangePassword, true);
  assert.equal(state.accounts[0].password, 'old');
});
await test('falha de auditoria desfaz senha, flag e revogação das sessões', async () => {
  user('uA').mustChangePassword = true; state.failAudit = true;
  await assert.rejects(() => passwords.changeFirstPasswordAction('Senha123!', 'Senha123!'));
  assert.equal(user('uA').mustChangePassword, true);
  assert.equal(state.accounts[0].password, 'old');
  assert.equal(state.sessions.length, 2);
  assert.equal(state.auditLogs.length, 0);
});
await test('reset administrativo exige nova troca e revoga todas as sessões', async () => {
  user('uA').platformRole = 'operator'; await operator.resetOrganizationUserPassword('uA', 'Senha123!', false);
  assert.equal(user('uA').mustChangePassword, true); assert.equal(state.sessions.length, 0);
});
await test('restaurar cliente respeita limite existente', async () => {
  org('A').planId = 'starter'; state.clients[0].status = 'archived'; state.clients[0].archivedAt = date;
  state.clients.push(...[1, 2, 3].map(n => ({ id: `limit${n}`, organizationId: 'A', status: 'active' })));
  await denyResult(() => clients.restoreClient('cA')); assert.equal(state.clients[0].status, 'archived');
});
await test('store no modo real elimina dados e recusa sucesso fictício', async () => {
  let saved = false;
  const result = isolation.isolateDemoStore({ clients: [{ id: 'fake' }], publications: [{ id: 'fake' }], financialEntries: [{ amount: 25000 }], currentUser: { name: 'Ana Silva' }, save: () => { saved = true; }, toggleSidebar: () => 'ok' });
  assert.deepEqual(result.clients, []); assert.deepEqual(result.publications, []); assert.deepEqual(result.financialEntries, []); assert.equal(result.currentUser.name, ''); assert.throws(() => result.save()); assert.equal(saved, false); assert.equal(result.toggleSidebar(), 'ok');
});
await test('contexto efetivo não anuncia módulos sem persistência', async () => { const flags = effectiveDatabaseFeatures({ clients: true, tasks: true, publications: true, financial: true, proposals: true }); assert.equal(flags.financial, false); assert.equal(flags.proposals, false); assert.equal(flags.tasks, true); });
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
  const results = await Promise.all([publications.approvePublicationByTokenAction(value), publications.approvePublicationByTokenAction(value)]);
  assert.equal(results.every(result => result.success), true); assert.equal(state.auditLogs.length, 1);
});
await test('arquivar e restaurar revoga link antigo', async () => {
  const value = state.publications[0].approvalToken;
  assert.equal((await publications.archivePublication('pA')).success, true);
  await denyResult(() => publications.approvePublicationByTokenAction(value));
  assert.equal((await publications.restorePublication('pA')).success, true);
  assert.notEqual(state.publications[0].approvalToken, value);
  await denyResult(() => publications.approvePublicationByTokenAction(value));
});
await test('edição revoga aprovação do conteúdo anterior', async () => {
  const value = state.publications[0].approvalToken;
  assert.equal((await publications.updatePublicationAction('pA', publicationPayload)).success, true);
  await denyResult(() => publications.approvePublicationByTokenAction(value));
});
await test('última vaga do plano não permite duas criações concorrentes', async () => {
  org('A').planId = 'starter'; state.clients.push({ id: 'last', organizationId: 'A', status: 'active' });
  const results = await Promise.all([clients.createClient(clientPayload), clients.createClient(clientPayload)]);
  assert.equal(results.filter(result => result.success).length, 1);
  assert.equal(state.clients.filter(client => client.organizationId === 'A').length, 3);
});
await test('datas e enums manipulados são recusados no servidor', async () => {
  await assert.rejects(() => tasks.createTask({ title: 'Tarefa', priority: 'root' }));
  await assert.rejects(() => tasks.createTask({ title: 'Tarefa', priority: 'medium', dueDate: '2026-02-30' }));
  await denyResult(() => clients.createClient({ ...clientPayload, commercialStatus: 'root' }));
  await denyResult(() => publications.createRealPublication({ ...publicationPayload, scheduledDate: '' }));
});
await test('upload incompatível e payload excessivo são recusados', async () => {
  const singleUpload = { ...publicationPayload, imageUrl: 'data:image/png;base64,' + Buffer.alloc(500 * 1024).toString('base64'), images: [] };
  assert.ok(Buffer.byteLength(JSON.stringify(singleUpload)) < 1024 * 1024, 'Upload anunciado deve caber na Server Action de 1 MB');
  await denyResult(() => publications.createRealPublication({ ...publicationPayload, imageUrl: 'data:image/svg+xml;base64,PHN2Zz4=', images: [] }));
  await denyResult(() => publications.createRealPublication({ ...publicationPayload, imageUrl: 'data:image/png;base64,' + 'a'.repeat(800000), images: [] }));
});
await test('conflito P2034 é repetido com limite', async () => {
  const transaction = db.$transaction; let attempts = 0;
  db.$transaction = async (...args) => { if (++attempts < 3) throw Object.assign(new Error('serialization'), { code: 'P2034' }); return transaction(...args); };
  try { assert.equal(await serializable(async () => 'ok'), 'ok'); assert.equal(attempts, 3); }
  finally { db.$transaction = transaction; }
});
await test('sem conta credential não libera primeira senha', async () => {
  user('uA').mustChangePassword = true; state.accounts = [];
  await assert.rejects(() => passwords.changeFirstPasswordAction('Senha123!', 'Senha123!'));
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
console.log(`${passed} security fixture scenarios passed (no database).`);
console.error = originalConsoleError;
delete globalThis.__nvhubSecurity;
