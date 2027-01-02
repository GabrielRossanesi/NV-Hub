// Synthetic HTTP transport. No passthrough to Google or a local account.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

export function fixture() {
  Object.assign(process.env, {
    GOOGLE_CALENDAR_CLIENT_ID: 'calendar.synthetic.invalid',
    GOOGLE_CALENDAR_CLIENT_SECRET: 'fixture',
    GOOGLE_CALENDAR_KEY: randomBytes(32).toString('hex'),
    GOOGLE_CALENDAR_ORIGIN: 'http://127.0.0.1:3218',
  });
  const directory = [
    { id: 'personal', summary: 'Pessoal', accessRole: 'owner', timeZone: 'America/Sao_Paulo', primary: true },
    { id: 'team', summary: 'Equipe', accessRole: 'reader', timeZone: 'UTC' },
  ];
  const store = new Map();
  let seq = 0;
  const state = {
    user: 'alpha',
    directory,
    store,
    requests: 0,
    refresh: 0,
    pages: 0,
    delta: 0,
    expired: false,
    throttle: false,
    failed: false,
    identity: false,
  };
  const json = (value, status = 200) => Response.json(value, { status });
  const scope = 'calendar.calendarlist.readonly calendar.events.readonly calendar.events calendar.app.created'
    .split(' ')
    .map((x) => 'https://www.googleapis.com/auth/' + x)
    .join(' ');
  const fetch = async (input, init = {}) => {
    state.requests++;
    const u = new URL(input);
    if (u.hostname === 'oauth2.googleapis.com') {
      if (u.pathname === '/revoke') return json({});
      if (init.body.get('grant_type') === 'refresh_token') state.refresh++;
      else assert(init.body.get('code_verifier')?.length > 42);
      return json({
        access_token: 'synthetic-access-' + state.user,
        refresh_token: 'synthetic-refresh-' + state.user,
        expires_in: 3600,
        scope,
      });
    }
    if (u.hostname === 'openidconnect.googleapis.com')
      return json({ email_verified: true, sub: state.user, email: state.user + '@example.invalid' });
    assert.equal(u.hostname, 'www.googleapis.com');
    if (state.stale) {
      state.stale = false;
      return json({}, 401);
    }
    if (state.failed) throw Error('fake communication');
    if (state.throttle) {
      state.throttle = false;
      return json({}, 429);
    }
    if (u.pathname.endsWith('calendarList')) return json({ items: directory });
    const body = init.body && JSON.parse(init.body);
    if (u.pathname.endsWith('/calendars')) {
      const created = { ...body, id: 'private-' + seq++, accessRole: 'owner' };
      directory.push(created);
      return json(created);
    }
    if (u.pathname.endsWith('/events/watch')) {
      state.watch = body;
      return json({ id: body.id, resourceId: 'fake-resource', expiration: body.expiration });
    }
    if (u.pathname.endsWith('/channels/stop')) return new Response(null, { status: 204 });
    const [, cid, remote] = u.pathname.match(/calendars\/([^/]+)\/events(?:\/([^/]+))?$/) || [];
    assert(cid);
    if (state.pause) {
      const p = state.pause;
      state.pause = null;
      await p();
    }
    const user = init.headers.Authorization.split('synthetic-access-')[1];
    const key = user + '|' + cid + '|';
    if (init.method === 'GET' && !remote) {
      if (u.searchParams.has('syncToken')) {
        state.delta++;
        assert(!u.searchParams.has('timeMin'));
        if (state.expired) {
          state.expired = false;
          return json({}, 410);
        }
      }
      const items = [...store.entries()].filter(([k]) => k.startsWith(key)).map(([, event]) => event);
      if (!u.searchParams.has('pageToken') && items.length > 1) {
        state.pages++;
        return json({ items: items.slice(0, 1), nextPageToken: 'more' });
      }
      return json({
        items: u.searchParams.has('pageToken') ? items.slice(1) : items,
        nextSyncToken: 'synthetic-sync',
      });
    }
    const id = remote || body.id;
    const old = store.get(key + id);
    if (init.method === 'GET') return old ? json(old) : json({}, 404);
    assert.equal(u.searchParams.get('sendUpdates'), 'none');
    if (init.method === 'POST' && old) return json({}, 409);
    if (old && init.headers['If-Match'] !== old.etag) return json({}, 412);
    if (init.method === 'DELETE') {
      store.set(key + id, { id, status: 'cancelled' });
      return new Response(null, { status: 204 });
    }
    const event = { ...old, ...body, id, organizer: { self: true }, etag: 'v' + seq++ };
    store.set(key + id, event);
    return json(event);
  };
  return { ...{ state, fetch } };
}
