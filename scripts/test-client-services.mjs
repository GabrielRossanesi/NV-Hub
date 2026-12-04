import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);

function load(file, imports = {}) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const testModule = { exports: {} };
  vm.runInNewContext(outputText, {
    module: testModule, exports: testModule.exports, require: key => Object.hasOwn(imports, key) ? imports[key] : require(key),
  }, { filename: file });
  return testModule.exports;
}

const types = load('lib/company-services.ts');
const policy = load('lib/access-policy.ts');
const organizations = ['org-a', 'org-b'];
const clients = [
  { id: 'client-a', organizationId: organizations[0], status: 'active' },
  { id: 'client-b', organizationId: organizations[1], status: 'active' },
  { id: 'onboarding-a', organizationId: organizations[0], status: 'onboarding' },
  { id: 'archived-a', organizationId: organizations[0], status: 'archived' },
];
const services = [];
const links = [];
const audit = [];
let activeOrganization = organizations[0];
let member = { role: 'owner', userId: 'actor' };

function insertService(data) {
  if (services.some(service => service.organizationId === data.organizationId && service.nameKey === data.nameKey)) {
    throw Object.assign(new Error('Duplicate value'), { code: 'P2002' });
  }
  const service = { id: `service-${services.length + 1}`, archivedAt: null, ...data };
  services.push(service);
  return service;
}

const db = {
  companyService: {
    findMany: async ({ where }) => services.filter(service =>
      service.organizationId === where.organizationId && (where.archivedAt !== null || !service.archivedAt)),
    create: async ({ data }) => insertService(data),
    createMany: async ({ data, skipDuplicates }) => {
      assert.equal(skipDuplicates, true);
      const missing = data.filter(row => !services.some(service => service.organizationId === row.organizationId && service.nameKey === row.nameKey));
      missing.forEach(insertService);
      return { count: missing.length };
    },
    updateMany: async ({ where, data }) => {
      const service = services.find(item => item.organizationId === where.organizationId && item.id === where.id);
      if (!service) return { count: 0 };
      Object.assign(service, data);
      return { count: 1 };
    },
  },
  client: {
    findFirst: async ({ where }) => {
      const client = clients.find(row => row.organizationId === where.organizationId && row.id === where.id && row.status !== where.status.not);
      if (!client) return null;
      return {
        status: client.status,
        contractedServices: links.filter(link => link.organizationId === where.organizationId && link.clientId === where.id)
          .map(link => ({ service: services.find(service => service.id === link.serviceId) })),
      };
    },
  },
  clientService: {
    createMany: async ({ data }) => { links.push(...data); },
    deleteMany: async ({ where }) => {
      const retained = links.filter(link => link.organizationId !== where.organizationId || link.clientId !== where.clientId || !where.serviceId.in.includes(link.serviceId));
      links.splice(0, links.length, ...retained);
    },
  },
  auditLog: { create: async ({ data }) => { audit.push(data); } },
};

const actions = load('app/clientes/service-actions.ts', {
  '../../lib/access-policy': policy,
  '../../lib/action-errors': { actionError: error => error.message, logServerError: () => {} },
  '../../lib/authorization': {
    requireTenantFeature: async (_org, feature, write = false) => {
      assert.equal(feature, 'clients');
      if (!policy.permissionDecision(member.role, `clients.${write ? 'write' : 'read'}`, member.permissionOverrides).allowed) throw new Error('Acesso negado');
      return member;
    },
    tenantAuditAction: action => action,
  },
  '../../lib/company-services': types,
  '../../lib/data-mode': { isDatabaseDataMode: true },
  '../../lib/prisma': { default: db },
  '../../lib/tenant': { getActiveOrganizationId: async () => activeOrganization, validateTenantAccess: async () => member },
  '../../lib/transaction': { serializable: async operation => operation(db) },
});

const [orgA, orgB] = organizations;
const catalog = (change, org = orgA) => actions.changeCompanyServices(org, change);
const profile = (id = 'client-a', org = orgA) => actions.getClientServices(org, id);
const save = (selected, previous, id = 'client-a', org = orgA) => actions.saveClientServices(org, id, selected, previous);
const ids = items => Array.from(items, item => item.id);

assert.equal((await actions.getCompanyServices(orgA)).services.length, 0);
assert.equal((await catalog({ type: 'suggestions' }, orgB)).success, false);
assert.equal((await catalog({ type: 'suggestions' })).services.length, 5);
assert.equal((await catalog({ type: 'suggestions' })).services.length, 5);
assert.equal(audit.length, 1);
assert.match((await catalog({ type: 'save', name: '  SOCIAL   MEDIA  ' })).error, /Já existe/);
assert.match((await catalog({ type: 'save', name: ' ' })).error, /2 a 100/);
const [social, web] = services.map(service => service.id);
assert.deepEqual(ids((await profile()).data.assigned), []);
assert.equal((await profile('onboarding-a')).data.canManage, false);
assert.equal((await profile('archived-a')).success, false);
assert.match((await save([social], [], 'onboarding-a')).error, /Ative o cliente/);
assert.equal((await save([social], [], 'client-b')).success, false);
assert.deepEqual(ids((await save([social, social], [])).data.assigned), [social]);
assert.equal(audit.at(-1).action, 'CLIENT_SERVICES_UPDATED');
assert.equal(audit.at(-1).organizationId, orgA);
const afterFirstSave = audit.length;
assert.equal((await save([social], [])).success, true);
assert.equal(audit.length, afterFirstSave);
assert.match((await save([web], [])).error, /mudaram/);
assert.deepEqual(ids((await profile()).data.assigned), [social]);
await catalog({ type: 'save', id: social, name: '  Gestão de redes sociais  ' });
assert.equal((await profile()).data.assigned[0].name, 'Gestão de redes sociais');
await catalog({ type: 'availability', id: social, active: false });
assert.equal((await profile()).data.assigned[0].active, false);
assert.equal(ids((await profile()).data.available).includes(social), false);
assert.equal((await save([social, web], [social])).success, true);
assert.deepEqual(ids((await save([web], [web, social])).data.assigned), [web]);
assert.match((await save([web, social], [web])).error, /deixou de estar disponível/);
await catalog({ type: 'availability', id: social, active: true });
assert.equal((await save([web, social], [web])).success, true);

member = { role: 'viewer', userId: 'actor', permissionOverrides: { 'clients.read': 'allow' } };
assert.equal((await profile()).data.canManage, false);
assert.equal((await profile()).data.available.length, 0);
assert.equal((await save([], [social, web])).success, false);
assert.equal((await catalog({ type: 'suggestions' })).success, false);
member = { role: 'owner', userId: 'actor' };
activeOrganization = orgB;
assert.equal((await profile()).success, false);
assert.equal((await profile('client-b', orgB)).data.available.length, 0);
assert.equal((await catalog({ type: 'suggestions' }, orgB)).services.length, 5);
assert.equal((await catalog({ type: 'availability', id: social, active: false }, orgB)).success, false);
assert.equal((await save([web], [], 'client-b', orgB)).success, false);
assert.equal(links.every(link => link.organizationId === orgA && link.clientId === 'client-a'), true);

console.log('Client services checks passed: catalog, permissions, status, tenant isolation, and conflict-safe assignments.');
