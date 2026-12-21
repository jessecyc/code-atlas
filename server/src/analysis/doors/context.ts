/** What every kind of door needs: the code behind an entry point, where it runs, and what it was found to do. */
import type { DoorEffect, EntryPoint, FactRef, SourceRef, StartMap } from '@codeatlas/shared';
import type { BuildContext } from '../build/context.js';
import { findHosts } from '../build/hosts.js';
import { isTooling } from '../build/tooling.js';
import { AddressNames } from '../flows/address-names.js';
import { effectKey, inOrder, joined, reachOf, type Reach } from '../flows/effects.js';
import { ParsedFactProvider } from '../flows/facts-parsed.js';
import { Handlers } from '../flows/handlers.js';
import { answerText, conditionsTo } from '../flows/outline.js';
import { isCatchAll, RouteTable } from '../flows/route-table.js';
import { caughtBy } from '../flows/structure.js';
import { errorName } from '../flows/titles.js';
import { Tracer, itemsOf, type TraceNode } from '../flows/trace.js';
import { wayOf, type Way } from '../flows/way.js';
import type { InsightInput } from '../insight/index.js';
import { resourceForHost } from '../resources.js';
import { canMeet } from './request-conditions.js';
import { startedPrograms } from './started.js';

export interface Answer {
  status: number | null;
  message: string | null;
  ref: FactRef;
}

export interface Guard {
  text: string;
  ref: FactRef;
  shared: boolean;
}

/** what is known about the code behind one entry point */
export interface Behind {
  reach: Reach;
  answers: Answer[];
  /** it starts to listen for requests */
  startsServer: boolean;
}

const NOTHING: Behind = { reach: { effects: [], asks: [], notFollowed: [] }, answers: [], startsServer: false };
/** calls of the usual libraries that keep a server running */
const SERVES = { python: /(^|\.)(serve_forever|run_app|run_simple)$|^(uvicorn|hypercorn|waitress|socketio)\.(run|serve)$|^(app|application)\.run$/, javascript: /\.listen$|^Bun\.serve$/ };

/** a test puts stand-ins in the place of services, so what it seems to contact says nothing */
const TEST_FILE = /(^|\/)(tests?|__tests__)\/|[._-](test|spec)\.\w+$|(^|\/)test_[^/]*$/i;

const FILE_FOLDER = /^\/(vendor|static|assets|public|media|uploads|dist)\//i;
const STATIC_FILE = /\.(js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|txt|xml|webmanifest|html?)$/i;

export class DoorContext {
  readonly ctx: BuildContext;
  readonly entryPoints: EntryPoint[];
  readonly provider: ParsedFactProvider;
  readonly handlers: Handlers;
  readonly routes: RouteTable;
  readonly names: AddressNames;
  private readonly tracer: Tracer;
  private readonly behind = new Map<string, Behind>();
  private readonly roots = new Map<string, TraceNode[]>();
  private readonly contents: InsightInput['contents'];
  private readonly boxes = new Map<string, { id: string; title: string }>();
  private hosts: Map<string, string> | null = null;
  private readonly startedByCode: Set<string>;

  constructor(input: InsightInput, map: StartMap) {
    const { ctx } = input;
    this.ctx = ctx;
    this.contents = input.contents;
    this.entryPoints = input.bundle.entryPoints ?? [];
    this.provider = new ParsedFactProvider(ctx.revisionId, ctx.parsedFiles(), ctx.symbolById, input.contents);
    this.handlers = new Handlers(this.provider);
    this.tracer = new Tracer(this.provider);
    this.routes = new RouteTable(this.entryPoints, (path) => this.serverOf(path));
    this.names = new AddressNames(this.provider, this.handlers, this.entryPoints, (path) => this.serverOf(path));
    for (const b of map.boxes) {
      for (const id of b.nodeIds) this.boxes.set(id, { id: b.id, title: b.versions.find((v) => v.nodeId === id)?.title ?? b.title });
    }
    this.startedByCode = new Set(ctx.parsedFiles().flatMap((p) => (p.processStarts ?? []).flatMap((s) => (s.script && s.script !== p.path ? [s.script] : []))));
  }

  /** two parts of the project that answer requests are two servers */
  serverOf(path: string): string {
    return this.ctx.unitOfFile.get(path) ?? path.split('/')[0];
  }

  boxOf(path: string): { id: string; title: string } | null {
    return this.boxes.get(`file:${path}`) ?? this.boxes.get(this.ctx.unitOfFile.get(path) ?? '') ?? null;
  }

  /** tests, helper folders and programs that only check or build the project */
  isTooling(path: string): boolean {
    return isTooling(this.ctx, path);
  }

  /** an address that answers what no other one does, or only hands out files */
  plumbing(ep: EntryPoint): 'fallback' | 'static-file' | null {
    const path = ep.route ?? '';
    if (isCatchAll(path)) return 'fallback';
    return this.handlers.route(ep)?.serves || STATIC_FILE.test(path) || (ep.method === 'GET' && FILE_FOLDER.test(path)) ? 'static-file' : null;
  }

