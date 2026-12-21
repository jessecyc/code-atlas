/**
 * Follows a value through constants, imports, simple helpers and function arguments, in JavaScript and Python
 * alike, and returns the texts it can have. It never runs anything: it only reads the expressions of extract/ir.ts.
 *
 * In a returned text, `*` stands for a piece that is decided while the app runs, `<NAME>` for the value of a
 * setting, and PROJECT for the project folder. An empty answer means "cannot be told".
 * Every question is bounded (depth, number of answers, number of steps), so the answer does not depend on speed. What
 * a bound or an unknown way leaves out is told with the answer (`Followed.open`), so that a list can say so.
 */
import { UNKNOWN, type CallIr, type Expr, type ModuleIr } from './extract/ir.js';

export const PROJECT = '\0';

const MAX_DEPTH = 18;
const MAX_VALUES = 48;
/** words of a command: the program, what it does and what with */
const MAX_WORDS = 8;
const MAX_STEPS = 4_000;
const MAX_CALLS_LOOKED_AT = 200;
const MAX_CALL_SITES = 60;
/** files a name is handed on through before it is used */
const MAX_HOPS = 5;
const SELF = /^(this|self|cls)$/;

/** an expression together with where it stands */
interface At {
  e: Expr | { k: 'module' };
  m: ModuleIr;
  scope: number | null;
  /** arguments of the call that led here */
  args: Args | null;
  depth: number;
}
interface Args {
  m: ModuleIr;
  fn: number;
  given: Map<string, At>;
}

/** the texts that were found; `open`: there can be others, because one way could not be followed or there were too many */
export interface Followed<T = string> {
  values: T[];
  open: boolean;
}

/** finds the file an import leads to; null for libraries */
export type ResolveImport = (from: ModuleIr, specifier: string, level: number) => string | null;

interface FunctionAt {
  m: ModuleIr;
  fn: number;
}

export class Evaluator {
  private readonly modules: Map<string, ModuleIr>;
  private readonly callsByName = new Map<string, { m: ModuleIr; c: CallIr }[]>();
  /** method name -> the only function of that name in the project, or null when there are several */
  private readonly methods = new Map<string, FunctionAt | null>();
  private readonly fieldOwners = new Map<string, { m: ModuleIr; cls: string }[]>();
  /** "config.py#Settings" -> field -> what the calls that build one give it: Settings(data_dir=...) */
  private readonly builtWith = new Map<string, Map<string, { e: Expr; m: ModuleIr; scope: number | null }[]>>();
  private steps = 0;
  /** an answer was left out of the question at hand */
  private isCut = false;
  private readonly active = new Set<Expr>();

  constructor(
    modules: ModuleIr[],
    private readonly resolveImport: ResolveImport,
  ) {
    this.modules = new Map(modules.map((m) => [m.path, m]));
    for (const m of modules) {
      for (const c of m.calls) push(this.callsByName, lastName(c.f), { m, c });
      m.functions.forEach((f, fn) => {
        if (f.cls) this.methods.set(f.name, this.methods.has(f.name) ? null : { m, fn });
      });
      for (const [cls, fields] of Object.entries(m.fields)) for (const name of Object.keys(fields)) push(this.fieldOwners, name, { m, cls });
    }
    for (const m of modules) for (const c of m.calls) if (m.language === 'python' && c.f.k === 'name') this.noteBuilt(m, c, c.f.n);
  }

  /** a class without a constructor of its own (dataclass, pydantic) takes its fields by name or in order */
  private noteBuilt(m: ModuleIr, c: CallIr, name: string): void {
    const i = own(m.imports, name);
    const owner = own(m.fields, name) ? m : i?.name ? this.importedModule(m, i.from, i.level) : null;
    const cls = owner === m ? name : (i?.name ?? name);
    const fields = owner && own(owner.fields, cls);
    if (!owner || !fields || owner.functions.some((f) => f.cls === cls && f.name === '__init__')) return;
    const key = `${owner.path}#${cls}`;
    const built = this.builtWith.get(key) ?? new Map<string, { e: Expr; m: ModuleIr; scope: number | null }[]>();
    Object.keys(fields).forEach((field, n) => {
      const e = own(c.kw ?? {}, field) ?? c.a[n];
      if (e) push(built, field, { e, m, scope: c.scope });
    });
    this.builtWith.set(key, built);
  }

  /** every text the expression can have, as far as it can be followed */
  values(e: Expr, path: string, scope: number | null): string[] {
    return this.follow(e, path, scope).values;
  }

