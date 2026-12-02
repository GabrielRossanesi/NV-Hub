import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const KNOWN_PRODUCTION_PROJECTS = ['jtbithltxaqfnhjadsjt'];
export const OPERATIONS = new Set(['inspect', 'migrate', 'provision', 'integration', 'fault-injection', 'http', 'cleanup']);
export const TABLES = ['user', 'session', 'account', 'verification', 'organization', 'member', 'invitation', 'organization_feature', 'audit_log', 'client', 'task', 'task_note', 'publication'];
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const REF = /^[a-z0-9]{20}$/;
export class HomologationError extends Error {
  constructor(code) { super(code); this.name = 'HomologationError'; }
}
const demand = (condition, code) => { if (!condition) throw new HomologationError(code); };
const hash = value => createHash('sha256').update(value).digest('hex');
const destinationKey = url => `${url.hostname}:${url.port || 5432}/${decodeURIComponent(url.pathname.slice(1))}@${projectFrom(url) || ''}`;
export const LOCAL_INSTANCE = '7616508317758416964';
const modeOf = manifest => manifest.targetMode ?? 'supabase-isolated';

export async function migrationInventory({ through } = {}) {
  const directory = resolve(ROOT, 'prisma/migrations');
  const names = (await readdir(directory, { withFileTypes: true })).filter(entry => entry.isDirectory() && (!through || entry.name <= through)).map(entry => entry.name).sort();
  const migrations = await Promise.all(names.map(async name => {
    const source = await readFile(resolve(directory, name, 'migration.sql'), 'utf8');
    const lf = source.replace(/\r\n/g, '\n');
    return { name, sha256: hash(source), acceptedChecksums: [...new Set([hash(source), hash(lf), hash(lf.replace(/\n/g, '\r\n'))])] };
  }));
  return { migrations, digest: hash(migrations.map(row => `${row.name}:${row.sha256}`).join('\n')) };
}

function projectFrom(url) {
  const direct = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(url.hostname);
  const pooled = /\.([a-z0-9]{20})$/.exec(decodeURIComponent(url.username));
  return direct?.[1] || pooled?.[1] || null;
}

function endpoint(raw, expected, projectRef, kind, deniedProjects, deniedEndpoints, local = false) {
  let url;
  try { url = new URL(raw); } catch { throw new HomologationError('connection-format'); }
  demand(['postgresql:', 'postgres:'].includes(url.protocol) && !url.hash, 'connection-protocol');
  demand(!/(^|\.)(rlwy\.net|railway\.app|railway\.internal)$/.test(url.hostname), 'railway-forbidden');
  demand(!deniedProjects.includes(projectRef) && !deniedProjects.includes(projectFrom(url)), 'production-project-forbidden');
  demand(url.hostname === expected?.host && Number(url.port || 5432) === expected?.port, 'endpoint-mismatch');
  demand(/^[a-z][a-z0-9_]{0,62}$/.test(expected?.database) && decodeURIComponent(url.pathname.slice(1)) === expected.database, 'database-mismatch');
  demand(expected.role === (kind === 'runtime' ? 'nvhub_homolog_runtime' : 'nvhub_homolog_migrator'), 'dedicated-role-required');
  const direct = url.hostname === `db.${projectRef}.supabase.co`;
  if (local) demand(url.hostname === '127.0.0.1' && expected.host === '127.0.0.1' && expected.port === 5432 && expected.database === 'nvhub_homologacao', 'local-endpoint-required');
  else demand(direct || /(^|\.)pooler\.supabase\.com$/.test(url.hostname), 'supabase-host-required');
  demand(decodeURIComponent(url.username) === (local || direct ? expected.role : `${expected.role}.${projectRef}`), 'project-user-mismatch');
  demand(url.password.length > 0, 'password-required');
  // Poolers Supabase podem compartilhar host/porta entre projetos distintos.
  demand(!deniedEndpoints.includes(destinationKey(url)), 'production-endpoint-forbidden');
  const allowed = new Set(['sslmode', 'schema', 'connect_timeout', 'pool_timeout', 'connection_limit', ...(!local && kind === 'runtime' ? ['pgbouncer'] : [])]);
  const seen = new Set();
  for (const [key] of url.searchParams) {
    demand(allowed.has(key) && !seen.has(key), 'connection-option-forbidden');
    seen.add(key);
  }
  demand((local ? ['disable', 'require', 'verify-full', 'verify-ca'] : ['require', 'verify-full', 'verify-ca']).includes(url.searchParams.get('sslmode')), 'ssl-required');
  demand(url.searchParams.get('schema') === 'public', 'explicit-schema-required');
  if (local) demand(url.searchParams.get('connection_limit') === '1', 'local-connection-limit-required');
  else if (kind === 'runtime') demand(!direct && expected.port === 6543 && url.searchParams.get('pgbouncer') === 'true' && url.searchParams.get('connection_limit') === '1', 'runtime-pool-required');
  else demand(expected.port === 5432, 'migration-direct-required');
  return url;
}

