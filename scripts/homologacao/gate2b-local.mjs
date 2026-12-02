import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { ROOT, LOCAL_INSTANCE, TABLES, HomologationError, migrationInventory } from './guard.mjs';

export const DATABASE_ID = '85d36568-0231-442b-a999-2553f0d2b8cb';
export const MIGRATOR = 'nvhub_homolog_migrator';
export const DIGEST = '932b0aa7fa56a78166943f5be347833bc0c86f2ef774f2b266438b2caf9496f4';
export const SCHEMA_HASH = '5e555953e1bbbf0791c91fcd5040b5d75308a2bd0b0df5903d69ff5becad5f05';
export const LOCK_HASH = '99836963713b4f5b269ad49af0ed3d7b0b2e336115c2f92dc9ac683d139d0900';
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const requireState = (ok, code) => { if (!ok) throw new HomologationError(code); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function childEnvironment(url) {
  const allowed=/^(PATH|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|PATHEXT|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMFILES|PROGRAMW6432|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|TZ)$/i;
  return {...Object.fromEntries(Object.entries(process.env).filter(([k])=>allowed.test(k))), DATABASE_URL:url,DIRECT_URL:url,PRISMA_HIDE_UPDATE_MESSAGE:'1',CHECKPOINT_DISABLE:'1',NO_COLOR:'1'};
}
export function localUrl(password) {
  requireState(typeof password === 'string' && password.length > 0 && !/[\0\r\n]/.test(password), 'gate2b-password-required');
  return `postgresql://${MIGRATOR}:${encodeURIComponent(password)}@127.0.0.1:5432/nvhub_homologacao?schema=public&sslmode=disable&connection_limit=1&connect_timeout=10&pool_timeout=10`;
}
export function validateLocalUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { throw new HomologationError('gate2b-url-invalid'); }
  requireState(url.protocol === 'postgresql:' && url.hostname === '127.0.0.1' && url.port === '5432' && url.pathname === '/nvhub_homologacao' && url.username === MIGRATOR && url.password && !url.hash, 'gate2b-local-migrator-only');
  requireState(same([...url.searchParams], [['schema','public'],['sslmode','disable'],['connection_limit','1'],['connect_timeout','10'],['pool_timeout','10']]), 'gate2b-url-options');
}
export async function reviewedSources() {
  for (const name of ['prisma','@prisma/client']) {
    const pkg=JSON.parse(await readFile(resolve(ROOT,'node_modules',name,'package.json'),'utf8'));
    requireState(pkg.version === '6.19.3','gate2b-prisma-version-changed');
  }
  const inventory = await migrationInventory();
  const schema = await readFile(resolve(ROOT, 'prisma/schema.prisma'));
  const lock = await readFile(resolve(ROOT, 'prisma/migrations/migration_lock.toml'));
  requireState(inventory.digest === DIGEST && inventory.migrations.length === 9 && sha256(schema) === SCHEMA_HASH && sha256(lock) === LOCK_HASH, 'gate2b-reviewed-files-changed');
  const sources = [];
  for (const row of inventory.migrations) {
    const directory = resolve(ROOT, 'prisma/migrations', row.name);
    requireState(same((await readdir(directory)).sort(), ['migration.sql']), 'gate2b-unreviewed-migration-file');
    const sql = await readFile(resolve(directory, 'migration.sql'));
    requireState(sha256(sql) === row.sha256, 'gate2b-source-raced');
    sources.push({ ...row, sql });
  }
  return { inventory, schema, lock, sources, expected: parseReviewedSql(sources.map(row => row.sql.toString('utf8')).join('\n')) };
}

