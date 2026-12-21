/**
 * Values as the source writes them.
 *
 * An address, an HTTP method, a status code or a command is often put together in several places:
 * `postJson(api.project(id), body)` -> `sendJson('POST', path, ...)` -> `fetch(path, { method })`. Each parser keeps
 * the expressions that matter in the small form below; once all files are read, ValueReader follows them through
 * imports, constants, parameters and return values. Only literals are ever read: nothing is executed, and a value
 * that is decided while the program runs stays a gap.
 */
import type { SymbolInfo } from '@codeatlas/shared';
import { dirname, joinPath } from './common.js';
import type { FileLink } from './linkTypes.js';

export type TextPart = string | { src: string; val: Val };

export type Val =
  | { k: 'text'; parts: TextPart[] }
  | { k: 'number'; value: number }
  /** parameter of the enclosing named function; `path` are the properties read from it */
  | { k: 'param'; index: number; name: string; path: string[]; fallback?: Val }
  /** constant of this file or an imported name, with the properties read from it */
  | { k: 'name'; path: string[] }
  | { k: 'call'; callee: string; args: Val[]; named?: Record<string, Val> }
  | { k: 'object'; props: Record<string, Val>; rest: Val[] }
  | { k: 'list'; items: Val[] }
  /** `a || b`: the first one that has a value; `c ? a : b`: one of them, decided while running */
  | { k: 'either'; options: Val[]; decided: 'first' | 'running' }
  /** folder of this file, `up` levels higher */
  | { k: 'here'; up: number }
  | { k: 'none' }
  | { k: 'unknown' };

export const UNKNOWN: Val = { k: 'unknown' };
export const NONE: Val = { k: 'none' };

export function textVal(text: string): Val {
  return { k: 'text', parts: [text] };
}

/** Where a value is read: the file and function it is written in, and what the parameters stand for (null: not known). */
export interface Place {
  file: FileLink;
  scope: SymbolInfo | null;
  args: Bound[] | null;
  named: Record<string, Bound> | null;
}
export interface Bound {
  val: Val;
  at: Place;
}

export interface Rendered {
  /** gaps are kept as written: `${expr}` in JavaScript, `{expr}` in Python */
  text: string;
  /** some part of the text is literal */
  literal: boolean;
  /** no gaps */
  whole: boolean;
  /** text in front of the first gap that is filled by a parameter of the function it was read in; null without one */
  beforeParam: string | null;
  /** starts at a folder of the project (`path.join(__dirname, 'x')`), so it is a project path */
  fromProject: boolean;
}

export interface NameResolver {
  /** value of a constant, also through imports */
  constant(at: Place, path: string[]): { val: Val; rest: string[]; at: Place } | null;
  /** what a project function returns */
  result(at: Place, callee: string): { val: Val; file: FileLink; scope: SymbolInfo } | null;
}

const MAX_DEPTH = 16;
/** Calls that hand their argument on unchanged as far as a literal is concerned. */
const TRANSPARENT_CALL = /^(String|str|encodeURI|encodeURIComponent|quote|urllib\.parse\.quote|os\.fspath|shutil\.which)$/;

export function openPlace(file: FileLink, scope: SymbolInfo | null): Place {
  return { file, scope, args: null, named: null };
}

export class ValueReader {
  /** `gap` replaces the parts that are filled in while running; by default they are kept as written */
  constructor(
    private readonly names: NameResolver,
    private readonly gap: string | null = null,
  ) {}

  /** The same reader with another mark for the parts that are filled in while running. */
  withGap(gap: string): ValueReader {
    return new ValueReader(this.names, gap);
  }

  /** Follow parameters, constants and project functions until a plain value is reached. */
  resolve(val: Val, at: Place, depth = 0): Bound {
    if (depth > MAX_DEPTH) return { val: UNKNOWN, at };
    if (val.k === 'param') return this.resolveParam(val, at, depth);
    if (val.k === 'name') {
      const c = this.names.constant(at, val.path);
      return c ? this.members({ val: c.val, at: c.at }, c.rest, depth + 1) : { val: UNKNOWN, at };
    }
    if (val.k === 'call') {
      const r = this.names.result(at, val.callee);
      if (r) {
        const inner: Place = { file: r.file, scope: r.scope, args: val.args.map((a) => ({ val: a, at })), named: mapValues(val.named, (v) => ({ val: v, at })) };
        return this.resolve(r.val, inner, depth + 1);
      }
      if (TRANSPARENT_CALL.test(val.callee) && val.args.length) {
        const inner = this.resolve(val.args[0], at, depth + 1);
        return this.render(inner.val, inner.at, depth + 1)?.whole ? inner : { val: UNKNOWN, at };
      }
      return { val: UNKNOWN, at };
    }
    return { val, at };
  }

  private resolveParam(val: Val & { k: 'param' }, at: Place, depth: number): Bound {
    if (!at.args) return { val, at };
    const given = at.named?.[val.name] ?? at.args[val.index];
    const start = given ?? (val.path.length ? { val: NONE, at } : null);
    if (start) {
      const r = this.members(start, val.path, depth + 1);
      if (r.val.k !== 'none') return r;
    }
    return val.fallback ? this.resolve(val.fallback, at, depth + 1) : { val: NONE, at };
  }

  private members(from: Bound, path: string[], depth: number): Bound {
    let cur = this.resolve(from.val, from.at, depth);
    for (const key of path) cur = this.member(cur, key, depth + 1);
    return cur;
  }

