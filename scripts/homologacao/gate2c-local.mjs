import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { ROOT, LOCAL_INSTANCE, TABLES } from './guard.mjs';
import { DATABASE_ID, DIGEST, requireState, childEnvironment, reviewedSources, readSnapshot, validateSnapshot } from './gate2b-local.mjs';

export function validateGate2CContext(context) {
  const m = context.manifest;
  requireState(m.targetMode === 'postgres-local' && m.databaseIdentity === DATABASE_ID && m.instance?.systemIdentifier === LOCAL_INSTANCE && m.migrationDigest === DIGEST && m.schemaState === 'existing', 'gate2c-approved-local-identity-required');
  requireState(!m.authorization.operations.some(op => ['migrate'].includes(op)), 'gate2c-migrations-forbidden');
}

export async function physicalIdentity() {
  const executable = resolve(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const output = await new Promise((accept, reject) => {
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-File', resolve(ROOT, 'scripts/gate2b-postgresql-local.ps1'), '-PhysicalOnly'], { cwd: ROOT, env: childEnvironment(''), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let body = ''; child.stdout.on('data', bytes => { body += bytes.toString('utf8'); }); child.stderr.resume();
    const timeout = setTimeout(() => child.kill(), 30000);
    child.once('error', () => { clearTimeout(timeout); reject(new Error('physical-start')); });
    child.once('close', code => {
      clearTimeout(timeout);
      if (code === 0) accept(body);
      else reject(new Error('physical-exit'));
    });
  }).catch(() => { requireState(false, 'gate2c-physical-inspection-failed'); });
  let value; try { value = JSON.parse(output); } catch { requireState(false, 'gate2c-physical-json-invalid'); }
  requireState(value.systemIdentifier === LOCAL_INSTANCE && value.serviceIdentityVerified === true && value.listenerOwnerVerified === true, 'gate2c-physical-mismatch');
}

// Catalog inspection only, using migrator. Does not authenticate as runtime.
export async function runtimePermissions(client) {
  return client.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    const roles = await tx.$queryRawUnsafe(`SELECT r.rolname AS role, r.rolcanlogin AS login, r.rolconnlimit AS limit,
      r.rolsuper AS superuser, r.rolcreatedb AS createdb, r.rolcreaterole AS createrole, r.rolreplication AS replication, r.rolbypassrls AS bypassrls, r.rolinherit AS inherit,
      EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid) AS membership,
      has_database_privilege(r.oid,current_database(),'CONNECT') AS connect,
      has_database_privilege(r.oid,current_database(),'CREATE,TEMP') AS database_write,
      has_schema_privilege(r.oid,'public','CREATE') AS schema_create,
      has_schema_privilege(r.oid,'nvhub_homologacao_control','CREATE') OR has_table_privilege(r.oid,'nvhub_homologacao_control.identity','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') AS marker_write
      FROM pg_roles r WHERE rolname='nvhub_homolog_runtime'`);
    const permissions = await tx.$queryRawUnsafe(`SELECT c.relname AS name,
      has_table_privilege('nvhub_homolog_runtime',c.oid,'SELECT') AS read,
      has_table_privilege('nvhub_homolog_runtime',c.oid,'INSERT') AS insert,
      has_table_privilege('nvhub_homolog_runtime',c.oid,'UPDATE') AS update,
      has_table_privilege('nvhub_homolog_runtime',c.oid,'DELETE') AS delete,
      has_table_privilege('nvhub_homolog_runtime',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES') AS write,
      has_table_privilege('nvhub_homolog_runtime',c.oid,'SELECT') AND has_table_privilege('nvhub_homolog_runtime',c.oid,'INSERT') AND has_table_privilege('nvhub_homolog_runtime',c.oid,'UPDATE') AND has_table_privilege('nvhub_homolog_runtime',c.oid,'DELETE') AS dml,
      has_table_privilege('nvhub_homolog_runtime',c.oid,'TRUNCATE,TRIGGER,REFERENCES') AS excessive,
      c.relowner=(SELECT oid FROM pg_roles WHERE rolname='nvhub_homolog_runtime') AS owns
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' ORDER BY c.relname`);
    return { roles, permissions };
  });
}

export function assessRuntime(value) {
  const r = value.roles[0];
  requireState(value.roles.length === 1 && r.role === 'nvhub_homolog_runtime' && r.login === true && r.limit === 8 && r.connect === true, 'gate2c-runtime-identity');
  requireState(['superuser','createdb','createrole','replication','bypassrls','inherit','membership','database_write','schema_create','marker_write'].every(key => r[key] === false), 'gate2c-runtime-excess-privilege');
  const history = value.permissions.find(row => row.name === '_prisma_migrations');
  requireState(history?.read === false && history?.write === false && history?.owns === false, 'gate2c-runtime-history-forbidden');
  requireState(value.permissions.length === 14 && TABLES.every(name => value.permissions.some(row => row.name === name)), 'gate2c-runtime-tables');
  requireState(value.permissions.every(row => row.excessive === false && row.owns === false), 'gate2c-runtime-ddl-forbidden');
  const missingDml = value.permissions.filter(row => row.name !== '_prisma_migrations' && !row.dml).map(row => row.name);
  return { runtimePrivilegesVerified: missingDml.length === 0, missingDml, runtimeTablePrivileges: value.permissions, runtimeAuthenticationVerified: false };
}

export async function inspectGate2C(client) {
  const review = await reviewedSources();
  validateSnapshot(await readSnapshot(client), review.inventory, review.expected, 'Verify');
  return { ...assessRuntime(await runtimePermissions(client)), schemaMatchesReviewedPrisma: true, gate2cWritesPerformed: false };
}
