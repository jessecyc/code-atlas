/**
 * Places of the boxes and lines of the detailed diagram, worked out by ELK (a layout library) in a background worker.
 * Open boxes are laid out with their contents inside, and lines get corners that lead them around the boxes. Results are
 * kept by what is drawn, so choosing something never moves anything. When ELK fails, the boxes are put in plain rows.
 */
import type { ELK, ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api';
import { contentsLabel } from './model';
import type { LayoutBox, LayoutDirection, LayoutResult, Point, VisibleGraph, VisibleNode } from './types';
import { contentBounds, fitZoom, type Size } from './viewport';
import { kindWord } from './words';

export type ElkLike = Pick<ELK, 'layout'>;

const NODE_SIZE = { w: 216, h: 64 };
const FILE_SIZE = { w: 208, h: 46 };
/** an open box with nothing (yet) inside */
const EMPTY_GROUP = { w: 264, h: 112 };
const GROUP_PADDING = { top: 54, side: 18, bottom: 18 };

function leafSize(v: VisibleNode): { w: number; h: number } {
  return v.open ? EMPTY_GROUP : v.node.kind === 'file' ? FILE_SIZE : NODE_SIZE;
}

function layoutKey(vg: VisibleGraph, dir: LayoutDirection): string {
  const state = (v: VisibleNode) => (v.open ? (v.pending ? 'p' : v.allChildrenHidden ? 'h' : 'o') : v.node.kind === 'file' ? 'f' : 'c');
  return [dir, ...vg.nodes.map((v) => `${v.id}:${v.parentId ?? ''}:${state(v)}:${v.node.name.length}`), '#', ...vg.edges.map((e) => e.id)].join('|');
}

function childrenIndex(vg: VisibleGraph): Map<string | null, VisibleNode[]> {
  const byParent = new Map<string | null, VisibleNode[]>();
  for (const v of vg.nodes) {
    const arr = byParent.get(v.parentId) ?? [];
    arr.push(v);
    byParent.set(v.parentId, arr);
  }
  return byParent;
}

/** Wide enough for the whole heading of an open box: its name, what it is and what is in it. */
function groupMinWidth(v: VisibleNode): number {
  const words = v.node.name.length * 8.2 + (kindWord(v.node.kind).length + contentsLabel(v.node).length) * 7;
  return Math.round(Math.min(560, Math.max(EMPTY_GROUP.w, words + 110)));
}

export function toElkGraph(vg: VisibleGraph, dir: LayoutDirection): ElkNode {
  const byParent = childrenIndex(vg);
  const build = (v: VisibleNode): ElkNode => {
    const kids = byParent.get(v.id) ?? [];
    if (v.open && kids.length) {
      return {
        id: v.id,
        layoutOptions: {
          'elk.padding': `[top=${GROUP_PADDING.top},left=${GROUP_PADDING.side},bottom=${GROUP_PADDING.bottom},right=${GROUP_PADDING.side}]`,
          'elk.nodeSize.constraints': 'MINIMUM_SIZE',
          'elk.nodeSize.minimum': `(${groupMinWidth(v)}, ${EMPTY_GROUP.h})`,
        },
        children: kids.map(build),
      };
    }
    const s = leafSize(v);
    return { id: v.id, width: s.w, height: s.h };
  };
  const edges: ElkExtendedEdge[] = vg.edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] }));
  return {
    id: '__root__',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': dir,
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.layered.spacing.nodeNodeBetweenLayers': '64',
      'elk.spacing.nodeNode': '30',
      'elk.spacing.componentComponent': '56',
      'elk.spacing.edgeNode': '18',
      'elk.spacing.edgeEdge': '12',
      'elk.layered.spacing.edgeNodeBetweenLayers': '22',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '12',
      // arrows to the same box join before they reach it
      'elk.layered.mergeEdges': 'true',
      'elk.json.edgeCoords': 'ROOT',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.padding': '[top=24,left=24,bottom=24,right=24]',
    },
    children: (byParent.get(null) ?? []).map(build),
    edges,
  };
}

type Places = Pick<LayoutResult, 'boxes' | 'absolute' | 'ways'>;

function collect(root: ElkNode): Places {
  const boxes = new Map<string, LayoutBox>();
  const absolute = new Map<string, Point>();
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const [x, y] = [c.x ?? 0, c.y ?? 0];
      boxes.set(c.id, { x, y, width: c.width ?? NODE_SIZE.w, height: c.height ?? NODE_SIZE.h });
      absolute.set(c.id, { x: ox + x, y: oy + y });
      walk(c, ox + x, oy + y);
    }
  };
  walk(root, 0, 0);
  const ways = new Map<string, Point[]>();
  for (const e of root.edges ?? []) {
    const points = (e.sections ?? []).flatMap((s) => [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]);
    if (points.length > 1) ways.set(e.id, points);
  }
  return { boxes, absolute, ways };
}

