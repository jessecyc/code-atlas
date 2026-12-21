/**
 * Bounded call-graph walker that turns the facts of a scope (and everything it calls)
 * into flow steps.
 *
 * Phase 1 (expand): breadth-first expansion of resolved calls into a call tree, bounded by
 *   MAX_DEPTH and a shared step budget; recursion is detected and becomes a `loop` item.
 * Phase 2 (emit): depth-first linearization into a StepGraph. Steps that matter for
 *   understanding (data access, HTTP, AI, messaging, decisions with an exit, responses,
 *   validation, unresolved dispatch, and calls leading to them) stay on the primary path;
 *   plain helper calls deeper than the entry handler are grouped as expandable substeps.
 *
 * Control structure (structure.ts): arm-local steps sit behind `branch` (or `error`) transitions labelled
 * with the arm condition and only the arms that do not leave the function rejoin the main path; a catch
 * block is entered through an `error` transition from the first step of its try block and its own calls
 * hang off the catch step.
 */
import type { Evidence, FlowStep, FlowStepKind, SourceRef } from '@codeatlas/shared';
import { resourceForAiProvider, resourceForDataAccess, resourceForMessaging, resourceForUrl, type ResourceRef } from '../resources.js';
import {
  calleeName,
  calleeSegments,
  classifyUnresolvedCall,
  cleanConcepts,
  conceptsForAi,
  conceptsForData,
  conceptsFromName,
  stripCallChain,
  type CallClass,
  type Side,
} from './classify.js';
import { ClassFamily } from './class-family.js';
import type { GraphContext } from './graph-context.js';
import { displayUrl, plainUrl } from './match-route.js';
import type { StepGraph, StepInit, Tail } from './step-graph.js';
import {
  armLabel,
  caughtBy,
  clipTries,
  consumedByBranches,
  nest,
  readConds,
  readTries,
  stripKeyword,
  windowLines,
  wordIn,
  type ArmInfo,
  type CatchRegion,
  type CondEntry,
  type CondInfo,
  type Entry,
  type LineWindow,
  type TryEntry,
  type TryInfo,
} from './structure.js';
import { capitalize, code, extractStatusCode, humanize, preview, runTitle, sentenceFromIdentifier, splitWords, statusPhrase } from './text.js';
import {
  aiTitle,
  branchExitTitle,
  classifyDecision,
  errorName,
  dataStateChange,
  dataTitle,
  responseTitle,
  throwTitle,
  transactionTitle,
} from './titles.js';
import {
  MAX_DEPTH,
  MAX_STEPS,
  type BranchEvent,
  type CallEvent,
  type DataEvent,
  type FactEvent,
  type FactProvider,
  type HttpEvent,
  type MessagingEvent,
  type OpenEvent,
  type ProcessEvent,
  type ResponseEvent,
  type Scope,
  type SpliceGraph,
} from './types.js';

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface HttpMatch {
  /** steps of the matched backend route, or null when the route has no flow */
  graph: SpliceGraph | null;
  /** e.g. "POST /api/tasks" */
  label: string;
  score: number;
  /** why the graph is missing */
  reason?: string;
}

export interface ConsumerInfo {
  name: string;
  nodeId: string;
  componentId: string | null;
  flowId: string | null;
  flowName: string | null;
  ref?: SourceRef;
}

export interface WalkHooks {
  /** client-server stitching: match a client HTTP call to a backend route */
  matchHttp?: (ev: HttpEvent, scope: Scope) => HttpMatch | null;
  /** async hand-off: consumers of a channel */
  consumersOf?: (channel: string | null, via: string) => ConsumerInfo[];
}

/** start of the note about steps left out of the drawing */
const LIMIT_NOTE = 'Flow limited to the step limit';
/** Upper bound of call-tree items collected per walk before pruning to the step budget. */
const MAX_TREE_ITEMS = 400;

export interface WalkerOptions {
  side: Side;
  hooks?: WalkHooks;
  maxDepth?: number;
  maxSteps?: number;
}

export interface RootWalk {
  scopeId: string;
  /** step that represents entering the scope (trigger / middleware step); null = none */
  frameStepId: string | null;
  /** only events at or after this line (event consumers) */
  fromLine?: number;
  /** event lines to skip in the root scope (already represented by the trigger) */
  skipLines?: number[];
  /** root reached through an inferred resolution */
  inferred?: boolean;
  /** emit everything as expandable substeps of frameStepId (pipeline tasks, graph nodes) */
  asSubsteps?: boolean;
  /**
   * Only the root scope's facts inside these lines (a node:http branch that serves one route,
   * ParsedRoute.bodyRange). Catch/finally blocks of try statements that enclose the window are kept;
   * the dispatch condition at `dispatchLine` is not a step of the route.
   */
  window?: LineWindow;
}

// ---------------------------------------------------------------------------
// Call tree
// ---------------------------------------------------------------------------

type FactItem = Exclude<FactEvent, CallEvent>;

type TItem =
  | { t: 'fact'; ev: FactItem }
  | { t: 'cls'; ev: CallEvent; cls: CallClass }
  | { t: 'call'; ev: CallEvent; target: Scope; child: TNode | null; stop: null | 'depth' | 'budget' | 'loop'; inferred: boolean }
  | { t: 'ambiguous'; ev: CallEvent };

interface TNode {
  scope: Scope;
  depth: number;
  inferred: boolean;
  parent: TNode | null;
  items: TItem[];
  /** library / built-in calls summarized in the frame step description */
  library: string[];
  /** member calls on local objects of unknown type (summarized, not traced) */
  other: string[];
  truncated: boolean;
  filled: boolean;
  root: RootWalk | null;
  /** line of the call in the parent scope that entered this node */
  callLine: number | null;
  tries: TryInfo[];
  conds: CondInfo[];
}

// ---------------------------------------------------------------------------
// Walker
// ---------------------------------------------------------------------------

export class FlowWalker {
  private used = 0;
  private treeItems = 0;
  private capHit = false;
  /** labels of steps left out because of the step budget */
  private readonly omitted: string[] = [];
  private readonly maxDepth: number;
  private readonly maxSteps: number;
  private readonly family: ClassFamily;
  /** scope id -> stack of step ids that entered it (for loop transitions) */
  private readonly frameSteps = new Map<string, string[]>();
  truncated = false;
  /** any step resolved through inference */
  usedInference = false;
  /** files walked whose parser recorded no branch ranges (if/else, switch arms): stated in the flow rationale */
  readonly unstructured = new Set<string>();

  constructor(
    private readonly p: FactProvider,
    private readonly g: GraphContext,
    private readonly sg: StepGraph,
    private readonly opts: WalkerOptions,
  ) {
    this.maxDepth = opts.maxDepth ?? MAX_DEPTH;
    this.maxSteps = opts.maxSteps ?? MAX_STEPS;
    this.family = new ClassFamily(p);
  }

  get stepsUsed(): number {
    return this.used;
  }

  /** Walk one root scope and append its steps to the graph. */
  walk(root: RootWalk): void {
    const scope = this.p.scope(root.scopeId);
    if (!scope) return;
    this.treeItems = 0;
    const tree = this.expand(scope, root);
    this.used += this.prune(tree, Math.max(0, this.maxSteps - this.used));
    this.noteOmissions();
    if (root.frameStepId) this.pushFrame(scope.id, root.frameStepId);
    this.emitNode(tree, { primary: !(root.asSubsteps && root.frameStepId), frameStepId: root.frameStepId });
    if (root.frameStepId) this.popFrame(scope.id);
  }

  // -------------------------------------------------------------------------
  // Phase 1: expansion
  // -------------------------------------------------------------------------

  private newNode(scope: Scope, depth: number, inferred: boolean, parent: TNode | null, root: RootWalk | null, callLine: number | null = null): TNode {
    return { scope, depth, inferred, parent, items: [], library: [], other: [], truncated: false, filled: false, root, callLine, tries: [], conds: [] };
  }

  /** tries and conditionals of a scope; only lines of the window count in a windowed walk */
  private readStructure(node: TNode, events: FactEvent[]): FactEvent[] {
    const { tries, unlocated } = readTries(this.p, node.scope, events);
    node.tries = tries;
    for (const line of unlocated) {
      this.sg.gap('same-line-branches', `The catch block of the try statement at ${node.scope.path}:${line} could not be located; calls after that line may belong to it and are shown as if they always ran.`, this.ref(node.scope.path, line));
    }
    const window = node.root?.window;
    const inWindow = window ? windowLines(window, tries) : () => true;
    const kept = window ? events.filter((e) => e.line !== null && inWindow(e.line) && !(e.type === 'branch' && e.line === window.dispatchLine)) : events;
    const { conds, exact } = readConds(this.p, node.scope, kept, (line) => inWindow(line) && line !== window?.dispatchLine);
    if (!exact && kept.length > 1) this.unstructured.add(node.scope.path);
    node.conds = conds;
    clipTries(tries, conds);
    return kept;
  }

  private onPath(node: TNode, scopeId: string): boolean {
    for (let n: TNode | null = node; n; n = n.parent) if (n.scope.id === scopeId) return true;
    return false;
  }

  private expand(scope: Scope, root: RootWalk): TNode {
    const top = this.newNode(scope, 0, !!root.inferred, null, root);
    const queue: TNode[] = [top];
    while (queue.length) {
      const node = queue.shift()!;
      this.fill(node, queue);
    }
    return top;
  }

