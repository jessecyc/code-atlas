/**
 * Which class a variable holds, when the code shows what decides it: after `system = build_system(req.system)` the
 * answer stands in build_system(), as `if name == "agent": return AgentSystem()`. Nothing is said when one of its
 * answers is something else than a new object of a class of the project.
 */
import type { ParsedConditional, ParsedFile, SymbolInfo } from '@codeatlas/shared';
import type { CallTarget } from './call-targets.js';
import { armCondition, opposite } from './conditions.js';
import { splitArguments } from './trace.js';
import type { KnownPick, Scope } from './types.js';

/** What is needed to know about the project. */
export interface PickSource {
  scope(scopeId: string): Scope | null;
  file(path: string): ParsedFile | undefined;
  symbol(id: string): SymbolInfo | undefined;
  classesNamed(name: string): SymbolInfo[];
  symbolsInFile(path: string): SymbolInfo[];
  params(scopeId: string): string[];
  lineText(path: string, line: number): string | undefined;
  ownerOf(path: string, line: number, fromSymbolId: null): string;
  conditionals(scopeId: string): ParsedConditional[] | null;
  resolveCall(ownerId: string, f: ParsedFile, callee: string, resolvedSymbolId: null): CallTarget;
}

/** lines a call may take until its bracket closes */
const MAX_CALL_LINES = 12;
const SIMPLE = /^(?:[A-Za-z_$][\w$.]*|(["'])[^"']*\1|[\w$.]+\[(["'])\w+\2\])$/;

export class Picks {
  private readonly known = new Map<string, KnownPick | null>();

  constructor(private readonly p: PickSource) {}

  /** `receiver`: the variable a method is called on, or the call that makes the object */
  of(scopeId: string, receiver: string, line: number): KnownPick | null {
    const key = `${scopeId}|${receiver}|${receiver.includes('(') ? line : ''}`;
    let pick = this.known.get(key);
    if (pick === undefined) this.known.set(key, (pick = this.find(scopeId, receiver, line)));
    return pick;
  }

  /**
   * The method a call runs when the class of everything before it is written down: `rt.agent.answer` with
   * `rt = build_runtime()`, which returns a Runtime, and `agent: AgentService` in that class.
   */
  methodOf(scopeId: string, callee: string, line: number): string | null {
    const names = callee.split('.');
    if (names.length < 3 || names.some((n) => !/^[A-Za-z_$][\w$]*$/.test(n))) return null;
    let cls = this.classOf(scopeId, names[0], line);
    for (const field of names.slice(1, -1)) cls = cls && this.fieldClass(cls, field);
    return (cls && this.p.symbolsInFile(cls.path).find((s) => s.parentId === cls.id && s.name === names.at(-1))?.id) ?? null;
  }

  /** `for r in self.retrievers` with `retrievers: list[Retriever]`: the class of `r` */
  elementClass(scopeId: string, name: string, line: number): SymbolInfo | null {
    const scope = this.p.scope(scopeId);
    if (!scope) return null;
    const word = name.replace(/\$/g, '\\$');
    const goesThrough = new RegExp(`\\bfor\\s+${word}\\s+in\\s+([\\w.]+)(?=\\s*(?:[:\\])}]|(?:if|for)\\b|$))|\\bfor\\s*\\(\\s*(?:const|let|var)\\s+${word}\\s+of\\s+([\\w$.]+)\\s*\\)`);
    let list: string | undefined;
    for (let n = Math.min(scope.endLine, line + MAX_CALL_LINES); n >= scope.startLine && !list; n--) list = goesThrough.exec(this.p.lineText(scope.path, n) ?? '')?.slice(1).find(Boolean);
    const [first, field, ...rest] = list?.split('.') ?? [];
    if (!first || rest.length) return null;
    const type = field === undefined ? this.writtenType(scope, first) : this.fieldType(this.classOf(scopeId, first, line), field);
    const element = /^(?:list|List|Sequence|Iterable|Collection|tuple|Tuple|set|Set)\[\s*([^\[\],]+?)\s*(?:,\s*\.\.\.)?\]$|^(?:readonly\s+)?([\w$]+)\[\]$|^(?:Readonly)?Array<([\w$]+)>$/.exec(type?.trim() ?? '')?.slice(1).find(Boolean);
    return element ? this.classNamed(scope.path, element) : null;
  }

