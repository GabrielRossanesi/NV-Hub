import { spawn } from 'node:child_process';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { resolve } from 'node:path';
import { ROOT, appEnvironment, migrationInventory, HomologationError, safeFailure } from './homologacao/guard.mjs';
import { startOwnedServer } from './homologacao/process.mjs';

// Regressao SEM banco: nao usa a instancia 5432, nao carrega manifestos privados.
// Apenas URLs sinteticas com porta 1 (destino indisponivel); nenhum comando SQL.
async function main() {
  const envKeys = new Set();
  for (const file of ['.env', '.env.local', '.env.production', '.env.production.local', '.env.development', '.env.development.local', '.env.test', '.env.test.local']) {
    try { Object.keys(parseEnv(await readFile(resolve(ROOT, file), 'utf8'))).forEach(key => envKeys.add(key)); }
    catch (error) { if (error.code !== 'ENOENT') throw new HomologationError('environment-inventory-unreadable'); }
  }
  const context = { manifest: { appOrigin: 'http://127.0.0.1:3002' }, origin: new URL('http://127.0.0.1:3002'), deny: { envKeys: [...envKeys] }, secrets: {
    HOMOLOG_DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:1/never_connect?schema=public&connect_timeout=1',
    HOMOLOG_DIRECT_URL: 'postgresql://synthetic_migrator:synthetic@127.0.0.1:1/never_connect?schema=public&connect_timeout=1',
    HOMOLOG_AUTH_SECRET: 'synthetic-build-secret-exclusive-123456',
  } };
  const env = appEnvironment(context), results = [];
  const logs = resolve(ROOT, '.homologacao/regression');
  await mkdir(logs, { recursive: true });
  const run = async (name, entry, args = [], syntaxOnly = false) => {
    const started = Date.now();
    const result = await new Promise(accept => {
      const child = spawn(process.execPath, [...(syntaxOnly ? ['--check'] : []), resolve(ROOT, entry), ...args], { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = ''; child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
      child.once('error', () => accept({ exitCode: -1, output: 'local-process-start-failed' }));
      child.once('exit', code => accept({ exitCode: code, output }));
    });
    await writeFile(resolve(logs, `${name}.log`), result.output, { mode: 0o600 });
    const row = { name, exitCode: result.exitCode, durationMs: Date.now() - started };
    results.push(row); console.log(`${result.exitCode === 0 ? 'PASS' : 'FAIL'} preparation: ${name}`);
    return row;
  };
  await Promise.all([
    run('typescript', 'node_modules/typescript/bin/tsc', ['--noEmit']),
    run('lint', 'node_modules/eslint/bin/eslint.js', ['.']),
    run('planner', 'scripts/test-planner.mjs'),
    run('security-fixtures', 'scripts/test-security.mjs'),
    run('guards', 'scripts/test-homolog-guards.mjs'),
    run('prisma-validate', 'node_modules/prisma/build/index.js', ['validate']),
    run('integration-static', 'scripts/test-integration.mjs', ['--validate']),
    run('config-isolation', 'scripts/verify-homolog-isolation.mjs'),
  ]);
  const files = [];
  async function scan(directory) { for (const file of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, file.name);
    if (file.isDirectory()) await scan(path); else if (file.name.endsWith('.mjs')) files.push(path);
  } }
  await scan(resolve(ROOT, 'scripts'));
  for (const [index, file] of files.entries()) await run(`script-${index + 1}`, file, [], true);
  const inventory = await migrationInventory();
  if (inventory.migrations.length !== 9 || inventory.migrations.at(-1).name !== '20261008120000_external_audit_actor') throw new HomologationError('migration-inventory-invalid');
  const ninth = await readFile(resolve(ROOT, 'prisma/migrations/20261008120000_external_audit_actor/migration.sql'), 'utf8');
  if (ninth.replace(/--[^\n]*/g, '').trim() !== 'ALTER TABLE "audit_log" ALTER COLUMN "userId" DROP NOT NULL;') throw new HomologationError('external-audit-migration-changed');
  results.push({ name: 'migration-inventory', exitCode: 0, count: 9, digest: inventory.digest });
  const generate = await run('prisma-generate', 'node_modules/prisma/build/index.js', ['generate']);
  const build = generate.exitCode === 0 ? await run('next-build', 'node_modules/next/dist/bin/next', ['build']) : null;
  if (build?.exitCode === 0) {
    let server;
    try {
      server = await startOwnedServer(context);
      for (const [path, status] of [['/login', 200], ['/proposta/p1', 404]]) {
        const response = await fetch(`${context.manifest.appOrigin}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
        server.assertRunning();
        const html = await response.text();
        // Login SSR mostra spinner ate useSession hidratar. Aria-label deve
        // ser conferido em DOM hidratado, nao procurado no HTML inicial.
        const loginSource = path === '/login' ? await readFile(resolve(ROOT, 'app/login/page.tsx'), 'utf8') : '';
        const accessibleSource = path !== '/login' || loginSource.includes("aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}") && loginSource.includes('aria-pressed={showPassword}');
        results.push({ name: `http-smoke-${path}`, exitCode: response.status === status && accessibleSource ? 0 : 1, status: response.status, expected: status, accessibleSource, hydratedAccessibility: 'separate-browser-check', responseReceived: html.length > 0 });
      }
    } catch { results.push({ name: 'http-smoke', exitCode: 1 }); }
    finally { await server?.stop(); }
  }
  const report = { at: new Date().toISOString(), kind: 'local-preparation-no-database', databasePort: 1, realIntegrationExecuted: false, scriptSyntaxCount: files.length, results };
  const reportDir = resolve(ROOT, 'docs/evidencias');
  await mkdir(reportDir, { recursive: true });
  await writeFile(resolve(reportDir, 'regressao-prompt-01-3-2026-10-12.json'), JSON.stringify(report, null, 2) + '\n');
  if (results.some(row => row.exitCode !== 0)) throw new HomologationError('preparation-regression-failed-see-private-logs');
  console.log('PREPARATION_OK: build e smoke sem banco; suites reais nao executadas.');
}
main().catch(safeFailure);
