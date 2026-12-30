import { parseOverrides, type PermissionOverrides } from './access-policy';
import { tenantRoles } from './organization-policy';
import { logServerError } from './action-errors';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import prisma from './prisma';
import { auth } from './auth';
import { isDatabaseDataMode } from './data-mode';
import { measureServerTiming } from './performance';
import { isPrivilegedRole, platformMfaVerified } from './platform-security';

// Structure of returned session from helpers
export interface TenantSession {
  user: {
    id: string;
    name: string;
    email: string;
    image?: string | null;
    platformRole?: string | null;
  };
  session: {
    id: string;
    userId: string;
    expiresAt: Date;
    activeOrganizationId?: string | null;
    mfaVerified?: boolean;
    supportOrganizationId?: string | null;
    supportPreviousOrganizationId?: string | null;
  };
}

export interface TenantMembership {
  id: string;
  role: 'owner' | 'admin' | 'member' | 'viewer';
  organizationId: string;
  userId: string;
  /**
   * true quando o acesso NÃO veio de um Member real, mas do bypass de operador
   * de plataforma (simulação). Callers de telas de tenant devem tratar isso como
   * "operador simulando" — nunca como membership genuína — e marcar o AuditLog.
   */
  viaOperatorBypass?: boolean;
  version?: number;
  permissionOverrides?: PermissionOverrides;
}

const isDatabaseMode = isDatabaseDataMode;

export const getPlatformAccount = cache((userId: string) => prisma.user.findUnique({
  where: { id: userId },
  select: { platformRole: true, mustChangePassword: true, twoFactorEnabled: true, disabledAt: true },
}));

const getAuthenticatedSession = cache(async () => {
  // Let the Next.js prerendering signal from headers() reach the framework.
  const requestHeaders = await headers();
  try {
    return await measureServerTiming('auth/session', () => auth.api.getSession({ headers: requestHeaders }));
  } catch (error) {
    logServerError('session.load', error);
    throw new Error('Não foi possível verificar sua sessão. Tente novamente.');
  }
});

export async function redirectPortalAccount() {
  if (isDatabaseMode && (await getAuthenticatedSession())?.user.portalOnly) redirect('/portal/area');
}

export async function requireInternalPageSession() {
  const session = await getSession();
  if (session) return session;
  await redirectPortalAccount();
  redirect('/login');
}

/**
 * Gets the active session from Better Auth (or a mock session in sandbox mode).
 */
export const getSession = cache(async (): Promise<TenantSession | null> => {
  if (!isDatabaseMode) {
    // Sandbox mode mock session (Operator by default to allow demo navigations)
    return {
      user: {
        id: 'user_sandbox_id',
        name: 'Ana Silva',
        email: 'ana.silva@powerponto.com.br',
        platformRole: 'operator', // Allows access to /empresas in sandbox demo
      },
      session: {
        id: 'session_sandbox_id',
        userId: 'user_sandbox_id',
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        activeOrganizationId: 'org_hub_power', // Mock org
      },
    };
  }

  const sessionData = await getAuthenticatedSession();
  if (!sessionData || sessionData.user.portalOnly) return null;

  const tenantSession: TenantSession = {
    user: {
      id: sessionData.user.id,
      name: sessionData.user.name,
      email: sessionData.user.email,
      image: sessionData.user.image,
      platformRole: (sessionData.user as Record<string, unknown>).platformRole as string | null,
    },
    session: {
      id: sessionData.session.id,
      userId: sessionData.session.userId,
      expiresAt: sessionData.session.expiresAt,
      activeOrganizationId: (sessionData.session as Record<string, unknown>).activeOrganizationId as string | null,
      mfaVerified: sessionData.session.mfaVerified === true,
      supportOrganizationId: sessionData.session.supportOrganizationId,
      supportPreviousOrganizationId: sessionData.session.supportPreviousOrganizationId,
    },
  };

  try {
    await getOrResolveActiveOrganizationId(tenantSession);
  } catch (err) {
    logServerError('session.organization', err);
  }

  return tenantSession;
});

/**
 * Validates that the logged-in user belongs to the requested organization.
 * Throws an error or returns membership if successful.
 */
export const validateTenantAccess = cache(async (organizationId: string): Promise<TenantMembership> => {
  const session = await getSession();
  
  if (!session) {
    throw new Error('Unauthorized: Session not found.');
  }

  if (!isDatabaseMode) {
    // Sandbox mode bypass
    return {
      id: 'membership_sandbox_id',
      role: 'owner',
      organizationId,
      userId: session.user.id,
    };
  }

  const accountUser = await getPlatformAccount(session.user.id);
  if (!accountUser || accountUser.disabledAt || accountUser.mustChangePassword) throw new Error('Altere sua senha inicial antes de acessar a operação.');
  if (isPrivilegedRole(accountUser.platformRole) && !platformMfaVerified(accountUser, session.session)) {
    throw new Error('Verifique sua sessão com o segundo fator.');
  }
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { isActive: true, archivedAt: true } });
  if (!organization || !organization.isActive || organization.archivedAt) throw new Error('Organização suspensa, arquivada ou indisponível.');

  // Database validation
  const member = await prisma.member.findUnique({
    where: {
      organizationId_userId: {
        organizationId,
        userId: session.user.id,
      },
    },
    select: {
      id: true,
      role: true,
      disabledAt: true,
      version: true,
      permissionOverrides: true,
      organizationId: true,
      userId: true,
      organization: {
        select: { isActive: true, archivedAt: true },
      },
    },
  });

  if (!member || session.session.supportOrganizationId === organizationId) {
    if (session.session.supportOrganizationId !== organizationId || !isPrivilegedRole(accountUser.platformRole) || session.session.activeOrganizationId !== organizationId) {
      throw new Error('Forbidden: User is not a member of this organization.');
    }

    // Operador de plataforma acessando um tenant do qual NÃO é membro: simulação.
    // Marcado com viaOperatorBypass para o AuditLog distinguir de ação de membro real.
    return {
      id: 'membership_operator_bypass_id',
      role: accountUser.platformRole === 'platform_admin' ? 'owner' : 'viewer',
      organizationId,
      userId: session.user.id,
      viaOperatorBypass: true,
    };
  }

  if (member.disabledAt) throw new Error('Seu vínculo com esta organização está desativado.');
  if (member.organization.archivedAt) {
    throw new Error('Sua organização está arquivada. Entre em contato com o suporte.');
  }

  if (!member.organization.isActive) {
    throw new Error('Sua organização está suspensa. Entre em contato com o suporte.');
  }

  if (!tenantRoles.has(member.role)) throw new Error('Papel de acesso inválido.');
  return {
    id: member.id,
    version: member.version,
    permissionOverrides: parseOverrides(member.permissionOverrides),
    role: member.role as TenantMembership['role'],
    organizationId: member.organizationId,
    userId: member.userId,
  };
});

