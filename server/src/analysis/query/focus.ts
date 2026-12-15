/**
 * Focused flows (BRD FR-09 "let users specify a start/end node"): the same bounded walker
 * as the analysis-time flow builder, fed by facts reconstructed from the stored bundle:
 *   - resolved calls        from SymbolInfo.calls (+ call-site lines from symbol-level call edges)
 *   - unresolved calls      from SymbolInfo.unresolvedCalls (no line numbers)
 *   - decisions, responses,
 *     statements, dynamic   from steps of previously built flows that lie inside the symbol
 *   - data/HTTP/AI/queues   from edge evidence references that lie inside the symbol AND on the
 *                           edge's source side (call sites); an http edge also carries the server's
 *                           route line, which is never turned into an outgoing request. Method/URL
 *                           and operation come from the finest (per-call-site) edge, never from an
 *                           aggregated label such as "GET /api/tasks +4 more".
 *   - try/catch regions     from "Handle the error (catch block)" steps of previously built flows
 *   - same-line order       from the argument text recorded on call steps of earlier flows
 * Branch details therefore exist only where earlier flows visited the code; this limitation
 * is stated in the resulting flow's evidence rationale, and the reconstructed flow is labelled
 * inferred. When the start node is the handler of an entry point that already has a mapped
 * flow, that flow is reused (optionally cut at the end node) instead of being rebuilt.
 */
import type { ArchEdge, Flow, FlowStep, SourceRef, SymbolInfo } from '@codeatlas/shared';
import { assembleFlow } from '../flows/assemble.js';
import { GraphContext } from '../flows/graph-context.js';
import { StepGraph } from '../flows/step-graph.js';
import { flowSlug, paramsFromSignature, sentenceFromIdentifier } from '../flows/text.js';
import { compareEvents, type CallEvent, type CatchRecord, type ErrorHandlerInfo, type FactEvent, type FactProvider, type HttpEvent, type Scope } from '../flows/types.js';
import { FlowWalker, type HttpMatch } from '../flows/walker.js';
import type { BundleIndex } from '../query.js';
import { ancestors, ext } from './ext-index.js';

