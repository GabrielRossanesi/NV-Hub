export type AccountPreferences = { theme: 'light' | 'dark' | 'system'; density: 'comfortable' | 'compact'; sidebarCollapsed: boolean; home: string };
export const defaultPreferences: AccountPreferences = { theme: 'dark', density: 'comfortable', sidebarCollapsed: false, home: '/dashboard' };
export const homeRoutes = ['/dashboard', '/tarefas', '/clientes', '/publicacoes', '/cobrancas', '/admin'] as const;
export function parsePreferences(value: unknown): AccountPreferences {
  const v = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return { theme: ['light', 'dark', 'system'].includes(String(v.theme)) ? v.theme as AccountPreferences['theme'] : 'dark',
    density: v.density === 'compact' ? 'compact' : 'comfortable', sidebarCollapsed: v.sidebarCollapsed === true,
    home: homeRoutes.includes(v.home as typeof homeRoutes[number]) ? String(v.home) : '/dashboard' };
}