// Limited to the exact, hash-pinned grammar reviewed here. Not a general SQL validator.
export function parseReviewedSql(source) {
  const state = { tables: {}, indexes: {}, foreignKeys: {} };
  const sql = source.replace(/^\s*--.*$/gm, '');
  const names = text => [...text.matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const column = text => {
    const m = /^"(\w+)"\s+(TEXT|BOOLEAN|TIMESTAMP\(3\)|INTEGER|JSONB)(.*)$/s.exec(text.trim());
    requireState(m, 'gate2b-unrecognized-column');
    const type = { TEXT:'text', BOOLEAN:'boolean', 'TIMESTAMP(3)':'timestamp(3) without time zone', INTEGER:'integer', JSONB:'jsonb' }[m[2]];
    return [m[1], { type, nullable: !/\bNOT NULL\b/.test(m[3]), default: /\bDEFAULT\s+(.+)$/.exec(m[3].trim())?.[1] ?? null }];
  };
  for (const part of sql.split(';').map(s => s.trim()).filter(Boolean)) {
    let m;
    if ((m = /^CREATE TABLE "(\w+)" \(([\s\S]+)\)$/.exec(part))) {
      requireState(!state.tables[m[1]], 'gate2b-duplicate-table');
      const body = m[2];
      const pk = /CONSTRAINT "(\w+)" PRIMARY KEY \(([^)]+)\)/.exec(body);
      requireState(pk, 'gate2b-primary-key-missing');
      const columns = Object.fromEntries(body.slice(0, pk.index).replace(/,\s*$/, '').split(',').map(column));
      state.tables[m[1]] = { columns, primaryKey: { name: pk[1], columns: names(pk[2]) } };
    } else if ((m = /^CREATE (UNIQUE )?INDEX "(\w+)" ON "(\w+)"\(([^)]+)\)$/.exec(part))) {
      const columns = names(m[4]);
      requireState(state.tables[m[3]] && columns.every(c => state.tables[m[3]].columns[c]) && !state.indexes[m[2]], 'gate2b-index-dependency');
      state.indexes[m[2]] = { table: m[3], unique: !!m[1], columns };
    } else if ((m = /^ALTER TABLE "(\w+)" ADD CONSTRAINT "(\w+)" FOREIGN KEY \(([^)]+)\) REFERENCES "(\w+)"\(([^)]+)\) ON DELETE (CASCADE|SET NULL) ON UPDATE CASCADE$/.exec(part))) {
      const columns = names(m[3]), referencedColumns = names(m[5]);
      requireState(state.tables[m[1]] && state.tables[m[4]] && columns.every(c => state.tables[m[1]].columns[c]) && referencedColumns.every(c => state.tables[m[4]].columns[c]) && !state.foreignKeys[m[2]], 'gate2b-foreign-key-dependency');
      state.foreignKeys[m[2]] = { table:m[1], columns, referencedTable:m[4], referencedColumns, deleteAction:m[6], updateAction:'CASCADE' };
    } else if ((m = /^ALTER TABLE "(\w+)" ADD COLUMN\s+([\s\S]+)$/.exec(part))) {
      requireState(state.tables[m[1]], 'gate2b-alter-before-create');
      for (const entry of m[2].split(/,\s*ADD COLUMN\s+/).map(column)) {
        requireState(!state.tables[m[1]].columns[entry[0]], 'gate2b-duplicate-column');
        state.tables[m[1]].columns[entry[0]] = entry[1];
      }
    } else if ((m = /^ALTER TABLE "audit_log" ALTER COLUMN "userId" DROP NOT NULL$/.exec(part))) {
      requireState(state.tables.audit_log?.columns.userId?.nullable === false, 'gate2b-nullability-order');
      state.tables.audit_log.columns.userId.nullable = true;
    } else { throw new HomologationError('gate2b-unrecognized-sql'); }
  }
  return state;
}

