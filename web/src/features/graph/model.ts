/**
 * Pure graph-model logic for the architecture explorer (no React, no DOM) so it can be unit tested.
 *
 *  - buildGraphData: merge the architecture (or lens) response with lazily loaded children.
 *  - computeVisibleGraph: semantic zoom (architecture level + expand/collapse overrides), filters,
 *    edge lifting to the nearest visible ancestor, aggregation, and bounding (~220 visible nodes).
 *  - focus/neighborhood/path helpers that work on the visible graph without re-layout.
 */
import type { ArchEdge, ArchLevel, ArchNode, EdgeKind, EvidenceStatus, Layer, NodeKind } from '@codeatlas/shared';
import type { GraphData, GraphFilters, ViewLevel, VisibleEdge, VisibleGraph, VisibleNode } from './types';
import { DEFAULT_FILTERS } from './types';

export const LEVEL_RANK: Record<ArchLevel, number> = { A0: 0, A1: 1, A2: 2, A3: 3, A4: 4 };

export const MAX_VISIBLE_NODES = 220;
export const MAX_VISIBLE_EDGES = 450;

const KIND_ORDER: NodeKind[] = [
  'system',
  'actor',
  'client',
  'service',
  'worker',
  'cli',
  'pipeline',
  'notebook',
  'ai-service',
  'library',
  'component',
  'endpoint',
  'job',
  'crosscutting',
  'datastore',
  'cache',
  'queue',
  'external',
  'config',
  'deployment',
  'test-suite',
  'file',
  'class',
  'function',
];

const EVIDENCE_RANK: Record<EvidenceStatus, number> = { 'source-confirmed': 3, 'runtime-observed': 2, inferred: 1, unknown: 0 };

export const STORE_KINDS: NodeKind[] = ['datastore', 'cache', 'queue'];

function sortKey(n: ArchNode): [number, number, string] {
  const k = KIND_ORDER.indexOf(n.kind);
  return [LEVEL_RANK[n.level] ?? 9, k < 0 ? 99 : k, n.name.toLowerCase()];
}

