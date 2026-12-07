export const portalModules = {
  social: 'Social Media', meta: 'Meta Ads', google: 'Google Ads',
  leads: 'Leads', sites: 'Sites e páginas', reports: 'Relatórios',
} as const;

export type PortalModule = keyof typeof portalModules;
export const portalModuleKeys = Object.keys(portalModules) as PortalModule[];
export const portalExtras = { approve: 'Aprovar e comentar publicações', editLeads: 'Atualizar leads', export: 'Exportar dados' } as const;
type PortalPermission = PortalModule | keyof typeof portalExtras;
export const portalPermissions = { ...portalModules, ...portalExtras };
export const portalStatuses = { pending: 'Convite pendente', active: 'Ativo', disabled: 'Desativado', revoked: 'Revogado' } as const;

export function isPortalModule(value: string): value is PortalModule {
  return Object.hasOwn(portalModules, value);
}

export function portalGrants(permissions: string[], modules: string[], publications: boolean) {
  const reads = portalModuleKeys.filter(module => permissions.includes(module) && modules.includes(module) && (module !== 'social' || publications));
  return {
    reads,
    approve: reads.includes('social') && permissions.includes('approve'),
    editLeads: reads.includes('leads') && permissions.includes('editLeads'),
    export: reads.includes('reports') && permissions.includes('export'),
  };
}

export function parsePortalPermissions(values: FormDataEntryValue[]) {
  if (values.length > Object.keys(portalPermissions).length || values.some(value => typeof value !== 'string' || !Object.hasOwn(portalPermissions, value))) {
    throw new Error('Selecione permissões válidas.');
  }
  return [...new Set(values as PortalPermission[])];
}

export function portalPath(accessId: string, module?: PortalModule | 'conta' | 'avisos') {
  return `/portal/area/${encodeURIComponent(accessId)}${module ? `/${module}` : ''}`;
}

export function portalReportServices(reads: PortalModule[], selected: string) {
  const services = reads.filter(value => value !== 'reports' && value !== 'sites');
  const service = services.find(value => value === selected);
  return { services, service, included: service ? [service] : services };
}

export function portalText(value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit) throw new Error('Confira os dados informados e tente novamente.');
  return value.trim();
}

export function portalEmail(value: unknown) {
  const email = portalText(value, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Informe um e-mail válido.');
  return email;
}

export function portalServiceUrl(value: unknown) {
  const text = portalText(value, 2048);
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* Validation error below keeps the form message consistent. */ }
  throw new Error('Informe um endereço HTTPS válido para o site.');
}
