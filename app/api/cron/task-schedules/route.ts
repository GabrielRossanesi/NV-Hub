import { timingSafeEqual } from 'node:crypto';
import { isDatabaseDataMode } from '../../../../lib/data-mode';
import { runDueTaskSchedules } from '../../../../lib/task-template-service';
import { logServerError } from '../../../../lib/action-errors';
import { isTaskSchedulerEnabled } from '../../../../lib/task-scheduler-config';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isDatabaseDataMode || !isTaskSchedulerEnabled()) return new Response(null, { status: 404 });
  const secret = process.env.CRON_SECRET;
  const provided = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return new Response(null, { status: 401 });
  }

  try {
    const result = await runDueTaskSchedules();
    return Response.json(result, { status: result.failed || result.remaining ? 503 : 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logServerError('tasks.schedule', error);
    return Response.json({ error: 'Não foi possível processar as recorrências.' }, { status: 503 });
  }
}
