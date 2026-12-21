/**
 * Settings that choose between ways to work: `if settings.cache_backend == "redis":`. What only such a branch creates
 * is used only when the setting has that value, so it must not be shown as something the app always does. The `else` of
 * `if settings.embedder == "hash":` is such a branch too when "hash" is what the setting is by itself. A setting that is
 * off by itself and turns something on works the same way: `if settings.tracing:`.
 */
import type { FactRef, OnlyWhen, SettingFact, SymbolInfo } from '@codeatlas/shared';
import { escapeRegExp, uniqueRefs, type FactsContext } from './context.js';
import { composeEnvironment, templateFiles } from './settings.js';

/** the lines that run only when the setting has the value */
interface Branch extends OnlyWhen {
  path: string;
  from: number;
  to: number;
}

/** a setting with a value of its own */
interface Switch extends OnlyWhen {
  readIn: string;
  /** the other value, when the code allows exactly two */
  other: string | null;
}

type Place = Pick<FactRef, 'path'> & { line: number };
/** a class that is made inside a class that is made in a branch; deeper is not followed */
const MAX_DEPTH = 3;
const CODE = /\.(py|[cm]?[jt]sx?)$/;

export class Switches {
  private readonly branches: Branch[];

  constructor(private readonly ctx: FactsContext, settings: SettingFact[]) {
    const byField = new Map<string, Switch>();
    for (const s of settings) {
      const value = isOffByItself(ctx, s) ? OFF : s.whenMissing.kind === 'value' ? s.whenMissing.value : null;
      const field = value === null ? null : fieldOf(ctx, s);
      if (field && value !== null) byField.set(field, { setting: s.name, value, readIn: s.readAt[0].path, other: otherValue(ctx, s, value) });
    }
    this.branches = byField.size ? ctx.paths.filter((p) => CODE.test(p) && ctx.isApp(p) && ctx.contents.has(p)).flatMap((path) => branchesIn(ctx, path, byField)) : [];
  }

  /** the settings that lead to these places, when every one of them is only reached through such a branch; else null */
  behind(places: FactRef[]): OnlyWhen[] | null {
    if (!this.branches.length || !places.length) return null;
    const ways = places.map((r) => (r.line ? this.waysTo({ path: r.path, line: r.line }, 0) : null));
    if (ways.some((w) => w === null)) return null;
    return [...new Map(ways.flatMap((w) => w!).map(({ setting, value, not }) => [`${setting}=${not ? '!' : ''}${value}`, { setting, value, ...(not ? { not } : {}) }])).values()].map((when) => {
      const setIn = when.not ? [] : givenIn(this.ctx, when);
      return setIn.length ? { ...when, setIn } : when;
    });
  }

  private waysTo(at: Place, depth: number): OnlyWhen[] | null {
    const branch = this.branches.find((b) => b.path === at.path && b.from <= at.line && at.line <= b.to);
    if (branch) return [branch];
    const owner = depth < MAX_DEPTH ? this.ownerOf(at) : undefined;
    const calls = owner ? this.callsOf(owner) : [];
    const ways = calls.map((c) => this.waysTo(c, depth + 1));
    return ways.length && ways.every((w) => w !== null) ? ways.flatMap((w) => w!) : null;
  }

  /** the outermost class or function around a line */
  private ownerOf({ path, line }: Place): SymbolInfo | undefined {
    return this.ctx.input.ctx.parsedByPath.get(path)?.symbols.filter((s) => s.startLine <= line && line <= s.endLine && !s.parentId).sort((a, b) => a.startLine - b.startLine)[0];
  }

