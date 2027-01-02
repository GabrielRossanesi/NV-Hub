import { timingSafeEqual } from 'node:crypto';
import { due } from '../../../../lib/calendar/service';
import { config } from '../../../../lib/calendar/context';
export const maxDuration = 60;
export async function GET(request: Request) {
  const key = process.env.CRON_SECRET;
  if (!config() || !key) return new Response(null, { status: 404 });
  const given = Buffer.from(request.headers.get('authorization') || '');
  const expected = Buffer.from('Bearer ' + key);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return new Response(null, { status: 401 });
  try {
    return Response.json(await due(), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return new Response(null, { status: 503 });
  }
}
