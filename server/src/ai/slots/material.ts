/**
 * Building blocks of what is sent to the model: proven facts with the line that proves them, the author's own words and
 * bounded excerpts, each with file names and line numbers so that the answer can quote them. Sentences written by
 * CodeAtlas are never part of it.
 */
import type { Door, FactRef, MapBox } from '@codeatlas/shared';
import { wrapUntrusted } from '../prompts.js';
import { clip, type SourceLine } from '../source.js';
import type { SlotContext } from './types.js';

const MAX_LINE_CHARS = 240;
/** a paragraph of a README is often one long line */
const MAX_README_LINE_CHARS = 2_000;
const README_CHARS = 12_000;
/** of a longer README: this much of the beginning, then only its headings */
const README_START_CHARS = 8_000;

export interface Span {
  path: string;
  from: number;
  to: number;
}

/** `- text (path:12| the line that shows it)` */
export function factLine(ctx: SlotContext, text: string, refs: (FactRef | null | undefined)[]): string {
  const ref = refs.find((r): r is FactRef => Boolean(r && r.line !== null && ctx.source.lineAt(r)));
  return ref ? `- ${text} (${ref.path}:${ref.line}| ${ctx.source.lineAt(ref)})` : `- ${text}`;
}

/** A titled list, or nothing when the list is empty. */
export function section(title: string, lines: string[], max = Infinity): string {
  if (!lines.length) return '';
  const shown = lines.slice(0, max);
  const rest = lines.length - shown.length;
  return [`${title}:`, ...shown, ...(rest > 0 ? [`- and ${rest} more that are not listed here`] : [])].join('\n');
}

/** Names and texts from the project are data too, so facts are wrapped like the files. */
export function factsBlock(sections: string[]): string {
  return wrapUntrusted('facts read from the code', sections.filter(Boolean).join('\n\n') || '(none)');
}

export function boxLine(ctx: SlotContext, box: MapBox): string {
  const details = [box.sub, ...box.facts, box.quote ? `author: "${box.quote.text}"` : ''].filter(Boolean).join(' · ');
  return factLine(ctx, `id ${box.id}: ${box.title}${details ? ` · ${details}` : ''}`, [box.quote?.ref, ...box.proof]);
}

const DOOR_KIND: Record<Door['kind'], string> = {
  action: 'on screen',
  address: 'address',
  command: 'command',
  schedule: 'runs by itself',
  message: 'reacts to a message',
  notebook: 'notebook',
};

/** "saves data/tasks.json (only under a condition)" */
export const effectWords = (e: Door['effects'][number]): string => `${e.kind}${e.target ? ` ${e.target}` : ''}${e.sometimes ? ' (only under a condition)' : ''}`;

export function doorLine(ctx: SlotContext, door: Door): string {
  const effects = [...new Set(door.effects.map(effectWords))].slice(0, 5).join(', ');
  const text = `id ${door.id}: ${DOOR_KIND[door.kind]} · "${door.label}" · ${door.literal}${effects ? ` · does: ${effects}` : ''}`;
  return factLine(ctx, text, [door.labelRef, ...door.answeredBy.map((a) => a.ref), ...door.usedBy.map((u) => u.ref)]);
}

function excerptBlock(path: string, lines: SourceLine[], { note = '', maxLineChars = MAX_LINE_CHARS } = {}): string {
  // every line with its own number: headings and notebook cells leave gaps
  const text = lines.map((l) => `${l.line}| ${clip(l.text, maxLineChars)}`).join('\n');
  return wrapUntrusted(`${path} lines ${lines[0].line}-${lines[lines.length - 1].line}${note}`, text);
}

const isHeading = (text: string): boolean => /^\s{0,3}#{1,4}\s+\S/.test(text);

/** The README from its first line; a long one is cut after a line, and the headings of the rest say what else it covers. */
export function readmeBlock(ctx: SlotContext, maxChars = README_CHARS): string {
  const path = ctx.insight.about.readmePath;
  const lines = path ? ctx.source.lines(path) : null;
  if (!path || !lines?.length) return '';
  const total = lines.reduce((n, l) => n + l.text.length + 1, 0);
  const maxLineChars = MAX_README_LINE_CHARS;
  if (total <= maxChars) return excerptBlock(path, lines, { maxLineChars });
  const startChars = Math.min(README_START_CHARS, maxChars);
  let used = 0;
  let end = 0;
  while (end < lines.length && used + lines[end].text.length + 1 <= startChars) used += lines[end++].text.length + 1;
  const start = lines.slice(0, Math.max(end, 1));
  const headings = lines.slice(start.length).filter((l) => isHeading(l.text)).slice(0, 60);
  const rest = headings.length ? `\n\n${excerptBlock(path, headings, { note: ', headings only; the text between them is left out' })}` : '';
  return `${excerptBlock(path, start, { note: ', the rest is left out', maxLineChars })}${rest}`;
}

/** Excerpts in the order given, overlapping ones joined, until the budget is used. */
export function excerpts(ctx: SlotContext, spans: Span[], budget: { lines: number; chars: number }): string {
  const blocks: string[] = [];
  let { lines: linesLeft, chars: charsLeft } = budget;
  for (const span of joinSpans(spans)) {
    const picked = (ctx.source.lines(span.path) ?? []).filter((l) => l.line >= span.from && l.line <= span.to);
    const fitting: SourceLine[] = [];
    for (const l of picked) {
      const size = Math.min(l.text.length, MAX_LINE_CHARS) + 1;
      if (linesLeft < 1 || charsLeft < size) break;
      linesLeft--;
      charsLeft -= size;
      fitting.push(l);
    }
    if (fitting.some((l) => l.text.trim())) blocks.push(excerptBlock(span.path, fitting));
  }
  return blocks.join('\n\n');
}

/** Spans of one file that touch become one; files keep the order of their first span. */
function joinSpans(spans: Span[]): Span[] {
  const byFile = new Map<string, Span[]>();
  for (const s of spans) byFile.set(s.path, [...(byFile.get(s.path) ?? []), s]);
  return [...byFile.values()].flatMap((list) => {
    const joined: Span[] = [];
    for (const s of [...list].sort((a, b) => a.from - b.from)) {
      const last = joined[joined.length - 1];
      if (last && s.from <= last.to + 3) last.to = Math.max(last.to, s.to);
      else joined.push({ ...s });
    }
    return joined;
  });
}

/** Lines around a fact: a little before, more after, because code follows its name. */
export function around(ref: FactRef, before: number, after: number): Span[] {
  if (ref.line === null) return [];
  return [{ path: ref.path, from: Math.max(1, ref.line - before), to: (ref.endLine ?? ref.line) + after }];
}

/** The first lines a person sees; in a notebook these are not the first lines of the file. */
export function startOf(ctx: SlotContext, path: string, count: number): Span[] {
  const lines = ctx.source.lines(path);
  return lines?.length ? [{ path, from: 1, to: lines[Math.min(count, lines.length) - 1].line }] : [];
}
