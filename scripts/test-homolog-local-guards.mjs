import assert from 'node:assert/strict';
import { migrationInventory, validateConfiguration, validateConnection, appEnvironment, LOCAL_INSTANCE, TABLES, HomologationError } from './homologacao/guard.mjs';

// Fixtures puras: nenhuma importacao de Prisma/driver, nenhuma conexao.
const inventory = await migrationInventory({ through: '20261008120000_external_audit_actor' }), now = Date.now();
const manifest = {
  version: 1, targetMode: 'postgres-local', environment: 'homologacao',
  databaseIdentity: '11111111-1111-4111-8111-111111111111',
  instance: { systemIdentifier: LOCAL_INSTANCE, serverMajor: 16 },
  isolation: { dedicatedDatabaseConfirmed: true, confirmedBy: 'Sintetico', roleHbaIsolationApproved: true, loopbackTransportApproved: true },
  runtime: { host: '127.0.0.1', port: 5432, database: 'nvhub_homologacao', role: 'nvhub_homolog_runtime' },
  migration: { host: '127.0.0.1', port: 5432, database: 'nvhub_homologacao', role: 'nvhub_homolog_migrator' },
  schemaState: 'empty', migrationDigest: inventory.digest, appOrigin: 'http://127.0.0.1:3002',
  authorization: { id: '22222222-2222-4222-8222-222222222222', runId: '33333333-3333-4333-8333-333333333333', approvedBy: 'Sintetico', approvedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 600000).toISOString(), operations: ['inspect', 'migrate'] },
};
const secrets = {
  HOMOLOG_DATABASE_URL: 'postgresql://nvhub_homolog_runtime:synthetic@127.0.0.1:5432/nvhub_homologacao?schema=public&sslmode=disable&connection_limit=1',
  HOMOLOG_DIRECT_URL: 'postgresql://nvhub_homolog_migrator:synthetic@127.0.0.1:5432/nvhub_homologacao?schema=public&sslmode=disable&connection_limit=1',
  HOMOLOG_AUTH_SECRET: 'synthetic-exclusive-secret-32-characters', HOMOLOG_TEST_PASSWORD: 'synthetic-password-123',
};
let count = 0;
function check(name, run) { run(); count++; console.log(`PASS local guard: ${name}`); }
function denied(name, mutate, code, deny = {}) {
  check(name, () => {
    const m = structuredClone(manifest), s = { ...secrets }; mutate(m, s);
    assert.throws(() => validateConfiguration(m, s, 'inspect', inventory, deny, now), e => e instanceof HomologationError && e.message === code);
  });
}
check('configuracao local valida', () => validateConfiguration(manifest, secrets, 'inspect', inventory, {}, now));
denied('modo desconhecido', m => { m.targetMode = 'local'; }, 'target-mode-invalid');
denied('instancia diferente', m => { m.instance.systemIdentifier = '1'; }, 'identity-required');
denied('versao diferente', m => { m.instance.serverMajor = 17; }, 'identity-required');
denied('projectRef remoto no modo local', m => { m.projectRef = 'abcdefghijklmnopqrst'; }, 'identity-required');
denied('marcador ausente', m => { m.databaseIdentity = ''; }, 'identity-required');
denied('banco dedicado nao confirmado', m => { m.isolation.dedicatedDatabaseConfirmed = false; }, 'isolation-approval-required');
denied('isolamento HBA nao aprovado', m => { m.isolation.roleHbaIsolationApproved = false; }, 'local-isolation-review-required');
denied('transporte local nao aprovado', m => { m.isolation.loopbackTransportApproved = false; }, 'local-isolation-review-required');
for (const host of ['localhost', '[::1]', '192.168.1.2', 'example.invalid']) denied(`host ${host}`, (m, s) => {
  m.runtime.host = host; s.HOMOLOG_DATABASE_URL = s.HOMOLOG_DATABASE_URL.replace('127.0.0.1', host);
}, 'local-endpoint-required');
denied('porta diferente', (m, s) => { m.runtime.port = 5433; s.HOMOLOG_DATABASE_URL = s.HOMOLOG_DATABASE_URL.replace(':5432', ':5433'); }, 'local-endpoint-required');
denied('outro banco mesmo host', (m, s) => { m.runtime.database = 'postgres'; s.HOMOLOG_DATABASE_URL = s.HOMOLOG_DATABASE_URL.replace('/nvhub_homologacao', '/postgres'); }, 'local-endpoint-required');
denied('admin em runtime', m => { m.runtime.role = 'postgres'; }, 'dedicated-role-required');
denied('troca de roles', (_m, s) => { s.HOMOLOG_DATABASE_URL = s.HOMOLOG_DIRECT_URL; }, 'project-user-mismatch');
denied('pooler indevido', (_m, s) => { s.HOMOLOG_DATABASE_URL += '&pgbouncer=true'; }, 'connection-option-forbidden');
denied('options indevidas', (_m, s) => { s.HOMOLOG_DIRECT_URL += '&options=anything'; }, 'connection-option-forbidden');
denied('schema duplicado', (_m, s) => { s.HOMOLOG_DIRECT_URL += '&schema=public'; }, 'connection-option-forbidden');
denied('sem limite de pool', (_m, s) => { s.HOMOLOG_DIRECT_URL = s.HOMOLOG_DIRECT_URL.replace('&connection_limit=1', ''); }, 'local-connection-limit-required');
denied('endpoint protegido independente da role', () => {}, 'production-endpoint-forbidden', { endpoints: ['127.0.0.1:5432/nvhub_homologacao@'] });
denied('namespace ausente', m => { m.authorization.runId = ''; }, 'authorization-required');
denied('autorizacao expirada', m => { m.authorization.expiresAt = new Date(now - 1).toISOString(); }, 'authorization-expired-or-invalid');
denied('digest divergente', m => { m.migrationDigest = ''; }, 'migration-review-required');
const context = validateConfiguration(manifest, secrets, 'inspect', inventory, {}, now);
const live = () => ({
  metadata: { database: 'nvhub_homologacao', schema: 'public', role: 'nvhub_homolog_runtime', superuser: false, createdb: false, createrole: false, bypassrls: false, member_of_other_roles: false, marker_write: false, schema_create: false },
  identity: [{ identity: manifest.databaseIdentity, environment: 'homologacao', target_mode: 'postgres-local', database_name: 'nvhub_homologacao', instance_system_identifier: LOCAL_INSTANCE }],
  instance: { system_identifier: LOCAL_INSTANCE, server_major: 16, address: '127.0.0.1', port: 5432, hba_isolated: true, control_protected: true, database_privileges_limited: true },
  tables: [], migrations: [], permissions: [], constraints: [],
});
check('instancia e marcador conferidos', () => validateConnection(live(), context, 'runtime'));
for (const [name, mutate, code] of [
  ['nome sozinho nao prova destino', r => { r.identity = []; }, 'live-marker-mismatch'],
  ['marcador de outra instancia', r => { r.identity[0].instance_system_identifier = '1'; }, 'live-marker-mismatch'],
  ['marcador de outro banco', r => { r.identity[0].database_name = 'postgres'; }, 'live-marker-mismatch'],
  ['instancia viva divergente', r => { r.instance.system_identifier = '1'; }, 'live-instance-mismatch'],
  ['metadados vivos ausentes', r => { delete r.instance; }, 'live-instance-mismatch'],
  ['HBA permite outros bancos', r => { r.instance.hba_isolated = false; }, 'live-local-isolation-failed'],
  ['controle mutavel', r => { r.instance.control_protected = false; }, 'live-local-isolation-failed'],
  ['privilegios globais', r => { r.instance.database_privileges_limited = false; }, 'live-local-isolation-failed'],
  ['superusuario', r => { r.metadata.superuser = true; }, 'role-too-privileged'],
  ['membership', r => { r.metadata.member_of_other_roles = true; }, 'role-membership-forbidden'],
  ['marcador gravavel', r => { r.metadata.marker_write = true; }, 'marker-must-be-readonly'],
]) check(name, () => { const r = live(); mutate(r); assert.throws(() => validateConnection(r, context, 'runtime'), e => e.message === code); });
check('FK de auditoria obrigatoria', () => {
  const r = live(); r.tables = [...TABLES, '_prisma_migrations'];
  assert.throws(() => validateConnection(r, context, 'runtime', true), e => e.message === 'audit-foreign-key-required');
});
check('ambiente remove segredos herdados e bloqueia fallback', () => {
  const key = 'HOMOLOG_GUARD_SENTINEL'; process.env[key] = 'synthetic-must-not-leak';
  try {
    const env = appEnvironment({ ...context, deny: { envKeys: ['EXTERNAL_API_SECRET'] } });
    assert.ok(!(key in env) && !('HOMOLOG_DIRECT_URL' in env) && env.EXTERNAL_API_SECRET === '');
    assert.ok(env.DATABASE_URL === secrets.HOMOLOG_DATABASE_URL && env.NVHUB_HOMOLOGATION === '1');
  } finally { delete process.env[key]; }
});
console.log(`${count} verificacoes locais puras aprovadas; nao certificam PostgreSQL real.`);
