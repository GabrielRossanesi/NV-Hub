import { randomUUID } from 'node:crypto';
import {
  config,
  ensure,
  hash,
  readSettings,
  saveSettings,
  scope,
  scoped,
  seal,
  spaceKey,
  unseal,
  type Actor,
  type Settings,
} from './context';
import { path, type Google } from './google';

// Notifications carry no event data. Only a validated channel can request a fresh Google read.
export async function renew(a: Actor, state: Settings, g: Google) {
  const channels = (state.channels ??= {});
  const enabled = process.env.GOOGLE_CALENDAR_PUSH === '1' && config()!.origin.startsWith('https://');
  const ids = enabled ? [...state.options.visible] : [];
  if (enabled && state.dedicated && (state.options.publications || state.options.tasks)) ids.push(state.dedicated);
  const active = new Set(ids.map((id) => hash(id)));
  const stop = async (c: { id: string; resource: string; until: number }) => {
    if (c.until > Date.now())
      await g.call('/channels/stop', 'POST', { id: c.id, resourceId: c.resource }).catch(() => null);
  };
  for (const [key, c] of Object.entries(channels)) {
    if (active.has(key)) continue;
    delete channels[key];
    await stop(c);
  }
  for (const calendar of ids) {
    const key = hash(calendar),
      prev = channels[key];
    if (prev?.until > Date.now() + 2 * 86400000) continue;
    const id = randomUUID();
    const token = seal([a.userId, a.organizationId], 'watch', id);
    ensure(token.length <= 256, 'failed');
    const result = await g.call<{ id: string; resourceId: string; expiration: string }>(
      path(calendar) + '/watch',
      'POST',
      {
        id,
        token,
        type: 'web_hook',
        address: config()!.origin + '/api/calendar/push',
        expiration: String(Date.now() + 7 * 86400000),
      },
    );
    ensure(result.id === id && result.resourceId && Number(result.expiration) > Date.now(), 'failed');
    channels[key] = { id, resource: result.resourceId, until: Number(result.expiration), last: '0' };
    if (prev) await stop(prev);
  }
}
export async function accept(headers: Headers) {
  const id = headers.get('x-goog-channel-id'),
    token = headers.get('x-goog-channel-token');
  const number = headers.get('x-goog-message-number') || '';
  const status = headers.get('x-goog-resource-state');
  ensure(
    id &&
      id.length === 36 &&
      token &&
      token.length <= 256 &&
      /^[1-9]\d{0,19}$/.test(number) &&
      (status === 'exists' || status === 'not_exists'),
  );
  const [userId, organizationId] = unseal<[string, string]>(token, 'watch', id);
  const actor = { userId, organizationId };
  return scoped(actor, async (tx) => {
    const where = spaceKey(actor);
    const row = await tx.calendarSpace.findUniqueOrThrow({ where });
    const settings = readSettings(row.settings, actor);
    const c = Object.values(settings.channels || {}).find((item) => item.id === id);
    ensure(c && c.until > Date.now() && c.resource === headers.get('x-goog-resource-id'));
    if (BigInt(number) <= BigInt(c.last)) return null;
    c.last = number;
    await tx.calendarSpace.update({ where, data: { settings: saveSettings(settings, actor), status: 'pending' } });
    await tx.calendarJob.updateMany({ where: scope(actor), data: { nextRun: new Date() } });
    return actor;
  });
}