  private classifyCtx(scope: Scope) {
    const cls = scope.symbol?.parentId ? this.p.scope(scope.symbol.parentId)?.symbol : undefined;
    return {
      side: this.opts.side,
      path: scope.path,
      params: this.p.params(scope.id),
      isExternalRoot: (id: string) => this.p.isExternalRoot(scope.path, id),
      isLocalName: (name: string) => this.p.isLocalName?.(scope.path, name) ?? false,
      inheritsFromLibrary: cls?.kind === 'class' && this.family.inheritsFromLibrary(cls),
    };
  }

  private fill(node: TNode, queue: TNode[]): void {
    node.filled = true;
    let events = this.p.events(node.scope.id);
    if (node.root) {
      const { fromLine, skipLines } = node.root;
      if (fromLine !== undefined) events = events.filter((e) => e.line === null || e.line >= fromLine);
      if (skipLines?.length) events = events.filter((e) => e.line === null || !skipLines.includes(e.line) || (e.type === 'call' && !!e.target));
    }
    events = this.readStructure(node, events);
    const { consumed } = consumedByBranches(events);
    const cx = this.classifyCtx(node.scope);
    // `res.status(201).json(x)` is often recorded as two calls on one line: keep the status for the response
    const statusByLine = new Map<number, number>();
    for (const e of events) {
      if (e.type !== 'call' || e.line === null || e.target) continue;
      if (/\.(status|sendStatus|code)$/.test(stripCallChain(e.callee)) && /^\s*\d{3}\s*$/.test(e.args ?? '')) statusByLine.set(e.line, Number(e.args!.trim()));
    }
    const hasData = events.some((e) => e.type === 'data');
    const answered = answeredLines(events);
    for (const ev of events) {
      if (consumed.has(ev) || ev.type === 'sent' || ev.type === 'server' || (ev.type === 'response' && answered(ev))) continue;
      if (this.treeItems >= MAX_TREE_ITEMS) {
        node.truncated = true;
        this.truncated = true;
        this.capHit = true;
        break;
      }
      if (ev.type !== 'call') {
        node.items.push({ t: 'fact', ev });
        this.treeItems++;
        continue;
      }
      const target = ev.target && ev.resolution !== 'none' ? this.p.scope(ev.target) : null;
      if (target?.symbol?.kind === 'class' && /(Error|Exception)$/.test(target.name)) {
        // constructing an error object is part of the throw that follows, not a step of its own
        pushUnique(node.library, `new ${target.name}`);
        continue;
      }
      if (target) {
        const inferred = node.inferred || ev.resolution === 'inferred';
        let stop: null | 'depth' | 'budget' | 'loop' = null;
        let child: TNode | null = null;
        if (this.onPath(node, target.id)) {
          if (ev.resolution === 'inferred') {
            // a recursion that rests on a name-only match is not evidence of recursion (CONF-6):
            // show the call as unresolved instead of fabricating a loop
            node.items.push({
              t: 'cls',
              ev,
              cls: {
                kind: 'unresolved',
                reason: `it was matched to \`${target.qualifiedName}\` by name only, and it would call itself then; what stands before the dot is decided while the program runs, so the call is not followed`,
              },
            });
            this.treeItems++;
            continue;
          }
          stop = 'loop';
        } else if (node.depth + 1 > this.maxDepth) stop = 'depth';
        else {
          child = this.newNode(target, node.depth + 1, inferred, node, null, ev.line);
          queue.push(child);
        }
        node.items.push({ t: 'call', ev, target, child, stop, inferred: ev.resolution === 'inferred' });
        this.treeItems++;
        continue;
      }
      if (ev.candidates?.length) {
        node.items.push({ t: 'ambiguous', ev });
        this.treeItems++;
        continue;
      }
      const cls = classifyUnresolvedCall(ev.callee, ev.args, cx);
      // `begin` and `commit` are common names: they mean a database only next to database work
      if ((cls.kind === 'transaction' || cls.kind === 'commit') && !hasData) {
        pushUnique(node.other, stripCallChain(ev.callee));
        continue;
      }
      if (cls.kind === 'response' && cls.status === undefined && ev.line !== null && statusByLine.has(ev.line)) cls.status = statusByLine.get(ev.line);
      if (cls.kind === 'noise') {
        pushUnique(node.library, stripCallChain(ev.callee));
        continue;
      }
      if (cls.kind === 'other-member') {
        pushUnique(node.other, stripCallChain(ev.callee));
        continue;
      }
      if (cls.kind === 'library' && node.depth > 0) {
        pushUnique(node.library, stripCallChain(ev.callee));
        continue;
      }
      node.items.push({ t: 'cls', ev, cls });
      this.treeItems++;
    }
  }

  // -------------------------------------------------------------------------
  // Step budget
  // -------------------------------------------------------------------------

  /**
   * Keep at most `budget` items: significant ones first (data access, HTTP, AI, messaging,
   * decisions with an exit, responses, unresolved dispatch and the calls leading to them), then
   * plain calls; shallower before deeper. Returns the number kept; omitted items are reported.
   */
  private prune(root: TNode, budget: number): number {
    const sig: { item: TItem; depth: number }[] = [];
    const plain: { item: TItem; depth: number }[] = [];
    const visit = (n: TNode) => {
      for (const item of n.items) {
        (this.itemSignificant(item) ? sig : plain).push({ item, depth: n.depth });
        if (item.t === 'call' && item.child) visit(item.child);
      }
    };
    visit(root);
    const { keep, add } = this.keeper(root, budget);
    // Plain calls: prefer calls that reach a file not yet represented (so the flow shows the
    // architecture it crosses), then non-constructor calls (bare data-class construction is the
    // least informative step), then shallower before deeper.
    const fileOf = (it: TItem): string | null => (it.t === 'call' ? it.target.path : null);
    const isCtor = (it: TItem): boolean => it.t === 'call' && it.target.symbol?.kind === 'class';
    const seenFiles = new Set<string>([root.scope.path]);
    for (const x of sig) {
      const f = fileOf(x.item);
      if (f) seenFiles.add(f);
    }
    for (const x of [...sig].sort((a, b) => a.depth - b.depth)) add(x.item);
    const rest = [...plain];
    while (keep.size < budget && rest.length) {
      rest.sort((a, b) => {
        const fa = fileOf(a.item);
        const fb = fileOf(b.item);
        const na = fa && !seenFiles.has(fa) ? 0 : 1;
        const nb = fb && !seenFiles.has(fb) ? 0 : 1;
        if (na !== nb) return na - nb;
        const ca = isCtor(a.item) ? 1 : 0;
        const cb = isCtor(b.item) ? 1 : 0;
        if (ca !== cb) return ca - cb;
        return a.depth - b.depth;
      });
      const next = rest.shift()!;
      add(next.item);
      const f = fileOf(next.item);
      if (f) seenFiles.add(f);
    }
    const apply = (n: TNode) => {
      const before = n.items.length;
      n.items = n.items.filter((it) => {
        if (keep.has(it)) return true;
        this.omitted.push(itemLabel(it));
        return false;
      });
      if (n.items.length < before) {
        n.truncated = true;
        this.truncated = true;
      }
      for (const it of n.items) if (it.t === 'call' && it.child) apply(it.child);
    };
    apply(root);
    return keep.size;
  }

  /**
   * Collects the kept items. An item needs the calls that lead to it, so it is added only when it fits together
   * with the calls that are still missing.
   */
  private keeper(root: TNode, budget: number): { keep: Set<TItem>; add: (it: TItem) => void } {
    const ledBy = new Map<TItem, TItem>();
    const index = (n: TNode, by: TItem | null) => {
      for (const it of n.items) {
        if (by) ledBy.set(it, by);
        if (it.t === 'call' && it.child) index(it.child, it);
      }
    };
    index(root, null);
    const keep = new Set<TItem>();
    const add = (item: TItem) => {
      const chain: TItem[] = [];
      for (let it: TItem | undefined = item; it && !keep.has(it); it = ledBy.get(it)) chain.push(it);
      if (keep.size + chain.length <= budget) for (const it of chain) keep.add(it);
    };
    return { keep, add };
  }

  /** one consolidated gap describing everything left out by the bounds */
  private noteOmissions(): void {
    if (!this.omitted.length && !this.capHit) return;
    this.sg.gaps = this.sg.gaps.filter((g) => !g.text.startsWith(LIMIT_NOTE));
    const names = [...new Set(this.omitted)];
    const shown = names.slice(0, 6).join(', ');
    this.sg.gap(
      'display-limit',
      `${LIMIT_NOTE} (${this.maxSteps}): ${this.omitted.length} more step${this.omitted.length === 1 ? '' : 's'} not shown` +
        (names.length ? ` (${shown}${names.length > 6 ? ', ...' : ''})` : '') +
        (this.capHit ? '; the call tree was also cut while it was being collected' : '') +
        '. Open the code to see them.',
    );
  }

  // -------------------------------------------------------------------------
  // Significance
  // -------------------------------------------------------------------------

  private readonly sigMemo = new Map<TNode, boolean>();

  private significant(node: TNode): boolean {
    const memo = this.sigMemo.get(node);
    if (memo !== undefined) return memo;
    this.sigMemo.set(node, false); // guard
    const v = node.truncated || node.items.some((i) => this.itemSignificant(i));
    this.sigMemo.set(node, v);
    return v;
  }

