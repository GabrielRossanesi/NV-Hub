import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { actions } from './actions.mjs';
import { fixture } from './google-fixture.mjs';

export async function calendarCases({ admin, left, right, memory, test }) {
  const { state, fetch } = fixture();
  const previous = globalThis.fetch;
  globalThis.fetch = fetch;
  const a = actions(left, 'cal-a'),
    b = actions(right, 'cal-b'),
    other = actions(right, 'cal-a');
  const actor = (x) => x.load('app/perfil/calendar-actions').calendar;
  const run = (cmd, x = a, org = 'C') => actor(x)(org, cmd);
  const read = async (x, org) => (await run({ kind: 'read' }, x, org)).view;
  const sync = () => run({ kind: 'sync' });
  const configure = async (patch) => {
    const v = await read();
    return run({ kind: 'configure', revision: v.revision, options: { ...v.options, ...patch } });
  };
  const day = '2027-02-02';
  const plan = (x = a, org = 'C') =>
    x
      .load('app/tarefas/planner-actions')
      .plannerPage(
        {
          org,
          selectedDate: day,
          today: day,
          period: 'month',
          scope: 'day',
          search: '',
          kind: 'event',
          client: 'all',
          responsible: 'all',
          showDone: false,
        },
        1,
      );
  const event = {
    id: 'instance',
    summary: 'Privado',
    start: { dateTime: day + 'T02:00:00Z', timeZone: 'Asia/Tokyo' },
    end: { dateTime: day + 'T03:00:00Z' },
    etag: 'v1',
    recurringEventId: 'series',
    organizer: { self: true },
    hangoutLink: 'https://meet.google.com/aaa-bbbb-ccc',
    htmlLink: 'https://calendar.google.com/event',
  };
  async function authorize(x, user) {
    state.user = user;
    const reply = await run({ kind: 'connect', level: 'read' }, x);
    const params = new URL(reply.url).searchParams;
    assert.equal(params.get('code_challenge_method'), 'S256');
    assert(
      !params
        .get('scope')
        .split(' ')
        .some((s) => s.endsWith('calendar.events')),
    );
    const cb = x.load('lib/calendar/google').callback;
    const query = new URLSearchParams({ state: params.get('state'), code: 'synthetic' });
    await assert.rejects(cb(new URLSearchParams({ state: 'invalid', code: 'synthetic' })));
    assert.equal(await cb(query), 'connected');
    await assert.rejects(cb(query));
    await run({ kind: 'sync' }, x);
  }
  const where = { id: 'cal-a' };
  try {
    for (const id of ['C', 'D'])
      await admin.organization.create({
        data: { id, slug: 'calendar-' + id.toLowerCase(), name: id, planId: 'pro' },
      });
    for (const id of ['cal-a', 'cal-b']) {
      await admin.user.create({ data: { id, name: id, email: id + '@example.invalid', emailVerified: true } });
      await admin.session.create({
        data: {
          id,
          userId: id,
          token: 'test-' + id,
          activeOrganizationId: 'C',
          expiresAt: new Date(Date.now() + 300000),
        },
      });
      await admin.member.create({ data: { id, userId: id, organizationId: 'C', role: 'admin' } });
    }
    await admin.member.create({ data: { userId: 'cal-a', organizationId: 'D', role: 'member' } });
    await test('B16 OAuth PKCE, estado de uso único, separação pessoal e RLS', async () => {
      await authorize(b, 'bravo');
      await authorize(a, 'alpha');
      const view = await read();
      assert.equal(view.email, 'alpha@example.invalid');
      assert.equal((await read(b)).email, 'bravo@example.invalid');
      assert(!JSON.stringify(view).includes('synthetic-'));
      assert(
        !(await admin.calendarAccount.findUnique({ where: { userId: 'cal-a' } })).secret.includes('synthetic-'),
      );
      if (!memory) assert.equal(await left.calendarAccount.count(), 0);
      assert.equal((await run({ kind: 'read' }, a, 'D')).status, 'denied');
      assert.equal((await run({ kind: 'read' }, actions(right, 'support'), 'A')).status, 'denied');
    });
    await test('B16 recorrência, fuso, convites, paginação, agendas e empresas', async () => {
      state.store.set('alpha|personal|instance', event);
      state.store.set('alpha|team|invited', {
        ...event,
        id: 'invited',
        organizer: { self: false },
        hangoutLink: 'https://invalid.example',
        start: { date: day },
        end: { date: '2027-02-04' },
      });
      assert.equal((await configure({ visible: ['team'], editable: ['team'] })).status, 'denied');
      const setup = await configure({ visible: ['team', 'personal'], editable: ['personal'], target: 'personal' });
      assert.equal(setup.status, 'ready');
      const result = await plan();
      assert.equal(result.total, 2);
      const e = result.agenda.find((v) => v.title === 'Privado' && v.appointment.writable).appointment;
      assert(e.recurring && e.meet);
      assert.equal(e.start, day + 'T11:00');
      assert.equal(result.groups['2027-02-03'].n, 1);
      const invite = result.agenda.find((v) => !v.appointment.writable).appointment;
      assert.equal(invite.meet, '');
      assert.equal((await run({ kind: 'remove', id: invite.id, etag: invite.etag })).status, 'denied');
      assert.equal((await plan(b)).total, 0);
      assert.equal((await run({ kind: 'remove', id: e.id, etag: e.etag }, b)).status, 'denied');
      await admin.session.update({ where, data: { activeOrganizationId: 'D' } });
      assert.equal((await read(a, 'D')).options.visible.length, 0);
      assert.equal((await plan(a, 'D')).total, 0);
      await admin.session.update({ where, data: { activeOrganizationId: 'C' } });
    });
    await test('B16 CRUD Google, intenção repetida, compromisso e tarefa explícita', async () => {
      const draft = {
        title: 'Reunião',
        calendar: 'personal',
        zone: 'America/Sao_Paulo',
        allDay: true,
        start: day,
        end: day,
        description: 'Particular',
      };
      const create = { kind: 'save', intent: randomUUID(), draft };
      assert((await run(create)).view);
      assert((await run(create)).view);
      assert.equal((await plan()).total, 3);
      assert.equal(await admin.task.count({ where: { organizationId: 'C' } }), 0);
      const appt = (await plan()).agenda.find((x) => x.title === draft.title).appointment;
      const link = { kind: 'link', id: appt.id, etag: appt.etag, title: 'Compartilhado' };
      const taskId = (await run(link)).taskId;
      assert(taskId);
      assert.equal((await run(link)).taskId, taskId);
      const task = await admin.task.findUnique({ where: { id: taskId } });
      assert.equal(task.description, null);
      assert.equal(task.title, link.title);
      const change = { ...create, id: appt.id, etag: appt.etag, draft: { ...draft, title: 'Atualizado' } };
      assert((await run(change)).view);
      assert.equal((await run(change)).status, 'conflict');
      const latest = (await plan()).agenda.find((x) => x.title === 'Atualizado').appointment;
      assert((await run({ kind: 'remove', id: latest.id, etag: latest.etag })).view);
      assert.equal((await plan()).total, 2);
      assert.equal((await admin.task.findUnique({ where: { id: taskId } })).status, 'pending');
    });
    await test('B16 exceção alterada e cancelada, syncToken, 410 e backoff', async () => {
      state.stale = true;
      state.expired = true;
      state.throttle = true;
      state.store.set('alpha|personal|instance', { ...event, summary: 'Nova ocorrência', etag: 'v2' });
      assert.equal((await sync()).status, 'ready');
      assert.equal(state.refresh, 1);
      assert(state.delta && state.pages && !state.expired && !state.throttle);
      assert((await plan()).agenda.some((x) => x.title === 'Nova ocorrência'));
      state.store.set('alpha|personal|instance', {
        id: event.id,
        status: 'cancelled',
        recurringEventId: 'series',
      });
      await sync();
      assert.equal((await plan()).total, 1);
      const lib = a.load('lib/calendar/events');
      assert.throws(() =>
        lib.eventBody({
          title: 'Gap',
          zone: 'America/New_York',
          start: '2027-03-14T02:30',
          end: '2027-03-14T04:00',
          allDay: false,
          description: '',
        }),
      );
    });
    await test('B16 espelhos sem dados privados, conflito e prazo autorizado', async () => {
      await admin.publication.create({
        data: {
          id: 'calendar-pub',
          organizationId: 'C',
          platform: 'instagram',
          responsibleUser: 'alpha',
          responsibleUserId: 'cal-a',
          caption: 'Confidencial',
          status: 'approved',
          scheduledDate: day,
        },
      });
      assert.equal((await configure({ tasks: true, publications: true })).status, 'ready');
      const copies = [...state.store.values()].filter((x) => x.description?.includes('127.0.0.1'));
      assert.equal(copies.length, 2);
      assert(!/Compartilhado|Confidencial/.test(JSON.stringify(copies)));
      const copy = copies.find((x) => x.description.includes('/tarefas'));
      const move = () =>
        Object.assign(copy, { etag: randomUUID(), start: { date: '2027-02-07' }, end: { date: '2027-02-08' } });
      move();
      assert.equal((await sync()).status, 'conflict');
      const task = () => admin.task.findFirst({ where: { organizationId: 'C' } });
      assert.equal((await task()).dueDate.toISOString().slice(0, 10), day);
      assert.equal((await run({ kind: 'resolve', revision: (await read()).revision })).status, 'ready');
      await configure({ reschedule: true });
      const actual = [...state.store.values()].find((x) => x.id === copy.id);
      Object.assign(actual, { etag: 'external', start: { date: '2027-02-07' }, end: { date: '2027-02-08' } });
      await sync();
      assert.equal((await task()).dueDate.toISOString().slice(0, 10), '2027-02-07');
      assert.equal((await task()).version, 1);
      await sync();
      assert.equal((await task()).version, 1);
    });
    await test('B16 exclusão de espelho, conclusão e arquivamento preservam originais', async () => {
      const pub = [...state.store.values()].find((x) => x.description?.includes('/publicacoes'));
      pub.status = 'cancelled';
      await sync();
      assert.equal((await admin.publication.findUnique({ where: { id: 'calendar-pub' } })).status, 'approved');
      await admin.task.updateMany({ where: { organizationId: 'C' }, data: { status: 'completed' } });
      await admin.publication.update({ where: { id: 'calendar-pub' }, data: { status: 'archived' } });
      await sync();
      await sync();
      assert.equal(await admin.task.count({ where: { organizationId: 'C', status: 'completed' } }), 1);
      assert.equal(
        [...state.store.values()].filter((x) => x.description?.includes('/tarefas') && x.status !== 'cancelled')
          .length,
        0,
      );
    });
    await test('B16 sincronização concorrente e revogação de vínculo', async () => {
      if (!memory) {
        let concurrent;
        state.pause = async () => {
          concurrent = await run({ kind: 'sync' }, other);
        };
        await sync();
        assert.equal(concurrent.status, 'syncing');
      }
      await admin.member.update({ where, data: { permissionOverrides: { 'tasks.write': 'deny' } } });
      assert.equal((await run({ kind: 'save', draft: {}, intent: randomUUID() })).status, 'denied');
      await admin.member.update({ where, data: { disabledAt: new Date(), permissionOverrides: {} } });
      const before = state.requests;
      assert.equal((await sync()).status, 'denied');
      await assert.rejects(
        a.load('lib/calendar/service').execute({ userId: 'cal-a', organizationId: 'C' }, { kind: 'sync' }),
      );
      assert.equal(state.requests, before);
      await admin.member.update({ where, data: { disabledAt: null } });
    });
    await test('B16 falha Google, reconexão, desconexão e limpeza de cache', async () => {
      await authorize(a, 'alpha');
      assert.equal((await read()).options.target, 'personal');
      process.env.GOOGLE_CALENDAR_PUSH = '1';
      process.env.GOOGLE_CALENDAR_ORIGIN = 'https://qa.example.invalid';
      await sync();
      const { accept } = a.load('lib/calendar/channels');
      const headers = new Headers({
        'x-goog-channel-id': state.watch.id,
        'x-goog-channel-token': state.watch.token,
        'x-goog-message-number': '2',
        'x-goog-resource-id': 'invalid',
        'x-goog-resource-state': 'exists',
      });
      await assert.rejects(accept(headers));
      headers.set('x-goog-resource-id', 'fake-resource');
      assert.equal((await accept(headers)).userId, 'cal-a');
      assert.equal(await accept(headers), null);
      delete process.env.GOOGLE_CALENDAR_PUSH;
      process.env.GOOGLE_CALENDAR_ORIGIN = 'http://127.0.0.1:3218';
      state.failed = true;
      assert.equal((await sync()).status, 'failed');
      state.failed = false;
      assert.equal((await run({ kind: 'disconnect' })).status, 'disconnected');
      assert.equal(await admin.calendarEvent.count({ where: { userId: 'cal-a' } }), 0);
      assert.equal((await read(b)).email, 'bravo@example.invalid');
      assert.equal(await admin.task.count({ where: { organizationId: 'C' } }), 1);
    });
  } finally {
    globalThis.fetch = previous;
  }
}
