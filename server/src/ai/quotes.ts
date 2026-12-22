/**
 * A claim by the model counts only when the words it quotes are really in the file it names. The quote that is kept
 * and shown is the project's own text, cut out of the file, never the model's copy of it.
 */
import type { AiClaim, FactRef } from '@codeatlas/shared';
import { clip, type ProjectSource, type SourceLine } from './source.js';

export interface RawCite {
  path: string;
  line: number;
  quote: string;
}
export interface CheckedCite {
  ref: FactRef;
  quote: string;
}

/** shorter quotes ("app", "the") are found anywhere and prove nothing; a Chinese character counts double */
const MIN_QUOTE_WEIGHT = 8;
const MAX_QUOTE_CHARS = 300;
/** places looked at in one file, for a quote that occurs very often */
const MAX_PLACES = 2000;

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
/** Markdown marks and comment signs: their absence does not make a quote wrong */
const MARKS = new Set('*_`~#>|'.split(''));
const SAME: Record<string, string> = { '“': '"', '”': '"', '‘': "'", '’': "'", '–': '-', '—': '-' };

interface Comparable {
  /** text without marks, with single spaces and plain quotes */
  text: string;
  /** for every character: its place in the original */
  at: number[];
}

function comparable(original: string): Comparable {
  const chars: string[] = [];
  const at: number[] = [];
  let space = false;
  let lineStart = true;
  for (let i = 0; i < original.length; i++) {
    const c = original[i];
    if (/\s/.test(c)) {
      space = chars.length > 0;
      lineStart ||= c === '\n';
      continue;
    }
    if (MARKS.has(c)) continue;
    if (lineStart && c === '/' && original[i + 1] === '/') {
      i++;
      continue;
    }
    lineStart = false;
    // a line break inside Chinese or Japanese text is not a word break
    if (space && !CJK.test(c) && !CJK.test(chars[chars.length - 1])) {
      chars.push(' ');
      at.push(i);
    }
    space = false;
    chars.push(SAME[c] ?? c);
    at.push(i);
  }
  return { text: chars.join(''), at };
}

interface SearchableFile extends Comparable {
  original: string;
  lines: SourceLine[];
  /** where each line begins in the original */
  starts: number[];
}

const searchable = new WeakMap<SourceLine[], SearchableFile>();

function searchableFile(lines: SourceLine[]): SearchableFile {
  const known = searchable.get(lines);
  if (known) return known;
  const starts: number[] = [];
  let length = 0;
  for (const l of lines) {
    starts.push(length);
    length += l.text.length + 1;
  }
  const original = lines.map((l) => l.text).join('\n');
  const file = { ...comparable(original), original, lines, starts };
  searchable.set(lines, file);
  return file;
}

/** The last line that begins at or before `offset`. */
function lineAt(file: SearchableFile, offset: number): SourceLine {
  let low = 0;
  let high = file.starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (file.starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return file.lines[low];
}

function weight(text: string): number {
  let w = 0;
  for (const c of text) w += CJK.test(c) ? 2 : c === ' ' ? 0 : 1;
  return w;
}

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9]/.test(c);

function cutsWord(text: string, start: number, end: number): boolean {
  return (isWordChar(text[start - 1]) && isWordChar(text[start])) || (isWordChar(text[end - 1]) && isWordChar(text[end]));
}

/** The occurrence nearest to the line the model named: so a wrong line number is corrected, not believed. */
function nearestPlace(file: SearchableFile, quote: string, line: number): { start: number; end: number } | null {
  let best: { start: number; end: number; distance: number } | null = null;
  let from = file.text.indexOf(quote);
  for (let n = 0; from >= 0 && n < MAX_PLACES; n++) {
    const end = from + quote.length;
    if (!cutsWord(file.text, from, end)) {
      const distance = Math.abs(lineAt(file, file.at[from]).line - line);
      if (!best || distance < best.distance) best = { start: from, end, distance };
    }
    from = file.text.indexOf(quote, from + 1);
  }
  return best;
}

/** what models add around a quote: the line numbers we sent, quotation marks, dots for "goes on" */
function tidyQuote(quote: string): string {
  return quote
    .replace(/^[ \t]*\d+\| ?/gm, '')
    .trim()
    .replace(/^["'“”‘’「『]+|["'“”‘’」』]+$/g, '')
    .replace(/^(?:\.{3}|…)\s*|\s*(?:\.{3}|…)$/g, '');
}

/** The quote as it stands in the project, with its real line; null when it is not there. */
export function verifyQuote(source: ProjectSource, cite: RawCite): CheckedCite | null {
  const path = cite.path.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  const lines = source.lines(path);
  if (!lines?.length) return null;
  const wanted = [cite.quote, tidyQuote(cite.quote)].map((q) => comparable(q).text.trim());
  const file = searchableFile(lines);
  for (const quote of new Set(wanted)) {
    if (weight(quote) < MIN_QUOTE_WEIGHT) continue;
    const place = nearestPlace(file, quote, cite.line);
    if (place) return citeAt(path, file, place);
  }
  return null;
}

function citeAt(path: string, file: SearchableFile, place: { start: number; end: number }): CheckedCite {
  const from = file.at[place.start];
  const to = file.at[place.end - 1];
  const first = lineAt(file, from);
  const last = lineAt(file, to);
  const ref: FactRef = { path, line: first.line };
  if (last.line > first.line) ref.endLine = last.line;
  if (first.cell !== undefined) {
    ref.cell = first.cell;
    ref.cellLine = first.cellLine;
  }
  const words = file.original
    .slice(from, to + 1)
    .replace(/\n\s*(?:\/\/+|#+|\*+)/g, ' ')
    .replace(/\s+/g, ' ');
  // bold marks belong to the look of a document, and a quote often holds only one half of a pair
  return { ref, quote: clip(/\.mdx?$/i.test(path) ? words.replace(/\*\*/g, '') : words, MAX_QUOTE_CHARS) };
}

/** Points every quote at the line where it is now. A quote that is gone keeps its file, without a line. */
export function followQuotes<T>(content: T, source: ProjectSource): { content: T; allFound: boolean } {
  let allFound = true;
  const follow = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(follow);
    if (value === null || typeof value !== 'object') return value;
    if ('cites' in value) {
      const claim = followClaim(value as AiClaim, source);
      allFound &&= claim.proven;
      return claim.claim;
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, follow(v)]));
  };
  return { content: follow(content) as T, allFound };
}

function followClaim(claim: AiClaim, source: ProjectSource): { claim: AiClaim; proven: boolean } {
  let proven = false;
  const cites = claim.cites.flatMap((cite) => {
    const found = verifyQuote(source, { path: cite.ref.path, line: cite.ref.line ?? 1, quote: cite.quote });
    if (found) {
      proven = true;
      return [found];
    }
    return source.file(cite.ref.path) ? [{ ref: { path: cite.ref.path, line: null }, quote: cite.quote }] : [];
  });
  return { claim: { ...claim, cites }, proven };
}