  /** the same, and whether there can be texts beside these */
  follow(e: Expr, path: string, scope: number | null): Followed {
    const m = this.modules.get(path);
    if (!m) return { values: [], open: true };
    this.begin();
    let open = false;
    const values = this.first(unique(this.calls(m, scope).flatMap((args) => {
      const ways = this.reach({ e, m, scope, args, depth: 0 });
      open ||= ways.some((w) => w.e.k === 'unknown');
      return ways.flatMap((w) => this.renderFinal(w));
    })));
    return { values, open: open || this.isCut };
  }

  private begin(): void {
    this.steps = 0;
    this.isCut = false;
    this.active.clear();
  }

  /** a list as long as an answer may be */
  private first<T>(items: T[], max = MAX_VALUES): T[] {
    if (items.length <= max) return items;
    this.isCut = true;
    return items.slice(0, max);
  }

  /**
   * One set of arguments per call of the function around the expression, so values that arrive together stay
   * together: save("a", "x") and save("b", "y") never give "a/y".
   */
  private calls(m: ModuleIr, scope: number | null): (Args | null)[] {
    let fn = scope;
    while (fn !== null && m.functions[fn].block) fn = m.functions[fn].parent;
    if (fn === null || m.functions[fn].params.length < 2) return [null];
    const f = { m, fn };
    const sites = this.callSites(f);
    return sites.length ? sites.map(({ m: from, c }) => ({ ...f, given: this.arguments(f, c.a, c.kw, { e: c.f, m: from, scope: c.scope, args: null, depth: 0 }) })) : [null];
  }

  /** what each parameter gets in one call */
  private arguments(f: FunctionAt, a: Expr[], kw: Record<string, Expr> | undefined, at: At): Map<string, At> {
    const fn = f.m.functions[f.fn];
    const given = new Map<string, At>();
    fn.params.forEach((p, i) => {
      const value = own(kw ?? {}, p.name) ?? a[i];
      if (value) given.set(p.name, { ...at, e: value, depth: at.depth + 1 });
      else if (p.default) given.set(p.name, { e: p.default, m: f.m, scope: fn.parent, args: null, depth: at.depth + 1 });
    });
    return given;
  }

  /** the first words of a command line, given as one text or as a list of words */
  commandWords(e: Expr, path: string, scope: number | null): Followed<string[]> {
    const m = this.modules.get(path);
    if (!m) return { values: [], open: true };
    this.begin();
    const ways = this.reach({ e, m, scope, args: null, depth: 0 });
    const values = ways.flatMap((r) => {
      if (r.e.k !== 'list') return this.renderFinal(r).map((line) => line.trim().split(/\s+/).slice(0, MAX_WORDS));
      const [program, ...rest] = r.e.of.slice(0, MAX_WORDS);
      return program ? this.piece(program, r).map((name) => [name, ...rest.map((x) => this.piece(x, r)[0])]) : [];
    });
    return { values, open: this.isCut || ways.some((w) => w.e.k === 'unknown') };
  }

  /** the function a call leads to, when that is certain */
  calledFunction(c: CallIr, path: string): { path: string; fn: number } | null {
    const m = this.modules.get(path);
    const f = m && this.functionOf(c.f, m, c.scope);
    return f ? { path: f.m.path, fn: f.fn } : null;
  }

  // ------------------------------------------------------------------------------------------------------------
  // expression -> texts
  // ------------------------------------------------------------------------------------------------------------

  private render(at: At): string[] {
    return this.first(this.reach(at).flatMap((r) => this.renderFinal(r)));
  }

  /** One piece of a longer text. Where one way to get its value cannot be followed, `*` stands for that way. */
  private piece(e: Expr, at: At): string[] {
    const ways = this.reach({ ...at, e, depth: at.depth + 1 });
    const known = ways.flatMap((r) => this.renderFinal(r));
    if (!known.length || ways.some((r) => r.e.k === 'unknown')) return this.first(unique([...known.filter((v) => v !== ''), '*']));
    return this.first(unique(known));
  }

