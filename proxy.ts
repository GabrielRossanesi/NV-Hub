import { NextRequest, NextResponse } from 'next/server';
import { getSessionCookie } from 'better-auth/cookies';
import { randomBytes } from 'node:crypto';
import { isDatabaseDataMode } from './lib/data-mode';

/**
 * Backstop de autenticação (defesa em profundidade) — convenção `proxy` do
 * Next 16 (sucessora de `middleware`).
 *
 * NÃO substitui a checagem server-side dos layouts/actions — apenas adiciona uma
 * camada extra para que qualquer rota interna nova, mesmo que esqueça o layout
 * autenticado, não fique acessível sem sessão. A validação REAL da sessão
 * continua nos Server Components (via Better Auth + Prisma); aqui só verificamos,
 * de forma leve, a PRESENÇA do cookie de sessão.
 */

// Rotas públicas por prefixo (aprovação pública por token, proposta pública,
// login e endpoints do Better Auth).
const PUBLIC_PREFIXES = ['/a/', '/publicacao/', '/proposta/', '/api/auth/', '/api/portal/', '/api/publication-preview/'];
// Rotas públicas exatas (landing e as bases das rotas públicas acima).
// Capture authenticates with its own per-client API key, without a session cookie.
// The task scheduler authenticates with CRON_SECRET in its route handler.
const PUBLIC_EXACT = new Set(['/', '/login', '/a', '/publicacao', '/proposta', '/portal', '/portal/entrar', '/portal/convite', '/portal/recuperar', '/portal/redefinir', '/api/auth', '/api/leads/capture', '/api/cron/task-schedules', '/api/cron/portal-ads', '/api/cron/calendar', '/api/calendar/push', '/api/client-portal']);

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT.has(pathname)) return true;
  return PUBLIC_PREFIXES.some(prefix => pathname.startsWith(prefix));
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isDatabaseDataMode && !isPublicPath(pathname) && !getSessionCookie(request)) {
    const inPortal = pathname.startsWith('/portal/');
    const loginUrl = new URL(inPortal ? '/portal/entrar' : '/login', request.url);
    if (!inPortal) loginUrl.searchParams.set('redirect', pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (pathname.startsWith('/api/')) return NextResponse.next();

  const nonce = randomBytes(16).toString('base64');
  const development = process.env.NODE_ENV === 'development';
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data: blob:",
    ...(/^\/(?:portal|publicacoes|publicacao|a)(?:\/|$)/.test(pathname) ? ["media-src 'self' https:"] : []),
    "font-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|apple-icon\\.png$|brand/hub/[a-z0-9-]+\\.(?:svg|png|jpg|ico)$|brand/nv-hub-(?:symbol(?:-light)?|logo(?:-dark)?)\\.(?:svg|png)$|(?:icon|file|globe|next|vercel|window)\\.svg$).*)'],
};
