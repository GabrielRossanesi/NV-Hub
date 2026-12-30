import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadAuthorization, validateConfiguration, preflight, consumeAuthorization, installAppEnvironment, safeFailure, HomologationError } from './homologacao/guard.mjs';
import { compileModules, importModules } from './homologacao/modules.mjs';
import { provision, controlledToken, identifiers } from './homologacao/synthetic.mjs';
import { requestHeaders, loginThroughRoute } from './homologacao/session.mjs';

const CASES = [
  'login e sessão persistida no PostgreSQL', 'troca de organização valida membership',
  'leituras de clientes, tarefas, notas e planner isoladas A/B/C', 'IDs B e relações B negados para A',
  'mutacoes cruzadas A/C negadas nos dois sentidos', 'FK invalida aborta transacao sem deixar registros',
  'viewer lê e não executa nenhuma mutação operacional', 'usuário sem membership é bloqueado',
  'features desabilitadas e suspensão bloqueiam acesso', 'operador respeita flags, suspensão e auditoria',
  'CRUD de clientes com arquivo, restauração e auditoria', 'CRUD de tarefas, notas e planner civil',
  'CRUD de publicações, arquivo, restauração e revogação', 'quota concorrente com pools independentes',
  'primeiro acesso bloqueia operações e autenticação administrativa', 'troca inicial concorrente consome uma vez e revoga outras sessões',
  'reset administrativo revoga sessão e exige nova troca', 'sessão expirada e revogada não autentica',
  'sessao revogada por conexao independente durante troca inicial e negada',
  'aprovação válida e repetida gera um log externo nulo', 'token expirado ou revogado é bloqueado',
  'decisões públicas simultâneas têm um único vencedor', 'falha real de auditoria reverte decisão pública',
];
const output = console.log.bind(console);
const requireSuccess = value => { assert.equal(value?.success, true); return value.data; };
async function requireDenied(operation) {
  let threw = false, result;
  try { result = await operation(); } catch { threw = true; }
  assert.ok(threw || result?.success === false);
}

