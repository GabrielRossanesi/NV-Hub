import { createHmac, randomInt } from 'node:crypto';
import { isIP } from 'node:net';
import { headers } from 'next/headers';
import prisma from './prisma';

export const trustedClientIpHeaders = process.env.VERCEL === '1'
  ? ['x-vercel-forwarded-for']
  : process.env.NVHUB_TRUSTED_IP_HEADER ? [process.env.NVHUB_TRUSTED_IP_HEADER] : [];

export async function getClientIp(): Promise<string> {
  const [header] = trustedClientIpHeaders;
  if (!header) return 'unknown';
  const ip = (await headers()).get(header)?.trim().toLowerCase();
  if (!ip || ip.includes('%') || !isIP(ip)) return 'unknown';
  if (isIP(ip) === 4) return ip;
  const normalized = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(normalized);
  if (mapped) {
    const address = parseInt(mapped[1], 16) * 0x10000 + parseInt(mapped[2], 16);
    return [address >>> 24, (address >>> 16) & 255, (address >>> 8) & 255, address & 255].join('.');
  }
  const [start, end] = normalized.split('::');
  const prefix = start ? start.split(':') : [];
  const suffix = end ? end.split(':') : [];
  return [...prefix, ...Array<string>(8 - prefix.length - suffix.length).fill('0'), ...suffix].slice(0, 4).join(':');
}

export async function checkRateLimit(key: string, limit: number, windowMs: number) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error('Limite de requisições indisponível.');
  const bucket = createHmac('sha256', secret).update(key).digest('hex');
  const now = new Date();
  const resetAt = new Date(now.getTime() + windowMs);
  if (randomInt(128) === 0) {
    await prisma.$executeRaw`
      DELETE FROM public.approval_rate_limit WHERE key IN (
        SELECT key FROM public.approval_rate_limit WHERE "resetAt" <= ${now} LIMIT 128 FOR UPDATE SKIP LOCKED
      )
    `;
  }
  const [state] = await prisma.$queryRaw<{ count: number; resetAt: Date }[]>`
    INSERT INTO public.approval_rate_limit (key, count, "resetAt")
    VALUES (${bucket}, 1, ${resetAt})
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN approval_rate_limit."resetAt" <= ${now} THEN 1
                   ELSE LEAST(approval_rate_limit.count + 1, ${limit + 1}::integer) END,
      "resetAt" = CASE WHEN approval_rate_limit."resetAt" <= ${now} THEN ${resetAt}
                       ELSE approval_rate_limit."resetAt" END
    RETURNING count, "resetAt"
  `;
  return {
    allowed: state.count <= limit,
    retryAfterSec: Math.max(1, Math.ceil((state.resetAt.getTime() - now.getTime()) / 1000)),
  };
}