export function validateSnapshot(snapshot, inventory, expected, mode) {
  const { meta, marker, instance } = snapshot;
  requireState(meta?.database === 'nvhub_homologacao' && meta.role === MIGRATOR && meta.schema === 'public' && meta.address === '127.0.0.1' && meta.port === 5432 && meta.databaseOwner === 'postgres', 'gate2b-live-destination');
  requireState(meta.login === true && meta.connectionLimit === 3 && meta.schemaCreate === true && same(meta.creatableSchemas, ['public']), 'gate2b-migrator-grants');
  requireState(['superuser','createDatabase','createRole','replication','bypassRls','inherit','memberOfOtherRoles','hasMembers','databaseCreateOrTemp','markerWrite','controlCreate'].every(k => meta[k] === false), 'gate2b-migrator-excess-privilege');
  requireState(marker?.length === 1 && marker[0].identity === DATABASE_ID && marker[0].environment === 'homologacao' && marker[0].target_mode === 'postgres-local' && marker[0].database_name === meta.database && marker[0].instance_system_identifier === LOCAL_INSTANCE, 'gate2b-live-marker');
  requireState(instance?.system_identifier === LOCAL_INSTANCE && instance.server_major === 16 && instance.address === '127.0.0.1' && instance.port === 5432 && instance.hba_isolated === true && instance.control_protected === true && instance.database_privileges_limited === true, 'gate2b-live-instance-isolation');
  requireState(snapshot.unexpectedSchemas.length === 0, 'gate2b-unexpected-schema');
  const names = snapshot.relations.map(row => row.name).sort();
  if (!snapshot.historyExists) {
    requireState(mode !== 'Verify' && names.length === 0 && snapshot.history.length === 0, 'gate2b-not-pristine');
    return 'ready-for-first-deploy';
  }
  requireState(snapshot.history.length === 9, 'gate2b-partial-history-manual-review');
  for (const [i, row] of snapshot.history.entries()) {
    requireState(row.migration_name === inventory.migrations[i].name && inventory.migrations[i].acceptedChecksums.includes(row.checksum) && row.finished_at && !row.rolled_back_at, 'gate2b-history-failed-or-divergent');
    if (i) requireState(new Date(row.started_at) >= new Date(snapshot.history[i-1].finished_at), 'gate2b-history-order');
  }
  requireState(same(names, [...TABLES,'_prisma_migrations'].sort()) && snapshot.relations.every(row => row.kind === 'r' && row.owner === MIGRATOR), 'gate2b-relations-owner');
  for (const [table, definition] of Object.entries(expected.tables)) {
    const columns = snapshot.columns.filter(row => row.table === table);
    requireState(columns.length === Object.keys(definition.columns).length, 'gate2b-column-count');
    for (const [name, column] of Object.entries(definition.columns)) {
      const actual = columns.find(row => row.name === name);
      const normalizeDefault = value => typeof value === 'string' ? value.replace(/::text$/, '') : value;
      requireState(actual && actual.type === column.type && actual.nullable === column.nullable && normalizeDefault(actual.default) === normalizeDefault(column.default), 'gate2b-column-definition');
    }
    const pk = snapshot.primaryKeys.find(row => row.table === table);
    requireState(pk?.name === definition.primaryKey.name && same(pk.columns, definition.primaryKey.columns), 'gate2b-primary-key');
  }
  const indexes = snapshot.indexes.filter(row => row.table !== '_prisma_migrations' && !row.primary);
  requireState(indexes.length === Object.keys(expected.indexes).length, 'gate2b-index-count');
  for (const [name, definition] of Object.entries(expected.indexes)) {
    const actual = indexes.find(row => row.name === name);
    requireState(actual && actual.table === definition.table && actual.unique === definition.unique && same(actual.columns, definition.columns) && actual.valid === true && actual.method === 'btree' && actual.predicate === null && actual.expressions === null, 'gate2b-index-definition');
  }
  requireState(snapshot.foreignKeys.length === Object.keys(expected.foreignKeys).length, 'gate2b-foreign-key-count');
  for (const [name, definition] of Object.entries(expected.foreignKeys)) {
    const actual = snapshot.foreignKeys.find(row => row.name === name);
    requireState(actual?.valid === true && Object.entries(definition).every(([key,value]) => same(actual[key],value)), 'gate2b-foreign-key-definition');
  }
  return 'nine-migrations-verified';
}

