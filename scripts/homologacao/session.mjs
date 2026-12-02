import { HomologationError } from './guard.mjs';

export function cookieFrom(response) {
  const values = response.headers.getSetCookie();
  const cookie = values.map(value => value.split(';', 1)[0]).filter(value => value && !value.endsWith('=')).join('; ');
  if (!cookie || !cookie.includes('session_token=')) throw new HomologationError('real-login-cookie-missing');
  return cookie;
}
export function requestHeaders(origin, cookie = '', ip = '198.18.0.1') {
  return new Headers({ origin, 'content-type': 'application/json', 'x-forwarded-for': ip, ...(cookie ? { cookie } : {}) });
}
export async function loginThroughRoute(modules, context, email, password = context.secrets.HOMOLOG_TEST_PASSWORD) {
  const headers = requestHeaders(context.manifest.appOrigin);
  // Better Auth mantém o limitador real, inclusive se agrupar IPs locais.
  // Respeitar o prazo informado em vez de desabilitar a proteção para a suíte.
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await modules.request.withRequest(headers, () => modules.route.POST(new Request(`${context.manifest.appOrigin}/api/auth/sign-in/email`, { method: 'POST', headers, body: JSON.stringify({ email, password }) })));
    if (response.ok) return cookieFrom(response);
    const seconds = Number(response.headers.get('x-retry-after') || response.headers.get('retry-after'));
    if (response.status !== 429 || !Number.isFinite(seconds) || seconds < 0 || seconds > 30 || attempt === 2) throw new HomologationError('real-login-failed');
    await new Promise(accept => setTimeout(accept, (seconds + 1) * 1000));
  }
  throw new HomologationError('real-login-failed');
}
