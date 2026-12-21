/**
 * Follows a value written in the code to the call it ends up in: a web address to the request that uses it
 * (hosts.ts), a file path to the call that starts it as a program (edges.ts).
 *
 * The value is followed when it stands between the brackets of the call, or when it gets a name and that name is
 * handed to the call: in the same function, in the same file, in a file that imports it, and through functions of
 * the project that pass their parameter on. Anything else is not followed, so "reaches" is never a guess.
 */
import type { ParsedCall, ParsedFile } from '@codeatlas/shared';
import type { BuildContext, Proof } from './context.js';

const MAX_ARGS = 4000;
const MAX_HOPS = 4;
/** lines between the start of a call and a value inside its brackets */
const MAX_CALL_LINES = 30;

const escapeName = (name: string): string => name.replace(/\$/g, '\\$');
const word = (name: string): RegExp => new RegExp(`(?<![\\w$])${escapeName(name)}(?![\\w$])`);
const propertyOf = (name: string): RegExp => new RegExp(`\\.${escapeName(name)}(?![\\w$])`);

/** Text of one file with what is needed to look inside its calls. */
export class CodeText {
  readonly lines: string[];
  private readonly starts: number[] = [0];

  constructor(readonly parsed: ParsedFile, readonly text: string) {
    this.lines = text.split('\n');
    for (const l of this.lines) this.starts.push(this.starts[this.starts.length - 1] + l.length + 1);
  }

  offset(line: number, column = 0): number {
    return this.starts[line - 1] + column;
  }

  /** start and end of the text between the brackets of a call */
  argsOf(call: ParsedCall): { from: number; to: number } | null {
    const name = call.callee.split('.').pop()!.replace(/[^\w$]/g, '');
    if (!name || call.line < 1 || call.line > this.lines.length) return null;
    const open = new RegExp(`\\b${escapeName(name)}\\s*(?:<[^()]*>)?\\s*(?:\\?\\.)?\\(`, 'g');
    open.lastIndex = this.offset(call.line);
    const m = open.exec(this.text);
    if (!m || m.index > this.offset(Math.min(this.lines.length, call.line + 4))) return null;
    const from = m.index + m[0].length;
    return { from, to: closingBracket(this.text, from) };
  }

  /** right-hand side of `name = ...`, also as the default of a parameter */
  valueOf(name: string): string | null {
    return new RegExp(`(?<![\\w$.])${escapeName(name)}\\s*(?::\\s*[\\w$.]+\\s*)?=\\s*(?![=>])([^\\n]+)`).exec(this.text)?.[1] ?? null;
  }
}

/** offset of the bracket that closes the one before `from`; strings are skipped */
function closingBracket(text: string, from: number): number {
  const end = Math.min(text.length, from + MAX_ARGS);
  let depth = 1;
  let quote: string | null = null;
  for (let i = from; i < end; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch) && --depth === 0) return i;
  }
  return end;
}

/** the column lies inside a string on this line (so not in a comment) */
export function insideString(line: string, column: number, hashComments: boolean): boolean {
  let quote: string | null = null;
  for (let i = 0; i < column; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (hashComments ? ch === '#' : ch === '/' && line[i + 1] === '/') return false;
  }
  return quote !== null;
}

/**
 * The code of a notebook with every line where it is in the file: lines outside the cells' source are emptied, and
 * the quotes JSON escapes (`\"`) become plain ones of the same length.
 */