  private renderFinal(at: At): string[] {
    const e = at.e;
    switch (e.k) {
      case 'lit':
        return [e.v];
      case 'setting':
        return [`<${e.n}>`];
      case 'settingNamed':
        return this.render({ ...at, e: e.of, depth: at.depth + 1 }).flatMap((name) => (/^\w+$/.test(name) ? [`<${name}>`] : []));
      case 'place':
        return [e.v];
      case 'here':
        return [`${PROJECT}/${at.m.path}`];
      case 'text':
        return this.combine(e.of.map((x) => this.piece(x, at)), (a, b) => a + b);
      case 'path':
        return this.combine(e.of.map((x) => this.piece(x, at)), joinPlace);
      case 'up':
        return this.render({ ...at, e: e.of, depth: at.depth + 1 }).map((p) => folderAbove(p, e.by));
      case 'ending':
        return this.combine([this.piece(e.of, at), this.piece(e.v, at)], (a, b) => (b && a ? a.replace(/\.[^./]*$/, '') + b : a + b));
      default:
        return [];
    }
  }

  private combine(parts: string[][], put: (a: string, b: string) => string): string[] {
    if (!parts.length) return [];
    return parts.slice(1).reduce((all, part) => this.first(unique(all.flatMap((a) => part.map((b) => put(a, b))))), parts[0]);
  }

  // ------------------------------------------------------------------------------------------------------------
  // following names, fields and calls until something written out is reached
  // ------------------------------------------------------------------------------------------------------------

  /** Everything the expression can lead to; a way that cannot be followed is kept as `unknown`, "nothing" is left out. */
  private reach(at: At): At[] {
    const e = at.e;
    const unknown: At = { ...at, e: UNKNOWN };
    if (at.depth > MAX_DEPTH || ++this.steps > MAX_STEPS) return [unknown];
    const next = (x: Expr) => this.reach({ ...at, e: x, depth: at.depth + 1 });
    switch (e.k) {
      case 'none':
        return [];
      case 'or':
        return this.first(e.of.flatMap(next));
      case 'each':
        return this.first(next(e.of).flatMap((l) => (l.e.k === 'list' ? l.e.of.flatMap((x) => this.reach({ ...l, e: x, depth: at.depth + 1 })) : [unknown])));
      case 'name':
      case 'get':
      case 'call': {
        if (this.active.has(e)) return [];
        this.active.add(e);
        const found = e.k === 'name' ? this.reachName(e.n, at) : e.k === 'get' ? this.reachField(e, at) : this.reachCall(e, at);
        this.active.delete(e);
        return found.length ? this.first(found) : [unknown];
      }
      default:
        return [at];
    }
  }

  private reachName(name: string, at: At): At[] {
    for (let s = at.scope; s !== null; s = at.m.functions[s].parent) {
      const fn = at.m.functions[s];
      const param = fn.params.findIndex((p) => p.name === name);
      const local = own(fn.locals, name);
      if (param < 0 && !local) continue;
      const here = (local ?? []).flatMap((x) => this.reach({ ...at, e: x, scope: s, depth: at.depth + 1 }));
      return param < 0 ? here : [...here, ...this.reachParameter({ m: at.m, fn: s }, param, at)];
    }
    return this.exported(at.m, name, at.depth);
  }

  /** what a name means at the top of a file, through imports and re-exports */
  private exported(m: ModuleIr, name: string, depth: number): At[] {
    if (depth > MAX_DEPTH || ++this.steps > MAX_STEPS) return [];
    const top = (e: Expr): At => ({ e, m, scope: null, args: null, depth: depth + 1 });
    const written = own(m.constants, name);
    if (written?.length) return written.flatMap((x) => this.reach(top(x)));
    const imported = own(m.imports, name);
    if (imported) {
      const target = this.importedModule(m, imported.from, imported.level);
      if (imported.name === null) return target ? [{ e: { k: 'module' }, m: target, scope: null, args: null, depth: depth + 1 }] : [];
      const submodule = m.language === 'python' ? this.importedModule(m, imported.from ? `${imported.from}.${imported.name}` : imported.name, imported.level) : null;
      if (submodule) return [{ e: { k: 'module' }, m: submodule, scope: null, args: null, depth: depth + 1 }];
      return target ? this.exported(target, imported.name, depth + 1) : [];
    }
    const whole = own(m.constants, 'module.exports');
    if (whole) return whole.flatMap((x) => this.fieldOf(this.reach(top(x)), name, depth));
    for (const from of m.exportsFrom) {
      const target = this.importedModule(m, from.from, from.level);
      const found = target ? this.exported(target, name, depth + 1) : [];
      if (isFound(found)) return found;
    }
    return [];
  }

  private importedModule(m: ModuleIr, from: string, level = 0): ModuleIr | null {
    const path = this.resolveImport(m, from, level);
    return (path && this.modules.get(path)) || null;
  }

