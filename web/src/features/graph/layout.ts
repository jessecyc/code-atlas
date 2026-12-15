/**
 * ELK 'layered' layout for the visible graph.
 *  - Runs in a Web Worker (elkjs elk-api + elk-worker) so the main thread stays responsive;
 *    falls back to the bundled (main-thread) ELK, then to a simple grid if ELK fails.
 *  - hierarchyHandling INCLUDE_CHILDREN: open groups are laid out with their children inside.
 *  - Results are memoized per layout key (visible nodes + open state + edges + direction), so selection,
 *    hover, highlight and flow overlays never trigger a re-layout.
 */
import type { ELK, ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api';
import type { LayoutBox, LayoutDirection, LayoutResult, VisibleGraph, VisibleNode } from './types';

export type ElkLike = Pick<ELK, 'layout'>;

export const NODE_SIZE = { w: 228, h: 74 };
export const FILE_SIZE = { w: 208, h: 52 };
export const PLACEHOLDER_GROUP = { w: 264, h: 112 };
export const GROUP_PADDING = { top: 52, side: 18, bottom: 18 };
/** extra height of a card that shows a user alias (alias + generated name + "your alias" marker) */
export const ALIAS_EXTRA_H = 16;

/** user alias of a node id (display only; null when none) */
export type AliasOf = (id: string) => string | null | undefined;

export function leafSize(v: VisibleNode, aliasOf?: AliasOf): { w: number; h: number } {
  if (v.open) return PLACEHOLDER_GROUP; // open but pending / all children hidden
  const extra = aliasOf?.(v.id) ? ALIAS_EXTRA_H : 0;
  if (v.node.kind === 'file') return { w: FILE_SIZE.w, h: FILE_SIZE.h + extra };
  return extra ? { w: NODE_SIZE.w, h: NODE_SIZE.h + extra } : NODE_SIZE;
}

export function layoutKey(vg: VisibleGraph, dir: LayoutDirection, aliasOf?: AliasOf): string {
  const parts: string[] = [dir];
  for (const v of vg.nodes) {
    const state = v.open ? (v.pending ? 'p' : v.allChildrenHidden ? 'h' : 'o') : v.node.kind === 'file' ? 'f' : 'c';
    // an alias changes the card height / group header width, so it is part of the key (length is enough)
    const alias = aliasOf?.(v.id);
    parts.push(`${v.id}:${v.parentId ?? ''}:${state}${alias ? `:a${alias.length}` : ''}`);
  }
  parts.push('#');
  for (const e of vg.edges) parts.push(`${e.source}>${e.target}`);
  return parts.join('|');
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

/** Rough header width so group titles are not truncated (name + kind + counts + collapse button). */
export function groupMinWidth(v: VisibleNode, contents: string | null, alias?: string | null): number {
  // an aliased group shows the alias, the generated name in smaller text and the "your alias" marker
  const title = alias ? alias.length * 7.6 + v.node.name.length * 6.2 + 92 : v.node.name.length * 7.6;
  const est = 64 + title + (v.node.kind === 'system' ? 15 : v.node.kind.length + 2) * 6.6 + (contents ? contents.length * 6.2 + 20 : 0);
  return Math.round(Math.min(alias ? 640 : 560, Math.max(PLACEHOLDER_GROUP.w, est)));
}

export function toElkGraph(vg: VisibleGraph, dir: LayoutDirection, contentsOf?: (v: VisibleNode) => string | null, aliasOf?: AliasOf): ElkNode {
  const byParent = childrenIndex(vg);
  const build = (v: VisibleNode): ElkNode => {
    const kids = byParent.get(v.id) ?? [];
    if (v.open && kids.length) {
      return {
        id: v.id,
        layoutOptions: {
          'elk.padding': `[top=${GROUP_PADDING.top},left=${GROUP_PADDING.side},bottom=${GROUP_PADDING.bottom},right=${GROUP_PADDING.side}]`,
          'elk.nodeSize.constraints': 'MINIMUM_SIZE',
          'elk.nodeSize.minimum': `(${groupMinWidth(v, contentsOf ? contentsOf(v) : null, aliasOf?.(v.id))}, ${PLACEHOLDER_GROUP.h})`,
        },
        children: kids.map(build),
      };
    }
    const s = leafSize(v, aliasOf);
    return { id: v.id, width: s.w, height: s.h };
  };
  const edges: ElkExtendedEdge[] = vg.edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] }));
  return {
    id: '__root__',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': dir,
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.layered.spacing.nodeNodeBetweenLayers': '76',
      'elk.spacing.nodeNode': '30',
      'elk.spacing.componentComponent': '56',
      'elk.spacing.edgeNode': '18',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.padding': '[top=24,left=24,bottom=24,right=24]',
    },
    children: (byParent.get(null) ?? []).map(build),
    edges,
  };
}

