/**
 * Finds the places in the project's files that have most to do with a question. Nothing is concluded from a hit: it only
 * decides which code the model gets to read, and the model can ask for more.
 */
import type { Door, FileClass } from '@codeatlas/shared';
import type { SlotContext } from '../ai/slots/types.js';
import type { Span } from '../ai/slots/material.js';
import { ext } from '../analysis/query/ext-index.js';

interface Term {
  /** for a word: its beginning, so that "deleted" also finds deleteTask */
  text: string;
  kind: 'name' | 'word' | 'pair';
  weight: number;
}

const MAX_TERMS = 24;
const WINDOW = 18;
const STEP = 9;
const PER_FILE = 2;
/** a hit inside a function shows the whole function, up to this length */
const WHOLE_FUNCTION_LINES = 60;
/** minified code and the pictures in a notebook are not for reading */
const MAX_LINE_CHARS = 2_000;

/** names copied from the code say more than words, words more than pairs of Chinese characters */
const WEIGHT: Record<Term['kind'], number> = { name: 3, word: 1, pair: 0.6 };

const STOP_WORDS = new Set(
  (
    'the and for goes going that this with from into are was were been being have has had does did done doing how what when where which who whom whose why will would could ' +
    'should can may might must shall not but about after again all also any because before between both each few get gets got here there its itself just like ' +
    'make makes made more most much need needs only other out over own same some such than then they them their these those through too under until use used ' +
    'uses using very want way work works you your yours app application code file files project program happens happen explain tell show please mean means thing things'
  ).split(' '),
);

