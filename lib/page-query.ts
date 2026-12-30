import { getCurrentDatabaseTenantContext } from './tenant-context-actions';
import { isDatabaseDataMode } from './data-mode';
import type { ViewModule } from './workspace-views';

export async function pageScope(expected: string, feature: ViewModule) {
  const ctx = isDatabaseDataMode && await getCurrentDatabaseTenantContext();
  if (!ctx || !expected || ctx.organization.id !== expected || !ctx.features[feature]) throw new Error('Acesso indisponível.');
  // The request context already checked the session, organization and role overrides.
  return ctx;
}

export function windowFor(total: number, requested: number) {
  const size = 24;
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Number.isSafeInteger(requested) ? Math.max(1, Math.min(pages, requested)) : 1;
  return { total, pages, page, skip: (page - 1) * size, take: size };
}

export const newest = () => [{ createdAt: 'desc' }, { id: 'desc' }] as const;
export function literal(search: string) {
  return search.replace(/[\\%_]/g, '\\$&');
}
