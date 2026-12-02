import type { OrganizationFeatures, PlanType } from '../types';

// Valores comerciais já existentes. Não são permissões de acesso.
export const clientLimits = { starter: 3, pro: 30, enterprise: 99999 } as const;
export function getPlanDefaultFeatures(planId: PlanType): Omit<OrganizationFeatures, 'organizationId'> {
  const advanced = planId !== 'starter';
  return { leads: true, clients: true, proposals: true, contracts: advanced,
    charges: advanced, onboarding: advanced, publications: advanced, tasks: true,
    history: true, integrations: advanced, team: advanced, publicProposal: true, financial: true };
}

export const writableRoles = new Set(['owner', 'admin', 'member']);
export const tenantRoles = new Set([...writableRoles, 'viewer']);
export type OperationalFeature = 'clients' | 'tasks' | 'publications';

// Módulos que ainda não possuem persistência real. Mantidos somente no sandbox.
export function effectiveDatabaseFeatures(features: OrganizationFeatures): OrganizationFeatures {
  return { ...features, leads: false, proposals: false, contracts: false, charges: false,
    onboarding: false, financial: false, integrations: false, publicProposal: false, history: false };
}
