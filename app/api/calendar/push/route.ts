import { after } from 'next/server';
import { accept } from '../../../../lib/calendar/channels';
import { CalendarError, config } from '../../../../lib/calendar/context';
import { execute } from '../../../../lib/calendar/service';
export const maxDuration = 60;
export async function POST(request: Request) {
  if (!config() || process.env.GOOGLE_CALENDAR_PUSH !== '1') return new Response(null, { status: 404 });
  // Google may send the initial sync message before watch() has returned. It has no side effect.
  if (request.headers.get('x-goog-resource-state') === 'sync') return new Response(null, { status: 204 });
  try {
    const actor = await accept(request.headers);
    if (actor)
      after(async () => {
        await execute(actor, { kind: 'sync' }).catch(() => null);
      });
    return new Response(null, { status: 204 });
  } catch (error) {
    return new Response(null, {
      status: error instanceof CalendarError && error.status === 'syncing' ? 503 : 403,
    });
  }
}
