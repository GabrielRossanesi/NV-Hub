import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assessRuntime, runtimePermissions, validateGate2CContext } from './homologacao/gate2c-local.mjs';
import { DATABASE_ID, DIGEST } from './homologacao/gate2b-local.mjs';
import { LOCAL_INSTANCE, TABLES } from './homologacao/guard.mjs';
import { provision, fixtureScope, ORGANIZATIONS, USERS } from './homologacao/synthetic.mjs';
import { cleanupRun, validateRunClaim } from './homologacao/cleanup-local.mjs';
import { requestContext } from './gate2c-run-local.mjs';

// In-memory doubles only; no PrismaClient, sockets or real SQL execution.
let passed = 0;
async function check(name, run) { await run(); passed++; console.log(`PASS gate2c isolated: ${name}`); }
const runId = '33333333-3333-4333-8333-333333333333';
const context = { manifest: { targetMode: 'postgres-local', databaseIdentity: DATABASE_ID, instance: { systemIdentifier: LOCAL_INSTANCE }, migrationDigest: DIGEST, schemaState: 'existing', appOrigin: 'http://127.0.0.1:3002', authorization: { runId, operations: ['integration','fault-injection','inspect','cleanup'] } }, secrets: { HOMOLOG_TEST_PASSWORD: 'synthetic-only-test-password' } };
const ready = () => ({ roles: [{ role: 'nvhub_homolog_runtime', login: true, limit: 8, connect: true, ...Object.fromEntries(['superuser','createdb','createrole','replication','bypassrls','inherit','membership','database_write','schema_create','marker_write'].map(k => [k,false])) }], permissions: [...TABLES,'_prisma_migrations'].map(name => ({ name, read: name !== '_prisma_migrations', write: name !== '_prisma_migrations', dml: name !== '_prisma_migrations', excessive: false, owns: false })) });
await check('exact pinned context', () => validateGate2CContext(context));
for (const [key,value] of [['targetMode','supabase-isolated'],['databaseIdentity',runId],['migrationDigest','changed'],['schemaState','empty']]) await check(`reject context ${key}`, () => { const c=structuredClone(context); c.manifest[key]=value; assert.throws(()=>validateGate2CContext(c)); });
await check('reject physical identity mismatch', () => { const c=structuredClone(context); c.manifest.instance.systemIdentifier='1'; assert.throws(()=>validateGate2CContext(c)); });
await check('migration authorization forbidden in Gate 2C', () => { const c=structuredClone(context); c.manifest.authorization.operations.push('migrate'); assert.throws(()=>validateGate2CContext(c)); });
await check('runtime readiness does not claim authentication', () => { const r=assessRuntime(ready()); assert.equal(r.runtimePrivilegesVerified,true); assert.equal(r.runtimeAuthenticationVerified,false); });
for (const flag of ['superuser','createdb','createrole','replication','bypassrls','inherit','membership','database_write','schema_create','marker_write']) await check(`reject runtime ${flag}`,()=>{const r=ready();r.roles[0][flag]=true;assert.throws(()=>assessRuntime(r));});
for (const key of ['read','write','owns']) await check(`reject history ${key}`,()=>{const r=ready();r.permissions.at(-1)[key]=true;assert.throws(()=>assessRuntime(r));});
await check('missing DML explicitly blocks readiness without granting',()=>{const r=ready();r.permissions[0].dml=false;assert.deepEqual(assessRuntime(r).missingDml,[TABLES[0]]);});
await check('runtime DDL permissions rejected',()=>{const r=ready();r.permissions[0].excessive=true;assert.throws(()=>assessRuntime(r));});
await check('runtime permission inspector is read only',async()=>{
  const calls=[]; const tx={ $executeRawUnsafe:async s=>calls.push(s), $queryRawUnsafe:async s=>{calls.push(s);return [];} };
  await runtimePermissions({$transaction:async fn=>fn(tx)});
  assert.equal(calls[0],'SET TRANSACTION READ ONLY');assert.ok(calls.every(s=>/^(SELECT|SET TRANSACTION READ ONLY|SET LOCAL)/.test(s)));assert.equal(calls.length,4);
});
await check('invalid namespace rejected',()=>assert.throws(()=>fixtureScope('../../production')));
await check('three independent tenants and separate run IDs',()=>{assert.equal(ORGANIZATIONS.length,6);assert.equal(USERS.length,13);const a=fixtureScope(runId),b=fixtureScope('44444444-4444-4444-8444-444444444444');assert.ok(a.organizations.every(x=>!b.organizations.includes(x)));});