  /** the type a parameter is written with */
  private writtenType(scope: Scope, name: string): string | undefined {
    const { signature = '' } = scope.symbol ?? {};
    const open = signature.indexOf('(') + 1;
    const close = closingBracket(signature, open);
    const inside = signature.slice(open, close < 0 ? undefined : close);
    return splitArguments(inside).flatMap((a) => new RegExp(`^${name.replace(/\$/g, '\\$')}\\??\\s*:\\s*([^=]+?)\\s*(?:=.*)?$`).exec(a)?.[1] ?? [])[0];
  }

  /** the type of a field: written with it, or with the parameter of the constructor it is given */
  private fieldType(cls: SymbolInfo | null, field: string): string | undefined {
    if (!cls) return undefined;
    const word = field.replace(/\$/g, '\\$');
    const own = new RegExp(`^\\s+(?:(?:private|protected|public|readonly)\\s+)*(?:self\\.|this\\.)?${word}\\s*(?::\\s*([^=;]+?)\\s*(?:=.*|;)?|=\\s*([A-Za-z_$][\\w$]*)\\s*;?)$`);
    for (let n = cls.startLine + 1; n <= cls.endLine; n++) {
      const [, written, given] = own.exec(this.p.lineText(cls.path, n) ?? '') ?? [];
      if (written) return written;
      const maker = given && this.p.scope(this.p.ownerOf(cls.path, n, null));
      if (maker) return this.writtenType(maker, given);
    }
    return undefined;
  }

  private classOf(scopeId: string, name: string, line: number): SymbolInfo | null {
    const scope = this.p.scope(scopeId);
    if (!scope) return null;
    if (name === 'self' || name === 'this') return this.p.symbol(scope.symbol?.parentId ?? '') ?? null;
    const written = new RegExp(`[(,]\\s*${name.replace(/\$/g, '\\$')}\\??\\s*:\\s*([^,)=]+)`).exec(scope.symbol?.signature ?? '')?.[1];
    if (written) return this.classNamed(scope.path, written);
    const classes = [...(this.of(scopeId, name, line)?.when.keys() ?? [])];
    const [only] = classes.length === 1 ? this.p.classesNamed(classes[0]) : [];
    return only ?? null;
  }

  private fieldClass(cls: SymbolInfo, field: string): SymbolInfo | null {
    const own = new RegExp(`^\\s+(?:self\\.|this\\.)?${field.replace(/\$/g, '\\$')}\\s*(?::\\s*([^=]+?)\\s*(?:=.*)?|=\\s*(?:new\\s+)?([A-Z][\\w$]*)\\(.*)$`);
    for (let n = cls.startLine + 1; n <= cls.endLine; n++) {
      const [, written, made] = own.exec(this.p.lineText(cls.path, n) ?? '') ?? [];
      if (written || made) return this.classNamed(cls.path, written ?? made);
    }
    return null;
  }

  /** `AgentService`, `"AgentService" | None`, `Optional[AgentService]`; nothing for a type that names several classes */
  private classNamed(path: string, type: string): SymbolInfo | null {
    const names = [...new Set((type.match(/[A-Za-z_$][\w$]*/g) ?? []).filter((n) => !/^(None|null|undefined|Optional|Annotated)$/.test(n)))];
    const file = this.p.file(path);
    const found = names.length === 1 && file ? this.p.symbol(this.p.resolveCall(`mod:${path}`, file, names[0], null).target ?? '') : undefined;
    return found?.kind === 'class' ? found : null;
  }

  /** everything between the brackets of a call, also when it goes on over several lines */
  argumentsAt(path: string, line: number, callee: string): string | null {
    const text = this.p.lineText(path, line) ?? '';
    const at = text.search(new RegExp(`(?<![\\w$.])${callee.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\(`));
    return this.callAt(path, line, at)?.args ?? null;
  }