const FACT_EDGE_KINDS = new Set<ArchEdge['kind']>(['reads', 'writes', 'http', 'invokes-ai', 'publishes', 'consumes']);
/** a single "METHOD /path" label (aggregated labels such as "GET /a +3 more" or "GET /a, POST /a" do not match) */
const HTTP_LABEL_RE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|ALL|WS|HTTP)\s+(\S+)$/i;
const LEVEL_RANK: Record<string, number> = { A4: 0, A3: 1, A2: 2, A1: 3, A0: 4 };
const CATCH_STEP_RE = /try block of `[^`]*` \(line (\d+)\) throws, its catch block runs(?: \(from line (\d+)\))?: `([^`]*)`/;

function inRange(r: SourceRef | undefined, path: string, start: number, end: number): r is SourceRef & { startLine: number } {
  return !!r && r.path === path && r.startLine !== undefined && r.startLine >= start && r.startLine <= end;
}

export class BundleFactProvider implements FactProvider {
  readonly origin = 'bundle' as const;
  readonly revisionId: string;
  private readonly memo = new Map<string, FactEvent[]>();
  private readonly pathsMemo = new Map<string, Set<string>>();
  private callArgsMemo: Map<string, string> | null = null;
  /** "path:line" locations where a call and another fact share a line and their order is unknown */
  readonly ambiguousOrder = new Set<string>();

  constructor(private readonly ix: BundleIndex) {
    this.revisionId = ix.bundle.revisionId;
  }

  /** source files of a node (symbol -> its file, file -> itself, component/unit -> its files) */
  pathsOf(id: string): Set<string> {
    const hit = this.pathsMemo.get(id);
    if (hit) return hit;
    let out: Set<string>;
    const s = this.sym(id);
    if (s) out = new Set([s.path]);
    else if (id.startsWith('file:')) out = new Set([id.slice(5)]);
    else out = new Set(this.ix.nodeById.get(id)?.files ?? []);
    this.pathsMemo.set(id, out);
    return out;
  }

  /**
   * True when a reference is a call site on the edge's source side. Client -> route http edges
   * carry both the client call site and the server's route definition line: only the former
   * is something the scope does.
   */
  private sourceSide(e: ArchEdge, r: SourceRef): boolean {
    if (!this.pathsOf(e.source).has(r.path)) return false;
    return !this.pathsOf(e.target).has(r.path);
  }

  private edgeRank(e: ArchEdge): number {
    const level = this.ix.nodeById.get(e.source)?.level ?? (this.sym(e.source) ? 'A4' : 'A2');
    return LEVEL_RANK[level] ?? 5;
  }

  /** "<from>|<to>|<line>" -> argument text recorded on call steps of earlier flows */
  private callArgs(): Map<string, string> {
    if (this.callArgsMemo) return this.callArgsMemo;
    const m = new Map<string, string>();
    for (const f of this.ix.bundle.flows) {
      for (const st of f.steps) {
        if (!st.edgeId?.startsWith('calls|') || !st.inputs?.startsWith('Arguments: ')) continue;
        const [, from, to] = st.edgeId.split('|');
        const site = st.evidence.refs[0];
        if (!site?.startLine || !from || !to) continue;
        const k = `${from}|${to}|${site.startLine}`;
        if (!m.has(k)) m.set(k, st.inputs.slice('Arguments: '.length));
      }
    }
    this.callArgsMemo = m;
    return m;
  }

  private sym(id: string): SymbolInfo | undefined {
    return ext(this.ix).symbolById.get(id);
  }

  scope(scopeId: string): Scope | null {
    if (scopeId.startsWith('mod:')) {
      const path = scopeId.slice(4);
      const f = ext(this.ix).fileByPath.get(path);
      if (!f) return null;
      return { id: scopeId, path, name: path.split('/').pop() ?? path, qualifiedName: '<module>', startLine: 1, endLine: Math.max(1, f.lines), isModule: true };
    }
    const s = this.sym(scopeId);
    if (!s) return null;
    return { id: s.id, path: s.path, name: s.name, qualifiedName: s.qualifiedName, startLine: s.startLine, endLine: s.endLine, symbol: s, isModule: false };
  }

  /** innermost symbol of a file containing a line */
  private ownerOf(path: string, line: number): string {
    let best: SymbolInfo | null = null;
    for (const s of ext(this.ix).symbolsByPath.get(path) ?? []) {
      if (s.kind === 'interface' || s.kind === 'type' || s.kind === 'module') continue;
      if (line < s.startLine || line > s.endLine) continue;
      if (!best || s.endLine - s.startLine < best.endLine - best.startLine) best = s;
    }
    return best ? best.id : `mod:${path}`;
  }

  events(scopeId: string): FactEvent[] {
    const hit = this.memo.get(scopeId);
    if (hit) return hit;
    const scope = this.scope(scopeId);
    if (!scope) return [];
    const x = ext(this.ix);
    const owns = (r: SourceRef | undefined): r is SourceRef & { startLine: number } =>
      inRange(r, scope.path, scope.startLine, scope.endLine) && this.ownerOf(scope.path, r.startLine) === scopeId;
    const out: FactEvent[] = [];
    const taken = new Set<string>();
    const take = (k: string) => {
      if (taken.has(k)) return false;
      taken.add(k);
      return true;
    };

    // 1. facts recorded in earlier flows (richest: statements, conditions, statuses)
    for (const f of this.ix.bundle.flows) {
      const byId = new Map(f.steps.map((s) => [s.id, s]));
      for (const st of f.steps) {
        if (!owns(st.ref)) continue;
        const line = st.ref.startLine;
        switch (st.kind) {
          case 'decision': {
            if (!take(`branch:${line}`)) break;
            const alt = st.next.map((t) => ({ t, s: byId.get(t.stepId) })).find((a) => a.t.kind === 'error' || a.t.kind === 'branch');
            const status = alt?.s ? /^Respond (\d{3})/.exec(alt.s.title)?.[1] : undefined;
            out.push({
              type: 'branch',
              line,
              condition: alt?.t.condition ?? st.inputs ?? st.title,
              outcome: !alt ? 'other' : alt.s?.title.startsWith('Throw') ? 'throw' : 'return',
              ...(alt?.s?.outputs ? { outcomeText: alt.s.outputs } : {}),
              ...(status ? { statusCode: Number(status) } : {}),
            });
            break;
          }
          case 'read':
          case 'write': {
            if (/in one transaction$/.test(st.title)) {
              if (take(`tx:${line}`)) out.push({ type: 'call', line, callee: 'db.transaction', target: null, resolution: 'none' });
              break;
            }
            if (!take(`data:${line}`)) break;
            out.push({
              type: 'data',
              line,
              access: st.kind,
              target: null,
              statement: st.inputs ?? null,
              via: /via `([^`]+)`/.exec(st.description)?.[1] ?? 'other',
              ...(st.nodeId !== this.ownerNode(scope) ? { resourceId: st.nodeId } : {}),
              ...(st.edgeId ? { edgeId: st.edgeId } : {}),
            });
            break;
          }
          case 'return':
            if (/^Respond/.test(st.title) && take(`resp:${line}`)) {
              const code = /^Respond (\d{3})/.exec(st.title)?.[1];
              out.push({ type: 'call', line, callee: code ? `res.status(${code}).json` : 'res.json', target: null, resolution: 'none', ...(st.outputs ? { args: st.outputs } : {}) });
            }
            break;
          case 'error': {
            // standalone throws / error responses (branch exits are rebuilt from their decision)
            const fromDecision = f.steps.some((d) => d.kind === 'decision' && d.next.some((t) => t.stepId === st.id));
            if (fromDecision || !take(`err:${line}`)) break;
            const code = /^Respond (\d{3})/.exec(st.title)?.[1];
            if (code) out.push({ type: 'call', line, callee: `res.status(${code}).json`, target: null, resolution: 'none', ...(st.outputs ? { args: st.outputs } : {}) });
            else if (st.outputs) out.push({ type: 'throw', line, text: st.outputs });
            break;
          }
          case 'unresolved':
            if (/^Dynamic code/.test(st.title) && take(`dyn:${line}`)) out.push({ type: 'dynamic', line, description: st.description.split(' (line')[0] });
            break;
          default:
            break;
        }
      }
    }

    // 2. resolved calls (+ call-site line from a symbol-level call edge when recorded)
    const sym = scope.symbol;
    if (sym) {
      for (const t of sym.calls) {
        if (!x.symbolById.has(t)) continue;
        const e = this.ix.edgeById.get(`calls|${sym.id}|${t}`);
        const site = e?.evidence.refs.find((r) => inRange(r, sym.path, sym.startLine, sym.endLine));
        const ev: CallEvent = {
          type: 'call',
          line: site?.startLine ?? null,
          callee: x.symbolById.get(t)!.name,
          target: t,
          resolution: e && e.evidence.status === 'inferred' ? 'inferred' : 'static',
        };
        // argument text recorded by an earlier flow at the same call site: restores the
        // "arguments are evaluated before the call" order of facts on one line
        const args = site ? this.callArgs().get(`${sym.id}|${t}|${site.startLine}`) : undefined;
        if (args) ev.args = args;
        if (ev.resolution === 'inferred') ev.rationale = e?.evidence.rationale ?? 'Call target was inferred during analysis.';
        out.push(ev);
      }
      for (const u of sym.unresolvedCalls) out.push({ type: 'call', line: null, callee: u, target: null, resolution: 'none' });
    }

    // 3. data / HTTP / AI / messaging facts from edge evidence: only call sites inside this scope
    //    (source side of the edge); per line, the finest edge (symbol level) describes the fact
    const best = new Map<string, { e: ArchEdge; line: number; rank: number }>();
    for (const e of this.ix.bundle.edges) {
      if (!FACT_EDGE_KINDS.has(e.kind)) continue;
      const group = e.kind === 'reads' || e.kind === 'writes' ? 'data' : e.kind === 'http' ? 'http' : e.kind === 'invokes-ai' ? 'ai' : 'msg';
      for (const r of e.evidence.refs) {
        if (!owns(r)) continue;
        // a consumer edge points from the queue to the code: its refs are on the target side
        const callSite = e.kind === 'consumes' && !/^(store|ext):/.test(e.target) ? this.pathsOf(e.target).has(r.path) : this.sourceSide(e, r);
        if (!callSite) continue;
        const key = `${group}:${r.startLine}`;
        const rank = this.edgeRank(e);
        const cur = best.get(key);
        if (!cur || rank < cur.rank) best.set(key, { e, line: r.startLine, rank });
      }
    }
    for (const [key, { e, line }] of best) {
      if (!take(key)) continue;
      const other = e.kind === 'consumes' && !/^(store|ext):/.test(e.target) ? e.source : e.target;
      switch (e.kind) {
        case 'reads':
        case 'writes':
          out.push({ type: 'data', line, access: e.kind === 'reads' ? 'read' : 'write', target: e.data ?? null, statement: null, via: this.ix.nodeById.get(other)?.name ?? 'other', resourceId: other, edgeId: e.id });
          break;
        case 'http': {
          // method and URL of this call site only; an aggregated label is not split into a guess
          const m = HTTP_LABEL_RE.exec(e.label.trim());
          const method = m && m[1].toUpperCase() !== 'HTTP' ? m[1].toUpperCase() : null;
          out.push({ type: 'http', line, method, url: m?.[2] ? `'${m[2]}'` : null, via: e.protocol ?? 'http', resourceId: other, edgeId: e.id });
          break;
        }
        case 'invokes-ai': {
          const op = e.label.replace(/^invokes\s+/, '').trim();
          const single = op && !/^(model|model call)$/.test(op) && !/,| and | \+\d+ more/.test(op);
          out.push({ type: 'ai', line, provider: this.ix.nodeById.get(other)?.name ?? other, operation: single ? op : null, resourceId: other, edgeId: e.id });
          break;
        }
        case 'publishes':
        case 'consumes':
          out.push({ type: 'messaging', line, kind: e.kind === 'publishes' ? 'publish' : 'consume', channel: e.data ?? null, via: this.ix.nodeById.get(other)?.name ?? 'other', resourceId: other, edgeId: e.id });
          break;
        default:
          break;
      }
    }
    out.sort(compareEvents);
    // a resolved call sharing its line with another fact, without recorded arguments: the
    // order between them is not known from the stored analysis (reported as an inference)
    const factLines = new Set(out.filter((e) => ['data', 'http', 'ai', 'messaging'].includes(e.type)).map((e) => e.line));
    for (const e of out) {
      if (e.type === 'call' && e.target && e.line !== null && !e.args && factLines.has(e.line)) this.ambiguousOrder.add(`${scope.path}:${e.line}`);
    }
    this.memo.set(scopeId, out);
    return out;
  }

  private ownerNode(scope: Scope): string {
    return scope.symbol && this.ix.nodeById.has(scope.symbol.id) ? scope.symbol.id : `file:${scope.path}`;
  }

  /**
   * try/catch records rebuilt from the catch-block steps of earlier flows (the bundle stores no
   * try regions). Scopes no earlier flow visited have none; the flow rationale says so.
   */
  catches(scopeId: string): CatchRecord[] {
    const scope = this.scope(scopeId);
    if (!scope || scope.isModule) return [];
    const out: CatchRecord[] = [];
    const seen = new Set<number>();
    for (const f of this.ix.bundle.flows) {
      for (const st of f.steps) {
        if (st.kind !== 'error' || !st.ref?.startLine || st.ref.path !== scope.path) continue;
        if (st.ref.startLine < scope.startLine || st.ref.startLine > scope.endLine || this.ownerOf(scope.path, st.ref.startLine) !== scopeId) continue;
        const m = CATCH_STEP_RE.exec(st.description);
        if (!m) continue;
        const tryLine = Number(m[1]);
        const catchLine = m[2] ? Number(m[2]) : null;
        const text = m[3];
        let rec: CatchRecord | null = null;
        if (/(^|\s)except\b/.test(text) && catchLine) rec = { kind: 'catch', line: catchLine, text: text.replace(/^.*?(?=except\b)/, '') };
        else if (/\{.*\}\s*$/.test(text)) rec = { kind: 'try', line: tryLine, text };
        else if (catchLine) rec = { kind: 'catch', line: catchLine, text: 'catch' };
        if (!rec || seen.has(rec.line)) continue;
        seen.add(rec.line);
        out.push(rec);
      }
    }
    return out;
  }

  params(scopeId: string): string[] {
    return paramsFromSignature(this.sym(scopeId)?.signature);
  }

  errorHandlers(): ErrorHandlerInfo[] {
    const out: ErrorHandlerInfo[] = [];
    for (const f of this.ix.bundle.flows) {
      for (const s of f.steps) {
        if (s.kind !== 'error' || !/^Error handler/.test(s.title) || !s.ref) continue;
        const sym = s.nodeId.startsWith('sym:') ? this.sym(s.nodeId) : undefined;
        if (sym && !out.some((h) => h.symbolId === sym.id)) out.push({ symbolId: sym.id, path: sym.path, line: sym.startLine, text: sym.name });
      }
    }
    return out;
  }

  symbolsNamed(name: string): SymbolInfo[] {
    return this.ix.bundle.symbols.filter((s) => s.name === name);
  }

  symbolsInFile(path: string): SymbolInfo[] {
    return ext(this.ix).symbolsByPath.get(path) ?? [];
  }

  isExternalRoot(path: string, identifier: string): boolean {
    const id = identifier.toLowerCase().replace(/[^a-z0-9]/g, '');
    return this.ix.bundle.technologies.some(
      (t) => t.usageSites.some((r) => r.path === path) && [t.name, t.id.replace(/^tech:/, '')].some((n) => n.toLowerCase().replace(/[^a-z0-9]/g, '') === id),
    );
  }
}

// ---------------------------------------------------------------------------
// focusFlow
// ---------------------------------------------------------------------------

function componentMap(ix: BundleIndex): Map<string, string> {
  const m = new Map<string, string>();
  for (const n of ix.bundle.nodes) {
    if (n.level !== 'A3' || !n.id.startsWith('file:')) continue;
    const comp = ancestors(ix, n.id).find((a) => ix.nodeById.get(a)?.level === 'A2');
    if (comp) m.set(n.id.slice(5), comp);
  }
  return m;
}

/** entry symbols of a set of symbols: those not called from inside the set (exported first) */
function rootsOf(symbols: SymbolInfo[]): SymbolInfo[] {
  const ids = new Set(symbols.map((s) => s.id));
  const called = new Set<string>();
  for (const s of symbols) for (const c of s.calls) if (ids.has(c) && c !== s.id) called.add(c);
  return symbols
    .filter((s) => !called.has(s.id) && ['function', 'method', 'route-handler', 'component'].includes(s.kind))
    .sort((a, b) => Number(b.exported) - Number(a.exported) || a.path.localeCompare(b.path) || a.startLine - b.startLine);
}

function focusId(startNodeId: string, endNodeId?: string): string {
  return `flow:focus-${flowSlug(`${startNodeId}${endNodeId ? `-to-${endNodeId}` : ''}`)}`;
}

function focusLabel(startName: string, endName: string | null, name?: string): string {
  return name?.trim() ? (name.trim().startsWith('Focused') ? name.trim() : `Focused: ${name.trim()}`) : `Focused: ${startName}${endName ? ` -> ${endName}` : ''}`;
}

/**
 * The start node is the handler (or the id) of an entry point that already has a mapped flow:
 * reuse that flow so the two views of the same code agree. With an end node, the flow is cut to
 * the steps on paths from its start to the first steps at the end node (decision steps keep their
 * immediate alternative outcome). Returns null when nothing can be reused.
 */
function reuseMappedFlow(ix: BundleIndex, startNodeId: string, endNodeId: string | undefined, name: string | undefined): Flow | null {
  const ep = ix.bundle.entryPoints.find((e) => e.flowId && (e.id === startNodeId || (startNodeId.startsWith('sym:') && e.nodeId === startNodeId)));
  const mapped = ep?.flowId ? ix.flowById.get(ep.flowId) : undefined;
  if (!ep || !mapped) return null;
  const flow: Flow = structuredClone(mapped);
  const endName = endNodeId ? (ix.nodeById.get(endNodeId)?.name ?? ext(ix).symbolById.get(endNodeId)?.name ?? endNodeId) : null;
  if (endNodeId) {
    const touches = (s: FlowStep) => s.nodeId === endNodeId || s.componentId === endNodeId || ancestors(ix, s.nodeId).includes(endNodeId);
    const byId = new Map(flow.steps.map((s) => [s.id, s]));
    const ends = new Set(flow.steps.filter((s) => !s.isSubstep && touches(s)).map((s) => s.id));
    if (ends.size === 0) return null; // the walker reports that the end node was not reached
    // forward from the start without passing an end step, then keep what can reach an end step
    const forward = new Set<string>();
    const queue = [flow.startStepId];
    while (queue.length) {
      const id = queue.shift()!;
      if (forward.has(id) || !byId.has(id)) continue;
      forward.add(id);
      if (ends.has(id)) continue;
      for (const t of byId.get(id)!.next) queue.push(t.stepId);
    }
    const onPath = new Set([...ends].filter((id) => forward.has(id)));
    if (onPath.size === 0) return null;
    let grew = true;
    while (grew) {
      grew = false;
      for (const id of forward) {
        if (onPath.has(id)) continue;
        if (byId.get(id)!.next.some((t) => onPath.has(t.stepId) && !ends.has(id))) {
          onPath.add(id);
          grew = true;
        }
      }
    }
    const keep = new Set(onPath);
    for (const id of onPath) {
      const s = byId.get(id)!;
      if (s.kind === 'decision') for (const t of s.next) if (t.kind !== 'normal') keep.add(t.stepId);
    }
    const withSubsteps = (id: string) => {
      for (const sub of byId.get(id)?.substeps ?? []) {
        if (keep.has(sub)) continue;
        keep.add(sub);
        withSubsteps(sub);
      }
    };
    for (const id of [...keep]) withSubsteps(id);
    flow.steps = flow.steps.filter((s) => keep.has(s.id));
    for (const s of flow.steps) {
      s.next = s.next.filter((t) => keep.has(t.stepId));
      s.substeps = s.substeps.filter((id) => keep.has(id));
    }
    flow.participants = flow.participants.filter((p) => flow.steps.some((s) => s.nodeId === p || s.fromNodeId === p));
    flow.componentIds = flow.componentIds.filter((c) => flow.steps.some((s) => s.componentId === c));
    flow.hasErrorPath = flow.steps.some((s) => s.kind === 'error' || s.next.some((t) => t.kind === 'error'));
    flow.hasAsync = flow.steps.some((s) => s.kind === 'async-handoff' || s.next.some((t) => t.kind === 'async'));
  }
  const startName = ix.nodeById.get(startNodeId)?.name ?? ep.name;
  flow.id = focusId(startNodeId, endNodeId);
  flow.name = focusLabel(startName, endName, name);
  flow.technicalName = `focus: ${startNodeId}${endNodeId ? ` -> ${endNodeId}` : ''}`;
  flow.evidence = {
    ...flow.evidence,
    rationale: `${flow.evidence.rationale ? `${flow.evidence.rationale} ` : ''}Reuses the mapped flow ${mapped.id} because the start node is the handler of entry point ${ep.name}${endNodeId ? `; cut at the first steps that reach ${endName}` : ''}.`,
  };
  return flow;
}

export function focus(ix: BundleIndex, startNodeId: string, endNodeId?: string, name?: string): Flow | null {
  const x = ext(ix);
  const startNode = ix.nodeById.get(startNodeId);
  const startSym = x.symbolById.get(startNodeId);
  if (!startNode && !startSym) return null;
  if (endNodeId && !ix.nodeById.has(endNodeId) && !x.symbolById.has(endNodeId)) return null;
  const reused = reuseMappedFlow(ix, startNodeId, endNodeId, name);
  if (reused) return reused;

  let roots: string[] = [];
  if (startSym) roots = [startSym.id];
  else if (startNode) {
    const files = startNode.id.startsWith('file:') ? [startNode.id.slice(5)] : startNode.files;
    const syms = files.flatMap((p) => x.symbolsByPath.get(p) ?? []);
    roots = rootsOf(syms)
      .slice(0, 8)
      .map((s) => s.id);
    if (!roots.length && startNode.id.startsWith('file:') && x.fileByPath.has(startNode.id.slice(5))) roots = [`mod:${startNode.id.slice(5)}`];
  }
  if (!roots.length) return null;

  const provider = new BundleFactProvider(ix);
  const graph = new GraphContext(ix.bundle.nodes, ix.bundle.edges, componentMap(ix));
  const firstScope = provider.scope(roots[0]);
  const path = firstScope?.path ?? '';
  const eps = ix.bundle.entryPoints.filter((e) => e.ref.path === path);
  const side = eps.some((e) => e.kind === 'http-route') ? 'server' : eps.some((e) => e.kind === 'ui-event') ? 'client' : /\.(jsx|tsx)$/.test(path) ? 'client' : 'other';
  const endName = endNodeId ? (ix.nodeById.get(endNodeId)?.name ?? x.symbolById.get(endNodeId)?.name ?? endNodeId) : null;
  const stopAt = endNodeId ? (nodeId: string) => nodeId === endNodeId || ancestors(ix, nodeId).includes(endNodeId) : undefined;

  // client requests: the http edge recorded for the call site names the backend route; its
  // server-side steps live in that route's own mapped flow (not re-walked here)
  const matchHttp = (ev: HttpEvent): HttpMatch | null => {
    const e = ev.edgeId ? ix.edgeById.get(ev.edgeId) : undefined;
    if (!e) return null;
    const targetPaths = provider.pathsOf(e.target);
    const ep = ix.bundle.entryPoints.find((p) => p.kind === 'http-route' && (p.nodeId === e.target || (targetPaths.has(p.ref.path) && p.name === e.label)));
    if (!ep) return null;
    const routeFlow = ep.flowId ? ix.flowById.get(ep.flowId) : undefined;
    return {
      graph: null,
      label: ep.name,
      score: e.evidence.status === 'source-confirmed' ? 1 : 0.6,
      reason: routeFlow ? `its server-side steps are shown in the separately mapped flow “${routeFlow.name}” (${routeFlow.id})` : (ep.unmappedReason ?? 'no flow was mapped for that route'),
    };
  };
  const sg = new StepGraph();
  const walker = new FlowWalker(provider, graph, sg, { side, hooks: { ...(stopAt ? { stopAt } : {}), matchHttp } });
  const startName = startNode?.name ?? startSym!.name;
  const startRef: SourceRef | undefined = startSym
    ? { revisionId: ix.bundle.revisionId, path: startSym.path, startLine: startSym.startLine, endLine: startSym.endLine, symbol: startSym.qualifiedName, kind: 'code' }
    : startNode?.evidence.refs[0];
  const trigger = sg.primary({
    title: `Start at ${startName}`,
    description: `User-selected starting point${endName ? `, following calls until ${endName} is reached` : ''}. ${roots.length > 1 ? `${roots.length} entry functions are shown as alternative branches (no order between them is implied).` : ''}`.trim(),
    kind: 'trigger',
    nodeId: ix.nodeById.has(startNodeId) ? startNodeId : graph.nodeFor(startSym?.id ?? null, startSym?.path ?? path),
    componentId: graph.componentOf(path),
    ref: startRef,
    concepts: [],
    evidence: { status: 'source-confirmed', method: 'user', refs: startRef ? [startRef] : [], rationale: 'Start point chosen by the user.' },
  });
  if (stopAt && stopAt(trigger.nodeId)) walker.stopped = true;
  if (roots.length === 1) {
    walker.walk({ scopeId: roots[0], frameStepId: trigger.id });
  } else {
    for (const r of roots) {
      if (walker.stopped) break;
      const scope = provider.scope(r);
      if (!scope) continue;
      const entry = sg.alternative(
        trigger.id,
        {
          title: sentenceFromIdentifier(scope.name),
          description: `Entry function \`${scope.qualifiedName}\` (${scope.path}:${scope.startLine}).`,
          kind: 'call',
          nodeId: graph.nodeFor(scope.symbol?.id ?? null, scope.path),
          componentId: graph.componentOf(scope.path),
          ref: { revisionId: ix.bundle.revisionId, path: scope.path, startLine: scope.startLine, endLine: scope.endLine, kind: 'code' },
          concepts: [],
          evidence: { status: 'source-confirmed', method: 'deterministic', refs: [] },
        },
        'branch',
        `entry: ${scope.name}`,
      );
      sg.tails = [{ id: entry.id, kind: 'normal' }];
      walker.walk({ scopeId: r, frameStepId: entry.id });
    }
  }
  const reached = !endNodeId || walker.stopped;
  if (!reached) sg.gap(`The end node ${endName} was not reached from ${startName} within the walk bounds (depth 6, 40 steps); no path between them is claimed.`);
  const label = focusLabel(startName, endName, name);
  const ambiguous = [...provider.ambiguousOrder];
  const built = assembleFlow(
    {
      id: focusId(startNodeId, endNodeId),
      name: label,
      technicalName: `focus: ${startNodeId}${endNodeId ? ` -> ${endNodeId}` : ''}`,
      category: 'other',
      trigger: { kind: 'library-export', description: `Start at ${startName}`, ...(startRef ? { ref: startRef } : {}) },
      entryPointId: null,
      actors: [],
      preconditions: [],
      refs: [],
      rationale:
        'Built on request from the stored analysis of this revision (resolved calls, data-access edges and steps of previously mapped flows). Each step is a source fact, but the order and transitions between steps are reconstructed and therefore inferred: branches, statements, responses and try/catch blocks are known only where earlier flows visited this code, so error propagation elsewhere is not traced.' +
        (ambiguous.length ? ` The order of facts on the same line could not be determined at ${ambiguous.slice(0, 3).join(', ')}${ambiguous.length > 3 ? ` and ${ambiguous.length - 3} more` : ''}; the call is shown first there.` : ''),
      // ordering and transitions are a reconstruction from stored facts, never a parse of the code
      inferred: true,
    },
    sg,
    graph,
  );
  if (ambiguous.length) {
    for (const s of built.flow.steps) {
      const at = s.evidence.refs[0];
      if (at?.startLine && ambiguous.includes(`${at.path}:${at.startLine}`) && s.evidence.status === 'source-confirmed') {
        s.evidence = { ...s.evidence, status: 'inferred', method: 'heuristic', rationale: `${s.evidence.rationale ? `${s.evidence.rationale} ` : ''}Its position relative to other facts on line ${at.startLine} is assumed.` };
      }
    }
  }
  return built.flow;
}