// Função pura: os testes desta barreira NÃO conectam a PostgreSQL.
export function validateConfiguration(manifest, secrets, operation, inventory, deny = {}, now = Date.now()) {
  demand(OPERATIONS.has(operation), 'operation-unknown');
  demand(manifest?.version === 1 && manifest.environment === 'homologacao', 'environment-required');
  const local = modeOf(manifest) === 'postgres-local';
  demand(['supabase-isolated', 'postgres-local'].includes(modeOf(manifest)), 'target-mode-invalid');
  demand(UUID.test(manifest.databaseIdentity) && (local ? manifest.instance?.systemIdentifier === LOCAL_INSTANCE && manifest.instance?.serverMajor === 16 && !manifest.projectRef : REF.test(manifest.projectRef)), 'identity-required');
  demand(manifest.isolation?.confirmedBy?.trim().length > 2 && (local ? manifest.isolation?.dedicatedDatabaseConfirmed === true : manifest.isolation?.separateProjectConfirmed === true), 'isolation-approval-required');
  if (local) demand(manifest.isolation.roleHbaIsolationApproved === true && manifest.isolation.loopbackTransportApproved === true, 'local-isolation-review-required');
  else demand(manifest.isolation.dataApiDisabledConfirmed === true, 'data-api-review-required');
  demand(['empty', 'existing'].includes(manifest.schemaState), 'schema-state-required');
  if (operation === 'migrate' && manifest.schemaState === 'existing') demand(manifest.existingSchemaReviewed === true, 'existing-schema-review-required');
  const auth = manifest.authorization;
  demand(UUID.test(auth?.id) && UUID.test(auth?.runId) && auth?.approvedBy?.trim().length > 2, 'authorization-required');
  const approved = Date.parse(auth.approvedAt), expires = Date.parse(auth.expiresAt);
  demand(Number.isFinite(approved) && Number.isFinite(expires) && approved <= now && now < expires && expires > approved && expires - approved <= 4 * 3600000, 'authorization-expired-or-invalid');
  demand(Array.isArray(auth.operations) && auth.operations.includes(operation) && auth.operations.every(value => OPERATIONS.has(value)), 'operation-not-authorized');
  demand(inventory.migrations.length === 9 && inventory.migrations.at(-1).name === '20261008120000_external_audit_actor' && manifest.migrationDigest === inventory.digest, 'migration-review-required');
  for (const key of ['HOMOLOG_DATABASE_URL', 'HOMOLOG_DIRECT_URL', 'HOMOLOG_AUTH_SECRET', 'HOMOLOG_TEST_PASSWORD']) demand(typeof secrets[key] === 'string' && !/PREENCHER|GERAR_|REPLACE/.test(secrets[key]), 'scoped-secrets-required');
  const deniedProjects = [...KNOWN_PRODUCTION_PROJECTS, ...(deny.projects || [])];
  const runtime = endpoint(secrets.HOMOLOG_DATABASE_URL, manifest.runtime, manifest.projectRef, 'runtime', deniedProjects, deny.endpoints || [], local);
  const migration = endpoint(secrets.HOMOLOG_DIRECT_URL, manifest.migration, manifest.projectRef, 'migration', deniedProjects, deny.endpoints || [], local);
  demand(manifest.runtime.database === manifest.migration.database && runtime.href !== migration.href, 'separate-connections-required');
  demand(secrets.HOMOLOG_AUTH_SECRET.length >= 32 && !(deny.authSecrets || []).includes(secrets.HOMOLOG_AUTH_SECRET), 'exclusive-auth-secret-required');
  demand(secrets.HOMOLOG_TEST_PASSWORD.length >= 12 && secrets.HOMOLOG_TEST_PASSWORD.length <= 64 && secrets.HOMOLOG_TEST_PASSWORD !== secrets.HOMOLOG_AUTH_SECRET, 'test-password-required');
  let origin;
  try { origin = new URL(manifest.appOrigin); } catch { throw new HomologationError('app-origin-invalid'); }
  demand(origin.origin === manifest.appOrigin && origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && Number(origin.port) >= 1024 && !origin.username && !origin.password, 'local-app-origin-required');
  return Object.freeze({ manifest, secrets, operation, inventory, origin, deny });
}