export function compareNodes(a: ArchNode, b: ArchNode): number {
  const ka = sortKey(a);
  const kb = sortKey(b);
  if (ka[0] !== kb[0]) return ka[0] - kb[0];
  if (ka[1] !== kb[1]) return ka[1] - kb[1];
  if (ka[2] !== kb[2]) return ka[2] < kb[2] ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface GraphSource {
  nodes: ArchNode[];
  edges: ArchEdge[];
  crossCutting?: string[];
}

export interface ChildrenChunk {
  parentId: string;
  nodes: ArchNode[];
  edges: ArchEdge[];
}

/** Merge a base graph with lazily loaded children responses into an indexed structure. */
export function buildGraphData(base: GraphSource | null, extra: ChildrenChunk[] = []): GraphData {
  const nodes = new Map<string, ArchNode>();
  const edges = new Map<string, ArchEdge>();
  const loadedParents = new Set<string>();
  const crossCutting = new Set<string>(base?.crossCutting ?? []);
  for (const n of base?.nodes ?? []) nodes.set(n.id, n);
  for (const e of base?.edges ?? []) edges.set(e.id, e);
  for (const chunk of extra) {
    loadedParents.add(chunk.parentId);
    for (const n of chunk.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n);
    for (const e of chunk.edges) if (!edges.has(e.id)) edges.set(e.id, e);
  }
  for (const n of nodes.values()) if (n.kind === 'crosscutting') crossCutting.add(n.id);

  const children = new Map<string, string[]>();
  const roots: ArchNode[] = [];
  const childNodes = new Map<string, ArchNode[]>();
  for (const n of nodes.values()) {
    const p = n.parentId && n.parentId !== n.id && nodes.has(n.parentId) ? n.parentId : null;
    if (p === null) roots.push(n);
    else {
      const arr = childNodes.get(p) ?? [];
      arr.push(n);
      childNodes.set(p, arr);
    }
  }
  for (const [p, arr] of childNodes) children.set(p, arr.sort(compareNodes).map((n) => n.id));
  roots.sort(compareNodes);
  return { nodes, edges, children, roots: roots.map((n) => n.id), crossCutting, loadedParents };
}

/** Whether a node can be opened as a group on the canvas (files and symbols cannot). */
export function canOpen(n: ArchNode, data: GraphData): boolean {
  if (n.kind === 'file' || LEVEL_RANK[n.level] >= 3) return false;
  const known = data.children.get(n.id)?.length ?? 0;
  if (known > 0) return true;
  if (data.loadedParents.has(n.id)) return false;
  return n.childCount > 0;
}

/**
 * True when a group is known to have more direct children (childCount) than the loaded data holds and
 * they have not been fetched explicitly yet. Large repositories get a bounded first map (some components,
 * files or relationships omitted); the missing parts are fetched on demand when the group is opened.
 */
export function childrenIncomplete(n: ArchNode, data: GraphData): boolean {
  if (n.kind === 'file' || LEVEL_RANK[n.level] >= 3) return false;
  if (data.loadedParents.has(n.id)) return false;
  return (data.children.get(n.id)?.length ?? 0) < n.childCount;
}

export interface VisibilityOptions {
  level: ViewLevel;
  expand: ReadonlySet<string>;
  collapse: ReadonlySet<string>;
  filters: GraphFilters;
  maxNodes?: number;
  maxEdges?: number;
}

/** open by the level rule or an explicit expand, unless explicitly collapsed */
export function isOpenByRule(n: ArchNode, opts: Pick<VisibilityOptions, 'level' | 'expand' | 'collapse'>): boolean {
  if (opts.collapse.has(n.id)) return false;
  if (opts.expand.has(n.id)) return true;
  return LEVEL_RANK[n.level] < LEVEL_RANK[opts.level];
}

export function isTestNode(n: ArchNode): boolean {
  return n.kind === 'test-suite' || n.layer === 'test';
}

export function isConfigNode(n: ArchNode): boolean {
  return n.kind === 'config';
}

export function isExternalNode(n: ArchNode): boolean {
  return n.external || n.kind === 'external';
}

/** Filter predicate for a single node (never hides the system boundary). */
export function nodeHiddenByFilter(n: ArchNode, f: GraphFilters): boolean {
  if (n.kind === 'system') return false;
  if (f.hiddenNodeKinds.includes(n.kind)) return true;
  if (f.hiddenLayers.includes(n.layer)) return true;
  if (f.hiddenEvidence.includes(n.evidence.status)) return true;
  if (!f.showExternals && isExternalNode(n)) return true;
  if (!f.showStores && STORE_KINDS.includes(n.kind)) return true;
  if (f.hideTests && isTestNode(n)) return true;
  if (f.hideConfig && isConfigNode(n)) return true;
  return false;
}

interface TreeBuild {
  list: VisibleNode[];
  subtree: Map<string, number>;
  hiddenNodes: number;
  pending: string[];
}

function buildTree(data: GraphData, opts: VisibilityOptions, forced: Set<string>): TreeBuild {
  const list: VisibleNode[] = [];
  const subtree = new Map<string, number>();
  const pending: string[] = [];
  let hiddenNodes = 0;
  const visiting = new Set<string>();

  const visit = (id: string, parentVisible: string | null, depth: number): number => {
    const n = data.nodes.get(id);
    if (!n || visiting.has(id)) return 0;
    if (nodeHiddenByFilter(n, opts.filters)) {
      hiddenNodes++;
      return 0;
    }
    visiting.add(id);
    const kids = data.children.get(id) ?? [];
    const expandable = canOpen(n, data);
    const open = expandable && !forced.has(id) && isOpenByRule(n, opts);
    const v: VisibleNode = { id, node: n, parentId: parentVisible, open, depth, pending: false, allChildrenHidden: 0, expandable };
    list.push(v);
    let count = 1;
    if (open) {
      if (kids.length === 0) {
        v.pending = true;
        pending.push(id);
      } else {
        // a bounded response may hold only some of the children: show those and fetch the rest
        if (childrenIncomplete(n, data)) {
          v.incomplete = true;
          pending.push(id);
        }
        let shown = 0;
        for (const k of kids) {
          const c = visit(k, id, depth + 1);
          count += c;
          if (c > 0) shown++;
        }
        if (shown === 0) v.allChildrenHidden = kids.length;
      }
    }
    subtree.set(id, count);
    visiting.delete(id);
    return count;
  };
  for (const r of data.roots) visit(r, null, 0);
  return { list, subtree, hiddenNodes, pending };
}

function isVisibleAncestor(byId: Map<string, VisibleNode>, ancestor: string, id: string): boolean {
  let cur = byId.get(id)?.parentId ?? null;
  let guard = 0;
  while (cur && guard++ < 64) {
    if (cur === ancestor) return true;
    cur = byId.get(cur)?.parentId ?? null;
  }
  return false;
}

function isDescendantOrSelf(byId: Map<string, VisibleNode>, id: string, ancestor: string): boolean {
  return id === ancestor || isVisibleAncestor(byId, ancestor, id);
}

/**
 * Compute what the canvas shows. Deterministic for the same inputs (stable layouts).
 */
export function computeVisibleGraph(data: GraphData, opts: VisibilityOptions): VisibleGraph {
  const maxNodes = opts.maxNodes ?? MAX_VISIBLE_NODES;
  const maxEdges = opts.maxEdges ?? MAX_VISIBLE_EDGES;
  const forced = new Set<string>();
  let tree = buildTree(data, opts, forced);
  let guard = 0;
  while (tree.list.length > maxNodes && guard++ < 1000) {
    let best: VisibleNode | null = null;
    let bestSize = -1;
    for (const v of tree.list) {
      if (!v.open) continue;
      const size = tree.subtree.get(v.id) ?? 1;
      if (size <= 1) continue;
      if (!best || v.depth > best.depth || (v.depth === best.depth && size > bestSize)) {
        best = v;
        bestSize = size;
      }
    }
    if (!best) break;
    forced.add(best.id);
    tree = buildTree(data, opts, forced);
  }

  const nodes = tree.list;
  const byId = new Map(nodes.map((v) => [v.id, v] as const));

  // ---- representatives: any node id -> nearest visible ancestor-or-self (null = hidden by filter)
  const repCache = new Map<string, string | null | undefined>();
  const rep = (id: string): string | null | undefined => {
    if (repCache.has(id)) return repCache.get(id);
    let cur: string | null = id;
    let result: string | null | undefined = undefined;
    let guard2 = 0;
    while (cur && guard2++ < 64) {
      const n = data.nodes.get(cur);
      if (!n) break;
      if (nodeHiddenByFilter(n, opts.filters)) {
        result = null;
        break;
      }
      if (byId.has(cur)) {
        result = cur;
        break;
      }
      cur = n.parentId && data.nodes.has(n.parentId) ? n.parentId : null;
    }
    repCache.set(id, result);
    return result;
  };
  const nodeToVisible = new Map<string, string>();
  for (const id of data.nodes.keys()) {
    const r = rep(id);
    if (r) nodeToVisible.set(id, r);
  }

  // ---- lift and aggregate edges
  interface Group {
    key: string;
    source: string;
    target: string;
    kind: EdgeKind;
    underlying: ArchEdge[];
  }
  const groups = new Map<string, Group>();
  const hiddenEdgeKeys = new Set<string>();
  const crossCuttingKeys = new Set<string>();
  const unfilteredRep = (id: string): string | undefined => {
    // walk up ignoring filters to count filter-hidden relationships at the current level
    let cur: string | null = id;
    let g = 0;
    while (cur && g++ < 64) {
      if (byId.has(cur)) return cur;
      const n = data.nodes.get(cur);
      if (!n) return undefined;
      cur = n.parentId && data.nodes.has(n.parentId) ? n.parentId : null;
    }
    return undefined;
  };
  for (const e of data.edges.values()) {
    const rs = rep(e.source);
    const rt = rep(e.target);
    if (rs === null || rt === null) {
      hiddenEdgeKeys.add(`${e.kind}|${unfilteredRep(e.source) ?? e.source}|${unfilteredRep(e.target) ?? e.target}`);
      continue;
    }
    if (rs === undefined || rt === undefined) continue;
    if (rs === rt) continue;
    if (isVisibleAncestor(byId, rs, rt) || isVisibleAncestor(byId, rt, rs)) continue;
    const key = `${e.kind}|${rs}|${rt}`;
    if (opts.filters.hiddenEdgeKinds.includes(e.kind) || opts.filters.hiddenEvidence.includes(e.evidence.status)) {
      hiddenEdgeKeys.add(key);
      continue;
    }
    if (!opts.filters.showCrossCutting && e.crossCutting) {
      crossCuttingKeys.add(key);
      continue;
    }
    const g = groups.get(key);
    if (g) g.underlying.push(e);
    else groups.set(key, { key, source: rs, target: rt, kind: e.kind, underlying: [e] });
  }
  // a key may be both hidden and visible (some underlying edges filtered): only count fully hidden ones
  for (const k of groups.keys()) {
    hiddenEdgeKeys.delete(k);
    crossCuttingKeys.delete(k);
  }

  // ---- drop aggregate edges attached to an open group when a finer edge refines them
  const groupList = [...groups.values()];
  const dropped = new Map<string, string>();
  for (const g of groupList) {
    const sOpen = byId.get(g.source)?.open;
    const tOpen = byId.get(g.target)?.open;
    if (!sOpen && !tOpen) continue;
    const finer = groupList.find(
      (o) =>
        o !== g &&
        o.kind === g.kind &&
        !dropped.has(o.key) &&
        isDescendantOrSelf(byId, o.source, g.source) &&
        isDescendantOrSelf(byId, o.target, g.target),
    );
    if (finer) dropped.set(g.key, finer.key);
  }

  let edges: VisibleEdge[] = [];
  const keyToId = new Map<string, string>();
  for (const g of groupList) {
    if (dropped.has(g.key)) continue;
    const primary = g.underlying.find((e) => e.source === g.source && e.target === g.target) ?? null;
    let evidence: EvidenceStatus = primary ? primary.evidence.status : 'unknown';
    if (!primary) for (const e of g.underlying) if (EVIDENCE_RANK[e.evidence.status] > EVIDENCE_RANK[evidence]) evidence = e.evidence.status;
    const flows = new Set<string>();
    for (const e of g.underlying) for (const f of e.flows) flows.add(f);
    const weight = primary ? Math.max(primary.weight, 1) : g.underlying.reduce((s, e) => s + Math.max(e.weight, 1), 0);
    const id = primary ? primary.id : `agg|${g.kind}|${g.source}|${g.target}`;
    keyToId.set(g.key, id);
    edges.push({
      id,
      source: g.source,
      target: g.target,
      kind: g.kind,
      primary,
      underlying: g.underlying,
      evidence,
      async: g.underlying.some((e) => e.async) || g.kind === 'publishes' || g.kind === 'consumes',
      crossCutting: primary ? primary.crossCutting : g.underlying.every((e) => e.crossCutting),
      weight,
      flows: [...flows].sort(),
      label: primary?.label || g.underlying[0]?.label || g.kind,
    });
  }
  edges.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  let truncatedEdges = 0;
  if (edges.length > maxEdges) {
    const ranked = [...edges].sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1));
    const keep = new Set(ranked.slice(0, maxEdges).map((e) => e.id));
    truncatedEdges = edges.length - keep.size;
    edges = edges.filter((e) => keep.has(e.id));
  }
  const edgeById = new Map(edges.map((e) => [e.id, e] as const));
  const edgeToVisible = new Map<string, string>();
  for (const g of groupList) {
    const finalKey = dropped.get(g.key) ?? g.key;
    const id = keyToId.get(finalKey);
    if (!id || !edgeById.has(id)) continue;
    for (const e of g.underlying) edgeToVisible.set(e.id, id);
  }
  const degree = new Map<string, number>();
  for (const e of edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }

  return {
    nodes,
    edges,
    byId,
    edgeById,
    hiddenByFilter: { nodes: tree.hiddenNodes, edges: hiddenEdgeKeys.size, crossCuttingEdges: crossCuttingKeys.size },
    autoCollapsed: [...forced],
    truncatedEdges,
    pendingParents: tree.pending,
    nodeToVisible,
    edgeToVisible,
    degree,
  };
}

