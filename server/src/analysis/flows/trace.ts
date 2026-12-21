/**
 * Everything one way in leads to: the calls are followed through the whole reachable code, every function once, with
 * no limit on depth or steps. The result is a tree in the order in which the code is written; effects (doors/effects.ts)
 * and the list of steps (outline.ts) are both read from it, so they can never disagree.
 *
 * Besides direct calls it follows functions handed over as arguments (`sse(work)`), callbacks kept in an object
 * (`new MarkerStream(onText)`), the nodes of an agent graph and the versions of a method in derived classes.
 */
import type { ParsedCall, SymbolInfo } from '@codeatlas/shared';
import { calleeSegments, isBuiltinRoot, isNoiseMember } from './classify.js';
import { ClassFamily } from './class-family.js';
import { classCheck } from './conditions.js';
import { clipTries, consumedByBranches, nest, readConds, readTries, windowLines, type CondInfo, type Entry, type Frame, type LineWindow, type TryInfo } from './structure.js';
import { splitWords } from './text.js';
import type { CallEvent, Choice, FactEvent, FactProvider, HttpEvent, Scope } from './types.js';

export type TraceItem =
  /** `body` is null when the function was followed before; `seen` is that earlier visit */
  | { kind: 'call'; ev: CallEvent; target: Scope; body: TraceNode | null; seen: TraceNode | null }
  | { kind: 'fact'; ev: Exclude<FactEvent, CallEvent> }
  /** a call nobody in the project defines although the code says it is one of its own, or one that is picked from a list */
  | { kind: 'lost'; ev: CallEvent };

export interface TraceNode extends Frame {
  scope: Scope;
  parent: TraceNode | null;
  entries: Entry<TraceItem>[];
  /** function names from the way in to this function */
  via: string[];
  /** runs beside the rest: nobody waits for it */
  background: boolean;
  /** functions it was given */
  handed: Handed;
  /** the call that led here; without a target it was handed to the function that is called, which runs it */
  call: CallEvent | null;
}

/** where a way in starts */
export interface TraceRoot {
  scopeId: string;
  window?: LineWindow;
  /** only what stands after this line (code behind a blocking "wait for messages") */
  fromLine?: number;
}

/** library functions that run the function they are given, before the next line or while the next line waits */
const RUNS_NOW = /(^|\.)(map|filter|forEach|some|every|find|findIndex|findLast|flatMap|reduce|sort|toSorted|from|then|catch|finally|sorted|to_thread|run_in_executor|run_in_threadpool|forEachChild|run|wrap_future)$/;
const RUNS_LATER = /(^|\.)(setTimeout|setInterval|setImmediate|queueMicrotask|requestAnimationFrame|requestIdleCallback|nextTick|submit|create_task|ensure_future|add_task|start_soon|call_later|call_soon|Thread|Process|Timer)$/;

/** of these, the ones that start exactly the function they are given */
const STARTS_ONE = /(^|\.)(submit|to_thread|run_in_executor|run_in_threadpool)$/;
/** `self.specs[tool].fn`: which function that is depends on the key */
const PICKED_FUNCTION = /^[\w$.]+\[[^\]]+\](?:\.([\w$]+))?$/;

/** those that fit, or all of them when none does: then the check says nothing about them */
function atLeastOne<T>(list: T[], fits: (x: T) => boolean): T[] {
  const fitting = list.filter(fits);
  return fitting.length ? fitting : list;
}

/**
 * Functions known for the parameters of one function: "#0" for the first, "#0.onDone" for a property of it, "progress"
 * by name. "^worker" is a parameter of the function around it, which a function written inside can call as well.
 */
type Handed = ReadonlyMap<string, string>;
const NOTHING: Handed = new Map();

const MAX_STORED = 3;
const looseField = (name: string): string => name.replace(/_/g, '').toLowerCase();

export class Tracer {
  readonly family: ClassFamily;
  private visited = new Map<string, TraceNode>();
  /** "<class id>.<field>" -> functions its constructor was given for that field */
  private fields = new Map<string, Set<string>>();
  /** functions stored as a property or returned by the functions followed so far, by name */
  private stored = new Map<string, Set<string>>();

  constructor(private readonly p: FactProvider) {
    this.family = new ClassFamily(p);
  }

  trace(root: TraceRoot): TraceNode | null {
    this.visited = new Map();
    this.fields = new Map();
    this.stored = new Map();
    const scope = this.p.scope(root.scopeId);
    return scope ? this.enter(scope, null, null, NOTHING, false, root) : null;
  }