export async function loadAuthorization(operation) {
  let manifest, scoped;
  try {
    if (process.env.HOMOLOG_MANIFEST_JSON) {
      // Gate 2C launcher sends manifest/secrets in process memory, never CLI/files.
      manifest = JSON.parse(process.env.HOMOLOG_MANIFEST_JSON);
      scoped = {};
    } else {
      manifest = JSON.parse(await readFile(resolve(ROOT, '.homologacao/authorization.local.json'), 'utf8'));
      scoped = parseEnv(await readFile(resolve(ROOT, '.env.homologacao.local'), 'utf8'));
    }
  } catch { throw new HomologationError('private-configuration-missing-or-invalid'); }
  for (const key of ['HOMOLOG_DATABASE_URL', 'HOMOLOG_DIRECT_URL', 'HOMOLOG_AUTH_SECRET', 'HOMOLOG_TEST_PASSWORD']) if (process.env[key] !== undefined) scoped[key] = process.env[key];
  const deny = { projects: [], endpoints: [], authSecrets: [], envKeys: [] };
  for (const file of ['.env', '.env.local', '.env.production', '.env.production.local', '.env.development', '.env.development.local', '.env.test', '.env.test.local']) {
    let values;
    try { values = parseEnv(await readFile(resolve(ROOT, file), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') continue; throw new HomologationError('production-inventory-unreadable'); }
    deny.envKeys.push(...Object.keys(values));
    if (values.BETTER_AUTH_SECRET) deny.authSecrets.push(values.BETTER_AUTH_SECRET);
    for (const key of ['DATABASE_URL', 'DIRECT_URL', 'SUPABASE_DATABASE_URL', 'SUPABASE_DIRECT_URL']) {
      if (!values[key]) continue;
      try {
        const url = new URL(values[key]);
        const project = projectFrom(url);
        if (project) deny.projects.push(project);
        deny.endpoints.push(destinationKey(url));
      } catch { throw new HomologationError('production-inventory-invalid'); }
    }
  }
  if (process.env.BETTER_AUTH_SECRET) deny.authSecrets.push(process.env.BETTER_AUTH_SECRET);
  for (const key of ['SUPABASE_DATABASE_URL', 'SUPABASE_DIRECT_URL']) {
    if (!process.env[key]) continue;
    try {
      const url = new URL(process.env[key]);
      const project = projectFrom(url);
      if (project) deny.projects.push(project);
      deny.endpoints.push(destinationKey(url));
    } catch { throw new HomologationError('ambient-inventory-invalid'); }
  }
  // Um shell com credenciais ambientes ambíguas deve ser corrigido, não ignorado.
  for (const [ambient, scopedKey] of [['DATABASE_URL', 'HOMOLOG_DATABASE_URL'], ['DIRECT_URL', 'HOMOLOG_DIRECT_URL']]) demand(!process.env[ambient] || process.env[ambient] === scoped[scopedKey], 'ambient-connection-conflict');
  return validateConfiguration(manifest, scoped, operation, await migrationInventory(), deny);
}

export function appEnvironment(context) {
  const system = /^(PATH|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|PATHEXT|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMFILES|PROGRAMW6432|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|CI|NO_COLOR|FORCE_COLOR|TZ)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => system.test(key)));
  // Next/Prisma carregam .env automaticamente: valores vazios impedem fallback
  // para qualquer chave inventariada, inclusive integrações futuras.
  for (const key of context.deny?.envKeys || []) env[key] = '';
  return { ...env, NODE_ENV: 'production', NVHUB_HOMOLOGATION: '1', NEXT_TELEMETRY_DISABLED: '1', DATABASE_URL: context.secrets.HOMOLOG_DATABASE_URL, DIRECT_URL: context.secrets.HOMOLOG_DIRECT_URL, BETTER_AUTH_SECRET: context.secrets.HOMOLOG_AUTH_SECRET, BETTER_AUTH_URL: context.manifest.appOrigin, NEXT_PUBLIC_APP_URL: context.manifest.appOrigin, NEXT_PUBLIC_DATA_MODE: 'database', PERF_LOGGING: '0', SUPABASE_DATABASE_URL: '', SUPABASE_DIRECT_URL: '', ALLOW_DESTRUCTIVE_SEED: 'false', SEED_OPERATOR_PASSWORD: '', SEED_CLIENT_PASSWORD: '' };
}

export function installAppEnvironment(context) {
  const env = appEnvironment(context);
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
  Object.assign(process.env, env);
}

export async function consumeAuthorization(context, operation = context.operation) {
  // Revalida expiração/escopo imediatamente antes de consumir a operação.
  validateConfiguration(context.manifest, context.secrets, operation, await migrationInventory(), context.deny);
  if (['provision','integration','http','fault-injection','cleanup'].includes(operation)) {
    const { validateGate2CContext } = await import('./gate2c-local.mjs');
    validateGate2CContext(context);
    await preflight(context, true);
  }
  const directory = resolve(ROOT, '.homologacao/receipts');
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(resolve(directory, `${context.manifest.authorization.id}-${operation}.json`), JSON.stringify({ operation, runId: context.manifest.authorization.runId, targetMode: modeOf(context.manifest), databaseIdentity: context.manifest.databaseIdentity, at: new Date().toISOString(), status: 'consumed-before-write' }), { flag: 'wx', mode: 0o600 });
  } catch { throw new HomologationError('authorization-already-consumed-or-unwritable'); }
  if (['provision','integration','http'].includes(operation)) {
    try {
      await writeFile(resolve(ROOT, '.homologacao/gate2c-active-run.json'), JSON.stringify({ runId: context.manifest.authorization.runId, authorizationId: context.manifest.authorization.id, operation, databaseIdentity: context.manifest.databaseIdentity }), { flag: 'wx', mode: 0o600 });
    } catch { throw new HomologationError('gate2c-active-run-exists-stop-and-inspect'); }
  }
}

