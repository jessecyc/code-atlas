/**
 * Cross-feature UI state (zustand). Server data lives in TanStack Query, not here.
 * Persisted bits (theme, reduced motion) are stored in localStorage.
 */
import { create } from 'zustand';
import type { AskScope } from '@codeatlas/shared';

/** dialogs of the project menu; any page can open one (layout/ProjectDialogs.tsx shows it) */
export type ProjectDialog = 'read-again' | 'save' | 'download' | 'mistake';

export interface UiState {
  theme: 'system' | 'light' | 'dark';
  reducedMotion: boolean;
  /** scope the Ask drawer will use; pages set it from their current selection */
  askScope: AskScope;
  askScopeLabel: string;
  askOpen: boolean;
  projectDialog: ProjectDialog | null;
  setTheme: (t: UiState['theme']) => void;
  setReducedMotion: (v: boolean) => void;
  setAskScope: (scope: AskScope, label: string) => void;
  setAskOpen: (open: boolean) => void;
  setProjectDialog: (dialog: ProjectDialog | null) => void;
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
  askScope: { type: 'project' },
  askScopeLabel: 'Whole project',
  askOpen: false,
  projectDialog: null,
  setTheme: (theme) => {
    persist({ theme });
    set({ theme });
  },
  setReducedMotion: (reducedMotion) => {
    persist({ reducedMotion });
    set({ reducedMotion });
  },
  setAskScope: (askScope, askScopeLabel) => set({ askScope, askScopeLabel }),
  setAskOpen: (askOpen) => set({ askOpen }),
  setProjectDialog: (projectDialog) => set({ projectDialog }),
}));
