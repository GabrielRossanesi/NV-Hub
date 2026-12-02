'use server';
import prisma from '../../lib/prisma';
import { requirePlatform } from '../../lib/administration';
import { requirePersonalAccount } from '../../lib/personal-account';
import { revalidatePath } from 'next/cache';

export async function selectWorkspace(organizationId: string) {
  const session = await requirePersonalAccount();
  await prisma.$transaction(async tx => {
    const membership = await tx.member.findUnique({ where: { organizationId_userId: { organizationId, userId: session.user.id } }, include: { organization: true } });
    if (!membership || membership.disabledAt || !membership.organization.isActive || membership.organization.archivedAt) throw new Error('Workspace indisponível para sua conta.');
    await tx.session.update({ where: { id: session.session.id }, data: { activeOrganizationId: organizationId, supportOrganizationId: null, supportPreviousOrganizationId: null } });
    await tx.auditLog.create({ data: { organizationId, userId: session.user.id, action: 'WORKSPACE_SELECTED', target: organizationId } });
  });
  revalidatePath('/', 'layout');
}
export async function startCompanySupport(organizationId: string) {
  const session = await requirePlatform('support.read');
  await prisma.$transaction(async tx => {
    const org = await tx.organization.findUnique({ where: { id: organizationId } });
    if (!org?.isActive || org.archivedAt) throw new Error('Empresa indisponível para suporte.');
    const current = await tx.session.findUniqueOrThrow({ where: { id: session.session.id } });
    await tx.session.update({ where: { id: current.id }, data: { activeOrganizationId: organizationId, supportOrganizationId: organizationId,
      supportPreviousOrganizationId: current.supportOrganizationId ? current.supportPreviousOrganizationId : current.activeOrganizationId } });
    await tx.auditLog.create({ data: { organizationId, userId: session.user.id, action: 'SUPPORT_STARTED', target: organizationId, details: { scope: session.user.platformRole === 'platform_admin' ? 'read_write' : 'read' } } });
  });
  revalidatePath('/', 'layout');
}
export async function stopCompanySupport() {
  const session = await requirePlatform('support.read');
  await prisma.$transaction(async tx => {
    const current = await tx.session.findUniqueOrThrow({ where: { id: session.session.id } });
    if (!current.supportOrganizationId) return;
    const previous = current.supportPreviousOrganizationId ? await tx.member.findUnique({ where: { organizationId_userId: { organizationId: current.supportPreviousOrganizationId, userId: session.user.id } }, include: { organization: true } }) : null;
    const restored = previous && !previous.disabledAt && previous.organization.isActive && !previous.organization.archivedAt ? previous.organizationId : null;
    await tx.session.update({ where: { id: current.id }, data: { activeOrganizationId: restored, supportOrganizationId: null, supportPreviousOrganizationId: null } });
    await tx.auditLog.create({ data: { organizationId: current.supportOrganizationId, userId: session.user.id, action: 'SUPPORT_ENDED', target: current.supportOrganizationId, details: { restoredOrganizationId: restored } } });
  });
  revalidatePath('/', 'layout');
}
