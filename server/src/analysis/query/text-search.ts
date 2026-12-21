/**
 * Full text search over the stored (redacted) text of every file that was read. Whoever says that something is
 * "not in this project" has to ask here first.
 */
import { fileKind, KIND_ORDER } from '../inventory/kinds.js';
import { classifyFilePath } from '../inventory/classify.js';

export interface TextHit {
  path: string;
  /** 1-based line of the first place in this file */
  line: number;
  /** that line, shortened around the words that were found */
  snippet: string;
  /** places in this file */
  count: number;
}
export interface TextSearchResult {
  /** best files first, at most `maxFiles` */
  hits: TextHit[];
  /** files and places that contain the text, without any limit */
  files: number;
  places: number;
}

const MAX_FILES = 50;
const MAX_SNIPPET = 120;

/**
 * Finds the words as written, in any case. When no file has them side by side, the lines that contain all of them
 * count ("port default" finds "the default port is 3210").
 */
export function textSearch(contents: ReadonlyMap<string, string>, query: string, maxFiles = MAX_FILES): TextSearchResult {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { hits: [], files: 0, places: 0 };
  const phrase = new RegExp(words.map(escapeRe).join('\\s+'), 'giu');
  let found = findPlaces(contents, (text) => [...text.matchAll(phrase)].map((m) => m.index));
  if (!found.length && words.length > 1) found = findPlaces(contents, linesWithAll(words));

  const wholeWord = new RegExp(`(?<![\\p{L}\\p{N}_])${words.map(escapeRe).join('\\s+')}(?![\\p{L}\\p{N}_])`, 'iu');
  const ranked = found
    .map((f) => ({ ...f, rank: (wholeWord.test(contents.get(f.path)!) ? 0 : KIND_ORDER.length) + kindRank(f.path) }))
    .sort((a, b) => a.rank - b.rank || (a.path < b.path ? -1 : 1));
  return {
    hits: ranked.slice(0, maxFiles).map((f) => hitOf(f.path, contents.get(f.path)!, f.places, words[0].length)),
    files: found.length,
    places: found.reduce((sum, f) => sum + f.places.length, 0),
  };
}

interface FoundIn {
  path: string;
  /** offsets in the text, in order */
  places: number[];
}

function findPlaces(contents: ReadonlyMap<string, string>, find: (text: string) => number[]): FoundIn[] {
  return [...contents].flatMap(([path, text]) => {
    const places = find(text);
    return places.length ? [{ path, places }] : [];
  });
}

/** offsets of the first word in every line that contains all words */
function linesWithAll(words: string[]): (text: string) => number[] {
  const tests = words.map((w) => new RegExp(escapeRe(w), 'iu'));
  return (text) => {
    if (!tests.every((t) => t.test(text))) return [];
    const places: number[] = [];
    let offset = 0;
    for (const line of text.split('\n')) {
      if (tests.every((t) => t.test(line))) places.push(offset + line.search(tests[0]));
      offset += line.length + 1;
    }
    return places;
  };
}

/** the program first, then its setup and data, documents after that */
const kindRank = (path: string): number => KIND_ORDER.indexOf(fileKind({ path, ...classifyFilePath(path) }));

function hitOf(path: string, text: string, places: number[], length: number): TextHit {
  const at = places[0];
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  const lineEnd = text.indexOf('\n', at);
  let line = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) line++;
  return { path, line, snippet: snippetOf(text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd), at - lineStart, length), count: places.length };
}

function snippetOf(line: string, at: number, length: number): string {
  if (line.trim().length <= MAX_SNIPPET) return line.trim();
  const from = Math.max(0, Math.min(at - Math.floor((MAX_SNIPPET - length) / 3), line.length - MAX_SNIPPET));
  const part = line.slice(from, from + MAX_SNIPPET).trim();
  return `${from > 0 ? '\u2026' : ''}${part}${from + MAX_SNIPPET < line.length ? '\u2026' : ''}`;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
