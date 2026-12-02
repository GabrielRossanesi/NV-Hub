'use server';

import { getPlanDefaultFeatures as getDefaultFeatures, effectiveDatabaseFeatures } from './organization-policy';
import { cache } from 'react';
import prisma from './prisma';
import { getSession, getOrResolveActiveOrganizationId, validateTenantAccess } from './tenant';
import { isDatabaseDataMode } from './data-mode';
import { measureServerTiming } from './performance';
import type { Organization, OrganizationFeatures, PlanType, UserRole } from '../types';

export interface DatabaseTenantContext {
  organization: Organization;
  features: OrganizationFeatures;
  membershipRole: UserRole;
  platformRole?: string | null;
  userName: string;
  mustChangePassword: boolean;
}

async function loadCurrentDatabaseTenantContext(): Promise<DatabaseTenantContext | null> {
  if (!isDatabaseDataMode) return null;

  const session = await getSession();
  if (!session) return null;

  const preferredOrganizationId = await getOrResolveActiveOrganizationId(session);
  // O contexto nunca concede leitura por si só: aplica a mesma política das actions.
  await validateTenantAccess(preferredOrganizationId);

  const [membership, user] = await measureServerTiming('tenant/context-query', () => Promise.all([
    prisma.member.findUnique({
      where: {
        organizationId_userId: {
          userId: session.user.id,
          organizationId: preferredOrganizationId,
        },
      },
      select: {
        role: true,
        organization: {
          select: {
            id: true,
            name: true,
            planId: true,
            isActive: true,
            logo: true,
            createdAt: true,
            features: {
              select: {
                leads: true,
                clients: true,
                proposals: true,
                contracts: true,
                charges: true,
                onboarding: true,
                publications: true,
                tasks: true,
                history: true,
                team: true,
                financial: true,
              },
            },
          },
        },
      },
    }),
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { platformRole: true, mustChangePassword: true },
    }),
  ]));

  if (!membership) {
    const isPlatformOperator = user?.platformRole === 'operator' || user?.platformRole === 'platform_admin';
    if (isPlatformOperator && preferredOrganizationId) {
      const org = await prisma.organization.findUnique({
        where: { id: preferredOrganizationId },
        select: {
          id: true,
          name: true,
          planId: true,
          isActive: true,
          logo: true,
          createdAt: true,
          features: {
            select: {
              leads: true,
              clients: true,
              proposals: true,
              contracts: true,
              charges: true,
              onboarding: true,
              publications: true,
              tasks: true,
              history: true,
              team: true,
              financial: true,
            },
          },
        },
      });

      if (org) {
        const planId = (org.planId || 'starter') as PlanType;
        const defaultFeatures = getDefaultFeatures(planId);

        return {
          organization: {
            id: org.id,
            name: org.name,
            cnpj: '',
            planId,
            status: org.isActive ? 'active' : 'suspended',
            logoUrl: org.logo || undefined,
            createdAt: org.createdAt.toISOString(),
          },
          features: effectiveDatabaseFeatures({
            organizationId: org.id,
            leads: org.features?.leads ?? defaultFeatures.leads,
            clients: org.features?.clients ?? defaultFeatures.clients,
            proposals: org.features?.proposals ?? defaultFeatures.proposals,
            contracts: org.features?.contracts ?? defaultFeatures.contracts,
            charges: org.features?.charges ?? defaultFeatures.charges,
            onboarding: org.features?.onboarding ?? defaultFeatures.onboarding,
            publications: org.features?.publications ?? defaultFeatures.publications,
            tasks: org.features?.tasks ?? defaultFeatures.tasks,
            history: org.features?.history ?? defaultFeatures.history,
            integrations: defaultFeatures.integrations,
            team: org.features?.team ?? defaultFeatures.team,
            publicProposal: defaultFeatures.publicProposal,
            financial: org.features?.financial ?? defaultFeatures.financial,
          }),
          membershipRole: 'owner',
          platformRole: user?.platformRole,
          userName: session.user.name,
          mustChangePassword: user?.mustChangePassword ?? false,
        };
      }
    }
    return null;
  }

  const org = membership.organization;
  const planId = (org.planId || 'starter') as PlanType;
  const defaultFeatures = getDefaultFeatures(planId);

  return {
    organization: {
      id: org.id,
      name: org.name,
      cnpj: '',
      planId,
      status: org.isActive ? 'active' : 'suspended',
      logoUrl: org.logo || undefined,
      createdAt: org.createdAt.toISOString(),
    },
    features: effectiveDatabaseFeatures({
      organizationId: org.id,
      leads: org.features?.leads ?? defaultFeatures.leads,
      clients: org.features?.clients ?? defaultFeatures.clients,
      proposals: org.features?.proposals ?? defaultFeatures.proposals,
      contracts: org.features?.contracts ?? defaultFeatures.contracts,
      charges: org.features?.charges ?? defaultFeatures.charges,
      onboarding: org.features?.onboarding ?? defaultFeatures.onboarding,
      publications: org.features?.publications ?? defaultFeatures.publications,
      tasks: org.features?.tasks ?? defaultFeatures.tasks,
      history: org.features?.history ?? defaultFeatures.history,
      integrations: defaultFeatures.integrations,
      team: org.features?.team ?? defaultFeatures.team,
      publicProposal: defaultFeatures.publicProposal,
      financial: org.features?.financial ?? defaultFeatures.financial,
    }),
    membershipRole: membership.role as UserRole,
    platformRole: user?.platformRole,
    userName: session.user.name,
    mustChangePassword: user?.mustChangePassword ?? false,
  };
}

const getCachedDatabaseTenantContext = cache(loadCurrentDatabaseTenantContext);

export async function getCurrentDatabaseTenantContext(): Promise<DatabaseTenantContext | null> {
  return getCachedDatabaseTenantContext();
}
