'use server';

import { actionError, logServerError } from '../../lib/action-errors';
import { hashPassword } from 'better-auth/crypto';
import { randomBytes, randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import prisma from '../../lib/prisma';
import { requirePlatform, requireTeam } from '../../lib/administration';
import { getActiveOrganizationId } from '../../lib/tenant';
import { serializable } from '../../lib/transaction';
import { assertPasswordLength } from '../../lib/password-policy';
import { permissionCatalog, permissionDecision, parseOverrides, parseDelegations, roleLabels, type PermissionOverrides, type Delegations, type MembershipRole } from '../../lib/access-policy';
import { getPlanDefaultFeatures, effectiveDatabaseFeatures } from '../../lib/organization-policy';
import { passwordResetRestriction } from '../../lib/team-password-reset';
import { resetOrganizationUserPassword } from '../empresas/actions';

export async function getSaasOverview() {
  await requirePlatform('overview');
  const [organizations, users, members] = await Promise.all([
    prisma.organization.findMany({ select: { id: true, name: true, isActive: true, archivedAt: true, planId: true, _count: { select: { members: true, clients: true, tasks: true } } }, orderBy: { name: 'asc' } }),
    prisma.user.count(), prisma.member.count({ where: { disabledAt: null, organization: { isActive: true, archivedAt: null }, user: { disabledAt: null } } }),
  ]);
  return { organizations: organizations.map(org => ({ ...org, archivedAt: org.archivedAt?.toISOString() ?? null })), users, members, updatedAt: new Date().toISOString() };
}
export async function getUserDirectory(organizationId?: string) {
  const access = organizationId ? await requireTeam(organizationId) : null;
  const session = access?.session ?? await requirePlatform('users');
  const users = await prisma.user.findMany({
    where: organizationId ? { memberships: { some: { organizationId } } } : undefined,
    select: { id: true, name: true, email: true, platformRole: true, mustChangePassword: true, disabledAt: true, profileVersion: true,
      memberships: {
        select: { id: true, role: true, disabledAt: true, version: true, permissionOverrides: true, permissionLocks: true, delegations: true, organizationId: true,
          organization: { select: { name: true, planId: true, isActive: true, archivedAt: true, features: true } } } } }, orderBy: { name: 'asc' },
  });
  const organizations = await prisma.organization.findMany({ where: organizationId ? { id: organizationId } : undefined, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const readOnly = !!organizationId && session.user.platformRole === 'operator' && session.session.supportOrganizationId === organizationId;
  const executorPlatformRole = organizationId ? null : session.user.platformRole ?? null;
  return { readOnly, executorId: session.user.id, executorPlatformRole, organizations, users: users.map(user => ({ ...user,
    passwordResetRestriction: passwordResetRestriction(user, session.user, { organizationId, platform: !organizationId || !!access?.platform, readOnly, manager: access?.membership }),
    disabledAt: user.disabledAt?.toISOString() ?? null, memberships: user.memberships.filter(member => !organizationId || member.organizationId === organizationId).map(member => ({
    ...member, disabledAt: member.disabledAt?.toISOString() ?? null,
    permissionOverrides: parseOverrides(member.permissionOverrides), permissionLocks: parseDelegations(member.permissionLocks), delegations: parseDelegations(member.delegations),
    organization: { name: member.organization.name, active: member.organization.isActive && !member.organization.archivedAt,
      features: effectiveDatabaseFeatures({ organizationId: member.organizationId, ...getPlanDefaultFeatures(member.organization.planId as 'starter' | 'pro' | 'enterprise'), ...member.organization.features }) },
  })) })) };
}

export async function getTeamDirectory() {
  return getUserDirectory(await getActiveOrganizationId());
}

async function generateUserTemporaryPasswordImpl(userId: string, organizationId?: string) {
  if (typeof userId !== 'string' || !userId || organizationId !== undefined && (typeof organizationId !== 'string' || !organizationId)) throw new Error('Usuário indisponível.');
  const access = organizationId ? await requireTeam(organizationId, true) : null;
  const password = randomBytes(18).toString('base64url');
  if (!access || access.platform) {
    await resetOrganizationUserPassword(userId, password);
  } else {
    const hashedPassword = await hashPassword(password);
    await serializable(async tx => {
      const liveSession = await tx.session.findFirst({ where: { id: access.session.session.id, userId: access.session.user.id, expiresAt: { gt: new Date() } } });
      const executor = await tx.user.findUnique({ where: { id: access.session.user.id } });
      if (!liveSession || !executor || executor.disabledAt || executor.mustChangePassword || executor.platformRole) throw new Error('Seu acesso mudou. Entre novamente.');
      const organization = await tx.organization.findUnique({ where: { id: organizationId! }, include: { features: true } });
      if (!organization || !organization.isActive || organization.archivedAt || !(organization.features?.team ?? organization.planId !== 'starter')) throw new Error('Gestão de equipe indisponível nesta empresa.');
      const manager = await tx.member.findUnique({ where: { organizationId_userId: { organizationId: organizationId!, userId: executor.id } } });
      const target = await tx.user.findUnique({ where: { id: userId }, include: { memberships: true } });
      if (!target) throw new Error('Usuário indisponível nesta empresa.');
      const restriction = passwordResetRestriction(target, executor, { organizationId, platform: false, manager });
      if (restriction) throw new Error(restriction);
      const credentials = await tx.account.updateMany({ where: { userId, providerId: 'credential' }, data: { password: hashedPassword } });
      if (credentials.count !== 1) throw new Error('Conta de senha indisponível.');
      await tx.session.deleteMany({ where: { userId } });
      await tx.user.update({ where: { id: userId }, data: { mustChangePassword: true, passwordChangedAt: null } });
      await tx.auditLog.create({ data: { action: 'ORGANIZATION_USER_PASSWORD_RESET', target: userId, organizationId: organizationId!, userId: executor.id } });
    });
  }
  revalidatePath('/equipe');
  revalidatePath('/admin/usuarios');
  return { password };
}

export async function generateUserTemporaryPassword(userId: string, organizationId?: string) {
  try { return await generateUserTemporaryPasswordImpl(userId, organizationId); }
  catch (error) {
    logServerError('team.password-reset', error);
    throw new Error(actionError(error, 'Não foi possível gerar a senha temporária.'));
  }
}

export async function getMemberHistory(memberId: string) {
  const member = await prisma.member.findUnique({ where: { id: memberId }, select: { organizationId: true, userId: true } });
  if (!member) throw new Error('Vínculo não encontrado. Recarregue a lista.');
  await requireTeam(member.organizationId);
  const events = await prisma.auditLog.findMany({ where: { organizationId: member.organizationId, target: member.userId, action: { startsWith: 'ORGANIZATION_USER' } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50 });
  const actors = await prisma.user.findMany({ where: { id: { in: events.flatMap(e => e.userId ? [e.userId] : []) } }, select: { id: true, name: true } });
  return events.map(event => ({ id: event.id, action: event.action, createdAt: event.createdAt.toISOString(), actor: actors.find(a => a.id === event.userId)?.name ?? 'Conta removida', details: event.details }));
}

async function saveMembershipImpl(input: { memberId: string; version: number; role: MembershipRole; disabled: boolean; overrides: PermissionOverrides; delegations: Delegations; reason: string; remove?: boolean }) {
  if (!(input.role in roleLabels) || !Number.isInteger(input.version) || !input.reason?.trim() || input.reason.length > 500) throw new Error('Informe um papel válido e o motivo (até 500 caracteres).');
  const initial = await prisma.member.findUnique({ where: { id: input.memberId }, select: { organizationId: true } });
  if (!initial) throw new Error('Vínculo não encontrado. Recarregue a lista.');
  const access = await requireTeam(initial.organizationId, true);
  const overrides = parseOverrides(input.overrides);
  const delegations = parseDelegations(input.delegations);
  await serializable(async tx => {
    const member = await tx.member.findUnique({ where: { id: input.memberId }, include: { user: true, organization: true } });
    if (!member || member.organizationId !== initial.organizationId || member.version !== input.version) throw new Error('O vínculo mudou. Recarregue a ficha antes de salvar novamente.');
    if (!(member.role in roleLabels)) throw new Error('O vínculo possui um papel inválido. Solicite a revisão pela plataforma.');
    if (member.userId === access.session.user.id) throw new Error('Sua própria conta deve ser alterada por outro administrador autorizado.');
    if (member.user.platformRole && access.session.user.platformRole !== 'platform_admin') throw new Error('Apenas o administrador da plataforma pode alterar vínculos da equipe NV Hub.');
    if (!member.organization.isActive || member.organization.archivedAt) throw new Error('Restaure ou reative a empresa antes de alterar a equipe.');
    const locks = access.platform ? Object.fromEntries(permissionCatalog.map(({ key }) => [key, overrides[key] === 'deny'])) : parseDelegations(member.permissionLocks);
    if (!access.platform) {
      const manager = await tx.member.findUnique({ where: { organizationId_userId: { organizationId: member.organizationId, userId: access.session.user.id } } });
      if (!manager || manager.disabledAt || !['owner', 'admin'].includes(manager.role) || !permissionDecision(manager.role, 'team.write', parseOverrides(manager.permissionOverrides)).allowed) throw new Error('Seu acesso mudou. Recarregue a página.');
      const rank = { owner: 4, admin: 3, member: 2, viewer: 1 };
      if (rank[member.role as MembershipRole] >= rank[manager.role as MembershipRole] || rank[input.role] >= rank[manager.role as MembershipRole]) throw new Error('O papel de destino deve estar abaixo do seu na hierarquia.');
      if (input.remove) throw new Error('A remoção do vínculo requer um operador da plataforma. Você pode desativá-lo.');
      const previous = parseOverrides(member.permissionOverrides);
      const allowedDelegations = parseDelegations(manager.delegations);
      const orgFeatures = await tx.organizationFeature.findUnique({ where: { organizationId: member.organizationId } });
      const enabledFeatures = effectiveDatabaseFeatures({ organizationId: member.organizationId, ...getPlanDefaultFeatures(member.organization.planId as 'starter' | 'pro' | 'enterprise'), ...orgFeatures });
      for (const { key, module } of permissionCatalog) {
        const before = permissionDecision(member.role, key, previous, enabledFeatures[module], !member.disabledAt).allowed;
        const after = permissionDecision(input.role, key, overrides, enabledFeatures[module], !input.disabled).allowed;
        if (overrides[key] === previous[key] && !(after && !before)) continue;
        if (previous[key] === 'deny' && locks[key] !== false || !allowedDelegations[key] || !permissionDecision(manager.role, key, parseOverrides(manager.permissionOverrides), enabledFeatures[module]).allowed) throw new Error('Esta ação está bloqueada para delegação pela plataforma.');
        locks[key] = false;
      }
      if (JSON.stringify(delegations) !== JSON.stringify(parseDelegations(member.delegations))) throw new Error('Somente a plataforma administra delegações.');
    }
    if (member.role === 'owner' && !member.disabledAt && (input.remove || input.disabled || input.role !== 'owner')) {
      if (await tx.member.count({ where: { organizationId: member.organizationId, role: 'owner', disabledAt: null } }) <= 1) throw new Error('Mantenha pelo menos um proprietário ativo na empresa.');
    }
    const details = { reason: input.reason.trim(), before: { role: member.role, disabled: !!member.disabledAt, overrides: parseOverrides(member.permissionOverrides), locks: parseDelegations(member.permissionLocks), delegations: parseDelegations(member.delegations) }, after: { role: input.role, disabled: input.disabled, overrides, locks, delegations, removed: !!input.remove } };
    if (input.remove) await tx.member.delete({ where: { id: member.id } });
    else await tx.member.update({ where: { id: member.id }, data: { role: input.role, disabledAt: input.disabled ? member.disabledAt ?? new Date() : null, permissionOverrides: overrides, permissionLocks: locks, delegations, version: { increment: 1 } } });
    await tx.auditLog.create({ data: { organizationId: member.organizationId, userId: access.session.user.id, target: member.userId, action: input.remove ? 'ORGANIZATION_USER_REMOVED' : 'ORGANIZATION_USER_ACCESS_UPDATED', details } });
  });
  revalidatePath('/', 'layout');
}

async function savePlatformOperatorImpl(input: { userId: string; version: number; disabled: boolean; reason: string }) {
  const session = await requirePlatform('staff');
  if (input.userId === session.user.id || !Number.isInteger(input.version) || typeof input.disabled !== 'boolean' || !input.reason?.trim() || input.reason.length > 500) throw new Error('Confira o destino, a versão e o motivo. Sua própria conta não pode ser alterada.');
  await serializable(async tx => {
    const target = await tx.user.findUnique({ where: { id: input.userId } });
    if (!target || target.platformRole !== 'operator') throw new Error('Este fluxo é exclusivo para contas de operador.');
    if (target.profileVersion !== input.version) throw new Error('A conta mudou. Recarregue a ficha antes de salvar.');
    await tx.user.update({ where: { id: target.id }, data: { disabledAt: input.disabled ? target.disabledAt ?? new Date() : null, profileVersion: { increment: 1 } } });
    if (input.disabled) await tx.session.deleteMany({ where: { userId: target.id } });
    await tx.personalEvent.create({ data: { userId: session.user.id, action: 'PLATFORM_OPERATOR_UPDATED', details: { targetUserId: target.id, reason: input.reason.trim(), before: { disabled: !!target.disabledAt }, after: { disabled: input.disabled } } } });
  });
  revalidatePath('/', 'layout');
}

async function createDirectoryUserImpl(data: { organizationId?: string; name: string; email: string; password: string; role: MembershipRole; platformRole?: 'operator' }) {
  if (data.platformRole && data.platformRole !== 'operator') throw new Error('Papel de plataforma inválido.');
  if (!data.platformRole && !data.organizationId) throw new Error('Selecione a empresa.');
  const access = data.platformRole ? null : await requireTeam(data.organizationId!, true);
  const session = data.platformRole ? await requirePlatform('staff') : access!.session;
  const email = data.email?.trim().toLowerCase();
  if (!data.name?.trim() || data.name.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !(data.role in roleLabels)) throw new Error('Confira nome, e-mail e papel.');
  assertPasswordLength(data.password);
  const password = await hashPassword(data.password);
  await serializable(async tx => {
    if (data.organizationId) {
      const org = await tx.organization.findUnique({ where: { id: data.organizationId }, include: { features: true } });
      if (!org?.isActive || org.archivedAt) throw new Error('Empresa indisponível.');
      if (access && !access.platform) {
        const manager = await tx.member.findUnique({ where: { organizationId_userId: { organizationId: data.organizationId, userId: session.user.id } } });
        if (!manager || manager.disabledAt || !['owner', 'admin'].includes(manager.role) || !permissionDecision(manager.role, 'team.write', parseOverrides(manager.permissionOverrides), org.features?.team ?? org.planId !== 'starter').allowed) throw new Error('A gestão de equipe não está autorizada.');
        const rank = { owner: 4, admin: 3, member: 2, viewer: 1 };
        if (rank[data.role] >= rank[manager.role as MembershipRole]) throw new Error('O papel deve estar abaixo do seu na hierarquia.');
        const enabled = effectiveDatabaseFeatures({ organizationId: org.id, ...getPlanDefaultFeatures(org.planId as 'starter' | 'pro' | 'enterprise'), ...org.features });
        const delegations = parseDelegations(manager.delegations);
        for (const { key, module } of permissionCatalog) if (permissionDecision(data.role, key, {}, enabled[module]).allowed && (!delegations[key] || !permissionDecision(manager.role, key, parseOverrides(manager.permissionOverrides), enabled[module]).allowed)) throw new Error('A plataforma precisa autorizar a delegação das ações incluídas neste papel.');
      }
    }
    let user = await tx.user.findUnique({ where: { email } });
    if (user?.portalOnly) throw new Error('Este e-mail pertence a uma conta exclusiva do portal.');
    if (user && data.platformRole) throw new Error('O e-mail já possui uma conta. Use o fluxo de acesso privilegiado.');
    if (user?.platformRole && session.user.platformRole !== 'platform_admin') throw new Error('Este acesso deve ser cadastrado pela administração da plataforma.');
    if (!user) {
      const id = randomUUID();
      user = await tx.user.create({ data: { id, name: data.name.trim(), email, mustChangePassword: true, platformRole: data.platformRole ?? null,
        accounts: { create: { providerId: 'credential', accountId: id, password } } } });
    }
    if (data.organizationId) {
      await tx.member.create({ data: { userId: user.id, organizationId: data.organizationId, role: data.role } });
      await tx.auditLog.create({ data: { organizationId: data.organizationId, userId: session.user.id, target: user.id, action: 'ORGANIZATION_USER_CREATED' } });
    }
    await tx.personalEvent.create({ data: { userId: session.user.id, action: data.platformRole ? 'PLATFORM_OPERATOR_CREATED' : 'TEAM_ACCESS_CREATED', details: { targetUserId: user.id, organizationId: data.organizationId ?? null } } });
  });
  revalidatePath('/admin/usuarios');
}

export async function saveMembership(input: Parameters<typeof saveMembershipImpl>[0]) {
  try { return await saveMembershipImpl(input); }
  catch (error) { logServerError('admin.saveMembership', error); throw new Error(actionError(error, 'Não foi possível salvar. Recarregue e tente novamente.')); }
}

export async function savePlatformOperator(input: Parameters<typeof savePlatformOperatorImpl>[0]) {
  try { return await savePlatformOperatorImpl(input); }
  catch (error) { logServerError('admin.savePlatformOperator', error); throw new Error(actionError(error, 'Não foi possível salvar. Recarregue e tente novamente.')); }
}

export async function createDirectoryUser(input: Parameters<typeof createDirectoryUserImpl>[0]) {
  try { return await createDirectoryUserImpl(input); }
  catch (error) { logServerError('admin.createDirectoryUser', error); throw new Error(actionError(error, 'Não foi possível salvar. Recarregue e tente novamente.')); }
}