export async function readConnection(client, kind = 'migration', context) {
  return client.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    const [metadata] = await tx.$queryRawUnsafe(`SELECT current_database() AS database, current_schema() AS schema, current_user AS role,
      r.rolsuper AS superuser, r.rolcreatedb AS createdb, r.rolcreaterole AS createrole, r.rolbypassrls AS bypassrls,
      EXISTS (SELECT 1 FROM pg_auth_members am WHERE am.member = r.oid) AS member_of_other_roles,
      has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,
      has_schema_privilege(current_user, 'nvhub_homologacao_control', 'CREATE') OR
      has_table_privilege(current_user, 'nvhub_homologacao_control.identity', 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER') AS marker_write
      FROM pg_roles r WHERE r.rolname = current_user`);
    const local = context && modeOf(context.manifest) === 'postgres-local';
    const identity = await tx.$queryRawUnsafe(local
      ? 'SELECT identity::text, environment, target_mode, database_name, instance_system_identifier FROM nvhub_homologacao_control.identity'
      : 'SELECT identity::text, project_ref, environment FROM nvhub_homologacao_control.identity');
    const instance = local ? (await tx.$queryRawUnsafe('SELECT * FROM nvhub_homologacao_control.inspect_instance()'))[0] : undefined;
    const tables = await tx.$queryRawUnsafe("SELECT c.relname AS tablename FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')");
    let migrations = [];
    if (kind === 'migration' && tables.some(row => row.tablename === '_prisma_migrations')) migrations = await tx.$queryRawUnsafe('SELECT migration_name, checksum, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY migration_name');
    const nullable = await tx.$queryRawUnsafe("SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_log' AND column_name = 'userId'");
    const permissions = await tx.$queryRawUnsafe(`SELECT c.relname AS name,
      has_table_privilege(current_user, c.oid, 'SELECT') AS read,
      has_table_privilege(current_user, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER') AS write,
      has_table_privilege(current_user, c.oid, 'SELECT') AND has_table_privilege(current_user, c.oid, 'INSERT') AND has_table_privilege(current_user, c.oid, 'UPDATE') AND has_table_privilege(current_user, c.oid, 'DELETE') AS dml,
      has_table_privilege(current_user, c.oid, 'TRUNCATE') AS truncate,
      has_table_privilege(current_user, c.oid, 'TRIGGER') AS trigger,
      c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user) AS owns_table
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'`);
    const constraints = local ? await tx.$queryRawUnsafe(`SELECT c.contype, c.convalidated, c.confdeltype::text AS delete_action, a.attname AS column_name, b.attname AS referenced_column FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1] JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = c.confkey[1] WHERE c.conrelid = to_regclass('public.audit_log') AND c.contype = 'f' AND c.confrelid = to_regclass('public."user"') AND cardinality(c.conkey) = 1 AND cardinality(c.confkey) = 1`) : [];
    return { metadata, identity, instance, constraints, tables: tables.map(row => row.tablename), migrations, nullable: nullable[0]?.is_nullable, permissions };
  });
}