// ---------------------------------------------------------------------------
// Focus, neighborhood and highlight helpers (operate on the visible graph)
// ---------------------------------------------------------------------------

export function neighborhood(vg: VisibleGraph, id: string): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>([id]);
  const edges = new Set<string>();
  for (const e of vg.edges) {
    if (e.source === id || e.target === id) {
      edges.add(e.id);
      nodes.add(e.source);
      nodes.add(e.target);
    }
  }
  return { nodes, edges };
}

/** Transitive reach: 'in' = upstream dependents (who reaches me), 'out' = downstream dependencies. */
export function reach(vg: VisibleGraph, id: string, dir: 'in' | 'out', maxDepth = 12): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>([id]);
  const edges = new Set<string>();
  let frontier = [id];
  for (let d = 0; d < maxDepth && frontier.length; d++) {
    const next: string[] = [];
    for (const cur of frontier) {
      for (const e of vg.edges) {
        const from = dir === 'out' ? e.source : e.target;
        const to = dir === 'out' ? e.target : e.source;
        if (from !== cur) continue;
        edges.add(e.id);
        if (!nodes.has(to)) {
          nodes.add(to);
          next.push(to);
        }
      }
    }
    frontier = next;
  }
  return { nodes, edges };
}

/** Visible containers (ancestors) of the given visible ids. */
export function containersOf(vg: VisibleGraph, ids: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const id of ids) {
    let cur = vg.byId.get(id)?.parentId ?? null;
    let g = 0;
    while (cur && g++ < 64) {
      out.add(cur);
      cur = vg.byId.get(cur)?.parentId ?? null;
    }
  }
  return out;
}

