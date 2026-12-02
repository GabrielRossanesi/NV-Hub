import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { ROOT, LOCAL_INSTANCE, HomologationError } from './homologacao/guard.mjs';
import { DATABASE_ID, DIGEST, MIGRATOR, requireState, localUrl, validateLocalUrl, reviewedSources, readSnapshot, validateSnapshot, sha256, childEnvironment } from './homologacao/gate2b-local.mjs';

// Only this wrapper's private stdin carries the password. No URL/password CLI argument or secret file.
async function requestFromStdin() {
  let body='';
  for await (const chunk of process.stdin) { body+=chunk.toString('utf8');requireState(body.length<65536,'gate2b-input-too-large'); }
  try { return JSON.parse(body.replace(/^\uFEFF/,'')); } catch { throw new HomologationError('gate2b-input-invalid'); }
}
function tool(file,args,cwd,env,capture=false) {
  return new Promise((accept,reject)=>{
    const child=spawn(file,args,{cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let output='';
    child.stdout.on('data',chunk=>{if(capture){output+=chunk.toString('utf8');if(output.length>2_000_000)child.kill();}});
    child.stderr.resume();
    child.once('error',()=>reject(new HomologationError('gate2b-child-start-failed')));
    child.once('close',code=>code===0?accept(output):reject(new HomologationError('gate2b-child-failed-output-suppressed')));
  });
}
async function physical(request) {
  requireState(/(?:^|[\\/])(?:powershell|pwsh)\.exe$/i.test(request.powershellPath),'gate2b-powershell-required');
  const output=await tool(request.powershellPath,['-NoProfile','-NonInteractive','-File',resolve(ROOT,'scripts/gate2b-postgresql-local.ps1'),'-PhysicalOnly'],ROOT,childEnvironment(''),true);
  let result;try{result=JSON.parse(output);}catch{throw new HomologationError('gate2b-physical-response-invalid');}
  requireState(result.systemIdentifier===LOCAL_INSTANCE && result.serviceIdentityVerified===true && result.listenerOwnerVerified===true,'gate2b-physical-mismatch');
}
async function snapshotStage(directory,review) {
  await mkdir(resolve(directory,'prisma/migrations'),{recursive:true});
  await writeFile(resolve(directory,'prisma/schema.prisma'),review.schema,{flag:'wx'});
  await writeFile(resolve(directory,'prisma/migrations/migration_lock.toml'),review.lock,{flag:'wx'});
  for(const row of review.sources){
    const dir=resolve(directory,'prisma/migrations',row.name);await mkdir(dir);
    await writeFile(resolve(dir,'migration.sql'),row.sql,{flag:'wx'});
    requireState(sha256(await readFile(resolve(dir,'migration.sql')))===row.sha256,'gate2b-stage-checksum');
  }
  // Prisma CLI discovers config/.env from cwd and schema location. This private
  // isolated snapshot has neither; both URL env vars explicitly use migrator.
  await writeFile(resolve(directory,'package.json'),'{}\n',{flag:'wx'});
}
async function verifyStage(directory,review){
  requireState(sha256(await readFile(resolve(directory,'prisma/schema.prisma')))===sha256(review.schema) && sha256(await readFile(resolve(directory,'prisma/migrations/migration_lock.toml')))===sha256(review.lock),'gate2b-stage-model-changed');
  for(const row of review.sources)requireState(sha256(await readFile(resolve(directory,'prisma/migrations',row.name,'migration.sql')))===row.sha256,'gate2b-stage-migration-changed');
}
async function baselineBackup(directory,url){
  const archive=resolve(directory,'before-migrations.dump');
  // libpq receives credentials only in this short-lived child's memory.
  // No password in command arguments, persistent env, .pgpass, logs or archive.
  const env={...childEnvironment(''),PGPASSWORD:decodeURIComponent(new URL(url).password),PGPASSFILE:resolve(directory,'nonexistent.pgpass'),PGCONNECT_TIMEOUT:'10',PGCLIENTENCODING:'UTF8',PGOPTIONS:'-c default_transaction_read_only=on -c lock_timeout=3000'};
  try {
    await tool('C:\\Program Files\\PostgreSQL\\16\\bin\\pg_dump.exe',['-h','127.0.0.1','-p','5432','-U',MIGRATOR,'-d','nvhub_homologacao','-w','-Fc','-f',archive],directory,env);
  } finally {delete env.PGPASSWORD;}
  const restore='C:\\Program Files\\PostgreSQL\\16\\bin\\pg_restore.exe';
  const toc=await tool(restore,['--list',archive],directory,childEnvironment(''),true);
  requireState(toc.includes('nvhub_homologacao_control') && toc.includes('identity') && toc.includes('inspect_instance'),'gate2b-backup-toc-invalid');
  // No --dbname: pg_restore only renders SQL to stdout; it does not restore.
  const data=await tool(restore,['--data-only','--file=-',archive],directory,childEnvironment(''),true);
  requireState(data.includes(DATABASE_ID) && data.includes(LOCAL_INSTANCE),'gate2b-backup-marker-invalid');
  const bytes=await readFile(archive);
  requireState(bytes.length>0,'gate2b-backup-empty');
  return {file:'before-migrations.dump',sha256:sha256(bytes),bytes:bytes.length,tocVerified:true,markerDataVerified:true,restoreExecuted:false};
}
async function main(){
  const request=await requestFromStdin();
  requireState(['Plan','Apply','Verify'].includes(request.mode),'gate2b-mode');
  requireState(!request.gate2cReadOnly || request.mode === 'Verify','gate2c-readonly-only');
  requireState(!request.inspectInterruptedHttpRun || (request.gate2cReadOnly === true && request.mode === 'Verify'),'http-inspection-readonly-only');
  requireState(request.mode==='Apply' ? request.authorized===true && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request.approvalId) : request.authorized===false && !request.approvalId,'gate2b-explicit-authorization-required');
  const review=await reviewedSources();
  const url=localUrl(request.password);request.password=null;validateLocalUrl(url);
  process.env.DATABASE_URL=url;process.env.DIRECT_URL=url;
  await physical(request);
  const {PrismaClient}=await import('@prisma/client');
  const client=new PrismaClient({datasourceUrl:url,log:[]});
  let directory,receipt;
  const save=async()=>writeFile(resolve(directory,'receipt.json'),JSON.stringify(receipt,null,2));
  try{
    const before=await readSnapshot(client);
    const state=validateSnapshot(before,review.inventory,review.expected,request.mode);
    const result={mode:request.mode,status:state,at:new Date().toISOString(),systemIdentifier:LOCAL_INSTANCE,databaseIdentity:DATABASE_ID,role:MIGRATOR,host:'127.0.0.1',port:5432,physicalIdentityVerified:true,sqlIdentityVerified:true,markerVerified:true,minimalMigratorPrivilegesVerified:true,historyExists:before.historyExists,finishedMigrations:before.history.length,migrationDigest:DIGEST,postgresqlMigrationsExecuted:false,seedsExecuted:false};
    if(request.mode==='Plan' || state==='nine-migrations-verified'){
      const gate2c = request.gate2cReadOnly ? await (await import('./homologacao/gate2c-local.mjs')).inspectGate2C(client) : {};
      const interrupted = request.inspectInterruptedHttpRun ? {interruptedHttpRun:await (await import('./homologacao/inspect-http-run.mjs')).inspectInterruptedHttpRun(client)} : {};
      console.log(JSON.stringify({...result,...gate2c,...interrupted,status:request.mode==='Apply'?'already-migrated':state}));return;
    }
    // This point is unreachable from Plan/Verify and from a partial/unknown catalog.
    requireState(request.mode==='Apply' && state==='ready-for-first-deploy','gate2b-first-deploy-only');
    const parent=resolve(ROOT,'.homologacao','bootstrap-846bff54-f455-4e3f-ab09-863a49209d33');
    try {
      await writeFile(resolve(parent,'gate2b-first-deploy.claim.json'),JSON.stringify({approvalId:request.approvalId,databaseIdentity:DATABASE_ID,migrationDigest:DIGEST,at:new Date().toISOString(),scope:'first-deploy-only'}),{flag:'wx'});
    }catch{throw new HomologationError('gate2b-first-deploy-already-claimed-or-unwritable');}
    // Claim persists on success/failure. No automatic removal, reset or retry.
    directory=resolve(parent,`gate2b-${request.approvalId}`);
    await mkdir(directory); // exclusive approval receipt; never reuse an existing run
    receipt={...result,status:'consumed-before-migration-write',approvalId:request.approvalId,scope:'nine-reviewed-local-migrations-only',stage:'snapshot',migrationAttempted:false};
    await save();await writeFile(resolve(directory,'before.json'),JSON.stringify(before,null,2),{flag:'wx'});
    await snapshotStage(directory,review);
    receipt.stage='readonly-baseline-backup';await save();
    receipt.baselineBackup=await baselineBackup(directory,url);await save();
    await reviewedSources();await physical(request);
    validateSnapshot(await readSnapshot(client),review.inventory,review.expected,'Apply');
    await verifyStage(directory,review);
    requireState(sha256(await readFile(resolve(directory,receipt.baselineBackup.file)))===receipt.baselineBackup.sha256,'gate2b-backup-changed-before-write');
    receipt.stage='prisma-migrate-deploy';receipt.migrationAttempted=true;await save();
    await tool(process.execPath,[resolve(ROOT,'node_modules/prisma/build/index.js'),'migrate','deploy','--schema',resolve(directory,'prisma/schema.prisma')],directory,childEnvironment(url));
    receipt.stage='postflight';await save();
    const after=await readSnapshot(client);
    validateSnapshot(after,review.inventory,review.expected,'Verify');
    await writeFile(resolve(directory,'after.json'),JSON.stringify(after,null,2),{flag:'wx'});
    // Datasource -> datamodel is read-only and does not require a shadow DB.
    await tool(process.execPath,[resolve(ROOT,'node_modules/prisma/build/index.js'),'migrate','diff','--from-schema-datasource',resolve(directory,'prisma/schema.prisma'),'--to-schema-datamodel',resolve(directory,'prisma/schema.prisma'),'--exit-code'],directory,childEnvironment(url));
    await physical(request);await reviewedSources();
    receipt.status='nine-migrations-verified';receipt.finishedMigrations=9;receipt.postgresqlMigrationsExecuted=true;receipt.completedAt=new Date().toISOString();receipt.stage='complete';await save();
    console.log(JSON.stringify({...receipt,evidenceDirectory:directory}));
  }catch(error){
    if(directory && receipt){receipt.status='stopped-on-failure';await save();}
    throw error;
  }finally{await client.$disconnect();}
}
main().catch(error=>{console.error(`GATE2B_BLOCKED: ${error instanceof HomologationError ? error.message : 'operation-failed-details-suppressed'}`);process.exitCode=2;});
