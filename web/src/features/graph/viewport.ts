/**
 * Which part of the diagram is shown at first (no page needed): all of it when its texts stay readable that way, else
 * its beginning at the smallest readable size, around the first box. "Show all" always shows everything. A box that is
 * opened is shown with everything that came out of it.
 */
import type { LayoutDirection, LayoutResult } from './types';

/** The smallest text in a box is 13 px; smaller than 12 px it is not readable. */
export const READABLE_ZOOM = 12 / 13;
/** small diagrams are not blown up */
const MAX_FIT_ZOOM = 1.15;
/** the smallest size the canvas allows */
export const MIN_ZOOM = 0.06;
/** free space around the drawing, as a part of the window on each side */
const PAD = 0.05;
/** the least free space on each side when a drawing just fits at a readable size */
const TIGHT = 12;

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
interface ViewportValue {
  x: number;
  y: number;
  zoom: number;
}

type LayoutLike = Pick<LayoutResult, 'boxes' | 'absolute' | 'vg'>;

/** The area all boxes take together; null when nothing is drawn. */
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

/** the zoom at which everything just fits */
export function fitZoom(bounds: Bounds, size: Size): number {
  const u = usable(size);
  return Math.min(u.w / bounds.width, u.h / bounds.height);
}

/** Everything, in the middle of the window. */
export function fitViewport(bounds: Bounds, size: Size): ViewportValue {
  const zoom = Math.min(MAX_FIT_ZOOM, Math.max(MIN_ZOOM, fitZoom(bounds, size)));
  return {
    x: size.width / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: size.height / 2 - (bounds.y + bounds.height / 2) * zoom,
    zoom,
  };
}

/**
 * The first view of a drawing. When it is too large, it starts where the reading starts (left, or top) and, across, at
 * `first`: the first box in reading order. A large open box would otherwise fill the window with its empty corner.
 */
export function readableViewport(bounds: Bounds, size: Size, direction: LayoutDirection, first: Bounds = bounds): ViewportValue {
  if (fitZoom(bounds, size) >= READABLE_ZOOM) return fitViewport(bounds, size);
  const zoom = READABLE_ZOOM;
  const { pw, ph } = usable(size);
  /** the drawing in the middle when it fits, if only just */
  const fits = (length: number, window: number) => length * zoom + 2 * TIGHT <= window;
  const middle = (from: number, length: number, window: number) => (window - length * zoom) / 2 - from * zoom;
  /** along the reading: from its start */
  const along = (from: number, length: number, window: number, pad: number) => (fits(length, window) ? middle(from, length, window) : pad - from * zoom);
  /** across the reading: around the first box, without empty space before or after the drawing */
  const across = (from: number, length: number, window: number, pad: number, box: number, boxLength: number): number => {
    if (fits(length, window)) return middle(from, length, window);
    const centred = window / 2 - (box + boxLength / 2) * zoom;
    return Math.min(pad - from * zoom, Math.max(window - pad - (from + length) * zoom, centred));
  };
  return direction === 'RIGHT'
    ? { x: along(bounds.x, bounds.width, size.width, pw), y: across(bounds.y, bounds.height, size.height, ph, first.y, first.height), zoom }
    : { x: across(bounds.x, bounds.width, size.width, pw, first.x, first.width), y: along(bounds.y, bounds.height, size.height, ph), zoom };
}

/** The closed box where reading starts: the leftmost (left to right) or the topmost (top to bottom). */
export function firstBox(layout: LayoutLike & { direction: LayoutDirection }): Bounds | undefined {
  const along = layout.direction === 'RIGHT' ? (p: { x: number; y: number }) => [p.x, p.y] : (p: { x: number; y: number }) => [p.y, p.x];
  let best: Bounds | undefined;
  for (const v of layout.vg.nodes) {
    const at = layout.absolute.get(v.id);
    const box = layout.boxes.get(v.id);
    if (v.open || !at || !box) continue;
    const [a, b] = along(at);
    if (!best || a < along(best)[0] || (a === along(best)[0] && b < along(best)[1])) best = { ...at, width: box.width, height: box.height };
  }
  return best;
}

/** The boxes that are open now and were closed before, the outermost ones only. */
export function openedSince(before: LayoutLike, after: LayoutLike): string[] {
  const wasOpen = new Set(before.vg.nodes.filter((v) => v.open).map((v) => v.id));
  const opened = new Set(after.vg.nodes.filter((v) => v.open && !wasOpen.has(v.id)).map((v) => v.id));
  return after.vg.nodes.filter((v) => opened.has(v.id) && !(v.parentId && opened.has(v.parentId))).map((v) => v.id);
}

/** The area these boxes take together; null when none of them is drawn. */
export function boundsOf(layout: LayoutLike, ids: readonly string[]): Bounds | null {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const id of ids) {
    const at = layout.absolute.get(id);
    const box = layout.boxes.get(id);
    if (!at || !box) continue;
    [left, top, right, bottom] = [Math.min(left, at.x), Math.min(top, at.y), Math.max(right, at.x + box.width), Math.max(bottom, at.y + box.height)];
  }
  return Number.isFinite(left) ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}
