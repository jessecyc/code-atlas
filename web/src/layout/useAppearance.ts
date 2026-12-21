/** Light, dark or like the computer; and less motion. Applied to <html>, before the first paint when possible. */
import { useEffect } from 'react';
import { useUi, type UiState } from '../state/ui';

const DARK = '(prefers-color-scheme: dark)';

function resolveTheme(theme: UiState['theme']): 'light' | 'dark' {
  if (theme !== 'system') return theme;
  return window.matchMedia(DARK).matches ? 'dark' : 'light';
}

// runs when the app's code is loaded: a dark system never flashes a light page
if (typeof document !== 'undefined') {
  const s = useUi.getState();
  document.documentElement.dataset.theme = resolveTheme(s.theme);
  if (s.reducedMotion) document.documentElement.dataset.reducedMotion = 'true';
}

export function useAppearance(): void {
  const theme = useUi((s) => s.theme);
  const reducedMotion = useUi((s) => s.reducedMotion);
  useEffect(() => {
    const system = window.matchMedia(DARK);
    const apply = () => {
      document.documentElement.dataset.theme = resolveTheme(theme);
    };
    apply();
    if (theme !== 'system') return;
    system.addEventListener('change', apply);
    return () => system.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => {
    if (reducedMotion) document.documentElement.dataset.reducedMotion = 'true';
    else delete document.documentElement.dataset.reducedMotion;
  }, [reducedMotion]);
}
