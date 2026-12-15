/**
 * Small presentation helpers shared by the project-level pages (library, import, home,
 * coverage, changes, workspace). Pure functions - no React.
 */
import type { AnalysisStatus, JobStage, ProjectSource, Revision } from '@codeatlas/shared';

export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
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

export function formatCount(n: number, unit: string, plural?: string): string {
  return `${n.toLocaleString()} ${n === 1 ? unit : (plural ?? `${unit}s`)}`;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** "3 min ago", "yesterday", "12 Mar 2026" */
export function formatRelative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '—';
  const s = Math.round((now - t) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return formatDay(iso);
}

export function shortSha(sha: string | null | undefined): string {
  return sha ? sha.slice(0, 7) : '';
}

export interface SourceDescription {
  kindLabel: string;
  /** main human-readable identifier (URL without scheme, file name, path, demo id) */
  label: string;
  /** ref / detail when relevant */
  detail?: string;
  /** safe external link (GitHub only) */
  href?: string;
}

export function describeSource(src: ProjectSource): SourceDescription {
  switch (src.kind) {
    case 'github': {
      const url = src.url ?? '';
      const safe = /^https:\/\/github\.com\//i.test(url) ? url : undefined;
      return { kindLabel: 'GitHub', label: url.replace(/^https?:\/\//, '') || 'GitHub repository', detail: src.ref ?? 'default branch', href: safe };
    }
    case 'zip':
      return { kindLabel: 'ZIP upload', label: src.fileName ?? 'Uploaded archive' };
    case 'folder':
      return { kindLabel: 'Folder upload', label: src.fileName ?? 'Uploaded folder' };
    case 'local-path':
      return { kindLabel: 'Local folder', label: src.localPath ?? 'Local folder' };
    case 'demo':
      return { kindLabel: 'Demo', label: src.demoId ?? 'Demo project', detail: src.ref };
  }
}

/** Immutable commit link for a revision, when the source is GitHub and a sha is known. */
export function commitUrl(src: ProjectSource, rev: Pick<Revision, 'commitSha' | 'sourceLinkBase'> | null | undefined): string | null {
  if (!rev?.commitSha) return null;
  const base = rev.sourceLinkBase ?? '';
  const m = /^(https:\/\/github\.com\/[^/]+\/[^/]+)\/blob\//i.exec(base);
  if (m) return `${m[1]}/commit/${rev.commitSha}`;
  if (src.kind === 'github' && src.url && /^https:\/\/github\.com\//i.test(src.url)) {
    return `${src.url.replace(/\.git$/, '').replace(/\/$/, '')}/commit/${rev.commitSha}`;
  }
  return null;
}

export const RUNNING_STATUSES: AnalysisStatus[] = ['queued', 'importing', 'inventorying', 'mapping', 'enriching'];

export function isRunning(status: AnalysisStatus | null | undefined): boolean {
  return Boolean(status && RUNNING_STATUSES.includes(status));
}

export const STAGES: { id: JobStage; label: string; description: string }[] = [
  { id: 'queued', label: 'Queued', description: 'Waiting for the analysis worker.' },
  { id: 'importing', label: 'Importing source', description: 'Reading the files read-only. Nothing from the repository is executed.' },
  { id: 'inventorying', label: 'Building the inventory', description: 'Classifying files, applying exclusions and redacting secret-like values.' },
  { id: 'mapping', label: 'Mapping the architecture', description: 'Parsing code and configuration into components, entry points and flows.' },
  {
    id: 'enriching',
    label: 'Enriching',
    description: 'Optional AI summaries — only when AI is enabled in Settings and you consented for this project. Otherwise skipped.',
  },
  { id: 'finalizing', label: 'Finalizing', description: 'Validating every source reference and saving the results.' },
];

export function stageLabel(stage: JobStage | string): string {
  return STAGES.find((s) => s.id === stage)?.label ?? stage;
}

/** Derive a default project name from a GitHub URL, file name or path. */
export function deriveName(input: string): string {
  const cleaned = input.trim().replace(/[\\/]+$/, '').replace(/\.git$/i, '').replace(/\.zip$/i, '');
  const last = cleaned.split(/[\\/]/).filter(Boolean).pop() ?? '';
  return last.slice(0, 80);
}

/** Parse "path/to/file.ts:12-20" into a source pointer. */
export function parseSourcePointer(input: string): { path: string; startLine?: number; endLine?: number } | null {
  const s = input.trim();
  if (!s) return null;
  const m = /^(.*?)(?::(\d+)(?:\s*-\s*(\d+))?)?$/.exec(s);
  if (!m || !m[1]) return null;
  const path = m[1].trim().replace(/^\.?\//, '');
  if (!path) return null;
  const startLine = m[2] ? Number(m[2]) : undefined;
  const endLine = m[3] ? Number(m[3]) : startLine;
  return { path, startLine, endLine };
}

/** Download a text payload as a file without any server round-trip. */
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

/** Accept both `T[]` and `{ [key]: T[] }` response shapes defensively. */
export function listFrom<T>(data: unknown, key: string): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>)[key])) {
    return (data as Record<string, T[]>)[key];
  }
  return [];
}

/** Normalize a GitHub URL / "owner/repo" shorthand. Returns an error message when invalid. */
export function normalizeGithub(input: string): { url?: string; ref?: string; error?: string } {
  const s = input.trim();
  if (!s) return { error: 'Enter a GitHub repository URL.' };
  if (/^[A-Za-z0-9-]+\/[\w.-]+$/.test(s)) return { url: `https://github.com/${s.replace(/\.git$/i, '')}` };
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return { error: 'This does not look like a URL. Use https://github.com/owner/repository.' };
  }
  if (u.hostname.toLowerCase() !== 'github.com' && u.hostname.toLowerCase() !== 'www.github.com') {
    return { error: 'Only public repositories on github.com are supported here. For other hosts, download a ZIP and upload it.' };
  }
  if (u.protocol !== 'https:') return { error: 'Use an https:// URL.' };
  const parts = u.pathname.split('/').filter(Boolean);
  if (parts.length < 2) return { error: 'Include both the owner and the repository: https://github.com/owner/repository.' };
  const [owner, repoRaw, kind, ...rest] = parts;
  const repo = repoRaw.replace(/\.git$/i, '');
  const ref = kind === 'tree' && rest.length ? rest.join('/') : undefined;
  return { url: `https://github.com/${owner}/${repo}`, ref };
}

export function validateRef(ref: string): string | null {
  const r = ref.trim();
  if (!r) return null;
  if (r.length > 200) return 'That ref is too long.';
  if (/\s/.test(r)) return 'Refs cannot contain spaces.';
  if (r.includes('..') || r.startsWith('-') || r.startsWith('/') || r.endsWith('/')) return 'That is not a valid branch, tag or commit name.';
  if (!/^[A-Za-z0-9._\-/]+$/.test(r)) return 'Use only letters, digits, “.”, “_”, “-” and “/”.';
  return null;
}
