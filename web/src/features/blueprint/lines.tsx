/**
 * Lines between things on a page. The things are ordinary elements with `data-at="name"`, laid out by CSS; their places
 * are measured, and the lines are drawn behind them. So a drawing fits every width and its text stays real text.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Measured {
  width: number;
  height: number;
  at: Map<string, Box>;
}

export function useMeasured(ref: RefObject<HTMLElement | null>, key: string): Measured {
  const [measured, setMeasured] = useState<Measured>({ width: 0, height: 0, at: new Map() });
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const measure = () => {
      const r = root.getBoundingClientRect();
      const at = new Map<string, Box>();
      for (const el of root.querySelectorAll<HTMLElement>('[data-at]')) {
        const b = el.getBoundingClientRect();
        if (b.width) at.set(el.dataset.at!, { x: b.left - r.left, y: b.top - r.top, w: b.width, h: b.height });
      }
      // not the scroll size: the lines themselves would count, and the drawing could never get smaller again
      setMeasured({ width: root.offsetWidth, height: root.offsetHeight, at });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(root);
    return () => watch.disconnect();
  }, [ref, key]);
  return measured;
}

/** From one thing to another above or below it; things beside each other are joined by a bow under them. */
export function bow(a: Box, b: Box): string {
  const [ax, bx] = [a.x + a.w / 2, b.x + b.w / 2];
  const beside = Math.abs(a.y - b.y) < Math.max(a.h, b.h) * 0.6;
  if (beside) {
    const y = Math.max(a.y + a.h, b.y + b.h);
    const deep = 18 + Math.min(26, Math.abs(ax - bx) / 14);
    return `M${ax},${a.y + a.h} C${ax},${y + deep} ${bx},${y + deep} ${bx},${b.y + b.h}`;
  }
  const down = b.y > a.y;
  const [y1, y2] = down ? [a.y + a.h, b.y] : [a.y, b.y + b.h];
  const bend = (y2 - y1) / 2;
  return `M${ax},${y1} C${ax},${y1 + bend} ${bx},${y2 - bend} ${bx},${y2}`;
}

type Point = [x: number, y: number];

/** A line through these points with rounded corners; points that change nothing are left out. */
export function rounded(points: Point[], radius = 8): string {
  const way = points.filter(([x, y], i) => i === 0 || x !== points[i - 1][0] || y !== points[i - 1][1]);
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = `M${f(way[0][0])},${f(way[0][1])}`;
  for (let i = 1; i < way.length - 1; i++) {
    const [[px, py], [x, y], [nx, ny]] = [way[i - 1], way[i], way[i + 1]];
    const before = Math.hypot(x - px, y - py);
    const after = Math.hypot(nx - x, ny - y);
    const r = Math.min(radius, before / 2, after / 2);
    d += ` L${f(x - ((x - px) / before) * r)},${f(y - ((y - py) / before) * r)} Q${f(x)},${f(y)} ${f(x + ((nx - x) / after) * r)},${f(y + ((ny - y) / after) * r)}`;
  }
  const [x, y] = way[way.length - 1];
  return `${d} L${f(x)},${f(y)}`;
}

/** how far a line keeps from the card it leaves and from the card it goes to; together they fill the space between two cards */
const LEAVE = 6;
const ARRIVE = 12;

/**
 * From card to card along the free space between the cards, the way one walks from house to house in a town: a line never
 * runs behind a card it has nothing to do with. `inA` and `inB` are the boxes of their layers; `shift` keeps two lines in
 * the same street apart.
 */
export function street(a: Box, b: Box, inA: Box, inB: Box, shift = 0): string {
  const [out, into] = [a.x + a.w + LEAVE, b.x - ARRIVE];
  const [y1, y2] = [a.y + a.h / 2, b.y + b.h / 2];
  const start: Point = [a.x + a.w, y1];
  const end: Point = [b.x - 2, y2];
  if (inA === inB || inA.y === inB.y) {
    if (Math.abs(y1 - y2) < 2 && Math.abs(out - into) < 4) return rounded([start, end]);
    const upper = a.y <= b.y ? a : b;
    const y = upper.y + upper.h + 7 + Math.max(-3, Math.min(3, shift));
    return rounded([start, [out, y1], [out, y], [into, y], [into, y2], end]);
  }
  // the wide space between two layers, on the side the line comes from
  const y = (inB.y > inA.y ? inB.y - SPACE / 2 : inB.y + inB.h + SPACE / 2) + shift;
  return rounded([start, [out, y1], [out, y], [into, y], [into, y2], end]);
}
/** the space between two layers (blueprint.css, .bp-diagram) */
const SPACE = 34;

/**
 * From one step to the next: out of the side the next one lies on, then down onto it. `others` are the steps that must
 * not be crossed; when there is no free height beside this step, the line leaves at its bottom.
 */
export function hop(a: Box, b: Box, others: Box[]): string {
  const [ax, bx, bottom] = [a.x + a.w / 2, b.x + b.w / 2, a.y + a.h];
  if (Math.abs(ax - bx) < 4) return rounded([[ax, bottom], [bx, b.y - 2]]);
  const side = bx > ax ? a.x + a.w : a.x;
  const [left, right] = [Math.min(side, bx), Math.max(side, bx)];
  let y = a.y + Math.min(28, a.h / 2);
  for (const o of [...others].sort((p, q) => p.y - q.y)) if (o.x < right && o.x + o.w > left && o.y - 6 < y && o.y + o.h + 6 > y) y = o.y + o.h + 12;
  y = Math.min(y, b.y - 14);
  return y <= bottom - 8 ? rounded([[side, y], [bx, y], [bx, b.y - 2]], 12) : rounded([[ax, bottom], [ax, y], [bx, y], [bx, b.y - 2]], 12);
}

/** From the right side of one thing to the left side of another. */
export function across(a: Box, b: Box): string {
  const [x1, y1, x2, y2] = [a.x + a.w, a.y + a.h / 2, b.x, b.y + b.h / 2];
  const bend = Math.max(20, (x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
}

export interface Line {
  id: string;
  d: string;
  look?: 'quiet' | 'strong' | 'faint' | 'in' | 'out';
  dashed?: boolean;
  arrow?: boolean;
  color?: string;
}

export function Lines({ lines, measured }: { lines: Line[]; measured: Measured }) {
  return (
    <svg className="bp-lines" width={measured.width} height={measured.height} aria-hidden>
      <defs>
        <marker id="bp-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L8,4 L0,8 z" fill="context-stroke" />
        </marker>
      </defs>
      {lines.map((l) => (
        <path key={l.id} d={l.d} className={`bp-line ${l.look ?? 'quiet'}`} strokeDasharray={l.dashed ? '5 4' : undefined} markerEnd={l.arrow ? 'url(#bp-arrow)' : undefined} style={l.color ? { stroke: l.color } : undefined} />
      ))}
    </svg>
  );
}