export const isOperator = cache(async (): Promise<boolean> => {
  const session = await getSession();
  if (!session) return false;

  if (!isDatabaseMode) return true; // operator in sandbox mode

  return isPrivilegedRole((await getPlatformAccount(session.user.id))?.platformRole);
});

/**
 * Valida acesso de OPERADOR DE PLATAFORMA (painel /empresas e afins).
 *
 * Use este helper — e não `validateTenantAccess` — quando a ação é legitimamente
 * cross-tenant (administração da plataforma). Assim o bypass de operador fica
 * restrito ao seu lugar próprio e as telas normais de tenant não dependem dele.
 * Lança erro se a sessão não for de um operador/platform_admin.
 */
export const validatePlatformOperatorAccess = cache(async (): Promise<TenantSession> => {
  const session = await getSession();
  if (!session) {
    throw new Error('Unauthorized: Session not found.');
  }

  if (!isDatabaseMode) {
    // Sandbox: operador por padrão (demo).
    return session;
  }

  const user = await getPlatformAccount(session.user.id);

  if (!user || user.disabledAt || user.mustChangePassword) throw new Error('Altere sua senha inicial antes de administrar a plataforma.');
  if (!isPrivilegedRole(user.platformRole)) {
    throw new Error('Forbidden: Ação restrita a operadores da plataforma.');
  }

  if (!platformMfaVerified(user, session.session)) throw new Error('Verifique sua sessão com o segundo fator.');
  return { ...session, user: { ...session.user, platformRole: user.platformRole } };
});

/**
 * Resolves the active organization ID for the user's session, setting it automatically if missing.
 * Memoizado por request (chave = objeto de sessão, estável via getSession cacheado),
 * evitando repetir as queries de resolução Vercel -> Railway na mesma renderização.
 */
export const getOrResolveActiveOrganizationId = cache(async (session: TenantSession): Promise<string> => {
  if (!isDatabaseMode) {
    return 'org_hub_power';
  }

  const userId = session.user.id;
  const currentActiveId = session.session.activeOrganizationId;

  // 1. If we already have an active org ID in the session, verify if it's still valid (not archived)
  if (currentActiveId) {
    const org = await measureServerTiming('organization/active-validation', () =>
      prisma.organization.findUnique({
        where: { id: currentActiveId },
        select: { id: true, isActive: true, archivedAt: true },
      }),
    );

    if (session.session.supportOrganizationId === currentActiveId && (!org || org.archivedAt || !org.isActive)) throw new Error('Organização suspensa, arquivada ou indisponível.');
    if (org && !org.archivedAt && org.isActive) {
      // This resolves context only; validateTenantAccess authorizes every query/action.
      return org.id;
    }
  }

  // 2. If it's missing or invalid/archived, find the first active, non-archived membership
  const memberships = await measureServerTiming('organization/membership-resolution', () =>
    prisma.member.findMany({
      where: {
        userId,
        disabledAt: null,
        organization: {
          archivedAt: null,
        },
      },
      select: {
        organizationId: true,
        organization: {
          select: { isActive: true },
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    }),
  );

  // Filter out any suspended ones if we can, but if they are all suspended we will throw the suspended error
  const activeMemberships = memberships.filter(m => m.organization.isActive);
  
  if (activeMemberships.length > 0) {
    const resolvedOrgId = activeMemberships[0].organizationId;

    // Persist in session
    await prisma.session.update({
      where: { id: session.session.id },
      data: { activeOrganizationId: resolvedOrgId },
    });

    // Mutate the session object in-memory so the caller gets the updated value
    session.session.activeOrganizationId = resolvedOrgId;
    return resolvedOrgId;
  }

  // If we only have suspended memberships
  if (memberships.length > 0) {
    throw new Error('Sua organização está suspensa. Entre em contato com o suporte.');
  }

  throw new Error('Usuário não está vinculado a nenhuma organização ativa.');
});

/**
 * Resolves the active organization ID from the session, auto-setting it if missing.
 * Throws an Error if no valid active organization is found.
 * Memoizado por request: chamadas sem argumento (caso comum nas actions) colapsam
 * numa única resolução; a resolução em si também é memoizada pela sessão.
 */
export const getActiveOrganizationId = cache(async (providedSession?: TenantSession | null): Promise<string> => {
  if (!isDatabaseMode) {
    return 'org_hub_power';
  }

  const session = providedSession || (await getSession());
  if (!session) {
    throw new Error('Não autorizado: Sessão não encontrada.');
  }

  return getOrResolveActiveOrganizationId(session);
});