  private itemSignificant(i: TItem): boolean {
    switch (i.t) {
      case 'fact':
        return i.ev.type === 'branch' ? i.ev.outcome === 'return' || i.ev.outcome === 'throw' : true;
      case 'cls':
        return i.cls.kind !== 'library' && i.cls.kind !== 'handed-in';
      case 'ambiguous':
        return true;
      case 'call': {
        if (i.stop) return true;
        const k = this.callKind(i.target);
        if (k === 'validate' || k === 'render') return true;
        return i.child ? this.significant(i.child) || !i.child.filled : false;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Phase 2: emission
  // -------------------------------------------------------------------------

  private pushFrame(scopeId: string, stepId: string) {
    if (!this.frameSteps.has(scopeId)) this.frameSteps.set(scopeId, []);
    this.frameSteps.get(scopeId)!.push(stepId);
  }

  private popFrame(scopeId: string) {
    this.frameSteps.get(scopeId)?.pop();
  }

  private ref(path: string, startLine?: number | null, endLine?: number | null, symbol?: string): SourceRef {
    const r: SourceRef = { revisionId: this.p.revisionId, path, kind: 'code' };
    if (startLine && startLine > 0) {
      r.startLine = startLine;
      r.endLine = endLine && endLine >= startLine ? endLine : startLine;
    }
    if (symbol && symbol !== '<module>') r.symbol = symbol;
    return r;
  }

  private scopeRef(s: Scope): SourceRef {
    return this.ref(s.path, s.startLine, s.endLine, s.qualifiedName);
  }

  private evidence(node: TNode, refs: SourceRef[], heuristic?: string): Evidence {
    if (node.inferred || heuristic) {
      const rationale = [heuristic, node.inferred ? "Part of code reached through an inferred resolution (see the flow's evidence rationale)." : '']
        .filter(Boolean)
        .join(' ');
      return { status: 'inferred', method: 'heuristic', refs, rationale };
    }
    return { status: 'source-confirmed', method: 'deterministic', refs };
  }

  private acting(node: TNode): { nodeId: string; componentId: string | null } {
    return { nodeId: this.g.nodeFor(node.scope.symbol?.id ?? null, node.scope.path), componentId: this.g.componentOf(node.scope.path) };
  }

  private resourceNode(res: ResourceRef | null, fallback: string): { id: string; exists: boolean } {
    if (res && this.g.has(res.id)) return { id: res.id, exists: true };
    return { id: fallback, exists: false };
  }

  /** place a step: primary path or substep of the current frame step */
  private put(c: Container, init: StepInit, primary: boolean): FlowStep {
    if (c.primary && primary) return this.sg.primary(init);
    if (c.frameStepId) return this.sg.substep(c.frameStepId, init);
    return this.sg.primary(init);
  }

  /** anchor for an error alternative: last primary step, else the frame step */
  private anchor(c: Container): string | null {
    if (c.primary && this.sg.tails.length) return this.sg.tails[this.sg.tails.length - 1].id;
    return c.frameStepId ?? (this.sg.tails[0]?.id ?? null);
  }

  /** like anchor(), plus the branch condition when the alternative is the first thing inside a branch */
  private errorAnchor(c: Container): { id: string; condition?: string } | null {
    const id = this.anchor(c);
    if (!id) return null;
    const t = c.primary && this.sg.tails.length === 1 ? this.sg.tails[0] : undefined;
    return t && t.id === id && t.kind !== 'normal' && t.condition ? { id, condition: t.condition } : { id };
  }

  private callKind(target: Scope): FlowStepKind {
    const words = splitWords(target.name);
    const first = words[0] === 'handle' || words[0] === 'on' ? words[1] : words[0];
    if (/^(validate|validator|sanitize|check|verify|assert|ensure)$/.test(first ?? '') || /valid/i.test(target.name) && !/invalidat/i.test(target.name)) return 'validate';
    if (this.opts.side === 'client' && /^(render|draw|display|show|refresh|paint|update)$/.test(first ?? '') && /render|draw|display|show|list|view|ui|dom|page|table|item/i.test(target.name)) {
      return 'render';
    }
    if (/^(format|map|transform|convert|serialize|normalize|parse|to|build|compute|calculate|score|rank|fuse|merge|aggregate|summarize|chunk|tokenize|embed)$/.test(first ?? '')) return 'transform';
    return 'call';
  }

  private emitNode(node: TNode, outer: Container): void {
    this.emitSeq(node, nest(node.items, node.conds, node.tries), outer);
  }

  private emitSeq(node: TNode, entries: Entry<TItem>[], c: Container): void {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.t === 'cond') {
        this.emitCond(node, e, c);
        continue;
      }
      if (e.t === 'try') {
        this.emitTry(node, e, c);
        continue;
      }
      const item = e.item;
      const txCall = item.t === 'cls' && item.cls.kind === 'transaction';
      const txData = item.t === 'fact' && item.ev.type === 'data' && isTransactionMarker(item.ev);
      if (txCall || txData) {
        // the data access that directly follows a transaction is what runs inside it (EXP-3)
        const group: DataEvent[] = [];
        while (i + 1 < entries.length) {
          const nx = entries[i + 1];
          if (nx.t !== 'item' || nx.item.t !== 'fact' || nx.item.ev.type !== 'data' || isTransactionMarker(nx.item.ev)) break;
          i++;
          if (/^\s*(commit|rollback)\b/i.test(nx.item.ev.statement ?? '')) break;
          group.push(nx.item.ev);
        }
        const text = item.t === 'cls' ? item.ev.callee : (item.ev as DataEvent).statement ?? 'transaction';
        this.emitTransaction(node, { line: item.ev.line, text, wrapper: txData }, group, c);
        continue;
      }
      switch (item.t) {
        case 'call':
          this.emitCall(node, item, c);
          break;
        case 'ambiguous':
          this.emitAmbiguous(node, item.ev, c);
          break;
        case 'cls':
          this.emitClassified(node, item.ev, item.cls, c);
          break;
        case 'fact':
          this.emitFact(node, item.ev, c);
          break;
      }
    }
  }

  /**
   * A conditional: the decision, then each arm behind a `branch` (or `error`) transition labelled with
   * its condition. Arms that do not leave the function rejoin the main path after the construct; when
   * no arm has to run, a `normal` transition from the decision skips them ("otherwise").
   */
  private emitCond(node: TNode, e: CondEntry<TItem>, c: Container): void {
    this.emitSeq(node, e.pre, c);
    const cond = e.cond;
    const b = cond.branch && (cond.branch.outcome === 'return' || cond.branch.outcome === 'throw') ? cond.branch : undefined;
    if (!e.arms.some((x) => x.body.length) && !e.unknown.length) {
      // nothing happens inside the arms: an early exit (or nothing) as before
      if (cond.branch) this.emitBranch(node, cond.branch, c);
      return;
    }
    const labels = e.arms.map((x) => armLabel(cond, x.arm));
    const shown = labels.filter((_, i) => e.arms[i].body.length || e.arms[i].arm.exits === 'return' || e.arms[i].arm.exits === 'throw' || (i === 0 && !!b));
    const extra = cond.exact
      ? ''
      : ' The extent of the branch was reconstructed from its exit statement (the parser recorded no branch ranges for this file).';
    const decision = this.put(
      c,
      this.decisionInit(node, cond.condition, cond.line, b, {
        switchLike: cond.kind === 'switch' || cond.kind === 'match',
        description: `\`${node.scope.qualifiedName}\` checks ${code(cond.condition)} at line ${cond.line} and runs only the matching branch (${shown.map((l) => code(l)).join(', ')})${cond.exhaustive ? '' : '; when none applies it continues without them'}. Steps inside a branch happen only when its condition holds.${extra}`,
      }),
      true,
    );
    if (!c.primary) {
      // inside an expandable step: arms become substeps that say when they run
      e.arms.forEach((x, i) => {
        const before = this.sg.steps.length;
        this.emitSeq(node, x.body, c);
        for (const s of this.sg.steps.slice(before)) s.description = `${s.description} (Only when ${code(labels[i])}.)`;
        if (i === 0 && b) this.exitStep(node, b, c, decision.id);
      });
      if (e.unknown.length) {
        const before = this.sg.steps.length;
        this.emitSeq(node, e.unknown, c);
        for (const s of this.sg.steps.slice(before)) s.description = `${s.description} (Inside one branch of ${code(cond.condition)}; which one is not determined.)`;
      }
      return;
    }
    const ends: Tail[] = [];
    const skips: string[] = [];
    e.arms.forEach((x, i) => {
      const exitBranch = i === 0 ? b : undefined;
      const exits = !!exitBranch || x.arm.exits === 'return' || x.arm.exits === 'throw';
      if (!x.body.length && !exits) {
        skips.push(labels[i]);
        return;
      }
      const isError = exitBranch ? this.exitIsError(exitBranch) : x.arm.exits === 'throw';
      this.sg.tails = [{ id: decision.id, kind: isError ? 'error' : 'branch', condition: preview(labels[i], 120) }];
      const before = this.sg.steps.length;
      this.emitSeq(node, x.body, c);
      // helper calls of the branch that were grouped into an expandable step still say when they run
      for (const s of this.sg.steps.slice(before)) if (s.isSubstep && !/\(Only when /.test(s.description)) s.description = `${s.description} (Only when ${code(labels[i])}.)`;
      if (exits) {
        // `return sendJson(res, 400, ...)`: the exit statement is already a step of the branch (a project call)
        const represented =
          !!exitBranch &&
          exitBranch.outcome === 'return' &&
          x.body.some((en) => en.t === 'item' && en.item.t === 'call' && wordIn(calleeName(en.item.ev.callee), exitBranch.outcomeText ?? ''));
        if (exitBranch && !represented) this.exitStep(node, exitBranch, c, null);
        else if (!exitBranch && !x.body.length) this.genericExit(node, x.arm, labels[i], c);
        // the function is left here: nothing continues from this arm
      } else ends.push(...this.sg.tails);
    });
    if (e.unknown.length) {
      this.sg.tails = [{ id: decision.id, kind: 'branch', condition: `one of the branches of ${preview(cond.condition, 60)} (which one is not determined)` }];
      this.emitSeq(node, e.unknown, c);
      ends.push(...this.sg.tails);
      const lines = [...new Set(entryLines(e.unknown))].join(', ');
      this.sg.gap(
        'same-line-branches',
        `${node.scope.path}:${lines}: these calls share a line with several branches of ${code(cond.condition)}, so it is not known which branch runs them.`,
        this.ref(node.scope.path, cond.line),
      );
    }
    if (!cond.exhaustive || skips.length) {
      ends.push({ id: decision.id, kind: 'normal', condition: cond.exhaustive ? preview(skips.join(' / '), 120) : 'otherwise' });
    }
    const seen = new Set<string>();
    this.sg.tails = ends.filter((t) => {
      const k = `${t.id}|${t.kind}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  /**
   * A try statement: the try body on the current path; each catch block is entered through an `error`
   * transition from the first step of the try body (never as a normal continuation after its last
   * step), and its own steps hang off the catch step. The finally block runs on the main path.
   */
  private emitTry(node: TNode, e: TryEntry<TItem>, c: Container): void {
    const tailsBefore = c.primary ? [...this.sg.tails] : [];
    const fallbackAnchor = this.anchor(c);
    const before = this.sg.steps.length;
    this.emitSeq(node, e.body, c);
    const created = this.sg.steps.slice(before).filter((s) => (c.primary ? !s.isSubstep : true));
    const entry =
      created.find((s) => tailsBefore.some((t) => this.sg.get(t.id)?.next.some((n) => n.stepId === s.id && n.kind !== 'error'))) ??
      created.find((s) => s.kind !== 'error') ??
      null;
    for (const k of e.catches) {
      // an empty handler (only logging/library calls) gets a step only when a throw is linked to it
      if (!k.body.length) continue;
      const r = k.region;
      const step = this.catchStep(node, r, c);
      if (c.primary) {
        const from = entry?.id ?? fallbackAnchor;
        const cond = `${r.types ? `${r.types.join(' or ')} raised` : 'an error is raised'} in the try block (line ${r.tryLine}${r.tryEnd > r.tryLine && Number.isFinite(r.tryEnd) ? `-${r.tryEnd}` : ''})`;
        if (from && from !== step.id) this.sg.link(from, step.id, 'error', cond);
        const saved = this.sg.tails;
        this.sg.tails = [{ id: step.id, kind: 'normal' }];
        this.emitSeq(node, k.body, { primary: true, frameStepId: step.id });
        for (const t of this.sg.tails) {
          const st = this.sg.get(t.id);
          if (st && !st.next.some((x) => x.kind === 'error') && !this.sg.errorEnds.includes(t.id)) this.sg.errorEnds.push(t.id);
        }
        this.sg.tails = saved;
      } else {
        this.emitSeq(node, k.body, { primary: false, frameStepId: step.id });
      }
    }
    this.emitSeq(node, e.fin, c);
  }

  /** append "also uses ..." information to a frame step after its children were emitted */
  private summarize(stepId: string | null, node: TNode): void {
    if (!stepId) return;
    const step = this.sg.get(stepId);
    if (!step) return;
    const parts: string[] = [];
    if (node.library.length) parts.push(`Calls of libraries and the language itself: ${node.library.slice(0, 6).map((x) => `\`${x}\``).join(', ')}${node.library.length > 6 ? ', …' : ''}.`);
    if (node.other.length) {
      parts.push(
        `Calls that could not be followed: ${node.other.slice(0, 6).map((x) => `\`${x}\``).join(', ')}${node.other.length > 6 ? ', …' : ''}.`,
      );
    }
    if (parts.length) step.description = `${step.description} ${parts.join(' ')}`.trim();
  }

  // --- calls -------------------------------------------------------------------

  private emitCall(node: TNode, item: Extract<TItem, { t: 'call' }>, c: Container): void {
    const { ev, target } = item;
    const caller = this.acting(node);
    const nodeId = this.g.nodeFor(target.symbol?.id ?? null, target.path);
    const componentId = this.g.componentOf(target.path);
    const callSite = ev.line ? this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName) : null;
    const defRef = this.scopeRef(target);
    const refs = callSite ? [callSite, defRef] : [defRef];
    let kind = this.callKind(target);
    const where = `\`${target.qualifiedName}\` (${target.path}:${target.startLine}${target.endLine > target.startLine ? `-${target.endLine}` : ''})`;
    const from = ev.line ? ` from line ${ev.line} of \`${node.scope.qualifiedName}\`` : ` from \`${node.scope.qualifiedName}\``;
    let description = `Calls ${where}${from}.`;
    if (target.symbol?.doc) description += ` Documented as: "${preview(target.symbol.doc, 160)}".`;
    const isClass = target.symbol?.kind === 'class';
    let title = isClass ? `Create ${/^[AEIOU]/.test(target.name) ? 'an' : 'a'} ${target.name} object` : runTitle(target.name);
    const parentName = target.symbol?.parentId ? this.p.scope(target.symbol.parentId)?.name : undefined;
    if (!isClass && parentName && !/\s/.test(title)) title = `${title} (${parentName})`;
    if (item.inferred) {
      description += ` The call is written as ${code(ev.callee)}; the target is inferred.`;
      this.usedInference = true;
    }
    if (item.stop === 'loop') {
      kind = 'loop';
      title = `Repeat: ${title.charAt(0).toLowerCase()}${title.slice(1)} (recursive call)`;
      description += ' This calls a function that is already running higher up in this flow (recursion or a call cycle); the flow does not expand it again.';
    } else if (item.stop === 'depth') {
      description += ` Not expanded: the call-depth limit (${this.maxDepth}) was reached.`;
      this.sg.gap('display-limit', `Call depth limit (${this.maxDepth}) reached at ${code(ev.callee)} in ${node.scope.path}${ev.line ? `:${ev.line}` : ''}; deeper calls are not shown.`, callSite ?? undefined);
    } else if (item.child && (!item.child.filled || item.child.truncated)) {
      description += ` Some steps inside are not shown: the flow is limited to ${this.maxSteps} steps.`;
    }
    const heuristic = item.inferred ? ev.rationale ?? 'Target inferred from the method name.' : undefined;
    const edge = this.g.edgeBetween(caller.nodeId, nodeId, ['calls']) ?? this.g.edgeBetween(caller.nodeId, nodeId, ['imports']);
    const concepts = cleanConcepts([
      ...conceptsFromName(target.name),
      kind === 'validate' ? 'input-validation' : null,
      kind === 'render' ? (/\.(jsx|tsx)$/.test(target.path) ? 'react-components' : 'dom-and-events') : null,
    ]);
    const init: StepInit = {
      title,
      description,
      kind,
      nodeId,
      componentId,
      fromNodeId: caller.nodeId,
      edgeId: edge?.id,
      ref: defRef,
      inputs: ev.args ? `Arguments: ${preview(ev.args, 120)}` : target.symbol?.signature ? `Signature: ${preview(target.symbol.signature, 120)}` : undefined,
      concepts,
      evidence: this.evidence(node, refs, heuristic),
    };
    if (item.inferred && init.evidence.status === 'source-confirmed') init.evidence = { status: 'inferred', method: 'heuristic', refs, rationale: heuristic };

    const sig = this.itemSignificant(item) || node.depth === 0;
    const step = this.put(c, init, sig);
    if (item.stop === 'loop') {
      const stack = this.frameSteps.get(target.id);
      const back = stack?.length ? stack[stack.length - 1] : null;
      if (back) this.sg.link(step.id, back, 'loop', `calls \`${target.name}\` again`);
    }
    if (item.child) {
      const childContainer: Container = { primary: c.primary && (sig || node.depth === 0) && !step.isSubstep, frameStepId: step.id };
      this.pushFrame(target.id, step.id);
      this.emitNode(item.child, childContainer);
      this.popFrame(target.id);
      this.summarize(step.id, item.child);
    }
  }

  private emitAmbiguous(node: TNode, ev: CallEvent, c: Container): void {
    const a = this.acting(node);
    const names = (ev.candidates ?? []).map((id) => this.p.scope(id)?.qualifiedName ?? id);
    const where = `${node.scope.path}${ev.line ? `:${ev.line}` : ''}`;
    this.put(
      c,
      {
        title: `Unresolved call: ${stripCallChain(ev.callee)}`,
        description: `${code(ev.callee)} could refer to several project functions (${names.join(', ')}); the receiver's type is only known at runtime, so the flow does not guess.`,
        kind: 'unresolved',
        nodeId: a.nodeId,
        componentId: a.componentId,
        ref: this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName),
        concepts: [],
        evidence: { status: 'unknown', method: 'deterministic', refs: [this.ref(node.scope.path, ev.line, ev.line)], rationale: 'Multiple candidate targets; not resolved statically.' },
      },
      true,
    );
    this.sg.gap('ambiguous-call', `Ambiguous call ${code(ev.callee)} at ${where}: candidates ${names.join(', ')}.`, this.ref(node.scope.path, ev.line));
  }

  // --- classified unresolved calls -------------------------------------------------

  private emitClassified(node: TNode, ev: CallEvent, cls: CallClass, c: Container): void {
    const a = this.acting(node);
    const site = this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName);
    const base = { nodeId: a.nodeId, componentId: a.componentId, ref: site };
    const name = calleeName(ev.callee);
    switch (cls.kind) {
      case 'response': {
        const status = cls.status;
        const json = /json|jsonify|JSONResponse/i.test(ev.callee);
        const title = responseTitle(status, ev.args, { render: cls.render, redirect: cls.redirect, json });
        const concepts = cleanConcepts(['http', json ? 'json' : null, 'rest-api']);
        if (status && status >= 400) {
          const anchor = this.errorAnchor(c);
          const init: StepInit = {
            ...base,
            title,
            description: `\`${node.scope.qualifiedName}\` sends an error response at line ${ev.line ?? '?'}: ${code(ev.callee + (ev.args ? `(${ev.args})` : '()'))}.`,
            kind: 'error',
            outputs: ev.args ? preview(ev.args, 120) : undefined,
            concepts: cleanConcepts(['error-handling', ...concepts]),
            evidence: this.evidence(node, [site]),
          };
          if (anchor) this.sg.alternative(anchor.id, init, 'error', anchor.condition);
          else this.put(c, init, true);
          return;
        }
        this.put(
          c,
          {
            ...base,
            title,
            description: `\`${node.scope.qualifiedName}\` sends the HTTP response at line ${ev.line ?? '?'}: ${code(ev.callee + (ev.args ? `(${ev.args})` : '()'))}.${status ? '' : ' The status code is not written explicitly (framework default, usually 200).'}`,
            kind: cls.render ? 'render' : 'return',
            outputs: ev.args ? preview(ev.args, 120) : undefined,
            concepts,
            evidence: this.evidence(node, [site]),
          },
          true,
        );
        return;
      }
      case 'error-forward': {
        const init: StepInit = {
          ...base,
          title: 'Pass the error to the error handler',
          description: `\`${node.scope.qualifiedName}\` calls ${code(`next(${ev.args ?? ''})`)} at line ${ev.line ?? '?'}, which hands the error to the framework's error-handling middleware.`,
          kind: 'error',
          concepts: cleanConcepts(['error-handling', 'middleware']),
          evidence: this.evidence(node, [site]),
        };
        const step = this.put(c, init, true);
        this.linkErrorHandler(step, node, true);
        return;
      }
      case 'validate': {
        const segs = calleeSegments(ev.callee);
        const args = ev.args ?? '';
        const what = /req(uest)?\.body|\bbody\b/.test(args) ? 'the request body' : /query/.test(args) ? 'the query parameters' : /params/.test(args) ? 'the path parameters' : 'the input';
        const title = /valid/i.test(name) ? sentenceFromIdentifier(name) : `Validate ${what}${segs.length > 1 ? ` against \`${segs[0]}\`` : ''}`;
        this.put(
          c,
          {
            ...base,
            title,
            description: `Validation call ${code(ev.callee + `(${args})`)} at line ${ev.line ?? '?'}; its implementation is outside the analyzed project code or could not be resolved.`,
            kind: 'validate',
            inputs: args ? preview(args, 120) : undefined,
            concepts: cleanConcepts(['input-validation']),
            evidence: { status: 'inferred', method: 'heuristic', refs: [site], rationale: `Classified as validation from the call name ${code(ev.callee)}.` },
          },
          true,
        );
        return;
      }
      case 'commit':
        this.put(
          c,
          {
            ...base,
            title: 'Commit the database transaction',
            description: `${code(ev.callee)} at line ${ev.line ?? '?'} makes the pending database changes permanent.`,
            kind: 'write',
            concepts: cleanConcepts(['database-transactions']),
            evidence: { status: 'inferred', method: 'heuristic', refs: [site], rationale: 'Classified from the call name `commit`.' },
          },
          true,
        );
        return;
      case 'render':
        this.put(
          c,
          {
            ...base,
            title: /^set[A-Z]/.test(name) ? `Update the ${humanize(name.slice(3))} state (re-render)` : sentenceFromIdentifier(name),
            description: `${code(ev.callee)} at line ${ev.line ?? '?'} updates what the user sees.`,
            kind: 'render',
            concepts: cleanConcepts([/^set[A-Z]/.test(name) ? 'react-hooks' : 'dom-and-events']),
            evidence: { status: 'inferred', method: 'heuristic', refs: [site], rationale: 'Classified as a UI update from the call name.' },
          },
          true,
        );
        return;
      case 'listen': {
        const port = /\b(\d{2,5})\b/.exec(ev.args ?? '')?.[1];
        this.put(
          c,
          {
            ...base,
            title: `Start the HTTP server${port ? ` on port ${port}` : ''}`,
            description: `${code(ev.callee + `(${ev.args ?? ''})`)} at line ${ev.line ?? '?'} starts listening for requests.${port ? '' : ' The port comes from configuration or a variable.'}`,
            kind: 'call',
            concepts: cleanConcepts(['http', 'client-server-model']),
            evidence: this.evidence(node, [site]),
          },
          true,
        );
        return;
      }
      case 'library':
        this.put(
          c,
          {
            ...base,
            title: `Call ${stripCallChain(ev.callee)} (library)`,
            description: `Calls ${code(ev.callee)} from the library \`${cls.pkg}\` at line ${ev.line ?? '?'}. The code of the library is not part of this project.`,
            kind: 'call',
            inputs: ev.args ? `Arguments: ${preview(ev.args, 120)}` : undefined,
            concepts: cleanConcepts(conceptsFromName(ev.callee)),
            evidence: this.evidence(node, [site]),
          },
          node.depth === 0,
        );
        return;
      case 'handed-in': {
        const why = `${cls.what} is handed in by the code that uses \`${node.scope.qualifiedName}\`; what runs is decided there`;
        this.put(
          c,
          {
            ...base,
            title: `Run ${cls.what}, which is handed in`,
            description: `${code(ev.callee)} is called at line ${ev.line ?? '?'}. ${capitalize(why)}.`,
            kind: 'call',
            concepts: [],
            evidence: this.evidence(node, [site]),
          },
          node.depth === 0,
        );
        this.sg.gap('callback-param', `At ${node.scope.path}${ev.line ? `:${ev.line}` : ''}, ${why}.`, site);
        return;
      }
      case 'unresolved': {
        this.put(
          c,
          {
            ...base,
            title: `Unresolved call: ${stripCallChain(ev.callee)}`,
            description: `${code(ev.callee)} at line ${ev.line ?? '?'} could not be followed: ${cls.reason}.`,
            kind: 'unresolved',
            concepts: [],
            evidence: { status: 'unknown', method: 'deterministic', refs: [site], rationale: cls.reason },
          },
          true,
        );
        this.sg.gap(calleeSegments(ev.callee).length > 1 ? 'unresolved-call' : 'missing-definition', `Unresolved call ${code(ev.callee)} at ${node.scope.path}${ev.line ? `:${ev.line}` : ''} (${cls.reason}).`, site);
        return;
      }
      case 'transaction':
        this.emitTransaction(node, { line: ev.line, text: ev.callee, wrapper: false }, [], c);
        return;
      default:
        return;
    }
  }

