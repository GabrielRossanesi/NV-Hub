import { calendarCases } from './calendar.mjs';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { performanceCases } from './performance.mjs';
import { stageTwo } from './stage-two.mjs';
import { actions, backend, barrier, race } from './actions.mjs';

async function fixtures(admin) {
  assert.equal(await admin.organization.count(), 2);
  for (const id of ['A', 'B']) {
    await admin.organization.create({ data: { id, name: 'QA ' + id, slug: 'qa-' + id.toLowerCase(), planId: 'pro' } });
    await admin.client.create({ data: { id: 'client' + id, companyName: 'QA ' + id, organizationId: id, portalEnabled: true } });
  }
  for (const id of ['alpha','bravo','portal','viewer']) {
    const user = await admin.user.create({ data: { id, name: id, email: id + '@example.invalid', emailVerified: true, portalOnly: id === 'portal' } });
    await admin.session.create({ data: { id, token: 'session-' + id, userId: user.id,
      expiresAt: new Date(Date.now() + 3600000), activeOrganizationId: id === 'portal' ? null : 'A' } });
    if (id !== 'portal') await admin.member.create({ data: { id, userId: id, organizationId: 'A', role: id === 'viewer' ? 'viewer' : 'admin' } });
  }
  await admin.client.create({ data: { id: 'neighbor', companyName: 'Vizinho', organizationId: 'A', portalEnabled: true } });
  await admin.user.create({ data: { id: 'support', name: 'Suporte', email: 'support@example.invalid',
    emailVerified: true, platformRole: 'platform_admin', twoFactorEnabled: true } });
  await admin.session.create({ data: { id: 'support', token: 'session-support', userId: 'support',
    expiresAt: new Date(Date.now() + 3600000), activeOrganizationId: 'A', supportOrganizationId: 'A', mfaVerified: true } });
  await admin.member.create({ data: { id: 'alphaB', organizationId: 'B', userId: 'alpha', role: 'admin' } });
  await admin.companyService.create({ data: { id: 'social', organizationId: 'A', name: 'Social', nameKey: 'social' } });
  await admin.clientService.create({ data: { organizationId: 'A', clientId: 'clientA', serviceId: 'social', portalModule: 'social' } });
  await admin.clientPortalAccess.create({ data: { id: 'access', organizationId: 'A', clientId: 'clientA',
    userId: 'portal', status: 'active', email: 'portal@example.invalid', permissions: ['social','approve'] } });
}

const scope = { organizationId: 'A', clientId: 'clientA' };
const image = 'https://example.invalid/test.webp';
const post = { clientId: 'clientA', clientName: '', imageSource: 'external_url', companyName: 'QA A', imageUrl: image, images: [image],
  postType: 'single_image', platform: 'instagram', channels: ['instagram'], scheduledDate: '2026-12-30',
  caption: 'Inicial', responsibleUser: '' };

