/** Drawing one arrow: a line with round corners and a triangle at its end. */
export interface Point {
  x: number;
  y: number;
}

const CORNER = 10;
/** length of the triangle at the end */
export const HEAD = 8;
const round = (n: number): number => Math.round(n * 10) / 10;
const towards = (from: Point, to: Point, by: number): Point => {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: from.x + ((to.x - from.x) / length) * by, y: from.y + ((to.y - from.y) / length) * by };
};

/** a line through its corners, each one rounded */
export function roundedPath(points: Point[]): string {
  const end = points.length - 1;
  const at = (p: Point) => `${round(p.x)} ${round(p.y)}`;
  let d = `M${at(points[0])}`;
  for (let i = 1; i < end; i++) {
    const [a, p, b] = [points[i - 1], points[i], points[i + 1]];
    const r = Math.min(CORNER, Math.hypot(p.x - a.x, p.y - a.y) / 2, Math.hypot(b.x - p.x, b.y - p.y) / 2);
    d += `L${at(towards(p, a, r))}Q${at(p)} ${at(towards(p, b, r))}`;
  }
  // the line ends inside the triangle, so its flat end never shows beside the tip
  return `${d}L${at(towards(points[end], points[end - 1], HEAD - 2))}`;
}

/** the triangle at the end of a line */
export function headOf(points: Point[]): string {
  const tip = points[points.length - 1];
  const back = towards(tip, points[points.length - 2], HEAD);
  const [dx, dy] = [(tip.x - back.x) / HEAD, (tip.y - back.y) / HEAD];
  const half = HEAD / 2;
  return `M${round(tip.x)} ${round(tip.y)}L${round(back.x - dy * half)} ${round(back.y + dx * half)}L${round(back.x + dy * half)} ${round(back.y - dx * half)}Z`;
}
