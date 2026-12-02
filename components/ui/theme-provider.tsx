'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';

type Theme = 'light' | 'dark';
export type ThemePreference = Theme | 'system';

interface ThemeContextType {
  theme: Theme;
  toggleTheme: () => void;
  preference: ThemePreference;
  setTheme: (value: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>('dark'); // default to dark premium
  const [preference, setPreference] = useState<ThemePreference>('dark');

  useEffect(() => {
    // Check saved theme
    const stored = localStorage.getItem('hub-theme');
    const savedTheme = stored === 'light' || stored === 'dark' || stored === 'system' ? stored : null;
    if (savedTheme) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTheme(savedTheme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : savedTheme);
      setPreference(savedTheme);
      if (savedTheme === 'dark' || (savedTheme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    } else {
      // Default dark
      document.documentElement.classList.add('dark');
      localStorage.setItem('hub-theme', 'dark');
    }
  }, []);

  useEffect(() => {
    if (preference !== 'system') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => { setTheme(query.matches ? 'dark' : 'light'); document.documentElement.classList.toggle('dark', query.matches); };
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [preference]);

  const applyTheme = (value: ThemePreference) => {
    const resolved = value === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : value;
    setPreference(value);
    setTheme(resolved);
    localStorage.setItem('hub-theme', value);
    document.documentElement.classList.toggle('dark', resolved === 'dark');
  };

  const toggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    applyTheme(nextTheme);
  };

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, preference, setTheme: applyTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
