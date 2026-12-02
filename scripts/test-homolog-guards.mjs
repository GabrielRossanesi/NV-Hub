import assert from 'node:assert/strict';
import { validateConfiguration, validateConnection, migrationInventory, HomologationError, TABLES } from './homologacao/guard.mjs';

// Somente dados em memória. Não carrega .env, PrismaClient ou drivers.
const inventory = await migrationInventory({ through: '20261008120000_external_audit_actor' });
const now = Date.now();
const ref = 'abcdefghijklmnopqrst';
const manifest = {
  version: 1, environment: 'homologacao', projectRef: ref,
  databaseIdentity: '11111111-1111-4111-8111-111111111111',
  isolation: { separateProjectConfirmed: true, confirmedBy: 'Responsável sintético', dataApiDisabledConfirmed: true },
  runtime: { host: 'aws-0-sa-east-1.pooler.supabase.com', port: 6543, database: 'postgres', role: 'nvhub_homolog_runtime' },
  migration: { host: `db.${ref}.supabase.co`, port: 5432, database: 'postgres', role: 'nvhub_homolog_migrator' },
  schemaState: 'empty', migrationDigest: inventory.digest, appOrigin: 'http://127.0.0.1:3002',
  authorization: { id: '22222222-2222-4222-8222-222222222222', runId: '33333333-3333-4333-8333-333333333333', approvedBy: 'Responsável sintético', approvedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 600000).toISOString(), operations: ['inspect', 'migrate', 'provision', 'integration', 'fault-injection', 'http'] },
};
const secrets = {
  HOMOLOG_DATABASE_URL: `postgresql://nvhub_homolog_runtime.${ref}:synthetic@${manifest.runtime.host}:6543/postgres?schema=public&sslmode=require&pgbouncer=true&connection_limit=1`,
  HOMOLOG_DIRECT_URL: `postgresql://nvhub_homolog_migrator:synthetic@db.${ref}.supabase.co:5432/postgres?schema=public&sslmode=require`,
  HOMOLOG_AUTH_SECRET: 'synthetic-exclusive-secret-32-characters', HOMOLOG_TEST_PASSWORD: 'synthetic-password-123',
};
let passed = 0;
function check(name, run) { run(); passed++; console.log(`PASS guard: ${name}`); }
function denied(name, mutate, code, operation = 'inspect', deny = {}) {
  check(name, () => {
    const m = structuredClone(manifest), s = { ...secrets };
    mutate(m, s);
    assert.throws(() => validateConfiguration(m, s, operation, inventory, deny, now), error => error instanceof HomologationError && error.message === code);
  });
}
check('configuração sintética válida', () => validateConfiguration(manifest, secrets, 'inspect', inventory, {}, now));
const updatedInventory = await migrationInventory();
check('baseline antiga não autoriza a migration nova', () => {
  assert.throws(() => validateConfiguration({ ...manifest, migrationDigest: updatedInventory.digest }, secrets, 'migrate', updatedInventory, {}, now), /migration-review-required/);
});
denied('ambiente ausente', m => { m.environment = 'production'; }, 'environment-required');
denied('identidade ausente', m => { m.databaseIdentity = ''; }, 'identity-required');
denied('isolamento não confirmado', m => { m.isolation.separateProjectConfirmed = false; }, 'isolation-approval-required');
denied('Data API não revisada', m => { m.isolation.dataApiDisabledConfirmed = false; }, 'data-api-review-required');
denied('schema existente não revisado', m => { m.schemaState = 'existing'; }, 'existing-schema-review-required', 'migrate');
denied('aprovação sem responsável', m => { m.authorization.approvedBy = ''; }, 'authorization-required');
denied('autorização expirada', m => { m.authorization.expiresAt = new Date(now - 1).toISOString(); }, 'authorization-expired-or-invalid');
denied('aprovação futura', m => { m.authorization.approvedAt = new Date(now + 1).toISOString(); }, 'authorization-expired-or-invalid');
denied('prazo maior que quatro horas', m => { m.authorization.expiresAt = new Date(now + 5 * 3600000).toISOString(); }, 'authorization-expired-or-invalid');
denied('escopo insuficiente', m => { m.authorization.operations = ['inspect']; }, 'operation-not-authorized', 'provision');
denied('operação desconhecida', () => {}, 'operation-unknown', 'reset');
denied('checksum alterado', m => { m.migrationDigest = 'changed'; }, 'migration-review-required');
denied('template não preenchido', (_m, s) => { s.HOMOLOG_AUTH_SECRET = 'GERAR_SEGREDO'; }, 'scoped-secrets-required');
denied('URL inválida', (_m, s) => { s.HOMOLOG_DATABASE_URL = 'invalid'; }, 'connection-format');
denied('protocolo inválido', (_m, s) => { s.HOMOLOG_DATABASE_URL = s.HOMOLOG_DATABASE_URL.replace('postgresql:', 'http:'); }, 'connection-protocol');
denied('Railway histórica', (_m, s) => { s.HOMOLOG_DATABASE_URL = s.HOMOLOG_DATABASE_URL.replace(manifest.runtime.host, 'historical.proxy.rlwy.net'); }, 'railway-forbidden');
denied('projeto de produção conhecido', m => { m.projectRef = 'jtbithltxaqfnhjadsjt'; }, 'production-project-forbidden');
denied('produção descoberta nos envs', () => {}, 'production-project-forbidden', 'inspect', { projects: [ref] });
denied('host diferente do aprovado', m => { m.runtime.host = 'other.pooler.supabase.com'; }, 'endpoint-mismatch');
denied('banco diferente do aprovado', m => { m.runtime.database = 'other'; }, 'database-mismatch');
denied('role administrativa', m => { m.runtime.role = 'postgres'; }, 'dedicated-role-required');
denied('usuário de outro projeto', (_m, s) => { s.HOMOLOG_DATABASE_URL = s.HOMOLOG_DATABASE_URL.replace(ref, 'zzzzzzzzzzzzzzzzzzzz'); }, 'project-user-mismatch');
denied('SSL ausente', (_m, s) => { s.HOMOLOG_DATABASE_URL = s.HOMOLOG_DATABASE_URL.replace('&sslmode=require', ''); }, 'ssl-required');
denied('schema ausente', (_m, s) => { s.HOMOLOG_DIRECT_URL = s.HOMOLOG_DIRECT_URL.replace('schema=public&', ''); }, 'explicit-schema-required');
denied('opção oculta', (_m, s) => { s.HOMOLOG_DIRECT_URL += '&options=hidden'; }, 'connection-option-forbidden');
denied('opção duplicada', (_m, s) => { s.HOMOLOG_DATABASE_URL += '&schema=other'; }, 'connection-option-forbidden');
denied('pool de runtime incorreto', (_m, s) => { s.HOMOLOG_DATABASE_URL = s.HOMOLOG_DATABASE_URL.replace('connection_limit=1', 'connection_limit=10'); }, 'runtime-pool-required');
denied('segredo reutilizado', () => {}, 'exclusive-auth-secret-required', 'inspect', { authSecrets: [secrets.HOMOLOG_AUTH_SECRET] });
denied('senha sintética curta', (_m, s) => { s.HOMOLOG_TEST_PASSWORD = 'short'; }, 'test-password-required');
denied('origem remota', m => { m.appOrigin = 'https://example.invalid'; }, 'local-app-origin-required');
const context = validateConfiguration(manifest, secrets, 'inspect', inventory, {}, now);
const live = kind => ({ metadata: { database: 'postgres', schema: 'public', role: manifest[kind].role, superuser: false, createdb: false, createrole: false, bypassrls: false, member_of_other_roles: false, schema_create: kind === 'migration', marker_write: false }, identity: [{ identity: manifest.databaseIdentity, project_ref: ref, environment: 'homologacao' }], tables: [], migrations: [], permissions: [], nullable: undefined });
function liveDenied(name, mutate, code, kind = 'runtime', complete = false) {
  check(name, () => { const result = live(kind); mutate(result); assert.throws(() => validateConnection(result, context, kind, complete), error => error instanceof HomologationError && error.message === code); });
}
check('destino vazio com marcador válido', () => validateConnection(live('migration'), context, 'migration'));
liveDenied('banco real diferente', r => { r.metadata.database = 'other'; }, 'live-destination-mismatch');
liveDenied('superusuário real', r => { r.metadata.superuser = true; }, 'role-too-privileged');
liveDenied('bypass RLS real', r => { r.metadata.bypassrls = true; }, 'role-too-privileged');
liveDenied('role herdável ou assumível', r => { r.metadata.member_of_other_roles = true; }, 'role-membership-forbidden');
liveDenied('marcador gravável', r => { r.metadata.marker_write = true; }, 'marker-must-be-readonly');
liveDenied('runtime com CREATE', r => { r.metadata.schema_create = true; }, 'schema-privilege-mismatch');
liveDenied('marcador de outro projeto', r => { r.identity[0].project_ref = 'zzzzzzzzzzzzzzzzzzzz'; }, 'live-marker-mismatch');
liveDenied('marcador ausente', r => { r.identity = []; }, 'live-marker-mismatch');
liveDenied('tabela inesperada no vazio', r => { r.tables = ['unrelated_real_data']; }, 'database-not-empty');
function completeResult(kind) { return { ...live(kind), tables: [...TABLES, '_prisma_migrations'], nullable: 'YES', migrations: inventory.migrations.map(row => ({ migration_name: row.name, checksum: row.sha256, finished_at: new Date(), rolled_back_at: null })), permissions: [...TABLES.map(name => ({ name, dml: true, truncate: false, trigger: false, owns_table: false, read: true, write: true })), { name: '_prisma_migrations', read: false, write: false }] }; }
check('histórico completo consistente', () => validateConnection(completeResult('migration'), context, 'migration', true));
check('runtime DML sem acesso ao histórico', () => validateConnection(completeResult('runtime'), context, 'runtime', true));
for (const [name, mutate, code, kind] of [
  ['histórico divergente', r => { r.migrations[0].checksum = 'changed'; }, 'migration-history-mismatch', 'migration'],
  ['migration não concluída', r => { r.migrations[0].finished_at = null; }, 'migration-history-mismatch', 'migration'],
  ['audit ainda NOT NULL', r => { r.nullable = 'NO'; }, 'audit-nullability-mismatch', 'migration'],
  ['runtime dono da tabela', r => { r.permissions[0].owns_table = true; }, 'runtime-table-privilege-mismatch', 'runtime'],
  ['runtime com TRUNCATE', r => { r.permissions[0].truncate = true; }, 'runtime-table-privilege-mismatch', 'runtime'],
  ['runtime com TRIGGER', r => { r.permissions[0].trigger = true; }, 'runtime-table-privilege-mismatch', 'runtime'],
  ['runtime lê histórico', r => { r.permissions.find(row => row.name === '_prisma_migrations').read = true; }, 'runtime-history-access-forbidden', 'runtime'],
  ['metadados de privilégio incompletos', r => { delete r.permissions[0].trigger; }, 'runtime-table-privilege-mismatch', 'runtime'],
  ['metadados do histórico incompletos', r => { r.permissions = r.permissions.filter(row => row.name !== '_prisma_migrations'); }, 'runtime-history-access-forbidden', 'runtime'],
]) check(name, () => { const r = completeResult(kind); mutate(r); assert.throws(() => validateConnection(r, context, kind, true), error => error instanceof HomologationError && error.message === code); });
console.log(`${passed} verificações puras aprovadas; nenhuma conexão PostgreSQL.`);
await import('./test-homolog-local-guards.mjs');