export async function readSnapshot(client) {
  return client.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    const [meta] = await tx.$queryRawUnsafe(`SELECT current_database() AS database, current_user AS role, current_schema() AS schema,
      host(inet_server_addr()) AS address, inet_server_port() AS port, pg_get_userbyid(d.datdba) AS "databaseOwner",
      r.rolcanlogin AS login, r.rolconnlimit AS "connectionLimit", r.rolsuper AS superuser, r.rolcreatedb AS "createDatabase", r.rolcreaterole AS "createRole", r.rolreplication AS replication, r.rolbypassrls AS "bypassRls", r.rolinherit AS inherit,
      EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) AS "memberOfOtherRoles", EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=r.oid) AS "hasMembers",
      has_database_privilege(current_user,current_database(),'CREATE,TEMP') AS "databaseCreateOrTemp",
      has_schema_privilege(current_user,'public','CREATE') AS "schemaCreate", has_schema_privilege(current_user,'nvhub_homologacao_control','CREATE') AS "controlCreate",
      has_table_privilege(current_user,'nvhub_homologacao_control.identity','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') AS "markerWrite",
      ARRAY(SELECT nspname::text FROM pg_namespace WHERE has_schema_privilege(current_user,oid,'CREATE') ORDER BY nspname) AS "creatableSchemas"
      FROM pg_roles r JOIN pg_database d ON d.datname=current_database() WHERE r.rolname=current_user`);
    const marker = await tx.$queryRawUnsafe('SELECT identity::text,environment,target_mode,database_name,instance_system_identifier FROM nvhub_homologacao_control.identity');
    const [instance] = await tx.$queryRawUnsafe('SELECT * FROM nvhub_homologacao_control.inspect_instance()');
    const unexpectedSchemas = await tx.$queryRawUnsafe("SELECT nspname FROM pg_namespace WHERE nspname NOT IN ('public','nvhub_homologacao_control','information_schema') AND nspname NOT LIKE 'pg_%'");
    const relations = await tx.$queryRawUnsafe("SELECT c.relname AS name,c.relkind::text AS kind,pg_get_userbyid(c.relowner) AS owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S') ORDER BY c.relname");
    const historyExists = relations.some(row => row.name === '_prisma_migrations' && row.kind === 'r');
    const history = historyExists ? await tx.$queryRawUnsafe('SELECT migration_name,checksum,started_at,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY migration_name,started_at') : [];
    const columns = await tx.$queryRawUnsafe(`SELECT c.relname AS table,a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,NOT a.attnotnull AS nullable,pg_get_expr(d.adbin,d.adrelid) AS default FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE n.nspname='public' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped`);
    const primaryKeys = await tx.$queryRawUnsafe(`SELECT c.conname AS name,t.relname AS table,ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.num ORDER BY k.ord) AS columns FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND c.contype='p'`);
    const indexes = await tx.$queryRawUnsafe(`SELECT i.relname AS name,t.relname AS table,x.indisunique AS unique,x.indisprimary AS primary,x.indisvalid AS valid,am.amname AS method,pg_get_expr(x.indpred,x.indrelid) AS predicate,pg_get_expr(x.indexprs,x.indrelid) AS expressions,ARRAY(SELECT a.attname::text FROM unnest(x.indkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.num ORDER BY k.ord) AS columns FROM pg_index x JOIN pg_class t ON t.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_am am ON am.oid=i.relam JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public'`);
    const foreignKeys = await tx.$queryRawUnsafe(`SELECT c.conname AS name,t.relname AS table,r.relname AS "referencedTable",c.convalidated AS valid,CASE c.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' ELSE c.confdeltype::text END AS "deleteAction",CASE c.confupdtype WHEN 'c' THEN 'CASCADE' ELSE c.confupdtype::text END AS "updateAction",ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.num ORDER BY k.ord) AS columns,ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum=k.num ORDER BY k.ord) AS "referencedColumns" FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_class r ON r.oid=c.confrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND c.contype='f'`);
    return {meta,marker,instance,unexpectedSchemas,relations,historyExists,history,columns,primaryKeys,indexes,foreignKeys};
  }, { maxWait:10000, timeout:30000 });
}
