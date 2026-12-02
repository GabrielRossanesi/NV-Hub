import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ROOT, LOCAL_INSTANCE } from './homologacao/guard.mjs';
import { DATABASE_ID, MIGRATOR, reviewedSources, validateSnapshot, localUrl, validateLocalUrl, childEnvironment, parseReviewedSql, readSnapshot } from './homologacao/gate2b-local.mjs';
const review=await reviewedSources();
let passed=0;
function check(name,run){run();passed++;console.log(`PASS gate2b: ${name}`);}
function pristine(){return {meta:{database:'nvhub_homologacao',role:MIGRATOR,schema:'public',address:'127.0.0.1',port:5432,databaseOwner:'postgres',login:true,connectionLimit:3,schemaCreate:true,creatableSchemas:['public'],superuser:false,createDatabase:false,createRole:false,replication:false,bypassRls:false,inherit:false,memberOfOtherRoles:false,hasMembers:false,databaseCreateOrTemp:false,markerWrite:false,controlCreate:false},marker:[{identity:DATABASE_ID,environment:'homologacao',target_mode:'postgres-local',database_name:'nvhub_homologacao',instance_system_identifier:LOCAL_INSTANCE}],instance:{system_identifier:LOCAL_INSTANCE,server_major:16,address:'127.0.0.1',port:5432,hba_isolated:true,control_protected:true,database_privileges_limited:true},unexpectedSchemas:[],relations:[],historyExists:false,history:[],columns:[],primaryKeys:[],indexes:[],foreignKeys:[]};}
function completed(){
  const s=pristine();s.historyExists=true;
  s.history=review.inventory.migrations.map((row,i)=>({migration_name:row.name,checksum:row.sha256,started_at:new Date(1000+i*2000).toISOString(),finished_at:new Date(2000+i*2000).toISOString(),rolled_back_at:null}));
  s.relations=[...Object.keys(review.expected.tables),'_prisma_migrations'].map(name=>({name,kind:'r',owner:MIGRATOR}));
  for(const [table,t] of Object.entries(review.expected.tables)){
    s.columns.push(...Object.entries(t.columns).map(([name,c])=>({table,name,...c,default:c.default?.startsWith("'")?`${c.default}::text`:c.default})));
    s.primaryKeys.push({table,...t.primaryKey});
  }
  s.indexes=Object.entries(review.expected.indexes).map(([name,i])=>({name,...i,primary:false,valid:true,method:'btree',predicate:null,expressions:null}));
  s.foreignKeys=Object.entries(review.expected.foreignKeys).map(([name,f])=>({name,...f,valid:true}));return s;
}
const validate=(s,mode='Plan')=>validateSnapshot(s,review.inventory,review.expected,mode);
check('first deploy requires pristine public and absent history',()=>assert.equal(validate(pristine()),'ready-for-first-deploy'));
check('nine completed migrations and full supported metadata',()=>assert.equal(validate(completed(),'Verify'),'nine-migrations-verified'));
function denied(name,mutate,code,source=pristine,mode='Plan') {check(name,()=>{const s=source();mutate(s);assert.throws(()=>validate(s,mode),e=>e.message===code);});}
for(const [field,value] of [['database','ecommerce'],['role','postgres'],['address','localhost'],['port',6543],['schema','other'],['databaseOwner',MIGRATOR]])denied(`destination ${field}`,s=>{s.meta[field]=value;},'gate2b-live-destination');
for(const flag of ['superuser','createDatabase','createRole','replication','bypassRls','inherit','memberOfOtherRoles','hasMembers','databaseCreateOrTemp','markerWrite','controlCreate'])denied(`excess privilege ${flag}`,s=>{s.meta[flag]=true;},'gate2b-migrator-excess-privilege');
denied('CREATE outside public',s=>s.meta.creatableSchemas.push('other'),'gate2b-migrator-grants');
denied('LOGIN absent',s=>{s.meta.login=false;},'gate2b-migrator-grants');
denied('wrong marker',s=>{s.marker[0].identity='11111111-1111-4111-8111-111111111111';},'gate2b-live-marker');
denied('missing marker',s=>{s.marker=[];},'gate2b-live-marker');
denied('duplicate marker',s=>s.marker.push({...s.marker[0]}),'gate2b-live-marker');
denied('wrong instance',s=>{s.instance.system_identifier='1';},'gate2b-live-instance-isolation');
for(const flag of ['hba_isolated','control_protected','database_privileges_limited'])denied(flag,s=>{s.instance[flag]=false;},'gate2b-live-instance-isolation');
denied('foreign schema',s=>s.unexpectedSchemas.push({nspname:'other'}),'gate2b-unexpected-schema');
denied('no history but application table',s=>s.relations.push({name:'user'}),'gate2b-not-pristine');
denied('empty prior history blocks adoption',s=>{s.historyExists=true;},'gate2b-partial-history-manual-review');
denied('partial history blocks automatic resume',s=>s.history.pop(),'gate2b-partial-history-manual-review',completed);
denied('failed migration',s=>{s.history[8].finished_at=null;},'gate2b-history-failed-or-divergent',completed);
denied('rolled back history',s=>{s.history[8].rolled_back_at=new Date();},'gate2b-history-failed-or-divergent',completed);
denied('changed checksum',s=>{s.history[8].checksum='changed';},'gate2b-history-failed-or-divergent',completed);
denied('history order',s=>{s.history[8].started_at=s.history[0].started_at;},'gate2b-history-order',completed);
denied('unknown migration name',s=>{s.history[8].migration_name='unknown';},'gate2b-history-failed-or-divergent',completed);
denied('wrong table owner',s=>{s.relations[0].owner='postgres';},'gate2b-relations-owner',completed);
denied('extra table',s=>s.relations.push({name:'other',kind:'r',owner:MIGRATOR}),'gate2b-relations-owner',completed);
denied('missing column',s=>s.columns.pop(),'gate2b-column-count',completed);
denied('column type',s=>{s.columns[0].type='uuid';},'gate2b-column-definition',completed);
denied('column nullability',s=>{s.columns[0].nullable=true;},'gate2b-column-definition',completed);
denied('column default',s=>{s.columns[0].default='unsafe()';},'gate2b-column-definition',completed);
denied('primary key',s=>{s.primaryKeys[0].columns=['other'];},'gate2b-primary-key',completed);
denied('missing index',s=>s.indexes.pop(),'gate2b-index-count',completed);
denied('invalid index',s=>{s.indexes[0].valid=false;},'gate2b-index-definition',completed);
denied('changed index column order',s=>{s.indexes[0].columns=['other'];},'gate2b-index-definition',completed);
denied('partial index',s=>{s.indexes[0].predicate='true';},'gate2b-index-definition',completed);
denied('missing FK',s=>s.foreignKeys.pop(),'gate2b-foreign-key-count',completed);
denied('unvalidated FK',s=>{s.foreignKeys[0].valid=false;},'gate2b-foreign-key-definition',completed);
denied('changed FK delete action',s=>{s.foreignKeys[0].deleteAction='SET NULL';},'gate2b-foreign-key-definition',completed);
denied('Verify cannot approve pristine state',()=>{},'gate2b-not-pristine',pristine,'Verify');
check('URL escapes special password characters',()=>{const raw='synthetic:@/a?b#%';const u=localUrl(raw);validateLocalUrl(u);assert.equal(decodeURIComponent(new URL(u).password),raw);});
for(const replacement of ['localhost','[::1]','db.abcdefghijklmnopqrst.supabase.co','historical.proxy.rlwy.net','192.168.0.1'])check(`reject URL host ${replacement}`,()=>assert.throws(()=>validateLocalUrl(localUrl('synthetic').replace('127.0.0.1',replacement))));
for(const [from,to] of [[':5432',':5433'],['/nvhub_homologacao','/ecommerce'],[MIGRATOR,'postgres'],['sslmode=disable','sslmode=require']])check(`reject URL ${to}`,()=>assert.throws(()=>validateLocalUrl(localUrl('synthetic').replace(from,to))));
check('reject hidden URL options',()=>assert.throws(()=>validateLocalUrl(localUrl('synthetic')+'&options=unsafe')));
check('strip inherited credentials and injection variables',()=>{
  const vars={PGPASSWORD:'synthetic',NODE_OPTIONS:'synthetic',DATABASE_URL:'postgresql://production.invalid',DIRECT_URL:'postgresql://remote.invalid',PRISMA_SCHEMA_ENGINE_BINARY:'synthetic'};
  const saved=Object.fromEntries(Object.keys(vars).map(k=>[k,process.env[k]]));Object.assign(process.env,vars);
  try{const url=localUrl('synthetic');const env=childEnvironment(url);assert.equal(env.DATABASE_URL,url);assert.equal(env.DIRECT_URL,url);for(const k of ['PGPASSWORD','NODE_OPTIONS','PRISMA_SCHEMA_ENGINE_BINARY'])assert.ok(!(k in env));}
  finally{for(const [k,v] of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
check('limited parser rejects destructive/unreviewed statements',()=>assert.throws(()=>parseReviewedSql('DROP TABLE "user";')));
check('dependencies reject FK before table creation',()=>assert.throws(()=>parseReviewedSql('ALTER TABLE "missing" ADD CONSTRAINT "fk" FOREIGN KEY ("id") REFERENCES "other"("id") ON DELETE CASCADE ON UPDATE CASCADE;')));
// The actual inspection function is exercised against a pure transaction harness.
const statements=[];
const fakeClient={$transaction:async fn=>fn({$executeRawUnsafe:async sql=>{statements.push(sql);},$queryRawUnsafe:async sql=>{statements.push(sql);return [];}})};
await readSnapshot(fakeClient);
check('inspection begins with SET TRANSACTION READ ONLY',()=>assert.equal(statements[0],'SET TRANSACTION READ ONLY'));
check('inspection SQL only SELECT/SET',()=>assert.ok(statements.every(sql=>/^\s*(SELECT|SET)\b/.test(sql))));
const ps=await readFile(new URL('./gate2b-postgresql-local.ps1',import.meta.url),'utf8');
const backend=await readFile(new URL('./gate2b-postgresql-local.mjs',import.meta.url),'utf8');
check('wrapper requires separate explicit Apply authorization',()=>assert.match(ps,/Apply exige autorizacao humana especifica/));
check('Plan returns before migration command',()=>assert.ok(backend.indexOf("if(request.mode==='Plan'")<backend.indexOf("'migrate','deploy'")));
check('no bootstrap/HBA mutation invocation',()=>assert.doesNotMatch(ps+backend,/SetDacl\(|File\]::Replace|pg_reload_conf\(|bootstrap-postgresql-local\.ps1/));
console.log(JSON.stringify({status:'passed',testsPassed:passed,databaseConnections:0,sqlWrites:0,root:ROOT}));
