import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
function load(file, dependencies = {}) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const testModule = { exports: {} };
  vm.runInNewContext(outputText, {
    module: testModule, exports: testModule.exports, require: id => Object.hasOwn(dependencies, id) ? dependencies[id] : require(id),
  }, { filename: file });
  return testModule.exports;
}

const dates = load('lib/civil-date.ts');
const plan = load('lib/task-template-plan.ts', { './civil-date': dates });
const auth = { clientRead: true, tasksWrite: true };
const steps = [{ title: 'Briefing', description: 'Reunir material', assignedUserId: 'm1', priority: 'high', offset: 2 }];
const template = { id: 't1', organizationId: 'org1', serviceId: 's1', service: { name: 'Social Media' }, name: 'Início', steps, archivedAt: null };
const service = { id: 's1', organizationId: 'org1', archivedAt: null };
const client = { id: 'c1', organizationId: 'org1', status: 'active', archivedAt: null };
let linked = true;
let memberAvailable = true;
let failAudit = false;
let authenticated = true;
let workspace = 'org1';
const writes = { runs: [], tasks: [], audits: [], models: [] };

function matchesTemplate(where) {
  const link = where.service.is.clientLinks.some;
  return template.organizationId === where.organizationId && template.archivedAt === where.archivedAt
    && (!where.id || where.id === template.id) && linked && link.organizationId === client.organizationId
    && link.clientId === client.id && link.client.archivedAt === client.archivedAt
    && link.client.status.in.includes(client.status);
}

const db = {
  clientService: { findFirst: async () => linked ? { serviceId: 's1' } : null },
  taskTemplate: {
    findMany: async ({ where }) => matchesTemplate(where) ? [template] : [],
    findFirst: async ({ where }) => matchesTemplate(where) ? template : null,
    create: async ({ data }) => { writes.models.push(data); return { id: 'new' }; },
  },
  companyService: {
    findFirst: async ({ where }) => where.id === service.id && where.organizationId === service.organizationId
      && where.archivedAt === service.archivedAt ? service : null,
  },
  member: {
    findMany: async ({ where }) => where.organizationId === 'org1' && memberAvailable ? [{ userId: 'm1', user: { name: 'Ana' } }] : [],
    count: async ({ where }) => where.organizationId === 'org1' && memberAvailable ? 1 : 0,
  },
  client: {
    findFirst: async ({ where }) => where.id === client.id && where.organizationId === client.organizationId
      && where.archivedAt === client.archivedAt && client.status !== where.status.not ? client : null,
  },
  taskTemplateRun: {
    findMany: async ({ where }) => writes.runs.filter(run => run.organizationId === where.organizationId && run.key.startsWith(where.key.startsWith)),
    findUnique: async ({ where: { organizationId_key: key } }) => writes.runs.find(run => run.organizationId === key.organizationId && run.key === key.key) ?? null,
    createMany: async ({ data }) => {
      if (writes.runs.some(run => run.organizationId === data.organizationId && run.key === data.key)) return { count: 0 };
      writes.runs.push(data);
      return { count: 1 };
    },
  },
  task: {
    createManyAndReturn: async ({ data }) => {
      writes.tasks.push(...data);
      return data.map((_, index) => ({ id: `task-${index + 1}` }));
    },
  },
  auditLog: {
    createMany: async ({ data }) => { if (failAudit) throw new Error('audit unavailable'); writes.audits.push(...data); },
    create: async ({ data }) => { writes.audits.push(data); },
  },
};

