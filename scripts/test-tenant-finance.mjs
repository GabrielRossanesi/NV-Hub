import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
function load(file, dependencies = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const mod = { exports: {} };
  vm.runInNewContext(outputText, { module: mod, exports: mod.exports, Date, Intl, URLSearchParams,
    require: key => Object.hasOwn(dependencies, key) ? dependencies[key] : require(key),
  }, { filename: file });
  return mod.exports;
}
const civil = load('lib/civil-date.ts');
const plan = load('lib/task-template-plan.ts', { './civil-date': civil });
const finance = load('lib/tenant-finance.ts', { './civil-date': civil, './task-template-plan': plan });
const policy = load('lib/access-policy.ts');

assert.equal(finance.financeCents('1.234,56'), 123456);
assert.equal(finance.financeCents('1234.56'), 123456);
assert.equal(finance.financeCents('0,01'), 1);
assert.equal(finance.financeCents('21.474.836,47'), 2147483647);
for (const invalid of ['', '-15', '0,00', '10,123', '1e3', '21.474.836,48']) assert.throws(() => finance.financeCents(invalid));
assert.throws(() => finance.financeDate('2026-02-29'));
assert.equal(finance.financePeriod('2026-12').end.toISOString().slice(0, 10), '2027-01-01');
const split = finance.monthlyTitles(10000, finance.financeDate('2028-01-31'), 3, 'split');
assert.deepEqual(Array.from(split, row => row.amountCents), [3334, 3333, 3333]);
assert.deepEqual(Array.from(split, row => plan.taskDay(row.dueDate)), ['2028-01-31', '2028-02-29', '2028-03-31']);
assert.deepEqual(Array.from(finance.monthlyTitles(75, finance.financeDate('2026-01-10'), 3, 'repeat'), row => row.amountCents), [75, 75, 75]);
assert.throws(() => finance.monthlyTitles(1, finance.financeDate('2026-12-01'), 2, 'split'));
assert.throws(() => finance.monthlyTitles(100, finance.financeDate('2100-12-01'), 2, 'repeat'));
const entry = { dueDate: '2026-12-02', amountCents: 100, settledCents: 30, cancelledAt: null };
assert.equal(finance.financeStatus(entry, '2026-12-02').payment, 'partial');
assert.equal(finance.financeStatus(entry, '2026-12-03').label, 'Parcial · Vencido');
assert.equal(finance.financeStatus({ ...entry, settledCents: 100 }, '2026-12-03').payment, 'settled');
assert.equal(finance.financeStatus({ ...entry, cancelledAt: new Date() }, '2026-12-03').payment, 'cancelled');
assert.equal(finance.financeFilters({ mes: '2026-13' }, '2026-12-02').month, '2026-12');
assert.equal(finance.financeFilters({ mes: 'todos', situacao: 'overdue', tipo: 'receivable' }, '2026-12-02').due, 'overdue');
const combined = finance.financeFilters({ situacao: 'partial', vencimento: 'overdue' }, '2026-12-03');
assert.equal(combined.status, 'partial');
assert.equal(finance.financeParams(combined).get('vencimento'), 'overdue');
assert.equal(finance.financeStatus({ ...entry, settledCents: 100 }, '2026-12-03').overdue, false);
assert.match(finance.financeCsv(['Título'], [['=1+1'], ['  +SUM(1)'], ['-42,15'], ['A " B']]), /"\x27=1\+1"\r\n"\x27  \+SUM\(1\)"\r\n"-42,15"\r\n"A "" B"/);

assert(policy.permissionDecision('owner', 'financial.write').allowed);
assert(policy.permissionDecision('admin', 'financial.read').allowed);
assert(!policy.permissionDecision('member', 'financial.read').allowed);
assert(policy.permissionDecision('member', 'financial.read', { 'financial.read': 'allow' }).allowed);
assert(!policy.permissionDecision('member', 'financial.write', { 'financial.read': 'allow' }).allowed);
assert(!policy.permissionDecision('viewer', 'financial.write', { 'financial.write': 'allow' }).allowed);
assert(policy.permissionDecision('viewer', 'financial.write', { 'financial.read': 'allow', 'financial.write': 'allow' }).allowed);
assert(!policy.permissionDecision('owner', 'financial.write', {}, false).allowed);
console.log('Finance checks passed: cents, calendar, installments, periods, status, spreadsheet safety and access.');
