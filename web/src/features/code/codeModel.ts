/**
 * Pure helpers for the code explorer (BRD FR-15): file tree building/filtering,
 * annotation lookup by line range, language mapping. No React, unit-tested.
 */
import type { CodeAnnotation, InventoryFile, SymbolInfo } from '@codeatlas/shared';

export interface TreeFolder {
  type: 'folder';
  name: string;
  path: string;
  children: TreeEntry[];
  /** number of files below this folder */
  fileCount: number;
}
export interface TreeFile {
  type: 'file';
  name: string;
  path: string;
  file: InventoryFile;
}
export type TreeEntry = TreeFolder | TreeFile;

/** Build a sorted folder tree (folders first, then files, case-insensitive). */
export function buildTree(files: InventoryFile[]): TreeFolder {
  const root: TreeFolder = { type: 'folder', name: '', path: '', children: [], fileCount: 0 };
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    let cur = root;
    cur.fileCount++;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts.slice(0, i + 1).join('/');
      let next = cur.children.find((c): c is TreeFolder => c.type === 'folder' && c.path === p);
      if (!next) {
        next = { type: 'folder', name: parts[i], path: p, children: [], fileCount: 0 };
        cur.children.push(next);
      }
      next.fileCount++;
      cur = next;
    }
    cur.children.push({ type: 'file', name: parts[parts.length - 1] ?? f.path, path: f.path, file: f });
  }
  sortTree(root);
  return root;
}

function sortTree(folder: TreeFolder) {
  folder.children.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
  for (const c of folder.children) if (c.type === 'folder') sortTree(c);
}

/** Case-insensitive substring filter on the path (all words must match). */
export function filterFiles(files: InventoryFile[], query: string): InventoryFile[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return files;
  return files.filter((f) => {
    const p = f.path.toLowerCase();
    return words.every((w) => p.includes(w));
  });
}

/** Ancestor folder paths of a file path ("a/b/c.ts" -> ["a", "a/b"]). */
export function ancestorFolders(path: string): string[] {
  const parts = path.split('/').filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/'));
  return out;
}

/** Annotations whose line range overlaps [start, end] (inclusive). */
export function annotationsInRange(annotations: CodeAnnotation[], start: number, end: number): CodeAnnotation[] {
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  return annotations.filter((a) => a.startLine <= hi && a.endLine >= lo);
}

/** Annotations that START on each line (for gutter markers). */
export function annotationsByStartLine(annotations: CodeAnnotation[]): Map<number, CodeAnnotation[]> {
  const m = new Map<number, CodeAnnotation[]>();
  for (const a of annotations) {
    const list = m.get(a.startLine) ?? [];
    list.push(a);
    m.set(a.startLine, list);
  }
  return m;
}

/** Innermost symbol containing the line (smallest range wins). */
export function symbolAtLine(symbols: SymbolInfo[], line: number): SymbolInfo | null {
  let best: SymbolInfo | null = null;
  for (const s of symbols) {
    if (s.startLine <= line && s.endLine >= line) {
      if (!best || s.endLine - s.startLine < best.endLine - best.startLine) best = s;
    }
  }
  return best;
}

export type LanguageKey = 'ts' | 'tsx' | 'js' | 'jsx' | 'python' | 'json' | 'sql' | 'yaml' | 'markdown' | null;

/** Map the inventory language id (and extension) to a CodeMirror language. */
export function languageKey(language: string | null, path: string): LanguageKey {
  const ext = path.toLowerCase().split('.').pop() ?? '';
  const lang = (language ?? '').toLowerCase();
  if (lang === 'typescript' || ext === 'ts' || ext === 'mts' || ext === 'cts') return ext === 'tsx' ? 'tsx' : 'ts';
  if (ext === 'tsx') return 'tsx';
  if (lang === 'javascript' || ['js', 'mjs', 'cjs', 'jsx'].includes(ext)) return ext === 'jsx' ? 'jsx' : 'js';
  if (lang === 'python' || ext === 'py' || ext === 'pyi') return 'python';
  if (lang === 'json' || ext === 'json' || ext === 'ipynb') return 'json';
  if (lang === 'sql' || ext === 'sql') return 'sql';
  if (lang === 'yaml' || ext === 'yml' || ext === 'yaml') return 'yaml';
  if (lang === 'markdown' || ext === 'md' || ext === 'mdx') return 'markdown';
  return null;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** "L10" or "L10–24" */
export function rangeLabel(start: number, end: number): string {
  return start === end ? `L${start}` : `L${start}–${end}`;
}
