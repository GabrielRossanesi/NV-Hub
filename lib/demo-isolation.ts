import { isDatabaseDataMode } from './data-mode';

// O store continua responsável pela UI; negócios demonstrativos só no sandbox.
export function isolateDemoStore<T extends object>(state: T): T {
  if (!isDatabaseDataMode) return state;
  const result = { ...state } as Record<string, unknown>;
  for (const [key, value] of Object.entries(result)) {
    if (Array.isArray(value)) result[key] = [];
    else if (typeof value === 'function' && key !== 'toggleSidebar') result[key] = () => { throw new Error('Operação demonstrativa indisponível no modo real.'); };
  }
  result.currentOrganizationId = '';
  result.currentUser = { id: '', name: '', email: '', role: 'viewer', organizationId: '', createdAt: '' };
  return result as T;
}
