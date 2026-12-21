/** The start map in pixels for a given width: boxes, areas, the lines of the arrows and the words on them. */
import { MAP_COLUMNS, type MapArrow, type MapBox, type MapColumn, type StartMap } from '@codeatlas/shared';
import { arrange, FULL, isStraight, SMALL, type Hop, type Item } from './arrange';
import { HEAD, headOf, roundedPath, type Point } from './linePath';

interface Rect extends Point {
  w: number;
  h: number;
}
export interface ArrowShape {
  arrow: MapArrow;
  points: Point[];
  path: string;
  /** the triangle at its end */
  head: string;
  /** middle of the word and its width; null where no word fits without touching something */
  word: (Point & { w: number }) | null;
  /** the heading of the column already says it: the word appears only when the arrow is picked out */
  wordOnDemand: boolean;
}
/** What fits in a box: at most three lines, the name first. */
export interface BoxLines {
  titleLines: 1 | 2;
  /** folder and technology, else the first counted fact */
  note: string;
  noteLines: 1 | 2;
  /** counted facts on a line of their own */
  facts: string;
}
export interface MapPicture {
  width: number;
  height: number;
  tight: boolean;
  zones: (Rect & { column: MapColumn; label: string })[];
  boxes: (Rect & { box: MapBox; text: BoxLines })[];
  arrows: ArrowShape[];
}

interface Frame {
  /** inside an area, left and right of its boxes */
  pad: number;
  box: [min: number, max: number];
  /** from a box to the next column's box */
  run: [min: number, max: number];
  words: boolean;
}
const FRAME: Record<'full' | 'small', Frame> = {
  full: { pad: 12, box: [134, 236], run: [50, 176], words: true },
  small: { pad: 10, box: [134, 224], run: [50, 120], words: false },
};
/** boxes this narrow have less room around their text, and columns smaller headings */
const TIGHT = 172;
/** in a box beside its text: padding, sign and the space between */
const BESIDE_TEXT = { normal: 54, tight: 42 };

const columnsOf = (map: StartMap): number => new Set(map.boxes.map((b) => (b.column === 'outside' ? 'store' : b.column))).size;

/** Below this width the parts are shown as a list. */
export function narrowest(map: StartMap, small = false): number {
  const f = FRAME[small ? 'small' : 'full'];
  const n = columnsOf(map);
  return n * f.box[0] + (n - 1) * f.run[0] + 2 * f.pad;
}

export function pictureOf(map: StartMap, available: number, small = false): MapPicture {
  const f = FRAME[small ? 'small' : 'full'];
  const a = arrange(map, small ? SMALL : FULL);
  const n = a.stacks.length;
  const inside = Math.max(available, narrowest(map, small)) - 2 * f.pad;
  const clamp = (v: number, [min, max]: [number, number]) => Math.min(max, Math.max(min, v));
  // a wide window gives the arrows room for their words, a narrow one gives the boxes what there is
  const wanted = n > 1 ? clamp(inside * 0.16 - 62, f.run) : 0;
  const boxW = Math.floor(clamp((inside - (n - 1) * wanted) / n, f.box));
  const run = n > 1 ? Math.floor(clamp((inside - n * boxW) / (n - 1), f.run)) : 0;
  const tight = boxW < TIGHT;
  const left = (stack: number) => f.pad + stack * (boxW + run);
  const width = left(n - 1) + boxW + f.pad;

  const boxes = a.stacks.flatMap((items, s) => items.filter((i): i is Item & { box: MapBox } => i.box !== null).map((i) => ({ box: i.box, text: linesOf(i.box, boxW - BESIDE_TEXT[tight ? 'tight' : 'normal'], small), x: left(s), y: i.top, w: boxW, h: i.height })));
  const zones = a.zones.map((z) => ({ column: z.column, label: MAP_COLUMNS.find((c) => c.id === z.column)!.label, x: left(z.stack) - f.pad, y: z.top, w: boxW + 2 * f.pad, h: z.height }));
  const lanes = lanePlaces(a.lanes, (g) => left(g) + boxW, run, n);

  const lines = map.arrows.flatMap((arrow) => {
    const upright = a.uprights.find((u) => u.arrow === arrow);
    if (upright) {
      const [from, to] = [upright.from, upright.to].map((id) => boxes.find((b) => b.box.id === id)!);
      const x = from.x + boxW * { middle: 0.5, first: 0.36, second: 0.64 }[upright.place];
      const down = from.y < to.y;
      return [{ arrow, wordLeft: upright.place === 'first', points: [{ x, y: down ? from.y + from.h : from.y }, { x, y: down ? to.y : to.y + to.h }] }];
    }
    const hops = a.hops.filter((h) => h.arrow === arrow);
    return hops.length ? [{ arrow, wordLeft: false, points: wayOf(hops, left, boxW, lanes) }] : [];
  });
  // a word never stands on the heading of an area
  const headings = zones.map((z) => ({ x: z.x, y: z.y, w: z.w, h: HEADING_TEXT }));
  const words = f.words ? placeWords(lines, [...boxes, ...headings], map) : new Map<MapArrow, Point & { w: number }>();
  return {
    width,
    height: a.height,
    tight,
    zones,
    boxes,
    arrows: lines.map(({ arrow, points }) => ({ arrow, points, path: roundedPath(points), head: headOf(points), word: words.get(arrow) ?? null, wordOnDemand: isSaidByColumn(map, arrow) })),
  };
}

