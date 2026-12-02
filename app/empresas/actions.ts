'use server';

import { startCompanySupport } from '../admin/context-actions';
import { requirePlatform } from '../../lib/administration';
import { getSession } from '../../lib/tenant';
import { logServerError, actionError } from '../../lib/action-errors';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { tenantRoles } from '../../lib/organization-policy';
import prisma from '../../lib/prisma';
import { hashPassword } from 'better-auth/crypto';
import { assertPasswordLength } from '../../lib/password-policy';
import { isPrivilegedRole } from '../../lib/platform-security';
import { serializable } from '../../lib/transaction';
import { randomUUID } from 'node:crypto';

// Reusable server-side guard to check if the user is a platform operator
async function requireOperator() {
  if (!isDatabaseDataMode) throw new Error('Operação de banco indisponível no sandbox.');
  const session = await requirePlatform("companies");
  return { executorId: session.user.id, executorEmail: session.user.email, executorRole: session.user.platformRole };
}

/**
 * Returns access authorization states for the active platform operator.
 */
export async function getOperatorAccessState() {
  try { const session = await requirePlatform('companies'); return { isOperator: true, platformRole: session.user.platformRole as 'operator' | 'platform_admin' }; }
  catch { return { isOperator: false, platformRole: null }; }
}

/**
 * Queries and lists all organizations from the PostgreSQL database.
 */
export async function getRealOrganizations() {
  await requireOperator();

  try {
    const orgs = await prisma.organization.findMany({
      include: {
        features: true,
        _count: { select: { clients: { where: { status: { not: 'archived' } } }, tasks: { where: { archivedAt: null, status: { notIn: ['archived', 'completed', 'cancelled'] } } } } },
        members: {
          include: {
            user: { select: { id: true, name: true, email: true, mustChangePassword: true, platformRole: true } }
          }
        }
      },
      orderBy: {
        createdAt: 'desc'
      }
    });

    return orgs.map((org) => {
      // Map members into users structure expected by frontend
      const usersList = org.members.map((m) => ({
        id: m.user.id,
        name: m.user.name,
        email: m.user.email,
        role: m.role as 'owner' | 'admin' | 'member' | 'viewer',
        status: m.disabledAt ? 'inactive' as const : 'active' as const,
        joinedAt: m.createdAt.toISOString()
      }));

      let details: Record<string, string> = {};
      try { const value = JSON.parse(org.metadata || '{}'); if (value && typeof value === 'object' && !Array.isArray(value)) details = value; } catch { /* Older organizations may not have structured metadata. */ }
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        cnpj: typeof details.cnpj === 'string' ? details.cnpj : '',
        email: typeof details.email === 'string' ? details.email : '',
        phone: typeof details.phone === 'string' ? details.phone : '',
        segment: typeof details.segment === 'string' ? details.segment : '',
        cityUf: typeof details.cityUf === 'string' ? details.cityUf : '',
        responsibleName: typeof details.responsibleName === 'string' ? details.responsibleName : '',
        responsibleEmail: typeof details.responsibleEmail === 'string' ? details.responsibleEmail : '',
        planId: org.planId as 'starter' | 'pro' | 'enterprise',
        status: org.archivedAt ? ('archived' as const) : (org.isActive ? ('active' as const) : ('suspended' as const)),
        notes: typeof details.notes === 'string' ? details.notes : '',
        createdAt: org.createdAt.toISOString(),
        logo: org.logo || undefined,
        users: usersList,
        counts: { clients: org._count.clients, tasks: org._count.tasks },
        features: org.features ? {
          leads: org.features.leads,
          clients: org.features.clients,
          proposals: org.features.proposals,
          contracts: org.features.contracts,
          charges: org.features.charges,
          onboarding: org.features.onboarding,
          publications: org.features.publications,
          tasks: org.features.tasks,
          history: org.features.history,
          team: org.features.team,
          financial: org.features.financial
        } : undefined
      };
    });
  } catch (error) {
    logServerError('Error in getRealOrganizations:', error);
    throw new Error('Failed to retrieve organizations.');
  }
}

interface CreateOrgPayload {
  name: string;
  details?: { cnpj?: string; email?: string; phone?: string; segment?: string; cityUf?: string; responsibleName?: string; responsibleEmail?: string; notes?: string };
  slug: string;
  planId: 'starter' | 'pro' | 'enterprise';
  isActive: boolean;
  features: {
    leads: boolean;
    clients: boolean;
    proposals: boolean;
    contracts: boolean;
    charges: boolean;
    onboarding: boolean;
    publications: boolean;
    tasks: boolean;
    history: boolean;
    team: boolean;
    financial: boolean;
  };
}

