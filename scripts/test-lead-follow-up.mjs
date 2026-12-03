import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
function load(file, dependencies = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const entry = { exports: {} };
  vm.runInNewContext(outputText, {
    module: entry, exports: entry.exports, Date, require: key => Object.hasOwn(dependencies, key) ? dependencies[key] : require(key),
  }, { filename: file });
  return entry.exports;
}

const forms = load('lib/lead-follow-up.ts', { './civil-date': load('lib/civil-date.ts') });
const data = load('lib/lead-follow-up-data.ts', {
  './lead-follow-up': forms, './task-template-plan': { taskDay: date => date.toISOString().slice(0, 10) },
});
const requestId = '11111111-2222-4333-8444-555555555555';
const contactRequest = 'a1111111-2222-4333-8444-555555555555';
const update = { requestId, version: 0, status: 'qualified', assignedUserId: 'team-a', nextAction: ' Retornar ', nextActionDate: '2026-12-03' };
assert.equal(forms.parseLeadUpdate(update).nextAction, 'Retornar');
assert.equal(forms.parseLeadUpdate({ ...update, status: 'won' }).nextActionDate, null);
assert.equal(forms.parseLeadUpdate({ ...update, status: 'lost' }).nextAction, null);
assert.throws(() => forms.parseLeadUpdate({ ...update, nextActionDate: '' }), /ação e a data/);
assert.throws(() => forms.parseLeadUpdate({ ...update, nextActionDate: '2026-02-30' }), /Data inválida/);
assert.throws(() => forms.parseLeadUpdate({ ...update, status: '__proto__' }), /etapa válida/);
assert.throws(() => forms.parseLeadContact({ channel: 'email', detail: ' ' }), /Descreva/);
assert.throws(() => forms.parseLeadContact({ channel: 'fax', detail: 'Feito' }), /canal/);

const scope = { organizationId: 'org-a', leadId: 'lead-a', userId: 'actor-a', actorName: 'Pessoa QA' };
let lead = { version: 0, status: 'new', assignedUserId: null, nextActionDate: null, nextAction: null };
const events = [];
const audit = [];
const tx = {
  capturedLead: {
    findFirst: async ({ where }) => where.id === 'lead-a' && where.organizationId === 'org-a' && where.client.archivedAt === null ? lead : null,
    updateMany: async ({ where, data }) => {
      assert.equal(where.organizationId, 'org-a');
      if (where.version !== lead.version) return { count: 0 };
      lead = { ...lead, ...data, version: lead.version + data.version.increment };
      return { count: 1 };
    },
  },
  member: { findFirst: async ({ where }) => where.userId === 'team-a' && where.organizationId === 'org-a' ? { user: { name: 'Pessoa A' } } : null },
  leadActivity: {
    findFirst: async ({ where }) => events.find(event => event.id === where.id && event.leadId === where.leadId && event.organizationId === where.organizationId && event.kind === where.kind),
    create: async ({ data }) => { events.push(data); },
  },
  auditLog: { create: async ({ data }) => { audit.push(data); } },
};
const change = input => ({ kind: 'update', input });
await assert.rejects(() => data.saveLeadChange(tx, { ...scope, organizationId: 'other-org' }, change(update)), /indisponível/);
await assert.rejects(() => data.saveLeadChange(tx, scope, change({ ...update, assignedUserId: 'other-team' })), /responsável ativo/);
await data.saveLeadChange(tx, scope, change(update));
assert.equal(lead.version, 1);
assert.equal(lead.status, 'qualified');
assert.equal(lead.assignedUserId, 'team-a');
assert.match(events[0].detail, /03\/12\/2026/);
assert.equal(audit[0].target, 'lead-a');
await data.saveLeadChange(tx, scope, change(update));
assert.equal(events.length, 1);
assert.equal(audit.length, 1);
await assert.rejects(() => data.saveLeadChange(tx, scope, change({ ...update, requestId: contactRequest })), /outra janela/);
const contact = { kind: 'contact', input: { version: 1, requestId: contactRequest, channel: 'phone', detail: 'Ligação registrada' } };
await data.saveLeadChange(tx, scope, contact);
await data.saveLeadChange(tx, scope, contact);
assert.equal(lead.version, 2);
assert(lead.lastContactAt instanceof Date);
assert.equal(events.length, 2);
assert.equal(events[1].channel, 'phone');
assert.equal(events[1].detail, 'Ligação registrada');
assert.equal(audit[1].action, 'CAPTURED_LEAD_CONTACT_REGISTERED');
await data.saveLeadChange(tx, scope, change({ ...update, requestId: 'b1111111-2222-4333-8444-555555555555', version: 2, status: 'lost' }));
assert.equal(lead.nextAction, null);
assert.equal(lead.nextActionDate, null);
console.log('Lead follow-up checks passed: validation, tenant and assignee boundaries, version conflicts, retry, contacts and closing.');