  /**
   * A database transaction (EXP-3): one atomic step whose inner steps (substeps) are the statements
   * it groups. `wrapper` = the scope is a function wrapped by a transaction helper (better-sqlite3
   * `db.transaction(fn)`, recorded by the parser as a data access with statement "transaction").
   */
  private emitTransaction(node: TNode, tx: { line: number | null; text: string; wrapper: boolean }, group: DataEvent[], c: Container): void {
    const a = this.acting(node);
    const lastLine = group.length ? group[group.length - 1].line : tx.line;
    const site = this.ref(node.scope.path, tx.line, lastLine, node.scope.qualifiedName);
    const qn = node.scope.qualifiedName;
    const atomic =
      'they are committed together or, if one of them fails or an error is thrown, rolled back together (all or nothing), and the error is passed on to the caller';
    const lazy =
      tx.wrapper && tx.line !== null && tx.line === node.scope.startLine && !node.scope.isModule
        ? ` (The wrapper is created once when the module loads and writes nothing by itself; the transaction runs each time \`${node.scope.name}\` is called.)`
        : '';
    if (!group.length) {
      const step = this.put(
        c,
        {
          nodeId: a.nodeId,
          componentId: a.componentId,
          ref: site,
          title: 'Open a database transaction',
          description: `${tx.wrapper ? `\`${qn}\` runs inside a database transaction (${code(tx.text)} at line ${tx.line ?? '?'})` : `${code(tx.text)} at line ${tx.line ?? '?'} opens a database transaction`}: the database work that follows is applied as a whole: ${atomic}.${lazy}`,
          kind: 'call',
          outputs: 'All changes committed together, or none (rolled back on error)',
          concepts: cleanConcepts(['database-transactions']),
          evidence: this.evidence(node, [site]),
        },
        true,
      );
      this.linkErrorHandler(step, node, false, 'a statement fails: the transaction is rolled back');
      return;
    }
    const res = resourceForDataAccess(group[0].via);
    const target = group[0].resourceId ? { id: group[0].resourceId, exists: this.g.has(group[0].resourceId) } : this.resourceNode(res, a.nodeId);
    const storeName = (target.exists ? this.g.node(target.id)?.name : res?.name) ?? 'database';
    const edge = this.g.edgeBetween(a.nodeId, target.id, ['writes']) ?? this.g.edgeBetween(a.nodeId, target.id, ['reads']);
    const changes = group.map((d) => dataStateChange(d, storeName)).filter(Boolean) as string[];
    const n = group.length;
    const how = tx.wrapper
      ? `\`${qn}\` runs inside a database transaction (${code(tx.text)} at line ${tx.line ?? '?'}): its ${n} statement${n === 1 ? '' : 's'}`
      : `\`${qn}\` wraps ${n} statement${n === 1 ? '' : 's'} in a transaction (${code(tx.text)} at line ${tx.line ?? '?'}): they`;
    const step = this.put(
      c,
      {
        nodeId: target.id,
        componentId: target.exists ? target.id : a.componentId,
        fromNodeId: a.nodeId,
        edgeId: group[0].edgeId ?? edge?.id,
        ref: site,
        title: transactionTitle(group),
        description: `${how} run between BEGIN and COMMIT: ${atomic}. The statements are the inner steps of this step.${lazy}`,
        kind: 'write',
        inputs: group.map((d) => preview(d.statement, 80)).filter(Boolean).join(' | ') || undefined,
        outputs: 'All rows committed together, or none (rolled back on error)',
        stateChanges: changes.length ? `${changes.join('; ')} (atomically: all of these or none)` : undefined,
        concepts: cleanConcepts(['database-transactions', ...group.flatMap((d) => conceptsForData(d.via, d.statement, res?.kind ?? null))]),
        evidence: this.evidence(node, [site, ...group.map((d) => this.ref(node.scope.path, d.line, d.line))]),
      },
      true,
    );
    for (const d of group) {
      this.sg.substep(step.id, this.dataInit(node, d));
    }
    this.linkErrorHandler(step, node, false, 'a statement fails: the transaction is rolled back');
  }

  // --- facts ------------------------------------------------------------------------

  private dataInit(node: TNode, ev: DataEvent): StepInit {
    const a = this.acting(node);
    const res = ev.resourceId ? null : resourceForDataAccess(ev.via);
    const target = ev.resourceId ? { id: ev.resourceId, exists: this.g.has(ev.resourceId) } : this.resourceNode(res, a.nodeId);
    const targetNode = target.exists ? this.g.node(target.id) : undefined;
    const storeName = targetNode?.name ?? res?.name ?? (ev.via && ev.via !== 'other' ? ev.via : 'data store');
    const storeKind = targetNode?.kind ?? res?.kind ?? null;
    const edgeKind = ev.access === 'write' ? 'writes' : 'reads';
    const edge = ev.edgeId ? { id: ev.edgeId } : this.g.edgeBetween(a.nodeId, target.id, [edgeKind]) ?? this.g.edgeBetween(a.nodeId, target.id, ['reads', 'writes']);
    const site = this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName);
    const kind: FlowStepKind = ev.access === 'write' ? 'write' : 'read';
    return {
      title: dataTitle(ev, storeName, storeKind),
      description: `\`${node.scope.qualifiedName}\` ${ev.access === 'write' ? 'writes to' : ev.access === 'read' ? 'reads from' : 'accesses'} the ${storeName} at line ${ev.line} via \`${ev.via}\`${ev.statement ? `: ${code(ev.statement)}` : ''}.${ev.access === 'unknown' ? ' Whether this reads or writes could not be determined.' : ''}${!target.exists && res ? ' (The store node is not on the architecture map.)' : ''}`,
      kind,
      nodeId: target.id,
      componentId: target.exists ? target.id : a.componentId,
      fromNodeId: a.nodeId,
      edgeId: edge?.id,
      ref: site,
      inputs: ev.statement ? preview(ev.statement, 120) : undefined,
      stateChanges: dataStateChange(ev, storeName),
      concepts: conceptsForData(ev.via, ev.statement, storeKind),
      evidence: this.evidence(node, [site]),
    };
  }

  private emitFact(node: TNode, ev: FactItem, c: Container): void {
    switch (ev.type) {
      case 'branch':
        this.emitBranch(node, ev, c);
        return;
      case 'data':
        this.put(c, this.dataInit(node, ev), true);
        return;
      case 'http':
        this.emitHttp(node, ev, c);
        return;
      case 'ai': {
        const a = this.acting(node);
        const res = ev.resourceId ? null : resourceForAiProvider(ev.provider);
        const target = ev.resourceId ? { id: ev.resourceId, exists: this.g.has(ev.resourceId) } : this.resourceNode(res, a.nodeId);
        const name = (target.exists ? this.g.node(target.id)?.name : res?.name) ?? ev.provider;
        const site = this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName);
        const edge = ev.edgeId ? { id: ev.edgeId } : this.g.edgeBetween(a.nodeId, target.id, ['invokes-ai']);
        this.put(
          c,
          {
            title: aiTitle(ev, name),
            description: `\`${node.scope.qualifiedName}\` calls ${name}${ev.operation ? ` (\`${ev.operation}\`)` : ''} at line ${ev.line}. ${ev.runsLocally ? 'The model runs on this computer.' : 'The model runs outside this project.'}`,
            kind: 'external-call',
            nodeId: target.id,
            componentId: target.exists ? target.id : a.componentId,
            fromNodeId: a.nodeId,
            edgeId: edge?.id,
            ref: site,
            concepts: cleanConcepts([...conceptsForAi(ev.provider, ev.operation), ...conceptsFromName(node.scope.name)]),
            evidence: this.evidence(node, [site]),
          },
          true,
        );
        return;
      }
      case 'messaging':
        this.emitMessaging(node, ev, c);
        return;
      case 'process':
      case 'response':
      case 'open':
        this.put(c, this.plainFact(node, ev), true);
        return;
      case 'dynamic': {
        const a = this.acting(node);
        const site = this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName);
        this.put(
          c,
          {
            title: 'Dynamic code: target decided at runtime',
            description: `${ev.description} (line ${ev.line} in \`${node.scope.qualifiedName}\`). Static analysis cannot tell which code runs here.`,
            kind: 'unresolved',
            nodeId: a.nodeId,
            componentId: a.componentId,
            ref: site,
            concepts: [],
            evidence: { status: 'unknown', method: 'deterministic', refs: [site], rationale: 'Dynamic construct; not resolvable statically.' },
          },
          true,
        );
        this.sg.gap('dynamic-dispatch', `Dynamic dispatch at ${node.scope.path}:${ev.line}: ${ev.description}.`, site);
        return;
      }
      case 'throw': {
        const a = this.acting(node);
        const site = this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName);
        const anchor = this.errorAnchor(c);
        const init: StepInit = {
          title: throwTitle(ev.text),
          description: `\`${node.scope.qualifiedName}\` raises an error at line ${ev.line}: ${code(ev.text)}.`,
          kind: 'error',
          nodeId: a.nodeId,
          componentId: a.componentId,
          ref: site,
          outputs: preview(ev.text, 120),
          concepts: cleanConcepts(['error-handling']),
          evidence: this.evidence(node, [site]),
        };
        const step = anchor ? this.sg.alternative(anchor.id, init, 'error', anchor.condition) : this.put(c, init, true);
        this.linkErrorHandler(step, node, false);
        return;
      }
    }
  }

