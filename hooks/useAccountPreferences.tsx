'use client';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTheme } from '../components/ui/theme-provider';
import { useStore } from '../lib/store';
import { defaultPreferences, parsePreferences, type AccountPreferences } from '../lib/account-preferences';
import { savePersonalPreferences } from '../app/perfil/actions';
import { isDatabaseDataMode } from '../lib/data-mode';
import { notificationMessage, notify } from '../lib/notifications';

const Context = createContext<{ preferences: AccountPreferences; saving: boolean; error: string; save: (patch: Partial<AccountPreferences>) => Promise<void> } | null>(null);
export function AccountPreferencesProvider({ initial, children }: { initial?: AccountPreferences; children: ReactNode }) {
  const [preferences, setPreferences] = useState(initial ?? defaultPreferences);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const current = useRef(preferences);
  const pending = useRef(false);
  const { setTheme } = useTheme();
  const apply = (value: AccountPreferences) => {
    current.current = value;
    setPreferences(value);
    setTheme(value.theme);
    useStore.setState({ isSidebarCollapsed: value.sidebarCollapsed });
    document.documentElement.dataset.sidebarCollapsed = String(value.sidebarCollapsed);
    document.documentElement.dataset.density = value.density;
    if (!isDatabaseDataMode) localStorage.setItem('nv-ui-preferences', JSON.stringify(value));
  };
  useEffect(() => {
    const value = initial ?? (() => { try {
      const sandboxValue = !isDatabaseDataMode ? JSON.parse(localStorage.getItem('nv-ui-preferences') || 'null') : null;
      return parsePreferences(sandboxValue ?? { theme: localStorage.getItem('hub-theme'), sidebarCollapsed: useStore.getState().isSidebarCollapsed });
    } catch { return defaultPreferences; } })();
    void Promise.resolve().then(() => apply(value));
    // Initialize from the server whenever a sibling shell is mounted or refreshed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);
  async function save(patch: Partial<AccountPreferences>) {
    if (pending.current) throw new Error('Aguarde a preferência anterior ser salva.');
    pending.current = true; setSaving(true); setError('');
    const previous = current.current;
    const next = { ...previous, ...patch };
    const finish = notify.saving();
    try {
      // Theme and navigation respond immediately, even while persistence is slow.
      apply(next);
      if (isDatabaseDataMode) {
        const result = await savePersonalPreferences(next);
        if (!result.success) throw new Error(result.error);
      }
      notify.success('Preferências salvas.');
    } catch (error) {
      apply(previous);
      const message = notificationMessage(error, 'Não foi possível salvar a preferência.');
      notify.error(message);
      setError(message); throw new Error(message);
    } finally { finish(); pending.current = false; setSaving(false); }
  }
  return <Context.Provider value={{ preferences, saving, error, save }}>{children}</Context.Provider>;
}
export const useAccountPreferences = () => useContext(Context);
