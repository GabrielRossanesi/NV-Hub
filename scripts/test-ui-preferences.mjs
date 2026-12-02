import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

// Exercise the real provider against a pending server action, without a database.
const source = await readFile(new URL('../hooks/useAccountPreferences.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
});
const initial = { theme: 'dark', sidebarCollapsed: false, density: 'comfortable', home: '/dashboard' };
function fixture() {
  let resolveSave;
  let requests = 0;
  const state = { theme: 'dark', sidebarCollapsed: false, dataset: {} };
  const storage = new Map();
  const dependencies = {
    react: {
      createContext: () => ({ Provider: 'Provider' }),
      useState: value => [value, () => {}],
      useRef: value => ({ current: value }),
      useEffect: () => {},
      useContext: () => null,
    },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    '../components/ui/theme-provider': { useTheme: () => ({ setTheme: theme => { state.theme = theme; storage.set('hub-theme', theme); } }) },
    '../lib/store': { useStore: { setState: patch => Object.assign(state, patch) } },
    '../lib/account-preferences': { defaultPreferences: initial },
    '../app/perfil/actions': { savePersonalPreferences: () => { requests++; return new Promise(resolve => { resolveSave = resolve; }); } },
    '../lib/data-mode': { isDatabaseDataMode: true },
    '../lib/notifications': { notify: { saving: () => () => {}, success: () => {}, error: () => {} }, notificationMessage: error => error.message },
  };
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    require: name => { assert.ok(name in dependencies, `Unexpected dependency: ${name}`); return dependencies[name]; },
    document: { documentElement: { dataset: state.dataset } },
    localStorage: { setItem: (key, value) => storage.set(key, value) },
  });
  const provider = exports.AccountPreferencesProvider({ initial, children: null });
  return { state, storage, save: provider.props.value.save, finish: result => resolveSave(result), requests: () => requests };
}

const success = fixture();
const first = success.save({ theme: 'light' });
assert.equal(success.state.theme, 'light', 'Theme must update before the server responds');
assert.equal(success.storage.get('hub-theme'), 'light');
assert.equal(success.requests(), 1);
await assert.rejects(success.save({ sidebarCollapsed: true }), /Aguarde/);
assert.equal(success.requests(), 1, 'Concurrent saves must not reach the server');
success.finish({ success: true });
await first;
assert.equal(success.state.theme, 'light');
const collapse = success.save({ sidebarCollapsed: true });
assert.equal(success.state.isSidebarCollapsed, true, 'Menu must collapse before persistence');
assert.equal(success.state.dataset.sidebarCollapsed, 'true');
success.finish({ success: true });
await collapse;

const failure = fixture();
const rejected = failure.save({ theme: 'light', sidebarCollapsed: true });
assert.equal(failure.state.theme, 'light');
assert.equal(failure.state.dataset.sidebarCollapsed, 'true');
failure.finish({ success: false, error: 'Simulated persistence failure' });
await assert.rejects(rejected, /Simulated persistence failure/);
assert.equal(failure.state.theme, 'dark', 'Failed persistence must restore the theme');
assert.equal(failure.storage.get('hub-theme'), 'dark');
assert.equal(failure.state.dataset.sidebarCollapsed, 'false', 'Failed persistence must restore the menu');
const retry = failure.save({ theme: 'light' });
failure.finish({ success: true });
await retry;
assert.equal(failure.state.theme, 'light', 'Saving must work after a failed request');
console.log('UI preferences passed: immediate theme/menu updates, persistence, concurrent-save guard, failure rollback and retry.');

const layout = await readFile(new URL('../app/layout.tsx', import.meta.url), 'utf8');
const bootstrap = layout.match(/const uiPreferenceBootstrap = `([\s\S]*?)`;/)?.[1]
  .replace('${JSON.stringify(sidebarPreferenceStorageKey)}', '"test-store"');
assert.ok(bootstrap, 'The pre-paint preference bootstrap must exist');
for (const [saved, systemDark, expected] of [['light', true, false], ['dark', false, true], ['system', true, true], ['system', false, false], [null, false, true]]) {
  const dom = { dark: false, dataset: {} };
  vm.runInNewContext(bootstrap, {
    localStorage: { getItem: key => key === 'hub-theme' ? saved : JSON.stringify({ state: { isSidebarCollapsed: true } }) },
    window: { matchMedia: () => ({ matches: systemDark }) },
    document: { documentElement: { dataset: dom.dataset, classList: { toggle: (_, value) => { dom.dark = value; }, add: () => { dom.dark = true; } } } },
  });
  assert.equal(dom.dark, expected, `Pre-paint theme mismatch: ${saved}/${systemDark}`);
  assert.equal(dom.dataset.sidebarCollapsed, 'true');
}
const unavailable = { dark: false, dataset: {} };
vm.runInNewContext(bootstrap, {
  localStorage: { getItem: () => { throw Error('Storage unavailable'); } },
  document: { documentElement: { dataset: unavailable.dataset, classList: { add: () => { unavailable.dark = true; } } } },
});
assert.equal(unavailable.dark, true);
assert.equal(unavailable.dataset.sidebarCollapsed, 'false');
console.log('Pre-paint preferences passed: light/dark/system themes, collapsed menu and unavailable storage fallback.');