interface CreateUserPayload {
  name: string;
  email: string;
  passwordRaw: string;
  role: 'owner' | 'admin' | 'member' | 'viewer';
}

/**
 * Creates a new Organization, features mapping, User, and Member in a transaction.
 */
export async function createRealOrganization(
  orgPayload: CreateOrgPayload,
  userPayload: CreateUserPayload
) {
  const { executorId } = await requireOperator();

  try {
    if (!orgPayload.name?.trim() || orgPayload.name.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(orgPayload.slug)) throw new Error('Confira nome e identificador da empresa.');
    if (!userPayload.name?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userPayload.email)) throw new Error('Confira o nome e o e-mail do proprietário.');
    if (orgPayload.details && JSON.stringify(orgPayload.details).length > 6000) throw new Error('Cadastro muito extenso.');
    assertPasswordLength(userPayload.passwordRaw);
    if (!tenantRoles.has(userPayload.role)) throw new Error('Papel inválido.');
    if (!['starter', 'pro', 'enterprise'].includes(orgPayload.planId)) throw new Error('Plano inválido.');
    // 1. Hash the temporary password using Better Auth crypto utility
    const hashedPassword = await hashPassword(userPayload.passwordRaw);

    // 2. Perform Prisma Transaction
    const result = await prisma.$transaction(async (tx) => {
      // Check slug uniqueness
      const existingOrg = await tx.organization.findUnique({
        where: { slug: orgPayload.slug }
      });
      if (existingOrg) {
        throw new Error(`O slug "${orgPayload.slug}" já está em uso.`);
      }

      // Check email uniqueness
      const existingUser = await tx.user.findUnique({
        where: { email: userPayload.email }
      });
      if (existingUser) {
        throw new Error(`O e-mail "${userPayload.email}" já está cadastrado.`);
      }

      // Create Organization
      const org = await tx.organization.create({
        data: {
          name: orgPayload.name.trim(),
          metadata: JSON.stringify(orgPayload.details ?? {}),
          slug: orgPayload.slug,
          planId: orgPayload.planId,
          isActive: orgPayload.isActive,
          features: {
            create: {
              leads: orgPayload.features.leads,
              clients: orgPayload.features.clients,
              proposals: orgPayload.features.proposals,
              contracts: orgPayload.features.contracts,
              charges: orgPayload.features.charges,
              onboarding: orgPayload.features.onboarding,
              publications: orgPayload.features.publications,
              tasks: orgPayload.features.tasks,
              history: orgPayload.features.history,
              team: orgPayload.features.team,
              financial: orgPayload.features.financial
            }
          }
        }
      });

      // Create User
      const userId = randomUUID();
      const user = await tx.user.create({
        data: {
          id: userId,
          name: userPayload.name,
          email: userPayload.email.trim().toLowerCase(),
          emailVerified: true,
          mustChangePassword: true,
          accounts: {
            create: {
              providerId: 'credential',
              accountId: userId,
              password: hashedPassword
            }
          },
          memberships: {
            create: {
              organizationId: org.id,
              role: userPayload.role
            }
          }
        }
      });

      // Log to Audit Log
      await tx.auditLog.create({
        data: {
          action: 'ORGANIZATION_CREATED',
          target: org.id,
          organizationId: org.id,
          userId: executorId
        }
      });

      return { org, user };
    });

    return { success: true, orgId: result.org.id, userId: result.user.id };
  } catch (error) {
    logServerError('Error in createRealOrganization:', error);
    const message = actionError(error, 'Erro ao criar organização.');
    throw new Error(message);
  }
}

/**
 * Updates plan, status, and features config for an existing organization.
 */
export async function updateRealOrganization(
  orgId: string,
  orgPayload: Omit<CreateOrgPayload, 'features'>,
  featurePayload: CreateOrgPayload['features']
) {
  const { executorId } = await requireOperator();

  try {
    if (!orgPayload.name?.trim() || orgPayload.name.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(orgPayload.slug)) throw new Error('Confira nome e identificador da empresa.');
    if (orgPayload.details && JSON.stringify(orgPayload.details).length > 6000) throw new Error('Cadastro muito extenso.');
    if (!['starter', 'pro', 'enterprise'].includes(orgPayload.planId)) throw new Error('Plano inválido.');
    await prisma.$transaction(async (tx) => {
      // Update Org info
      await tx.organization.update({
        where: { id: orgId },
        data: {
          name: orgPayload.name.trim(),
          metadata: JSON.stringify(orgPayload.details ?? {}),
          slug: orgPayload.slug,
          planId: orgPayload.planId,
          isActive: orgPayload.isActive
        }
      });

      // Update Features
      await tx.organizationFeature.upsert({
        create: { organizationId: orgId, ...featurePayload },
        where: { organizationId: orgId },
        update: {
          leads: featurePayload.leads,
          clients: featurePayload.clients,
          proposals: featurePayload.proposals,
          contracts: featurePayload.contracts,
          charges: featurePayload.charges,
          onboarding: featurePayload.onboarding,
          publications: featurePayload.publications,
          tasks: featurePayload.tasks,
          history: featurePayload.history,
          team: featurePayload.team,
          financial: featurePayload.financial
        }
      });

      // Audit Log
      await tx.auditLog.create({
        data: {
          action: 'ORGANIZATION_UPDATED',
          target: orgId,
          organizationId: orgId,
          userId: executorId
        }
      });
    });

    return { success: true };
  } catch (error) {
    logServerError('Error in updateRealOrganization:', error);
    const message = actionError(error, 'Erro ao atualizar organização.');
    throw new Error(message);
  }
}