  /** The same for functions something else calls one after the other, such as the tasks of a pipeline. */
  traceCalls(scopeId: string, calls: CallEvent[]): TraceNode | null {
    this.visited = new Map();
    this.fields = new Map();
    this.stored = new Map();
    const scope = this.p.scope(scopeId);
    if (!scope) return null;
    const node: TraceNode = { scope, parent: null, callLine: null, call: null, entries: [], tries: [], via: [], background: false, handed: NOTHING };
    node.entries = calls.flatMap((ev) => this.call(node, ev, NOTHING)).map((item) => ({ t: 'item', item }));
    return node;
  }

  private enter(scope: Scope, parent: TraceNode | null, call: CallEvent | null, handed: Handed, background: boolean, root?: TraceRoot): TraceNode {
    const via = parent ? [...parent.via, ...displayName(scope)] : [];
    const node: TraceNode = { scope, parent, callLine: call?.line ?? null, call, entries: [], tries: [], via, background, handed };
    this.visited.set(visitKey(scope.id, handed), node);
    this.keepStored(scope);
    let events = this.p.events(scope.id).filter((e) => root?.fromLine === undefined || e.line === null || e.line > root.fromLine);
    node.tries = readTries(this.p, scope, events).tries;
    const inWindow = root?.window ? windowLines(root.window, node.tries) : () => true;
    if (root?.window) events = events.filter((e) => e.line !== null && inWindow(e.line) && !(e.type === 'branch' && e.line === root.window!.dispatchLine));
    const { conds } = readConds(this.p, scope, events, (line) => inWindow(line) && line !== root?.window?.dispatchLine);
    clipTries(node.tries, conds);
    const { consumed } = consumedByBranches(events);
    const items = events.filter((e) => !consumed.has(e) || e.type !== 'call').flatMap((e) => (e.type === 'call' ? this.call(node, e, handed) : [{ kind: 'fact', ev: e } as const]));
    markWaysOut(items, conds, node.tries);
    node.entries = nest<TraceItem>(items, conds, node.tries);
    return node;
  }

  private call(node: TraceNode, ev: CallEvent, handed: Handed): TraceItem[] {
    if (ev.visit) {
      const scope = ev.target ? this.p.scope(ev.target) : null;
      return [scope ? this.follow(node, ev, scope, NOTHING, false) : { kind: 'lost', ev }];
    }
    const own = ev.resolution !== 'none' && ev.target ? ev.target : lookUp(handed, ev);
    if (own) return this.targets(node, ev, own, this.argumentsOf(node, ev, handed));
    const typed = ev.candidates?.length ? this.p.methodOf?.(node.scope.id, ev.callee, ev.line ?? node.scope.startLine) : null;
    if (typed) return this.targets(node, { ...ev, target: typed, candidates: undefined }, typed, this.argumentsOf(node, ev, handed));
    const field = [...this.heldFunctions(node, ev), ...this.storedFunction(node, ev)];
    if (field.length) return field.flatMap((id) => this.targets(node, ev, id, this.argumentsOf(node, ev, handed)));
    const run = RUNS_NOW.test(ev.callee) ? 'now' : RUNS_LATER.test(ev.callee) ? 'later' : null;
    const given = run ? [...(ev.passes ?? []).map((x) => x.symbolId), ...this.forwarded(node, ev, handed).map((x) => x.symbolId)] : [];
    if (given.length) return given.flatMap((id) => this.targets(node, { ...ev, passes: undefined }, id, NOTHING, run === 'later'));
    const known = this.onParameter(node, ev);
    if (known) return this.targets(node, { ...ev, target: known }, known, this.argumentsOf(node, ev, handed));
    const each = this.onEachOf(node, ev);
    if (each.length === 1) return this.targets(node, { ...ev, target: each[0] }, each[0], this.argumentsOf(node, ev, handed));
    if (each.length) return [{ kind: 'lost', ev: { ...ev, candidates: each, runsPicked: true } }];
    const picked = STARTS_ONE.test(ev.callee) ? PICKED_FUNCTION.exec(splitArguments(ev.args ?? '').find((a) => PICKED_FUNCTION.test(a)) ?? '') : null;
    if (picked) return [{ kind: 'lost', ev: { ...ev, callee: picked[0], candidates: picked[1] ? this.p.functionsKeptAs?.(picked[1]) : undefined, runsPicked: true } }];
    return this.isLost(node, ev) ? [{ kind: 'lost', ev }] : [];
  }