const serviceActions = load('lib/task-template-service.ts', {
  './access-policy': {}, './organization-policy': {}, './action-errors': {}, './prisma': { default: db }, './transaction': {},
  './task-template-plan': plan,
});
const actions = load('app/tarefas/modelos/actions.ts', {
  '../../../lib/task-template-plan': plan, '../../../lib/task-template-service': serviceActions, '../../../lib/civil-date': dates,
  '../../../lib/action-errors': { actionError: error => error.message, logServerError: () => {} },
  '../../../lib/data-mode': { isDatabaseDataMode: true },
  '../../../lib/prisma': { default: db },
  '../../../lib/tenant': { getActiveOrganizationId: async () => workspace, getSession: async () => authenticated ? { user: { id: 'm1' } } : null },
  '../../../lib/authorization': {
    requireTenantFeature: async (_org, feature, write) => {
      if (!authenticated || feature === 'clients' && !auth.clientRead || feature === 'tasks' && write && !auth.tasksWrite) {
        throw new Error('Acesso negado.');
      }
      return { userId: 'm1' };
    },
    tenantAuditAction: action => action,
  },
  '../../../lib/transaction': {
    serializable: async operation => {
      const lengths = Object.entries(writes).map(([name, rows]) => [name, rows.length]);
      try { return await operation(db); }
      catch (error) { for (const [name, length] of lengths) writes[name].length = length; throw error; }
    },
  },
  '../../../lib/task-scheduler-config': {},
});

const read = (clientId = 'c1') => actions.getClientOnboardingModels('org1', clientId);
const initial = await read();
assert.equal(initial.ok, true);
assert.equal(initial.data.models[0].serviceName, 'Social Media');
assert.equal(initial.data.models[0].steps[0].responsible, 'Ana');
assert.equal(initial.data.models[0].generated, false);
assert.equal(writes.tasks.length, 0);
const input = { workspaceId: 'org1', clientId: 'c1', templateId: 't1', date: '2026-12-30', revision: initial.data.models[0].revision };
const generate = (override = {}) => actions.generateClientOnboarding({ ...input, ...override });
assert.equal((await read(null)).ok, false);
assert.equal((await read('other-client')).data.models.length, 0);
assert.equal((await generate({ clientId: 'other-client' })).ok, false);
workspace = 'org2';
assert.equal((await read()).ok, false);
assert.equal((await generate()).ok, false);
workspace = 'org1';
for (const permission of ['tasksWrite', 'clientRead']) {
  auth[permission] = false;
  assert.equal((await read()).ok, false);
  assert.equal((await generate()).ok, false);
  auth[permission] = true;
}
authenticated = false;
assert.equal((await read()).ok, false);
assert.equal((await generate()).ok, false);
authenticated = true;

client.status = 'inactive';
assert.equal((await read()).data.models.length, 0);
assert.equal((await generate()).ok, false);
client.status = 'onboarding';
linked = false;
assert.equal((await generate()).ok, false);
linked = true;
template.name = 'Alterado';
assert.match((await generate()).error, /O modelo mudou/);
template.name = 'Início';
assert.equal((await generate({ date: '2026-02-30' })).ok, false);
assert.equal((await generate({ overrides: [] })).ok, false);
assert.equal((await generate({ overrides: [{ ...steps[0], offset: -1 }] })).ok, false);
memberAvailable = false;
assert.equal((await read()).data.models[0].steps[0].unavailable, true);
assert.match((await generate()).error, /responsável indisponível/);
memberAvailable = true;
failAudit = true;
assert.equal((await generate()).ok, false);
assert.equal(writes.runs.length + writes.tasks.length, 0);
failAudit = false;
assert.equal((await generate()).data.count, 1);
assert.equal(writes.tasks[0].dueDate.toISOString(), '2027-01-01T00:00:00.000Z');
assert.equal(writes.tasks[0].assignedUserId, 'm1');
assert.equal(writes.tasks[0].clientId, 'c1');
assert.equal(writes.audits[0].target, 'task-1');
assert.equal((await generate()).data.repeated, true);
assert.equal(writes.tasks.length, 1);
assert.equal((await read()).data.models[0].generated, true);
const modelInput = { workspaceId: 'org1', name: 'Novo modelo', steps };
assert.equal((await actions.saveTaskTemplate({ ...modelInput, serviceId: 'serviço-externo' })).ok, false);
assert.equal((await actions.saveTaskTemplate({ ...modelInput, serviceId: 's1' })).ok, true);
assert.equal(writes.models[0].serviceId, 's1');
auth.clientRead = false;
assert.equal((await actions.saveTaskTemplate({ ...modelInput, serviceId: 's1' })).ok, false);
assert.equal((await actions.saveTaskTemplate(modelInput)).ok, true);

console.log('Onboarding: catálogo, escopo, permissões, prévia obsoleta, responsáveis, datas, rollback e geração única validados.');