/** Boxes in plain rows, for when ELK cannot be used. The lines then run straight. */
export function gridLayout(vg: VisibleGraph): Places {
  const byParent = childrenIndex(vg);
  const boxes = new Map<string, LayoutBox>();
  const size = new Map<string, { w: number; h: number }>();
  const gap = 28;
  const pack = (items: VisibleNode[]): { w: number; h: number } => {
    const dims = items.map((v) => measure(v));
    const area = dims.reduce((s, d) => s + (d.w + gap) * (d.h + gap), 0);
    const maxRow = Math.max(Math.sqrt(area) * 1.4, Math.max(0, ...dims.map((d) => d.w)));
    let x = 0;
    let y = 0;
    let rowH = 0;
    let w = 0;
    items.forEach((v, i) => {
      const d = dims[i];
      if (x > 0 && x + d.w > maxRow) {
        x = 0;
        y += rowH + gap;
        rowH = 0;
      }
      boxes.set(v.id, { x, y, width: d.w, height: d.h });
      x += d.w + gap;
      rowH = Math.max(rowH, d.h);
      w = Math.max(w, x - gap);
    });
    return { w, h: y + rowH };
  };
  const measure = (v: VisibleNode): { w: number; h: number } => {
    const cached = size.get(v.id);
    if (cached) return cached;
    const kids = byParent.get(v.id) ?? [];
    let d: { w: number; h: number };
    if (v.open && kids.length) {
      const inner = pack(kids);
      for (const k of kids) {
        const b = boxes.get(k.id)!;
        boxes.set(k.id, { ...b, x: b.x + GROUP_PADDING.side, y: b.y + GROUP_PADDING.top });
      }
      d = {
        w: Math.max(EMPTY_GROUP.w, inner.w + GROUP_PADDING.side * 2),
        h: Math.max(EMPTY_GROUP.h, inner.h + GROUP_PADDING.top + GROUP_PADDING.bottom),
      };
    } else d = leafSize(v);
    size.set(v.id, d);
    return d;
  };
  pack(byParent.get(null) ?? []);
  const absolute = new Map<string, Point>();
  for (const v of vg.nodes) {
    const b = boxes.get(v.id)!;
    const p = v.parentId ? absolute.get(v.parentId) : undefined;
    absolute.set(v.id, { x: (p?.x ?? 0) + b.x, y: (p?.y ?? 0) + b.y });
  }
  return { boxes, absolute, ways: new Map() };
}

// ---------------------------------------------------------------------------------------------------------------
// ELK: in a worker, else on the page
// ---------------------------------------------------------------------------------------------------------------

let workerElk: Promise<ElkLike> | null = null;
let mainElk: Promise<ElkLike> | null = null;
let workerBroken = false;

function loadWorkerElk(): Promise<ElkLike> {
  workerElk ??= (async () => {
    if (typeof Worker === 'undefined') throw new Error('Web Workers unavailable');
    const [api, url] = await Promise.all([import('elkjs/lib/elk-api.js'), import('elkjs/lib/elk-worker.min.js?url')]);
    const Ctor = api.default;
    return new Ctor({ workerUrl: url.default });
  })();
  return workerElk;
}

function loadMainElk(): Promise<ElkLike> {
  mainElk ??= import('elkjs/lib/elk.bundled.js').then((m) => new m.default());
  return mainElk;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Layout timed out after ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

const cache = new Map<string, LayoutResult>();
const CACHE_LIMIT = 40;

function cachedLayout(key: string): LayoutResult | undefined {
  const hit = cache.get(key);
  if (hit) {
    // the one used last is dropped last
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function remember(r: LayoutResult): void {
  cache.set(r.key, r);
  while (cache.size > CACHE_LIMIT) {
    const first = cache.keys().next().value;
    if (first === undefined) break;
    cache.delete(first);
  }
}

export async function computeLayout(vg: VisibleGraph, dir: LayoutDirection, opts: { elk?: ElkLike; timeoutMs?: number } = {}): Promise<LayoutResult> {
  const key = layoutKey(vg, dir);
  const hit = cachedLayout(key);
  if (hit) return { ...hit, vg };
  const base = { key, vg, direction: dir };
  if (!vg.nodes.length) return { ...base, boxes: new Map(), absolute: new Map(), ways: new Map() };
  const graph = toElkGraph(vg, dir);
  const loaders = opts.elk ? [() => Promise.resolve(opts.elk!)] : workerBroken ? [loadMainElk] : [loadWorkerElk, loadMainElk];
  for (const load of loaders) {
    try {
      const elk = await load();
      const places = collect(await withTimeout(elk.layout(structuredClone(graph)), opts.timeoutMs ?? 12_000));
      if (vg.nodes.every((v) => places.boxes.has(v.id))) {
        const result = { ...base, ...places };
        remember(result);
        return result;
      }
    } catch {
      if (load === loadWorkerElk) workerBroken = true;
    }
  }
  return { ...base, ...gridLayout(vg) };
}

/** Left to right or top to bottom, whichever can be shown larger in the space there is. */
export async function bestLayout(vg: VisibleGraph, size: Size, opts: { elk?: ElkLike } = {}): Promise<LayoutResult> {
  const both = await Promise.all((['RIGHT', 'DOWN'] as const).map((dir) => computeLayout(vg, dir, opts)));
  const zoom = (r: LayoutResult) => {
    const bounds = contentBounds(r);
    return bounds ? fitZoom(bounds, size) : 0;
  };
  // people read from left to right: the other way has to be clearly better
  return zoom(both[1]) > zoom(both[0]) * 1.1 ? both[1] : both[0];
}
