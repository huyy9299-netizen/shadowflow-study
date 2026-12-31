'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { GlassSurfaceProvider, setGlassTempo } from '@/components/liquid-glass';
import { GlassToaster } from '@/components/liquid-glass/glass-toast';
import { loadThemePreference, saveThemePreference } from '@/lib/storage';

type ThemeMode = 'dark' | 'light';

interface ThemeContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  toggleTheme: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeMode>('dark');

  useEffect(() => {
    // Use Emil Kowalski's crisp timing curve across all Liquid Glass controls.
    setGlassTempo('quick');

    const saved = loadThemePreference();
    setTheme(saved);
    document.documentElement.classList.toggle('dark', saved === 'dark');
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.classList.toggle('dark', next === 'dark');
      saveThemePreference(next);
      return next;
    });
  };

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      <GlassSurfaceProvider surface="hybrid">
        {children}
        <GlassToaster />
      </GlassSurfaceProvider>
    </ThemeContext.Provider>
  );
}
