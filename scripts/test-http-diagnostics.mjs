// No PrismaClient, SQL executor, fetch, socket, server, build or fixture provision.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import ts from 'typescript';
import {HTTP_CASES,EVENTS,createDiagnostics,diagnosticLine,parseDiagnosticLine,sanitizeDiagnostic,captureHttpOutput,loginWithRateLimit,failureReason,httpCompletionVerified} from './homologacao/http-diagnostics.mjs';
import {inspectHttpRunTransaction,validateInterruptedEvidence} from './homologacao/inspect-http-run.mjs';
import {cleanupSnapshot} from './homologacao/cleanup-local.mjs';
import {reviewedSources} from './homologacao/gate2b-local.mjs';

let passed=0;
const test=async(name,action)=>{await action();passed++;console.log(`PASS ${name}`);};
const base={event:'case-failed',group:9,lastPassed:8,stage:'assertion',status:429,assertion:'HTTP09.A01',reason:'assertion-failed',pid:null,exit:null,waitMs:0};
const secret='SYNTHETIC_SECRET_NEVER_LOG_123';
await test('roundtrip closed protocol',()=>assert.deepEqual(parseDiagnosticLine(diagnosticLine(base)),base));
await test('nine migration files and Prisma schema retain reviewed digests',async()=>{const review=await reviewedSources();assert.equal(review.inventory.migrations.length,9);assert.equal(review.inventory.digest,'932b0aa7fa56a78166943f5be347833bc0c86f2ef774f2b266438b2caf9496f4');});
await test('original assertion expressions and operators unchanged',async()=>{
  const source=await readFile(new URL('./test-http-homologacao.mjs',import.meta.url),'utf8');
  const ast=ts.createSourceFile('http.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),expressions=[];
  const visit=n=>{if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.expression.getText(ast)==='assert')expressions.push(n.getText(ast).replace(/\s+/g,''));ts.forEachChild(n,visit);};visit(ast);
  assert.equal(expressions.length,30);
  assert.equal(createHash('sha256').update(JSON.stringify(expressions)).digest('hex'),'e9a4112912321516cf3a33a4e17155505cd7ccb18b526d58ff61b8f0fa44a0be');
  const declaration=ast.statements.flatMap(n=>ts.isFunctionDeclaration(n)?[n]:[]).find(n=>n.name?.text==='main');let groups;
  const find=n=>{if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='tests')groups=n.initializer.elements;ts.forEachChild(n,find);};find(declaration);
  assert.equal(groups.length,11);assert.equal(HTTP_CASES.length,11);
});
for(const field of ['event','stage','reason','assertion','status','group','lastPassed','pid','exit','waitMs'])await test(`reject secret in ${field}`,()=>assert.throws(()=>sanitizeDiagnostic({...base,[field]:secret})));
for(const field of ['password','cookie','token','authorization','sessionHash','url','environment','message'])await test(`reject unsolicited ${field}`,()=>assert.throws(()=>sanitizeDiagnostic({...base,[field]:secret})));
for(const error of [new Error(`postgresql://user:${secret}@remote/production`),Object.assign(new Error(secret),{code:'ERR_ASSERTION'}),Object.assign(new Error(secret),{name:'TimeoutError'}),Object.assign(new Error(secret),{name:'AbortError'})])await test('exception messages never serialized',()=>assert.ok(!failureReason(error).includes(secret)));
await test('assertion failure retains group status last pass through shutdown',()=>{
  const lines=[],d=createDiagnostics(x=>lines.push(x)),a=d.assertions(assert);
  d.begin(8);d.passed();d.begin(9);d.state.status=429;
  assert.throws(()=>a.equal(429,200),{code:'ERR_ASSERTION'});
  d.emit('case-failed',{reason:'assertion-failed'});d.stage('server-stop');d.emit('server-exited',{pid:123,exit:0});
  const failed=lines.map(parseDiagnosticLine).find(x=>x.event==='case-failed');assert.deepEqual([failed.group,failed.lastPassed,failed.status,failed.assertion],[9,8,429,'HTTP09.A01']);
  const collector=captureHttpOutput(()=>{});for(const line of lines)collector.push(line+'\r\n');assert.equal(collector.finish().valid,true);
});
await test('successful assertion does not misidentify a later parsing error',()=>{const d=createDiagnostics(()=>{});d.begin(1);d.state.stage='response';d.assertions(assert).equal(200,200);assert.equal(d.state.assertion,'none');assert.equal(d.state.stage,'response');});
await test('all lifecycle events retain only enumerated metadata',()=>{for(const event of EVENTS)assert.equal(parseDiagnosticLine(diagnosticLine({...base,event,pid:321,exit:0})).event,event);});
await test('exit zero without eleven passes and verified shutdown cannot approve',()=>{assert.equal(httpCompletionVerified([]),false);assert.equal(httpCompletionVerified([{event:'complete',group:11,lastPassed:11}]),false);});
await test('all eleven passes remain failed if an assertion or shutdown failed',()=>{
  const events=[...Array.from({length:11},(_,i)=>({event:'case-passed',group:i+1,lastPassed:i+1})),{event:'complete',group:11,lastPassed:11},{event:'server-ready'},{event:'server-stop-requested'},{event:'server-stopped'},{event:'stage',stage:'disconnect'}];
  assert.equal(httpCompletionVerified(events),true);for(const event of ['case-failed','cleanup-failed','server-stop-failed'])assert.equal(httpCompletionVerified([...events,{event}]),false);assert.equal(httpCompletionVerified(events.filter(e=>e.event!=='server-stopped')),false);assert.equal(httpCompletionVerified([{event:'server-exited'},...events]),false);
});
await test('buffered stdout survives chunks and rejects unknown sensitive output',()=>{
  const printed=[],c=captureHttpOutput(x=>printed.push(x));const line=diagnosticLine(base)+'\n';for(const character of line)c.push(character);c.push(`Authorization: Bearer ${secret}\n`);const result=c.finish();assert.equal(result.valid,false);assert.equal(result.events.length,1);assert.ok(!printed.join('').includes(secret));
});
await test('oversized and malformed lines fail closed',()=>{for(const value of ['x'.repeat(9000),diagnosticLine(base)+' cookie='+secret]){const c=captureHttpOutput(()=>{});c.push(value);assert.equal(c.finish().valid,false);}});
await test('group mismatch and numeric bounds rejected',()=>{for(const change of [{group:8},{pid:0},{exit:2147483648},{status:600},{waitMs:30001},{assertion:'HTTP09.A00'}])assert.throws(()=>sanitizeDiagnostic({...base,...change}));});
const response=(status,header=null)=>({status,headers:{get:key=>key==='retry-after'?header:null},body:{cancel:async()=>{}}});
for(const status of [200,401,403,500])await test(`status ${status} never retried`,async()=>{let calls=0,waits=0;const r=await loginWithRateLimit(async()=>{calls++;return response(status);},{sleep:async()=>{waits++;}});assert.equal(r.status,status);assert.equal(calls,1);assert.equal(waits,0);});
await test('429 respects Retry-After seconds only and succeeds',async()=>{let calls=0;const waits=[];const r=await loginWithRateLimit(async()=>response(++calls===1?429:200,'10'),{sleep:async ms=>waits.push(ms)});assert.equal(r.status,200);assert.deepEqual(waits,[10000]);assert.equal(calls,2);});
await test('429 body and sensitive headers never read; only safe numeric wait emitted',async()=>{let calls=0,cancelled=0;const waits=[];await loginWithRateLimit(async()=>({status:++calls===1?429:200,headers:{get:key=>{assert.ok(['retry-after','x-retry-after'].includes(key));return '1';}},body:{cancel:async()=>{cancelled++;}},text:()=>assert.fail(secret),json:()=>assert.fail(secret)}),{onWait:ms=>waits.push(ms),sleep:async()=>{}});assert.equal(cancelled,1);assert.deepEqual(waits,[1000]);});
await test('429 HTTP date respected',async()=>{let calls=0;const waits=[];await loginWithRateLimit(async()=>response(++calls===1?429:200,'Mon, 12 Oct 2026 12:00:10 GMT'),{now:()=>Date.parse('2026-10-12T12:00:00Z'),sleep:async ms=>waits.push(ms)});assert.deepEqual(waits,[10000]);});
await test('429 x-retry-after installed Better Auth fallback',async()=>{let calls=0;const waits=[];await loginWithRateLimit(async()=>({status:++calls===1?429:200,headers:{get:k=>k==='x-retry-after'?'1':null}}),{sleep:async ms=>waits.push(ms)});assert.deepEqual(waits,[1000]);});
for(const header of [null,'',secret,'-1','0.5','999999999999999999999'])await test('invalid or excessive 429 header stops safely',async()=>{let calls=0,waits=0;await assert.rejects(loginWithRateLimit(async()=>{calls++;return response(429,header);},{sleep:async()=>{waits++;}}));assert.equal(calls,1);assert.equal(waits,0);});
await test('429 attempts capped at three; last 429 remains failed assertion',async()=>{let calls=0;const waits=[];const r=await loginWithRateLimit(async()=>{calls++;return response(429,'10');},{sleep:async ms=>waits.push(ms)});assert.equal(calls,3);assert.deepEqual(waits,[10000,10000]);assert.throws(()=>assert.equal(r.status,200));});
await test('429 cumulative budget blocks excess',async()=>{let calls=0;const waits=[];await assert.rejects(loginWithRateLimit(async()=>{calls++;return response(429,'20');},{sleep:async ms=>waits.push(ms)}),/http-rate-limit-budget/);assert.equal(calls,2);assert.deepEqual(waits,[20000]);});
await test('timeout no retry and no error text',async()=>{let calls=0;await assert.rejects(loginWithRateLimit(async()=>{calls++;throw Object.assign(new Error(secret),{name:'TimeoutError'});},{sleep:async()=>assert.fail('must not wait')}),{name:'TimeoutError'});assert.equal(calls,1);});
await test('401 following 429 is returned once without further retry',async()=>{let calls=0;const r=await loginWithRateLimit(async()=>response(++calls===1?429:401,'1'),{sleep:async()=>{}});assert.equal(r.status,401);assert.equal(calls,2);});
await test('readonly inspector uses aggregate selectors and explicit read-only transaction',async()=>{
  const commands=[],selectors=[];
  const tx=new Proxy({$executeRawUnsafe:async sql=>commands.push(sql),$queryRawUnsafe:async sql=>{commands.push(sql);return sql.includes('publicTriggers')?[{publicTriggers:0,publicRoutines:0,temporaryRelations:0}]:sql.includes('AS violations')?[{violations:0}]:[{count:0}];}},{get(target,key){if(key in target)return target[key];return {count:async args=>{selectors.push(args);return 0;},findMany:async args=>{assert.deepEqual(args.select,{id:true});selectors.push(args);return [];}};}});
  const result=await inspectHttpRunTransaction(tx);
  assert.equal(commands[0],'SET TRANSACTION READ ONLY');assert.equal(result.databaseWritesPerformed,false);assert.equal(result.cleanupRequiresManualReview,false);assert.equal(result.globalAbsenceOfUnattributedChangesProven,false);assert.equal(Object.keys(result.counts).length,13);
  assert.ok(commands.every(sql=>/^(SET TRANSACTION READ ONLY|SET LOCAL |WITH\b|SELECT\b)/.test(sql) && !/\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|DROP|ALTER|GRANT|REVOKE|CALL)\b/i.test(sql)));assert.ok(!JSON.stringify(selectors).includes('password'));
});
await test('cleanup boundary guards still reject external edges and fault artifacts',async()=>{
  for(const [violations,count,code] of [[1,0,'gate2c-cleanup-cross-boundary-stop'],[0,1,'gate2c-fault-artifact-manual-review-required']]){
    const tx={$queryRawUnsafe:async sql=>sql.includes('AS violations')?[{violations}]:[{count}]};
    await assert.rejects(cleanupSnapshot(tx,'e3ab7f72-05f3-4389-bbf8-618b7d7af9a7'),new RegExp(code));
  }
});
await test('readonly inspection flags signup, arbitrary organization and external relationships',async()=>{
  const tx=new Proxy({$executeRawUnsafe:async()=>{},$queryRawUnsafe:async sql=>sql.includes('publicTriggers')?[{publicTriggers:1,publicRoutines:0,temporaryRelations:0}]:sql.includes('AS violations')?[{violations:1}]:[{count:0}]},{get(target,key){if(key in target)return target[key];return {count:async()=>0,findMany:async()=>[{id:'synthetic-unexpected-id'}]};}});
  const result=await inspectHttpRunTransaction(tx);assert.equal(result.signupCandidates,1);assert.equal(result.arbitraryOrganizationCandidates,1);assert.equal(result.externalRelationships,1);assert.equal(result.cleanupRequiresManualReview,true);assert.equal(result.databaseWritesPerformed,false);
});
await test('evidence hash pin rejects synthetic documents',()=>{
  const claim=Buffer.from('{"operation":"http"}');
  const receipt=Buffer.from('{"status":"consumed-before-write"}');
  assert.throws(()=>validateInterruptedEvidence(claim,receipt),/http-inspection-evidence-changed/);
});
if (process.argv.includes('--verify-local-interrupted-evidence')) {
  await test('existing interrupted evidence hash pin',async()=>{
    const claim=await readFile(new URL('../.homologacao/gate2c-active-run.json',import.meta.url));
    const receipt=await readFile(new URL('../.homologacao/receipts/f011d8cc-466c-4479-bcca-8d4a8b45fbf5-http.json',import.meta.url));
    validateInterruptedEvidence(claim,receipt);
    assert.throws(()=>validateInterruptedEvidence(Buffer.concat([claim,Buffer.from(' ')]),receipt),/http-inspection-evidence-changed/);
  });
}
console.log(JSON.stringify({testsPassed:passed,databaseConnections:0,httpRequests:0,serversStarted:0,fixturesProvisioned:0}));