const NAME = /["'`“‘「]([^"'`”’」\n]{2,60})["'`”’」]|[\w.$-]*[\w$][./_][\w$][\w./$-]*|[a-z]+[A-Z]\w*|[A-Z]{2,}[A-Z0-9_]*/g;
const WORD = /[a-z\u00c0-\u024f][a-z0-9\u00c0-\u024f]{2,}/g;
const CJK_RUN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]{2,}/g;

const term = (kind: Term['kind'], text: string): Term => ({ kind, text, weight: WEIGHT[kind] });

export function termsOf(question: string): Term[] {
  const names = [...question.matchAll(NAME)].map((m) => term('name', (m[1] ?? m[0]).toLowerCase()));
  const words = (question.toLowerCase().match(WORD) ?? []).filter((w) => !STOP_WORDS.has(w)).map((w) => term('word', beginning(w)));
  const pairs = (question.match(CJK_RUN) ?? []).flatMap((run) => Array.from({ length: run.length - 1 }, (_, i) => term('pair', run.slice(i, i + 2))));
  return distinct([...names, ...words, ...pairs]);
}

function beginning(word: string): string {
  return word.length < 5 ? word : word.replace(/(?:ies|ing|ed|es|s|e|y)$/, (end) => (word.length - end.length < 4 ? end : end === 'ies' || end === 'y' ? 'y' : ''));
}

const distinct = (terms: Term[]): Term[] => terms.filter((t, i) => terms.findIndex((o) => o.text === t.text) === i).slice(0, MAX_TERMS);

/** An earlier question still says what "it" is, but counts for less. */
export function withEarlier(terms: Term[], earlier: Term[]): Term[] {
  return distinct([...terms, ...earlier.map((t) => ({ ...t, weight: t.weight / 2 }))]);
}

/** the program itself first; nobody asks about a lock file */
const CLASS_FACTOR: Record<FileClass, number> = {
  source: 1, notebook: 1, schema: 1, config: 0.8, manifest: 0.8, infra: 0.8, doc: 0.7, ci: 0.6, test: 0.5, example: 0.5, data: 0.3, other: 0.3, asset: 0.2,
  lockfile: 0, generated: 0, vendored: 0,
};

interface SearchedFile {
  path: string;
  factor: number;
  /** names and Chinese are searched as written, words in names that were taken apart: "deleteTask" is "delete task" */
  asWritten: string;
  apart: string;
}

interface Place extends Span {
  score: number;
}

export function findPassages(ctx: SlotContext, contents: ReadonlyMap<string, string>, terms: Term[], max: number): Span[] {
  const files = [...contents].flatMap(([path, text]) => {
    const factor = CLASS_FACTOR[ctx.source.file(path)?.fileClass ?? 'other'];
    return factor ? [searched(path, factor, text)] : [];
  });
  const places = new Map<SearchedFile, Map<number, Set<Term>>>();
  for (const t of terms) {
    const found = files.flatMap((file) => {
      const lines = linesWith(file, t);
      return lines.length ? [{ file, lines }] : [];
    });
    // a word that is everywhere says little about where to look
    const weighed = { ...t, weight: t.weight * Math.log(1 + files.length / Math.max(found.length, 1)) };
    for (const { file, lines } of found) {
      const hits = places.get(file) ?? new Map<number, Set<Term>>();
      places.set(file, hits);
      for (const line of lines) hits.set(line, (hits.get(line) ?? new Set()).add(weighed));
    }
  }
  return [...places]
    .flatMap(([file, hits]) => bestPlaces(file, hits, terms))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, max)
    .map((place) => wholeFunction(ctx, place));
}

function searched(path: string, factor: number, text: string): SearchedFile {
  const readable = text.split('\n').map((line) => (line.length > MAX_LINE_CHARS ? '' : line)).join('\n');
  return { path, factor, asWritten: readable.toLowerCase(), apart: apart(readable) };
}

const apart = (text: string): string => text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function patternOf({ kind, text }: Term): RegExp {
  if (kind === 'pair') return new RegExp(text, 'g');
  if (kind === 'name') return new RegExp(`(?<![a-z0-9])${escapeRe(text)}(?![a-z0-9])`, 'g');
  const forms = text.endsWith('y') ? `${escapeRe(text.slice(0, -1))}(?:y|ies)` : `${escapeRe(text)}(?:e|s|es|ed|er|ers|ing|ings|ion|ions|ation|ations|age|ment)?`;
  return new RegExp(`(?<![a-z])${forms}(?![a-z])`, 'g');
}

const inPath = ({ path }: SearchedFile, t: Term): boolean => patternOf(t).test(t.kind === 'word' ? apart(path) : path.toLowerCase());

/** Numbers of the lines that have the term, from 1. A file that is named after it counts as its first line. */
function linesWith(file: SearchedFile, t: Term): number[] {
  const text = t.kind === 'word' ? file.apart : file.asWritten;
  const lines: number[] = inPath(file, t) ? [1] : [];
  let line = 1;
  let counted = 0;
  for (const { index } of text.matchAll(patternOf(t))) {
    for (let i = text.indexOf('\n', counted); i >= 0 && i < index; i = text.indexOf('\n', counted)) {
      line++;
      counted = i + 1;
    }
    if (lines[lines.length - 1] !== line) lines.push(line);
  }
  return lines;
}

/** The windows of lines with the most different terms in them; a file that is named after the question counts more. */
function bestPlaces(file: SearchedFile, hits: Map<number, Set<Term>>, terms: Term[]): Place[] {
  const named = sum(terms.filter((t) => inPath(file, t))) / 2;
  const starts = new Set([...hits.keys()].flatMap((line) => [0, 1].map((back) => (Math.floor((line - 1) / STEP) - back) * STEP + 1)).filter((from) => from > 0));
  const places = [...starts].map((from): Place => {
    const found = Array.from({ length: WINDOW }, (_, i) => hits.get(from + i)).filter((s) => s !== undefined);
    const different = new Set(found.flatMap((s) => [...s]));
    return { path: file.path, from, to: from + WINDOW - 1, score: (sum([...different]) + named + Math.min(found.length, 5) / 10) * file.factor };
  });
  const best: Place[] = [];
  for (const p of places.sort((a, b) => b.score - a.score || a.from - b.from)) {
    if (best.length === PER_FILE) break;
    if (best.every((b) => p.from > b.to || p.to < b.from)) best.push(p);
  }
  return best;
}

const sum = (terms: Term[]): number => terms.reduce((n, t) => n + t.weight, 0);

/** The smallest function around the middle of the place, when it is short enough to be shown completely. */
function wholeFunction(ctx: SlotContext, { path, from, to }: Place): Span {
  const middle = (from + to) / 2;
  const [enclosing] = (ext(ctx.scope.entry.ix).symbolsByPath.get(path) ?? [])
    .filter((s) => s.startLine <= middle && s.endLine >= middle && s.endLine - s.startLine < WHOLE_FUNCTION_LINES)
    .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));
  return enclosing ? { path, from: Math.min(from, enclosing.startLine), to: Math.max(to, enclosing.endLine) } : { path, from, to };
}

/** How much a way in has to do with the question. */
export function doorScore(terms: Term[]): (door: Door) => number {
  return (door) => {
    const text = [door.label, door.literal, door.area, ...door.usedBy.map((u) => u.label), ...door.effects.map((e) => e.target ?? '')].join(' ').toLowerCase();
    return sum(terms.filter((t) => text.includes(t.text)));
  };
}
