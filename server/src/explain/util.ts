/**
 * Small formatting and block-building helpers for offline composition.
 *
 * Repository-derived strings (names, docstrings, conditions) are untrusted: they are escaped for
 * Markdown (no links, images, emphasis or HTML can be injected) or placed in inline code spans.
 */
import type { AnswerBlock, ClaimType, InventoryFile, NavTarget, SourceRef, SourceRefKind } from '@codeatlas/shared';

export type Jump = { label: string; target: NavTarget };

/** Escape repository text for inline Markdown. Collapses whitespace; truncates. */
export function esc(s: string | null | undefined, max = 240): string {
  const one = String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const cut = one.length > max ? `${one.slice(0, max - 1)}…` : one;
  return cut.replace(/([\\`*_[\]{}()<>#|!~])/g, '\\$1');
}

/** Inline code span for identifiers/paths/conditions taken from source (never interpreted). */
export function code(s: string | null | undefined, max = 120): string {
  let one = String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (one.length > max) one = `${one.slice(0, max - 1)}…`;
  if (!one) return '``';
  if (!one.includes('`')) return `\`${one}\``;
  return `\`\` ${one.replace(/``+/g, '`')} \`\``;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "a, b and c" with "+N more" overflow. Items must already be escaped. */
export function joinList(items: string[], max = 6): string {
  const shown = items.slice(0, max);
  const extra = items.length - shown.length;
  if (!shown.length) return '';
  if (extra > 0) return `${shown.join(', ')} and ${extra} more`;
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

export function bullets(lines: string[], max = 12): string {
  const shown = lines.slice(0, max).map((l) => `- ${l}`);
  if (lines.length > max) shown.push(`- … ${lines.length - max} more`);
  return shown.join('\n');
}

export function lineRange(r: { startLine?: number; endLine?: number }): string {
  if (!r.startLine) return '';
  return r.endLine && r.endLine !== r.startLine ? `lines ${r.startLine}–${r.endLine}` : `line ${r.startLine}`;
}

export function loc(r: { path: string; startLine?: number; endLine?: number }): string {
  const range = r.startLine ? `:${r.startLine}${r.endLine && r.endLine !== r.startLine ? `-${r.endLine}` : ''}` : '';
  return code(`${r.path}${range}`, 160);
}

/** A ref counts as citable evidence when it is not flagged unavailable/stale. */
export function usableRefs(refs: (SourceRef | null | undefined)[]): SourceRef[] {
  return refs.filter((r): r is SourceRef => Boolean(r && r.path && r.status !== 'unavailable' && r.status !== 'stale'));
}

export function dedupeRefs(refs: (SourceRef | null | undefined)[], max = 6): SourceRef[] {
  const out: SourceRef[] = [];
  const seen = new Set<string>();
  for (const r of usableRefs(refs)) {
    const k = `${r.path}:${r.startLine ?? ''}:${r.endLine ?? ''}:${r.configKey ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
    if (out.length >= max) break;
  }
  return out;
}

export function blk(type: ClaimType, text: string, refs: SourceRef[] = []): AnswerBlock {
  return { type, text, refs };
}

/**
 * Repo-specific claim: 'repo-fact' when at least one usable ref backs it, otherwise downgraded to
 * 'inference' (never an uncited repo fact).
 */
export function fact(text: string, refs: (SourceRef | null | undefined)[], max = 6): AnswerBlock {
  const r = dedupeRefs(refs, max);
  return r.length ? { type: 'repo-fact', text, refs: r } : { type: 'inference', text, refs: [] };
}

export function general(text: string): AnswerBlock {
  return { type: 'general', text, refs: [] };
}

export function unknown(text: string, refs: SourceRef[] = []): AnswerBlock {
  return { type: 'unknown', text, refs };
}

export function inference(text: string, refs: (SourceRef | null | undefined)[] = [], max = 6): AnswerBlock {
  return { type: 'inference', text, refs: dedupeRefs(refs, max) };
}

export function illustrative(text: string): AnswerBlock {
  return { type: 'illustrative', text, refs: [] };
}

export function refKindFor(file: InventoryFile | undefined): SourceRefKind {
  switch (file?.fileClass) {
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

/** Trim curated Markdown to roughly `max` characters at a paragraph/sentence boundary. */
export function excerpt(markdown: string, max = 700): string {
  const t = markdown.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const para = cut.lastIndexOf('\n\n');
  if (para > max * 0.5) return `${cut.slice(0, para).trim()}\n\n…`;
  const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
  if (sentence > max * 0.5) return `${cut.slice(0, sentence + 1).trim()} …`;
  return `${cut.trim()}…`;
}

export function uniq<T>(items: T[]): T[] {
  return [...new Set(items)];
}

export function dedupeJumps(jumps: Jump[], max = 10): Jump[] {
  const out: Jump[] = [];
  const seen = new Set<string>();
  for (const j of jumps) {
    const k = JSON.stringify(j.target);
    if (seen.has(k) || seen.has(`label:${j.label}`)) continue;
    seen.add(k);
    seen.add(`label:${j.label}`);
    out.push(j);
    if (out.length >= max) break;
  }
  return out;
}

export function lowerFirst(s: string): string {
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}
