/**
 * Small, dependency-free helpers shared by the architecture builder modules:
 * path manipulation, naming, list formatting and evidence construction.
 */
import type { Evidence, EvidenceStatus, FileClass, ProvenanceMethod, SourceRef, SourceRefKind } from '@codeatlas/shared';

// ---------------------------------------------------------------------------
// Paths (always POSIX, relative to the snapshot root; '' is the root directory)
// ---------------------------------------------------------------------------

export function dirname(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

export function basename(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? p : p.slice(i + 1);
}

/** basename without the last extension ("taskService.js" -> "taskService") */
export function stem(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i <= 0 ? b : b.slice(0, i);
}

export function extname(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i).toLowerCase();
}

export function segments(p: string): string[] {
  return p ? p.split('/').filter(Boolean) : [];
}

export function joinPath(a: string, b: string): string {
  if (!a) return b;
  if (!b) return a;
  return `${a}/${b}`;
}

/** true when `p` is `dir` itself or lies inside it ('' contains everything) */
export function isUnder(p: string, dir: string): boolean {
  if (!dir) return true;
  return p === dir || p.startsWith(dir + '/');
}

/** path of `p` relative to `dir` (assumes isUnder) */
export function relativeTo(p: string, dir: string): string {
  if (!dir) return p;
  return p === dir ? '' : p.slice(dir.length + 1);
}

/** Normalize "./a/../b" style paths into a clean POSIX relative path. */
export function normalizePath(p: string): string {
  const out: string[] = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

// ---------------------------------------------------------------------------
// Naming
// ---------------------------------------------------------------------------

/** "user_profiles" / "user-profiles" / "userProfiles" -> "User Profiles" */
export function titleCase(s: string): string {
  const words = s
    .replace(/[_\-.]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/\s+/)
    .filter(Boolean);
  return words.map((w) => (w.length <= 3 && w === w.toUpperCase() ? w : w[0].toUpperCase() + w.slice(1))).join(' ') || s;
}

/** loose identifier comparison: "taskService" ~ "task_service" ~ "task-service" */
export function looseKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function plural(n: number, one: string, many?: string): string {
  return `${n} ${n === 1 ? one : (many ?? one + 's')}`;
}

/** "a", "a and b", "a, b and 3 more" */
export function listText(items: string[], max = 3): string {
  const uniq = [...new Set(items)];
  if (uniq.length === 0) return '';
  if (uniq.length === 1) return uniq[0];
  if (uniq.length <= max) return `${uniq.slice(0, -1).join(', ')} and ${uniq[uniq.length - 1]}`;
  return `${uniq.slice(0, max).join(', ')} and ${uniq.length - max} more`;
}

export function truncate(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + '…';
}

/** first sentence of a paragraph (keeps it short for summaries) */
export function firstSentence(s: string, max = 200): string {
  const t = s.replace(/\s+/g, ' ').trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  return truncate(m ? m[1] : t, max);
}

/** Longest common path prefix of URL route paths, by segment ("/api/tasks/:id", "/api/tasks" -> "/api/tasks") */
export function commonRoutePrefix(paths: string[]): string {
  if (paths.length === 0) return '';
  const split = paths.map((p) => p.split('/').filter(Boolean));
  const first = split[0];
  let n = 0;
  outer: for (; n < first.length; n++) {
    const seg = first[n];
    if (seg.startsWith(':') || seg.startsWith('{') || seg.startsWith('<')) break;
    for (const s of split) if (s[n] !== seg) break outer;
  }
  return n === 0 ? '' : '/' + first.slice(0, n).join('/');
}

// ---------------------------------------------------------------------------
// Evidence helpers
// ---------------------------------------------------------------------------

export function refKindForClass(fileClass: FileClass | undefined): SourceRefKind {
  switch (fileClass) {
    case 'test':
      return 'test';
    case 'config':
      return 'config';
    case 'manifest':
    case 'lockfile':
      return 'manifest';
    case 'doc':
      return 'doc';
    case 'schema':
      return 'schema';
    case 'ci':
      return 'ci';
    case 'infra':
      return 'infra';
    default:
      return 'code';
  }
}

export function evidence(
  status: EvidenceStatus,
  method: ProvenanceMethod,
  refs: SourceRef[],
  rationale?: string,
): Evidence {
  const e: Evidence = { status, method, refs };
  if (rationale) e.rationale = rationale;
  return e;
}

/** Dedupe refs by path+range+symbol+configKey, keeping first occurrences, capped. */
export function dedupeRefs(refs: SourceRef[], cap = 20): SourceRef[] {
  const seen = new Set<string>();
  const out: SourceRef[] = [];
  for (const r of refs) {
    const k = `${r.path}:${r.startLine ?? ''}-${r.endLine ?? ''}:${r.symbol ?? ''}:${r.configKey ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
    if (out.length >= cap) break;
  }
  return out;
}

const STATUS_RANK: Record<EvidenceStatus, number> = { 'runtime-observed': 4, 'source-confirmed': 3, inferred: 2, unknown: 1 };

/** the stronger of two evidence statuses */
export function strongerStatus(a: EvidenceStatus, b: EvidenceStatus): EvidenceStatus {
  return STATUS_RANK[a] >= STATUS_RANK[b] ? a : b;
}

/** Add an item to an array if not present (keeps arrays small and deterministic) */
export function pushUnique<T>(arr: T[], item: T): void {
  if (!arr.includes(item)) arr.push(item);
}

export function countLines(text: string): number {
  if (!text) return 0;
  let n = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  // a trailing newline does not start a new line
  if (text.charCodeAt(text.length - 1) === 10) n--;
  return n;
}

/** 1-based line number of a character offset */
export function lineOfOffset(text: string, offset: number): number {
  let n = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}