  private find(scopeId: string, receiver: string, line: number): KnownPick | null {
    const scope = this.p.scope(scopeId);
    if (!scope) return null;
    const maker = /^([\w$.]+)\(\)$/.exec(receiver)?.[1];
    if (maker) return this.madeBy(scope, maker, this.argumentsAt(scope.path, line, maker) ?? undefined);
    if (!/^[A-Za-z_$][\w$]*$/.test(receiver)) return null;
    const made = this.assignment(scope, receiver);
    return made && this.madeBy(made.scope, made.callee, made.args);
  }

  /** the only assignment of a variable, in the function or in one around it, when it is a call */
  private assignment(scope: Scope, name: string): { scope: Scope; callee: string; args: string } | null {
    const outside = (at: Scope) => (at.symbol?.parentId ? this.p.scope(at.symbol.parentId) : at.isModule ? null : this.p.scope(`mod:${at.path}`));
    for (let at: Scope | null = scope; at; at = outside(at)) {
      if (at.symbol?.kind === 'class') continue;
      // `global cache`: any function of the file can give it another value
      if (at.isModule && this.isGlobal(at, name)) return null;
      if (this.p.params(at.id).includes(name)) return null;
      const assigned = new RegExp(`(?:^|[\\s;(])${name.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=(?![=>])\\s*`);
      const found: { line: number; end: number }[] = [];
      for (let n = at.startLine; n <= at.endLine; n++) {
        const m = assigned.exec(this.p.lineText(at.path, n) ?? '');
        if (m && this.p.ownerOf(at.path, n, null) === at.id) found.push({ line: n, end: m.index + m[0].length });
      }
      if (found.length > 1) return null;
      if (!found.length) continue;
      const call = this.callAt(at.path, found[0].line, found[0].end);
      return call && /^\s*;?\s*((#|\/\/).*)?$/.test(call.after) ? { scope: at, callee: call.callee, args: call.args } : null;
    }
    return null;
  }

  private isGlobal(file: Scope, name: string): boolean {
    const declared = new RegExp(`^\\s+global\\s[^#]*\\b${name.replace(/\$/g, '\\$')}(?![\\w$])`);
    for (let n = file.startLine; n <= file.endLine; n++) if (declared.test(this.p.lineText(file.path, n) ?? '')) return true;
    return false;
  }

  private callAt(path: string, line: number, from: number): { callee: string; args: string; after: string } | null {
    if (from < 0) return null;
    let text = (this.p.lineText(path, line) ?? '').slice(from);
    const head = /^(?:await\s+)?(?:new\s+)?([\w$.]+)\(/.exec(text);
    if (!head) return null;
    for (let n = 1; n <= MAX_CALL_LINES; n++) {
      const end = closingBracket(text, head[0].length);
      if (end >= 0) return { callee: head[1], args: text.slice(head[0].length, end).replace(/\s+/g, ' '), after: text.slice(end + 1) };
      text += `\n${this.p.lineText(path, line + n) ?? ''}`;
    }
    return null;
  }

  private madeBy(scope: Scope, callee: string, args: string | undefined): KnownPick | null {
    const file = this.p.file(scope.path);
    const target = file && this.p.symbol(this.p.resolveCall(scope.id, file, callee, null).target ?? '');
    if (!target || args === undefined) return null;
    if (target.kind === 'class') return { by: target.name, when: new Map([[target.name, '']]) };
    const answers = this.answersOf(target);
    if (!answers) return null;
    const { put, isSaid } = this.argumentsFor(target, args);
    const when = new Map<string, string>();
    for (const { cls, conditions } of answers) {
      const text = put(conditions.join(' and '));
      if (isNever(text)) continue;
      const other = when.get(cls);
      when.set(cls, other ? `${other} or ${text}` : text);
    }
    const texts = [...when.values()].filter(Boolean);
    const [subject, ...others] = [...new Set(texts.map((t) => /^(?:not \()?([\w$.]+(?:\[["']\w+["']\])?)(?=\s|\)|$)/.exec(t)?.[1]))];
    return when.size ? { by: subject && !others.length && texts.every(isSaid) ? subject : `${callee}()`, when } : null;
  }

  /** the classes a function returns, each with what has to be true for it; null when it can return something else */
  private answersOf(fn: SymbolInfo): { cls: string; conditions: string[] }[] | null {
    const file = this.p.file(fn.path)!;
    const out: { cls: string; conditions: string[] }[] = [];
    for (let line = fn.startLine; line <= fn.endLine; line++) {
      const value = /(?:^|[\s;{:)])return\b\s*(.*)$/.exec(this.p.lineText(fn.path, line) ?? '')?.[1];
      if (value === undefined || this.p.ownerOf(fn.path, line, null) !== fn.id) continue;
      if (/^(None|null|undefined)?\s*;?\s*(\}|#.*|\/\/.*)?$/.test(value)) continue;
      const name = /^(?:await\s+)?(?:new\s+)?([A-Z][\w$]*)\(/.exec(value)?.[1];
      const cls = name ? this.p.symbol(this.p.resolveCall(fn.id, file, name, null).target ?? '') : undefined;
      const conditions = cls?.kind === 'class' ? this.conditionsAt(fn, line) : null;
      if (!conditions) return null;
      out.push({ cls: cls!.name, conditions });
    }
    return out.length ? out : null;
  }

  private conditionsAt(fn: SymbolInfo, line: number): string[] | null {
    const checks = (this.p.conditionals(fn.id) ?? []).filter((c) => c.kind !== 'ternary' && c.kind !== 'logical').sort((a, b) => a.line - b.line);
    const armsAt = (c: ParsedConditional) => c.arms.flatMap((a, i) => (line >= a.startLine && line <= a.endLine ? [i] : []));
    const around = checks.filter((c) => armsAt(c).length);
    if (around.some((c) => armsAt(c).length > 1)) return null;
    if (around.length) return around.map((c) => armCondition(c, armsAt(c)[0]));
    // behind `if ...: return ...` only the other case is left
    const left = checks.filter((c) => c.line < line).flatMap((c) => c.arms.flatMap((a, i) => (a.exits === 'return' || a.exits === 'throw' ? [armCondition(c, i)] : [])));
    return left.length ? [opposite(left)] : [];
  }

  /** writes what the caller hands over in the place of the parameters: `name == "agent"` -> `req.system == "agent"` */
  private argumentsFor(fn: SymbolInfo, args: string): { put: (condition: string) => string; isSaid: (condition: string) => boolean } {
    const params = this.p.params(fn.id);
    const body = Array.from({ length: fn.endLine - fn.startLine }, (_, i) => this.p.lineText(fn.path, fn.startLine + 1 + i) ?? '').join('\n');
    const given = new Map<string, string>();
    splitArguments(args).forEach((arg, i) => {
      const [, name, value] = /^([A-Za-z_]\w*)\s*=(?!=)\s*(.+)$/s.exec(arg) ?? [undefined, params[i], arg];
      const isSet = name !== undefined && new RegExp(`(?:^|\\n)\\s*${name}\\s*(?::[^=\\n]+)?=(?!=)`).test(body);
      if (name && value && SIMPLE.test(value) && !isSet) given.set(name, value);
    });
    const word = (name: string) => new RegExp(`(?<![\\w$."'])${name}(?![\\w$"'])`, 'g');
    const own = params.filter((x) => !given.has(x));
    return {
      put: (condition) => [...given].reduce((text, [name, value]) => text.replace(word(name), () => value), condition),
      isSaid: (condition) => !own.some((name) => word(name).test(condition)),
    };
  }
}

/** `"files" == "log"`: both sides are written down and differ */
function isNever(condition: string): boolean {
  const [, , left, operator, , right] = /^(["'])([^"']*)\1\s*([!=]==?)\s*(["'])([^"']*)\4$/.exec(condition) ?? [];
  return operator !== undefined && (left === right) === operator.startsWith('!');
}

/** position of the bracket that closes the one before `from`; -1 when the text ends before */
function closingBracket(text: string, from: number): number {
  let depth = 1;
  let quote: string | null = null;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch) && --depth === 0) return i;
  }
  return -1;
}
