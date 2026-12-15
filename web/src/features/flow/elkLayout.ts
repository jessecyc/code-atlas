/**
 * ELK layered layout for small read-only graphs (flow steps, concept prerequisites).
 * Returns node positions plus orthogonal edge routes and label anchors so that
 * React Flow renders exactly what ELK computed.
 */
import type { ELK, ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk.bundled.js';

export interface LayoutNodeIn {
  id: string;
  width: number;
  height: number;
}
export interface LayoutEdgeIn {
  id: string;
  source: string;
  target: string;
  label?: string;
}
export interface Point {
  x: number;
  y: number;
}
export interface LayoutResult {
  positions: Record<string, Point>;
  edges: Record<string, { points: Point[]; label?: Point }>;
}

let elk: Promise<ELK> | null = null;
/** ELK is loaded lazily (separate chunk) the first time a layout is needed. */
function engine(): Promise<ELK> {
  if (!elk) {
    elk = import('elkjs/lib/elk.bundled.js').then((m) => new m.default());
    elk.catch(() => {
      elk = null;
    });
  }
  return elk;
}

/** Rough label box estimate (ELK needs sizes to reserve room for labels). */
export function labelSize(text: string): { width: number; height: number } {
  return { width: Math.min(220, 26 + text.length * 6.4), height: 22 };
}

export async function layeredLayout(
  nodes: LayoutNodeIn[],
  edges: LayoutEdgeIn[],
  opts: { direction: 'DOWN' | 'RIGHT'; nodeSpacing?: number; layerSpacing?: number },
): Promise<LayoutResult> {
  const ids = new Set(nodes.map((n) => n.id));
  const usable = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': opts.direction,
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': String(opts.nodeSpacing ?? 40),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(opts.layerSpacing ?? 60),
      'elk.spacing.edgeLabel': '4',
      'elk.layered.spacing.edgeNodeBetweenLayers': '24',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'elk.edgeLabels.inline': 'false',
    },
    children: nodes.map((n) => ({ id: n.id, width: n.width, height: n.height })),
    edges: usable.map((e): ElkExtendedEdge => ({
      id: e.id,
      sources: [e.source],
      targets: [e.target],
      labels: e.label ? [{ text: e.label, ...labelSize(e.label) }] : undefined,
    })),
  };
  const out = await (await engine()).layout(graph);
  const positions: Record<string, Point> = {};
  for (const c of out.children ?? []) positions[c.id] = { x: c.x ?? 0, y: c.y ?? 0 };
  const routed: LayoutResult['edges'] = {};
  for (const e of (out.edges ?? []) as ElkExtendedEdge[]) {
    const s = e.sections?.[0];
    if (!s) continue;
    const points = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint];
    const l = e.labels?.[0];
    routed[e.id] = {
      points,
      label: l && l.x !== undefined && l.y !== undefined ? { x: l.x + (l.width ?? 0) / 2, y: l.y + (l.height ?? 0) / 2 } : undefined,
    };
  }
  return { positions, edges: routed };
}

/** Fallback when ELK fails: a simple grid in input order. */
export function gridLayout(nodes: LayoutNodeIn[], direction: 'DOWN' | 'RIGHT', perLine = 4): LayoutResult {
  const positions: Record<string, Point> = {};
  nodes.forEach((n, i) => {
    const a = i % perLine;
    const b = Math.floor(i / perLine);
    positions[n.id] = direction === 'DOWN' ? { x: a * (n.width + 40), y: b * (n.height + 60) } : { x: b * (n.width + 60), y: a * (n.height + 40) };
  });
  return { positions, edges: {} };
}

/** SVG path through points with softly rounded corners. */
export function roundedPath(points: Point[], radius = 8): string {
  if (points.length < 2) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p0 = points[i - 1];
    const p1 = points[i];
    const p2 = points[i + 1];
    const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const r = Math.min(radius, d1 / 2, d2 / 2);
    if (r <= 0.5) {
      d += ` L ${p1.x} ${p1.y}`;
      continue;
    }
    const a = { x: p1.x - ((p1.x - p0.x) / d1) * r, y: p1.y - ((p1.y - p0.y) / d1) * r };
    const b = { x: p1.x + ((p2.x - p1.x) / d2) * r, y: p1.y + ((p2.y - p1.y) / d2) * r };
    d += ` L ${a.x} ${a.y} Q ${p1.x} ${p1.y} ${b.x} ${b.y}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

/** Midpoint along a polyline (by length), used for labels when ELK gives no label anchor. */
export function polylineMidpoint(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0];
  const segs: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const l = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    segs.push(l);
    total += l;
  }
  let half = total / 2;
  for (let i = 1; i < points.length; i++) {
    const l = segs[i - 1];
    if (half <= l && l > 0) {
      const t = half / l;
      return { x: points[i - 1].x + (points[i].x - points[i - 1].x) * t, y: points[i - 1].y + (points[i].y - points[i - 1].y) * t };
    }
    half -= l;
  }
  return points[points.length - 1];
}
