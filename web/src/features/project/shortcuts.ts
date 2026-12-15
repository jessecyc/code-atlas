/** Global keyboard shortcuts (implemented in layout/AppShell.tsx; documented in Help and the "?" dialog). */
export const SHORTCUTS: { keys: string[]; description: string; scope: 'Global' | 'Inside a project' | 'Dialogs & panels' }[] = [
  { keys: ['Ctrl', 'K'], description: 'Open search (⌘K on macOS)', scope: 'Global' },
  { keys: ['/'], description: 'Open search', scope: 'Global' },
  { keys: ['?'], description: 'Show keyboard shortcuts', scope: 'Global' },
  { keys: ['g', 'p'], description: 'Go to the project library', scope: 'Global' },
  { keys: ['g', 's'], description: 'Go to Settings', scope: 'Global' },
  { keys: ['g', 'h'], description: 'Project home', scope: 'Inside a project' },
  { keys: ['g', 'a'], description: 'Architecture explorer', scope: 'Inside a project' },
  { keys: ['g', 'f'], description: 'Flow lab', scope: 'Inside a project' },
  { keys: ['g', 'c'], description: 'Code explorer', scope: 'Inside a project' },
  { keys: ['g', 'k'], description: 'Knowledge atlas', scope: 'Inside a project' },
  { keys: ['g', 'l'], description: 'Learning workspace', scope: 'Inside a project' },
  { keys: ['g', 'v'], description: 'Coverage ledger', scope: 'Inside a project' },
  { keys: ['g', 'x'], description: 'Changes between revisions', scope: 'Inside a project' },
  { keys: ['g', 'w'], description: 'Workspace (bookmarks, notes, exports)', scope: 'Inside a project' },
  { keys: ['Shift', 'A'], description: 'Ask about the current selection', scope: 'Inside a project' },
  { keys: ['Esc'], description: 'Close the open dialog, drawer or menu', scope: 'Dialogs & panels' },
  { keys: ['↑', '↓'], description: 'Move through search results', scope: 'Dialogs & panels' },
  { keys: ['Enter'], description: 'Open the highlighted result', scope: 'Dialogs & panels' },
];

/** section key -> sub-path for "g <key>" chords inside a project */
export const SECTION_KEYS: Record<string, string> = {
  h: '',
  a: 'explore',
  f: 'flows',
  c: 'code',
  k: 'knowledge',
  l: 'learn',
  v: 'coverage',
  x: 'changes',
  w: 'workspace',
};
