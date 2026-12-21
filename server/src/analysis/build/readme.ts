/**
 * What the author wrote about a file or a folder, word for word and with the line it stands on.
 *
 * A file speaks through its opening comment or docstring, a page through its title, a notebook through its first
 * heading. A folder speaks through its README, else through the opening comment of its __init__ or index file, else
 * through the file that starts it. A function or class speaks through the comment above it or its docstring.
 * Nothing is written on the author's behalf: no words, no quote.
 */
import type { SourceRef, SymbolInfo } from '@codeatlas/shared';
import { readmeDescription, sentences } from '../readers/author-text.js';
import { plainInline, readBlocks } from '../readers/markdown.js';
import { readNotebook } from '../readers/notebook.js';
import type { BuildContext, UnitInfo } from './context.js';
import { basename, dirname, segments } from './util.js';

interface AuthorWords {
  text: string;
  path: string;
  line: number;
  endLine: number;
}

const README = /^readme(\.(md|markdown|rst|txt|adoc))?$/i;
const INDEX_FILE = /^(__init__\.py|index\.[mc]?[jt]sx?|mod\.rs|main\.go)$/;
/** comments for tools and legal notices stand where a description would; they describe nothing */
const NOT_A_NOTE = /^(eslint|@|copyright|\(c\)|©|licen[sc]e|spdx|use strict|global |prettier|ts-|istanbul|vim:|-\*-|coding[:=]|!|#|<|[-=*_~]{4})/i;
const SHORT = 50;
const LONG = 240;

/** Root README preferred, else the shallowest README in the snapshot. */
export function findReadme(ctx: BuildContext): string | null {
  const candidates = [...ctx.files.values()]
    .filter((f) => f.inv.status !== 'excluded' && README.test(basename(f.inv.path)) && f.content !== null)
    .map((f) => f.inv.path)
    .sort((a, b) => segments(a).length - segments(b).length || a.localeCompare(b));
  return candidates[0] ?? null;
}

/** a sentence of prose, as opposed to the first item of a list or a line of code */
const isProse = (s: string): boolean => /^[\p{Lu}\p{Lo}]/u.test(s) && /[.!?。！？]$/.test(s) && !/\w\(|\s[-–]\s/.test(s);

/** The first sentence; a very short one together with the next. Never cut inside a sentence. */
function openingSentence(text: string): string | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  const [first, second] = sentences(flat);
  if (!first || first.endsWith('…') || first.split('(').length !== first.split(')').length) return null;
  const both = second && first.length < SHORT && isProse(second) ? flat.slice(0, flat.indexOf(second, first.length) + second.length) : first;
  return both.length <= LONG ? both : first;
}

const LINE_MARKS = /^\s*(?:\/\*\*?|\*\/|\*|\/\/[/!]?|#+!?|--|<!--|[rRuUbBfF]{0,2}("""|'''))\s?/;
const plainLine = (line: string): string => line.replace(LINE_MARKS, '').replace(/\*\/\s*$|-->\s*$|("""|''')\s*$/, '').trim();

const range = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, i) => from + i);
const bare = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Where the sentence stands in the file; null when its words are not found there in this order.
 * `around` (a 0-based line) looks above that line first, the nearest place first, then below it.
 */
function locate(lines: string[], text: string, around?: number): { line: number; endLine: number } | null {
  const start = text.slice(0, 24);
  const places = around === undefined ? range(0, 80) : [...range(Math.max(0, around - 40), around).reverse(), ...range(around, around + 20)];
  for (const i of places.filter((n) => n < lines.length)) {
    const first = plainLine(lines[i]);
    if (!first || !(first.includes(start) || (first.length < start.length && text.startsWith(first)))) continue;
    let joined = '';
    for (let j = i; j < Math.min(lines.length, i + 12); j++) {
      joined = `${joined} ${plainLine(lines[j])}`.replace(/\s+/g, ' ');
      if (joined.includes(text)) return { line: i + 1, endLine: j + 1 };
    }
  }
  return null;
}

/** The author's opening words in one file. */
export function fileWords(ctx: BuildContext, path: string): AuthorWords | null {
  const f = ctx.files.get(path);
  if (!f?.content) return null;
  if (f.inv.fileClass === 'notebook') {
    const nb = readNotebook(f.content);
    return nb?.title && nb.titleLine ? { text: nb.title, path, line: nb.titleLine, endLine: nb.titleLine } : null;
  }
  const doc = f.parsed?.moduleDoc?.trim();
  if (!doc || NOT_A_NOTE.test(doc)) return null;
  const text = openingSentence(doc);
  // the title of a page that only repeats the project's name says nothing about the file
  const at = text && bare(text) !== bare(ctx.projectName) ? locate(f.content.split(/\r?\n/), text) : null;
  return text && at ? { text, path, ...at } : null;
}

/** The comment above a function or class, or its docstring. */
function symbolWords(lines: string[], s: SymbolInfo): AuthorWords | null {
  const text = s.doc && !NOT_A_NOTE.test(s.doc.trim()) ? openingSentence(s.doc) : null;
  const at = text ? locate(lines, text, s.startLine - 1) : null;
  return text && at ? { text, path: s.path, ...at } : null;
}

function readmeWords(ctx: BuildContext, dir: string): AuthorWords | null {
  const readme = [...ctx.files.values()].find((f) => dirname(f.inv.path) === dir && README.test(basename(f.inv.path)) && f.content);
  if (!readme) return null;
  const path = readme.inv.path;
  const blocks = readBlocks(readme.content!);
  const about = readmeDescription(blocks, [basename(dir)]);
  if (about) return { text: about.text, path, line: about.line, endLine: about.line };
  const paragraph = blocks.find((b) => b.kind === 'paragraph');
  const text = paragraph ? openingSentence(plainInline(paragraph.raw)) : null;
  return paragraph && text && !/[:：]$/.test(text) ? { text, path, line: paragraph.line, endLine: paragraph.endLine } : null;
}

/** The author's words about a folder. The README of the whole project is about the project, not about one folder. */
function folderWords(ctx: BuildContext, dir: string): AuthorWords | null {
  if (!dir) return null;
  const index = [...ctx.files.keys()].filter((p) => dirname(p) === dir && INDEX_FILE.test(basename(p)));
  return readmeWords(ctx, dir) ?? index.map((p) => fileWords(ctx, p)).find(Boolean) ?? null;
}

function wordsRef(ctx: BuildContext, w: AuthorWords): SourceRef {
  return ctx.ref(w.path, w.line, w.endLine, README.test(basename(w.path)) ? { kind: 'doc' } : undefined);
}

/** Store the author's words on the nodes of parts, folders, files and functions (node.documented). */
export function attachDocumentation(ctx: BuildContext): void {
  const set = (id: string, words: AuthorWords | null) => {
    const node = ctx.nodes.get(id);
    if (node && words) node.documented = { text: words.text, ref: wordsRef(ctx, words) };
  };
  set(ctx.sysId, readmeWords(ctx, ''));
  for (const u of ctx.units) {
    const own = codeFolders(ctx, u.root).map((d) => folderWords(ctx, d)).find(Boolean) ?? null;
    // a folder of separate programs or notebooks has no file that speaks for all of them
    set(u.id, own ?? (u.kind === 'notebook' ? null : startedFileWords(ctx, u)));
  }
  for (const n of ctx.nodes.values()) {
    if (n.level === 'A2' && n.kind === 'component' && n.id !== 'comp:#schema') set(n.id, folderWords(ctx, n.id.slice('comp:'.length).replace(/^\.$/, '')));
    else if (n.level === 'A3') set(n.id, fileWords(ctx, n.files[0]));
  }
  for (const [path, symbols] of ctx.symbolsByFile) {
    const lines = ctx.files.get(path)?.content?.split(/\r?\n/) ?? [];
    for (const s of symbols) set(s.id, symbolWords(lines, s));
  }
}

/** the folder itself and, when it only wraps one other folder, that one ("backend" and "backend/app") */
function codeFolders(ctx: BuildContext, root: string): string[] {
  const out = [root];
  const code = [...ctx.files.values()].filter((f) => f.inv.fileClass === 'source').map((f) => f.inv.path);
  for (let dir = root; dir && out.length < 4; ) {
    const next = new Set(code.filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1).split('/')).map((s) => (s.length > 1 ? s[0] : '')));
    if (next.size !== 1 || next.has('')) break;
    dir = `${dir}/${[...next][0]}`;
    out.push(dir);
  }
  return out;
}

/** words of the file that starts the part: named by a start command, or the only one that can be started */
function startedFileWords(ctx: BuildContext, unit: UnitInfo): AuthorWords | null {
  const files = ctx.nodes.get(unit.id)!.files.filter((p) => ctx.files.get(p)?.inv.fileClass === 'source');
  const named = files.filter((p) => unit.startedBy.some((s) => s.text.replace(/\\/g, '/').includes(p)));
  const starting = files.filter((p) => ctx.parsedByPath.get(p)?.isMainModule || unit.proof.some((x) => x.path === p));
  const candidates = named.length ? named : starting.length === 1 ? starting : [];
  return candidates.map((p) => fileWords(ctx, p)).find(Boolean) ?? null;
}
