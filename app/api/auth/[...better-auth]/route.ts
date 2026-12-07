import { auth } from '../../../../lib/auth';
import { toNextJsHandler } from 'better-auth/next-js';
import prisma from '../../../../lib/prisma';
import { isPrivilegedRole, platformMfaVerified } from '../../../../lib/platform-security';

export const runtime = "nodejs";

const handlers = toNextJsHandler(auth);
export async function GET(request: Request) {
  if (new URL(request.url).pathname.includes('/organization/')) return Response.json({ message: 'Utilize os módulos da plataforma.' }, { status: 403 });
  return handlers.GET(request);
}

export async function POST(request: Request) {
  const path = new URL(request.url).pathname;
  if (path.replace(/\/+$/, '').match(/^\/api\/auth\/(?:request-password-reset|reset-password)$/)) return Response.json({ message: 'Use a recuperação de senha do portal.' }, { status: 403 });
  if (path === '/api/auth/update-user') return Response.json({ message: 'Use Minha conta para atualizar seu perfil.' }, { status: 403 });
  const session = await auth.api.getSession({ headers: request.headers });
  if (session && path !== '/api/auth/sign-out' && path !== '/api/auth/sign-in/email') {
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { disabledAt: true, mustChangePassword: true, platformRole: true, twoFactorEnabled: true },
    });
    if (!user || user.disabledAt || user.mustChangePassword) return Response.json({ message: 'Altere sua senha inicial antes de continuar.' }, { status: 403 });
    const enrollment = !user.twoFactorEnabled && (path === '/api/auth/two-factor/enable' || path === '/api/auth/two-factor/verify-totp');
    if (isPrivilegedRole(user.platformRole) && !platformMfaVerified(user, session.session) && !enrollment) {
      return Response.json({ message: 'Verifique sua sessão com o segundo fator.' }, { status: 403 });
    }
  }
  if (path.includes('/organization/')) {
    // Administração usa as actions de operador auditadas. Impede rotas genéricas
    // do plugin de contornarem suspensão, provisionamento e política de papéis.
    return Response.json({ message: 'Utilize a administração e o seletor de workspace da plataforma.' }, { status: 403 });
  }
  return handlers.POST(request);
}