  /** facts that need no edge or transition of their own */
  private plainFact(node: TNode, ev: ProcessEvent | ResponseEvent | OpenEvent): StepInit {
    const a = this.acting(node);
    const site = this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName);
    const at = `\`${node.scope.qualifiedName}\` (line ${ev.line})`;
    const base = { nodeId: a.nodeId, componentId: a.componentId, ref: site, evidence: this.evidence(node, [site]) };
    switch (ev.type) {
      case 'process':
        return {
          ...base,
          title: `Start ${ev.command ? code(ev.command) : ev.program ? code(ev.program) : 'another program'}`,
          description: `${at} starts ${ev.program ? `the program ${code(ev.program)}` : 'a program that is chosen while running'} with \`${ev.via}\`.`,
          kind: 'external-call',
          inputs: ev.command ?? undefined,
        };
      case 'response':
        return {
          ...base,
          title: ev.status ? `Respond ${ev.status} ${statusPhrase(ev.status)}`.trim() : 'Send the response',
          description: `${at} answers the request${ev.message ? ` with the text "${ev.message}"` : ''}.`,
          kind: ev.status !== null && ev.status >= 400 ? 'error' : 'return',
          outputs: ev.message ?? undefined,
          concepts: cleanConcepts(['http']),
        };
      case 'open':
        return { ...base, title: ev.target ? `Open the page ${code(ev.target)}` : 'Open another page', description: `${at} sends the browser to ${ev.target ? code(ev.target) : 'an address put together while running'}.`, kind: 'render' };
    }
  }

  private emitBranch(node: TNode, ev: BranchEvent, c: Container): void {
    const exits = ev.outcome === 'return' || ev.outcome === 'throw';
    const decision = this.put(c, this.decisionInit(node, ev.condition, ev.line, ev), exits);
    if (!exits) return;
    this.exitStep(node, ev, c, decision.id);
  }

  /**
   * The decision step of a branch or conditional. Its title claims authentication, permission or
   * validation only with evidence (status code / error of the exit, well-known checks: ROB-1).
   */
  private decisionInit(node: TNode, condition: string, line: number, ev?: BranchEvent, o: { switchLike?: boolean; description?: string } = {}): StepInit {
    const a = this.acting(node);
    const site = this.ref(node.scope.path, line, line, node.scope.qualifiedName);
    const status = ev ? (ev.statusCode ?? extractStatusCode(ev.outcomeText)) : undefined;
    const cls = o.switchLike ? { title: `Choose a path by ${code(condition)}`, concept: null } : classifyDecision(condition, { status, outcome: ev?.outcome, outcomeText: ev?.outcomeText });
    let description = o.description;
    if (!description) {
      const exits = ev?.outcome === 'return' || ev?.outcome === 'throw';
      const outcomeWords = !ev
        ? 'takes a different path'
        : ev.outcome === 'throw'
          ? 'raises an error'
          : ev.outcome === 'return'
            ? status
              ? `responds with status ${status}`
              : 'returns early'
            : ev.outcome === 'continue'
              ? 'skips to the next iteration'
              : 'takes a different path';
      description = `\`${node.scope.qualifiedName}\` checks ${code(condition)} at line ${line}. If it holds, the code ${outcomeWords}${ev?.outcomeText ? ` (${code(ev.outcomeText)})` : ''}; otherwise it continues.${exits ? '' : ' The alternative path stays inside this function and is not shown as a separate branch.'}`;
    }
    return {
      title: cls.title,
      description,
      kind: 'decision',
      nodeId: a.nodeId,
      componentId: a.componentId,
      ref: site,
      inputs: preview(condition, 120),
      concepts: cleanConcepts([cls.concept === 'error-handling' ? null : cls.concept]),
      evidence: this.evidence(node, [site]),
    };
  }

  private exitIsError(ev: BranchEvent): boolean {
    const status = ev.statusCode ?? extractStatusCode(ev.outcomeText);
    const forwards = this.opts.side === 'server' && /^next\(\s*\S/.test(stripKeyword(ev.outcomeText ?? ''));
    return ev.outcome === 'throw' || forwards || (status !== undefined && status >= 400);
  }

  /**
   * The step an early exit leads to: an alternative of `fromId` (the decision), or - when fromId is
   * null - chained after the steps of the branch on the current path.
   */
  private exitStep(node: TNode, ev: BranchEvent, c: Container, fromId: string | null): FlowStep {
    const a = this.acting(node);
    const site = this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName);
    const status = ev.statusCode ?? extractStatusCode(ev.outcomeText);
    const forwards = this.opts.side === 'server' && /^next\(\s*\S/.test(stripKeyword(ev.outcomeText ?? ''));
    const isError = this.exitIsError(ev);
    const init: StepInit = {
      title: forwards ? 'Pass the error to the error handler' : branchExitTitle(ev, status),
      description: isError
        ? `When ${code(ev.condition)} holds, \`${node.scope.qualifiedName}\` stops here${ev.outcomeText ? ` with ${code(ev.outcomeText)}` : ''}.`
        : `When ${code(ev.condition)} holds, \`${node.scope.qualifiedName}\` returns early${ev.outcomeText ? ` with ${code(ev.outcomeText)}` : ''}.`,
      kind: isError ? 'error' : 'return',
      nodeId: a.nodeId,
      componentId: a.componentId,
      ref: site,
      outputs: ev.outcomeText ? preview(ev.outcomeText, 120) : undefined,
      concepts: cleanConcepts([isError ? 'error-handling' : null, status ? 'http' : null, isError && classifyDecision(ev.condition, { status, outcome: ev.outcome, outcomeText: ev.outcomeText }).concept === 'input-validation' ? 'input-validation' : null]),
      evidence: this.evidence(node, [site]),
    };
    const alt = fromId ? this.sg.alternative(fromId, init, isError ? 'error' : 'branch', preview(ev.condition, 120)) : this.put(c, init, true);
    if (ev.outcome === 'throw') this.linkErrorHandler(alt, node, false);
    else if (forwards) this.linkErrorHandler(alt, node, true);
    return alt;
  }

  /** exit of a recorded arm without an exit fact of its own (`else { return; }`) */
  private genericExit(node: TNode, arm: ArmInfo, label: string, c: Container): void {
    const a = this.acting(node);
    const site = this.ref(node.scope.path, arm.startLine, arm.endLine, node.scope.qualifiedName);
    const isThrow = arm.exits === 'throw';
    const step = this.put(
      c,
      {
        title: isThrow ? 'Throw an error' : 'Return early',
        description: `When ${code(label)} holds, \`${node.scope.qualifiedName}\` ${isThrow ? 'raises an error' : 'returns'} here (lines ${arm.startLine}-${arm.endLine}).`,
        kind: isThrow ? 'error' : 'return',
        nodeId: a.nodeId,
        componentId: a.componentId,
        ref: site,
        concepts: cleanConcepts([isThrow ? 'error-handling' : null]),
        evidence: this.evidence(node, [site]),
      },
      true,
    );
    if (isThrow) this.linkErrorHandler(step, node, false);
  }

  private emitHttp(node: TNode, ev: HttpEvent, c: Container): void {
    const a = this.acting(node);
    const site = this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName);
    const method = (ev.method ?? 'GET').toUpperCase();
    const shown = displayUrl(ev.url);
    const external = ev.resourceId
      ? ev.resourceId.startsWith('ext:')
        ? { id: ev.resourceId, name: this.g.node(ev.resourceId)?.name ?? ev.resourceId.slice(4) }
        : null
      : resourceForUrl(plainUrl(ev.url));
    const fetchConcepts = cleanConcepts(['http', /fetch|axios|ajax|xhr|ky|got|superagent/i.test(ev.via) && this.opts.side === 'client' ? 'fetch-and-ajax' : null]);

    if (external) {
      const target = this.g.has(external.id) ? external.id : a.nodeId;
      const edge = ev.edgeId ? { id: ev.edgeId } : this.g.edgeBetween(a.nodeId, external.id, ['http']);
      this.put(
        c,
        {
          title: `Call ${external.name} (${method} ${shown})`,
          description: `\`${node.scope.qualifiedName}\` sends ${method} ${shown} via \`${ev.via}\` at line ${ev.line}. ${external.name} is an outside service, so what happens there is not part of this project.`,
          kind: 'external-call',
          nodeId: target,
          componentId: this.g.has(external.id) ? external.id : a.componentId,
          fromNodeId: a.nodeId,
          edgeId: edge?.id,
          ref: site,
          inputs: ev.url ? preview(ev.url, 120) : undefined,
          concepts: fetchConcepts,
          evidence: this.evidence(node, [site]),
        },
        true,
      );
      return;
    }

    const match = this.opts.side === 'client' && this.opts.hooks?.matchHttp ? this.opts.hooks.matchHttp(ev, node.scope) : null;
    const req = this.put(
      c,
      {
        title: `${this.opts.side === 'client' ? 'Browser sends' : 'Send'} ${method} ${match ? match.label.replace(/^\S+\s+/, '') : shown}`,
        description: `\`${node.scope.qualifiedName}\` sends an HTTP ${method} request to ${code(ev.url ?? '(computed URL)')} via \`${ev.via}\` at line ${ev.line}.${match ? ` It matches the backend route ${match.label} (match score ${match.score.toFixed(2)}, by URL pattern and method).` : ''}`,
        kind: 'request',
        nodeId: a.nodeId,
        componentId: a.componentId,
        fromNodeId: a.nodeId,
        ref: site,
        inputs: ev.url ? preview(ev.url, 120) : undefined,
        concepts: cleanConcepts([...fetchConcepts, 'rest-api', 'client-server-model', 'json']),
        evidence: match
          ? { status: 'inferred', method: 'heuristic', refs: [site], rationale: `Client URL ${code(ev.url ?? '')} matched to route ${match.label} by pattern (score ${match.score.toFixed(2)}).` }
          : this.evidence(node, [site]),
      },
      true,
    );
    if (!match) {
      if (this.opts.side === 'client') {
        this.sg.gap(
          ev.url ? 'no-server-match' : 'runtime-url',
          ev.url
            ? `No backend route in the analyzed source matches ${method} ${shown} (${node.scope.path}:${ev.line}); the server side of this request is not mapped.`
            : `Request URL at ${node.scope.path}:${ev.line} is computed at runtime; its target is unknown.`,
          site,
        );
      }
      return;
    }
    if (!match.graph) {
      this.sg.gap('no-server-match', `Backend route ${match.label} matched the request at ${node.scope.path}:${ev.line}, but ${match.reason ?? 'its flow is not available'}.`, site);
      return;
    }
    // --- splice the backend route's steps into this flow --------------------------
    const route = match.graph;
    const map = this.sg.copyIn(route.steps, (copy, orig) => {
      if (orig.id === route.startStepId) {
        copy.kind = 'call';
        copy.title = `Server receives ${route.routeLabel}`;
        copy.description = `${copy.description} (Part of the backend flow “${route.flowName}”.)`;
      }
    });
    const start = map.get(route.startStepId);
    if (start) this.sg.link(req.id, start, 'normal');
    const back = this.sg.add({
      title: 'Browser receives the response',
      description: `The response to ${route.routeLabel} arrives back in \`${node.scope.qualifiedName}\`, which continues below.`,
      kind: 'return',
      nodeId: a.nodeId,
      componentId: a.componentId,
      fromNodeId: start ? this.sg.get(start)?.nodeId : undefined,
      ref: site,
      concepts: cleanConcepts(['http', 'client-server-model']),
      evidence: this.evidence(node, [site]),
    });
    for (const end of route.endIds) {
      const id = map.get(end);
      if (id) this.sg.link(id, back.id, 'normal');
    }
    for (const end of route.errorEndIds) {
      const id = map.get(end);
      if (id) this.sg.link(id, back.id, 'error');
    }
    for (const orig of route.steps) {
      if (orig.kind === 'error' && !orig.isSubstep && orig.next.length === 0) {
        const id = map.get(orig.id);
        if (id) this.sg.link(id, back.id, 'error');
      }
    }
    for (const g of route.gaps) this.sg.gap(g.kind, `Server (${route.routeLabel}): ${g.text}`, g.ref);
    this.sg.tails = [{ id: back.id, kind: 'normal' }];
  }

  private emitMessaging(node: TNode, ev: MessagingEvent, c: Container): void {
    const a = this.acting(node);
    const site = this.ref(node.scope.path, ev.line, ev.line, node.scope.qualifiedName);
    const res = ev.resourceId ? { id: ev.resourceId, name: this.g.node(ev.resourceId)?.name ?? ev.via, kind: 'queue' } : resourceForMessaging(ev.via);
    const target = this.g.has(res.id) ? res.id : a.nodeId;
    const channel = ev.channel ? `"${ev.channel}"` : 'a channel computed at runtime';
    const concepts = cleanConcepts(['message-brokers', 'event-driven-architecture', 'asynchronous-programming']);
    if (ev.kind === 'consume') {
      this.put(
        c,
        {
          title: `Start consuming messages from ${channel}`,
          description: `\`${node.scope.qualifiedName}\` subscribes to ${channel} on ${res.name} at line ${ev.line}. Messages are handled whenever they arrive.`,
          kind: 'async-handoff',
          nodeId: target,
          componentId: this.g.has(res.id) ? res.id : a.componentId,
          fromNodeId: a.nodeId,
          edgeId: ev.edgeId ?? this.g.edgeBetween(a.nodeId, res.id, ['consumes'])?.id ?? this.g.edgeBetween(res.id, a.nodeId, ['consumes'])?.id,
          ref: site,
          concepts,
          evidence: this.evidence(node, [site]),
        },
        true,
      );
      return;
    }
    const consumers = this.opts.hooks?.consumersOf ? this.opts.hooks.consumersOf(ev.channel, ev.via) : [];
    const step = this.put(
      c,
      {
        title: `Publish a message to ${channel} (${res.name})`,
        description: `\`${node.scope.qualifiedName}\` publishes to ${channel} on ${res.name} at line ${ev.line} and continues without waiting for it to be processed.${consumers.length ? '' : ' No consumer of this channel was found in the analyzed source (it may live in another system).'}`,
        kind: 'async-handoff',
        nodeId: target,
        componentId: this.g.has(res.id) ? res.id : a.componentId,
        fromNodeId: a.nodeId,
        edgeId: ev.edgeId ?? this.g.edgeBetween(a.nodeId, res.id, ['publishes'])?.id,
        ref: site,
        stateChanges: `Adds a message to ${channel}`,
        concepts,
        evidence: this.evidence(node, [site]),
      },
      true,
    );
    for (const cons of consumers) {
      const alt = this.sg.alternative(
        step.id,
        {
          title: `${capitalize(cons.name)} (runs independently)`,
          description: `A consumer of ${channel} picks up the message later. Consumer runs independently: no ordering with the remaining steps of this flow is implied.${cons.flowName ? ` Its own flow is “${cons.flowName}”${cons.flowId ? ` (${cons.flowId})` : ''}.` : ''}`,
          kind: 'async-handoff',
          nodeId: cons.nodeId,
          componentId: cons.componentId,
          fromNodeId: target,
          ref: cons.ref,
          concepts,
          evidence: { status: 'inferred', method: 'heuristic', refs: [site, ...(cons.ref ? [cons.ref] : [])], rationale: `Producer and consumer matched by channel name ${channel}.` },
        },
        'async',
        ev.channel ? `message on ${ev.channel}` : undefined,
      );
      void alt;
    }
  }

  // --- error handling ---------------------------------------------------------------

  private readonly catchSteps = new Map<string, string>();

  /** the step that represents entering a catch block (created once per region) */
  private catchStep(node: TNode, r: CatchRegion, c: Container): FlowStep {
    const existing = this.catchSteps.get(r.key);
    if (existing) return this.sg.get(existing)!;
    const a = this.acting(node);
    const located = Number.isFinite(r.catchLine);
    const site = this.ref(node.scope.path, located ? r.catchLine : r.tryLine, located ? r.catchLine : r.tryLine, node.scope.qualifiedName);
    const how = !located ? ' The exact location of the catch block could not be determined.' : r.exact ? '' : ` The catch block was located by ${r.locatedBy ?? 'its first statement'}.`;
    const init: StepInit = {
      title: 'Handle the error (catch block)',
      description: `If a step inside the try block of \`${node.scope.qualifiedName}\` (line ${r.tryLine}) throws, its catch block runs${located ? ` (from line ${r.catchLine})` : ''}: ${code(r.text)}.${how}`,
      kind: 'error',
      nodeId: a.nodeId,
      componentId: a.componentId,
      ref: site,
      concepts: cleanConcepts(['error-handling']),
      evidence:
        located && !r.exact && r.locatedBy && /parameter/.test(r.locatedBy)
          ? { status: 'inferred', method: 'heuristic', refs: [site], rationale: `Catch block located by ${r.locatedBy}.` }
          : this.evidence(node, [site]),
    };
    const step = c.primary || !c.frameStepId ? this.sg.add(init) : this.sg.substep(c.frameStepId, init);
    this.catchSteps.set(r.key, step.id);
    return step;
  }

  private linkErrorHandler(step: FlowStep, node: TNode, forwarded: boolean, condition?: string): void {
    if (!forwarded) {
      const caught = caughtBy(this.p, node, step.ref?.startLine ?? null, errorName(step.outputs ?? step.title.replace(/^Throw /, 'new ')));
      if (caught) {
        const target = this.catchStep(caught.frame, caught.region, { primary: !step.isSubstep, frameStepId: null });
        if (target.id !== step.id) this.sg.link(step.id, target.id, 'error', condition);
        step.description += ` It is caught by the catch block in \`${caught.frame.scope.qualifiedName}\` (try at line ${caught.region.tryLine}).`;
        return;
      }
    }
    if (this.opts.side !== 'server') return;
    const handler = this.pickErrorHandler(node.scope.path);
    if (!handler) return;
    if (!this.sg.errorHandlerStepId) {
      const scope = this.p.scope(handler.symbolId);
      const nodeId = this.g.nodeFor(scope ? handler.symbolId : null, handler.path);
      const ref = scope ? this.scopeRef(scope) : this.ref(handler.path, handler.line, handler.line);
      const status = this.handlerStatus(handler.symbolId);
      const s = this.sg.add({
        title: `Error handler sends the error response${status ? ` (${status})` : ''}`,
        description: `Errors that reach the framework are handled by \`${scope?.qualifiedName ?? 'the error middleware'}\` (${handler.path}:${handler.line}), which turns them into an HTTP error response.`,
        kind: 'error',
        nodeId,
        componentId: this.g.componentOf(handler.path),
        ref,
        concepts: cleanConcepts(['error-handling', 'middleware']),
        evidence: { status: 'source-confirmed', method: 'deterministic', refs: [ref], rationale: 'Error-handling middleware registered in the project.' },
      });
      this.sg.errorHandlerStepId = s.id;
    }
    this.sg.link(step.id, this.sg.errorHandlerStepId, 'error', condition);
  }

  private handlerStatus(symbolId: string): string | null {
    for (const ev of this.p.events(symbolId)) {
      if (ev.type !== 'call') continue;
      const s = extractStatusCode(`${ev.callee} ${ev.args ?? ''}`);
      if (s) return String(s);
    }
    return null;
  }

  private pickErrorHandler(path: string) {
    const all = this.p.errorHandlers();
    if (!all.length) return null;
    let best = all[0];
    let bestLen = -1;
    for (const h of all) {
      const a = h.path.split('/');
      const b = path.split('/');
      let n = 0;
      while (n < a.length - 1 && n < b.length - 1 && a[n] === b[n]) n++;
      if (n > bestLen) {
        best = h;
        bestLen = n;
      }
    }
    return best;
  }
}