  /** `llm.ask(q)` with `llm` handed in by the caller: what `ctx.llm.ask` is there */
  private onParameter(node: TraceNode, ev: CallEvent): string | null {
    const [, receiver, method] = /^([A-Za-z_$][\w$]*)\.([\w$]+)$/.exec(ev.callee) ?? [];
    const index = receiver && node.parent && node.call?.target ? this.p.params(node.scope.id).indexOf(receiver) : -1;
    if (index < 0) return null;
    const args = splitArguments(node.call!.args ?? '');
    const given = args.find((a) => a.startsWith(`${receiver}=`))?.slice(receiver.length + 1) ?? args[index];
    return given && /^[A-Za-z_$][\w$.]*$/.test(given) ? (this.p.targetOf?.(node.parent!.scope.id, `${given}.${method}`) ?? null) : null;
  }

  /** `r.search(q)` in `for r in self.retrievers`, a list of Retriever: the method of every class that can be in the list */
  private onEachOf(node: TraceNode, ev: CallEvent): string[] {
    const [, receiver, name] = /^([A-Za-z_$][\w$]*)\.([\w$]+)$/.exec(ev.callee) ?? [];
    const isMethod = receiver && this.p.symbolsNamed(name).some((s) => s.kind === 'method');
    const cls = isMethod ? this.p.elementClass?.(node.scope.id, receiver, ev.line ?? node.scope.startLine) : null;
    const method = cls ? this.family.members(cls).find((m) => m.name === name) : undefined;
    if (!method) return [];
    const versions = atLeastOne(this.family.versionsOf(method), (v) => this.p.canExist?.(v.cls) !== false).map((v) => v.method.id);
    return [...(this.p.events(method.id).length || !versions.length ? [method.id] : []), ...versions];
  }

  /** one item per function the call can run */
  private targets(node: TraceNode, ev: CallEvent, id: string, handed: Handed, later = false): TraceItem[] {
    const scope = this.p.scope(id);
    if (!scope) return [];
    const versions = scope.symbol ? this.family.versionsOf(scope.symbol) : [];
    if (!versions.length) return [this.follow(node, ev, scope, handed, later)];
    const written = [...(this.p.events(scope.id).length ? [{ method: scope.symbol!, cls: this.p.scope(scope.symbol!.parentId!)!.symbol! }] : []), ...versions];
    const receiver = /^(.+)\.[\w$]+$/.exec(ev.callee)?.[1] ?? ev.callee;
    const line = ev.line ?? scope.startLine;
    const known = this.p.pickOf?.(node.scope.id, receiver, line) ?? undefined;
    const possible = atLeastOne(written, (v) => this.p.canExist?.(v.cls) !== false);
    const all = this.checkedClass(node, ev, atLeastOne(possible, (v) => !known || known.when.has(v.cls.name)));
    const choice: Omit<Choice, 'option'> = { by: ev.callee, receiver, options: all.map((v) => v.cls.name), line, known: all.every((v) => known?.when.has(v.cls.name)) ? known : undefined };
    return all.map((v) => this.follow(node, all.length > 1 ? { ...ev, choice: { ...choice, option: v.cls.name } } : ev, this.p.scope(v.method.id)!, handed, later));
  }

  /** behind `isinstance(x, Agent)` or `x instanceof Agent` only that class is left for `x.run()`, and behind its else every other one */
  private checkedClass<V extends { cls: SymbolInfo }>(node: TraceNode, ev: CallEvent, versions: V[]): V[] {
    const receiver = /^(.+)\.[\w$]+$/.exec(ev.callee)?.[1];
    let left = versions;
    for (const c of this.p.conditionals?.(node.scope.id) ?? []) {
      const { receiver: checked, cls } = classCheck(c.condition) ?? {};
      const arm = checked !== undefined && checked === receiver ? c.arms.findIndex((a) => ev.line !== null && ev.line >= a.startLine && ev.line <= a.endLine) : -1;
      if (arm < 0 || c.arms[0].startLine === c.arms[1]?.startLine) continue;
      const fitting = left.filter((v) => (v.cls.name === cls) === (arm === 0));
      if (fitting.length) left = fitting;
    }
    return left;
  }

