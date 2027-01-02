import { config } from '../../../../lib/calendar/context';
import { callback } from '../../../../lib/calendar/google';
export async function GET(request: Request) {
  const cfg = config();
  if (!cfg) return new Response(null, { status: 404 });
  const status = await callback(new URL(request.url).searchParams).catch(() => 'denied');
  return new Response(null, {
    status: 303,
    headers: {
      Location: cfg.origin + '/perfil?agenda=' + status + '#integracoes',
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