/** Map a sequence of (possibly hidden/nested) node ids to visible ids + visible edges joining consecutive ones. */
export function liftSequence(vg: VisibleGraph, nodeIds: string[], edgeIds: string[] = []): { nodes: Set<string>; edges: Set<string>; missing: number } {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  let missing = 0;
  const reps: string[] = [];
  for (const id of nodeIds) {
    const r = vg.nodeToVisible.get(id);
    if (!r) {
      missing++;
      continue;
    }
    nodes.add(r);
    if (reps[reps.length - 1] !== r) reps.push(r);
  }
  for (const id of edgeIds) {
    const v = vg.edgeToVisible.get(id) ?? (vg.edgeById.has(id) ? id : undefined);
    if (v) edges.add(v);
  }
  for (let i = 0; i + 1 < reps.length; i++) {
    const a = reps[i];
    const b = reps[i + 1];
    for (const e of vg.edges) if ((e.source === a && e.target === b) || (e.source === b && e.target === a)) edges.add(e.id);
  }
  return { nodes, edges, missing };
}

/** Visible node ids that should get an isolated (focused) subgraph: the set plus its containers. */
export function isolateGraph(vg: VisibleGraph, keep: Set<string>): VisibleGraph {
  const allowed = new Set<string>(keep);
  for (const c of containersOf(vg, keep)) allowed.add(c);
  const nodes = vg.nodes.filter((n) => allowed.has(n.id));
  const edges = vg.edges.filter((e) => keep.has(e.source) && keep.has(e.target));
  const byId = new Map(nodes.map((v) => [v.id, v] as const));
  const edgeById = new Map(edges.map((e) => [e.id, e] as const));
  const degree = new Map<string, number>();
  for (const e of edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  const nodeToVisible = new Map<string, string>();
  for (const [k, v] of vg.nodeToVisible) if (byId.has(v)) nodeToVisible.set(k, v);
  const edgeToVisible = new Map<string, string>();
  for (const [k, v] of vg.edgeToVisible) if (edgeById.has(v)) edgeToVisible.set(k, v);
  return { ...vg, nodes, edges, byId, edgeById, degree, nodeToVisible, edgeToVisible };
}

// ---------------------------------------------------------------------------
// Navigation helpers
// ---------------------------------------------------------------------------

/** Containment chain from the top-most known ancestor down to the parent of `id` (null if unknown). */
export function ancestorsOf(data: GraphData, id: string): string[] | null {
  const n = data.nodes.get(id);
  if (!n) return null;
  const chain: string[] = [];
  let cur = n.parentId;
  let g = 0;
  while (cur && data.nodes.has(cur) && g++ < 64) {
    chain.unshift(cur);
    cur = data.nodes.get(cur)!.parentId;
  }
  return chain;
}

/**
 * Expand/collapse overrides needed so every node in `chain` is open (revealing the last node's child).
 * Returns null when nothing has to change.
 */
export function revealOverrides(
  data: GraphData,
  chain: string[],
  opts: Pick<VisibilityOptions, 'level' | 'expand' | 'collapse'>,
): { expand: string[]; collapse: string[] } | null {
  const expand = new Set(opts.expand);
  const collapse = new Set(opts.collapse);
  let changed = false;
  for (const id of chain) {
    const n = data.nodes.get(id);
    if (!n || n.kind === 'file') continue;
    if (!isOpenByRule(n, { level: opts.level, expand, collapse })) {
      collapse.delete(id);
      if (!isOpenByRule(n, { level: opts.level, expand, collapse })) expand.add(id);
      changed = true;
    }
  }
  return changed ? { expand: [...expand], collapse: [...collapse] } : null;
}

/**
 * A readable starting level. Semantic zoom starts coarse (BRD 11.2): system units with their components
 * collapsed whenever at least two units hold components (the first view then reads like
 * "User -> Web app -> API -> Database" and each unit opens with "Show inside"); components when there is
 * at most one unit to group them by (a units-only view would be a single box); units for very large
 * systems or when no components are loaded.
 */
export function defaultLevel(nodes: ArchNode[]): ViewLevel {
  const units = new Set<string>();
  for (const n of nodes) if (n.level === 'A1') units.add(n.id);
  let comps = 0;
  const unitsWithComponents = new Set<string>();
  for (const n of nodes) {
    if (n.level !== 'A2') continue;
    comps++;
    if (n.parentId && units.has(n.parentId)) unitsWithComponents.add(n.parentId);
  }
  if (comps === 0 || comps > 40) return 'A1';
  return unitsWithComponents.size >= 2 ? 'A1' : 'A2';
}

/**
 * Screen-reader announcement after "Show inside" / "Collapse" once the new view is drawn.
 * Returns null while the result is not known yet (children still loading).
 */
export function describeToggle(vg: VisibleGraph, id: string, action: 'expand' | 'collapse', name: string): string | null {
  const v = vg.byId.get(id);
  if (action === 'collapse') return v && !v.open ? `${name} collapsed.` : v ? null : `${name} collapsed.`;
  if (!v) return `${name} is not drawn in this view.`;
  if (!v.open) {
    return vg.autoCollapsed.includes(id)
      ? `${name} was kept collapsed to keep the map readable. Use the Table view to see its parts.`
      : `${name} has nothing inside to show.`;
  }
  if (v.pending) return null;
  if (v.allChildrenHidden) return `${name} expanded: all ${plural(v.allChildrenHidden, 'item')} inside are hidden by filters.`;
  let files = 0;
  let comps = 0;
  let other = 0;
  for (const k of vg.nodes) {
    if (k.parentId !== id) continue;
    if (k.node.kind === 'file') files++;
    else if (k.node.level === 'A2') comps++;
    else other++;
  }
  const parts = [comps ? plural(comps, 'component') : '', other ? plural(other, 'part') : '', files ? plural(files, 'file') : ''].filter(Boolean);
  return `${name} expanded: ${parts.length ? parts.join(', ') : 'nothing'} shown inside.`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "3 components · 41 files" for collapsed groups (counts only, never invented). */
export function contentsLabel(n: ArchNode, data?: GraphData): string | null {
  const kids = data?.children.get(n.id)?.map((id) => data.nodes.get(id)).filter((x): x is ArchNode => Boolean(x)) ?? [];
  const parts: string[] = [];
  if (kids.length) {
    const files = kids.filter((k) => k.kind === 'file').length;
    const comps = kids.filter((k) => k.level === 'A2').length;
    const units = kids.filter((k) => k.level === 'A1').length;
    const other = kids.length - files - comps - units;
    if (units) parts.push(plural(units, 'unit'));
    if (comps) parts.push(plural(comps, 'component'));
    if (other) parts.push(plural(other, 'part'));
    if (files) parts.push(plural(files, 'file'));
    else if (n.fileCount > 0) parts.push(plural(n.fileCount, 'file'));
  } else if (n.childCount > 0 || n.fileCount > 0) {
    if (n.level === 'A0') {
      if (n.childCount) parts.push(plural(n.childCount, 'part'));
    } else if (n.level === 'A1') {
      if (n.childCount) parts.push(plural(n.childCount, 'component'));
    } else if (n.level === 'A2' && n.fileCount === 0 && n.childCount) {
      parts.push(plural(n.childCount, 'item'));
    }
    if (n.fileCount > 0 && n.kind !== 'file') parts.push(plural(n.fileCount, 'file'));
  }
  return parts.length ? parts.join(' · ') : null;
}

export interface PresentFacets {
  nodeKinds: Map<NodeKind, number>;
  layers: Map<Layer, number>;
  edgeKinds: Map<EdgeKind, number>;
  evidence: Map<EvidenceStatus, number>;
}

/** Which kinds/layers/edge kinds/evidence statuses exist in the data (filters only offer real facets). */
export function presentFacets(data: GraphData): PresentFacets {
  const nodeKinds = new Map<NodeKind, number>();
  const layers = new Map<Layer, number>();
  const edgeKinds = new Map<EdgeKind, number>();
  const evidence = new Map<EvidenceStatus, number>();
  for (const n of data.nodes.values()) {
    if (n.kind === 'system') continue; // the system boundary is never filtered
    nodeKinds.set(n.kind, (nodeKinds.get(n.kind) ?? 0) + 1);
    layers.set(n.layer, (layers.get(n.layer) ?? 0) + 1);
    evidence.set(n.evidence.status, (evidence.get(n.evidence.status) ?? 0) + 1);
  }
  for (const e of data.edges.values()) {
    edgeKinds.set(e.kind, (edgeKinds.get(e.kind) ?? 0) + 1);
    evidence.set(e.evidence.status, (evidence.get(e.evidence.status) ?? 0) + 1);
  }
  return { nodeKinds, layers, edgeKinds, evidence };
}

export function activeFilterCount(f: GraphFilters): number {
  let n = f.hiddenNodeKinds.length + f.hiddenLayers.length + f.hiddenEdgeKinds.length + f.hiddenEvidence.length;
  if (f.showCrossCutting !== DEFAULT_FILTERS.showCrossCutting) n++;
  if (f.showExternals !== DEFAULT_FILTERS.showExternals) n++;
  if (f.showStores !== DEFAULT_FILTERS.showStores) n++;
  if (f.hideTests !== DEFAULT_FILTERS.hideTests) n++;
  if (f.hideConfig !== DEFAULT_FILTERS.hideConfig) n++;
  return n;
}

export function parseList(v: string | null): string[] {
  if (!v) return [];
  return v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