export async function run({ admin, left, right, memory, report }) {
  await fixtures(admin);
  const a = actions(left, 'alpha'), b = actions(right, 'bravo');
  const customer = actions(left, 'portal'), guest = actions(right, null);
  const publish = (id, data = {}) => admin.publication.create({ data: { id, ...post, ...scope, ...data } });
  const task = id => admin.task.create({ data: { id, ...scope, title: 'Inicial', description: 'Original' } });
  const getTask = id => admin.task.findUniqueOrThrow({ where: { id } });
  const getPost = id => admin.publication.findUniqueOrThrow({ where: { id } });
  const history = publicationId => admin.publicationDecision.findMany({ where: { publicationId } });
  const events = target => admin.auditLog.findMany({ where: { target }, orderBy: { createdAt: 'asc' } });
  const decide = (row, decision = 'approved', comment = '') => {
    const form = new FormData();
    form.set('intent', randomUUID());
    form.set('revision', String(row.revision));
    form.set('decision', decision);
    form.set('comment', comment);
    return customer.portal.decidePortalPublication('access', row.id, form);
  };
  const approve = (row, lane = guest) => lane.pub.approvePublicationByTokenAction(row.approvalToken, row.revision);
  const adjust = row => guest.pub.requestPublicationChangesByTokenAction(row.approvalToken, 'Corrigir', row.revision);
  const renew = row => b.pub.regeneratePublicationApprovalLinkAction(row.id, 'A', row.revision, row.updatedAt.toISOString());
  const edit = row => b.pub.updatePublicationAction(row.id, { ...post, caption: 'Atualizada', expectedVersion: row.updatedAt.toISOString() }, 'A');
  const savePost = (row, changes = {}) => a.pub.updatePublicationAction(row.id,
    { ...post, ...changes, expectedVersion: row.updatedAt.toISOString() }, 'A');
  const write = (actor, row, data) => actor.tasks.writeTask('A', { kind: 'update', id: row.id, version: row.version, data });
  const support = actions(left, 'support');
  const newTask = (title, actor = a, clientId) =>
    actor.tasks.writeTask('A', { kind: 'create', intent: randomUUID(), data: { title, priority: 'medium', clientId } });
  const ok = result => assert.equal(result.success, true);
  const denied = result => assert.equal(result.success, false);
  let failures = 0;
  async function test(name, operation) {
    try {
      await operation();
      report('OK ' + name);
    } catch (error) {
      failures++;
      report('FALHA ' + name);
      if (memory) console.error(error.stack?.slice(0, 850));
    }
  }
  async function once(row, decision) {
    const [saved, records, logs] = await Promise.all([getPost(row.id), history(row.id), events(row.id)]);
    assert.equal(saved.status, decision);
    assert.equal(records.length, 1);
    assert.equal(records[0].decision, decision);
    assert.equal(records[0].revision, row.revision);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].details.revision, row.revision);
    assert.match(logs[0].action, decision === 'approved' ? /APPROVED/ : /CHANGES/);
  }

  await test('B01 reenvio após confirmação perdida nos dois canais', async () => {
    for (const channel of ['portal', 'public']) {
      const row = await publish('retry-' + channel);
      const send = channel === 'portal' ? decide : approve;
      await send(row);
      assert.equal((await getPost(row.id)).status, 'approved');
      ok(await send(row));
      await once(row, 'approved');
    }
  });
  await test('B01 tela antiga após edição apenas da legenda', async () => {
    const row = await publish('old-screen');
    ok(await edit(row));
    denied(await decide(row));
    denied(await decide(row, 'changes_requested', 'Antigo'));
    denied(await approve(row));
    assert.equal((await history(row.id)).length, 0);
    assert.equal((await events(row.id)).length, 1);
    assert.equal((await getPost(row.id)).status, 'pending_approval');
    ok(await decide(await getPost(row.id)));
    assert.equal((await history(row.id))[0].revision, 2);
  });
  await test('B02 texto, autoria, revisão, renovação, arquivo e escopo', async () => {
    const row = await publish('history');
    ok(await adjust(row));
    ok(await renew(await getPost(row.id)));
    denied(await approve(row));
    const renewed = await getPost(row.id);
    assert.equal(renewed.status, 'changes_requested');
    assert.equal(renewed.clientComments, 'Corrigir');
    assert.equal(renewed.revision, row.revision);
    denied(await decide(renewed));
    ok(await edit(renewed));
    const next = await getPost(row.id);
    ok(await decide(next, 'comment', 'Comentário'));
    ok(await decide(next, 'changes_requested', 'Outro ajuste'));
    ok(await savePost(await getPost(row.id), { caption: 'Segunda correção' }));
    ok(await a.pub.archivePublication(row.id, 'A'));
    ok(await a.pub.restorePublication(row.id, 'A'));
    assert.equal((await getPost(row.id)).revision, 4);
    const { rows } = await a.pub.getPublicationHistory(row.id, 'A', 0, 'clientA');
    assert.equal(rows.length, 3);
    assert(rows.some(r => r.revision === 1 && r.channel === 'public' && !r.authorName && r.comment === 'Corrigir'));
    for (const text of ['Comentário','Outro ajuste']) {
      assert(rows.some(r => r.revision === 2 && r.channel === 'portal' && r.authorName === 'portal' && r.comment === text));
    }
    const neighbor = await publish('neighbor-post', { clientId: 'neighbor' });
    denied(await decide(neighbor));
    assert.deepEqual(await history(neighbor.id), []);
    ok(await adjust(neighbor));
    assert.deepEqual((await a.pub.getPublicationHistory(row.id, 'A', 0, 'neighbor')).rows, []);
    assert.deepEqual((await a.pub.getPublicationHistory(neighbor.id, 'A', 0, 'clientA')).rows, []);
    assert.equal(await a.pub.getPublicationHistory(row.id, 'B', 0), null);
    const foreign = await publish('foreign', { organizationId: 'B', clientId: 'clientB' });
    ok(await adjust(foreign));
    assert.deepEqual((await a.pub.getPublicationHistory(foreign.id, 'A', 0)).rows, []);
    denied(await decide(foreign));
  });
  await test('B02 revogação permanente pelo arquivo do cliente', async () => {
    await admin.client.create({ data: { id: 'archivable', companyName: 'QA', organizationId: 'A' } });
    const row = await publish('client-archive', { clientId: 'archivable' });
    ok(await a.clients.archiveClient('archivable', 'A'));
    denied(await approve(row));
    ok(await a.clients.restoreClient('archivable', 'A'));
    assert.equal(await guest.pub.readPublicApproval(row.approvalToken), null);
    denied(await approve(row));
    const revoked = await getPost(row.id);
    assert.equal(revoked.revision, 2);
    assert.match(revoked.approvalToken, /^revoked_/);
    ok(await renew(revoked));
    ok(await approve(await getPost(row.id)));
    assert.equal((await history(row.id)).length, 1);
  });
  await test('B02 B03 falha de auditoria reverte estado e histórico', async () => {
    const row = await publish('rollback-publication'), work = await task('rollback-task');
    const attempts = async () => (await admin.$queryRaw`SELECT last_value::int AS n, is_called FROM etapa1_lab.attempt`)[0];
    assert.equal((await attempts()).is_called, false);
    denied(await adjust(row));
    assert.deepEqual(await attempts(), { n: 1, is_called: true });
    denied(await write(a, work, { status: 'completed' }));
    assert.equal((await attempts()).n, 2);
    assert.deepEqual(await getPost(row.id), row);
    assert.deepEqual(await getTask(work.id), work);
    assert.deepEqual(await history(row.id), []);
    assert.deepEqual(await events(row.id), []);
    assert.deepEqual(await events(work.id), []);
  });
  await test('B03 versão obsoleta, datas e eventos em sequência', async () => {
    const old = await task('sequential');
    ok(await write(a, old, { title: 'Alterada' }));
    assert((await write(b, old, { description: 'Perdida' })).conflict);
    ok(await write(a, await getTask(old.id), { status: 'completed' }));
    const done = await getTask(old.id);
    assert(done.completedAt);
    ok(await write(b, done, { status: 'pending' }));
    const saved = await getTask(old.id);
    assert.equal(saved.completedAt, null);
    assert.equal(saved.version, 3);
    assert.equal(saved.title, 'Alterada');
    assert.equal(saved.description, 'Original');
    assert.deepEqual((await events(old.id)).map(e => e.action), ['TASK_UPDATED','TASK_COMPLETED','TASK_REOPENED']);
  });
  await test('B04 destino cruzado e papel de leitura', async () => {
    const before = await admin.auditLog.count();
    denied(await a.tasks.writeTask('A', { kind: 'create', intent: randomUUID(), data: { title: 'Cruzada', priority: 'medium', clientId: 'clientB' } }));
    denied(await a.pub.createRealPublication({ ...post, clientId: 'clientB' }, 'A', randomUUID()));
    denied(await actions(left, 'viewer').tasks.writeTask('A', { kind: 'create', intent: randomUUID(), data: { title: 'Negada', priority: 'medium' } }));
    assert.equal(await admin.task.count({ where: { title: { in: ['Cruzada','Negada'] } } }), 0);
    assert.equal(await admin.publication.count({ where: { organizationId: 'A', clientId: 'clientB' } }), 0);
    assert.equal(await admin.auditLog.count(), before);
  });

  // Também roda em sequência, com a sessão alterada entre a autorização inicial e o BEGIN.
  await test('B04 revalidar sessão e vínculo antes da escrita', async () => {
    for (const member of [true, false]) {
      const label = member ? 'Papel revogado' : 'Empresa alterada';
      const logs = await admin.auditLog.count();
      let changed = false;
      a.at('beforeTransaction', async () => {
        if (member) await admin.member.update({ where: { id: 'alpha' }, data: { role: 'viewer', version: { increment: 1 } } });
        else await admin.session.update({ where: { id: 'alpha' }, data: { activeOrganizationId: 'B' } });
        changed = true;
      });
      try {
        denied(await newTask(label));
        assert(changed);
        assert.equal(await admin.task.count({ where: { title: label } }), 0);
        assert.equal(await admin.auditLog.count(), logs);
      } finally {
        a.clear();
        if (member) await admin.member.update({ where: { id: 'alpha' }, data: { role: 'admin', version: { increment: 1 } } });
        else await admin.session.update({ where: { id: 'alpha' }, data: { activeOrganizationId: 'A' } });
      }
    }
  });
  await test('B04 suporte ativo e encerrado', async () => {
    ok(await newTask('Suporte', support));
    const row = await admin.task.findFirstOrThrow({ where: { title: 'Suporte', organizationId: 'A' } });
    assert.deepEqual((await events(row.id)).map(e => e.action), ['[SIMULACAO_OPERADOR] TASK_CREATED']);
    const logs = await admin.auditLog.count();
    try {
      await admin.session.update({ where: { id: 'support' }, data: { supportOrganizationId: null } });
      denied(await newTask('Sem suporte', support));
      assert.equal(await admin.task.count({ where: { title: 'Sem suporte' } }), 0);
      assert.equal(await admin.auditLog.count(), logs);
    } finally {
      await admin.session.update({ where: { id: 'support' }, data: { supportOrganizationId: 'A' } });
    }
  });
  await test('B01 troca de responsável preserva a aprovação', async () => {
    const row = await publish('administrative');
    ok(await approve(row));
    const approved = await getPost(row.id);
    const saved = await a.pub.updatePublicationAction(row.id,
      { ...post, responsibleUser: 'bravo', expectedVersion: approved.updatedAt.toISOString() }, 'A');
    ok(saved);
    const after = await getPost(row.id);
    for (const field of Object.keys(post).filter(key => key !== 'responsibleUser')) {
      assert.deepEqual(after[field], approved[field], field);
    }
    assert.equal(after.responsibleUser, 'bravo');
    assert.equal(after.revision, 1);
    assert.equal(after.status, 'approved');
    assert.equal(after.approvalToken, approved.approvalToken);
    denied(await edit(approved));
    assert.equal((await history(row.id))[0].revision, 1);
  });

  await test('B01 salvar sem alterações e editar metadados', async () => {
    const row = await publish('metadata', { channels: null });
    ok(await decide(row, 'comment', 'Conferido'));
    ok(await decide(row));
    const original = await history(row.id);
    for (const changes of [{}, { imageFileName: 'nome.webp', imageSize: 90 }]) {
      ok(await savePost(await getPost(row.id), changes));
      const updated = await getPost(row.id);
      assert.equal(updated.status, 'approved');
      assert.equal(updated.revision, 1);
      assert.equal(updated.approvalToken, row.approvalToken);
      assert.deepEqual(await history(row.id), original);
    }
  });
  for (const channel of ['public', 'portal']) {
    await test('B01 renovar link aprovado via ' + channel, async () => {
      const row = await publish('rotate-' + channel);
      ok(await (channel === 'portal' ? decide(row) : approve(row)));
      const approved = await getPost(row.id);
      const records = await history(row.id);
      ok(await renew(approved));
      const rotated = await getPost(row.id);
      assert.equal(rotated.revision, approved.revision);
      assert.equal(rotated.status, 'approved');
      assert.notEqual(rotated.approvalToken, row.approvalToken);
      assert.equal(await guest.pub.readPublicApproval(row.approvalToken), null);
      assert.equal((await guest.pub.readPublicApproval(rotated.approvalToken)).status, 'approved');
      denied(await approve(row));
      denied(await adjust(rotated));
      denied(await renew(approved));
      assert.deepEqual(await history(row.id), records);
      assert.equal((await events(row.id)).length, 2);
    });
  }
  const replacement = 'https://example.invalid/new.webp';
  for (const [field, changes] of Object.entries({
    legenda: { caption: 'Revisada' }, data: { scheduledDate: '2027-01-02' },
    canais: { channels: ['instagram', 'facebook'] }, plataforma: { platform: 'facebook' },
    cliente: { clientId: 'neighbor' }, mídia: { imageUrl: replacement, images: [replacement] },
    formato: { postType: 'carousel', images: [image, replacement] },
  })) {
    await test('B01 nova aprovação por mudança de ' + field, async () => {
      const row = await publish('visible-' + field);
      ok(await decide(row));
      ok(await savePost(await getPost(row.id), changes));
      const updated = await getPost(row.id);
      assert.equal(updated.status, 'pending_approval');
      assert.equal(updated.revision, 2);
      assert.notEqual(updated.approvalToken, row.approvalToken);
      denied(await approve(row));
      denied(await decide(row));
      if (field === 'cliente') {
        denied(await decide(updated));
        assert.deepEqual((await a.pub.getPublicationHistory(row.id, 'A', 0, 'neighbor')).rows, []);
      }
      ok(await approve(updated));
      assert.deepEqual((await history(row.id)).map(r => r.revision).sort(), [1, 2]);
    });
  }
  await test('B01 hashes de mídia, rascunho equivalente e ordem das peças', async () => {
    const row = await publish('ordered', { images: ['', ''], imageUrl: '', postType: 'carousel' });
    const hashes = [];
    for (let position = 0; position < 3; position++) {
      const content = Buffer.from([position + 1]);
      const hash = createHash('sha256').update(content).digest('hex');
      hashes.push(hash);
      await admin.publicationAsset.create({ data: { organizationId: 'A', hash, content, bytes: 1, width: 1, height: 1 } });
      if (position < 2) await admin.publicationMedia.create({ data: {
        organizationId: 'A', publicationId: row.id, position, assetHash: hash, source: 'upload' } });
    }
    const draft = async assetHash => ({ draftId: (await admin.publicationMediaDraft.create({ data: {
      organizationId: 'A', userId: 'alpha', source: 'upload', name: 'renomeada.webp', assetHash,
      expiresAt: new Date(Date.now() + 60000) } })).id });
    const previous = previousIndex => ({ previousIndex });
    const replace = async creativeInputs => {
      ok(await savePost(await getPost(row.id), { postType: 'carousel', creativeInputs }));
      return getPost(row.id);
    };
    ok(await decide(row));
    const same = await replace([await draft(hashes[0]), previous(1)]);
    assert.equal(same.revision, 1);
    assert.equal(same.status, 'approved');
    assert.equal(same.approvalToken, row.approvalToken);
    const reordered = await replace([previous(1), previous(0)]);
    assert.equal(reordered.revision, 2);
    assert.equal(reordered.status, 'pending_approval');
    ok(await decide(reordered));
    const changed = await replace([await draft(hashes[2]), previous(1)]);
    assert.equal(changed.revision, 3);
    assert.equal(changed.status, 'pending_approval');
    assert.equal((await history(row.id)).length, 2);
  });
  await test('B02 restaurar decisão comprovada sem reativar links', async () => {
    const row = await publish('restore-approved');
    ok(await approve(row));
    for (const bulk of [false, true]) {
      const before = await getPost(row.id);
      ok(await (bulk ? a.pub.archivePublications([row.id], 'A') : a.pub.archivePublication(row.id, 'A')));
      ok(await (bulk ? a.pub.restorePublications([row.id], 'A') : a.pub.restorePublication(row.id, 'A')));
      const after = await getPost(row.id);
      assert.equal(after.status, 'approved');
      assert.equal(after.revision, 1);
      denied(await approve(before));
      assert.equal((await history(row.id)).length, 1);
    }
  });

  if (memory) await test('B01 B03 ações com papel SQL de runtime em sequência', async () => {
    const postRow = await publish('runtime-post');
    const taskRow = await task('runtime-task');
    await admin.$executeRaw`SET ROLE nvhub_homolog_runtime`;
    try {
      const [identity] = await admin.$queryRaw`SELECT current_user AS name`;
      assert.equal(identity.name, 'nvhub_homolog_runtime');
      ok(await decide(postRow));
      ok(await write(a, taskRow, { title: 'Permitida' }));
      ok(await edit(await getPost(postRow.id)));
      assert.equal((await a.pub.getPublicationHistory(postRow.id, 'A', 0)).rows.length, 1);
    } finally { await admin.$executeRaw`RESET ROLE`; }
  });
  if (memory) report('PENDENTE disputas entre conexões independentes · PGlite é sequencial');
  else await concurrent();
  await stageTwo({ admin, left, right, post, test, memory, report });
  await performanceCases({ admin, left, test });

  await test('B08 revisão, agência, canais, falha de peça e histórico', async () => {
    const channels = ['instagram','linkedin','facebook'];
    const row = await publish('review-four', { channels, postType:'carousel', images:[image,''], revision:4 });
    const view = await guest.pub.readPublicApproval(row.approvalToken);
    assert.equal(view.agencyName,'QA A');
    assert.equal(view.revision,4);
    assert.deepEqual(view.channels,channels);
    assert(!('responsibleUserId' in view));
    denied(await approve(row));
    denied(await decide(row));
    ok(await adjust(row));
    assert.equal((await history(row.id)).length,1);
  });
  await test('B11 edição obsoleta, recuperação sem sobrescrever o título', async () => {
    const original = await task('recovery-four');
    ok(await write(a,original,{ title:'Mais recente' }));
    const draft = { description:'Meu texto' };
    assert((await write(b,original,draft)).conflict);
    ok(await write(b,await getTask(original.id),draft));
    assert.equal((await getTask(original.id)).title,'Mais recente');
    assert.equal((await getTask(original.id)).description,draft.description);
  });
  await test('B13 legado ativo e arquivado, vínculo anterior, homônimos e empresas', async () => {
    const clients = await admin.client.findMany({where:{id:{in:['old-ca','old-cb']}},orderBy:{id:'asc'}});
    assert.deepEqual(clients.map(c=>c.responsibleUserId),['ra','rb']);
    const rows = await admin.publication.findMany({where:{id:{startsWith:'prior-'}}});
    assert.equal(rows.length,39);
    for (const row of rows) {
      assert.equal(row.responsibleUserId,row.responsibleUser==='Rosa'?'ra':null);
      assert.equal(row.revision,1);
      assert.equal(row.approvalToken,'prior-token-'+row.id.slice(6));
      assert.equal(row.updatedAt.toISOString(),'2024-01-01T00:00:00.000Z');
    }
  });
  await test('B13 filtros por ID e nome legado, paginação e planner sem mistura', async () => {
    const org='legacy-a', day='2032-01-05';
    await admin.organization.update({where:{id:org},data:{planId:'pro'}});
    await admin.session.create({data:{id:'ra',userId:'ra',token:'fixture-ra',activeOrganizationId:org,expiresAt:new Date(Date.now()+3600000)}});
    const actor=actions(left,'ra');
    const page=(person,status='all',n=1)=>actor.pub.publicationPage({org,filters:{person,status,search:'Anterior'},focused:''},n);
    const active=await page('id:ra');
    assert.equal(active.total,3);
    assert.equal(active.counts.archived,30);
    const all=[...active.rows,...(await page('id:ra','archived')).rows,...(await page('id:ra','archived',2)).rows];
    assert.equal(new Set(all.map(row=>row.id)).size,33);
    assert.equal((await page('Rosa','archived')).total,30);
    assert.equal((await page('id:rb')).total,0);
    assert.equal((await page('id:ra1')).total,0);
    assert(!active.legacy.some(o=>o.label==='Somente B'));
    const legacy=active.legacy.find(o=>o.label==='Dani').value;
    assert.equal((await page(legacy)).rows[0].id,'prior-1');
    assert.equal((await page(legacy,'archived')).rows[0].id,'prior-6');
    assert.equal((await page('Dani')).total,1);
    assert.equal((await page('legacy:'+'0'.repeat(64))).total,0);
    const planner=actor.load('app/tarefas/planner-actions');
    const agenda=responsible=>planner.plannerPage({org,today:day,selectedDate:day,period:'week',scope:'day',
      kind:'publication',search:'Anterior',client:'all',responsible,showDone:true},1);
    assert.equal((await agenda('id:ra')).total,3);
    assert.equal((await agenda('id:ra2')).total,0);
    assert.equal((await agenda(legacy)).total,1);
    await admin.publication.update({where:{id:'prior-1'},data:{responsibleUserId:'ra2'}});
    assert.equal((await page(legacy)).total,0);
    assert.equal((await page('id:ra2')).total,1);
    assert.equal((await page('id:ra1')).total,0);
    assert.equal((await agenda('id:ra2')).total,1);
  });
  await test('B13 vínculos por ID, filtro, homônimos e empresa externa', async () => {
    await admin.user.update({where:{id:'bravo'},data:{name:'alpha'}});
    const client = { companyName:'QA A', name:'Contato', commercialStatus:'active', responsibleUser:'id:bravo' };
    ok(await a.clients.updateClient('neighbor',client,'A'));
    assert.equal((await admin.client.findUnique({where:{id:'neighbor'}})).responsibleUserId,'bravo');
    const row = await publish('assigned-four');
    ok(await savePost(row,{responsibleUser:'id:bravo'}));
    assert.equal((await getPost(row.id)).responsibleUserId,'bravo');
    const filters = { search:'', person:'id:bravo', status:'all' };
    const pubPage = await a.pub.publicationPage({org:'A',filters,focused:row.id},1);
    assert.equal(pubPage.rows[0].responsibleUserId,'bravo');
    ok(await write(a,await task('assigned-task'),{responsibleUser:'id:bravo'}));
    const tasks = await a.tasks.taskPage({org:'A',filters,calendar:''},1);
    assert(tasks.rows.some(t=>t.id==='assigned-task' && t.responsibleUserId==='bravo'));
    assert(tasks.stats.some(t=>t.id==='bravo') && tasks.stats.some(t=>t.id==='alpha'));
    await assert.rejects(admin.client.update({where:{id:'clientB'},data:{responsibleUserId:'bravo'}}), {code:'P2003'});
    denied(await a.clients.updateClient('neighbor',{...client,responsibleUser:'id:portal'},'A'));
    await admin.user.update({where:{id:'bravo'},data:{name:'bravo'}});
  });
  await test('B14 capacidade independe do filtro e bloqueia criação', async () => {
    const page = await a.clients.clientPage({org:'A',filters:{search:'sem-resultado-400',person:'all',status:'all'}},1);
    assert.equal(page.total,0);
    assert.equal(page.used,await admin.client.count({where:{organizationId:'A',status:{not:'archived'}}}));
    assert.equal(page.limit,30);
    denied(await a.clients.createClient({ name:'Teste', companyName:'Sem vaga', commercialStatus:'active' },'A',randomUUID()));
  });
  await test('B14 personalização, isolamento, modelo intacto e reenvio único', async () => {
    const steps = [{ title:'Início', description:'Original', assignedUserId:'alpha', priority:'high', offset:2 }];
    const models = a.load('app/tarefas/modelos/actions');
    assert.equal((await models.getClientOnboardingModels('A','clientA')).data.configured,true);
    assert.equal((await models.getClientOnboardingModels('A','neighbor')).data.configured,false);
    const model = await admin.taskTemplate.create({data:{ organizationId:'A', serviceId:'social', name:'Plano', steps }});
    const preview = (await models.getClientOnboardingModels('A','clientA')).data;
    const input = {workspaceId:'A', clientId:'clientA', templateId:model.id, date:'2030-01-01', revision:preview.models[0].revision};
    const change = { assignedUserId:'bravo', description:'Só aqui', offset:7, title:'Ignorar' };
    assert.equal((await models.generateClientOnboarding({...input,overrides:[{...change,assignedUserId:'portal'}]})).ok,false);
    const generate = () => models.generateClientOnboarding({...input,overrides:[change]});
    assert.equal((await generate()).data.repeated,false);
    assert.equal((await generate()).data.repeated,true);
    assert.equal(await admin.task.count({where:{...scope,title:'Início',description:change.description,assignedUserId:'bravo',dueDate:new Date('2030-01-08')}}),1);
    assert.deepEqual((await admin.taskTemplate.findUnique({where:{id:model.id}})).steps,steps);
  });
  await calendarCases({admin,left,right,memory,test});
  assert.equal(failures, 0);
  async function concurrent() {
    const pending = 'publication.updateMany';
    const save = 'publication.update';
    await test('B01 duas aprovações públicas idênticas', async () => {
      const row = await publish('simultaneous');
      const results = await race(report, [a, pending, () => approve(row, a)], [guest, pending, () => approve(row)]);
      results.forEach(ok);
      await once(row, 'approved');
    });

    await test('B01 aprovação no portal contra ajuste público', async () => {
      const row = await publish('opposite');
      const [approval, changes] = await race(report,
        [customer, pending, () => decide(row)], [guest, pending, () => adjust(row)]);
      assert.notEqual(approval.success, changes.success);
      await once(row, approval.success ? 'approved' : 'changes_requested');
      const [record] = await history(row.id);
      assert.equal(record.comment, approval.success ? null : 'Corrigir');
      assert.equal(record.authorId, approval.success ? 'portal' : null);
    });

    for (const [name, change] of [['edição', edit], ['renovação', renew]]) {
      for (const decisionFirst of [false, true]) {
        const order = decisionFirst ? 'decisão primeiro' : 'mudança primeiro';
        await test('B01 B02 aprovação contra ' + name + ' · ' + order, async () => {
          const row = await publish(name + '-' + order);
          const mutation = [b, save, () => change(row)];
          const approval = [customer, pending, () => decide(row)];
          const [winner, stale] = decisionFirst
            ? await race(report, approval, mutation, true)
            : await race(report, mutation, approval, true);
          ok(winner);
          denied(stale);
          const saved = await getPost(row.id);
          assert.deepEqual(saved.images, row.images);
          assert.equal(saved.imageUrl, row.imageUrl);
          if (decisionFirst) {
            await once(row, 'approved');
            assert.equal(saved.revision, 1);
            assert.equal(saved.caption, 'Inicial');
            assert.equal(saved.approvalToken, row.approvalToken);
          } else {
            assert.equal(saved.status, 'pending_approval');
            assert.equal(saved.revision, change === edit ? 2 : 1);
            assert.equal(saved.caption, change === edit ? 'Atualizada' : 'Inicial');
            assert.notEqual(saved.approvalToken, row.approvalToken);
            denied(await approve(row));
            assert.deepEqual(await history(row.id), []);
            const logs = await events(row.id);
            assert.equal(logs.length, 1);
            assert.match(logs[0].action, change === edit ? /^PUBLICATION_UPDATED/ : /^PUBLICATION_APPROVAL_LINK_REGENERATED/);
          }
        });
      }
    }
    await test('B01 duas renovações da mesma versão já aprovada', async () => {
      const row = await publish('rotate-race');
      ok(await approve(row));
      const approved = await getPost(row.id);
      const results = await race(report,
        [a, save, () => a.pub.regeneratePublicationApprovalLinkAction(row.id, 'A', 1, approved.updatedAt.toISOString())],
        [b, save, () => renew(approved)]);
      assert.equal(results.filter(result => result.success).length, 1);
      const updated = await getPost(row.id);
      assert.equal(updated.status, 'approved');
      assert.equal(updated.revision, 1);
      assert.notEqual(updated.approvalToken, approved.approvalToken);
      assert.equal(updated.approvalToken, results.find(result => result.success).data.approvalToken);
      assert.equal((await history(row.id)).length, 1);
      assert.equal((await events(row.id)).length, 2);
    });
    await test('B01 aprovação após edição administrativa concorrente', async () => {
      const row = await publish('admin-race');
      const results = await race(report,
        [b, save, () => b.pub.updatePublicationAction(row.id,
          { ...post, responsibleUser: 'bravo', expectedVersion: row.updatedAt.toISOString() }, 'A')],
        [customer, pending, () => decide(row)], true);
      results.forEach(ok);
      const updated = await getPost(row.id);
      assert.equal(updated.responsibleUser, 'bravo');
      assert.equal(updated.status, 'approved');
      assert.equal(updated.revision, 1);
      assert.equal(updated.approvalToken, row.approvalToken);
      assert.equal((await history(row.id)).length, 1);
      assert.equal((await events(row.id)).length, 2);
    });
    await test('B02 arquivamento do cliente durante a decisão', async () => {
      await admin.client.create({ data: { id: 'during', companyName: 'Durante', organizationId: 'A' } });
      const row = await publish('archive-during', { clientId: 'during' });
      const [archived, decision] = await race(report, [a, 'client.update', () => a.clients.archiveClient('during', 'A')],
        [guest, pending, () => adjust(row)], true);
      ok(archived);
      denied(decision);
      assert.equal((await getPost(row.id)).revision, 2);
      assert.deepEqual(await history(row.id), []);
      assert.deepEqual(await events(row.id), []);
      ok(await a.clients.restoreClient('during', 'A'));
      denied(await approve(row));
    });

    await test('B03 edições da mesma versão', async () => {
      const row = await task('edits');
      const results = await race(report, [a, 'task.updateMany', () => write(a, row, { title: 'Título A' })],
        [b, 'task.updateMany', () => write(b, row, { title: 'Inicial', description: 'Texto B' })]);
      assert.equal(results.filter(result => result.success).length, 1);
      assert.equal(results.filter(result => result.conflict).length, 1);
      const saved = await getTask(row.id);
      assert.equal(saved.version, 1);
      assert.equal(saved.title, results[0].success ? 'Título A' : 'Inicial');
      assert.equal(saved.description, results[0].success ? 'Original' : 'Texto B');
      assert.deepEqual((await events(row.id)).map(e => e.action), ['TASK_UPDATED']);
    });
    for (const status of ['completed','pending']) {
      await test('B03 transição simultânea para ' + status, async () => {
        const initial = await task('status-' + status);
        if (status === 'pending') ok(await write(a, initial, { status: 'completed' }));
        const row = await getTask(initial.id);
        if (status === 'pending') assert(row.completedAt);
        const results = await race(report, [a, 'task.updateMany', () => write(a, row, { status })],
          [b, 'task.updateMany', () => write(b, row, { status })]);
        assert.equal(results.filter(result => result.success).length, 1);
        assert.equal(results.filter(result => result.conflict).length, 1);
        const saved = await getTask(row.id);
        assert.equal(saved.version, row.version + 1);
        assert.equal(saved.status, status);
        assert.equal(Boolean(saved.completedAt), status === 'completed');
        assert.equal(saved.title, row.title);
        assert.equal(saved.description, row.description);
        const logs = await events(row.id);
        assert.deepEqual(logs.map(e => e.action), status === 'completed' ? ['TASK_COMPLETED'] : ['TASK_COMPLETED','TASK_REOPENED']);
        assert.deepEqual(logs.map(e => e.details.version), status === 'completed' ? [1] : [1,2]);
      });
    }

    await test('B04 gravação válida com cliente ativo e vínculo vigente', async () => {
      ok(await newTask('Controle permitido', a, 'neighbor'));
      const rows = await admin.task.findMany({ where: { title: 'Controle permitido' } });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].organizationId, 'A');
      assert.equal(rows[0].clientId, 'neighbor');
      assert.deepEqual((await events(rows[0].id)).map(e => e.action), ['TASK_CREATED']);
    });

    // Inclui a última janela antes da confirmação, com tarefa e auditoria já inseridas.
    for (const kind of ['troca de empresa', 'revogação do papel', 'fim do suporte', 'arquivamento do cliente']) {
      const member = kind === 'revogação do papel';
      const isSupport = kind === 'fim do suporte';
      const archive = kind === 'arquivamento do cliente';
      for (const point of ['beforeTransaction','task.create','afterAudit']) {
        const label = kind + ' · ' + point;
        await test('B04 ' + label, async () => {
          const count = await admin.auditLog.count();
          const [connection] = await left.$queryRaw`SELECT pg_backend_pid() AS pid`;
          const actor = isSupport ? support : a;
          const gate = barrier(actor, point);
          const writing = newTask(label, actor, archive ? 'neighbor' : undefined);
          try {
            const writer = await gate.arrived;
            if (point !== 'beforeTransaction') assert(writer?.xid);
            if (point === 'afterAudit') {
              assert.equal(await admin.task.count({ where: { title: label } }), 0);
              assert.equal(await admin.auditLog.count(), count);
            }
            await admin.$transaction(async tx => {
              const revoker = await backend(tx);
              assert.notEqual(revoker.pid, writer?.pid ?? connection.pid);
              if (writer) assert.notEqual(revoker.xid, writer.xid);
              report('OK barreira de contexto · PIDs ' + (writer?.pid ?? connection.pid) + ' / ' + revoker.pid);
              if (archive) await tx.client.update({ where: { id: 'neighbor' }, data: { status: 'archived', archivedAt: new Date() } });
              else if (isSupport) await tx.session.update({ where: { id: 'support' }, data: { supportOrganizationId: null } });
              else if (member) await tx.member.update({ where: { id: 'alpha' }, data: { role: 'viewer', version: { increment: 1 } } });
              else await tx.session.update({ where: { id: 'alpha' }, data: { activeOrganizationId: 'B' } });
            }, { isolationLevel: 'Serializable' });
            gate.open();
            const result = await writing;
            const rows = await admin.task.findMany({ where: { title: label }, select: { organizationId: true } });
            const delta = await admin.auditLog.count() - count;
            if (rows.length || delta) report('FALHA B04 · registros A=' + rows.filter(r => r.organizationId === 'A').length +
              ' B=' + rows.filter(r => r.organizationId === 'B').length + ' eventos=' + delta);
            denied(result);
            assert.equal(rows.length, 0);
            assert.equal(delta, 0);
          } finally {
            gate.open();
            await Promise.allSettled([writing]);
            if (archive) await admin.client.update({ where: { id: 'neighbor' }, data: { status: 'active', archivedAt: null } });
            else if (isSupport) await admin.session.update({ where: { id: 'support' }, data: { supportOrganizationId: 'A' } });
            else if (member) await admin.member.update({ where: { id: 'alpha' }, data: { role: 'admin', version: { increment: 1 } } });
            else await admin.session.update({ where: { id: 'alpha' }, data: { activeOrganizationId: 'A' } });
          }
        });
      }
    }
  }
}
