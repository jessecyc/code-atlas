/**
 * Relationship queries: path tracing between nodes, upstream impact, edge detail.
 * Every answer is limited to analyzed relationships and says so; nothing is invented.
 */
import type { ArchEdge, EdgeDetailResponse, PathResponse, SourceRef } from '@codeatlas/shared';
import type { BundleIndex } from '../query.js';
import { ancestors, descendants, ext, flowSummary, liftEdges, refLabel } from './ext-index.js';

const MAX_VISIT = 50_000;

function name(ix: BundleIndex, id: string): string {
  return ix.nodeById.get(id)?.name ?? id;
}

interface Step {
  node: string;
  edge: string | null;
  prev: Step | null;
}

function unwind(s: Step): { nodeIds: string[]; edgeIds: string[] } {
  const nodeIds: string[] = [];
  const edgeIds: string[] = [];
  for (let cur: Step | null = s; cur; cur = cur.prev) {
    nodeIds.unshift(cur.node);
    if (cur.edge) edgeIds.unshift(cur.edge);
  }
  return { nodeIds, edgeIds };
}

/** BFS from any of `sources` to any of `targets`; directed or ignoring direction. */
function bfs(ix: BundleIndex, sources: Iterable<string>, targets: Set<string>, directed: boolean): Step | null {
  const x = ext(ix);
  const seen = new Set<string>();
  const queue: Step[] = [];
  for (const s of sources) {
    seen.add(s);
    queue.push({ node: s, edge: null, prev: null });
  }
  let head = 0;
  while (head < queue.length && seen.size < MAX_VISIT) {
    const cur = queue[head++];
    if (targets.has(cur.node) && cur.prev) return cur;
    const nexts: [string, ArchEdge][] = (x.outEdges.get(cur.node) ?? []).map((e) => [e.target, e]);
    if (!directed) for (const e of x.inEdges.get(cur.node) ?? []) nexts.push([e.source, e]);
    for (const [n, e] of nexts) {
      if (seen.has(n) || !ix.nodeById.has(n)) continue;
      seen.add(n);
      const step = { node: n, edge: e.id, prev: cur };
      if (targets.has(n)) return step;
      queue.push(step);
    }
  }
  return null;
}

export function path(ix: BundleIndex, from: string, to: string): PathResponse {
  for (const id of [from, to]) {
    if (!ix.nodeById.has(id)) return { found: false, nodeIds: [], edgeIds: [], message: `Unknown node: ${id}.` };
  }
  if (from === to) return { found: true, nodeIds: [from], edgeIds: [], message: 'Start and end are the same node.' };
  const a = name(ix, from);
  const b = name(ix, to);

  const direct = bfs(ix, [from], new Set([to]), true);
  if (direct) {
    const p = unwind(direct);
    return { found: true, ...p, message: `Directed path from ${a} to ${b} (${p.edgeIds.length} hop${p.edgeIds.length === 1 ? '' : 's'}).` };
  }
  if (descendants(ix, from).has(to) || descendants(ix, to).has(from)) {
    const [outer, inner] = descendants(ix, from).has(to) ? [from, to] : [to, from];
    const chain = ancestors(ix, inner);
    const nodeIds = chain.slice(0, chain.indexOf(outer) + 1).reverse();
    return { found: true, nodeIds: outer === from ? nodeIds : [...nodeIds].reverse(), edgeIds: [], message: `${name(ix, outer)} contains ${name(ix, inner)} (containment, not a dependency).` };
  }
  // relationships recorded at a finer level (e.g. between files inside two components)
  const inner = bfs(ix, [from, ...descendants(ix, from)], new Set([to, ...descendants(ix, to)]), true);
  if (inner) {
    const p = unwind(inner);
    const nodeIds = [...(p.nodeIds[0] !== from ? [from] : []), ...p.nodeIds, ...(p.nodeIds[p.nodeIds.length - 1] !== to ? [to] : [])];
    return {
      found: true,
      nodeIds,
      edgeIds: p.edgeIds,
      message: `Directed path between elements inside ${a} and ${b} (${p.edgeIds.length} hop${p.edgeIds.length === 1 ? '' : 's'}): ${p.nodeIds.map((n) => name(ix, n)).join(' -> ')}.`,
    };
  }
  const undirected = bfs(ix, [from], new Set([to]), false);
  if (undirected) {
    const p = unwind(undirected);
    return {
      found: true,
      ...p,
      message: `No directed path from ${a} to ${b}; they are connected ignoring direction (${p.edgeIds.length} hop${p.edgeIds.length === 1 ? '' : 's'}).`,
    };
  }
  return {
    found: false,
    nodeIds: [],
    edgeIds: [],
    message: `No known path between ${a} and ${b} in the analyzed relationships. This does not prove they are unrelated: dynamic calls, configuration or code outside the snapshot could still connect them.`,
  };
}