function collect(root: ElkNode): { boxes: Map<string, LayoutBox>; absolute: Map<string, { x: number; y: number }> } {
  const boxes = new Map<string, LayoutBox>();
  const absolute = new Map<string, { x: number; y: number }>();
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const x = c.x ?? 0;
      const y = c.y ?? 0;
      boxes.set(c.id, { x, y, width: c.width ?? NODE_SIZE.w, height: c.height ?? NODE_SIZE.h });
      absolute.set(c.id, { x: ox + x, y: oy + y });
      walk(c, ox + x, oy + y);
    }
  };
  walk(root, 0, 0);
  return { boxes, absolute };
}

/** Deterministic shelf-packing fallback (used when ELK is unavailable or fails). */
export function gridLayout(vg: VisibleGraph, aliasOf?: AliasOf): { boxes: Map<string, LayoutBox>; absolute: Map<string, { x: number; y: number }> } {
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
        w: Math.max(PLACEHOLDER_GROUP.w, inner.w + GROUP_PADDING.side * 2),
        h: Math.max(PLACEHOLDER_GROUP.h, inner.h + GROUP_PADDING.top + GROUP_PADDING.bottom),
      };
    } else d = leafSize(v, aliasOf);
    size.set(v.id, d);
    return d;
  };
  pack(byParent.get(null) ?? []);
  const absolute = new Map<string, { x: number; y: number }>();
  for (const v of vg.nodes) {
    const b = boxes.get(v.id)!;
    const p = v.parentId ? absolute.get(v.parentId) : undefined;
    absolute.set(v.id, { x: (p?.x ?? 0) + b.x, y: (p?.y ?? 0) + b.y });
  }
  return { boxes, absolute };
}

// ---------------------------------------------------------------------------
// ELK loading (worker first, main-thread fallback)
// ---------------------------------------------------------------------------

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

export function cachedLayout(key: string): LayoutResult | undefined {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function remember(r: LayoutResult) {
  cache.set(r.key, r);
  while (cache.size > CACHE_LIMIT) {
    const first = cache.keys().next().value;
    if (first === undefined) break;
    cache.delete(first);
  }
}

export async function computeLayout(
  vg: VisibleGraph,
  dir: LayoutDirection,
  opts: { elk?: ElkLike; timeoutMs?: number; key?: string; contentsOf?: (v: VisibleNode) => string | null; aliasOf?: AliasOf } = {},
): Promise<LayoutResult> {
  const key = opts.key ?? layoutKey(vg, dir, opts.aliasOf);
  const hit = cachedLayout(key);
  if (hit) return { ...hit, vg };
  if (!vg.nodes.length) {
    const empty: LayoutResult = { key, vg, direction: dir, boxes: new Map(), absolute: new Map(), engine: 'elk' };
    return empty;
  }
  const graph = toElkGraph(vg, dir, opts.contentsOf, opts.aliasOf);
  const attempts: (() => Promise<ElkLike>)[] = opts.elk
    ? [() => Promise.resolve(opts.elk!)]
    : workerBroken
      ? [loadMainElk]
      : [loadWorkerElk, loadMainElk];
  let lastError = '';
  for (let i = 0; i < attempts.length; i++) {
    try {
      const elk = await attempts[i]();
      const out = await withTimeout(elk.layout(structuredClone(graph)), opts.timeoutMs ?? 12_000);
      const { boxes, absolute } = collect(out);
      if (vg.nodes.every((v) => boxes.has(v.id))) {
        const r: LayoutResult = { key, vg, direction: dir, boxes, absolute, engine: 'elk' };
        remember(r);
        return r;
      }
      lastError = 'Layout result was incomplete';
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      if (!opts.elk && i === 0 && attempts.length > 1) workerBroken = true;
    }
  }
  const { boxes, absolute } = gridLayout(vg, opts.aliasOf);
  const r: LayoutResult = { key, vg, direction: dir, boxes, absolute, engine: 'grid', error: lastError };
  return r;
}
