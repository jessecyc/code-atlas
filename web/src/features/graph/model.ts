/**
 * What the detailed diagram draws, worked out from what was read of the project (no React, no page):
 *   buildGraphData        joins the first answer with the contents fetched later
 *   computeVisibleGraph   which boxes are open, which connections become which line, and limits for very large projects
 *   the rest              finding the way to a part, and showing only what is near it
 */
import type { ArchEdge, ArchLevel, ArchNode, NodeKind } from '@codeatlas/shared';
import { count, listText } from '../../lib/words';
import { LINE_KINDS, type Drawn, type GraphData, type ViewLevel, type VisibleEdge, type VisibleGraph, type VisibleNode } from './types';
import { verbsOf } from './words';

const LEVEL_RANK: Record<ArchLevel, number> = { A0: 0, A1: 1, A2: 2, A3: 3, A4: 4 };

const MAX_VISIBLE_NODES = 220;
const MAX_VISIBLE_EDGES = 450;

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

function sortKey(n: ArchNode): [number, number, string] {
  const k = KIND_ORDER.indexOf(n.kind);
  return [LEVEL_RANK[n.level] ?? 9, k < 0 ? 99 : k, n.name.toLowerCase()];
}

function compareNodes(a: ArchNode, b: ArchNode): number {
  const ka = sortKey(a);
  const kb = sortKey(b);
  if (ka[0] !== kb[0]) return ka[0] - kb[0];
  if (ka[1] !== kb[1]) return ka[1] - kb[1];
  if (ka[2] !== kb[2]) return ka[2] < kb[2] ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

interface GraphSource {
  nodes: ArchNode[];
  edges: ArchEdge[];
}

export interface ChildrenChunk {
  parentId: string;
  nodes: ArchNode[];
  edges: ArchEdge[];
}

/** `names` are the reader's own names for parts; they replace the name everywhere in the drawing. */
export function buildGraphData(base: GraphSource | null, extra: ChildrenChunk[] = [], names: ReadonlyMap<string, string> = new Map()): GraphData {
  const nodes = new Map<string, ArchNode>();
  const edges = new Map<string, ArchEdge>();
  for (const { nodes: more, edges: lines } of [...(base ? [base] : []), ...extra]) {
    for (const n of more) if (!nodes.has(n.id)) nodes.set(n.id, names.has(n.id) ? { ...n, name: names.get(n.id)! } : n);
    for (const e of lines) if (!edges.has(e.id)) edges.set(e.id, e);
  }

  const roots: ArchNode[] = [];
  const inside = new Map<string, ArchNode[]>();
  for (const n of nodes.values()) {
    const parent = n.parentId && n.parentId !== n.id && nodes.has(n.parentId) ? n.parentId : null;
    if (parent) inside.set(parent, [...(inside.get(parent) ?? []), n]);
    else roots.push(n);
  }
  return {
    nodes,
    edges,
    children: new Map([...inside].map(([id, list]) => [id, list.sort(compareNodes).map((n) => n.id)])),
    roots: roots.sort(compareNodes).map((n) => n.id),
    loadedParents: new Set(extra.map((c) => c.parentId)),
  };
}

/** Files have nothing inside that is drawn. */
function canOpen(n: ArchNode, data: GraphData): boolean {
  if (n.kind === 'file' || LEVEL_RANK[n.level] >= 3) return false;
  const known = data.children.get(n.id)?.length ?? 0;
  if (known > 0) return true;
  if (data.loadedParents.has(n.id)) return false;
  return n.childCount > 0;
}

/**
 * More is known to be in a box than was sent. Large projects get a limited first answer; the rest is fetched when the
 * box is opened.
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
  drawn: Drawn;
  maxNodes?: number;
  maxEdges?: number;
}

/** open because of the chosen size or by hand, unless closed by hand */
export function isOpenByRule(n: ArchNode, opts: Pick<VisibilityOptions, 'level' | 'expand' | 'collapse'>): boolean {
  if (opts.collapse.has(n.id)) return false;
  if (opts.expand.has(n.id)) return true;
  return LEVEL_RANK[n.level] < LEVEL_RANK[opts.level];
}

/** Open by the same rule, for a box that stands for its twin too (see VisibleNode.twin): the twin decides, and a choice made on either counts. */
export function isBoxOpenByRule(n: ArchNode, twin: ArchNode | undefined, opts: Pick<VisibilityOptions, 'level' | 'expand' | 'collapse'>): boolean {
  if (!twin) return isOpenByRule(n, opts);
  if (opts.collapse.has(n.id) || opts.collapse.has(twin.id)) return false;
  if (opts.expand.has(n.id) || opts.expand.has(twin.id)) return true;
  return LEVEL_RANK[twin.level] < LEVEL_RANK[opts.level];
}

/** "src/ledger/ui/" and "ui" name the same folder */
const plainName = (n: ArchNode): string => n.name.trim().replace(/\/+$/, '').split('/').pop()!.toLowerCase();

/** The thing that is the only one inside `n` and has its name, followed down; undefined when there is none. */
function twinOf(n: ArchNode, data: GraphData, opts: Pick<VisibilityOptions, 'drawn'>): ArchNode | undefined {
  let twin: ArchNode | undefined;
  for (let at = n, seen = 0; seen < 8; seen++) {
    const kids = data.children.get(at.id) ?? [];
    const only = kids.length === 1 && !childrenIncomplete(at, data) ? data.nodes.get(kids[0]) : undefined;
    if (!only || plainName(only) !== plainName(n) || (!opts.drawn.helpers && isHelper(only))) break;
    twin = at = only;
  }
  return twin;
}

/** Tests and settings files are left out at first: they say nothing about how the app works. */
export function isHelper(n: ArchNode): boolean {
  return n.kind === 'test-suite' || n.layer === 'test' || n.kind === 'config' || n.kind === 'deployment';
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
    if (!opts.drawn.helpers && isHelper(n)) {
      hiddenNodes++;
      return 0;
    }
    visiting.add(id);
    // a box with one thing inside that has its name is drawn once: that thing's contents are its contents
    const twin = twinOf(n, data, opts);
    const inner = twin ?? n;
    const kids = data.children.get(inner.id) ?? [];
    const expandable = canOpen(inner, data);
    const open = expandable && !forced.has(id) && isBoxOpenByRule(n, twin, opts);
    const v: VisibleNode = { id, node: n, parentId: parentVisible, open, depth, pending: false, allChildrenHidden: 0, expandable, ...(twin ? { twin } : {}) };
    list.push(v);
    let count = 1;
    if (open) {
      if (kids.length === 0) {
        v.pending = true;
        pending.push(inner.id);
      } else {
        // a bounded response may hold only some of the children: show those and fetch the rest
        if (childrenIncomplete(inner, data)) {
          v.incomplete = true;
          pending.push(inner.id);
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

/** What is drawn. The same input always gives the same result, so the drawing never moves by itself. */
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

  // what stands for a part: itself, or the nearest closed box around it; null when it is left out
  const standIns = new Map<string, string | null>();
  const standIn = (id: string): string | null => {
    const known = standIns.get(id);
    if (known !== undefined) return known;
    standIns.set(id, null); // a part that contains itself must not hang the page
    const n = data.nodes.get(id);
    const found = !n || (!opts.drawn.helpers && isHelper(n)) ? null : byId.has(id) ? id : n.parentId ? standIn(n.parentId) : null;
    standIns.set(id, found);
    return found;
  };
  const nodeToVisible = new Map([...data.nodes.keys()].flatMap((id) => (standIn(id) ? [[id, standIn(id)!] as const] : [])));

  const lines = linesBetween(data, opts, byId, standIn);
  const kept = [...lines].sort((a, b) => weight(b) - weight(a) || (a.id < b.id ? -1 : 1)).slice(0, maxEdges);
  const edges = kept.sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    nodes,
    edges,
    byId,
    edgeById: new Map(edges.map((e) => [e.id, e] as const)),
    hiddenNodes: tree.hiddenNodes,
    autoCollapsed: [...forced],
    truncatedEdges: lines.length - edges.length,
    pendingParents: tree.pending,
    nodeToVisible,
    edgeToVisible: new Map(edges.flatMap((line) => line.underlying.map((e) => [e.id, line.id] as const))),
  };
}

const weight = (line: VisibleEdge): number => line.underlying.reduce((n, e) => n + Math.max(1, e.weight), 0);

/** Every connection moved up to the boxes that are drawn; all connections from one box to another become one line. */
function linesBetween(data: GraphData, opts: VisibilityOptions, byId: Map<string, VisibleNode>, standIn: (id: string) => string | null): VisibleEdge[] {
  interface Pair {
    source: string;
    target: string;
    byKind: Map<string, ArchEdge[]>;
  }
  const pairs = new Map<string, Pair>();
  for (const e of data.edges.values()) {
    // only what a line of the project shows; never a connection that was only assumed
    if (!LINE_KINDS[opts.drawn.lines].has(e.kind) || e.evidence.status === 'inferred' || e.evidence.status === 'unknown') continue;
    const [source, target] = [standIn(e.source), standIn(e.target)];
    if (!source || !target || source === target || isVisibleAncestor(byId, source, target) || isVisibleAncestor(byId, target, source)) continue;
    const key = `${source}>${target}`;
    const pair = pairs.get(key) ?? { source, target, byKind: new Map<string, ArchEdge[]>() };
    pairs.set(key, pair);
    pair.byKind.set(e.kind, [...(pair.byKind.get(e.kind) ?? []), e]);
  }

  // a connection of an open box is left to what is inside it, when that is where the connection comes from
  const all = [...pairs.values()];
  const isOpen = (id: string) => byId.get(id)?.open ?? false;
  const within = (id: string, box: string) => id === box || isVisibleAncestor(byId, box, id);
  const saidInside = (p: Pair, kind: string) =>
    (isOpen(p.source) || isOpen(p.target)) && all.some((o) => o !== p && o.byKind.has(kind) && within(o.source, p.source) && within(o.target, p.target));
  return all.flatMap((p) => {
    const underlying = [...p.byKind].filter(([kind]) => !saidInside(p, kind)).flatMap(([, list]) => list);
    return underlying.length ? [{ id: `${p.source}>${p.target}`, source: p.source, target: p.target, underlying, verbs: verbsOf(underlying, data.nodes.get(p.target)) }] : [];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// One part and what is near it
// ---------------------------------------------------------------------------------------------------------------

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

/** The open boxes that some parts stand in. */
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

/** Only these parts, the boxes around them, and the lines between them. */
export function isolateGraph(vg: VisibleGraph, keep: Set<string>): VisibleGraph {
  const allowed = new Set([...keep, ...containersOf(vg, keep)]);
  const nodes = vg.nodes.filter((n) => allowed.has(n.id));
  const edges = vg.edges.filter((e) => keep.has(e.source) && keep.has(e.target));
  const byId = new Map(nodes.map((v) => [v.id, v] as const));
  const edgeById = new Map(edges.map((e) => [e.id, e] as const));
  return {
    ...vg,
    nodes,
    edges,
    byId,
    edgeById,
    nodeToVisible: new Map([...vg.nodeToVisible].filter(([, v]) => byId.has(v))),
    edgeToVisible: new Map([...vg.edgeToVisible].filter(([, v]) => edgeById.has(v))),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Finding the way
// ---------------------------------------------------------------------------------------------------------------

/** The boxes around a part, the outermost first; null when the part is not known here yet. */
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
 * What has to be opened so that everything in `chain` is open; null when it is already. A box whose contents were not
 * fetched yet is not known here: it is opened all the same, so that it is open when it arrives.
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
    if (n?.kind === 'file') continue;
    if (n && isOpenByRule(n, { level: opts.level, expand, collapse })) continue;
    if (!n && expand.has(id)) continue;
    collapse.delete(id);
    if (!n || !isOpenByRule(n, { level: opts.level, expand, collapse })) expand.add(id);
    changed = true;
  }
  return changed ? { expand: [...expand], collapse: [...collapse] } : null;
}

/**
 * The size to start with: big parts when at least two of them have something inside, else their folders (a single box
 * would say nothing). Very large projects start with the big parts.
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

/** Said aloud after a box was opened or closed, once the new drawing is there; null while that is not known yet. */
export function describeToggle(vg: VisibleGraph, id: string, action: 'expand' | 'collapse', name: string): string | null {
  const v = vg.byId.get(id);
  if (action === 'collapse') return v?.open ? null : `${name} is closed.`;
  if (!v) return `${name} is not drawn here.`;
  if (!v.open) return vg.autoCollapsed.includes(id) ? `${name} stays closed, because the diagram would become too full.` : `There is nothing to show inside ${name}.`;
  if (v.pending) return null;
  if (v.allChildrenHidden) return `${name} is open. It holds only tests and settings, which are not drawn.`;
  const inside = vg.nodes.filter((n) => n.parentId === id);
  const files = inside.filter((n) => n.node.kind === 'file').length;
  const parts = [...(inside.length > files ? [count(inside.length - files, 'part')] : []), ...(files ? [count(files, 'file')] : [])];
  return `${name} is open and shows ${listText(parts) || 'nothing'}.`;
}

/** "3 parts · 41 files": what is inside a closed box */
export function contentsLabel(n: ArchNode): string {
  if (n.kind === 'file') return '';
  const parts = n.childCount && n.childCount !== n.fileCount ? count(n.childCount, 'part') : '';
  return [parts, n.fileCount ? count(n.fileCount, 'file') : ''].filter(Boolean).join(' · ');
}

/**
 * The connection one line stands for, as the server knows it: the connection itself, or all connections of one kind
 * between what the two boxes hold (the kind most of them have, such as the calls behind "uses code from"). A line that
 * says two things ("asks for data" and "uses code from") is not one connection, so it is not explained.
 */
export function connectionOf(line: Pick<VisibleEdge, 'source' | 'target' | 'underlying' | 'verbs'>): string | null {
  if (line.verbs.length !== 1 || !line.underlying.length) return null;
  const [only] = line.underlying;
  if (line.underlying.length === 1 && only.source === line.source && only.target === line.target) return only.id;
  const byKind = new Map<string, number>();
  for (const e of line.underlying) byKind.set(e.kind, (byKind.get(e.kind) ?? 0) + 1);
  const [kind] = [...byKind].sort((a, b) => b[1] - a[1])[0];
  return `${kind}|${line.source}|${line.target}`;
}
