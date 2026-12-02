import { getSession, validatePlatformOperatorAccess, validateTenantAccess } from './tenant';
import { platformDecision, permissionDecision, type PermissionKey } from './access-policy';
import { isDatabaseDataMode } from './data-mode';
import prisma from './prisma';

export async function requirePlatform(action: Parameters<typeof platformDecision>[1]) {
  if (!isDatabaseDataMode) throw new Error('Administração disponível somente com dados persistidos.');
  const session = await validatePlatformOperatorAccess();
  if (!platformDecision(session.user.platformRole, action)) throw new Error('Você não tem permissão para esta ação administrativa.');
  return session;
}
export async function requireTeam(organizationId: string, write = false) {
  const session = await getSession();
  if (!session || !isDatabaseDataMode) throw new Error('Entre na sua conta para continuar.');
  if (await prisma.user.findFirst({ where: { id: session.user.id, platformRole: { in: ['platform_admin', 'operator'] } }, select: { id: true } })) {
    const operator = await requirePlatform('users');
    if (write && operator.user.platformRole === 'operator' && operator.session.supportOrganizationId === organizationId) {
      throw new Error('A visualização de suporte do operador é somente leitura. Saia da visualização para gerenciar a equipe pela administração.');
    }
    return { session: operator, platform: true, membership: null };
  }
  const membership = await validateTenantAccess(organizationId);
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, include: { features: true } });
  const enabled = org?.features?.team ?? org?.planId !== 'starter';
  if (!['owner', 'admin'].includes(membership.role) || !permissionDecision(membership.role, `team.${write ? 'write' : 'read'}` as PermissionKey, membership.permissionOverrides, enabled).allowed) {
    throw new Error('A gestão de equipe não está autorizada para sua conta.');
  }
  return { session, platform: false, membership };
}
