/**
 * Architecture map queries: whole-system graph (A0..A3), progressive children, breadcrumbs.
 *
 * The map payload is bounded (BRD section 16: never load a very large graph entirely into the
 * browser):
 *   - map nodes carry no heavy per-node arrays (symbols, flows, entry points, tests; unit file
 *     lists; at most 2 evidence refs, documented text shortened) and map edges at most 1 evidence
 *     ref - the node and edge detail endpoints return everything;
 *   - above the node budget, files (A3) are left out first, then nested components, then the
 *     smallest top-level components; above the edge budget, the lightest relationships are left
 *     out (heaviest and highest-level first). Every omission sets `filesOmitted`, and the left-out
 *     parts load through /architecture/children when a group is opened (node.childCount still
 *     states the true number of children, so the client knows a group is incomplete).
 */
import type { ArchEdge, ArchitectureResponse, ArchNode, ChildrenResponse } from '@codeatlas/shared';
import type { BundleIndex } from '../query.js';
import { config } from '../../config.js';
import { ancestors, ext, isCrossCutting, isResourceNode, liftEdges, liftInto } from './ext-index.js';

/** node budget of one map/lens payload (CODEATLAS_MAP_MAX_NODES, default 1500; see config.ts) */
export const DEFAULT_MAX_NODES = config.map.maxNodes;
/** edge budget of one map/lens payload (CODEATLAS_MAP_MAX_EDGES, default 4000; see config.ts) */
export const DEFAULT_MAX_EDGES = config.map.maxEdges;
const MAP_NODE_REFS = 2;
const MAP_EDGE_REFS = 1;
const MAP_COMPONENT_FILES = 50;
const MAP_DOC_CHARS = 240;

const LEVEL_RANK: Record<string, number> = { A0: 0, A1: 1, A2: 2, A3: 3, A4: 4 };

/** A node as shown on a map: heavy per-node arrays removed (the node detail endpoint has them). */
export function mapNode(n: ArchNode): ArchNode {
  const files = n.level === 'A3' ? n.files : n.level === 'A2' ? n.files.slice(0, MAP_COMPONENT_FILES) : [];
  return {
    ...n,
    files,
    symbols: [],
    flows: [],
    entryPoints: [],
    tests: [],
    evidence: { ...n.evidence, refs: n.evidence.refs.slice(0, MAP_NODE_REFS) },
    ...(n.documented && n.documented.text.length > MAP_DOC_CHARS ? { documented: { ...n.documented, text: `${n.documented.text.slice(0, MAP_DOC_CHARS - 1)}…` } } : {}),
  };
}

/** An edge as shown on a map: a few evidence refs (the edge detail endpoint lists all underlying references). */
export function mapEdge(e: ArchEdge): ArchEdge {
  return e.evidence.refs.length > MAP_EDGE_REFS ? { ...e, evidence: { ...e.evidence, refs: e.evidence.refs.slice(0, MAP_EDGE_REFS) } } : e;
}

/**
 * Keep at most `max` nodes: A4/A3 first go, then nested components, then the components with the
 * fewest files. A0/A1 nodes, resources and nodes the caller marks as essential are always kept.
 */
export function boundNodes(nodes: ArchNode[], max: number, essential: (n: ArchNode) => boolean = () => false): { nodes: ArchNode[]; omitted: number } {
  if (nodes.length <= max) return { nodes, omitted: 0 };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const keepAlways = (n: ArchNode) => essential(n) || LEVEL_RANK[n.level] <= 1 || isResourceNode(n);
  let kept = nodes.filter((n) => n.level !== 'A4' || keepAlways(n));
  if (kept.length > max) kept = kept.filter((n) => n.level !== 'A3' || keepAlways(n));
  const nested = (n: ArchNode) => n.level === 'A2' && !!n.parentId && byId.get(n.parentId)?.level === 'A2';
  if (kept.length > max) kept = kept.filter((n) => !nested(n) || keepAlways(n));
  if (kept.length > max) {
    const fixed = kept.filter(keepAlways);
    const size = (n: ArchNode) => Math.max(n.fileCount, n.files.length);
    const rest = kept.filter((n) => !keepAlways(n)).sort((a, b) => size(b) - size(a) || b.childCount - a.childCount || a.id.localeCompare(b.id));
    const room = Math.max(0, max - fixed.length);
    const chosen = new Set(rest.slice(0, room).map((n) => n.id));
    kept = kept.filter((n) => keepAlways(n) || chosen.has(n.id));
  }
  return { nodes: kept, omitted: nodes.length - kept.length };
}

