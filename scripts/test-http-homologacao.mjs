import strictAssert from 'node:assert/strict';
import { loadAuthorization, preflight, consumeAuthorization, installAppEnvironment, safeFailure, HomologationError } from './homologacao/guard.mjs';
import { provision } from './homologacao/synthetic.mjs';
import { requestHeaders, cookieFrom } from './homologacao/session.mjs';
import { runTool, startOwnedServer } from './homologacao/process.mjs';
import { HTTP_CASES as CASES, createDiagnostics, failureReason, loginWithRateLimit } from './homologacao/http-diagnostics.mjs';

async function main() {
  if (process.argv.includes('--list')) { CASES.forEach(name => console.log(name)); return; }
  if (process.argv.length > 2) throw new HomologationError('http-option-unknown');
  const output = console.log.bind(console);
  const diagnostic = createDiagnostics(output);
  const assert = diagnostic.assertions(strictAssert);
  diagnostic.stage('prepare');
  const context = await loadAuthorization('http');
  await preflight(context, true);
  await consumeAuthorization(context);
  installAppEnvironment(context);
  const { PrismaClient } = await import('@prisma/client');
  const client = new PrismaClient({ datasourceUrl: context.secrets.HOMOLOG_DATABASE_URL, log: [] });
  let server;
  const saved = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = () => {};
  try {
    diagnostic.stage('provision');
    const { id } = await provision(client, context);
    // Um build anterior pode conter NEXT_PUBLIC_* de outro ambiente.
    diagnostic.stage('build');
    await runTool('node_modules/next/dist/bin/next', ['build'], context);
    diagnostic.stage('server-start');
    server = await startOwnedServer(context, (event, fields) => diagnostic.emit(event, fields));
    const call = async (path, cookie = '', body) => {
      Object.assign(diagnostic.state,{stage:'request',status:null,assertion:'none'});
      server.assertRunning();
      const result = await fetch(`${context.manifest.appOrigin}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: requestHeaders(context.manifest.appOrigin, cookie), ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'manual', signal: AbortSignal.timeout(30000) });
      Object.assign(diagnostic.state,{stage:'response',status:result.status});
      server.assertRunning(); return result;
    };
    const login = async user => {
      const response = await loginWithRateLimit(() => call('/api/auth/sign-in/email', '', { email: `${id(user)}@example.invalid`, password: context.secrets.HOMOLOG_TEST_PASSWORD }), {onWait:waitMs=>diagnostic.emit('retry',{stage:'login',status:429,waitMs})});
      diagnostic.state.stage='login';
      assert.equal(response.status, 200); return cookieFrom(response);
    };
    let owner, viewer, temporary;
    const tests = [
      async () => { owner = await login('ownerA'); const response = await call('/api/auth/get-session', owner); assert.equal(response.status, 200); const session = await response.json(); assert.equal(session.user.id, id('ownerA')); assert.ok(await client.session.findUnique({ where: { id: session.session.id } })); assert.equal((await call('/api/auth/organization/set-active', owner, { organizationId: id('A') })).status,200); },
      async () => { const response = await call('/dashboard'); assert.ok([303, 307, 308].includes(response.status)); assert.equal(new URL(response.headers.get('location'), context.manifest.appOrigin).pathname, '/login'); },
      async () => { for (const [path, entity] of [['/clientes', 'client'], ['/tarefas', 'task'], ['/publicacoes', 'publication']]) { const response = await call(path, owner); assert.equal(response.status, 200); const html = await response.text(); assert.ok(html.includes(id(entity === 'client' ? 'client_A_1' : `${entity}_A`))); for (const other of ['B','C']) assert.ok(!html.includes(id(entity === 'client' ? `client_${other}_1` : `${entity}_${other}`))); } },
      async () => { const c=await login('ownerC'); assert.equal((await call('/api/auth/organization/set-active', c, { organizationId: id('C') })).status,200); assert.equal((await call('/api/auth/organization/set-active', c, { organizationId: id('A') })).status,403); for (const [path,entity] of [['/clientes','client'],['/tarefas','task'],['/publicacoes','publication']]) { const r=await call(path,c);assert.equal(r.status,200);const html=await r.text();assert.ok(html.includes(id(entity==='client'?'client_C_1':`${entity}_C`)));for(const other of ['A','B'])assert.ok(!html.includes(id(entity==='client'?`client_${other}_1`:`${entity}_${other}`))); } },
      async () => { viewer = await login('viewerA'); for (const [path, entity] of [['/clientes', 'client_A_1'], ['/tarefas', 'task_A'], ['/publicacoes', 'publication_A']]) { const response = await call(path, viewer); assert.equal(response.status, 200); assert.ok((await response.text()).includes(id(entity))); } },
      async () => { assert.equal((await call('/api/auth/organization/set-active', owner, { organizationId: id('B') })).status, 403); assert.equal((await call('/api/auth/organization/set-active', owner, { organizationId: id('quota') })).status, 200); assert.equal((await call('/api/auth/organization/set-active', owner, { organizationId: id('A') })).status, 200); },
      async () => { assert.equal((await call('/api/auth/organization/create', owner, { name: 'HOMOLOG bloqueado', slug: 'homolog-blocked' })).status, 403); },
      async () => { const response = await call('/api/auth/sign-up/email', '', { name: 'HOMOLOG bloqueado', email: `${id('signup')}@example.invalid`, password: context.secrets.HOMOLOG_TEST_PASSWORD }); assert.ok([400, 403, 404].includes(response.status)); assert.equal(await client.user.count({ where: { email: `${id('signup')}@example.invalid` } }), 0); },
      async () => { temporary = await login('temporary'); const response = await call('/dashboard', temporary); assert.ok([303, 307, 308].includes(response.status)); assert.equal(new URL(response.headers.get('location'), context.manifest.appOrigin).pathname, '/primeiro-acesso'); assert.equal((await call('/api/auth/organization/set-active', temporary, { organizationId: id('A') })).status, 403); },
      async () => { assert.equal((await call('/api/auth/sign-out', owner, {})).status, 200); assert.equal(await (await call('/api/auth/get-session', owner)).json(), null); },
      async () => { assert.equal((await call('/proposta/p1')).status, 404); },
    ];
    assert.equal(tests.length, CASES.length);
    for (const [index, test] of tests.entries()) {
      diagnostic.begin(index+1);
      try { await test(); diagnostic.passed(); output(`PASS HTTP: ${CASES[index]}`); }
      catch (error) { diagnostic.emit('case-failed',{reason:failureReason(error)}); throw new HomologationError('http-case-failed-details-suppressed'); }
    }
    diagnostic.stage('complete');diagnostic.emit('complete');
    output(`HTTP_AUTHENTICATED_OK: ${tests.length} grupos; E2E visual continua separado.`);
  } catch(error) {
    if(error?.message !== 'http-case-failed-details-suppressed')diagnostic.emit('failed',{reason:failureReason(error)});
    throw error;
  } finally {
    Object.assign(console, saved);
    try { diagnostic.stage('server-stop');await server?.stop(); }
    catch(error){diagnostic.emit('cleanup-failed',{reason:failureReason(error)});throw error;}
    finally {
      diagnostic.stage('disconnect');
      try {await client.$disconnect();}
      catch(error){diagnostic.emit('cleanup-failed',{reason:failureReason(error)});throw error;}
    }
  }
}
main().catch(safeFailure);
