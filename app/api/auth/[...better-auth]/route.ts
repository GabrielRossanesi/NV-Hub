import { auth } from '../../../../lib/auth';
import { toNextJsHandler } from 'better-auth/next-js';
import prisma from '../../../../lib/prisma';
import { validateTenantAccess } from '../../../../lib/tenant';

export const runtime = "nodejs";

const handlers = toNextJsHandler(auth);
export async function GET(request: Request) {
  if (new URL(request.url).pathname.includes('/organization/')) return Response.json({ message: 'Utilize os módulos da plataforma.' }, { status: 403 });
  return handlers.GET(request);
}

export async function POST(request: Request) {
  const path = new URL(request.url).pathname;
  const session = await auth.api.getSession({ headers: request.headers });
  if (session && !path.endsWith('/sign-out') && !path.endsWith('/sign-in/email')) {
    const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { mustChangePassword: true } });
    if (!user || user.mustChangePassword) return Response.json({ message: 'Altere sua senha inicial antes de continuar.' }, { status: 403 });
  }
  if (path.includes('/organization/')) {
    // Administração usa as actions de operador auditadas. Impede rotas genéricas
    // do plugin de contornarem suspensão, provisionamento e política de papéis.
    if (!session || !path.endsWith('/organization/set-active')) return Response.json({ message: 'Utilize a administração da plataforma.' }, { status: 403 });
    try {
      const body = await request.clone().json();
      if (typeof body.organizationId !== 'string') throw new Error('Organização inválida.');
      await validateTenantAccess(body.organizationId);
    } catch {
      return Response.json({ message: 'Organização indisponível ou acesso negado.' }, { status: 403 });
    }
  }
  return handlers.POST(request);
}
