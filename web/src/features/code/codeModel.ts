/** The list of files as folders or by kind, and small helpers of the code view. No React, tested in codeModel.test.ts. */
import type { FileKind } from '@codeatlas/shared';
import type { ProjectFile } from './data';

export interface TreeFolder {
  type: 'folder';
  name: string;
  path: string;
  children: TreeEntry[];
  /** files in it and below it */
  fileCount: number;
}
export interface TreeFile {
  type: 'file';
  name: string;
  file: ProjectFile;
}
export type TreeEntry = TreeFolder | TreeFile;

/** Folders first, then files, by name. */
export function buildTree(files: ProjectFile[]): TreeFolder {
  const root: TreeFolder = { type: 'folder', name: '', path: '', children: [], fileCount: 0 };
  const folders = new Map([['', root]]);
  const folderAt = (path: string): TreeFolder => {
    const known = folders.get(path);
    if (known) return known;
    const { folder, name } = splitPath(path);
    const made: TreeFolder = { type: 'folder', name, path, children: [], fileCount: 0 };
    folders.set(path, made);
    folderAt(folder).children.push(made);
    return made;
  };
  for (const file of files) {
    const { folder, name } = splitPath(file.path);
    folderAt(folder).children.push({ type: 'file', name, file });
    root.fileCount++;
    for (const above of foldersAbove(file.path)) folderAt(above).fileCount++;
  }
  for (const folder of folders.values()) folder.children.sort((a, b) => (a.type === b.type ? byName(a.name, b.name) : a.type === 'folder' ? -1 : 1));
  return root;
}

/** A row of the folder tree as the arrow keys see it: how deep it is, and whether it is a folder that is open. */
export interface TreeKeyRow {
  level: number;
  /** null for a file */
  expanded: boolean | null;
}
export type TreeMove = { focus: number } | { toggle: number } | null;
export const TREE_KEYS = new Set(['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End']);

/**
 * What a key does in the folder tree (the usual tree keys): ↑ ↓ go from row to row, → opens a folder or goes into it,
 * ← closes it or goes to the folder above, Home and End go to the first and last row.
 */
export function treeKey(rows: readonly TreeKeyRow[], at: number, key: string): TreeMove {
  const row = rows[at];
  if (!row) return null;
  switch (key) {
    case 'ArrowDown':
      return at + 1 < rows.length ? { focus: at + 1 } : null;
    case 'ArrowUp':
      return at > 0 ? { focus: at - 1 } : null;
    case 'Home':
      return { focus: 0 };
    case 'End':
      return { focus: rows.length - 1 };
    case 'ArrowRight':
      if (row.expanded === false) return { toggle: at };
      return row.expanded && rows[at + 1]?.level === row.level + 1 ? { focus: at + 1 } : null;
    case 'ArrowLeft':
      if (row.expanded) return { toggle: at };
      for (let i = at - 1; i >= 0; i--) if (rows[i].level === row.level - 1) return { focus: i };
      return null;
    default:
      return null;
  }
}

const byName = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

/** "a/b/c.ts" -> { folder: "a/b", name: "c.ts" } */
export function splitPath(path: string): { folder: string; name: string } {
  const at = path.lastIndexOf('/');
  return { folder: path.slice(0, Math.max(at, 0)), name: path.slice(at + 1) };
}

/** "a/b/c.ts" -> ["a", "a/b"] */
export function foldersAbove(path: string): string[] {
  const parts = path.split('/').slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

/** Files whose path has every word that was typed. */
export function filterFiles(files: ProjectFile[], query: string): ProjectFile[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? files.filter((f) => words.every((w) => f.path.toLowerCase().includes(w))) : files;
}

export interface FileGroup {
  id: FileKind | 'closed';
  title: string;
  what: string;
  files: ProjectFile[];
}

/** The groups of "What was read", and at the end the files that were left closed. */
export function groupByKind(files: ProjectFile[], groups: { kind: FileKind; title: string; what: string }[]): FileGroup[] {
  const open = files.filter((f) => f.readState !== 'closed');
  const closed = files.filter((f) => f.readState === 'closed');
  return [
    ...groups.map((g): FileGroup => ({ id: g.kind, title: g.title, what: g.what, files: open.filter((f) => f.kind === g.kind) })),
    { id: 'closed' as const, title: 'Left closed on purpose', what: 'Only their names and sizes are known.', files: closed },
  ].filter((g) => g.files.length);
}

/** The line about a file in two parts: what its author says in it, and what was counted. */
export function splitFactLine(line: string | null | undefined): { author: string | null; facts: string } {
  const m = /^"(.+)"(?:[,.]?\s+|$)(.*)$/.exec(line ?? '');
  return m ? { author: m[1], facts: m[2] } : { author: null, facts: line ?? '' };
}

export type LanguageKey = 'ts' | 'tsx' | 'js' | 'jsx' | 'python' | 'json' | 'sql' | 'yaml' | 'markdown' | null;

const BY_EXTENSION: Record<string, LanguageKey> = {
  ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx', js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', py: 'python', pyi: 'python',
  json: 'json', sql: 'sql', yml: 'yaml', yaml: 'yaml', md: 'markdown', mdx: 'markdown',
};
const BY_LANGUAGE: Record<string, LanguageKey> = { typescript: 'ts', javascript: 'js', python: 'python', json: 'json', sql: 'sql', yaml: 'yaml', markdown: 'markdown' };

/** How to colour a file: by its ending, else by the language that was recognised. */
export function languageKey(language: string | null, path: string): LanguageKey {
  return BY_EXTENSION[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? BY_LANGUAGE[language?.toLowerCase() ?? ''] ?? null;
}

/** "340 bytes", "12 KB", "3.4 MB" */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** "24" or "24-30", as typed by the reader; null when it is neither. Lines after the end become the last line. */
export function parseLines(typed: string, last: number): { start: number; end: number } | null {
  const m = /^\s*(\d+)(?:\s*(?:-|to|–)\s*(\d+))?\s*$/.exec(typed);
  if (!m) return null;
  const inFile = (n: string) => Math.min(Math.max(Number(n), 1), Math.max(last, 1));
  const [a, b] = [inFile(m[1]), inFile(m[2] ?? m[1])];
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

/** "line 10", "lines 10 to 24" */
export function linesText(start: number, end: number = start): string {
  return end > start ? `lines ${start} to ${end}` : `line ${start}`;
}
