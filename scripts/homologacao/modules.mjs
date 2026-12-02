import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { resolve, dirname, relative, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { ROOT, HomologationError } from './guard.mjs';

export const ENTRIES = {
  clients: 'app/clientes/actions.ts', tasks: 'app/tarefas/actions.ts',
  publications: 'app/publicacoes/actions.ts', companies: 'app/empresas/actions.ts',
  firstPassword: 'app/primeiro-acesso/actions.ts', tenant: 'lib/tenant.ts',
  auth: 'lib/auth.ts', prisma: 'lib/prisma.ts', route: 'app/api/auth/[...better-auth]/route.ts',
};

// Única adaptação do framework: headers por request fora de Next/RSC.
// Prisma, Better Auth, cookies, hash, políticas, transações e rate limit são reais.
const requestSource = `import { AsyncLocalStorage } from 'node:async_hooks';
const scope = new AsyncLocalStorage();
export async function headers() { return scope.getStore() || new Headers(); }
export function withRequest(headers, operation) { return scope.run(headers, operation); }
`;
export async function compileModules(lane = 'primary') {
  if (!/^[a-z]+$/.test(lane)) throw new HomologationError('harness-lane-invalid');
  const output = resolve(ROOT, '.homologacao/compiled', lane);
  await mkdir(output, { recursive: true });
  const requestFile = resolve(output, '__request.mjs');
  await writeFile(requestFile, requestSource);
  const compiled = new Map();
  async function compile(source) {
    source = resolve(ROOT, source);
    const path = relative(ROOT, source);
    if (path.startsWith('..') || !['.ts', '.tsx'].includes(extname(path))) throw new HomologationError('harness-source-invalid');
    const target = resolve(output, path.replace(/\.tsx?$/, '.mjs'));
    if (compiled.has(source)) return target;
    compiled.set(source, target);
    const result = ts.transpileModule(await readFile(source, 'utf8'), { fileName: source, reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, isolatedModules: true } });
    if (result.diagnostics?.some(row => row.category === ts.DiagnosticCategory.Error)) throw new HomologationError('harness-transpile-failed');
    let text = result.outputText;
    const replacements = [];
    for (const match of text.matchAll(/\b(?:from\s*|import\s*)['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      let url;
      if (specifier === 'next/headers') url = pathToFileURL(requestFile).href;
      else if (specifier.startsWith('.')) {
        const base = resolve(dirname(source), specifier);
        let dependency;
        for (const candidate of [base, `${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts')]) {
          try { await access(candidate); if (['.ts', '.tsx'].includes(extname(candidate))) { dependency = candidate; break; } } catch { /* tenta a próxima resolução */ }
        }
        if (!dependency) throw new HomologationError('harness-import-unresolved');
        url = pathToFileURL(await compile(dependency)).href;
      } else url = import.meta.resolve(specifier);
      replacements.push([match.index + match[0].indexOf(specifier), specifier.length, url]);
    }
    for (const [index, length, url] of replacements.reverse()) text = text.slice(0, index) + url + text.slice(index + length);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
    return target;
  }
  const entries = {};
  for (const [key, source] of Object.entries(ENTRIES)) entries[key] = pathToFileURL(await compile(source)).href;
  return { entries, request: pathToFileURL(requestFile).href, files: [...compiled.values(), requestFile] };
}
export async function importModules(compiled) {
  const modules = {};
  for (const [key, url] of Object.entries(compiled.entries)) modules[key] = await import(url);
  modules.request = await import(compiled.request);
  return modules;
}