  private follow(node: TraceNode, ev: CallEvent, target: Scope, handed: Handed, later: boolean): TraceItem {
    const cls = target.symbol?.kind === 'class' ? target.symbol : undefined;
    const ctor = cls && this.family.constructorOf(cls);
    if (ctor) this.keepFunctions(cls, ctor, ev);
    // creating an object runs its constructor, not the list of its methods
    const inside = ctor ? this.p.scope(ctor.id)! : target;
    const given = this.withSurrounding(node, inside, handed);
    const seen = this.visited.get(visitKey(inside.id, given)) ?? null;
    const body = seen || (cls && !ctor) ? null : this.enter(inside, node, ev, given, node.background || later, ev.window && { scopeId: inside.id, window: ev.window });
    return { kind: 'call', ev, target, body, seen };
  }

  // ------------------------------------------------------------------------------------------------------------
  // Functions as values
  // ------------------------------------------------------------------------------------------------------------

  /** functions this call hands to the parameters of its target */
  private argumentsOf(node: TraceNode, ev: CallEvent, handed: Handed): Handed {
    const given = [...(ev.passes ?? []), ...this.forwarded(node, ev, handed)];
    if (!given.length) return NOTHING;
    return new Map(given.map((x) => [x.index === null ? x.name! : x.name === null ? `#${x.index}` : `#${x.index}.${x.name}`, x.symbolId]));
  }

  /** a function written inside another one also sees what that one was given */
  private withSurrounding(caller: TraceNode, target: Scope, handed: Handed): Handed {
    const around = target.symbol?.parentId;
    let frame: TraceNode | null = caller;
    while (frame && frame.scope.id !== around) frame = frame.parent;
    if (!around || !frame?.handed.size) return handed;
    const params = this.p.params(around);
    const seen = [...frame.handed].map(([key, id]): [string, string] => [key.startsWith('^') ? key : `^${key.replace(/^#(\d+)/, (_, i) => params[Number(i)] ?? '')}`, id]);
    return new Map([...seen, ...handed]);
  }

  /** `stream(script, push)` inside a function that was itself given `push` */
  private forwarded(node: TraceNode, ev: CallEvent, handed: Handed): NonNullable<ParsedCall['passes']> {
    if (!handed.size || !ev.args) return [];
    const params = this.p.params(node.scope.id);
    return splitArguments(ev.args).flatMap((arg, index) => {
      const at = /^[A-Za-z_$][\w$]*$/.test(arg) ? params.indexOf(arg) : -1;
      const symbolId = at < 0 ? undefined : (handed.get(`#${at}`) ?? handed.get(arg));
      return symbolId ? [{ index, name: null, symbolId }] : [];
    });
  }

  /** `new MarkerStream(onText)`: the constructor keeps the function in a field of the same name */
  private keepFunctions(cls: SymbolInfo, ctor: SymbolInfo, ev: CallEvent): void {
    const params = this.p.params(ctor.id);
    for (const { index, name, symbolId } of ev.passes ?? []) {
      const param = name ?? (index === null ? undefined : params[index]);
      if (!param) continue;
      const key = `${cls.id}.${looseField(param)}`;
      this.fields.set(key, (this.fields.get(key) ?? new Set()).add(symbolId));
    }
  }

  /** `return (x) => ...` in createTransport() is kept as "transport", `{ save: (x) => ... }` as "save" */
  private keepStored(scope: Scope): void {
    for (const { name, scopeId } of this.p.storedIn?.(scope.id) ?? []) {
      const key = name || (splitWords(scope.name).pop() ?? '');
      if (key) this.stored.set(looseField(key), (this.stored.get(looseField(key)) ?? new Set()).add(scopeId));
    }
  }

  /**
   * `ctx.save(x)`, `transport(x)`: the functions of that name that were stored on the way here. There can be a few,
   * because one often wraps the other (`create: (x) => inner.create(x)`).
   */
  private storedFunction(node: TraceNode, ev: CallEvent): string[] {
    const segs = calleeSegments(ev.callee);
    const name = segs[segs.length - 1];
    const own = segs.length > 1 && (segs[0] === 'this' || segs[0] === 'self');
    if (!name || isNoiseMember(name) || (!own && (isBuiltinRoot(segs[0]) || this.p.isExternalRoot(node.scope.path, segs[0])))) return [];
    const found = this.stored.get(looseField(name));
    return found && found.size <= MAX_STORED ? [...found] : [];
  }

  private heldFunctions(node: TraceNode, ev: CallEvent): string[] {
    const field = ownMember(ev.callee);
    const cls = node.scope.symbol?.parentId;
    return field && cls ? [...(this.fields.get(`${cls}.${looseField(field)}`) ?? [])] : [];
  }