  /** a program that other code of the project starts */
  isStartedByCode(path: string): boolean {
    return this.startedByCode.has(path);
  }

  answeredBy(ep: EntryPoint): { boxId: string | null; title: string; ref: FactRef; flowId: string | null } {
    const start = this.handlers.startOf(ep);
    const path = typeof start === 'string' ? ep.ref.path : start.scope.path;
    const box = this.boxOf(path);
    return { boxId: box?.id ?? null, title: box?.title ?? path, ref: ep.kind === 'http-route' || typeof start === 'string' ? refOf(ep.ref) : { path, line: start.window?.startLine ?? start.scope.startLine }, flowId: ep.flowId };
  }

  // ------------------------------------------------------------------------------------------------------------
  // The code behind an entry point
  // ------------------------------------------------------------------------------------------------------------

  behindOf(ep: EntryPoint): Behind {
    const known = this.behind.get(ep.id);
    if (known) return known;
    const start = this.handlers.startOf(ep);
    const fromLine = ep.kind === 'event-consumer' ? this.handlers.consumer(ep)?.line : undefined;
    const dag = this.handlers.dag(ep);
    const own = dag
      ? this.tracer.traceCalls(`mod:${ep.ref.path}`, this.handlers.tasksOf(dag, ep.ref.path))
      : typeof start === 'string'
        ? null
        : this.tracer.trace({ scopeId: start.scope.id, window: start.window, fromLine });
    const before = ep.kind === 'http-route' ? this.handlers.middleware(ep).flatMap((m) => (m.scope && !m.shared ? [this.tracer.trace({ scopeId: m.scope.id })!] : [])) : [];
    const roots = [...before, ...(own ? [own] : [])];
    this.roots.set(ep.id, roots);
    const way = wayOf(this.provider, roots, ep.kind, { isDelegated: this.handlers.isDelegated(ep) });
    const result: Behind = roots.length
      ? { reach: this.reachOf(roots, way), answers: ep.kind === 'http-route' ? roots.flatMap((r) => this.answersOf(r, ep, way)).filter(firstOfKind) : [], startsServer: roots.some((r) => this.startsServer(r)) }
      : NOTHING;
    this.behind.set(ep.id, result);
    return result;
  }

  /** what an entry point does for a request that is sent with these fields */
  effectsFor(ep: EntryPoint, request: ReadonlyMap<string, string>): DoorEffect[] {
    const { effects } = this.behindOf(ep).reach;
    const roots = this.roots.get(ep.id) ?? [];
    return request.size && roots.length ? this.reachOf(roots, wayOf(this.provider, roots, ep.kind, { request })).effects : effects;
  }

  /** What the code does, together with the programs of the project it starts */
  private reachOf(roots: TraceNode[], way: Way, known: ReadonlySet<string> = new Set()): Reach {
    const reach = reachOf(roots, { answering: (ev, path) => this.routes.answering(ev, path), serviceAt: (path, line) => this.serviceAt(path, line), way });
    const lists = [reach.effects];
    for (const { script, given: argument } of roots.flatMap((r) => startedPrograms(this.provider, r, (path) => this.contents.get(path) ?? ''))) {
      const start = reach.effects.find((e) => e.kind === 'starts-program' && e.target === script);
      if (!start || known.has(script) || roots.some((r) => r.scope.path === script) || TEST_FILE.test(script) || this.hasDoors(script)) continue;
      const program = this.tracer.trace({ scopeId: `mod:${script}` });
      if (!program || this.startsServer(program)) continue;
      const { effects } = this.reachOf([program], wayOf(this.provider, [program], 'script', argument), new Set([...known, script]));
      lists.push(start.sometimes ? onlySometimes(effects) : effects);
    }
    return { ...reach, effects: mergeEffects(lists) };
  }

  /** a page or a server: what it does is listed at its own controls and addresses */
  private hasDoors(script: string): boolean {
    return this.entryPoints.some((e) => e.ref.path === script && (e.kind === 'ui-event' || e.kind === 'http-route'));
  }

  private startsServer(root: TraceNode): boolean {
    const scopes = new Set([root.scope.id, ...[...itemsOf(root)].flatMap(({ item }) => (item.kind === 'call' && item.body ? [item.body.scope.id] : []))]);
    return [...scopes].some((id) => {
      const serves = /\.py$/.test(this.provider.scope(id)?.path ?? '') ? SERVES.python : SERVES.javascript;
      return this.provider.events(id).some((e) => e.type === 'call' && !e.target && serves.test(e.callee));
    });
  }

  /** every answer written in the reachable code that really leaves the server */
  private answersOf(root: TraceNode, ep: EntryPoint, way: Way): Answer[] {
    const request = { method: ep.method ?? '', path: ep.route ?? '' };
    return [...itemsOf(root)].flatMap(({ node, item }) =>
      item.kind === 'fact' && item.ev.type === 'response' && !node.background && !this.isCaught(node, item.ev.line) && canMeet(conditionsTo(root, item, way) ?? [], request)
        ? [{ status: item.ev.status, message: item.ev.message, ref: { path: node.scope.path, line: item.ev.line } }]
        : [],
    );
  }

