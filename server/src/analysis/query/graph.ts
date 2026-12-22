/**
 * Questions about connections: what uses something, and the places behind one connection. An answer only speaks
 * about connections that were found in the files.
 */
import type { ArchEdge, ArchNode, FlowSummary, SourceRef } from '@codeatlas/shared';
import type { BundleIndex } from '../query.js';
import { ancestors, descendants, ext, flowSummary, liftEdges } from './ext-index.js';

/** One connection with its two ends, the places in the code behind it (call sites, imports) and the paths that use it. */
export interface EdgeDetail {
  edge: ArchEdge;
  source: ArchNode;
  target: ArchNode;
  underlying: { description: string; ref: SourceRef }[];
  flows: FlowSummary[];
}

function name(ix: BundleIndex, id: string): string {
  return ix.nodeById.get(id)?.name ?? id;
}

/**
 * What uses a node, directly or through others. The answer is at one level, so it can be counted: files for files,
 * folders, parts and stores, functions for a function.
 */
export function impact(ix: BundleIndex, nodeId: string, maxDepth = 4): { nodeId: string; name: string; distance: number; via: string }[] {
  const node = ix.nodeById.get(nodeId);
  if (!node) return [];
  const x = ext(ix);
  const start = [nodeId, ...descendants(ix, nodeId)];
  const excluded = new Set([...start, ...ancestors(ix, nodeId)]);
  const found = new Map<string, { distance: number; via: string }>();
  const queue: { id: string; dist: number }[] = start.map((id) => ({ id, dist: 0 }));
  for (let cur = queue.shift(); cur; cur = queue.shift()) {
    if (cur.dist >= maxDepth) continue;
    for (const e of x.inEdges.get(cur.id) ?? []) {
      const src = e.source;
      if (excluded.has(src) || found.has(src) || !ix.nodeById.has(src)) continue;
      const inside = cur.dist === 0 && cur.id !== nodeId ? ` (inside ${node.name})` : '';
      found.set(src, { distance: cur.dist + 1, via: `${e.kind} ${name(ix, cur.id)}${inside}` });
      queue.push({ id: src, dist: cur.dist + 1 });
    }
  }
  const level = node.level === 'A4' ? 'A4' : 'A3';
  return [...found]
    .filter(([id]) => ix.nodeById.get(id)!.level === level)
    .map(([id, v]) => ({ nodeId: id, name: name(ix, id), distance: v.distance, via: v.via }))
    .sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name));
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

export function edgeDetail(ix: BundleIndex, edgeId: string): EdgeDetail | null {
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
    // an edge that stands for several (older diagrams drew such ones): rebuild it from the lower-level relationships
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