  private reachField(e: Extract<Expr, { k: 'get' }>, at: At): At[] {
    if (e.of.k === 'name' && SELF.test(e.of.n)) {
      const cls = classAround(at.m, at.scope);
      const inClass = cls ? this.reachClassField(at.m, cls, e.n, at.depth) : [];
      if (isFound(inClass)) return inClass;
      return this.onlyField(e.n, at.depth);
    }
    const owners = this.reach({ ...at, e: e.of, depth: at.depth + 1 });
    const found = this.fieldOf(owners, e.n, at.depth);
    if (isFound(found)) return found;
    // `settings.data_dir` in Python: where the object came from cannot be followed, but only one class has such a field
    return at.m.language === 'python' && /(^|_)(settings|config|cfg|conf)$/i.test(lastName(e.of)) ? this.onlyField(e.n, at.depth) : [];
  }

  private fieldOf(owners: At[], name: string, depth: number): At[] {
    return owners.flatMap((o) => {
      if (o.e.k === 'module') return this.exported(o.m, name, depth + 1);
      const value = o.e.k === 'object' ? own(o.e.of, name) : o.e.k === 'list' && /^\d+$/.test(name) ? o.e.of[Number(name)] : undefined;
      return value ? this.reach({ ...o, e: value, depth: depth + 1 }) : [];
    });
  }

  private reachClassField(m: ModuleIr, cls: string, name: string, depth: number): At[] {
    const written = (own(own(m.fields, cls) ?? {}, name) ?? []).map((g) => ({ e: g.v, m, scope: g.scope }));
    const built = this.builtWith.get(`${m.path}#${cls}`)?.get(name) ?? [];
    return [...written, ...built].flatMap((g) => this.reach({ ...g, args: null, depth: depth + 1 }));
  }

  private onlyField(name: string, depth: number): At[] {
    const owners = this.fieldOwners.get(name) ?? [];
    return owners.length === 1 ? this.reachClassField(owners[0].m, owners[0].cls, name, depth) : [];
  }

  private reachCall(e: Extract<Expr, { k: 'call' }>, at: At): At[] {
    const f = this.functionOf(e.f, at.m, at.scope);
    if (!f) return [];
    const args = { ...f, given: this.arguments(f, e.a, e.kw, at) };
    return f.m.functions[f.fn].returns.flatMap((r) => this.reach({ e: r, m: f.m, scope: f.fn, args, depth: at.depth + 2 }));
  }

  private reachParameter(f: FunctionAt, param: number, at: At): At[] {
    const fn = f.m.functions[f.fn];
    const { name, default: written } = fn.params[param];
    const known = at.args && at.args.m === f.m && at.args.fn === f.fn ? at.args.given.get(name) : undefined;
    if (known) return this.reach(known);
    if (at.args && at.args.m === f.m && at.args.fn === f.fn) return []; // this call does not give it
    const fallback = written ? this.reach({ e: written, m: f.m, scope: fn.parent, args: null, depth: at.depth + 1 }) : [];
    const out: At[] = [];
    let omitted = false;
    const sites = this.callSites(f);
    for (const { m, c } of sites) {
      const value = own(c.kw ?? {}, name) ?? c.a[param];
      if (value) out.push(...this.reach({ e: value, m, scope: c.scope, args: null, depth: at.depth + 3 }));
      else omitted = true;
    }
    return omitted || sites.length === 0 ? [...out, ...fallback] : out;
  }

  /** the calls that surely lead to this function */
  private callSites(f: FunctionAt): { m: ModuleIr; c: CallIr }[] {
    const fn = f.m.functions[f.fn];
    const builds = fn.cls && (fn.name === '__init__' || fn.name === 'constructor');
    const calls = this.callsByName.get(builds ? fn.cls! : fn.name) ?? [];
    return this.first(this.first(calls, MAX_CALLS_LOOKED_AT).filter(({ m, c }) => this.leadsTo(c, m, f)), MAX_CALL_SITES);
  }

  private leadsTo(c: CallIr, m: ModuleIr, f: FunctionAt): boolean {
    const t = this.functionOf(c.f, m, c.scope);
    return t?.m === f.m && t.fn === f.fn;
  }

  // ------------------------------------------------------------------------------------------------------------
  // which function a call means
  // ------------------------------------------------------------------------------------------------------------