  /** every place of the app that calls or creates it, by its name */
  private callsOf(owner: SymbolInfo): Place[] {
    const call = new RegExp(`(?<![\\w$])${escapeRegExp(owner.name)}\\s*\\(`);
    const definition = new RegExp(`\\b(class|def|function)\\s+${escapeRegExp(owner.name)}\\b`);
    return this.ctx.paths.flatMap((path) => {
      if (!CODE.test(path) || !this.ctx.isApp(path) || !this.ctx.contents.get(path)?.includes(owner.name)) return [];
      return this.ctx.lines(path).flatMap((text, i): Place[] => {
        const inside = path === owner.path && owner.startLine <= i + 1 && i + 1 <= owner.endLine;
        return !inside && call.test(text) && !definition.test(text) && !/^\s*(#|\/\/|\*)/.test(text) ? [{ path, line: i + 1 }] : [];
      });
    });
  }
}

/** `Literal["hash", "fastembed"]`, `z.enum(['hash', 'fastembed'])`: what is not the one is the other */
function otherValue(ctx: FactsContext, s: SettingFact, value: string): string | null {
  const at = s.readAt[0];
  const allowed = at?.line ? /(?:\bLiteral|\benum\(\s*)\[([^\]]*)\]/.exec(ctx.lines(at.path)[at.line - 1] ?? '')?.[1] : undefined;
  const values = [...(allowed ?? '').matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
  return values.length === 2 && values.includes(value) ? values.find((v) => v !== value)! : null;
}

/** Lines of settings templates and Docker setups that give the setting this value: `NAME=redis`, `NAME: ${NAME:-redis}`. */
function givenIn(ctx: FactsContext, { setting, value }: OnlyWhen): FactRef[] {
  const isIt = (written: string) => {
    const plain = (/^\$\{\w+:?-([^}]*)\}$/.exec(written.trim())?.[1] ?? written).trim().replace(/^["']|["']$/g, '');
    return value === ON ? /^(true|1|on|yes)$/i.test(plain) : plain === value;
  };
  const inTemplates = templateFiles(ctx).flatMap((path) => {
    const line = new RegExp(`^\\s*(?:export\\s+)?${escapeRegExp(setting)}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s#]*)`);
    return ctx.lines(path).flatMap((text, i): FactRef[] => (isIt(line.exec(text)?.[1] ?? '') ? [{ path, line: i + 1 }] : []));
  });
  const inCompose = ctx.manifests.filter((m) => m.ecosystem === 'compose').flatMap((m) =>
    composeEnvironment(ctx.contents.get(m.path) ?? '').flatMap((e): FactRef[] => (e.name === setting && e.value !== null && isIt(e.value) ? [{ path: m.path, line: e.line }] : [])),
  );
  return uniqueRefs([...inTemplates, ...inCompose]);
}

/** the name the code keeps the setting under: `cache_backend: str = "memory"`, `cacheBackend: process.env.CACHE ?? 'memory'` */
function fieldOf(ctx: FactsContext, s: SettingFact): string | null {
  const at = s.readAt[0];
  const text = at?.line ? (ctx.lines(at.path)[at.line - 1] ?? '') : '';
  return /^\s*(?:export\s+)?(?:const\s+|let\s+|var\s+|self\.)?([A-Za-z_$][\w$]*)\s*(?::|=(?!=))/.exec(text)?.[1] ?? null;
}

const OFF = 'off';
const ON = 'on';

/** `tracing: bool = False` in a class of settings, or `tracing: process.env.TRACING === 'true'`; the text "false" alone would count as on */
function isOffByItself(ctx: FactsContext, s: SettingFact): boolean {
  const at = s.readAt[0];
  const text = at?.line ? (ctx.lines(at.path)[at.line - 1] ?? '') : '';
  if (s.whenMissing.kind !== 'value') return ASKS_FOR_ON.test(text);
  return /^(false|0|no|off)$/i.test(s.whenMissing.value) && (/:\s*bool\b/.test(text) || ASKS_FOR_ON.test(text));
}
/** `=== 'true'`, `.lower() in ("1", "true")` */
const ASKS_FOR_ON = /(?:={2,3}|\bin\b\s*[([{])\s*["'](?:true|1|on|yes)["']/i;

/** `if settings.tracing:`, `if (config.tracing && url) {`: the lines below run only when it is on */
const IS_ON = /^\s*(?:\}\s*)?(?:if|elif|else if)\b[\s(]*([\w$.]+)\s*(?:\)|:|&&|\band\b)/;

/** `if settings.cache_backend == "redis":`, with one name compared to one text */
const COMPARES = /^\s*(?:\}\s*)?(?:if|elif|else if)\b[\s(]*([\w$.]+)\s*={2,3}\s*["'`]([^"'`]+)["'`]\s*(?:\)|:)/;

/** A branch on the value a setting has by itself is the usual way and hides nothing. */
function branchesIn(ctx: FactsContext, path: string, byField: ReadonlyMap<string, Switch>): Branch[] {
  const lines = ctx.lines(path);
  return lines.flatMap((text, i): Branch[] => {
    const compared = COMPARES.exec(text);
    const left = (compared ?? IS_ON.exec(text))?.[1];
    const wanted = compared?.[2] ?? ON;
    if (!left) return [];
    const behind = left.includes('.') ? left.slice(left.lastIndexOf('.') + 1) : fieldBehind(lines, i, left);
    const known = byField.get(behind ?? left);
    // a plain name is the setting only where it was taken from the settings, or in the file that reads it
    if (!known || (compared === null) !== (known.value === OFF) || (!behind && known.readIn !== path)) return [];
    const end = path.endsWith('.py') ? endByIndent : endByBraces;
    const to = end(lines, i);
    if (known.value !== wanted) return [{ setting: known.setting, value: wanted, path, from: i + 1, to }];
    // the usual way hides nothing, but what stands in its `else` does not run by itself
    const other = elseAfter(lines, to, path);
    if (other === null) return [];
    return [{ setting: known.setting, ...(known.other === null ? { value: wanted, not: true as const } : { value: known.other }), path, from: other + 1, to: end(lines, other) }];
  });
}

/** 0-based line of the `else` that follows directly on a branch whose last line is `to`; an `elif` asks for something else */
function elseAfter(lines: string[], to: number, path: string): number | null {
  if (path.endsWith('.py')) return /^\s*else\s*:/.test(lines[to] ?? '') ? to : null;
  if (/\}\s*else\s*(\{|$)/.test(lines[to - 1] ?? '')) return to - 1;
  return /^\s*else\s*(\{|$)/.test(lines[to] ?? '') ? to : null;
}

/** `provider = provider or settings.llm_provider` above the branch: "llm_provider" */
function fieldBehind(lines: string[], before: number, name: string): string | undefined {
  const given = new RegExp(`^\\s*(?:const |let )?${escapeRegExp(name)}\\s*=(?!=).*?\\.([A-Za-z_$][\\w$]*)\\s*;?\\s*$`);
  for (let i = before - 1; i >= 0; i--) {
    const field = given.exec(lines[i])?.[1];
    if (field) return field;
  }
  return undefined;
}

function endByIndent(lines: string[], at: number): number {
  const depth = (l: string) => l.length - l.trimStart().length;
  let to = at + 1;
  while (to < lines.length && (!lines[to].trim() || depth(lines[to]) > depth(lines[at]))) to++;
  return to;
}

/** 1-based last line of a branch: where its brace closes, also when `} else {` opens the next one on the same line */
function endByBraces(lines: string[], at: number): number {
  let open = 0;
  for (let i = at; i < lines.length; i++) {
    const text = i === at ? lines[i].replace(/^\s*\}/, '') : lines[i];
    for (const c of text) {
      if (c === '{') open++;
      else if (c === '}' && --open === 0) return i + 1;
    }
    // without a brace the branch is one statement, on this line or the next
    if (open <= 0) return i === at && !/[;}]\s*$/.test(text) ? at + 2 : i + 1;
  }
  return lines.length;
}
