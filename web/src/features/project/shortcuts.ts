/** Keyboard shortcuts (handled in layout/useShortcuts.ts; listed in Help and in the "?" dialog). */

/** second key of "g then <key>" inside a project -> place under /p/:id */
export const PAGE_KEYS: Record<string, string> = {
  a: '',
  f: 'features',
  i: 'files',
  d: 'data',
  c: 'code',
};
/** keys of earlier versions; they still work but are not listed */
export const OLD_PAGE_KEYS: Record<string, string> = {
  h: '',
  o: '',
  m: '',
};

export interface Shortcut {
  keys: string[];
  /** "then": one after the other; "or": either of them; "+": together */
  joined: 'then' | 'or' | '+';
  description: string;
  scope: 'Anywhere' | 'Inside a project' | 'In menus, panels and search';
}

export const SHORTCUTS: Shortcut[] = [
  { keys: ['Ctrl', 'K'], joined: '+', description: 'Find anything (⌘K on a Mac)', scope: 'Anywhere' },
  { keys: ['/'], joined: '+', description: 'Find anything', scope: 'Anywhere' },
  { keys: ['?'], joined: '+', description: 'Show this list', scope: 'Anywhere' },
  { keys: ['g', 'p'], joined: 'then', description: 'All projects', scope: 'Anywhere' },
  { keys: ['g', 's'], joined: 'then', description: 'Settings', scope: 'Anywhere' },
  { keys: ['g', 'a'], joined: 'then', description: 'Architecture', scope: 'Inside a project' },
  { keys: ['g', 'f'], joined: 'then', description: 'Features', scope: 'Inside a project' },
  { keys: ['g', 'i'], joined: 'then', description: 'Files', scope: 'Inside a project' },
  { keys: ['g', 'd'], joined: 'then', description: 'Data', scope: 'Inside a project' },
  { keys: ['g', 'c'], joined: 'then', description: 'Code', scope: 'Inside a project' },
  { keys: ['Shift', 'A'], joined: '+', description: 'Ask about what is selected', scope: 'Inside a project' },
  { keys: ['Esc'], joined: '+', description: 'Close the open menu, panel or dialog', scope: 'In menus, panels and search' },
  { keys: ['↑', '↓'], joined: 'or', description: 'Move through the results', scope: 'In menus, panels and search' },
  { keys: ['Enter'], joined: '+', description: 'Open the chosen result', scope: 'In menus, panels and search' },
];
