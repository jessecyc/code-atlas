/**
 * Pure viewport math for the architecture canvas (no React Flow, no DOM) so it can be unit tested.
 *
 *  - fitViewport: the classic "fit everything" transform.
 *  - readableViewport: the automatic view used on first load and after lens/level changes. It fits the
 *    whole map only when node titles stay readable (READABLE_ZOOM); otherwise it keeps that zoom and
 *    starts where the layered layout starts (left edge for left-to-right maps, top edge for top-down
 *    maps), so the first impression is a legible part of the map instead of an illegible thumbnail.
 *    The rest stays reachable through the minimap, panning and "Fit" (F).
 *  - partsOutsideView: honest counter of drawn parts whose centre is outside the current view.
 */
import type { LayoutDirection, LayoutResult } from './types';

/** Node titles are 13.5px; at 0.82 they render at about 11px, the smallest size treated as readable. */
export const READABLE_ZOOM = 0.82;
/** Never zoom an automatic view in beyond this (small maps would otherwise look oversized). */
export const MAX_FIT_ZOOM = 1.25;
/** Lower bound for "fit everything" (matches the canvas minZoom). */
export const MIN_FIT_ZOOM = 0.06;
/** Margin kept around the content, as a fraction of the canvas size on each side. */
const PAD = 0.05;

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface ViewportValue {
  x: number;
  y: number;
  zoom: number;
}

type LayoutLike = Pick<LayoutResult, 'boxes' | 'absolute' | 'vg'>;

/** Union of the top-level boxes (children are drawn inside their open groups). Null for an empty layout. */
export function contentBounds(layout: LayoutLike): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const v of layout.vg.nodes) {
    if (v.parentId) continue;
    const a = layout.absolute.get(v.id);
    const b = layout.boxes.get(v.id);
    if (!a || !b) continue;
    minX = Math.min(minX, a.x);
    minY = Math.min(minY, a.y);
    maxX = Math.max(maxX, a.x + b.width);
    maxY = Math.max(maxY, a.y + b.height);
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

function usable(size: Size): { pw: number; ph: number; w: number; h: number } {
  const pw = Math.round(size.width * PAD);
  const ph = Math.round(size.height * PAD);
  return { pw, ph, w: Math.max(1, size.width - 2 * pw), h: Math.max(1, size.height - 2 * ph) };
}

/** Zoom at which the whole content fits (before clamping). */
export function fitZoom(bounds: Bounds, size: Size): number {
  const u = usable(size);
  return Math.min(u.w / bounds.width, u.h / bounds.height);
}

/** Transform that shows all of `bounds`, centred. */
export function fitViewport(bounds: Bounds, size: Size, maxZoom = MAX_FIT_ZOOM): ViewportValue {
  const zoom = Math.min(maxZoom, Math.max(MIN_FIT_ZOOM, fitZoom(bounds, size)));
  return {
    x: size.width / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: size.height / 2 - (bounds.y + bounds.height / 2) * zoom,
    zoom,
  };
}

/**
 * Automatic view: fit when readable, else READABLE_ZOOM anchored at the start of the layered layout.
 * `clamped` is true when part of the map is outside the returned view.
 */
export function readableViewport(
  bounds: Bounds,
  size: Size,
  direction: LayoutDirection,
  opts: { minZoom?: number; maxZoom?: number } = {},
): { viewport: ViewportValue; clamped: boolean } {
  const minZoom = opts.minZoom ?? READABLE_ZOOM;
  const maxZoom = opts.maxZoom ?? MAX_FIT_ZOOM;
  if (fitZoom(bounds, size) >= minZoom) return { viewport: fitViewport(bounds, size, maxZoom), clamped: false };
  const zoom = minZoom;
  const { pw, ph } = usable(size);
  const cw = bounds.width * zoom;
  const ch = bounds.height * zoom;
  const centreX = (size.width - cw) / 2 - bounds.x * zoom;
  const centreY = (size.height - ch) / 2 - bounds.y * zoom;
  const startX = pw - bounds.x * zoom;
  const startY = ph - bounds.y * zoom;
  const fitsX = cw + 2 * pw <= size.width;
  const fitsY = ch + 2 * ph <= size.height;
  const viewport =
    direction === 'RIGHT'
      ? { x: startX, y: fitsY ? centreY : startY, zoom }
      : { x: fitsX ? centreX : startX, y: startY, zoom };
  return { viewport, clamped: true };
}

/** Drawn parts (not open groups) whose centre lies outside the visible area. */
export function partsOutsideView(layout: LayoutLike, viewport: ViewportValue, size: Size): { outside: number; total: number } {
  const x0 = -viewport.x / viewport.zoom;
  const y0 = -viewport.y / viewport.zoom;
  const x1 = x0 + size.width / viewport.zoom;
  const y1 = y0 + size.height / viewport.zoom;
  let outside = 0;
  let total = 0;
  for (const v of layout.vg.nodes) {
    if (v.open) continue;
    const a = layout.absolute.get(v.id);
    const b = layout.boxes.get(v.id);
    if (!a || !b) continue;
    total++;
    const cx = a.x + b.width / 2;
    const cy = a.y + b.height / 2;
    if (cx < x0 || cx > x1 || cy < y0 || cy > y1) outside++;
  }
  return { outside, total };
}

/**
 * When to apply an automatic view. A request made while the canvas still shows the previous view's
 * layout (lens switch, level change) must wait for the new layout, otherwise it is consumed by the old
 * one and the new map keeps the old viewport ('wait').
 */
export function decideAutoView(s: {
  layoutCurrent: boolean;
  hasNodes: boolean;
  initialised: boolean;
  requestSeq: number;
  handledSeq: number;
}): 'wait' | 'initial' | 'request' | 'none' {
  if (!s.layoutCurrent || !s.hasNodes) return 'wait';
  if (!s.initialised) return 'initial';
  return s.requestSeq !== s.handledSeq ? 'request' : 'none';
}

interface QueryableNode<T> {
  querySelector(selector: string): T | null;
}

/** Whether a node element already shows the expected renderer (open group or collapsed card). */
export function renderedAs<T>(nodeEl: QueryableNode<T>, open: boolean): boolean {
  return Boolean(nodeEl.querySelector('.ax-group')) === open;
}

/**
 * Element to focus after expand/collapse: the equivalent toggle when the action came from the in-node
 * button (Show inside -> Collapse, Collapse -> Show inside), so Enter toggles back; else the node itself.
 */
export function toggleFocusTarget<T>(nodeEl: QueryableNode<T> & T, open: boolean, origin: 'button' | 'node'): T {
  if (origin === 'button') {
    const toggle = nodeEl.querySelector(open ? '.ax-group__collapse' : '.ax-node__expand');
    if (toggle) return toggle;
  }
  return nodeEl;
}
