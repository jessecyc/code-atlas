/** The few lines of a file that belong to one step, ready to show: numbered, without the indentation they share. */
import type { FactRef } from '@codeatlas/shared';

export interface ExcerptLine {
  /** line in the file; in a notebook, line in its cell */
  n: number;
  text: string;
  /** the line the step is about */
  marked: boolean;
}
export interface Excerpt {
  lines: ExcerptLine[];
  /** lines of the same function that are not shown */
  rest: number;
}

/** lines shown before and after a single line */
const AROUND = 3;
/** lines shown of a function */
const FUNCTION_LINES = 14;

const isNotebook = (path: string): boolean => path.endsWith('.ipynb');

/** A line of a notebook file is a piece of JSON text: `"x = 1\n",`. Null for lines that are not part of a cell. */
function notebookLine(raw: string): string | null {
  const text = /^\s*("(?:[^"\\]|\\.)*"),?\s*$/.exec(raw)?.[1];
  return text ? (JSON.parse(text) as string).replace(/\n$/, '') : null;
}

/** Lines around `at` that belong to the same notebook cell. */
function cellLines(raw: string[], from: number, at: number, to: number): { first: number; texts: string[] } {
  const read = (n: number) => notebookLine(raw[n - 1] ?? '');
  let first = at;
  let last = at;
  while (first > from && read(first - 1) !== null) first--;
  while (last < to && read(last + 1) !== null) last++;
  const texts: string[] = [];
  for (let n = first; n <= last; n++) texts.push(read(n) ?? '');
  return { first, texts };
}

function withoutSharedIndent(lines: string[]): string[] {
  const indents = lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length);
  const shared = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(Math.min(shared, /^[ \t]*/.exec(l)![0].length)));
}

/** Null when the place is a whole file or the file does not have that line. */
export function excerptOf(content: string, { path, line, endLine, cellLine }: FactRef): Excerpt | null {
  const raw = content.split(/\r?\n/);
  if (!line || line > raw.length) return null;
  const isFunction = endLine !== undefined && endLine > line;
  const from = isFunction ? line : Math.max(1, line - AROUND);
  const to = Math.min(raw.length, isFunction ? Math.min(endLine, line + FUNCTION_LINES - 1) : line + AROUND);
  const inCell = isNotebook(path) ? cellLines(raw, from, line, to) : null;
  if (inCell && notebookLine(raw[line - 1]) === null) return null;
  const first = inCell?.first ?? from;
  const texts = withoutSharedIndent(inCell?.texts ?? raw.slice(from - 1, to));
  const offset = inCell && cellLine ? cellLine - line : 0;
  return {
    lines: texts.map((text, i) => ({ n: first + i + offset, text, marked: first + i === line })),
    rest: isFunction ? Math.max(0, endLine - (first + texts.length - 1)) : 0,
  };
}
