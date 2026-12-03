import type { OrganizationFeatures } from '../types';

export const roleLabels = { owner: 'Proprietário', admin: 'Administrador', member: 'Membro', viewer: 'Leitor' } as const;
export type MembershipRole = keyof typeof roleLabels;
export const modules = [
  ['clients', 'Clientes', '/clientes'], ['leads', 'Leads', '/leads'],
  ['proposals', 'Propostas', '/propostas'], ['contracts', 'Contratos', '/contratos'],
  ['charges', 'Cobranças', '/cobrancas'], ['onboarding', 'Onboarding', '/onboarding'],
  ['publications', 'Publicações', '/publicacoes'], ['tasks', 'Tarefas', '/tarefas'],
  ['history', 'Histórico', '/historico'], ['financial', 'Financeiro', '/financeiro'],
  ['team', 'Equipe', '/equipe'],
] as const;
export type ModuleKey = typeof modules[number][0];
export type PermissionKey = `${ModuleKey}.${'read' | 'write'}`;
export type PermissionOverrides = Partial<Record<PermissionKey, 'allow' | 'deny'>>;
export type Delegations = Partial<Record<PermissionKey, boolean>>;
export const permissionCatalog = modules.flatMap(([key, label]) => [
  { key: `${key}.read` as PermissionKey, module: key, label, action: 'Consultar' },
  { key: `${key}.write` as PermissionKey, module: key, label, action: 'Gerenciar' },
]);
export function parseOverrides(input: unknown): PermissionOverrides {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(permissionCatalog.flatMap(({ key }) => {
    const value = (input as Record<string, unknown>)[key];
    return value === 'allow' || value === 'deny' ? [[key, value]] : [];
  }));
}
export function parseDelegations(input: unknown): Delegations {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(permissionCatalog.flatMap(({ key }) =>
    typeof (input as Record<string, unknown>)[key] === 'boolean' ? [[key, (input as Record<string, boolean>)[key]]] : []));
}
export function permissionDecision(role: string, key: PermissionKey, overrides: PermissionOverrides = {}, enabled = true, active = true) {
  if (!active) return { allowed: false, source: 'Vínculo desativado' };
  if (!enabled) return { allowed: false, source: 'Módulo indisponível' };
  if (!(role in roleLabels)) return { allowed: false, source: 'Papel inválido' };
  if (key.startsWith('team.') && !['owner', 'admin'].includes(role)) return { allowed: false, source: 'Gestão de equipe exige proprietário ou administrador' };
  const own = overrides[key];
  if (own === 'deny') return { allowed: false, source: 'Exceção: negar' };
  if (key.startsWith('financial.') && !['owner', 'admin'].includes(role) && own !== 'allow') {
    return { allowed: false, source: 'Financeiro exige acesso concedido' };
  }
  if (key.endsWith('.write')) {
    const read = permissionDecision(role, key.replace('.write', '.read') as PermissionKey, overrides, enabled, active);
    if (!read.allowed) return { allowed: false, source: 'Depende de consultar' };
  }
  return { allowed: own === 'allow' || !key.endsWith('.write') || role !== 'viewer', source: own === 'allow' ? 'Exceção: permitir' : `Papel: ${roleLabels[role as MembershipRole]}` };
}
export function platformDecision(role: string | null | undefined, action: 'overview' | 'companies' | 'users' | 'permissions' | 'support.read' | 'support.write' | 'staff') {
  if (role === 'platform_admin') return true;
  return role === 'operator' && !['permissions', 'staff', 'support.write'].includes(action);
}
export function routeAllowed(href: string, features?: Omit<OrganizationFeatures, 'organizationId'>, platformRole?: string | null) {
  if (href === '/admin/permissoes') return platformDecision(platformRole, 'permissions');
  if (href.startsWith('/admin') || href === '/empresas') return platformDecision(platformRole, 'overview');
  const destination = modules.find(([, , route]) => href === route || href.startsWith(`${route}/`) || (href === '/trafego' && route === '/clientes'));
  return !destination || features?.[destination[0]] === true;
}