export function validateConnection(result, context, kind, complete = false) {
  const expected = context.manifest[kind], meta = result.metadata;
  demand(meta && meta.database === expected.database && meta.schema === 'public' && meta.role === expected.role, 'live-destination-mismatch');
  demand([meta.superuser, meta.createdb, meta.createrole, meta.bypassrls].every(value => value === false), 'role-too-privileged');
  demand(meta.member_of_other_roles === false, 'role-membership-forbidden');
  demand(meta.marker_write === false, 'marker-must-be-readonly');
  demand(meta.schema_create === (kind === 'migration'), 'schema-privilege-mismatch');
  const local = modeOf(context.manifest) === 'postgres-local';
  const marker = result.identity[0];
  demand(result.identity.length === 1 && marker.identity === context.manifest.databaseIdentity && marker.environment === 'homologacao' && (local
    ? marker.target_mode === 'postgres-local' && marker.database_name === expected.database && marker.instance_system_identifier === context.manifest.instance.systemIdentifier
    : marker.project_ref === context.manifest.projectRef), 'live-marker-mismatch');
  if (local) {
    const instance = result.instance;
    demand(instance?.system_identifier === context.manifest.instance.systemIdentifier && instance.server_major === 16 && instance.address === '127.0.0.1' && instance.port === 5432, 'live-instance-mismatch');
    demand(instance.hba_isolated === true && instance.control_protected === true && instance.database_privileges_limited === true, 'live-local-isolation-failed');
  }
  if (!complete && context.manifest.schemaState === 'empty') {
    demand(result.tables.length === 0, 'database-not-empty');
    return;
  }
  demand(TABLES.every(name => result.tables.includes(name)), 'application-tables-missing');
  if (local) demand(result.constraints?.some(row => row.contype === 'f' && row.convalidated === true && row.column_name === 'userId' && row.referenced_column === 'id' && row.delete_action === 'c'), 'audit-foreign-key-required');
  if (kind === 'runtime') {
    const history = result.permissions.find(row => row.name === '_prisma_migrations');
    demand(history?.read === false && history?.write === false, 'runtime-history-access-forbidden');
    demand(result.nullable === 'YES' || (!complete && result.nullable === 'NO'), 'audit-nullability-mismatch');
    for (const name of TABLES) {
      const permission = result.permissions.find(row => row.name === name);
      demand(permission?.dml === true && permission.truncate === false && permission.trigger === false && permission.owns_table === false, 'runtime-table-privilege-mismatch');
    }
    return;
  }
  const expectedCount = complete ? 9 : result.migrations.length;
  demand((expectedCount === 8 || expectedCount === 9) && result.migrations.length === expectedCount, 'migration-history-incomplete');
  for (const [index, row] of result.migrations.entries()) {
    const expectedMigration = context.inventory.migrations[index];
    demand(row.migration_name === expectedMigration?.name && expectedMigration.acceptedChecksums.includes(row.checksum) && row.finished_at && !row.rolled_back_at, 'migration-history-mismatch');
  }
  demand(result.nullable === (expectedCount === 9 ? 'YES' : 'NO'), 'audit-nullability-mismatch');
}

export async function preflight(context, complete = false) {
  const functional = ['provision','integration','http','fault-injection','cleanup'].includes(context.operation);
  if (functional) {
    const { validateGate2CContext, physicalIdentity } = await import('./gate2c-local.mjs');
    validateGate2CContext(context);
    await physicalIdentity();
    const { reviewedSources } = await import('./gate2b-local.mjs');
    await reviewedSources();
  }
  // Nenhum PrismaClient/conexão é criado antes da configuração ser autorizada.
  const { PrismaClient } = await import('@prisma/client');
  for (const [kind, key] of [['runtime', 'HOMOLOG_DATABASE_URL'], ['migration', 'HOMOLOG_DIRECT_URL']]) {
    const client = new PrismaClient({ datasourceUrl: context.secrets[key], log: [] });
    try {
      validateConnection(await readConnection(client, kind, context), context, kind, complete);
      if (functional && kind === 'migration') {
        const { inspectGate2C } = await import('./gate2c-local.mjs');
        demand((await inspectGate2C(client)).runtimePrivilegesVerified, 'gate2c-runtime-dml-required');
      }
    }
    catch (error) { if (error instanceof HomologationError) throw error; throw new HomologationError('readonly-preflight-failed'); }
    finally { await client.$disconnect(); }
  }
}

export function safeFailure(error) {
  console.error(`HOMOLOG_BLOCKED: ${error instanceof HomologationError ? error.message : 'operation-failed-details-suppressed'}`);
  process.exitCode = 2;
}