/** Keep the `max` most important edges: between higher-level nodes first, then heaviest. */
export function boundEdges(edges: ArchEdge[], max: number, levelOf: (id: string) => string | undefined): { edges: ArchEdge[]; omitted: number } {
  if (edges.length <= max) return { edges, omitted: 0 };
  const rank = (e: ArchEdge) => Math.max(LEVEL_RANK[levelOf(e.source) ?? 'A4'] ?? 4, LEVEL_RANK[levelOf(e.target) ?? 'A4'] ?? 4);
  const sorted = [...edges].sort((a, b) => rank(a) - rank(b) || b.weight - a.weight || a.id.localeCompare(b.id));
  return { edges: sorted.slice(0, max), omitted: edges.length - max };
}

export function architecture(ix: BundleIndex, opts?: { maxNodes?: number; maxEdges?: number }): ArchitectureResponse {
  const maxNodes = opts?.maxNodes ?? DEFAULT_MAX_NODES;
  const maxEdges = opts?.maxEdges ?? DEFAULT_MAX_EDGES;
  const all = ix.bundle.nodes.filter((n) => n.level !== 'A4');
  const bounded = boundNodes(all, maxNodes);
  const nodes = bounded.nodes;
  const keep = new Set(nodes.map((n) => n.id));
  // Symbol-level edges never appear on the architecture map. Relationships of left-out nodes
  // (files, nested components) are lifted onto their nearest shown ancestor (aggregated).
  const candidates = ix.bundle.edges.filter((e) => {
    const s = ix.nodeById.get(e.source);
    const t = ix.nodeById.get(e.target);
    if (!s || !t) return false;
    if (s.level === 'A4' || t.level === 'A4') return false;
    return true;
  });
  const lifted = liftEdges(candidates, (id) => (bounded.omitted ? liftInto(ix, id, keep) : keep.has(id) ? id : null));
  const edgeBound = boundEdges(lifted, maxEdges, (id) => ix.nodeById.get(id)?.level);
  return {
    revisionId: ix.bundle.revisionId,
    nodes: nodes.map(mapNode),
    edges: edgeBound.edges.map(mapEdge),
    filesOmitted: bounded.omitted > 0 || edgeBound.omitted > 0,
    crossCutting: nodes.filter(isCrossCutting).map((n) => n.id),
  };
}

export function children(ix: BundleIndex, parentId: string): ChildrenResponse {
  const x = ext(ix);
  const parent = ix.nodeById.get(parentId);
  if (!parent) return { parentId, nodes: [], edges: [] };
  const kids: ArchNode[] = [...(x.childrenOf.get(parentId) ?? [])];
  // symbols listed on a file node but parented elsewhere (e.g. under a class) are still children of the file view
  if (parent.level === 'A3') {
    for (const sid of parent.symbols) {
      const n = ix.nodeById.get(sid);
      if (n && !kids.includes(n)) kids.push(n);
    }
  }
  const childIds = new Set(kids.map((n) => n.id));
  const siblings = (x.childrenOf.get(parent.parentId && ix.nodeById.has(parent.parentId) ? parent.parentId : null) ?? []).filter((n) => n.id !== parentId);
  const context = new Set([...childIds, ...siblings.map((n) => n.id), parentId]);
  // edges touching the children, with the far end lifted onto the parent's siblings when it lives inside one
  const touching = ix.bundle.edges.filter((e) => childIds.has(e.source) || childIds.has(e.target) || descendantOf(ix, e.source, childIds) || descendantOf(ix, e.target, childIds));
  const edges = liftEdges(touching, (id) => liftInto(ix, id, context)).filter((e) => childIds.has(e.source) || childIds.has(e.target));
  const edgeBound = boundEdges(edges, DEFAULT_MAX_EDGES, (id) => ix.nodeById.get(id)?.level);
  return { parentId, nodes: kids.map(mapNode), edges: edgeBound.edges.map(mapEdge) };
}

function descendantOf(ix: BundleIndex, id: string, set: Set<string>): boolean {
  if (set.has(id)) return false;
  for (const a of ancestors(ix, id)) if (set.has(a)) return true;
  return false;
}

export function crumbs(ix: BundleIndex, nodeId: string): { id: string; name: string; level: ArchNode['level'] }[] {
  if (!ix.nodeById.has(nodeId)) return [];
  const chain = ancestors(ix, nodeId)
    .map((id) => ix.nodeById.get(id)!)
    .reverse();
  if (chain[0]?.kind !== 'system') {
    const sys = ix.bundle.nodes.find((n) => n.kind === 'system');
    if (sys && sys.id !== chain[0]?.id) chain.unshift(sys);
  }
  return chain.map((n) => ({ id: n.id, name: n.name, level: n.level }));
}
