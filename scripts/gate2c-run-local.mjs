import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';
import { captureHttpOutput, HTTP_CASES, httpCompletionVerified } from './homologacao/http-diagnostics.mjs';
import { ROOT, LOCAL_INSTANCE, safeFailure, loadAuthorization, preflight } from './homologacao/guard.mjs';
import { DATABASE_ID, DIGEST, localUrl, childEnvironment, requireState } from './homologacao/gate2b-local.mjs';

export function requestContext(r) {
  requireState(['Integration','Http','CleanupPlan','CleanupApply'].includes(r.operation), 'gate2c-run-operation');
  requireState(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(r.runId) && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(r.approvalId) && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(r.runId) && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(r.approvalId), 'gate2c-run-uuid');
  requireState(r.operation === 'CleanupPlan' ? r.authorized === false : r.authorized === true, 'gate2c-run-authorization');
  requireState(r.operation === 'Integration' ? r.faultInjection === true : r.faultInjection === false, 'gate2c-run-fault-scope');
  const operation={Integration:'integration',Http:'http',CleanupPlan:'inspect',CleanupApply:'cleanup'}[r.operation];
  const now=Date.now();
  const manifest={version:1,targetMode:'postgres-local',environment:'homologacao',databaseIdentity:DATABASE_ID,instance:{systemIdentifier:LOCAL_INSTANCE,serverMajor:16},isolation:{dedicatedDatabaseConfirmed:true,roleHbaIsolationApproved:true,loopbackTransportApproved:true,confirmedBy:'Gate2A/Gate2B + revalidation'},runtime:{host:'127.0.0.1',port:5432,database:'nvhub_homologacao',role:'nvhub_homolog_runtime'},migration:{host:'127.0.0.1',port:5432,database:'nvhub_homologacao',role:'nvhub_homolog_migrator'},schemaState:'existing',existingSchemaReviewed:true,migrationDigest:DIGEST,appOrigin:'http://127.0.0.1:3002',authorization:{id:r.approvalId,runId:r.runId,approvedBy:'explicit-terminal-command',approvedAt:new Date(now).toISOString(),expiresAt:new Date(now+3600000).toISOString(),operations:[operation,...(r.operation==='Integration'?['fault-injection']:[])]}};
  return {manifest,secrets:{HOMOLOG_DATABASE_URL:localUrl(r.runtimePassword).replace('nvhub_homolog_migrator:','nvhub_homolog_runtime:'),HOMOLOG_DIRECT_URL:localUrl(r.migratorPassword),HOMOLOG_AUTH_SECRET:randomBytes(32).toString('hex'),HOMOLOG_TEST_PASSWORD:randomBytes(24).toString('base64url')}};
}

async function main() {
  let body='';for await(const bytes of process.stdin){body+=bytes.toString('utf8');requireState(body.length<65536,'gate2c-run-input-limit');}
  let r;try{r=JSON.parse(body);}catch{requireState(false,'gate2c-run-input-invalid');}body='';
  const {manifest,secrets}=requestContext(r);r.runtimePassword=null;r.migratorPassword=null;
  const entry={Integration:'test-integration.mjs',Http:'test-http-homologacao.mjs',CleanupPlan:'cleanup-gate2c-local.mjs',CleanupApply:'cleanup-gate2c-local.mjs'}[r.operation];
  const args=r.operation.startsWith('Cleanup')?[r.operation==='CleanupPlan'?'--plan':'--apply']:[];
  const env={...childEnvironment(''),...secrets,HOMOLOG_MANIFEST_JSON:JSON.stringify(manifest)};
  delete env.DATABASE_URL;delete env.DIRECT_URL;
  const http = r.operation === 'Http' ? captureHttpOutput(line=>console.log(line)) : null;
  const decoder = new StringDecoder('utf8');
  const childResult = await new Promise((accept)=>{
    const child=spawn(process.execPath,[resolve(ROOT,'scripts',entry),...args],{cwd:ROOT,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    // Only forward the children's deliberately sanitized public output.
    if(http)child.stdout.on('data',bytes=>http.push(decoder.write(bytes)));else child.stdout.pipe(process.stdout);
    let stderr='',startFailed=false;child.stderr.on('data',b=>{stderr=(stderr+b.toString('utf8')).slice(-1024);});
    child.once('error',()=>{startFailed=true;});
    child.once('close',(code,signal)=>{if(http)http.push(decoder.end());accept({code,endedBySignal:signal!==null,startFailed,stderr});});
  });
  if(http) {
    const captured=http.finish();
    const completionVerified=httpCompletionVerified(captured.events);
    // New authorization only; exclusive creation never replaces an old receipt.
    await writeFile(resolve(ROOT,`.homologacao/receipts/${r.approvalId}-http-diagnostic.json`),JSON.stringify({version:1,runId:r.runId,approvalId:r.approvalId,at:new Date().toISOString(),childExitCode:childResult.code,endedBySignal:childResult.endedBySignal,startFailed:childResult.startFailed,protocolValid:captured.valid,httpGroupsAndShutdownVerified:completionVerified,postflight:'not-yet-verified',events:captured.events.map(event=>({...event,groupName:HTTP_CASES[event.group-1]??null,lastPassedName:HTTP_CASES[event.lastPassed-1]??null}))}),{flag:'wx',mode:0o600});
    requireState(captured.valid,'http-diagnostic-protocol-invalid');
    if(childResult.code===0)requireState(completionVerified,'http-completion-evidence-missing-or-failed');
  }
  if(childResult.code!==0 || childResult.startFailed || childResult.endedBySignal){const match=/^HOMOLOG_BLOCKED: ([a-z0-9-]+)\s*$/.exec(childResult.stderr);requireState(false,match?.[1]||'gate2c-child-failed-details-suppressed');}
  if(http)requireState(!childResult.stderr.trim(),'gate2c-child-unexpected-stderr');
  // Read-only postflight: same marker, exact migration/model hashes, full schema,
  // both actual SQL role identities and runtime privilege restrictions.
  Object.assign(process.env, secrets, { HOMOLOG_MANIFEST_JSON: JSON.stringify(manifest) });
  if(r.operation !== 'CleanupPlan') {
    await preflight(await loadAuthorization(manifest.authorization.operations[0]), true);
    await writeFile(resolve(ROOT,`.homologacao/receipts/${r.approvalId}-execution-verified.json`),JSON.stringify({status:'execution-and-readonly-postflight-verified',operation:r.operation,runId:r.runId,databaseIdentity:DATABASE_ID,systemIdentifier:LOCAL_INSTANCE,migrationDigest:DIGEST,at:new Date().toISOString()}),{flag:'wx',mode:0o600});
  }
}
if(process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(safeFailure);