export function impact(ix: BundleIndex, nodeId: string, maxDepth = 4): { nodeId: string; name: string; distance: number; via: string }[] {
  if (!ix.nodeById.has(nodeId)) return [];
  const x = ext(ix);
  const start = [nodeId, ...descendants(ix, nodeId)];
  const excluded = new Set([...start, ...ancestors(ix, nodeId)]);
  const found = new Map<string, { distance: number; via: string }>();
  const queue: { id: string; dist: number }[] = start.map((id) => ({ id, dist: 0 }));
  let head = 0;
  while (head < queue.length && found.size < 500) {
    const cur = queue[head++];
    if (cur.dist >= maxDepth) continue;
    for (const e of x.inEdges.get(cur.id) ?? []) {
      const src = e.source;
      if (excluded.has(src) || found.has(src) || !ix.nodeById.has(src)) continue;
      const via =
        cur.dist === 0
          ? cur.id === nodeId
            ? `${e.kind} ${name(ix, nodeId)}`
            : `${e.kind} ${name(ix, cur.id)} (inside ${name(ix, nodeId)})`
          : `${e.kind} ${name(ix, cur.id)}`;
      found.set(src, { distance: cur.dist + 1, via });
      queue.push({ id: src, dist: cur.dist + 1 });
    }
  }
  return [...found.entries()]
    .map(([id, v]) => ({ nodeId: id, name: name(ix, id), distance: v.distance, via: v.via }))
    .sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name))
    .slice(0, 200);
}

/** " (client call)" / " (route definition)" for the two kinds of reference an http edge carries */
function httpSide(ix: BundleIndex, e: ArchEdge, r: SourceRef): string {
  const filesOf = (id: string): string[] => {
    if (id.startsWith('file:')) return [id.slice(5)];
    const s = ext(ix).symbolById.get(id);
    if (s) return [s.path];
    return ix.nodeById.get(id)?.files ?? [];
  };
  if (filesOf(e.target).includes(r.path)) return ' (route definition)';
  if (filesOf(e.source).includes(r.path)) return ' (call site)';
  return '';
}

export function edgeDetail(ix: BundleIndex, edgeId: string): EdgeDetailResponse | null {
  const x = ext(ix);
  let edge = ix.edgeById.get(edgeId);
  const parts = edgeId.split('|');
  const kind = (edge?.kind ?? parts[0]) as ArchEdge['kind'];
  const src = edge?.source ?? parts[1];
  const tgt = edge?.target ?? parts.slice(2).join('|');
  if (!src || !tgt || !ix.nodeById.has(src) || !ix.nodeById.has(tgt)) return null;
  const srcSet = new Set([src, ...descendants(ix, src)]);
  const tgtSet = new Set([tgt, ...descendants(ix, tgt)]);
  const lower = ix.bundle.edges.filter((e) => e.kind === kind && e.id !== edgeId && srcSet.has(e.source) && tgtSet.has(e.target));
  if (!edge) {
    // synthetic (lens-aggregated) edge id: rebuild it from the lower-level relationships
    if (!lower.length) return null;
    edge = liftEdges(lower, (id) => (srcSet.has(id) ? src : tgtSet.has(id) ? tgt : null))[0];
    if (!edge) return null;
  }
  const underlying: { description: string; ref: SourceRef }[] = [];
  const seen = new Set<string>();
  const add = (description: string, ref: SourceRef) => {
    const k = `${ref.path}:${ref.startLine ?? ''}:${ref.endLine ?? ''}`;
    if (seen.has(k) || underlying.length >= 100) return;
    seen.add(k);
    underlying.push({ description, ref });
  };
  // Each reference is described by the finest relationship that carries it (symbol level first),
  // so an underlying call site shows its own route / callee / table - never the aggregated label
  // of the whole edge (e.g. "GET /api/tasks +3 more" on a POST call).
  const levelRank: Record<string, number> = { A4: 0, A3: 1, A2: 2, A1: 3, A0: 4 };
  const rankOf = (e: ArchEdge) => levelRank[ix.nodeById.get(e.source)?.level ?? 'A4'] ?? 5;
  const aggregated = (label: string) => /\+\d+ more$|, | and \d+ more$/.test(label);
  const describeRef = (e: ArchEdge, r: SourceRef): string => {
    const side = e.kind === 'http' ? httpSide(ix, e, r) : '';
    const what = e.label && e.label !== e.kind && !aggregated(e.label) ? e.label : e.data && !/ and \d+ more$/.test(e.data) && !e.data.includes(', ') ? `${e.kind} ${e.data}` : e.kind;
    return `${what}${side}: ${name(ix, e.source)} -> ${name(ix, e.target)}`;
  };
  for (const e of [...lower].sort((a, b) => rankOf(a) - rankOf(b) || a.id.localeCompare(b.id))) {
    for (const r of e.evidence.refs) add(describeRef(e, r), r);
  }
  for (const r of edge.evidence.refs) add(describeRef(edge, r), r);
  const flowIds = new Set([...edge.flows, ...(x.flowsByEdge.get(edge.id) ?? [])]);
  for (const e of lower) for (const f of x.flowsByEdge.get(e.id) ?? []) flowIds.add(f);
  return {
    edge,
    source: ix.nodeById.get(src)!,
    target: ix.nodeById.get(tgt)!,
    underlying,
    flows: [...flowIds].map((id) => ix.flowById.get(id)).filter((f) => !!f).map((f) => flowSummary(f!)),
  };
}
