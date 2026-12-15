/**
 * Cross-feature UI state (zustand). Server data lives in TanStack Query, not here.
 * Persisted bits (theme, panel sizes) are stored in localStorage.
 */
import { create } from 'zustand';
import type { AskScope, Depth } from '@codeatlas/shared';

export interface UiState {
  theme: 'system' | 'light' | 'dark';
  reducedMotion: boolean;
  /** explanation depth chosen in the top bar for this session (null = use profile defaults) */
  sessionDepth: Depth | null;
  /** scope the Ask drawer will use; pages set it from their current selection */
  askScope: AskScope;
  askScopeLabel: string;
  askOpen: boolean;
  navigatorCollapsed: boolean;
  inspectorCollapsed: boolean;
  setTheme: (t: UiState['theme']) => void;
  setReducedMotion: (v: boolean) => void;
  setSessionDepth: (d: Depth | null) => void;
  setAskScope: (scope: AskScope, label: string) => void;
  setAskOpen: (open: boolean) => void;
  toggleNavigator: () => void;
  toggleInspector: () => void;
}

const stored = (() => {
  try {
    return JSON.parse(localStorage.getItem('codeatlas.ui') ?? '{}') as Partial<UiState>;
  } catch {
    return {};
  }
})();

function persist(s: Partial<UiState>) {
  try {
    const prev = JSON.parse(localStorage.getItem('codeatlas.ui') ?? '{}');
    localStorage.setItem('codeatlas.ui', JSON.stringify({ ...prev, ...s }));
  } catch {
    /* storage unavailable */
  }
}

export const useUi = create<UiState>((set) => ({
  theme: stored.theme ?? 'system',
  reducedMotion: stored.reducedMotion ?? false,
  sessionDepth: null,
  askScope: { type: 'project' },
  askScopeLabel: 'Whole project',
  askOpen: false,
  navigatorCollapsed: stored.navigatorCollapsed ?? false,
  inspectorCollapsed: stored.inspectorCollapsed ?? false,
  setTheme: (theme) => {
    persist({ theme });
    set({ theme });
  },
  setReducedMotion: (reducedMotion) => {
    persist({ reducedMotion });
    set({ reducedMotion });
  },
  setSessionDepth: (sessionDepth) => set({ sessionDepth }),
  setAskScope: (askScope, askScopeLabel) => set({ askScope, askScopeLabel }),
  setAskOpen: (askOpen) => set({ askOpen }),
  toggleNavigator: () =>
    set((s) => {
      persist({ navigatorCollapsed: !s.navigatorCollapsed });
      return { navigatorCollapsed: !s.navigatorCollapsed };
    }),
  toggleInspector: () =>
    set((s) => {
      persist({ inspectorCollapsed: !s.inspectorCollapsed });
      return { inspectorCollapsed: !s.inspectorCollapsed };
    }),
}));