/**
 * Resets a user password in the Database.
 */
export async function resetUserPasswordInDatabase(userId: string, passwordRaw: string) {
  return resetOrganizationUserPassword(userId, passwordRaw, true);
}

export async function archiveRealOrganization(organizationId: string) {
  const { executorId } = await requireOperator();
  const session = await getSession();

  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId }
    });

    if (!org) {
      throw new Error('Organização não encontrada.');
    }

    if (org.slug === 'nv-hub-admin') {
      throw new Error('Não é permitido arquivar a organização administrativa raiz da plataforma.');
    }

    if (session?.session?.activeOrganizationId === organizationId) {
      throw new Error('Não é permitido arquivar a organização na qual você está ativo no momento. Mude de organização ativa antes de arquivá-la.');
    }

    await prisma.$transaction(async (tx) => {
      await tx.organization.update({
        where: { id: organizationId },
        data: {
          isActive: false,
          archivedAt: new Date(),
          archivedBy: executorId
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'ORGANIZATION_ARCHIVED',
          target: organizationId,
          organizationId: organizationId,
          userId: executorId
        }
      });
    });

    return { success: true };
  } catch (error) {
    logServerError('Error in archiveRealOrganization:', error);
    const message = actionError(error, 'Erro ao arquivar organização.');
    throw new Error(message);
  }
}

/**
 * Restores an archived organization.
 */
export async function restoreRealOrganization(organizationId: string) {
  const { executorId } = await requireOperator();

  try {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId }
    });

    if (!org) {
      throw new Error('Organização não encontrada.');
    }

    await prisma.$transaction(async (tx) => {
      await tx.organization.update({
        where: { id: organizationId },
        data: {
          isActive: true,
          archivedAt: null,
          archivedBy: null
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'ORGANIZATION_RESTORED',
          target: organizationId,
          organizationId: organizationId,
          userId: executorId
        }
      });
    });

    return { success: true };
  } catch (error) {
    logServerError('Error in restoreRealOrganization:', error);
    const message = actionError(error, 'Erro ao restaurar organização.');
    throw new Error(message);
  }
}

/**
 * Lists all users/members of an organization.
 */
export async function getOrganizationUsers(organizationId: string) {
  await requireOperator();

  try {
    const members = await prisma.member.findMany({
      where: { organizationId },
      include: {
        user: true
      },
      orderBy: {
        createdAt: 'asc'
      }
    });

    return members.map(m => ({
      memberId: m.id,
      userId: m.user.id,
      name: m.user.name,
      email: m.user.email,
      role: m.role as 'owner' | 'admin' | 'member' | 'viewer',
      mustChangePassword: m.user.mustChangePassword,
      createdAt: m.createdAt.toISOString()
    }));
  } catch (error) {
    logServerError('Error in getOrganizationUsers:', error);
    throw new Error('Erro ao buscar usuários da organização.');
  }
}

/**
 * Creates a new user or links an existing user to an organization.
 */