async function main() {
  if (process.argv.includes('--list')) { CASES.forEach(name => output(name)); return; }
  if (process.argv.includes('--validate')) {
    const compiled = await compileModules('validate');
    for (const file of compiled.files) if (spawnSync(process.execPath, ['--check', file], { stdio: 'ignore', windowsHide: true }).status !== 0) throw new HomologationError('harness-syntax-invalid');
    output(`HARNESS_STATIC_OK: ${compiled.files.length} módulos; sem imports executados e sem banco. Não comprova integração.`);
    return;
  }
  if (process.argv.length > 2) throw new HomologationError('integration-option-unknown');
  const context = await loadAuthorization('integration');
  validateConfiguration(context.manifest, context.secrets, 'fault-injection', context.inventory);
  await preflight(context, true);
  await consumeAuthorization(context);
  installAppEnvironment(context);
  const first = await compileModules('primary'), second = await compileModules('secondary');
  let m, n, direct;
  // Bibliotecas podem emitir dados de erro; apenas nomes fixos de casos são publicados.
  const saved = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = () => {};
  try {
    m = await importModules(first); n = await importModules(second);
    const db = m.prisma.default;
    const id = identifiers(context.manifest.authorization.runId);
    if (await db.auditLog.count({ where: { organizationId: { in: ['A', 'B', 'C', 'quota', 'suspended', 'disabled'].map(id) } } })) throw new HomologationError('fresh-test-namespace-required');
    await provision(db, context);
    const cookies = {};
    for (const user of ['ownerA', 'adminA', 'memberA', 'viewerA', 'ownerB', 'ownerC', 'outsider', 'operator', 'temporary']) cookies[user] = await loginThroughRoute(m, context, `${id(user)}@example.invalid`);
    let ipCounter = 1;
    const request = (cookie, operation, lane = m) => lane.request.withRequest(requestHeaders(context.manifest.appOrigin, cookie, `198.18.0.${(ipCounter++ % 250) + 1}`), operation);
    const as = (user, operation, lane = m) => request(cookies[user] || '', operation, lane);
    const select = async (user, organization) => as(user, async () => {
      const headers = requestHeaders(context.manifest.appOrigin, cookies[user]);
      return m.route.POST(new Request(`${context.manifest.appOrigin}/api/auth/organization/set-active`, { method: 'POST', headers, body: JSON.stringify({ organizationId: id(organization) }) }));
    });
    for (const user of ['ownerA', 'adminA', 'memberA', 'viewerA']) assert.equal((await select(user, 'A')).status, 200);
    assert.equal((await select('ownerB', 'B')).status, 200);
    assert.equal((await select('ownerC', 'C')).status, 200);
    const clientData = { name: 'Contato sintético', companyName: 'HOMOLOG CRUD', commercialStatus: 'active' };
    const taskData = { title: 'HOMOLOG tarefa CRUD', priority: 'medium', clientId: id('client_A_1'), responsibleUser: id('memberA'), dueDate: '2026-10-15' };
    const pubData = { clientId: id('client_A_1'), clientName: 'Sintético', companyName: 'HOMOLOG', imageUrl: `${context.manifest.appOrigin}/icon.svg`, images: [], postType: 'single_image', caption: 'HOMOLOG publicação CRUD', scheduledDate: '2026-10-15', responsibleUser: id('memberA'), platform: 'instagram', channels: ['instagram'] };
    const freshPublication = async () => requireSuccess(await as('ownerA', () => m.publications.createRealPublication(pubData, id('A'), crypto.randomUUID())));
    const tests = [
      async () => { const s = await as('ownerA', () => m.tenant.getSession()); assert.equal(s.user.id, id('ownerA')); assert.ok(await db.session.findUnique({ where: { id: s.session.id } })); },
      async () => { assert.equal((await select('ownerA', 'B')).status, 403); assert.equal((await select('ownerA', 'quota')).status, 200); assert.equal((await as('ownerA', () => m.tenant.getSession())).session.activeOrganizationId, id('quota')); assert.equal((await select('ownerA', 'A')).status, 200); },
      async () => {
        for (const [user, organization] of [['ownerA', 'A'], ['ownerB', 'B'], ['ownerC', 'C']]) await as(user, async () => {
          assert.ok((await m.clients.getClients()).every(row => row.organizationId === id(organization)));
          for (const other of ['A','B','C'].filter(key => key !== organization)) assert.equal(await m.clients.getClientById(id(`client_${other}_1`)), null);
          assert.ok((await m.tasks.getTasks()).every(row => row.organizationId === id(organization)));
          for (const other of ['A','B','C'].filter(key => key !== organization)) assert.equal(await m.tasks.getTaskById(id(`task_${other}`)), null);
          assert.ok((await m.tasks.getTaskNotes(id(`task_${organization}`))).length > 0);
          for (const other of ['A','B','C'].filter(key => key !== organization)) await requireDenied(() => m.tasks.getTaskNotes(id(`task_${other}`)));
          const planner = await m.publications.getPlannerPublications();
          assert.ok(planner.publications.every(row => row.organizationId === id(organization)));
          if (organization !== 'B') assert.ok(planner.publications.length > 0);
        });
      },
      async () => as('ownerA', async () => {
        await requireDenied(() => m.clients.updateClient(id('client_B_1'), clientData, id('A')));
        await requireDenied(() => m.clients.archiveClient(id('client_B_1'), id('A')));
        await requireDenied(() => m.tasks.updateTask(id('task_B'), { title: 'HOMOLOG intrusão' }, 0, id('A')));
        await requireDenied(() => m.tasks.createTask({ ...taskData, clientId: id('client_B_1') }, id('A'), crypto.randomUUID()));
        await requireDenied(() => m.tasks.createTask({ ...taskData, responsibleUser: id('memberB') }, id('A'), crypto.randomUUID()));
        await requireDenied(() => m.publications.updatePublicationAction(id('publication_B'), pubData, id('A')));
        await requireDenied(() => m.publications.createRealPublication({ ...pubData, clientId: id('client_B_1') }, id('A'), crypto.randomUUID()));
      }),
      async () => {
        for (const [user, other] of [['ownerA','C'],['ownerC','A']]) await as(user, async () => {
          await requireDenied(() => m.clients.updateClient(id(`client_${other}_1`), clientData, id(user === 'ownerA' ? 'A' : 'C')));
          await requireDenied(() => m.tasks.updateTask(id(`task_${other}`), { title: 'HOMOLOG cruzado bloqueado' }, 0, id(user === 'ownerA' ? 'A' : 'C')));
          await requireDenied(() => m.tasks.addTaskNote(id(`task_${other}`), 'HOMOLOG cruzado bloqueado', id(user === 'ownerA' ? 'A' : 'C'), crypto.randomUUID()));
          await requireDenied(() => m.publications.archivePublication(id(`publication_${other}`), id(user === 'ownerA' ? 'A' : 'C')));
        });
      },
      async () => {
        const taskId = id('transaction_rollback_task');
        await assert.rejects(db.$transaction(async tx => {
          await tx.task.create({ data: { id: taskId, organizationId: id('A'), title: 'HOMOLOG rollback FK' } });
          await tx.taskNote.create({ data: { id: id('transaction_rollback_note'), organizationId: id('A'), taskId, authorUserId: id('nonexistent_user'), authorName: 'Sintetico', content: 'HOMOLOG FK invalida' } });
        }), error => error.code === 'P2003');
        assert.equal(await db.task.findUnique({ where: { id: taskId } }), null);
        assert.equal(await db.taskNote.findUnique({ where: { id: id('transaction_rollback_note') } }), null);
      },
      async () => as('viewerA', async () => {
        assert.ok((await m.clients.getClients()).length > 0); assert.ok((await m.tasks.getTasks()).length > 0);
        const c = id('client_A_1'), t = id('task_A'), p = id('publication_A');
        for (const operation of [() => m.clients.createClient(clientData, id('A'), crypto.randomUUID()), () => m.clients.updateClient(c, clientData, id('A')), () => m.clients.archiveClient(c, id('A')), () => m.clients.restoreClient(c, id('A')), () => m.tasks.createTask(taskData, id('A'), crypto.randomUUID()), () => m.tasks.updateTask(t, { title: 'HOMOLOG bloqueado' }, 0, id('A')), () => m.tasks.completeTask(t, 0, id('A')), () => m.tasks.reopenTask(t, 0, id('A')), () => m.tasks.archiveTask(t, 0, id('A')), () => m.tasks.restoreTask(t, 0, id('A')), () => m.tasks.addTaskNote(t, 'HOMOLOG bloqueado', id('A'), crypto.randomUUID()), () => m.publications.createRealPublication(pubData, id('A'), crypto.randomUUID()), () => m.publications.updatePublicationAction(p, pubData, id('A')), () => m.publications.archivePublication(p, id('A')), () => m.publications.restorePublication(p, id('A')), () => m.publications.regeneratePublicationApprovalLinkAction(p, id('A'), 1, new Date().toISOString())]) await requireDenied(operation);
      }),
      async () => as('outsider', () => requireDenied(() => m.clients.createClient(clientData, id('A'), crypto.randomUUID()))),
      async () => {
        assert.equal((await select('ownerA', 'disabled')).status, 200);
        await as('ownerA', async () => { for (const operation of [() => m.clients.getClients(), () => m.tasks.getTasks(), () => m.publications.getRealPublications(), () => m.clients.createClient(clientData, id('A'), crypto.randomUUID()), () => m.tasks.createTask(taskData, id('A'), crypto.randomUUID()), () => m.publications.createRealPublication(pubData, id('A'), crypto.randomUUID())]) await requireDenied(operation); });
        assert.equal((await select('ownerA', 'suspended')).status, 403); await select('ownerA', 'A');
        await db.organization.update({ where: { id: id('A') }, data: { isActive: false } });
        try { await as('ownerA', async () => { for (const operation of [() => m.clients.getClients(), () => m.tasks.getTasks(), () => m.publications.getRealPublications(), () => m.clients.createClient(clientData, id('A'), crypto.randomUUID())]) await requireDenied(operation); }); }
        finally { await db.organization.update({ where: { id: id('A') }, data: { isActive: true } }); }
      },
      async () => {
        await as('operator', () => m.companies.setOperatorActiveOrganization(id('disabled')));
        await as('operator', () => requireDenied(() => m.clients.createClient(clientData, id('disabled'), crypto.randomUUID())));
        await as('operator', () => requireDenied(() => m.companies.setOperatorActiveOrganization(id('suspended'))));
        await as('operator', () => m.companies.setOperatorActiveOrganization(id('A')));
        const record = requireSuccess(await as('operator', () => m.clients.createClient(clientData, id('A'), crypto.randomUUID())));
        const log = await db.auditLog.findFirst({ where: { target: record.id, userId: id('operator') } });
        assert.ok(log?.action.includes('SIMULACAO_OPERADOR'));
      },
      async () => as('adminA', async () => {
        const record = requireSuccess(await m.clients.createClient(clientData, id('A'), crypto.randomUUID()));
        requireSuccess(await m.clients.updateClient(record.id, { ...clientData, companyName: 'HOMOLOG atualizado' }, id('A')));
        requireSuccess(await m.clients.archiveClient(record.id, id('A'))); assert.equal(await m.clients.getClientById(record.id), null);
        requireSuccess(await m.clients.restoreClient(record.id, id('A'))); assert.ok(await m.clients.getClientById(record.id));
        assert.equal(await db.auditLog.count({ where: { target: record.id, organizationId: id('A') } }), 4);
      }),
      async () => as('memberA', async () => {
        const task = await m.tasks.createTask(taskData, id('A'), crypto.randomUUID()); assert.equal(task.dueDate, '2026-10-15');
        await m.tasks.updateTask(task.id, { title: 'HOMOLOG atualizado', dueDate: '2026-10-16' }, 0, id('A'));
        await m.tasks.addTaskNote(task.id, 'HOMOLOG nota real', id('A'), crypto.randomUUID()); assert.equal((await m.tasks.getTaskNotes(task.id)).length, 1);
        await m.tasks.completeTask(task.id, 1, id('A')); await m.tasks.reopenTask(task.id, 2, id('A')); await m.tasks.archiveTask(task.id, 3, id('A'));
        assert.equal((await db.task.findUnique({ where: { id: task.id } })).status, 'archived');
        assert.ok(!(await m.tasks.getTasks()).some(row => row.id === task.id)); await m.tasks.restoreTask(task.id, 4, id('A'));
        assert.ok((await m.tasks.getTasks()).some(row => row.id === task.id && row.dueDate === '2026-10-16'));
        assert.ok(await db.auditLog.count({ where: { target: task.id } }) >= 6);
        const restored = await m.tasks.getTaskById(task.id);
        const attempts = await Promise.all([
          m.tasks.writeTask(id('A'), { kind: 'update', id: task.id, version: restored.version, data: { title: 'Sessão 1' } }),
          as('adminA', () => n.tasks.writeTask(id('A'), { kind: 'update', id: task.id, version: restored.version, data: { description: 'Sessão 2' } }), n),
        ]);
        assert.equal(attempts.filter(result => result.success).length, 1);
        assert.equal(attempts.filter(result => result.conflict).length, 1);
        const winner = await db.task.findUniqueOrThrow({ where: { id: task.id } });
        assert.equal(winner.version, restored.version + 1);
        assert.notEqual(winner.title === 'Sessão 1', winner.description === 'Sessão 2');
      }),
      async () => {
        const publication = await freshPublication();
        requireSuccess(await as('ownerA', () => m.publications.updatePublicationAction(publication.id, { ...pubData, expectedVersion: publication.updatedAt, caption: 'HOMOLOG atualizada' }, id('A'))));
        const current = await db.publication.findUnique({ where: { id: publication.id } });
        const old = current.approvalToken;
        requireSuccess(await as('ownerA', () => m.publications.regeneratePublicationApprovalLinkAction(publication.id, id('A'), current.revision, current.updatedAt.toISOString())));
        assert.equal(await request('', () => m.publications.getPublicationByApprovalToken(old)), null);
        requireSuccess(await as('ownerA', () => m.publications.archivePublication(publication.id, id('A'))));
        requireSuccess(await as('ownerA', () => m.publications.restorePublication(publication.id, id('A'))));
      },
      async () => {
        assert.equal((await select('ownerA', 'quota')).status, 200);
        const [left, right] = await Promise.all([db.$queryRawUnsafe('SELECT pg_backend_pid()::int AS pid FROM pg_sleep(0.2)'), n.prisma.default.$queryRawUnsafe('SELECT pg_backend_pid()::int AS pid FROM pg_sleep(0.2)')]);
        assert.notEqual(left[0].pid, right[0].pid);
        const results = await Promise.all([as('ownerA', () => m.clients.createClient(clientData, id('quota'), crypto.randomUUID())), as('ownerA', () => n.clients.createClient(clientData, id('quota'), crypto.randomUUID()), n)]);
        assert.equal(results.filter(row => row.success).length, 1);
        assert.equal(await db.client.count({ where: { organizationId: id('quota'), status: { not: 'archived' } } }), 3);
        await as('ownerA', () => requireDenied(() => m.clients.restoreClient(id('client_quota_3'), id('quota'))));
        await select('ownerA', 'A');
      },
      async () => {
        await as('temporary', async () => { for (const operation of [() => m.clients.createClient(clientData, id('A'), crypto.randomUUID()), () => m.tasks.createTask(taskData, id('A'), crypto.randomUUID()), () => m.publications.createRealPublication(pubData, id('A'), crypto.randomUUID()), () => m.companies.resetOrganizationUserPassword(id('memberA'), context.secrets.HOMOLOG_TEST_PASSWORD)]) await requireDenied(operation); });
        assert.equal((await select('temporary', 'A')).status, 403); assert.equal((await as('temporary', () => m.firstPassword.checkMustChangePasswordAction())).mustChange, true);
      },
      async () => {
        const other = await loginThroughRoute(n, context, `${id('temporary')}@example.invalid`);
        const password = `${context.secrets.HOMOLOG_TEST_PASSWORD.slice(0, 48)}-changed`;
        const results = await Promise.allSettled([as('temporary', () => m.firstPassword.changeFirstPasswordAction(password, password)), request(other, () => n.firstPassword.changeFirstPasswordAction(password, password), n)]);
        assert.equal(results.filter(row => row.status === 'fulfilled' && row.value.success).length, 1);
        assert.equal(await db.session.count({ where: { userId: id('temporary') } }), 1);
        assert.equal(await db.auditLog.count({ where: { action: 'USER_FIRST_PASSWORD_CHANGED', target: id('temporary') } }), 1);
        cookies.temporary = await loginThroughRoute(m, context, `${id('temporary')}@example.invalid`, password);
      },
      async () => {
        await as('operator', () => m.companies.resetOrganizationUserPassword(id('temporary'), context.secrets.HOMOLOG_TEST_PASSWORD));
        assert.equal(await as('temporary', () => m.tenant.getSession()), null);
        assert.equal(await db.session.count({ where: { userId: id('temporary') } }), 0);
        cookies.temporary = await loginThroughRoute(m, context, `${id('temporary')}@example.invalid`);
        assert.equal((await as('temporary', () => m.firstPassword.checkMustChangePasswordAction())).mustChange, true);
      },
      async () => {
        const cookie = await loginThroughRoute(m, context, `${id('adminA')}@example.invalid`);
        const session = await request(cookie, () => m.tenant.getSession());
        await db.session.update({ where: { id: session.session.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
        assert.equal(await request(cookie, () => m.tenant.getSession()), null);
      },
      async () => {
        // Barreira de agendamento apos SELECT real e antes do hash. Nao troca
        // resultados, hash, autenticacao ou driver por fixtures. A revogacao e
        // commitada por outro PrismaClient durante a action ja autenticada.
        const session = await as('temporary', () => m.tenant.getSession());
        assert.ok(session?.session.id);
        const before = await db.account.findFirst({ where: { userId: id('temporary'), providerId: 'credential' } });
        const logs = await db.auditLog.count({ where: { target: id('temporary'), action: 'USER_FIRST_PASSWORD_CHANGED' } });
        const delegate = db.user, original = delegate.findUnique;
        let release, reached, timer;
        const paused = new Promise((accept, reject) => {
          reached = accept; timer = setTimeout(() => reject(new HomologationError('session-barrier-not-reached')), 5000);
        });
        const resume = new Promise(accept => { release = accept; });
        let operation;
        try {
          delegate.findUnique = async function (args) {
            const value = await original.call(delegate, args);
            if (args?.where?.id === id('temporary') && args?.select?.mustChangePassword === true && args?.select?.email === true) {
              reached(); await resume;
            }
            return value;
          };
          const password = `${context.secrets.HOMOLOG_TEST_PASSWORD.slice(0, 48)}-revoked`;
          operation = as('temporary', () => m.firstPassword.changeFirstPasswordAction(password, password));
          // Anexar handler imediatamente para nao produzir rejeicao nao tratada.
          const outcome = operation.then(value => ({ value }), () => ({ denied: true }));
          await paused;
          await n.prisma.default.$transaction(tx => tx.session.delete({ where: { id: session.session.id } }));
          release();
          const result = await outcome;
          assert.ok(result.denied || result.value?.success === false);
          assert.ok((await db.account.findFirst({ where: { id: before.id } })).password === before.password);
          assert.equal((await db.user.findUnique({ where: { id: id('temporary') } })).mustChangePassword, true);
          assert.equal(await db.auditLog.count({ where: { target: id('temporary'), action: 'USER_FIRST_PASSWORD_CHANGED' } }), logs);
        } finally {
          clearTimeout(timer); release(); delegate.findUnique = original;
          if (operation) await Promise.allSettled([operation]);
        }
      },
      async () => {
        const publication = await freshPublication(); const row = await db.publication.findUnique({ where: { id: publication.id } });
        const publicData = await request('', () => m.publications.getPublicationByApprovalToken(row.approvalToken));
        assert.ok(publicData);
        for (const field of ['organizationId', 'clientId', 'clientName', 'responsibleUser']) assert.equal(field in publicData, false);
        requireSuccess(await request('', () => m.publications.approvePublicationByTokenAction(row.approvalToken, row.revision)));
        requireSuccess(await request('', () => m.publications.approvePublicationByTokenAction(row.approvalToken, row.revision)));
        const logs = await db.auditLog.findMany({ where: { target: row.id, action: 'PUBLIC_APPROVAL_APPROVED_EXTERNAL' } });
        assert.equal(logs.length, 1); assert.equal(logs[0].userId, null);
      },
      async () => {
        const publication = await freshPublication(); const expired = controlledToken(25);
        await db.publication.update({ where: { id: publication.id }, data: { approvalToken: expired } });
        assert.equal(await request('', () => m.publications.getPublicationByApprovalToken(expired)), null);
        await request('', () => requireDenied(() => m.publications.approvePublicationByTokenAction(expired, publication.revision)));
        const revoked = controlledToken(); const current = await db.publication.update({ where: { id: publication.id }, data: { approvalToken: revoked } });
        requireSuccess(await as('ownerA', () => m.publications.regeneratePublicationApprovalLinkAction(publication.id, id('A'), current.revision, current.updatedAt.toISOString())));
        await request('', () => requireDenied(() => m.publications.approvePublicationByTokenAction(revoked, publication.revision)));
      },
      async () => {
        const publication = await freshPublication(); const row = await db.publication.findUnique({ where: { id: publication.id } });
        const decisions = await Promise.all([request('', () => m.publications.approvePublicationByTokenAction(row.approvalToken, row.revision)), request('', () => n.publications.requestPublicationChangesByTokenAction(row.approvalToken, 'HOMOLOG ajuste', row.revision), n)]);
        assert.equal(decisions.filter(result => result.success).length, 1);
        assert.equal(await db.publicationDecision.count({ where: { publicationId: row.id, revision: row.revision } }), 1);
        assert.equal(await db.auditLog.count({ where: { target: row.id, userId: null } }), 1);
        assert.ok(['approved', 'changes_requested'].includes((await db.publication.findUnique({ where: { id: row.id } })).status));
      },
      async () => {
        await consumeAuthorization(context, 'fault-injection');
        const publication = await freshPublication(); const row = await db.publication.findUnique({ where: { id: publication.id } });
        if (!/^[a-f0-9-]{36}$/i.test(row.id) || !/^hml_[a-f0-9]{32}_A$/.test(id('A'))) throw new HomologationError('fault-scope-invalid');
        const { PrismaClient } = await import('@prisma/client'); direct = new PrismaClient({ datasourceUrl: context.secrets.HOMOLOG_DIRECT_URL, log: [] });
        const name = `hml_fail_${context.manifest.authorization.runId.replaceAll('-', '').toLowerCase()}`;
        let createdFunction = false, createdTrigger = false;
        try {
          await direct.$executeRawUnsafe(`CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'HOMOLOG_SYNTHETIC_AUDIT_FAILURE'; END; $$`); createdFunction = true;
          await direct.$executeRawUnsafe(`CREATE TRIGGER ${name} BEFORE INSERT ON public.audit_log FOR EACH ROW WHEN (NEW.target = '${row.id}' AND NEW."organizationId" = '${id('A')}' AND NEW."userId" IS NULL) EXECUTE FUNCTION public.${name}()`); createdTrigger = true;
          await request('', () => requireDenied(() => m.publications.approvePublicationByTokenAction(row.approvalToken, row.revision)));
          assert.equal((await db.publication.findUnique({ where: { id: row.id } })).status, 'pending_approval');
          assert.equal(await db.auditLog.count({ where: { target: row.id, userId: null } }), 0);
        } finally {
          if (createdTrigger) await direct.$executeRawUnsafe(`DROP TRIGGER ${name} ON public.audit_log`);
          if (createdFunction) await direct.$executeRawUnsafe(`DROP FUNCTION public.${name}()`);
        }
      },
    ];
    assert.equal(tests.length, CASES.length);
    for (const [index, test] of tests.entries()) {
      try { await test(); output(`PASS PostgreSQL: ${CASES[index]}`); }
      catch { output(`FAIL PostgreSQL: ${CASES[index]}`); throw new HomologationError('integration-case-failed-details-suppressed'); }
    }
    output(`POSTGRESQL_INTEGRATION_OK: ${tests.length} grupos; não substitui HTTP ou E2E.`);
  } finally {
    Object.assign(console, saved);
    await Promise.allSettled([m?.prisma.default.$disconnect(), n?.prisma.default.$disconnect(), direct?.$disconnect()]);
  }
}
main().catch(safeFailure);
