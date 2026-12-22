import React, { useEffect, useState } from 'react';
import { Lightbulb, LightbulbOff } from 'lucide-react';

// Light / dark mode for the admin and candidate pages. The choice is remembered in this browser.
const STORAGE_KEY = 'panelx_theme';

// Shared look for the small square buttons at the bottom of the sidebar (theme, logout).
export const SIDEBAR_ICON_BUTTON =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors';

export function useThemeMode() {
  const [mode, setMode] = useState(() => (localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark'));
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, mode);
  }, [mode]);
  const toggle = () => setMode((current) => (current === 'light' ? 'dark' : 'light'));
  return { mode, isLight: mode === 'light', toggle };
}

export function ThemeToggle({ isLight, onToggle }) {
  const label = isLight ? 'Switch to dark mode' : 'Switch to light mode';
  return (
    <button
      type="button"
      onClick={onToggle}
      title={label}
      aria-label={label}
      aria-pressed={isLight}
      data-testid="theme-toggle"
      className={`${SIDEBAR_ICON_BUTTON} ${
        isLight
          ? 'border-amber-400/70 bg-amber-100 text-amber-600'
          : 'border-gray-700 text-gray-300 hover:text-amber-300 hover:border-amber-400/60'
      }`}
    >
      {isLight ? <Lightbulb className="w-[18px] h-[18px]" /> : <LightbulbOff className="w-[18px] h-[18px]" />}
    </button>
  );
}
