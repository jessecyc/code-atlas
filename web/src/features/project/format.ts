/** Small helpers shared by the project pages: sizes, where a project came from, whether it is being read, files to save. */
import type { AnalysisStatus, ProjectSource } from '@codeatlas/shared';

/** "340 B", "12.0 KB", "3.4 MB" */
export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'size not known';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export interface SourceDescription {
  /** the address, file name, path or sample it came from */
  label: string;
  /** only for github.com */
  href?: string;
}

export function describeSource(src: ProjectSource): SourceDescription {
  switch (src.kind) {
    case 'github': {
      const url = src.url ?? '';
      const safe = /^https:\/\/github\.com\//i.test(url) ? url : undefined;
      return { label: url.replace(/^https?:\/\//, '') || 'GitHub', href: safe };
    }
    case 'zip':
      return { label: src.fileName ?? 'a ZIP file' };
    case 'folder':
      return { label: src.fileName ?? 'a folder' };
    case 'local-path':
      return { label: src.localPath ?? 'a folder on this computer' };
    case 'demo':
      return { label: src.demoId ?? 'a sample' };
  }
}

const RUNNING: AnalysisStatus[] = ['queued', 'importing', 'inventorying', 'mapping', 'enriching'];

export function isRunning(status: AnalysisStatus | null | undefined): boolean {
  return Boolean(status && RUNNING.includes(status));
}

/** A name for a new project from a GitHub address, a file name or a path. */
export function deriveName(input: string): string {
  const cleaned = input.trim().replace(/[\\/]+$/, '').replace(/\.git$/i, '').replace(/\.zip$/i, '');
  const last = cleaned.split(/[\\/]/).filter(Boolean).pop() ?? '';
  return last.slice(0, 80);
}

/** Saves a text as a file. It is made in the browser; nothing goes to the server. */
export function downloadText(fileName: string, content: string, mimeType = 'text/plain'): void {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.replace(/[\\/:*?"<>|]+/g, '-');
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

/** `T[]`, also when the answer is `{ [key]: T[] }` */
export function listFrom<T>(data: unknown, key: string): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>)[key])) {
    return (data as Record<string, T[]>)[key];
  }
  return [];
}