  private member(of: Bound, key: string, depth: number): Bound {
    const { val, at } = of;
    if (depth > MAX_DEPTH) return { val: UNKNOWN, at };
    if (val.k === 'none') return of;
    if (val.k === 'param') return { val: { k: 'param', index: val.index, name: val.name, path: [...val.path, key] }, at };
    if (val.k === 'either') return { val: { ...val, options: val.options.map((o) => this.memberVal(o, at, key, depth)) }, at };
    if (val.k !== 'object') return { val: UNKNOWN, at };
    if (key in val.props) return this.resolve(val.props[key], at, depth + 1);
    for (const r of [...val.rest].reverse()) {
      const hit = this.member(this.resolve(r, at, depth + 1), key, depth + 1);
      if (hit.val.k !== 'none') return hit;
    }
    return { val: NONE, at };
  }

  /** Member of one option of an either-value; only literal results can be kept in place. */
  private memberVal(option: Val, at: Place, key: string, depth: number): Val {
    const r = this.member(this.resolve(option, at, depth + 1), key, depth + 1);
    if (r.val.k === 'none' || (r.val.k === 'param' && r.at === at)) return r.val;
    const text = this.render(r.val, r.at, depth + 1);
    return text?.whole ? textVal(text.text) : UNKNOWN;
  }

  /** The possible values when it is decided while running which one is used (`cond ? a : b`), else the value itself. */
  options(val: Val, at: Place): Bound[] {
    const r = this.resolve(val, at);
    if (r.val.k !== 'either' || r.val.decided !== 'running') return [r];
    return r.val.options.flatMap((o) => this.options(o, r.at)).filter((b) => b.val.k !== 'none');
  }

  /** Text of a value with gaps where something is filled in while running; null when it is not text at all. */
  render(val: Val, at: Place, depth = 0): Rendered | null {
    if (depth > MAX_DEPTH) return null;
    const r = this.resolve(val, at, depth);
    switch (r.val.k) {
      case 'text':
        return this.renderParts(r.val.parts, r.at, depth);
      case 'number':
        return { text: String(r.val.value), literal: true, whole: true, beforeParam: null, fromProject: false };
      case 'here': {
        let dir = dirname(r.at.file.path);
        for (let i = 0; i < r.val.up; i++) dir = dirname(dir);
        return { text: dir, literal: true, whole: true, beforeParam: null, fromProject: true };
      }
      case 'either': {
        if (r.val.decided === 'running') return null;
        for (const o of r.val.options) {
          const t = this.render(o, r.at, depth + 1);
          if (t?.literal) return t;
        }
        return null;
      }
      default:
        return null;
    }
  }

  private renderParts(parts: TextPart[], at: Place, depth: number): Rendered {
    const out: Rendered = { text: '', literal: false, whole: true, beforeParam: null, fromProject: false };
    const js = at.file.lang === 'js';
    parts.forEach((p, i) => {
      if (typeof p === 'string') {
        out.text += p;
        out.literal ||= p.length > 0;
        return;
      }
      const inner = this.resolve(p.val, at, depth + 1);
      const t = this.render(inner.val, inner.at, depth + 1);
      if (t && (t.literal || t.beforeParam !== null)) {
        if (t.beforeParam !== null && out.beforeParam === null) out.beforeParam = out.text + t.beforeParam;
        if (i === 0 || out.text === '') out.fromProject ||= t.fromProject;
        out.text += t.text;
        out.literal ||= t.literal;
        out.whole &&= t.whole;
        return;
      }
      if (inner.val.k === 'either' && this.isOptionalQuery(inner, depth)) return;
      if (inner.val.k === 'param' && out.beforeParam === null) out.beforeParam = out.text;
      out.text += this.gap ?? (js ? `\${${p.src}}` : `{${p.src}}`);
      out.whole = false;
    });
    if (out.fromProject) out.text = joinPath(out.text) ?? out.text;
    return out;
  }

  /** `${force ? '?force=1' : ''}`: an optional query does not change which address is asked. */
  private isOptionalQuery(of: Bound, depth: number): boolean {
    if (of.val.k !== 'either' || of.val.options.length !== 2) return false;
    const texts = of.val.options.map((o) => this.render(o, of.at, depth + 1)?.text ?? null);
    return texts.includes('') && texts.some((t) => t !== null && /^[?&]/.test(t));
  }

  /** Complete literal text of a value; null when any part of it, or which one is used, is decided while running. */
  text(val: Val, at: Place): string | null {
    const r = this.resolve(val, at);
    if (r.val.k === 'either') {
      if (r.val.decided === 'running') return null;
      for (const o of r.val.options) {
        const inner = this.resolve(o, r.at);
        if (inner.val.k === 'none') continue;
        return this.text(inner.val, inner.at) || null;
      }
      return null;
    }
    const t = this.render(r.val, r.at);
    return t?.whole ? t.text : null;
  }

  number(val: Val, at: Place): number | null {
    const r = this.resolve(val, at);
    return r.val.k === 'number' ? r.val.value : null;
  }

  property(val: Val, key: string, at: Place): Bound {
    return this.member(this.resolve(val, at), key, 0);
  }
}

function mapValues<A, B>(o: Record<string, A> | undefined, fn: (v: A) => B): Record<string, B> | null {
  return o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fn(v)])) : null;
}
