import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';

const mode = process.argv[2];
const memory = mode === '--pglite';
const report = console.log.bind(console);
const require = createRequire(import.meta.url);
const pools = [];
let embedded, socket;
const sql = file => readFileSync(new URL(file, import.meta.url), 'utf8');

async function ephemeral() {
  const lib = process.env.NVHUB_PORTAL_TEST_LIBS;
  assert(lib);
  const fromLab = createRequire(resolve(lib, '..', 'package.json'));
  const { PGlite } = fromLab('@electric-sql/pglite');
  const { PGLiteSocketServer } = fromLab('@electric-sql/pglite-socket');
  embedded = new PGlite();
  await embedded.waitReady;
  await embedded.exec("SET nvhub.in_memory='yes'");
  await embedded.exec(sql('prepare.sql'));
  const migrations = new URL('../../prisma/migrations/', import.meta.url);
  const dirs = readdirSync(migrations, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
  assert.equal(dirs.length, 26);
  assert.equal(dirs.at(-4), '20261230030000_write_intents');
  assert.equal(dirs.at(-3), '20261230140000_workspace_page_indexes');
  assert.equal(dirs.at(-2), '20261231100000_responsible_members');
  assert.equal(dirs.at(-1), '20270102090000_google_calendar');
  for (const dir of dirs) {
    if (dir === '20261229163000_review_and_task_integrity') await embedded.exec(sql('legacy.sql'));
    if (dir === dirs.at(-2)) await embedded.exec(sql('responsibles.sql'));
    await embedded.exec(sql('../../prisma/migrations/' + dir + '/migration.sql'));
  }
  await embedded.exec(sql('verify.sql'));
  report('OK SQL · PGlite · 26 migrations e legado');
  socket = new PGLiteSocketServer({ db: embedded, host: '127.0.0.1', port: 0 });
  await socket.start();
  const local = socket.getServerConn();
  assert.match(local, /^127\.0\.0\.1:\d+$/);
  return 'postgresql://postgres:fixture@' + local + '/postgres?sslmode=disable&pgbouncer=true&statement_cache_size=0&connection_limit=1';
}

function native(role) {
  assert.equal(process.platform, 'linux');
  assert.equal(process.cwd(), '/work');
  assert.deepEqual(Object.keys(networkInterfaces()), ['lo']);
  assert(statSync('/var/run/postgresql/.s.PGSQL.5432').isSocket());
  const login = role === 'admin' ? 'postgres:fixture-admin-only' : 'nvhub_homolog_runtime:fixture-runtime-only';
  return 'postgresql://' + login + '@localhost/nvhub_ci_ephemeral?host=/var/run/postgresql&sslmode=disable&connection_limit=1';
}

async function main() {
  assert.equal(process.argv.length, 3);
  assert(memory || mode === '--native');
  for (const key of ['DATABASE_URL', 'DIRECT_URL', 'PGHOST', 'PGSERVICE', 'BETTER_AUTH_SECRET']) assert(!process.env[key]);
  Object.assign(process.env, { NODE_ENV: 'production', NEXT_PUBLIC_DATA_MODE: 'database',
    NVHUB_TRUSTED_IP_HEADER: 'x-test-ip', BETTER_AUTH_SECRET: randomBytes(36).toString('hex') });
  globalThis.fetch = async () => { throw new Error('Sem HTTP no laboratório'); };
  const address = memory ? await ephemeral() : native('admin');
  const { PrismaClient } = require('@prisma/client');
  function pool(url) {
    const client = new PrismaClient({ datasourceUrl: url, log: [] });
    pools.push(client);
    return client;
  }
  const admin = pool(address);
  const [marker] = await admin.$queryRaw`SELECT id, current_database() AS db, inet_server_addr() IS NULL AS unix,
    current_setting('server_version_num')::int / 10000 AS major FROM etapa1_lab.identity`;
  assert.equal(marker.id, 'synthetic-stage-one');
  if (!memory) {
    assert.equal(marker.db, 'nvhub_ci_ephemeral');
    assert(marker.unix && marker.major === 17);
  }
  const lane = () => memory ? admin : pool(native('runtime'));
  const left = lane(), right = lane();
  if (!memory) {
    for (const db of [left, right]) {
      const [info] = await db.$queryRaw`SELECT current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user`;
      assert.equal(info.name, 'nvhub_homolog_runtime');
      assert(!info.rolsuper && !info.rolbypassrls);
    }
  }
  const { run } = await import('./cases.mjs');
  await run({ admin, left, right, memory, report });
}

// Não publicar erros brutos do Prisma, SQL, tokens ou objetos de sessão no log do runner.
try {
  await main();
} catch (error) {
  report('FALHA na execução da suíte');
  if (memory) console.error(error.code, error.stack?.slice(0, 1100));
  process.exitCode = 1;
} finally {
  for (const db of pools) await db.$disconnect();
  await socket?.stop();
  await embedded?.close();
}
