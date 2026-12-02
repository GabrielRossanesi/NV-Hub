'use server';

import { actionError, logServerError } from '../../lib/action-errors';
import { normalizeProfilePhoto } from '../../lib/profile-photo';
import { revalidatePath } from 'next/cache';
import prisma from '../../lib/prisma';
import { requirePersonalAccount } from '../../lib/personal-account';
import { parsePreferences, homeRoutes, type AccountPreferences } from '../../lib/account-preferences';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import { routeAllowed } from '../../lib/access-policy';

export async function getPersonalProfile() {
  const session = await requirePersonalAccount();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: session.user.id },
    select: { id: true, name: true, email: true, phone: true, image: true, platformRole: true, twoFactorEnabled: true, profileVersion: true, preferences: true,
      memberships: { select: { id: true, role: true, disabledAt: true, organizationId: true, organization: { select: { name: true, isActive: true, archivedAt: true } } } } } });
  return { ...user, preferences: parsePreferences(user.preferences), mfaVerified: session.session.mfaVerified === true,
    activeOrganizationId: session.session.activeOrganizationId ?? null,
    memberships: user.memberships.map(member => ({ id: member.id, role: member.role, organizationId: member.organizationId, name: member.organization.name,
      active: !member.disabledAt && member.organization.isActive && !member.organization.archivedAt })) };
}

async function savePersonalProfileImpl(input: { name: string; phone: string; image: string | null; version: number }) {
  const session = await requirePersonalAccount();
  if (!input.name?.trim() || input.name.length > 160 || typeof input.phone !== 'string' || input.phone.length > 32 || !/^[\d\s+().-]*$/.test(input.phone) || !Number.isInteger(input.version)) throw new Error('Confira o nome e o telefone.');
  const current = await prisma.user.findUniqueOrThrow({ where: { id: session.user.id }, select: { image: true } });
  const image = input.image !== null && input.image !== current.image ? await normalizeProfilePhoto(input.image) : input.image;
  await prisma.$transaction(async tx => {
    const result = await tx.user.updateMany({ where: { id: session.user.id, profileVersion: input.version }, data: { name: input.name.trim(), phone: input.phone.trim() || null, image, profileVersion: { increment: 1 } } });
    if (result.count !== 1) throw new Error('Seu perfil mudou em outra janela. Recarregue antes de salvar.');
    await tx.personalEvent.create({ data: { userId: session.user.id, action: 'PROFILE_UPDATED' } });
    if (input.image !== current.image) await tx.personalEvent.create({ data: { userId: session.user.id, action: input.image ? 'PHOTO_UPDATED' : 'PHOTO_REMOVED' } });
  });
  revalidatePath('/', 'layout');
  return getPersonalProfile();
}

async function savePersonalPreferencesImpl(value: AccountPreferences) {
  const session = await requirePersonalAccount();
  if (!['light', 'dark', 'system'].includes(value.theme) || !['comfortable', 'compact'].includes(value.density) || typeof value.sidebarCollapsed !== 'boolean' || !homeRoutes.includes(value.home as typeof homeRoutes[number])) throw new Error('Preferência inválida.');
  const context = await getCurrentDatabaseTenantContext();
  const existing = await prisma.user.findUniqueOrThrow({ where: { id: session.user.id }, select: { preferences: true } });
  if (!routeAllowed(value.home, context?.features, session.user.platformRole) && value.home !== parsePreferences(existing.preferences).home) throw new Error('A página inicial selecionada não está disponível para sua conta.');
  await prisma.$transaction(async tx => {
    await tx.user.update({ where: { id: session.user.id }, data: { preferences: value } });
    await tx.personalEvent.create({ data: { userId: session.user.id, action: 'PREFERENCES_UPDATED' } });
  });
  revalidatePath('/', 'layout');
  return value;
}

export async function getPersonalActivity(cursor?: string) {
  const session = await requirePersonalAccount();
  // Cursor is resolved within the authenticated user's own stream.
  const boundary = cursor ? await prisma.personalEvent.findFirst({ where: { id: cursor, userId: session.user.id }, select: { id: true, createdAt: true } }) : null;
  if (cursor && !boundary) throw new Error('Recarregue a atividade para continuar.');
  const rows = await prisma.personalEvent.findMany({ where: { userId: session.user.id,
    ...(boundary ? { OR: [{ createdAt: { lt: boundary.createdAt } }, { createdAt: boundary.createdAt, id: { lt: boundary.id } }] } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 21, select: { id: true, action: true, createdAt: true } });
  return { events: rows.slice(0, 20).map(e => ({ ...e, createdAt: e.createdAt.toISOString() })), nextCursor: rows.length > 20 ? rows[19].id : null };
}

export async function getPersonalSessions() {
  const session = await requirePersonalAccount();
  const rows = await prisma.session.findMany({ where: { userId: session.user.id, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, select: { id: true, userAgent: true, createdAt: true, expiresAt: true } });
  return rows.map(row => ({ id: row.id, current: row.id === session.session.id, device: row.userAgent?.slice(0, 180) || 'Dispositivo não informado', createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString() }));
}

export async function savePersonalProfile(input: Parameters<typeof savePersonalProfileImpl>[0]) {
  try { return { success: true as const, data: await savePersonalProfileImpl(input) }; }
  catch (error) { logServerError('account.savePersonalProfile', error); return { success: false as const, error: actionError(error, 'Não foi possível salvar. Recarregue e tente novamente.') }; }
}

export async function savePersonalPreferences(input: Parameters<typeof savePersonalPreferencesImpl>[0]) {
  try { return { success: true as const, data: await savePersonalPreferencesImpl(input) }; }
  catch (error) { logServerError('account.savePersonalPreferences', error); return { success: false as const, error: actionError(error, 'Não foi possível salvar. Recarregue e tente novamente.') }; }
}
