import { timingSafeEqual } from 'node:crypto';
import { isDatabaseDataMode } from '../../../../lib/data-mode';
import { syncPortalAdSnapshots } from '../../../../lib/portal-ads';
import { logServerError } from '../../../../lib/action-errors';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isDatabaseDataMode || process.env.NVHUB_PORTAL_AD_SYNC !== '1') return new Response(null, { status: 404 });
  const key = process.env.CRON_SECRET;
  const given = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${key}`);
  if (!key || given.length !== expected.length || !timingSafeEqual(given, expected)) return new Response(null, { status: 401 });
  try {
    const result = await syncPortalAdSnapshots();
    return Response.json(result, { status: result.failed ? 503 : 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logServerError('portal.ads.cron', error);
    return new Response(null, { status: 503 });
  }
}