function memory(seedExisting=false) {
  const inserted={},calls=[];let deleted=false;
  const tx={$executeRawUnsafe:async s=>calls.push(s),$queryRawUnsafe:async s=>{calls.push(s);if(s.includes('AS violations'))return [{violations:0}];if(s.includes('AS count'))return [{count:0}];return [];}};
  for(const model of ['organization','organizationFeature','user','account','member','client','task','taskNote','publication','auditLog','session','invitation','verification']) tx[model]={
    count:async()=>seedExisting ? 1 : 0,
    create:async({data})=>{(inserted[model]??=[]).push(data);return data;},
    deleteMany:async args=>{assert.ok(args.where && Object.keys(args.where).length===1);calls.push({model,where:args.where});deleted=true;return {count:1};}
  };
  return {tx,inserted,calls,get deleted(){return deleted;},client:{$transaction:async fn=>fn(tx)}};
}
await check('synthetic fixture has own users and records A/B/C',async()=>{
  const m=memory();await provision(m.client,context);const id=key=>fixtureScope(runId).organizations[ORGANIZATIONS.indexOf(key)];
  assert.equal(m.inserted.organization.length,6);assert.equal(m.inserted.user.length,13);assert.equal(m.inserted.member.length,14);assert.equal(m.inserted.client.length,6);
  for(const key of ['A','B','C']){const org=id(key);for(const model of ['task','taskNote','publication','auditLog'])assert.ok(m.inserted[model].some(r=>r.organizationId===org));}
  assert.ok(m.inserted.user.every(u=>u.email.endsWith('@example.invalid') && u.email===u.email.toLowerCase()));assert.ok(m.inserted.account.every(a=>a.password!==context.secrets.HOMOLOG_TEST_PASSWORD));assert.equal(m.deleted,false);
});
await check('namespace collision aborts before first insert',async()=>{const m=memory(true);await assert.rejects(provision(m.client,context),/fresh-test-namespace/);assert.deepEqual(m.inserted,{});});
await check('cleanup claim must match run and exact marker',()=>{validateRunClaim({runId,databaseIdentity:DATABASE_ID,operation:'integration'},context);assert.throws(()=>validateRunClaim({runId,databaseIdentity:'wrong',operation:'integration'},context));});
await check('cleanup plan performs no locks/deletes',async()=>{const m=memory();const r=await cleanupRun(m.client,runId);assert.equal(r.databaseWritesPerformed,false);assert.equal(m.calls[0],'SET TRANSACTION READ ONLY');assert.equal(m.deleted,false);assert.ok(!m.calls.some(s=>typeof s==='string'&&s.startsWith('LOCK')));});
await check('cleanup apply limited to explicit run filters and checks again',async()=>{const m=memory();const r=await cleanupRun(m.client,runId,true);assert.equal(r.databaseWritesPerformed,true);assert.ok(m.calls.some(s=>typeof s==='string'&&s.startsWith('LOCK')));assert.equal(m.calls.filter(x=>x.model).length,13);assert.ok(Object.values(r.after).every(n=>n===0));});
await check('foreign boundary blocks all cleanup deletes',async()=>{const m=memory();m.tx.$queryRawUnsafe=async()=>[{violations:1}];await assert.rejects(cleanupRun(m.client,runId,true),/cross-boundary/);assert.equal(m.deleted,false);});
await check('leftover fault trigger blocks all cleanup deletes',async()=>{const m=memory();m.tx.$queryRawUnsafe=async s=>s.includes('AS violations')?[{violations:0}]:[{count:1}];await assert.rejects(cleanupRun(m.client,runId,true),/fault-artifact/);assert.equal(m.deleted,false);});
await check('residual data rejects cleanup transaction',async()=>{const m=memory(true);await assert.rejects(cleanupRun(m.client,runId,true),/residual-stop/);});
await check('Plan wrapper has no Apply route',async()=>{const s=await readFile(new URL('./gate2c-postgresql-local.ps1',import.meta.url),'utf8');assert.ok(s.includes("ValidateSet('Plan')"));assert.ok(s.includes('-Mode Verify -Gate2CReadOnly'));});
const request={operation:'Integration',runId,approvalId:'22222222-2222-4222-8222-222222222222',authorized:true,faultInjection:true,runtimePassword:'synthetic#runtime',migratorPassword:'synthetic#migrator'};
await check('launcher URLs cannot be replaced by supplied destinations',()=>{const r=requestContext({...request,host:'railway.app',database:'ecommerce'});for(const key of ['HOMOLOG_DATABASE_URL','HOMOLOG_DIRECT_URL']){const u=new URL(r.secrets[key]);assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'5432');assert.equal(u.pathname,'/nvhub_homologacao');}assert.notEqual(r.secrets.HOMOLOG_AUTH_SECRET,requestContext(request).secrets.HOMOLOG_AUTH_SECRET);});
await check('launcher requires separate authorization and fault scope',()=>{assert.throws(()=>requestContext({...request,authorized:false}));assert.throws(()=>requestContext({...request,faultInjection:false}));assert.throws(()=>requestContext({...request,operation:'Http'}));});
await check('cleanup Plan has no write authorization',()=>{const r=requestContext({...request,operation:'CleanupPlan',authorized:false,faultInjection:false});assert.deepEqual(r.manifest.authorization.operations,['inspect']);});
await check('write launcher accepts no migration operation',()=>assert.throws(()=>requestContext({...request,operation:'Migrate'})));
await check('runtime grants SQL pins digest, marker and one transaction',async()=>{const s=await readFile(new URL('./homologacao/grants-postgres-local.sql',import.meta.url),'utf8');assert.ok(s.includes(DIGEST));assert.ok(s.includes(DATABASE_ID));assert.equal((s.match(/^BEGIN;/gm)||[]).length,1);assert.ok(s.indexOf('AS grants_safe')<s.indexOf('GRANT SELECT'));assert.ok(!/GRANT (?:ALL|TRUNCATE|CREATE)/.test(s));assert.ok(!/REVOKE ALL/.test(s));});
console.log(`GATE2C_ISOLATED_OK: ${passed}; postgresqlWrites=0; realConnections=0`);