  private functionOf(f: Expr, m: ModuleIr, scope: number | null): FunctionAt | null {
    if (f.k === 'name') {
      for (let s = scope; ; s = m.functions[s].parent) {
        const fn = m.functions.findIndex((x) => x.parent === s && x.name === f.n && !x.cls && !x.of && !x.block);
        if (fn >= 0) return { m, fn };
        if (s === null) return this.exportedFunction(m, f.n, 0);
      }
    }
    if (f.k !== 'get' || f.of.k !== 'name') return null;
    if (SELF.test(f.of.n)) {
      const cls = classAround(m, scope);
      const fn = m.functions.findIndex((x) => x.cls === cls && x.name === f.n);
      return cls && fn >= 0 ? { m, fn } : null;
    }
    const inObject = this.functionInObject(m, f.of.n, f.n, 0);
    if (inObject) return inObject;
    if (own(m.imports, f.of.n)) {
      const target = this.exported(m, f.of.n, 0).find((x) => x.e.k === 'module');
      return target ? this.exportedFunction(target.m, f.n, 0) : null;
    }
    // a method name that exists once in the project; only Python, where receivers are rarely declared
    return m.language === 'python' ? (this.methods.get(f.n) ?? null) : null;
  }

  /** `api.home(id)` with `const api = { home: (id) => ... }`, here or in the file the name is imported from */
  private functionInObject(m: ModuleIr, object: string, name: string, hops: number): FunctionAt | null {
    if (hops > MAX_HOPS) return null;
    const fn = m.functions.findIndex((x) => x.of === object && x.name === name);
    if (fn >= 0) return { m, fn };
    if (own(m.constants, object)) return null;
    const i = own(m.imports, object);
    const next = i ? (i.name ? [{ target: this.importedModule(m, i.from, i.level), as: i.name }] : []) : m.exportsFrom.map((x) => ({ target: this.importedModule(m, x.from, x.level), as: object }));
    for (const { target, as } of next) {
      const found = target && this.functionInObject(target, as, name, hops + 1);
      if (found) return found;
    }
    return null;
  }

  /** a function (or the constructor of a class) that a file offers under this name */
  private exportedFunction(m: ModuleIr, name: string, hops: number): FunctionAt | null {
    if (hops > MAX_HOPS) return null;
    const fn = m.functions.findIndex((x) => (x.parent === null && !x.cls && !x.of && x.name === name) || (x.cls === name && (x.name === '__init__' || x.name === 'constructor')));
    if (fn >= 0) return { m, fn };
    const byDefault = name === 'default' ? own(m.constants, 'default')?.[0] : undefined;
    if (byDefault?.k === 'name') return this.exportedFunction(m, byDefault.n, hops + 1);
    const i = own(m.imports, name);
    if (i?.name) {
      const target = this.importedModule(m, i.from, i.level);
      return target ? this.exportedFunction(target, i.name, hops + 1) : null;
    }
    for (const from of m.exportsFrom) {
      const target = this.importedModule(m, from.from, from.level);
      const found = target && this.exportedFunction(target, name, hops + 1);
      if (found) return found;
    }
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------

const isFound = (ways: At[]): boolean => ways.some((w) => w.e.k !== 'unknown');

/** names come from the project, so inherited properties such as `constructor` must not be found */
function own<T>(of: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(of, key) ? of[key] : undefined;
}

function push<K, V>(into: Map<K, V[]>, key: K, value: V): void {
  const list = into.get(key);
  if (list) list.push(value);
  else into.set(key, [value]);
}

export function lastName(f: Expr): string {
  return f.k === 'name' || f.k === 'get' ? f.n : '';
}

const unique = (values: string[]): string[] => [...new Set(values)];

function joinPlace(a: string, b: string): string {
  if (b.startsWith(PROJECT) || /^(\/|~|<|[a-z][a-z0-9+.-]*:\/\/)/i.test(b)) return b;
  return a ? `${a.replace(/\/$/, '')}/${b}` : b;
}

function folderAbove(place: string, by: number): string {
  let p = place;
  for (let i = 0; i < by; i++) {
    if (p === '' || p === '*' || p === '.' || p === PROJECT) return p;
    const cut = p.lastIndexOf('/');
    p = cut > 0 ? p.slice(0, cut) : p.startsWith(PROJECT) ? PROJECT : '.';
  }
  return p;
}

function classAround(m: ModuleIr, scope: number | null): string | null {
  for (let s = scope; s !== null; s = m.functions[s].parent) if (m.functions[s].cls) return m.functions[s].cls;
  return null;
}
