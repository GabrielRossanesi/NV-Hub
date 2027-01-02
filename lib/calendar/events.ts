import { CalendarError, ensure, hash, scope, type Actor, type DB, type Settings } from './context';
import { enc, path, type Google } from './google';
import { editableRole, type Appointment, type Draft, type Source } from './model';

type Point = { date?: string; dateTime?: string; timeZone?: string };
export type Event = {
  id: string;
  etag: string;
  status?: string;
  summary?: string;
  description?: string;
  htmlLink?: string;
  hangoutLink?: string;
  start?: Point;
  end?: Point;
  recurringEventId?: string;
  recurrence?: string[];
  locked?: boolean;
  eventType?: string;
  organizer?: { self?: boolean };
  attendees?: { self?: boolean; responseStatus?: string }[];
  attendeesOmitted?: boolean;
  extendedProperties?: { private?: Record<string, string> };
  transparency?: string;
};
export const shift = (day: string, n: number) =>
  new Date(Date.parse(day + 'T00:00:00Z') + 86400000 * n).toISOString().slice(0, 10);
function wall(date: string, zone: string) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(date));
  const pick = (type: string) => parts.find((v) => v.type === type)?.value;
  return `${pick('year')}-${pick('month')}-${pick('day')}T${pick('hour')}:${pick('minute')}`;
}
function allowedUrl(url: string | undefined, hosts: string[]) {
  if (url)
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && hosts.includes(parsed.host) && !parsed.username && !parsed.password)
        return parsed.href;
    } catch {}
  return '';
}
export function writable(event: Event) {
  return (
    !!event.organizer?.self &&
    !event.locked &&
    !event.attendeesOmitted &&
    !event.attendees?.some((x) => !x.self) &&
    (!event.eventType || event.eventType === 'default') &&
    !event.recurrence?.length &&
    event.status !== 'cancelled'
  );
}
export function project(a: Actor, source: Source, event: Event) {
  if (
    event.status === 'cancelled' ||
    !event.start ||
    !event.end ||
    event.attendees?.some((x) => x.self && x.responseStatus === 'declined')
  )
    return;
  const zone = event.start.timeZone || source.zone;
  const allDay = !!event.start.date;
  const start = allDay ? event.start.date! : wall(event.start.dateTime!, zone);
  const end = allDay ? shift(event.end.date!, -1) : wall(event.end.dateTime!, zone);
  const id = hash(a.userId, a.organizationId, source.id, event.id);
  const payload: Appointment = {
    id,
    calendar: source.id,
    zone,
    start,
    end,
    allDay,
    title: event.summary || 'Ocupado',
    description: event.description || '',
    busy: event.transparency !== 'transparent',
    etag: event.etag,
    recurring: !!event.recurringEventId,
    writable: editableRole(source.role) && writable(event),
    link: allowedUrl(event.htmlLink, ['calendar.google.com', 'www.google.com']),
    meet: allowedUrl(event.hangoutLink, ['meet.google.com']),
  };
  return {
    ...scope(a),
    id,
    calendar: source.id,
    remote: event.id,
    series: event.recurringEventId || null,
    firstDay: start.slice(0, 10),
    lastDay:
      !allDay && end.endsWith('T00:00') && end.slice(0, 10) > start.slice(0, 10)
        ? shift(end.slice(0, 10), -1)
        : end.slice(0, 10),
    title: payload.title,
    payload,
  };
}
async function cache(tx: DB, a: Actor, s: Source, items: Event[]) {
  if (!items.length) return;
  const unique = [...new Map(items.map((e) => [e.id, e])).values()];
  const where = { ...scope(a), calendar: s.id };
  const series = unique.filter((e) => e.status === 'cancelled' && !e.recurringEventId).map((e) => e.id);
  await tx.calendarEvent.deleteMany({
    where: { ...where, OR: [{ remote: { in: unique.map((e) => e.id) } }, { series: { in: series } }] },
  });
  const data = unique.flatMap((event) => project(a, s, event) ?? []);
  if (data.length) await tx.calendarEvent.createMany({ data });
}
type Page = { items?: Event[]; nextPageToken?: string; nextSyncToken?: string; accessRole?: string };
export async function pull(tx: DB, a: Actor, s: Source, state: Settings, g: Google) {
  const key = hash(s.id);
  let cursor = state.cursors[key] || {};
  for (let page = 0; page < 6; page++) {
    const params = new URLSearchParams({ singleEvents: 'true', showDeleted: 'true', maxResults: '250' });
    if (!cursor.page && cursor.started && cursor.started < Date.now() - 14 * 86400000) cursor = {};
    if (cursor.sync) params.set('syncToken', cursor.sync);
    else {
      cursor.started ??= Date.now();
      cursor.since ??= new Date(cursor.started - 180 * 86400000).toISOString();
      cursor.until ??= new Date(cursor.started + 400 * 86400000).toISOString();
      params.set('timeMin', cursor.since);
      params.set('timeMax', cursor.until);
    }
    if (cursor.page) params.set('pageToken', cursor.page);
    const where = { ...scope(a), calendar: s.id };
    try {
      const result = await g.call<Page>(path(s.id) + '?' + params);
      if (!cursor.sync && !cursor.page) await tx.calendarEvent.deleteMany({ where });
      ensure(!result.accessRole || ['reader', 'writer', 'owner'].includes(result.accessRole));
      await cache(tx, a, s, result.items || []);
      if (!result.nextPageToken) {
        ensure(result.nextSyncToken, 'failed');
        state.cursors[key] = { sync: result.nextSyncToken, started: cursor.started };
        return true;
      }
      state.cursors[key] = cursor = { ...cursor, page: result.nextPageToken };
    } catch (error) {
      if (error instanceof CalendarError && [403, 404, 410].includes(error.code)) {
        await tx.calendarEvent.deleteMany({ where });
        delete state.cursors[key];
        if (error.code === 410 && (cursor.sync || cursor.page)) {
          cursor = {};
          continue;
        }
      }
      throw error;
    }
  }
  return false;
}
function validTime(value: string, zone: string, allDay: boolean) {
  ensure(
    typeof value === 'string' && (allDay ? /^\d{4}-\d\d-\d\d$/ : /^\d{4}-\d\d-\d\dT\d\d:\d\d$/).test(value),
    'invalid',
  );
  const day = value.slice(0, 10);
  ensure(Number.isFinite(Date.parse(day)) && shift(day, 0) === day, 'invalid');
  if (allDay) return;
  // Reject nonexistent civil times and ambiguous DST folds instead of picking an offset silently.
  const utc = Date.parse(value + ':00Z');
  ensure(Number.isFinite(utc), 'invalid');
  const offsets = new Set(
    [-86400000, 0, 86400000].map((delta) => {
      const instant = utc + delta;
      return Date.parse(wall(new Date(instant).toISOString(), zone) + ':00Z') - instant;
    }),
  );
  ensure(
    [...offsets].filter((offset) => wall(new Date(utc - offset).toISOString(), zone) === value).length === 1,
    'invalid',
  );
}
export function eventBody(d: Draft) {
  ensure(
    typeof d.title === 'string' &&
      d.title.trim() &&
      d.title.length <= 250 &&
      typeof d.description === 'string' &&
      d.description.length <= 8000 &&
      typeof d.allDay === 'boolean' &&
      typeof d.zone === 'string' &&
      /^[A-Za-z0-9_/+-]{1,80}$/.test(d.zone),
    'invalid',
  );
  try {
    new Intl.DateTimeFormat('en', { timeZone: d.zone });
  } catch {
    throw new CalendarError('invalid');
  }
  validTime(d.start, d.zone, d.allDay);
  validTime(d.end, d.zone, d.allDay);
  ensure(d.allDay ? d.end >= d.start : d.end > d.start, 'invalid');
  return {
    summary: d.title.trim(),
    description: d.description,
    start: d.allDay ? { date: d.start } : { dateTime: d.start + ':00', timeZone: d.zone },
    end: d.allDay ? { date: shift(d.end, 1) } : { dateTime: d.end + ':00', timeZone: d.zone },
  };
}
export async function insert(g: Google, calendar: string, id: string, body: object) {
  const marker = hash(id, JSON.stringify(body));
  try {
    return await g.call<Event>(path(calendar) + '?sendUpdates=none', 'POST', {
      ...body,
      id,
      visibility: 'private',
      extendedProperties: { private: { nvIntent: marker } },
    });
  } catch (error) {
    if (!(error instanceof CalendarError) || error.code !== 409) throw error;
    const prior = await g.call<Event>(path(calendar) + '/' + id);
    ensure(prior.extendedProperties?.private?.nvIntent === marker && prior.status !== 'cancelled', 'conflict');
    return prior;
  }
}
export async function change(
  tx: DB,
  a: Actor,
  state: Settings,
  g: Google,
  cmd:
    | { kind: 'save'; draft: Draft; intent: string; id?: string; etag?: string }
    | { kind: 'remove'; id: string; etag: string },
) {
  const previous = cmd.id ? await tx.calendarEvent.findFirst({ where: { ...scope(a), id: cmd.id } }) : null;
  const calendar = cmd.kind === 'save' ? cmd.draft.calendar : previous?.calendar;
  const source = state.sources.find((s) => s.id === calendar);
  ensure(source && state.options.editable.includes(source.id) && editableRole(source.role));
  if (cmd.id || cmd.kind === 'remove') {
    ensure(previous && previous.calendar === calendar && previous.id === cmd.id);
    const current = previous.payload as Appointment;
    ensure(current.writable && cmd.etag && cmd.etag === current.etag, 'conflict');
    const resource = path(source.id) + '/' + enc(previous.remote);
    const live = await g.call<Event>(resource);
    ensure(live.etag === cmd.etag, 'conflict');
    ensure(writable(live));
    if (cmd.kind === 'remove') {
      await g.call(resource + '?sendUpdates=none', 'DELETE', undefined, cmd.etag);
      await tx.calendarEvent.deleteMany({ where: { ...scope(a), id: previous.id } });
    } else {
      const changed = await g.call<Event>(resource + '?sendUpdates=none', 'PATCH', eventBody(cmd.draft), cmd.etag);
      await cache(tx, a, source, [changed]);
    }
  } else {
    ensure(/^[0-9a-f-]{36}$/i.test(cmd.intent), 'invalid');
    const event = await insert(
      g,
      source.id,
      hash(a.userId, a.organizationId, source.id, cmd.intent),
      eventBody(cmd.draft),
    );
    await cache(tx, a, source, [event]);
  }
}