function notebookCode(content: string): string {
  let inSource = false;
  return content
    .split('\n')
    .map((line) => {
      if (/^\s*"source":\s*\[/.test(line)) inSource = true;
      const kept = inSource ? line.replace(/\\"/g, " '") : '';
      if (/\]\s*,?\s*$/.test(line) && !/^\s*".*"\s*,?\s*$/.test(line)) inSource = false;
      return kept;
    })
    .join('\n');
}

/**
 * Name the text on the left gives the value to: `const FEED = `, `def load(url=`, or a property of an object
 * (`feed: `, `self.base = `), which is read as `something.feed` wherever the object goes.
 */
function assignedName(before: string): { name: string; property: boolean } | null {
  const variable = /(?:^|[\s,({])((?:self|this)\.)?([A-Za-z_$][\w$]*)\s*(?::\s*[\w$.[\]|<> ]+)?\s*=\s*(?![=>])([^{]*)$/.exec(before);
  if (variable) return { name: variable[2], property: Boolean(variable[1]) };
  const property = /(?:^|[\s,{])([A-Za-z_$][\w$]*)["']?\s*:\s*[^:?]*$/.exec(before);
  return property ? { name: property[1], property: true } : null;
}

interface Range {
  from: number;
  to: number;
}

interface TraceTarget {
  /** the call itself is what is looked for */
  isCall: (code: CodeText, call: ParsedCall) => boolean;
  /** a built-in function with this name is what is looked for ("fetch") */
  isFunction?: (name: string) => boolean;
  /** names that describe a value instead of passing it on ("href", "title") */
  ignoredNames?: RegExp;
}

export class ValueTracer {
  private readonly files = new Map<string, CodeText>();
  /** function -> one of its parameters is handed to the target */
  private readonly forwards = new Map<string, boolean>();
  /** "path|name|lines" -> line of the call it reaches (lists of links use the same name hundreds of times) */
  private readonly reached = new Map<string, number | null>();
  private readonly importers = new Map<string, string[]>();

  constructor(private readonly ctx: BuildContext, private readonly target: TraceTarget) {
    for (const p of ctx.parsedByPath.values()) for (const i of p.imports) if (i.resolvedPath) this.importers.set(i.resolvedPath, [...(this.importers.get(i.resolvedPath) ?? []), p.path]);
  }

  file(path: string): CodeText | null {
    const known = this.files.get(path);
    if (known) return known;
    const entry = this.ctx.files.get(path);
    if (!entry?.parsed || entry.content === null) return null;
    const made = new CodeText(entry.parsed, entry.inv.fileClass === 'notebook' ? notebookCode(entry.content) : entry.content);
    this.files.set(path, made);
    return made;
  }

  /** the call a value written at this place ends up in, or null */
  callFor(code: CodeText, line: number, column: number): Proof | null {
    const path = code.parsed.path;
    const at = code.offset(line, column);
    for (const call of code.parsed.calls) {
      if (call.line > line || call.line < line - MAX_CALL_LINES) continue;
      const args = code.argsOf(call);
      if (args && args.from <= at && at < args.to && this.isTarget(code, call, 0)) return { path, line: call.line };
    }
    const named = assignedName(code.lines[line - 1].slice(0, column));
    if (!named || this.target.ignoredNames?.test(named.name)) return null;
    const fn = functionAt(this.ctx, path, line);
    const here = this.callWith(code, named, fn && !named.property ? fn.range : { from: 1, to: code.lines.length });
    if (here !== null) return { path, line: here };
    return fn || named.name.length < 4 ? null : this.callInImporters(path, named);
  }

  private callInImporters(path: string, named: { name: string; property: boolean }): Proof | null {
    for (const other of this.importers.get(path) ?? []) {
      const user = this.file(other);
      const line = user ? this.callWith(user, named, { from: 1, to: user.lines.length }) : null;
      if (line !== null) return { path: other, line };
    }
    return null;
  }

  private callWith(code: CodeText, { name, property }: { name: string; property: boolean }, range: Range): number | null {
    const key = `${code.parsed.path}|${property ? '.' : ''}${name}|${range.from}-${range.to}`;
    if (!this.reached.has(key)) this.reached.set(key, this.callWithAny(code, [property ? propertyOf(name) : word(name)], range, 0));
    return this.reached.get(key)!;
  }

  private callWithAny(code: CodeText, carriers: RegExp[], range: Range, hops: number): number | null {
    const known = [...carriers];
    const names = new Set<string>();
    // `url = BASE + "/items"`: the new name carries the value too
    for (let i = range.from; i <= Math.min(range.to, code.lines.length); i++) {
      const m = /^\s*(?:export\s+)?(?:const|let|var)?\s*([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?!=)(.+)$/.exec(code.lines[i - 1]);
      if (!m || names.has(m[1]) || !known.some((k) => k.test(m[2]))) continue;
      names.add(m[1]);
      known.push(word(m[1]));
    }
    for (const call of code.parsed.calls) {
      if (call.line < range.from || call.line > range.to) continue;
      const args = code.argsOf(call);
      if (!args || !known.some((k) => k.test(code.text.slice(args.from, args.to)))) continue;
      if (this.isTarget(code, call, hops)) return call.line;
    }
    return null;
  }

  private isTarget(code: CodeText, call: ParsedCall, hops: number): boolean {
    if (this.target.isCall(code, call)) return true;
    if (hops >= MAX_HOPS) return false;
    if (call.resolvedSymbolId !== null) return this.passesOn(call.resolvedSymbolId, hops + 1);
    return /^[A-Za-z_$][\w$]*$/.test(call.callee) && this.holdsTarget(code, call.callee, hops + 1);
  }

  /** the name holds a function that is or makes the target: `upstream = fetch`, `send = options.send ?? httpsSend` */
  private holdsTarget(code: CodeText, name: string, hops: number): boolean {
    const value = hops > MAX_HOPS ? null : code.valueOf(name);
    return (value?.match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? []).some((id) => {
      if (id === name) return false;
      if (this.target.isFunction?.(id)) return true;
      const path = code.parsed.imports.find((i) => i.resolvedPath && i.names.includes(id))?.resolvedPath ?? code.parsed.path;
      const sym = (this.ctx.symbolsByFile.get(path) ?? []).find((s) => s.name === id && !s.parentId);
      const there = sym && this.file(path);
      if (!there) return false;
      if (there.parsed.calls.some((c) => c.line >= sym.startLine && c.line <= sym.endLine && this.target.isCall(there, c))) return true;
      return sym.kind !== 'function' && this.holdsTarget(there, id, hops + 1);
    });
  }

  /** the function hands one of its parameters to the target */
  private passesOn(symbolId: string, hops: number): boolean {
    const known = this.forwards.get(symbolId);
    if (known !== undefined) return known;
    this.forwards.set(symbolId, false); // a function that calls itself adds nothing
    const sym = this.ctx.symbolById.get(symbolId);
    const code = sym && this.file(sym.path);
    if (!sym || !code) return false;
    const params = parametersOf(code, sym.startLine, sym.name);
    const passes = params.length > 0 && this.callWithAny(code, params.map(word), { from: sym.startLine, to: sym.endLine }, hops) !== null;
    this.forwards.set(symbolId, passes);
    return passes;
  }
}

function parametersOf(code: CodeText, line: number, name: string): string[] {
  const start = code.offset(line);
  const open = code.text.indexOf('(', Math.max(start, code.text.indexOf(name, start)));
  if (open < 0) return [];
  const list = code.text.slice(open + 1, closingBracket(code.text, open + 1));
  return [...list.matchAll(/(?:^|,)\s*(?:\*{0,2}|\.{3}|\{\s*)([A-Za-z_$][\w$]*)/g)].map((m) => m[1]).filter((n) => n !== 'self' && n !== 'cls');
}

/** innermost function around a line */
export function functionAt(ctx: BuildContext, path: string, line: number): { id: string; range: Range } | null {
  let best: { id: string; range: Range } | null = null;
  for (const s of ctx.symbolsByFile.get(path) ?? []) {
    if (s.startLine > line || s.endLine < line || !['function', 'method', 'component', 'route-handler'].includes(s.kind)) continue;
    if (!best || s.endLine - s.startLine < best.range.to - best.range.from) best = { id: s.id, range: { from: s.startLine, to: s.endLine } };
  }
  return best;
}
