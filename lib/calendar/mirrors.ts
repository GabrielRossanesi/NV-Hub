import { CalendarError, config, ensure, hash, rights, type Actor, type DB, type Settings } from './context';
import { insert, shift, writable, type Event } from './events';
import { enc, path, type Google } from './google';
type RecordRef = { id: string; task: boolean; date: string; version: number };
function body(row: RecordRef) {
  const route = row.task ? '/tarefas?tarefa=' : '/publicacoes?publicacao=';
  return {
    summary: row.task ? 'Tarefa do NV Hub' : 'Publicação do NV Hub',
    description: config()!.origin + route + enc(row.id),
    start: { date: row.date },
    end: { date: shift(row.date, 1) },
    transparency: 'transparent',
  };
}
export async function mirrorChanges(
  tx: DB,
  a: Actor,
  s: Settings,
  g: Google,
  all: Awaited<ReturnType<Google['directory']>>,
  resolve: boolean,
) {
  const access = await rights(tx, a);
  if (!access.canWrite || (!s.options.tasks && !s.options.publications)) return true;
  const org = a.organizationId;
  const marker = 'nvhub:' + hash(a.userId, org);
  const found = all.filter((c) => c.description === marker && c.accessRole === 'owner');
  ensure(found.length <= 1, 'conflict');
  if (s.dedicated) ensure(found[0]?.id === s.dedicated, 'conflict');
  if (!s.dedicated) {
    const created =
      found[0] ||
      (await g.call<{ id: string }>('/calendars', 'POST', {
        summary: 'NV Hub',
        description: marker,
        timeZone: 'America/Sao_Paulo',
      }));
    ensure(created.id, 'failed');
    s.dedicated = created.id;
  }
  const calendar = s.dedicated;
  const records = new Map<string, RecordRef>();
  if (s.options.tasks) {
    const tasks = await tx.task.findMany({
      where: {
        organizationId: org,
        assignedUserId: a.userId,
        dueDate: { not: null },
        archivedAt: null,
        status: { notIn: ['completed', 'cancelled', 'archived'] },
      },
      select: { id: true, dueDate: true, version: true },
    });
    for (const task of tasks)
      records.set('t:' + task.id, {
        id: task.id,
        task: true,
        version: task.version,
        date: task.dueDate!.toISOString().slice(0, 10),
      });
  }
  if (s.options.publications && access.canPublish) {
    const posts = await tx.publication.findMany({
      where: {
        organizationId: org,
        responsibleUserId: a.userId,
        archivedAt: null,
        status: { notIn: ['archived', 'posted', 'cancelled'] },
        scheduledDate: { not: '' },
      },
      select: { id: true, scheduledDate: true, updatedAt: true },
    });
    for (const p of posts) {
      const date = p.scheduledDate.slice(0, 10);
      if (/^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) && shift(date, 0) === date)
        records.set('p:' + p.id, { id: p.id, task: false, date, version: p.updatedAt.getTime() });
    }
  }
  const keys = [...new Set([...records.keys(), ...Object.keys(s.mirrors)])]
    .filter((k) => (k.startsWith('t:') ? s.options.tasks : s.options.publications && access.canPublish))
    .sort();
  if (!keys.length) return true;
  const start = resolve ? 0 : (s.offset || 0) % keys.length;
  for (let i = start; i < keys.length; i++) {
    if (resolve && !s.mirrors[keys[i]]?.conflict) continue;
    if (!resolve && i - start >= 30) {
      s.offset = i;
      return false;
    }
    const key = keys[i],
      row = records.get(key),
      last = s.mirrors[key];
    s.offset = i;
    // Resolution only applies to the last version explicitly reviewed.
    if (!last || last.gone) {
      if (row && (!last || last.version !== row.version || last.date !== row.date)) {
        const generation = (last?.generation || 0) + 1;
        const id = hash(calendar, org, a.userId, key, String(generation));
        const event = await insert(g, calendar, id, body(row));
        s.mirrors[key] = { id, etag: event.etag, date: row.date, version: row.version, generation };
      }
      continue;
    }
    const url = path(calendar) + '/' + enc(last.id);
    let live: Event | undefined;
    try {
      live = await g.call<Event>(url);
    } catch (e) {
      if (!(e instanceof CalendarError) || ![404, 410].includes(e.code)) throw e;
    }
    // A removed mirror is a tombstone; it never mutates the internal object.
    if (!live || live.status === 'cancelled') {
      last.gone = true;
      last.conflict = false;
      if (row) {
        last.version = row.version;
        last.date = row.date;
      }
      continue;
    }
    const remoteChanged = last.etag !== live.etag;
    if (!writable(live) || live.recurringEventId) {
      last.etag = live.etag;
      last.conflict = true;
      continue;
    }
    if (last.conflict && (!resolve || last.etag !== live.etag)) {
      last.etag = live.etag;
      continue;
    }
    if (!row) {
      if (remoteChanged) {
        last.conflict = true;
        last.etag = live.etag;
        continue;
      }
      await g.call(url + '?sendUpdates=none', 'DELETE', undefined, live.etag);
      last.gone = true;
      last.conflict = false;
      last.version = -1;
      continue;
    }
    const desired = body(row);
    const day = live.start?.date;
    const sameContent =
      live.summary === desired.summary &&
      live.description === desired.description &&
      day &&
      live.end?.date === shift(day, 1);
    if (remoteChanged && (!sameContent || day !== row.date)) {
      if (
        row.task &&
        sameContent &&
        day &&
        s.options.reschedule &&
        row.version === last.version &&
        last.date === row.date &&
        day !== last.date &&
        /^\d{4}-\d\d-\d\d$/.test(day) &&
        shift(day, 0) === day &&
        (await rights(tx, a)).canWrite
      ) {
        const changed = await tx.task.updateMany({
          where: {
            organizationId: org,
            id: row.id,
            version: last.version,
            assignedUserId: a.userId,
            archivedAt: null,
            status: { notIn: ['cancelled', 'archived', 'completed'] },
          },
          data: { dueDate: new Date(day + 'T00:00:00Z'), version: { increment: 1 } },
        });
        if (changed.count) {
          await tx.auditLog.create({
            data: { organizationId: org, userId: a.userId, action: 'TASK_RESCHEDULED_GOOGLE', target: row.id },
          });
          last.version++;
          last.date = day;
          last.etag = live.etag;
          continue;
        }
      }
      last.conflict = true;
      last.etag = live.etag;
      continue;
    }
    if (!sameContent || day !== row.date) {
      const result = await g.call<Event>(url + '?sendUpdates=none', 'PATCH', desired, live.etag);
      last.etag = result.etag;
    } else last.etag = live.etag;
    last.version = row.version;
    last.date = row.date;
    last.conflict = false;
  }
  s.offset = 0;
  return true;
}
