import { randomBytes, createHash } from 'node:crypto';
import {
  CalendarError,
  accountKey,
  config,
  ensure,
  fresh,
  hash,
  personal,
  rights,
  saveSettings,
  scope,
  scoped,
  seal,
  spaceKey,
  unseal,
  type Actor,
  type DB,
  type Credentials,
} from './context';
import type { Source } from './model';

const api = 'https://www.googleapis.com/calendar/v3';
const oauth = 'https://oauth2.googleapis.com/';
const prefix = 'https://www.googleapis.com/auth/calendar.';
export const edit = prefix + 'events',
  mirror = prefix + 'app.created';
const read = prefix + 'events.readonly',
  list = prefix + 'calendarlist.readonly';
type Token = { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
type Pending = { state: string; verifier: string; session: string; org: string; until: number; level: string };
type Directory = {
  items?: {
    id: string;
    summary: string;
    accessRole: string;
    timeZone: string;
    primary?: boolean;
    description?: string;
  }[];
  nextPageToken?: string;
};
export const enc = (s: string) => encodeURIComponent(s);
export const path = (calendar: string) => '/calendars/' + enc(calendar) + '/events';
export const failure = (err: unknown) => (err instanceof CalendarError ? err.status : 'failed');

async function request<T>(
  url: string,
  init: RequestInit,
  check: () => Promise<unknown>,
  retry = true,
): Promise<T> {
  for (let i = 0; ; i++) {
    await check();
    let response: Response | undefined;
    try {
      response = await fetch(url, {
        ...init,
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(5500),
      });
    } catch {
      if (!retry || i >= 2) throw new CalendarError('failed');
    }
    if (response?.ok)
      return response.status === 204 || url.endsWith('/channels/stop')
        ? ({} as T)
        : ((await response.json()) as T);
    const code = response?.status ?? 0;
    const body = await response?.json().catch(() => null);
    const rate =
      code === 429 ||
      (code === 403 && /rateLimitExceeded|quotaExceeded/i.test(body?.error?.errors?.[0]?.reason || ''));
    if ((!rate && code > 0 && code < 500) || !retry || i >= 2) {
      throw new CalendarError(
        code === 401 || body?.error === 'invalid_grant'
          ? 'expired'
          : code === 403 && !rate
            ? 'denied'
            : [409, 412].includes(code)
              ? 'conflict'
              : 'failed',
        code,
      );
    }
    const wait = Math.max(
      Number(response?.headers.get('retry-after') || 0) * 1000,
      1000 * 2 ** i + Math.random() * 500,
    );
    if (!Number.isFinite(wait) || wait > 3500) throw new CalendarError('failed', code);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}
function token(fields: Record<string, string>, check: () => Promise<unknown>) {
  const { client_id, client_secret } = config()!;
  return request<Token>(
    oauth + 'token',
    { method: 'POST', body: new URLSearchParams({ client_id, client_secret, ...fields }) },
    check,
    false,
  );
}
export async function connect(tx: DB, a: Actor, level: string) {
  ensure(['read', 'edit', 'mirror'].includes(level) && a.sessionId);
  const { client_id, redirect_uri } = config()!;
  const state = randomBytes(32).toString('base64url'),
    verifier = randomBytes(48).toString('base64url');
  const pending = seal(
    {
      state: hash(state),
      verifier,
      session: a.sessionId,
      org: a.organizationId,
      until: Date.now() + 600000,
      level,
    },
    'pending',
    a.userId,
  );
  await tx.calendarAccount.upsert({
    where: accountKey(a),
    create: { ...accountKey(a), pending },
    update: { pending },
  });
  const scopes = ['openid', 'email', list, level === 'edit' ? edit : read];
  if (level === 'mirror') scopes.push(mirror);
  return (
    'https://accounts.google.com/o/oauth2/v2/auth?' +
    new URLSearchParams({
      client_id,
      redirect_uri,
      response_type: 'code',
      access_type: 'offline',
      include_granted_scopes: 'true',
      prompt: 'consent',
      scope: scopes.join(' '),
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })
  );
}
export async function callback(params: URLSearchParams) {
  const a = await personal();
  return scoped(a, async (tx, access) => {
    const where = accountKey(a),
      account = await tx.calendarAccount.findUnique({ where });
    ensure(account?.pending);
    const p = unseal<Pending>(account.pending, 'pending', a.userId);
    ensure(
      p.session === a.sessionId &&
        p.org === a.organizationId &&
        p.state === hash(params.get('state') || '') &&
        p.until > Date.now(),
    );
    await tx.calendarAccount.update({ where, data: { pending: null } });
    const code = params.get('code');
    if (!code || params.has('error') || (!access.canWrite && p.level !== 'read')) return 'denied';
    const check = () => rights(tx, a);
    try {
      const t = await token(
        {
          code,
          code_verifier: p.verifier,
          grant_type: 'authorization_code',
          redirect_uri: config()!.redirect_uri,
        },
        check,
      );
      const scopes = (t.scope || '').split(' ');
      ensure(
        scopes.includes(list) &&
          (scopes.includes(read) || scopes.includes(edit)) &&
          (p.level === 'read' || scopes.includes(p.level === 'edit' ? edit : mirror)),
      );
      const profile = await request<{ sub: string; email: string; email_verified: boolean }>(
        'https://openidconnect.googleapis.com/v1/userinfo',
        { headers: { Authorization: 'Bearer ' + t.access_token } },
        check,
      );
      ensure(profile.sub && profile.email && profile.email_verified === true);
      const old = account.secret ? unseal<Credentials>(account.secret, 'google', a.userId) : null;
      ensure(!old || old.sub === profile.sub, 'mismatch');
      const refresh = t.refresh_token || old?.refresh;
      ensure(refresh && t.access_token && t.expires_in, 'expired');
      const credentials: Credentials = {
        sub: profile.sub,
        email: profile.email,
        refresh,
        access: t.access_token,
        scopes,
        expires: Date.now() + t.expires_in * 1000,
      };
      await tx.calendarAccount.update({ where, data: { secret: seal(credentials, 'google', a.userId) } });
      await tx.calendarSpace.upsert({
        where: spaceKey(a),
        create: { ...scope(a), settings: saveSettings(fresh(), a) },
        update: { status: 'pending', revision: { increment: 1 } },
      });
      return 'connected';
    } catch (error) {
      return failure(error);
    }
  });
}
export async function disconnect(tx: DB, a: Actor, credentials: Credentials) {
  // Delete local access even if the remote grant already expired.
  let revoked = false;
  try {
    await rights(tx, a);
    revoked = (
      await fetch(oauth + 'revoke', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        body: new URLSearchParams({ token: credentials.refresh }),
      })
    ).ok;
  } catch {}
  await tx.calendarAccount.delete({ where: accountKey(a) });
  return revoked ? 'disconnected' : 'revoke';
}
export type Google = ReturnType<typeof google>;
export function google(tx: DB, a: Actor, c: Credentials) {
  const deadline = Date.now() + 21500;
  const check = async () => {
    if (Date.now() > deadline) throw new CalendarError('partial');
    return rights(tx, a);
  };
  async function refresh() {
    const t = await token({ grant_type: 'refresh_token', refresh_token: c.refresh }, check);
    ensure(t.access_token && t.expires_in, 'expired');
    c.access = t.access_token;
    c.expires = Date.now() + t.expires_in * 1000;
    if (t.scope) c.scopes = t.scope.split(' ');
    if (t.refresh_token) c.refresh = t.refresh_token;
    await tx.calendarAccount.update({ where: accountKey(a), data: { secret: seal(c, 'google', a.userId) } });
  }
  async function call<T>(path: string, method = 'GET', data?: object, etag?: string): Promise<T> {
    if (c.expires < Date.now() + 90000) await refresh();
    const send = () =>
      request<T>(
        api + path,
        {
          method,
          headers: {
            Authorization: 'Bearer ' + c.access,
            'Content-Type': 'application/json',
            ...(etag ? { 'If-Match': etag } : {}),
          },
          body: data ? JSON.stringify(data) : undefined,
        },
        async () => {
          const access = await check();
          if (method !== 'GET' && !path.endsWith('/events/watch') && path !== '/channels/stop') {
            ensure(c.scopes.includes(edit) || c.scopes.includes(mirror), 'expired');
          }
          if (method !== 'GET' && !path.endsWith('/events/watch') && path !== '/channels/stop')
            ensure(access.canWrite);
        },
        method !== 'POST' || !!(data && 'id' in data),
      );
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof CalendarError) || error.code !== 401) throw error;
      await refresh();
      return send();
    }
  }
  async function directory() {
    const all: NonNullable<Directory['items']> = [];
    let page = '';
    do {
      const result: Directory = await call(
        '/users/me/calendarList?maxResults=250&showHidden=true' + (page ? '&pageToken=' + enc(page) : ''),
      );
      all.push(...(result.items ?? []));
      page = result.nextPageToken || '';
    } while (page);
    return all;
  }
  return { call, directory };
}
export function sources(all: Awaited<ReturnType<Google['directory']>>): Source[] {
  return all
    .filter((s) => ['owner', 'writer', 'reader'].includes(s.accessRole) && !s.description?.startsWith('nvhub:'))
    .map((s) => ({
      id: s.id,
      name: s.summary || s.id,
      zone: s.timeZone || 'UTC',
      role: s.accessRole,
      primary: !!s.primary,
    }));
}
