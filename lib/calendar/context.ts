import type { Prisma } from '@prisma/client';
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';
import prisma from '../prisma';
import { isDatabaseDataMode } from '../data-mode';
import { getSession } from '../tenant';
import { parseOverrides, permissionDecision } from '../access-policy';
import { getPlanDefaultFeatures, tenantRoles } from '../organization-policy';
import { isPrivilegedRole, platformMfaVerified } from '../platform-security';
import { defaults, type Options, type Source } from './model';

export type Actor = { organizationId: string; userId: string; sessionId?: string };
export type DB = Prisma.TransactionClient;
export type Credentials = {
  access: string;
  refresh: string;
  expires: number;
  email: string;
  sub: string;
  scopes: string[];
};
export type Cursor = { sync?: string; page?: string; since?: string; until?: string; started?: number };
export type Mirror = {
  id: string;
  date: string;
  etag: string;
  version: number;
  conflict?: boolean;
  gone?: boolean;
  generation: number;
};
export type Settings = {
  channels?: Record<string, { id: string; resource: string; until: number; last: string }>;
  options: Options;
  sources: Source[];
  cursors: Record<string, Cursor>;
  dedicated?: string;
  mirrors: Record<string, Mirror>;
  links: Record<string, string>;
  offset?: number;
  turn?: number;
};
export function fresh(): Settings {
  return { options: { ...defaults }, sources: [], cursors: {}, mirrors: {}, links: {} };
}
export class CalendarError extends Error {
  constructor(
    public status: string,
    public code = 0,
  ) {
    super(status);
  }
}
export function ensure(condition: unknown, status = 'denied'): asserts condition {
  if (!condition) throw new CalendarError(status);
}
export const hash = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export function config() {
  const {
    GOOGLE_CALENDAR_CLIENT_ID: client_id,
    GOOGLE_CALENDAR_CLIENT_SECRET: client_secret,
    GOOGLE_CALENDAR_KEY: key,
    GOOGLE_CALENDAR_ORIGIN: origin,
  } = process.env;
  if (
    !isDatabaseDataMode ||
    !client_id ||
    !client_secret ||
    !key ||
    !/^[a-f0-9]{64}$/i.test(key) ||
    !origin ||
    !/^(https:\/\/[a-z0-9.-]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/i.test(origin)
  )
    return null;
  return {
    client_id,
    client_secret,
    key: Buffer.from(key, 'hex'),
    origin,
    redirect_uri: origin + '/api/calendar/callback',
  };
}
export function seal(value: unknown, ...context: string[]) {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', config()!.key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(context)));
  return Buffer.concat([iv, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]).toString(
    'base64url',
  );
}
export function unseal<T>(value: string, ...context: string[]): T {
  const raw = Buffer.from(value, 'base64url');
  const d = createDecipheriv('aes-256-gcm', config()!.key, raw.subarray(0, 12));
  d.setAAD(Buffer.from(JSON.stringify(context)));
  d.setAuthTag(raw.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]).toString('utf8'));
}
export async function personal(organizationId?: string): Promise<Actor> {
  const session = await getSession();
  const active = session?.session.activeOrganizationId;
  ensure(
    isDatabaseDataMode &&
      session &&
      active &&
      (!organizationId || active === organizationId) &&
      !session.session.supportOrganizationId,
  );
  return { organizationId: active, userId: session.user.id, sessionId: session.session.id };
}
export const scope = ({ organizationId, userId }: Actor) => ({ organizationId, userId });
export function spaceKey(a: Actor) {
  return { organizationId_userId: scope(a) };
}
export async function rights(tx: DB, a: Actor) {
  const m = await tx.member.findUnique({
    where: spaceKey(a),
    select: {
      role: true,
      permissionOverrides: true,
      disabledAt: true,
      user: {
        select: {
          portalOnly: true,
          disabledAt: true,
          mustChangePassword: true,
          platformRole: true,
          twoFactorEnabled: true,
        },
      },
      organization: { select: { archivedAt: true, isActive: true, planId: true, features: true } },
    },
  });
  ensure(
    m &&
      !m.disabledAt &&
      tenantRoles.has(m.role) &&
      !m.user.disabledAt &&
      !m.user.mustChangePassword &&
      !m.user.portalOnly,
  );
  const org = m.organization;
  const plan = getPlanDefaultFeatures(org.planId as 'starter' | 'pro' | 'enterprise');
  ensure(
    org.isActive &&
      !org.archivedAt &&
      ['pro', 'enterprise'].includes(org.planId) &&
      plan.integrations &&
      (org.features?.tasks ?? plan.tasks),
  );
  if (a.sessionId) {
    const live = await tx.session.findFirst({
      where: {
        id: a.sessionId,
        userId: a.userId,
        activeOrganizationId: a.organizationId,
        supportOrganizationId: null,
        expiresAt: { gt: new Date() },
      },
      select: { mfaVerified: true },
    });
    ensure(live && (!isPrivilegedRole(m.user.platformRole) || platformMfaVerified(m.user, live)));
  } else if (isPrivilegedRole(m.user.platformRole)) ensure(m.user.twoFactorEnabled);
  const overrides = parseOverrides(m.permissionOverrides);
  ensure(permissionDecision(m.role, 'tasks.read', overrides).allowed);
  return {
    canWrite: permissionDecision(m.role, 'tasks.write', overrides).allowed,
    canPublish:
      (org.features?.publications ?? plan.publications) &&
      permissionDecision(m.role, 'publications.read', overrides).allowed,
  };
}
export async function scoped<T>(
  a: Actor,
  fn: (tx: DB, access: Awaited<ReturnType<typeof rights>>) => Promise<T>,
  lock = true,
) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('nvhub.calendar_uid',${a.userId},true),set_config('nvhub.calendar_org',${a.organizationId},true)`;
      if (lock) {
        const [row] = await tx.$queryRaw<
          { ok: boolean }[]
        >`SELECT pg_try_advisory_xact_lock(hashtextextended(${'calendar:' + a.userId},0)) ok`;
        ensure(row.ok, 'syncing');
      }
      const access = await rights(tx, a);
      const result = await fn(tx, access);
      if (lock) {
        // Take locks only at the final check, after any calls to Google.
        const rows = await tx.$queryRaw`SELECT 1 FROM public.member m
        JOIN public."user" u ON u.id=m."userId" JOIN public.organization o ON o.id=m."organizationId"
        WHERE m."organizationId"=${a.organizationId} AND m."userId"=${a.userId}
        AND (${a.sessionId ?? null}::text IS NULL OR EXISTS(SELECT 1 FROM public.session s WHERE
          s.id=${a.sessionId ?? null} AND s."userId"=u.id AND s."activeOrganizationId"=o.id AND s."supportOrganizationId" IS NULL
          AND s."expiresAt">(clock_timestamp() AT TIME ZONE 'UTC') FOR SHARE))
        FOR SHARE OF m,u,o`;
        ensure(Array.isArray(rows) && rows.length === 1);
      }
      const current = await rights(tx, a);
      ensure(access.canWrite === current.canWrite && access.canPublish === current.canPublish);
      return result;
    },
    { timeout: 32000, maxWait: 3000 },
  );
}
export const accountKey = (a: Actor) => ({ userId: a.userId });
export const readSettings = (s: string, a: Actor) => unseal<Settings>(s, 'space', a.userId, a.organizationId);
export const saveSettings = (s: Settings, a: Actor) => seal(s, 'space', a.userId, a.organizationId);