  /**
   * `self.x()` where the project's own class has no method x, or `onSave()` handed to a component: something put
   * there while the program runs
   */
  private isLost(node: TraceNode, ev: CallEvent): boolean {
    if (ev.candidates?.length) return true;
    // the caller of a followed function was read too: what it hands over is either followed or written right there
    if (/^on[A-Z]\w*$/.test(ev.callee)) return !(ev.param && node.parent);
    const field = ownMember(ev.callee);
    const cls = field && node.scope.symbol?.parentId ? this.p.scope(node.scope.symbol.parentId)?.symbol : undefined;
    if (!field || cls?.kind !== 'class' || this.family.inheritsFromLibrary(cls)) return false;
    const ctor = this.family.constructorOf(cls);
    return !ctor || !this.p.params(ctor.id).some((x) => looseField(x) === looseField(field));
  }
}

/** `else return;` has nothing to tell, but what stands behind it depends on it: such a place gets a mark of its own */
function markWaysOut(items: TraceItem[], conds: CondInfo[], tries: TryInfo[]): void {
  const boxes = [...conds.filter((c) => c.arms.some((a) => a.exits)).map((c) => ({ line: c.line, end: c.end, condition: c.condition })), ...tries.map((t) => ({ line: t.start, end: t.end, condition: '' }))];
  for (const { line, end, condition } of boxes) {
    if (items.some(({ ev }) => ev.line !== null && ev.line >= line && ev.line <= end)) continue;
    const next = items.findIndex(({ ev }) => ev.line === null || ev.line > line);
    items.splice(next < 0 ? items.length : next, 0, { kind: 'fact', ev: { type: 'branch', line, condition, outcome: 'other' } });
  }
}

const visitKey = (scopeId: string, handed: Handed): string => `${scopeId}|${[...handed.values()].sort().join(',')}`;

/** the name of a function in a list of names; a function without a name of its own is left out */
function displayName(scope: Scope): string[] {
  const cls = /^(constructor|__init__|__post_init__)$/.test(scope.name) ? scope.qualifiedName.split('.').at(-2) : undefined;
  return /^[\w$]+$/.test(scope.name) ? [cls ?? scope.name] : [];
}

/** "self.on_text" -> "on_text"; null for anything but a member of the object itself */
function ownMember(callee: string): string | null {
  const segs = calleeSegments(callee);
  return segs.length === 2 && (segs[0] === 'self' || segs[0] === 'this') ? segs[1] : null;
}

/** what the enclosing function was given for the parameter this call runs */
function lookUp(handed: Handed, ev: CallEvent): string | null {
  if (!handed.size) return null;
  if (!ev.param) return handed.get(`^${ev.callee}`) ?? null;
  const { index, name } = ev.param;
  const direct = /^[\w$]+$/.test(ev.callee);
  return handed.get(`#${index}.${name}`) ?? (direct ? (handed.get(`#${index}`) ?? handed.get(name)) : undefined) ?? null;
}

/** top-level arguments of a call preview: "(script, ms.push)" -> ["script", "ms.push"] */
export function splitArguments(args: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = '';
  for (const ch of args) {
    if (quote) quote = ch === quote ? null : quote;
    else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0 && !quote) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  return cur.trim() ? [...out, cur.trim()] : out;
}

// ---------------------------------------------------------------------------------------------------------------
// Walking a finished trace
// ---------------------------------------------------------------------------------------------------------------

/** Every item of a trace with the function it stands in, in order. */
export function* itemsOf(node: TraceNode, entries: Entry<TraceItem>[] = node.entries): Generator<{ node: TraceNode; item: TraceItem }> {
  for (const e of entries) {
    if (e.t === 'item') {
      yield { node, item: e.item };
      if (e.item.kind === 'call' && e.item.body) yield* itemsOf(e.item.body);
    } else if (e.t === 'cond') {
      yield* itemsOf(node, e.pre);
      for (const a of e.arms) yield* itemsOf(node, a.body);
      yield* itemsOf(node, e.unknown);
    } else {
      yield* itemsOf(node, e.body);
      for (const c of e.catches) yield* itemsOf(node, c.body);
      yield* itemsOf(node, e.fin);
    }
  }
}

/** The address a request goes to. A helper that only sends is given it: `getJson('https://api.example.com/rates')`. */
export function addressOfRequest(ev: HttpEvent, node: TraceNode): string | null {
  for (let at: TraceNode | null = node; !ev.url && at; at = at.parent) {
    const given = /["'`](https?:\/\/[\w.-]+[^"'`\s]*)/.exec(at.call?.args ?? '')?.[1];
    if (given) return given;
  }
  return ev.url;
}
