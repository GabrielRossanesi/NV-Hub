import assert from 'node:assert/strict';
import { actions } from './actions.mjs';

export async function performanceCases({ admin, left, test }) {
  const { clients, tasks, pub, load } = actions(left, 'alpha');
  const viewer = actions(left, 'viewer');
  const org = 'A', day = '2031-04-18';
  const ids = Array.from({ length: 51 }, (_, i) => String(i).padStart(2, '0'));
  const common = { organizationId: org, createdAt: new Date(day) };
  const filters = { search: 'b10%', status: 'all', person: 'all' };
  const query = { org, filters };
  const key = { org, clientId: 'b10c00' };
  await admin.client.createMany({ data: ids.map(n => ({ ...common, id: 'b10c'+n, companyName: 'B10% '+n,
    status: n === '00' ? 'onboarding' : 'active', document: n === '00' ? '12.345.678/0001-99' : null })) });
  await admin.task.createMany({ data: ids.map(n => ({ ...common, clientId: key.clientId, id: 'b10t'+n,
    title: 'B10% '+n, priority: 'medium', description: 'Descrição '+n, dueDate: new Date(day), assignedUserId: 'alpha' })) });
  await admin.publication.createMany({ data: ids.map(n => ({ ...common, clientId: key.clientId, id: 'b10p'+n,
    caption: 'B10% '+n, platform: 'instagram', scheduledDate: day, responsibleUser: 'alpha' })) });
  await admin.client.create({ data: { organizationId: 'B', id: 'b10outside', companyName: 'B10% 00' } });
  await admin.auditLog.create({ data: { organizationId: org, action: 'TASK_CREATED', target: 'b10t00' } });
  const client = (q, page) => clients.clientPage(q, page);
  const task = (q, page) => tasks.taskPage({ ...q, calendar: '' }, page);
  const publication = (q, page) => pub.publicationPage({ ...q, focused: '' }, page);
  for (const [label, get, prefix] of [['clientes',client,'b10c'],['tarefas',task,'b10t'],['publicações',publication,'b10p']]) {
    await test('B10 '+label+' · ordem, empate, total, busca literal e última página', async () => {
      const all = [];
      for (const page of [1,2,99]) {
        const result = await get(query, page);
        assert.equal(result.total, 51);
        assert.equal(result.pages, 3);
        assert.equal(result.rows.length, page === 99 ? 3 : 24);
        all.push(...result.rows.map(row => row.id));
      }
      assert.deepEqual(all, ids.map(n => prefix+n).reverse());
      if (get !== task) {
        const found = await get({ org, filters: { ...filters, search: 'B10% 00' } }, 1);
        assert.deepEqual(found.rows.map(r => r.id), [prefix+'00']);
      } else assert.equal((await get({ org, filters: { ...filters, search: 'Descrição 00', person: 'alpha' } }, 1)).rows[0].id, prefix+'00');
      assert.equal((await get({ org, filters: { ...filters, status: 'archived' } }, 1)).total, 0);
      await assert.rejects(() => get({ ...query, org:'B' }, 1));
    });
  }
  await test('B10 filtros, links, perfil, opções e permissões', async () => {
    assert.equal((await client({ org, filters: { ...filters, status:'onboarding', search:'12345678000199' } },1)).total,1);
    assert.equal((await task({ org, filters: { ...filters, person:'bravo' } },1)).total,0);
    assert.equal((await publication({ org, filters: { ...filters, status:'awaiting_approval' } },1)).total,51);
    assert.equal((await viewer.pub.publicationPage({ ...query, focused:'b10p00' },1)).rows[0].approvalToken, undefined);
    const initial = await clients.profileHeader(key);
    assert.equal(initial.summary.taskCount,51);
    assert.equal(initial.summary.pending,51);
    assert.equal((await clients.profileTab({ ...key, tab:'tarefas' },3)).tasks[2].id,'b10t00');
    assert.equal((await clients.profileTab({ ...key, tab:'publicacoes' },3)).publications.length,3);
    assert.equal((await clients.profileTab({ ...key, tab:'historico' },1)).history.length,1);
    assert.equal((await clients.clientChoices({ org, selected:'', search:'B10% 50' },1)).rows[0].id,'b10c50');
    await assert.rejects(() => clients.profileHeader({ org, clientId:'b10outside' }));
    await assert.rejects(() => actions(left, null).tasks.taskPage({ ...query, calendar:'' },1));
  });
  await test('B10 planner por período, calendário, pendências globais e painel', async () => {
    const planner = load('app/tarefas/planner-actions');
    const input = { org, selectedDate:day, today:day, scope:'day', period:'month', kind:'all', client:key.clientId,
      responsible:'alpha', search:'B10%', showDone:false };
    const result = await planner.plannerPage(input, 5);
    assert.equal(result.publicationError,false);
    assert.equal(result.groups[day].n,102);
    assert.equal(result.groups[day].tasks,51);
    assert.equal(result.agenda.length,6);
    const late = await planner.plannerPage({ ...input, today:'2032-04-18', selectedDate:'2032-04-18', scope:'overdue' },1);
    assert.equal(late.total,102);
    assert.equal(late.agenda.length,24);
    const calendar = await tasks.taskPage({ ...query, calendar:'2031-04-01' },1);
    assert.equal(calendar.rows.length,51);
    const dashboard = load('lib/dashboard-data');
    const t = await dashboard.taskMetrics(org, new Date(day), true);
    assert.ok(t.open >= 51 && t.rows.length === 5);
    const p = await dashboard.publicationMetrics(org);
    assert.ok(p.awaiting >= 51 && p.rows.length === 4);
    const c = await dashboard.clientMetrics(org);
    assert.ok(c.total >= 51 && c.rows.length === 5);
  });
}
