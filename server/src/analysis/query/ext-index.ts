/**
 * Extended, lazily built indexes over an analysis bundle (cached per BundleIndex),
 * plus small graph helpers shared by the query modules.
 */
import type {
  ArchEdge,
  ArchNode,
  EdgeKind,
  EntryPoint,
  EvidenceStatus,
  Flow,
  InventoryFile,
  SourceRef,
  SymbolInfo,
  TechnologyInstance,
} from '@codeatlas/shared';
import type { FlowSummary } from '@codeatlas/shared';
import type { BundleIndex } from '../query.js';

export interface ExtIndex {
  childrenOf: Map<string | null, ArchNode[]>;
  outEdges: Map<string, ArchEdge[]>;
  inEdges: Map<string, ArchEdge[]>;
  symbolById: Map<string, SymbolInfo>;
  symbolsByPath: Map<string, SymbolInfo[]>;
  /** callee symbol id -> caller symbol ids */
  callersOf: Map<string, string[]>;
  fileByPath: Map<string, InventoryFile>;
  epById: Map<string, EntryPoint>;
  techById: Map<string, TechnologyInstance>;
  /** node id -> flow ids touching it (participants, components, step nodes) */
  flowsByNode: Map<string, string[]>;
  /** edge id -> flow ids (edge.flows + step.edgeId) */
  flowsByEdge: Map<string, string[]>;
  descendantsMemo: Map<string, Set<string>>;
}

const cache = new WeakMap<BundleIndex, ExtIndex>();

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k);
  if (list) {
    if (!list.includes(v)) list.push(v);
  } else m.set(k, [v]);
}

export function ext(ix: BundleIndex): ExtIndex {
  const hit = cache.get(ix);
  if (hit) return hit;
  const b = ix.bundle;
  const e: ExtIndex = {
    childrenOf: new Map(),
    outEdges: new Map(),
    inEdges: new Map(),
    symbolById: new Map(),
    symbolsByPath: new Map(),
    callersOf: new Map(),
    fileByPath: new Map(),
    epById: new Map(),
    techById: new Map(),
    flowsByNode: new Map(),
    flowsByEdge: new Map(),
    descendantsMemo: new Map(),
  };
  for (const n of b.nodes) push(e.childrenOf, n.parentId && ix.nodeById.has(n.parentId) ? n.parentId : null, n);
  for (const ed of b.edges) {
    push(e.outEdges, ed.source, ed);
    push(e.inEdges, ed.target, ed);
    for (const f of ed.flows) push(e.flowsByEdge, ed.id, f);
  }
  for (const s of b.symbols) {
    e.symbolById.set(s.id, s);
    push(e.symbolsByPath, s.path, s);
  }
  for (const s of b.symbols) for (const c of s.calls) push(e.callersOf, c, s.id);
  for (const f of b.inventory) e.fileByPath.set(f.path, f);
  for (const p of b.entryPoints) e.epById.set(p.id, p);
  for (const t of b.technologies) e.techById.set(t.id, t);
  for (const n of b.nodes) for (const f of n.flows) push(e.flowsByNode, n.id, f);
  for (const f of b.flows) {
    for (const id of [...f.participants, ...f.componentIds]) push(e.flowsByNode, id, f.id);
    for (const s of f.steps) {
      push(e.flowsByNode, s.nodeId, f.id);
      if (s.edgeId) push(e.flowsByEdge, s.edgeId, f.id);
    }
  }
  cache.set(ix, e);
  return e;
}

/** self + parent chain, nearest first */
export function ancestors(ix: BundleIndex, id: string): string[] {
  const out = [id];
  const seen = new Set(out);
  let cur = ix.nodeById.get(id);
  while (cur?.parentId && !seen.has(cur.parentId) && ix.nodeById.has(cur.parentId)) {
    out.push(cur.parentId);
    seen.add(cur.parentId);
    cur = ix.nodeById.get(cur.parentId);
  }
  return out;
}

/** all descendants (excluding self) */
export function descendants(ix: BundleIndex, id: string): Set<string> {
  const x = ext(ix);
  const memo = x.descendantsMemo.get(id);
  if (memo) return memo;
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const c of x.childrenOf.get(cur) ?? []) {
      if (out.has(c.id) || c.id === id) continue;
      out.add(c.id);
      stack.push(c.id);
    }
  }
  x.descendantsMemo.set(id, out);
  return out;
}

/** nearest ancestor-or-self contained in `allowed` */
export function liftInto(ix: BundleIndex, id: string, allowed: Set<string>): string | null {
  for (const a of ancestors(ix, id)) if (allowed.has(a)) return a;
  return null;
}

const STATUS_RANK: Record<EvidenceStatus, number> = { 'source-confirmed': 3, 'runtime-observed': 2, inferred: 1, unknown: 0 };