export async function createOrganizationUser(
  organizationId: string,
  data: {
    name: string;
    email: string;
    role: 'owner' | 'admin' | 'member' | 'viewer';
    passwordRaw: string;
    mustChange: boolean;
  }
) {
  const { executorId } = await requireOperator();

  try {
    if (!tenantRoles.has(data.role)) throw new Error('Papel inválido.');
    // Basic validations
    if (!data.name.trim()) throw new Error('Nome é obrigatório.');
    if (!data.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
      throw new Error('Formato de e-mail inválido.');
    }
    assertPasswordLength(data.passwordRaw);

    const org = await prisma.organization.findUnique({
      where: { id: organizationId }
    });
    if (!org) throw new Error('Organização não encontrada.');
    if (org.archivedAt) throw new Error('A organização está arquivada e não permite novos usuários.');

    const existingUser = await prisma.user.findUnique({
      where: { email: data.email }
    });

    if (existingUser) {
      const executor = await requirePlatform('users');
      if (existingUser.platformRole && executor.user.platformRole !== 'platform_admin') throw new Error('Apenas a administração pode vincular a equipe NV Hub.');
      // Check if already a member
      const existingMember = await prisma.member.findUnique({
        where: {
          organizationId_userId: {
            organizationId,
            userId: existingUser.id
          }
        }
      });

      if (existingMember) {
        throw new Error('Este usuário já pertence a esta empresa.');
      }

      // Link user as member
      await prisma.$transaction(async (tx) => {
        await tx.member.create({
          data: {
            organizationId,
            userId: existingUser.id,
            role: data.role
          }
        });

        await tx.auditLog.create({
          data: {
            action: 'ORGANIZATION_USER_CREATED',
            target: existingUser.id,
            organizationId,
            userId: executorId
          }
        });
      });

      return { success: true, userId: existingUser.id, linkedOnly: true };
    }

    // Create new user
    const hashedPassword = await hashPassword(data.passwordRaw);

    const result = await prisma.$transaction(async (tx) => {
      const userId = randomUUID();
      const user = await tx.user.create({
        data: {
          id: userId,
          name: data.name,
          email: data.email,
          emailVerified: true,
          mustChangePassword: true,
          accounts: {
            create: {
              providerId: 'credential',
              accountId: userId,
              password: hashedPassword
            }
          },
          memberships: {
            create: {
              organizationId,
              role: data.role
            }
          }
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'ORGANIZATION_USER_CREATED',
          target: user.id,
          organizationId,
          userId: executorId
        }
      });

      return user;
    });

    return { success: true, userId: result.id, linkedOnly: false };
  } catch (error) {
    logServerError('Error in createOrganizationUser:', error);
    const message = actionError(error, 'Erro ao criar usuário na organização.');
    throw new Error(message);
  }
}

/**
 * Updates a member's role inside the organization.
 */
export async function updateOrganizationUserRole(memberId: string, role: string) {
  void memberId; void role;
  await requireOperator();
  throw new Error('Abra a ficha em Usuários para alterar o acesso com a versão atual.');
}

/**
 * Resets an organization user's password and optionally forces password change on next login.
 */
export async function resetOrganizationUserPassword(
  userId: string,
  passwordRaw: string,
  mustChange = true
) {
  const { executorId, executorRole } = await requireOperator();
  // Parâmetro mantido por compatibilidade; senhas temporárias sempre exigem troca.
  void mustChange;

  try {
    if (typeof userId !== 'string' || !userId) throw new Error('Usuário indisponível.');
    assertPasswordLength(passwordRaw);
    const hashedPassword = await hashPassword(passwordRaw);

    await serializable(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { platformRole: true, memberships: { orderBy: { createdAt: 'asc' }, select: { organizationId: true }, take: 1 } },
      });
      if (!user || userId === executorId || user.platformRole === 'platform_admin' || (isPrivilegedRole(user.platformRole) && executorRole !== 'platform_admin')) {
        throw new Error('Esta conta deve usar o procedimento de recuperação de acesso privilegiado.');
      }
      const orgId = user.memberships[0]?.organizationId;
      if (!orgId) throw new Error('Usuário não possui vínculo com nenhuma organização.');

      // 1. Update account credentials
      const credentials = await tx.account.updateMany({
        where: {
          userId,
          providerId: 'credential'
        },
        data: {
          password: hashedPassword
        }
      });

      if (credentials.count !== 1) throw new Error('Conta de senha indisponível.');
      await tx.session.deleteMany({ where: { userId } });
      // 2. Update user change password flag
      await tx.user.update({
        where: { id: userId },
        data: {
          mustChangePassword: true,
          passwordChangedAt: null
        }
      });

      // 3. Log
      await tx.auditLog.create({
        data: {
          action: 'ORGANIZATION_USER_PASSWORD_RESET',
          target: userId,
          organizationId: orgId,
          userId: executorId
        }
      });
    });

    return { success: true };
  } catch (error) {
    logServerError('Error in resetOrganizationUserPassword:', error);
    const message = actionError(error, 'Erro ao resetar senha do usuário.');
    throw new Error(message);
  }
}

/**
 * Removes a member (link) from an organization.
 */
export async function removeOrganizationMember(memberId: string) {
  void memberId;
  await requireOperator();
  throw new Error('Abra a ficha em Usuários para remover o vínculo com a versão atual.');
}

/**
 * Sets the activeOrganizationId in the operator session record.
 */
export async function setOperatorActiveOrganization(organizationId: string) {
  await startCompanySupport(organizationId);
  return { success: true };
}