/** a little generous, so that a line is never expected to fit and then cut off */
export function textWidth(text: string, size: number): number {
  const em = (c: string) => (c.codePointAt(0)! > 0x2e7f ? 1.04 : /[iljtfr.,' ]/.test(c) ? 0.34 : /[mwMW]/.test(c) ? 0.88 : 0.575);
  return Math.ceil([...text].reduce((n, c) => n + em(c), 0) * size) + 2;
}

function linesOf(box: MapBox, width: number, small: boolean): BoxLines {
  const fits = (text: string, lines = 1) => textWidth(text, 12) <= width * (lines === 1 ? 1 : 1.75); // a second line is rarely full
  const titleLines = textWidth(box.title, 14.6) > width ? 2 : 1; // 14 px, semibold
  // a small box has room for two lines: a long name keeps both, and the note goes
  if (small && titleLines === 2) return { titleLines, note: '', noteLines: 1, facts: '' };
  const room = small || titleLines === 2 ? 1 : 2;
  const note = shortened(box, (text) => fits(text, room));
  const noteLines = fits(note) ? 1 : room;
  const facts = box.facts.filter((f) => f !== note);
  const shown = titleLines + noteLines < 3 && !small ? ([facts.join(' · '), ...facts].find((f) => f && fits(f)) ?? '') : '';
  return { titleLines, note, noteLines, facts: shown };
}

/** The folder and the technology; only the folder where there is no room for both; a counted fact where not even that fits. */
function shortened({ sub, facts }: MapBox, fits: (text: string) => boolean): string {
  const [folder] = sub.split(' · ');
  return [sub, folder, ...facts].find((t) => t && fits(t)) ?? (sub || facts[0] || '');
}

// ---------------------------------------------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------------------------------------------

const LANE_GAP = 13;
/** room for the triangle before a box */
const BEFORE_BOX = 22;
const AFTER_BOX = 12;

/** x of every vertical line: near the box it leads to, which leaves room for a word before it */
function lanePlaces(lanes: string[][], rightOf: (stack: number) => number, run: number, stacks: number): Map<string, number> {
  const out = new Map<string, number>();
  lanes.forEach((nets, g) => {
    // behind the last column there is nothing to lead to; such lines stay close to the boxes
    const end = g === stacks - 1 ? BEFORE_BOX + (nets.length - 1) * LANE_GAP : run - BEFORE_BOX;
    const gap = nets.length > 1 ? Math.min(LANE_GAP, (end - AFTER_BOX) / (nets.length - 1)) : 0;
    nets.forEach((net, i) => out.set(`${g}|${net}`, rightOf(g) + end - (nets.length - 1 - i) * gap));
  });
  return out;
}

function wayOf(hops: Hop[], left: (stack: number) => number, boxW: number, lanes: Map<string, number>): Point[] {
  const points: Point[] = [];
  for (const h of hops) {
    const x = (side: 'left' | 'right') => (side === 'right' ? left(h.gutter) + boxW : left(h.gutter + 1));
    points.push({ x: x(h.a.side), y: h.a.y });
    const lane = lanes.get(`${h.gutter}|${h.net}`);
    if (!isStraight(h) && lane !== undefined) points.push({ x: lane, y: h.a.y }, { x: lane, y: h.b.y });
    points.push({ x: x(h.b.side), y: h.b.y });
  }
  return points.filter((p, i) => {
    const [before, after] = [points[i - 1], points[i + 1]];
    if (!before || !after) return true;
    // a point in the middle of a straight piece, or twice the same point, is no corner
    return !(Math.abs(before.y - p.y) < 0.01 && Math.abs(after.y - p.y) < 0.01) && !(before.x === p.x && after.x === p.x) && !(before.x === p.x && before.y === p.y);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Words on the arrows
// ---------------------------------------------------------------------------------------------------------------

const WORD_H = 16;
/** the heading of an area: its padding above and one line (map.css .map-zone-name) */
const HEADING_TEXT = 30;
const isSaidByColumn = (map: StartMap, arrow: MapArrow): boolean => ['store', 'outside'].includes(map.boxes.find((b) => b.id === arrow.to)?.column ?? '');

interface Line {
  arrow: MapArrow;
  /** of two arrows side by side, the left one has its word on the left */
  wordLeft: boolean;
  points: Point[];
}
const segments = (l: Line): [Point, Point][] => l.points.slice(1).map((p, i) => [l.points[i], p]);
const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const rectOf = ([p, q]: [Point, Point], pad = 1): Rect => ({ x: Math.min(p.x, q.x) - pad, y: Math.min(p.y, q.y) - pad, w: Math.abs(p.x - q.x) + 2 * pad, h: Math.abs(p.y - q.y) + 2 * pad });

/** A word stands above or beside its own line, on a part no other arrow shares, and touches nothing: no box, no heading. */
function placeWords(lines: Line[], solid: Rect[], map: StartMap): Map<MapArrow, Point & { w: number }> {
  const out = new Map<MapArrow, Point & { w: number }>();
  const taken: Rect[] = solid.map((b) => ({ x: b.x - 4, y: b.y - 1, w: b.w + 8, h: b.h + 2 }));
  const inOrder = [...lines].sort((a, b) => Number(isSaidByColumn(map, a.arrow)) - Number(isSaidByColumn(map, b.arrow)));
  for (const line of inOrder) {
    const w = textWidth(line.arrow.verb, 12);
    const others = lines.filter((l) => l !== line).flatMap(segments);
    const own = segments(line);
    const spot = own
      .flatMap((s) => spotsOn(s, w, line.wordLeft))
      .find(({ word, on }) => {
        const r = { x: word.x - w / 2, y: word.y - WORD_H / 2, w, h: WORD_H };
        return ![...taken, ...[...others, ...own].map((s) => rectOf(s))].some((t) => meets(r, t)) && !others.some((s) => meets(on, rectOf(s)));
      });
    if (!spot) continue;
    out.set(line.arrow, { ...spot.word, w });
    taken.push({ x: spot.word.x - w / 2, y: spot.word.y - WORD_H / 2, w, h: WORD_H });
  }
  return out;
}

/** places for a word along one piece of a line, the best first; `on` is the piece of line it would belong to */
function spotsOn([p, q]: [Point, Point], w: number, wordLeft: boolean): { word: Point; on: Rect }[] {
  if (Math.abs(p.y - q.y) < 0.01) {
    const [x1, x2] = [Math.min(p.x, q.x), Math.max(p.x, q.x)];
    if (x2 - x1 < w + 6) return [];
    const middle = (x1 + x2) / 2;
    return [middle, x1 + w / 2 + 3, x2 - w / 2 - HEAD].flatMap((x) => [-WORD_H / 2 - 2, WORD_H / 2 + 2].map((dy) => ({ word: { x, y: p.y + dy }, on: { x: x - w / 2, y: p.y - 1, w, h: 2 } })));
  }
  const y = (p.y + q.y) / 2;
  if (Math.abs(p.y - q.y) < WORD_H) return [];
  const beside = w / 2 + 7;
  return (wordLeft ? [-beside, beside] : [beside, -beside]).map((dx) => ({ word: { x: p.x + dx, y }, on: { x: p.x - 1, y: y - 2, w: 2, h: 4 } }));
}
