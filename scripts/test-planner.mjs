import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../lib/planner.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
const { dateFromKey, dateKey, plannerDate, moveDate, weekDates, monthDates, plannerItems, isPlannerOverdue } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

assert.equal(dateKey(dateFromKey('2026-10-07')), '2026-10-07', 'A date-only deadline must not move to the previous day');
assert.equal(plannerDate('2026-10-07T00:00:00.000Z'), '2026-10-07');
assert.equal(plannerDate('2026-02-30'), '', 'Invalid dates belong in the undated queue');
assert.equal(plannerDate(''), '');
assert.equal(moveDate('2026-12-31', 1), '2027-01-01');
assert.equal(moveDate('2024-02-28', 1), '2024-02-29');
assert.deepEqual(weekDates('2026-10-11'), ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11']);
assert.equal(monthDates('2024-02-15').includes('2024-02-29'), true);
assert.equal(monthDates('2026-02-15').includes('2026-02-29'), false);
assert.equal(monthDates('2026-03-01').length, 42, 'Months spanning six weeks must remain complete');

const base = { organizationId: 'org', clientId: 'client', clientName: 'Cliente', responsibleUser: 'Pessoa', createdAt: '2026-10-01', priority: 'medium' };
const tasks = [
  { ...base, id: 'today', title: 'Prazo hoje', dueDate: '2026-10-07', status: 'pending' },
  { ...base, id: 'late', title: 'Prazo ontem', dueDate: '2026-10-06', status: 'in_progress' },
  { ...base, id: 'undated', title: 'Sem data', dueDate: '', status: 'pending' },
  { ...base, id: 'cancelled', title: 'Cancelada', dueDate: '2026-10-01', status: 'cancelled' },
  { ...base, id: 'archived', title: 'Arquivada', dueDate: '2026-10-01', status: 'archived' },
  { ...base, id: 'done', title: 'Concluída', dueDate: '2026-10-01', status: 'completed' },
];
const pub = { ...base, id: 'today', companyName: 'Cliente', caption: 'Publicação no mesmo dia', scheduledDate: '2026-10-07', status: 'approved', imageUrl: '', approvalLink: '' };
const items = plannerItems(tasks, [pub, { ...pub, id: 'posted', scheduledDate: '2026-10-01', status: 'posted' }, { ...pub, id: 'archived', archivedAt: '2026-10-02' }]);
assert.equal(items.length, 6, 'Archived and cancelled records must not pollute the planner');
assert.equal(new Set(items.map(item => item.id)).size, items.length, 'Task and publication IDs must not collide');
assert.equal(items.filter(item => item.date === '2026-10-07').length, 2, 'Both sources share the same operational day');
assert.deepEqual(items.filter(item => isPlannerOverdue(item, '2026-10-07')).map(item => item.id), ['task:late'], 'Today, posted, completed and undated activities are not overdue');
assert.equal(items.find(item => item.id === 'task:undated').date, '');
assert.equal(tasks[0].id, 'today', 'Presentation must not mutate source records');

async function dataModule(relativePath, imports = {}) {
  let source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  for (const [name, url] of Object.entries(imports)) source = source.replace(`'${name}'`, `'${url}'`);
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  return `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
}

const datesModule = await dataModule('../lib/civil-date.ts');
const { civilDate } = await import(datesModule);
const { nextTaskOccurrence, addTaskDays, operationalToday, parseTemplate, parseSchedule, taskDay } =
  await import(await dataModule('../lib/task-template-plan.ts', { './civil-date': datesModule }));
const occurrence = (start, cadence, reference, end) => nextTaskOccurrence(civilDate(start), cadence, civilDate(reference), end ? civilDate(end) : null);
assert.equal(taskDay(occurrence('2026-01-31', 'monthly', '2026-02-01')), '2026-02-28');
assert.equal(taskDay(occurrence('2026-01-31', 'monthly', '2026-03-01')), '2026-03-31');
assert.equal(taskDay(occurrence('2028-01-31', 'monthly', '2028-02-01')), '2028-02-29');
assert.equal(taskDay(occurrence('2026-10-07', 'weekly', '2026-10-08')), '2026-10-14');
assert.equal(taskDay(occurrence('2026-12-31', 'daily', '2027-01-01')), '2027-01-01');
assert.equal(occurrence('2026-10-07', 'weekly', '2026-10-08', '2026-10-13'), null);
assert.equal(taskDay(addTaskDays(civilDate('2026-12-31'), 2)), '2027-01-02');
assert.equal(taskDay(operationalToday(new Date('2026-12-02T02:00:00Z'))), '2026-12-01');
assert.throws(() => parseSchedule({ frequency: 'weekly', startDate: '2026-12-04', endDate: '2026-12-01' }), /igual ou posterior/);
const step = { title: ' Verificar ', description: '', assignedUserId: '', priority: 'high', offset: 5 };
assert.equal(parseTemplate({ name: ' Conferência ', steps: [step] }).steps[0].title, 'Verificar');
assert.throws(() => parseTemplate({ name: 'Conferência', steps: [{ ...step, offset: 91 }] }), /prazo/);
assert.throws(() => parseTemplate({ name: 'Conferência', steps: Array(21).fill(step) }), /etapas/);

console.log(`Planner checks passed (timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}).`);
