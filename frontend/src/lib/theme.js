import React, { useEffect, useState } from 'react';
import { Lightbulb, LightbulbOff } from 'lucide-react';

// Light / dark mode for the admin and candidate pages. The choice is remembered in this browser.
const STORAGE_KEY = 'panelx_theme';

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
      className={`theme-toggle p-2 rounded-lg border transition-all ${
        isLight
          ? 'border-amber-400/60 bg-amber-300/30 text-amber-500'
          : 'border-gray-700 text-gray-300 hover:text-amber-300 hover:border-amber-400/60'
      }`}
    >
      {isLight ? <Lightbulb className="w-5 h-5" /> : <LightbulbOff className="w-5 h-5" />}
    </button>
  );
}