interface Container {
  /** emitting on the primary path (vs. inside an expandable substep) */
  primary: boolean;
  /** step representing the current scope (substeps attach to it) */
  frameStepId: string | null;
}

function itemLabel(it: TItem): string {
  switch (it.t) {
    case 'call':
      return it.target.qualifiedName;
    case 'cls':
    case 'ambiguous':
      return stripCallChain(it.ev.callee);
    case 'fact':
      return `${it.ev.type}${it.ev.line ? ` at line ${it.ev.line}` : ''}`;
  }
}

/**
 * Answers the parser recorded on a line that already has a step: a response call, a raise, the exit of a branch, or
 * a helper of the project that sends the answer.
 */
function answeredLines(events: FactEvent[]): (ev: ResponseEvent) => boolean {
  const lines = new Set<number | null>(events.filter((e) => e.type === 'throw' || e.type === 'call').map((e) => e.line));
  const exits = events.filter((e): e is BranchEvent => e.type === 'branch' && (e.outcome === 'return' || e.outcome === 'throw'));
  return (ev) => lines.has(ev.line) || exits.some((b) => ev.line >= b.line && ev.line <= b.line + 6 && (b.statusCode ?? extractStatusCode(b.outcomeText) ?? null) === ev.status);
}

function pushUnique(list: string[], v: string): void {
  if (v && !list.includes(v)) list.push(v);
}

/** a data access recorded for a transaction wrapper itself (better-sqlite3 `db.transaction(fn)`, raw `BEGIN`) */
function isTransactionMarker(ev: DataEvent): boolean {
  const s = (ev.statement ?? '').trim();
  return /^(transaction|begin|begin\s+(transaction|immediate|exclusive|deferred)|start\s+transaction|\$transaction|atomic|transaction\.atomic)\s*;?$/i.test(s);
}

/** source lines of the items of some entries */
function entryLines(entries: Entry<TItem>[]): number[] {
  const out: number[] = [];
  for (const e of entries) {
    if (e.t === 'item') {
      if (e.item.ev.line !== null) out.push(e.item.ev.line);
    } else if (e.t === 'cond') out.push(e.cond.line);
    else out.push(e.info.start);
  }
  return out;
}