  /** the answer belongs to an error that other code catches on its way out */
  private isCaught(node: TraceNode, line: number): boolean {
    let at: number | null = line;
    for (let n: TraceNode | null = node; n; at = n.callLine, n = n.parent) {
      const thrown = this.provider.events(n.scope.id).find((e) => e.line === at && e.type === 'throw');
      if (thrown?.type === 'throw') return caughtBy(this.provider, n, at, errorName(thrown.text)) !== null;
    }
    return false;
  }

  /** What has to be passed before the work starts. Only checks that can refuse count, not logging or reading the body. */
  guardsOf(ep: EntryPoint): Guard[] {
    return this.handlers.middleware(ep).flatMap(({ scope, shared }): Guard[] => {
      const trace = scope ? this.tracer.trace({ scopeId: entryOf(this.provider, scope.id) }) : null;
      const refusals = trace ? this.answersOf(trace, ep, wayOf(this.provider, [trace], ep.kind)).filter((a) => a.status !== null && a.status >= 400).filter(firstOfKind) : [];
      if (!scope || !refusals.length) return [];
      const who = !/^[\w$]+$/.test(scope.name) ? 'A check' : scope.symbol?.kind === 'class' ? `The check ${scope.name}` : `${scope.name}()`;
      const [first, ...more] = refusals.map((r) => answerText(r));
      const reasons = more.length ? `${[first, ...more].slice(0, 3).join('; ')}${more.length > 2 ? ` and ${more.length - 2} more` : ''}` : first;
      return [{ text: `${who} runs ${shared ? 'before every request to this server' : 'first'}. It can refuse: ${reasons}`, ref: { path: scope.path, line: scope.startLine, endLine: scope.endLine }, shared }];
    });
  }

  /** The service behind a request whose address is written somewhere else, found by following the address. */
  private serviceAt(path: string, line: number): string | null {
    if (!this.hosts) {
      this.hosts = new Map();
      for (const h of findHosts(this.ctx)) {
        const name = h.use === 'contacted' && h.sentAt ? resourceForHost(h.host)?.name : undefined;
        if (name) this.hosts.set(`${h.sentAt!.path}:${h.sentAt!.line}`, name);
      }
    }
    return this.hosts.get(`${path}:${line}`) ?? null;
  }
}

/** a middleware written as a class runs its `__call__` or `dispatch` */
function entryOf(p: ParsedFactProvider, scopeId: string): string {
  const s = p.symbol(scopeId);
  if (s?.kind !== 'class') return scopeId;
  return p.symbolsInFile(s.path).find((m) => m.parentId === s.id && /^(__call__|dispatch|process_request)$/.test(m.name))?.id ?? scopeId;
}

const firstOfKind = (a: Answer, i: number, all: Answer[]): boolean => all.findIndex((b) => b.status === a.status && b.message === a.message) === i;

export function refOf(ref: SourceRef): FactRef {
  return { path: ref.path, line: ref.startLine ?? null, ...(ref.endLine && ref.startLine && ref.endLine > ref.startLine ? { endLine: ref.endLine } : {}) };
}

/** the same effects of pieces of code that all run, each once; it happens only sometimes when that is so in each of them */
export function mergeEffects(lists: DoorEffect[][]): DoorEffect[] {
  const found = new Map<string, DoorEffect>();
  for (const e of lists.flat()) {
    const key = effectKey(e);
    const known = found.get(key);
    found.set(key, known ? joined(known, e) : e);
  }
  return inOrder([...found.values()]);
}

/** What several controls do of which a person uses one: it happens every time only when each of them always does it. */
export function effectsOfAny(lists: DoorEffect[][]): DoorEffect[] {
  const always = lists.map((list) => new Set(list.filter((e) => !e.sometimes).map(effectKey)));
  return mergeEffects(lists).map((e) => (always.every((keys) => keys.has(effectKey(e))) ? e : { ...e, sometimes: true }));
}

/** the effects of the programs that answer one address, each with the programs that have it */
export function versionEffects(lists: DoorEffect[][]): DoorEffect[] {
  return mergeEffects(lists.length > 1 ? lists.map((list, i) => list.map((e) => ({ ...e, versions: [i] }))) : lists);
}

/** the effects of code that runs only under a condition */
export const onlySometimes = (effects: DoorEffect[]): DoorEffect[] => effects.map((e) => (e.sometimes ? e : { ...e, sometimes: true }));

/** what is in the first list and not in the second */
export function effectsWithout(all: DoorEffect[], kept: DoorEffect[]): Pick<DoorEffect, 'kind' | 'target'>[] {
  const has = new Set(kept.map((e) => `${e.kind}|${e.target}`));
  return all.filter((e) => e.target !== null && !has.has(`${e.kind}|${e.target}`)).map(({ kind, target }) => ({ kind, target }));
}
