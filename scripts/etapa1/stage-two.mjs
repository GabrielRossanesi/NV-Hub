import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { actions, race } from './actions.mjs';

export async function stageTwo({ admin, left, right, post, test, memory, report }) {
  const a = actions(left, 'alpha'), other = actions(right, 'alpha'), b = actions(right, 'bravo');
  const portal = actions(left, 'portal').portal;
  const scope = { organizationId: 'A', clientId: 'clientA' };
  const groups = a.load('lib/portal-groups');
  const ads = a.load('lib/portal-ads');
  const ok = result => assert.equal(result.success, true);
  await test('B05 mesma tentativa, concorrência, operações e autores distintos', async () => {
    const intent = randomUUID();
    const command = { kind: 'create', intent, data: { title: 'Intent test', priority: 'medium' } };
    const send = actor => actor.tasks.writeTask('A', command);
    if (memory) ok(await send(a));
    else (await race(report, [a, 'writeIntent.createMany', () => send(a)],
      [other, 'writeIntent.createMany', () => send(other)])).forEach(ok);
    ok(await send(a));
    assert.equal((await a.tasks.writeTask('A', { ...command, data: { ...command.data, title: 'Outra' } })).success, false);
    const rows = () => admin.task.findMany({ where: { title: command.data.title, organizationId: 'A' } });
    const first = await rows();
    assert.equal(first.length, 1);
    const note = { kind: 'note', intent, id: first[0].id, content: 'Anotação' };
    ok(await a.tasks.writeTask('A', note));
    ok(await a.tasks.writeTask('A', note));
    assert.equal(await admin.taskNote.count({ where: { taskId: note.id } }), 1);
    assert.equal(await admin.auditLog.count({ where: { target: note.id } }), 2);
    ok(await send(b));
    ok(await a.tasks.writeTask('A', { ...command, intent: randomUUID() }));
    assert.equal((await rows()).length, 3);
  });
  await test('B05 reenvio de cliente, publicação e comentário do portal', async () => {
    const key = randomUUID();
    const client = () => a.clients.createClient({ name: 'Contato QA', companyName: 'Empresa QA', commercialStatus: 'active' }, 'A', key);
    const first = await client(); ok(first);
    assert.equal((await client()).data.id, first.data.id);
    const publish = () => a.pub.createRealPublication(post, 'A', key);
    const row = await publish(); ok(row);
    assert.equal((await publish()).data.id, row.data.id);
    const form = new FormData();
    form.set('revision', '1'); form.set('intent', key); form.set('decision', 'comment'); form.set('comment', 'Comentário');
    const comment = () => portal.decidePortalPublication('access', row.data.id, form);
    ok(await comment()); ok(await comment());
    assert.equal(await admin.publicationDecision.count({ where: { publicationId: row.data.id } }), 1);
    form.set('intent', randomUUID()); ok(await comment());
    assert.equal(await admin.publicationDecision.count({ where: { publicationId: row.data.id } }), 2);
  });
  await test('B07 calendário 28/29 e dia com mais de uma página', async () => {
    const create = (n, day) => ({ ...post, ...scope, id: 'cal-'+n, scheduledDate: '2028-01-'+String(day).padStart(2,'0') });
    await admin.publication.createMany({ data: Array.from({ length: 28 }, (_, i) => create(i+1,i+1)) });
    await admin.publication.create({ data: { ...create(80,29), organizationId:'B', clientId:'clientB' } });
    const month = page => groups.calendarRows(scope, '2028-01-01','2028-01-31',page,false);
    assert.equal((await month(1)).records.length,28);
    await admin.publication.create({ data: create(29,29) });
    assert.equal((await month(2)).counts.get('2028-01-29'),1);
    assert.equal((await month(1)).records.length,29);
    await admin.publication.createMany({ data: Array.from({length:28}, (_,i)=>create(i+30,29)) });
    const full = await month(1);
    assert.equal(full.counts.get('2028-01-29'),29);
    assert.equal(full.records.length,31);
    assert.equal((await groups.calendarRows(scope,'2028-01-29','2028-01-29',2,true)).records.length,1);
  });
  await test('B07 B15 quadro 30/31, busca, prazo e leitura independente', async () => {
    const make = n => ({ ...scope, id: 'lead-'+n, externalId: String(n), name: 'Pessoa '+n, createdAt: new Date(Date.UTC(2026,11,30-n)) });
    await admin.capturedLead.createMany({ data: Array.from({length:30}, (_,i)=>make(i+1)) });
    await admin.capturedLead.create({data:{...make(99),organizationId:'B',clientId:'clientB',status:'won'}});
    const board = q => groups.leadRows(scope,q,1,true,'');
    const won = rows => rows.columns.find(c=>c.stage==='won').count;
    assert.equal(won(await board('')),0);
    await admin.capturedLead.create({data:{...make(31),status:'won'}});
    const result = await board('');
    assert.equal(won(result),1);
    assert(result.list.some(row=>row.id==='lead-31'));
    assert.equal(won(await board('Pessoa 31')),1);
    assert.equal((await groups.leadRows(scope,'',1,false,'won')).list.length,1);
    const reminder = { ...make(32), nextActionDate: new Date('2026-12-30'), nextAction:'Ligar' };
    await admin.capturedLead.create({data:reminder});
    await admin.capturedLead.create({ data: { ...make(33), nextActionDate:new Date('2026-12-10'), nextAction:'Retorno' } });
    const due = () => groups.dueReturns(scope,new Date('2026-12-31'),1);
    assert.deepEqual((await due()).map(r=>r.id),['lead-33','lead-32']);
    const form = new FormData(); form.set('read','on');
    ok(await portal.portalNotificationSettings('access',form));
    assert.equal((await due()).length,2);
    await admin.companyService.create({data:{id:'leads-svc',organizationId:'A',name:'Leads',nameKey:'leads'}});
    await admin.clientService.create({data:{...scope,serviceId:'leads-svc',portalModule:'leads'}});
    await admin.clientPortalAccess.update({where:{id:'access'},data:{permissions:['social','approve','leads','editLeads']}});
    const update = new FormData();
    for(const [key,value] of Object.entries({ intent:randomUUID(), version:'0', stage:'working', contact:'on', nextDate:'2026-12-30', nextAction:'Ligar', note:'Feito' })) update.set(key,value);
    const save = () => portal.savePortalLead('access','lead-32',update);
    ok(await save()); ok(await save());
    assert.equal(await admin.leadActivity.count({where:{leadId:'lead-32'}}),1);
    assert.deepEqual((await due()).map(r=>r.id),['lead-33']);
  });
  await test('B06 filtros, consolidação, fuso, moedas e zero observado', async () => {
    const now = new Date('2026-12-29T05:00:00Z');
    const query = {period:'last30'};
    const metric = {externalId:'c', name:'Anúncio', status:'ACTIVE', clicks:20, impressions:1000, spend:10, conversions:2};
    for (const provider of ['meta','google']) {
      const id = 'ads-'+provider, timezone='America/Sao_Paulo', currency='BRL';
      await admin.adConnection.create({data:{...scope,id,accountId:id,provider,timezone,currency,credentials:'fixture',
        lastSyncAt:now,periodStart:'2026-11-29',periodEnd:'2026-12-28',campaigns:{create:{...metric,spend:300}}}});
      const snapshots = Array.from({length:30},(_,i)=>({connectionId:id, timezone, currency, day:new Date(Date.UTC(2026,10,29+i)),
        campaigns:[i===28?{...metric,spend:0,impressions:0,clicks:0,conversions:0,conversionValue:0}:{...metric,conversionValue:50}]}));
      await admin.adPortalSnapshot.createMany({data:snapshots});
      const view = async q => (await ads.portalAdHistory(scope,provider,id,ads.adWindow(q,timezone,now)))[0];
      const initial = await view({}), again = await view(query);
      assert.deepEqual(initial.current,again.current);
      assert.equal(initial.current[0].spend,290);
      const summary=(await ads.portalAdSummaries(scope,[provider],query,now))[0].accounts[0];
      assert.equal(summary.totals.spend,290);
      assert.equal(summary.source,'Diário');
      assert.deepEqual(ads.adCsvRows(summary)[0].slice(2,9),['290','BRL','2026-11-29','2026-12-28','Atual','Diário',timezone]);
      assert.equal(ads.aggregatePortalCampaigns([{campaigns:[metric]}])[0].conversionValue,undefined);
      const noAccess = await ads.portalAdHistory({ organizationId:'B',clientId:'clientB' },provider,id,ads.adWindow(query,timezone,now));
      assert.equal(noAccess.length,0);
      const zero=await view({period:'custom',from:'2026-12-27',to:'2026-12-27'});
      assert.equal(zero.current[0].spend,0);
      assert.equal(zero.current[0].conversionValue,0);
      assert.equal((await view({period:'today'})).source,'Indisponível');
      await admin.adPortalSnapshot.delete({where:{connectionId_day:{connectionId:id,day:snapshots[0].day}}});
      assert.equal((await view(query)).source,'Consolidado');
      assert.equal((await view(query)).current[0].spend,300);
      assert.equal((await view({period:'custom',from:'2026-11-29',to:'2026-11-30'})).source,'Indisponível');
    }
    const timezone='America/Los_Angeles';
    assert.equal(ads.adWindow(query,timezone,now).period.end,'2026-12-27');
    assert.equal(ads.adWindow(query,'Asia/Tokyo',now).period.end,'2026-12-28');
    await admin.adConnection.create({data:{...scope,id:'usd',accountId:'usd',provider:'google',timezone,currency:'USD',credentials:'fixture'}});
    const usd=(await ads.portalAdSummaries(scope,['google'],query,now))[0].accounts.find(row=>row.id==='usd');
    assert.deepEqual(ads.adCsvRows(usd)[0].slice(2,4),['Indisponível','USD']);
    assert.equal(usd.currency,'USD'); assert.equal(usd.totals,null);
  });
  await test('B09 interseção de pagamento e atraso sem duplicação', async () => {
    const {financeTitleWhere}=a.load('lib/tenant-finance-data');
    const {financeFilters}=a.load('lib/tenant-finance');
    await admin.financialTitle.createMany({data:[0,4000,10000].map((settledCents,index)=>({
      organizationId:'A',kind:'receivable',category:'QA',title:'QA'+index,amountCents:10000,settledCents,dueDate:new Date('2026-12-01')
    }))});
    const count = params => left.financialTitle.count({where:financeTitleWhere('A',financeFilters(params,'2026-12-10'),new Date('2026-12-10'))});
    assert.equal(await count({vencimento:'overdue'}),2);
    assert.equal(await count({situacao:'partial',vencimento:'overdue'}),1);
    assert.equal(await count({situacao:'settled',vencimento:'overdue'}),0);
  });
}