/**
 * Aggregate edges whose endpoints are lifted to other nodes (e.g. file edges shown between
 * components). Edges that keep both endpoints are returned unchanged; lifted ones are merged
 * per (kind, source, target) into synthetic edges with `aggregatedFrom` set.
 */
export function liftEdges(edges: ArchEdge[], lift: (id: string) => string | null, opts: { dropKinds?: EdgeKind[] } = {}): ArchEdge[] {
  const out = new Map<string, ArchEdge>();
  const originals = new Set<string>();
  const synth = new Map<string, { edge: ArchEdge; labels: Set<string>; data: Set<string>; count: number }>();
  for (const e of edges) {
    if (opts.dropKinds?.includes(e.kind)) continue;
    const s = lift(e.source);
    const t = lift(e.target);
    if (!s || !t || s === t) continue;
    if (s === e.source && t === e.target) {
      out.set(e.id, e);
      originals.add(`${e.kind}|${s}|${t}`);
      continue;
    }
    const key = `${e.kind}|${s}|${t}`;
    const cur = synth.get(key);
    if (!cur) {
      synth.set(key, {
        edge: {
          id: key,
          source: s,
          target: t,
          kind: e.kind,
          label: e.label,
          description: '',
          async: e.async,
          crossCutting: e.crossCutting,
          weight: e.weight,
          evidence: { status: e.evidence.status, method: e.evidence.method, refs: [...e.evidence.refs].slice(0, 10) },
          confidence: e.confidence,
          flows: [...e.flows],
          aggregatedFrom: 1,
        },
        labels: new Set([e.label]),
        data: new Set(e.data ? e.data.split(', ') : []),
        count: 1,
      });
      continue;
    }
    const a = cur.edge;
    cur.count++;
    cur.labels.add(e.label);
    if (e.data) for (const d of e.data.split(', ')) cur.data.add(d);
    a.weight += e.weight;
    a.async = a.async || e.async;
    a.crossCutting = a.crossCutting || e.crossCutting;
    a.confidence = Math.max(a.confidence, e.confidence);
    if (STATUS_RANK[e.evidence.status] > STATUS_RANK[a.evidence.status]) {
      a.evidence.status = e.evidence.status;
      a.evidence.method = e.evidence.method;
    }
    for (const r of e.evidence.refs) if (a.evidence.refs.length < 10) a.evidence.refs.push(r);
    for (const f of e.flows) if (!a.flows.includes(f)) a.flows.push(f);
    a.aggregatedFrom = cur.count;
  }
  for (const [key, { edge, labels, data, count }] of synth) {
    if (originals.has(key)) continue; // an explicit edge at this level already exists
    edge.label = labels.size === 1 ? [...labels][0] : edge.kind;
    // say what crosses (functions called, tables, routes, channels), not only how many relations
    const items = [...data].filter((d) => d && !/^\d+ more$/.test(d) && !/ and \d+ more$/.test(d));
    const named = items.length ? items : [...labels].filter((l) => l && l !== edge.kind && !/\+\d+ more$/.test(l));
    if (items.length) edge.data = items.length > 8 ? `${items.slice(0, 8).join(', ')} and ${items.length - 8} more` : items.join(', ');
    const what = named.length ? `: ${named.slice(0, 6).join(', ')}${named.length > 6 ? ` and ${named.length - 6} more` : ''}` : '';
    edge.description = `Aggregated from ${count} lower-level "${edge.kind}" relationship${count === 1 ? '' : 's'} between the contents of these nodes${what}.`;
    out.set(key, edge);
  }
  return [...out.values()];
}

export function flowSummary(f: Flow): FlowSummary {
  return {
    id: f.id,
    name: f.name,
    technicalName: f.technicalName,
    category: f.category,
    stepCount: f.steps.filter((s) => !s.isSubstep).length,
    status: f.status,
    hasErrorPath: f.hasErrorPath,
    hasAsync: f.hasAsync,
    componentIds: f.componentIds,
  };
}

export function refLabel(r: SourceRef): string {
  return `${r.path}${r.startLine ? `:${r.startLine}${r.endLine && r.endLine !== r.startLine ? `-${r.endLine}` : ''}` : ''}`;
}

export function isResourceNode(n: ArchNode): boolean {
  return (
    n.kind === 'datastore' ||
    n.kind === 'cache' ||
    n.kind === 'queue' ||
    n.kind === 'external' ||
    n.kind === 'ai-service' ||
    n.id.startsWith('store:') ||
    n.id.startsWith('ext:')
  );
}

export function isCrossCutting(n: ArchNode): boolean {
  return n.kind === 'crosscutting' || n.layer === 'crosscutting' || n.kind === 'test-suite' || n.kind === 'config' || n.tags.includes('cross-cutting');
}
