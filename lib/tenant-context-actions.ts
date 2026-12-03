'use server';
import { cache } from 'react';
import prisma from './prisma';
import { getSession, getPlatformAccount, getOrResolveActiveOrganizationId, validateTenantAccess } from './tenant';
import { isPrivilegedRole, platformMfaVerified } from './platform-security';
import { isDatabaseDataMode } from './data-mode';
import { getPlanDefaultFeatures, effectiveDatabaseFeatures } from './organization-policy';
import { modules, permissionDecision } from './access-policy';
import type { Organization, OrganizationFeatures, PlanType, UserRole } from '../types';

export interface DatabaseTenantContext {
  organization: Organization; features: OrganizationFeatures; membershipRole: UserRole;
  platformRole?: string | null; userName: string; mustChangePassword: boolean;
  writableFeatures?: string[]; supportMode?: boolean;
}
const unavailableMessages = new Set([
  'Usuário não está vinculado a nenhuma organização ativa.',
  'Sua organização está suspensa. Entre em contato com o suporte.',
  'Seu vínculo com esta organização está desativado.',
  'Forbidden: User is not a member of this organization.',
  'Organização suspensa, arquivada ou indisponível.',
  'Papel de acesso inválido.',
]);
async function loadCurrentDatabaseTenantContext(): Promise<DatabaseTenantContext | null> {
  if (!isDatabaseDataMode) return null;
  const session = await getSession(); if (!session) return null;
  const account = await getPlatformAccount(session.user.id);
  if (!account || account.disabledAt || account.mustChangePassword || (isPrivilegedRole(account.platformRole) && !platformMfaVerified(account, session.session))) return null;
  let organizationId: string;
  let access;
  try {
    organizationId = await getOrResolveActiveOrganizationId(session);
    access = await validateTenantAccess(organizationId);
  } catch (error) {
    // A personal account and platform administration do not require tenant access.
    // Infrastructure failures still reach the error boundary.
    if (error instanceof Error && unavailableMessages.has(error.message)) return null;
    throw error;
  }
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, include: { features: true } });
  if (!org || !org.isActive || org.archivedAt) return null;
  const planId = org.planId as PlanType;
  const features = effectiveDatabaseFeatures({ organizationId, ...getPlanDefaultFeatures(planId), ...org.features });
  if (access.viaOperatorBypass) features.financial = false;
  for (const [key] of modules) features[key] = permissionDecision(access.role, `${key}.read`, access.permissionOverrides, features[key]).allowed;
  return { organization: { id: org.id, name: org.name, cnpj: '', planId, status: 'active', logoUrl: org.logo ?? undefined, createdAt: org.createdAt.toISOString() },
    features, membershipRole: access.role, platformRole: account.platformRole, userName: session.user.name, mustChangePassword: false,
    supportMode: !!access.viaOperatorBypass,
    writableFeatures: modules.filter(([key]) => permissionDecision(access.role, `${key}.write`, access.permissionOverrides, features[key]).allowed).map(([key]) => key) };
}
const getCachedDatabaseTenantContext = cache(loadCurrentDatabaseTenantContext);
export async function getCurrentDatabaseTenantContext() { return getCachedDatabaseTenantContext(); }
