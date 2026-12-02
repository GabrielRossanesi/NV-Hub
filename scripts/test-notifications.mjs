import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Exercise the real notification coordinator with deterministic time and Sonner I/O.
const timers = new Map();
let clock = 0, sequence = 0, toasts = [];
globalThis.window = {
  setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { at: clock + delay, callback }); return id; },
  clearTimeout(id) { timers.delete(id); },
};
function advance(ms) {
  clock += ms;
  for (const [id, timer] of timers) if (timer.at <= clock) { timers.delete(id); timer.callback(); }
}
const toast = Object.fromEntries(['success', 'info', 'warning', 'error', 'loading'].map(kind => [kind, (title, options) => {
  const id = options.id ?? ++sequence;
  toasts.push({ ...options, id, title, kind }); return id;
}]));
toast.getToasts = () => [...toasts];
toast.dismiss = id => { toasts = toasts.filter(item => item.id !== id); };
globalThis.__notificationToast = toast;
const source = await readFile('lib/notifications.ts', 'utf8');
const { outputText } = ts.transpileModule(source.replace("import { toast } from 'sonner';", 'const toast = globalThis.__notificationToast;'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { notify, notificationMessage, registerNotificationDialog } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
let passed = 0;
function test(name, operation) {
  toasts = []; timers.clear(); clock = 0;
  operation(); passed++; console.log(`OK ${name}`);
}
test('fast save never flashes a loader', () => {
  const finish = notify.saving(); advance(199); assert.equal(toasts.length, 0);
  finish(); advance(1000); assert.equal(toasts.length, 0);
});
for (const outcome of ['success', 'error']) test(`visible loader is dismissed after delayed ${outcome}`, () => {
  const finish = notify.saving(); advance(200);
  assert.equal(toasts[0].kind, 'loading'); assert.equal(toasts[0].dismissible, false);
  try { notify[outcome]('Resultado da operação'); } finally { finish(); }
  assert.equal(toasts.length, 1); assert.equal(toasts[0].kind, outcome);
});
test('duplicate messages and bursts stay bounded', () => {
  notify.success('Uma'); notify.success('Uma'); assert.equal(toasts.length, 1);
  for (const title of ['Duas', 'Três', 'Quatro']) notify.info(title);
  assert.equal(toasts.length, 3); assert.equal(toasts.some(item => item.title === 'Uma'), false);
});
test('dialog error is local; closing removes errors and delayed loaders', () => {
  const close = registerNotificationDialog('dialog');
  notify.error('Confira o campo'); assert.equal(toasts[0].toasterId, 'dialog');
  const finish = notify.saving(); close(); advance(300); finish(); assert.equal(toasts.length, 0);
  notify.error('Erro fora da janela'); assert.equal(toasts[0].toasterId, undefined);
});
test('closing a nested dialog restores its parent scope', () => {
  const parent = registerNotificationDialog('parent'); const child = registerNotificationDialog('child');
  notify.error('Filho'); assert.equal(toasts[0].toasterId, 'child'); child();
  notify.error('Pai'); assert.equal(toasts[0].toasterId, 'parent'); parent(); assert.equal(toasts.length, 0);
});
test('technical error text is replaced; actionable validation survives', () => {
  for (const message of ['Minified React error #441', 'PrismaClientInitializationError', 'postgresql://private@host/db']) assert.equal(notificationMessage(message), 'Não foi possível concluir. Tente novamente.');
  assert.equal(notificationMessage(new Error('Recarregue antes de salvar.')), 'Recarregue antes de salvar.');
});
console.log(`${passed} notification scenarios passed (no browser or network).`);
