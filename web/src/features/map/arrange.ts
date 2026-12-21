/**
 * Where the boxes of the start map go: which one stands above which, how high, and in which order the arrows run side
 * by side. Only heights are decided here; widths come later (route.ts), so a wider window never reorders the map.
 *
 * The map has fixed columns. "What it stores" and "Outside services" share the last one, because arrows reach both from
 * the same side. An arrow that skips a column gets a free lane of its own between the boxes there, so no arrow ever runs
 * behind a box. Arrows to the same box join before they reach it. The order with the fewest crossings wins.
 */
import type { MapArrow, MapBox, MapColumn, StartMap } from '@codeatlas/shared';

/** Sizes in pixels that do not depend on the width. */
export interface Sizes {
  box: number;
  /** lane of an arrow that passes a column, and where in it the line runs */
  lane: number;
  laneLine: number;
  gap: number;
  /** between two boxes joined by an arrow from one to the other */
  gapJoined: number;
  gapLane: number;
  heading: number;
  /** from the last box of a column to its lower end */
  foot: number;
  /** between the two groups of the last column */
  between: number;
}
export const FULL: Sizes = { box: 76, lane: 24, laneLine: 17, gap: 22, gapJoined: 42, gapLane: 5, heading: 38, foot: 14, between: 12 };
export const SMALL: Sizes = { box: 54, lane: 12, laneLine: 6, gap: 12, gapJoined: 26, gapLane: 5, heading: 32, foot: 10, between: 10 };

const STACKS: MapColumn[][] = [['people'], ['see'], ['work'], ['store', 'outside']];

/** One thing standing in a column: a box, or the lane of an arrow that only passes. */
export interface Item {
  key: string;
  box: MapBox | null;
  column: MapColumn;
  top: number;
  height: number;
  /** where arrows meet it */
  line: number;
}
/** The way of an arrow between two neighbouring columns (or out of and back into one column). */
export interface Hop {
  arrow: MapArrow;
  /** arrows with the same net go to the same box and share their last part */
  net: string;
  gutter: number;
  a: { key: string; side: 'left' | 'right'; y: number };
  b: { key: string; side: 'left' | 'right'; y: number };
}
export interface Upright {
  arrow: MapArrow;
  from: string;
  to: string;
  /** two arrows between the same boxes stand side by side */
  place: 'middle' | 'first' | 'second';
}
export interface Arrangement {
  stacks: Item[][];
  zones: { column: MapColumn; stack: number; top: number; height: number }[];
  hops: Hop[];
  uprights: Upright[];
  /** for every space between columns: the nets that need a vertical line there, from left to right */
  lanes: string[][];
  height: number;
  crossings: number;
}

// ---------------------------------------------------------------------------------------------------------------
// What has to be drawn, before anything has a place
// ---------------------------------------------------------------------------------------------------------------

interface Plan {
  /** boxes and lanes of every column, in groups that stay together */
  groups: { column: MapColumn; keys: string[] }[][];
  boxes: Map<string, MapBox>;
  stackOf: Map<string, number>;
  arrows: { arrow: MapArrow; way: string[]; net: string }[];
}

function plan(map: StartMap): Plan {
  const columns = STACKS.map((ids) => ids.map((column) => ({ column, keys: map.boxes.filter((b) => b.column === column).map((b) => b.id) })).filter((g) => g.keys.length)).filter((s) => s.length);
  const stackOf = new Map(columns.flatMap((s, i) => s.flatMap((g) => g.keys.map((k) => [k, i] as const))));
  const arrows: Plan['arrows'] = [];
  for (const arrow of map.arrows) {
    const from = stackOf.get(arrow.from);
    const to = stackOf.get(arrow.to);
    if (from === undefined || to === undefined || arrow.from === arrow.to) continue;
    const net = `${arrow.to}${to < from ? '<' : '>'}`;
    const way = [arrow.from];
    for (let s = from + Math.sign(to - from); from !== to && s !== to; s += Math.sign(to - from)) {
      const lane = `${s}|${net}`;
      way.push(lane);
      if (stackOf.has(lane)) continue;
      stackOf.set(lane, s);
      columns[s][0].keys.push(lane);
    }
    arrows.push({ arrow, way: [...way, arrow.to], net });
  }
  return { groups: columns, boxes: new Map(map.boxes.map((b) => [b.id, b])), stackOf, arrows };
}

// ---------------------------------------------------------------------------------------------------------------
// Heights
// ---------------------------------------------------------------------------------------------------------------

type Order = Plan['groups'];

/** the boxes between two boxes of one column; lanes do not count */
function joined(p: Plan, order: Order): Set<string> {
  const out = new Set<string>();
  for (const { way } of p.arrows) {
    if (way.length !== 2 || p.stackOf.get(way[0]) !== p.stackOf.get(way[1])) continue;
    const boxes = order[p.stackOf.get(way[0])!].flatMap((g) => g.keys).filter((k) => p.boxes.has(k));
    const [i, j] = [boxes.indexOf(way[0]), boxes.indexOf(way[1])].sort((x, y) => x - y);
    if (j === i + 1) out.add(`${boxes[i]}|${boxes[j]}`);
  }
  return out;
}

function stacked(p: Plan, order: Order, sizes: Sizes, next: Set<string>): { item: Item; before: number }[][] {
  return order.map((groups) => {
    let previous: Item | null = null;
    return groups.flatMap((g) =>
      g.keys.map((key) => {
        const box = p.boxes.get(key) ?? null;
        const height = box ? sizes.box : sizes.lane;
        const item: Item = { key, box, column: g.column, top: 0, height, line: 0 };
        let before = 0;
        if (previous && previous.column !== g.column) before = sizes.foot + sizes.between + sizes.heading;
        else if (previous) before = !box || !previous.box ? sizes.gapLane : next.has(`${previous.key}|${key}`) ? sizes.gapJoined : sizes.gap;
        previous = item;
        return { item, before };
      }),
    );
  });
}

const lineOf = (i: Item, sizes: Sizes): number => (i.box ? i.height / 2 : sizes.laneLine);

/** Middle of a list where some values count more. It is the place of a real neighbour, so that one line becomes straight; between two it is halfway. */
function weightedMiddle(values: { at: number; weight: number }[], centre: number): number {
  const sorted = [...values].sort((a, b) => a.at - b.at);
  const half = sorted.reduce((n, v) => n + v.weight, 0) / 2;
  let sum = 0;
  for (let i = 0; i < sorted.length; i++) {
    sum += sorted[i].weight;
    if (sum > half) return sorted[i].at;
    if (sum < half) continue;
    const [a, b] = [sorted[i].at, sorted[i + 1].at];
    if (sorted.length === 2) return (a + b) / 2;
    return Math.abs(a - centre) <= Math.abs(b - centre) ? a : b;
  }
  return centre;
}

/** The highest column is packed; every other one stands level with what it is connected to. */
function setHeights(p: Plan, rows: { item: Item; before: number }[][], sizes: Sizes): number {
  const size = (r: (typeof rows)[number]) => r.reduce((n, x) => n + x.before + x.item.height, 0);
  const height = Math.max(...rows.map(size));
  const reference = rows.findIndex((r) => size(r) === height);
  const byKey = new Map(rows.flat().map(({ item }) => [item.key, item]));
  const place = (i: Item, top: number) => {
    i.top = top;
    i.line = top + lineOf(i, sizes);
  };
  const pack = (r: (typeof rows)[number], from: number) => {
    let y = from;
    for (const { item, before } of r) {
      place(item, y + before);
      y += before + item.height;
    }
  };
  pack(rows[reference], 0);
  const follow = (s: number, towards: number) => {
    const row = rows[s];
    pack(row, (height - size(row)) / 2);
    const wanted = row.map(({ item }) => {
      const near: { at: number; weight: number }[] = [];
      for (const { way } of p.arrows) {
        const at = way.indexOf(item.key);
        if (at < 0) continue;
        for (const other of [way[at - 1], way[at + 1]]) {
          const o = other === undefined ? undefined : byKey.get(other);
          if (o && p.stackOf.get(o.key) === towards) near.push({ at: o.line, weight: item.box && o.box ? 3 : 1 });
        }
      }
      return near.length ? weightedMiddle(near, height / 2) - lineOf(item, sizes) : item.top;
    });
    settle(row, wanted, height, place);
  };
  for (let s = reference - 1; s >= 0; s--) follow(s, s + 1);
  for (let s = reference + 1; s < rows.length; s++) follow(s, s - 1);
  return height;
}

/** so much more a box keeps its place than the lane of a passing arrow, which can run anywhere */
const BOX_FIRST = 1000;

/** As near to the wanted places as possible, in order, without touching and inside the map. */
function settle(row: { item: Item; before: number }[], wanted: number[], height: number, place: (i: Item, top: number) => void): void {
  // with the needed distances taken out, the places only have to rise: neighbours in the wrong order share their mean
  let offset = 0;
  const offsets = row.map(({ item, before }) => {
    offset += before;
    const at = offset;
    offset += item.height;
    return at;
  });
  const room = height - offset;
  const blocks: { sum: number; weight: number; n: number }[] = [];
  const mean = (b: (typeof blocks)[number]) => b.sum / b.weight;
  wanted.forEach((w, i) => {
    const weight = row[i].item.box ? BOX_FIRST : 1;
    blocks.push({ sum: (w - offsets[i]) * weight, weight, n: 1 });
    while (blocks.length > 1 && mean(blocks.at(-2)!) > mean(blocks.at(-1)!)) {
      const last = blocks.pop()!;
      blocks.at(-1)!.sum += last.sum;
      blocks.at(-1)!.weight += last.weight;
      blocks.at(-1)!.n += last.n;
    }
  });
  const base = blocks.flatMap((b) => Array<number>(b.n).fill(Math.min(room, Math.max(0, mean(b)))));
  row.forEach(({ item }, i) => place(item, Math.round(base[i] + offsets[i])));
}

// ---------------------------------------------------------------------------------------------------------------
// Arrows: where they leave and reach a box, and which line runs left of which
// ---------------------------------------------------------------------------------------------------------------

const PORT_GAP = 14;
const PORT_EDGE = 12;
const SAME = 1;

function connect(p: Plan, rows: { item: Item }[][], next: Set<string>): { hops: Hop[]; uprights: Upright[] } {
  const items = new Map(rows.flat().map(({ item }) => [item.key, item]));
  const hops: Hop[] = [];
  const uprights: Upright[] = [];
  const last = rows.length - 1;
  for (const { arrow, way, net } of p.arrows) {
    const [s, t] = [p.stackOf.get(way[0])!, p.stackOf.get(way[1])!];
    if (s === t) {
      const down = items.get(way[0])!.top < items.get(way[1])!.top;
      const pair = down ? `${way[0]}|${way[1]}` : `${way[1]}|${way[0]}`;
      if (next.has(pair)) {
        const both = p.arrows.some((o) => o.arrow.from === arrow.to && o.arrow.to === arrow.from);
        uprights.push({ arrow, from: way[0], to: way[1], place: !both ? 'middle' : down ? 'first' : 'second' });
      } else {
        // around the boxes in between, on the side where the next column is
        const side = s === last && s > 0 ? 'left' : 'right';
        hops.push({ arrow, net: `${net}o`, gutter: side === 'left' ? s - 1 : s, a: { key: way[0], side, y: 0 }, b: { key: way[1], side, y: 0 } });
      }
      continue;
    }
    const forward = t > s;
    for (let i = 0; i + 1 < way.length; i++) {
      const from = p.stackOf.get(way[i])!;
      hops.push({ arrow, net, gutter: forward ? from : from - 1, a: { key: way[i], side: forward ? 'right' : 'left', y: 0 }, b: { key: way[i + 1], side: forward ? 'left' : 'right', y: 0 } });
    }
  }
  setPorts(hops, items);
  return { hops, uprights };
}

interface Port {
  item: Item;
  /** 'in', or the net that leaves here */
  role: string;
  ends: Hop['a'][];
  /** heights of what is at the other end */
  others: number[];
}

/** Arrows reach a box at one point and leave it at one point per destination, in the order of where they go. */
function setPorts(hops: Hop[], items: Map<string, Item>): void {
  const ports = new Map<string, Port[]>();
  for (const hop of hops) {
    for (const [end, other, role] of [[hop.a, hop.b, hop.net], [hop.b, hop.a, 'in']] as const) {
      const item = items.get(end.key)!;
      if (!item.box) {
        end.y = item.line;
        continue;
      }
      const sideKey = `${end.key}|${end.side}`;
      const list = ports.get(sideKey) ?? [];
      ports.set(sideKey, list);
      let port = list.find((x) => x.role === role);
      if (!port) {
        port = { item, role, ends: [], others: [] };
        list.push(port);
      }
      port.ends.push(end);
      port.others.push(items.get(other.key)!.line);
    }
  }
  for (const list of ports.values()) {
    const { item } = list[0];
    const mean = (x: number[]) => x.reduce((n, v) => n + v, 0) / x.length;
    const level = (x: Port) => x.others.some((y) => Math.abs(y - item.line) <= SAME);
    list.sort((x, y) => (level(x) ? item.line : mean(x.others)) - (level(y) ? item.line : mean(y.others)));
    const straight = list.findIndex(level);
    const middle = straight >= 0 ? straight : (list.length - 1) / 2;
    const reach = Math.max(middle, list.length - 1 - middle);
    const gap = reach ? Math.min(PORT_GAP, (item.height / 2 - PORT_EDGE) / reach) : 0;
    list.forEach((port, i) => port.ends.forEach((end) => (end.y = item.line + (i - middle) * gap)));
  }
}

/** Pieces of a hop, with the width of the space between the columns as 1. */
interface Piece {
  flat: boolean;
  /** along the piece, and the fixed coordinate */
  from: number;
  to: number;
  at: number;
}

function pieces(hop: Hop, lane: number): Piece[] {
  const { a, b } = hop;
  const x = (side: 'left' | 'right') => (side === 'right' ? 0 : 1); // the right side of a box is the left end of the space
  const flat = (x1: number, x2: number, y: number): Piece => ({ flat: true, from: Math.min(x1, x2), to: Math.max(x1, x2), at: y });
  if (isStraight(hop)) return [flat(0, 1, a.y)];
  return [flat(x(a.side), lane, a.y), { flat: false, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y), at: lane }, flat(lane, x(b.side), b.y)];
}

export function isStraight(hop: Hop): boolean {
  return hop.a.side !== hop.b.side && Math.abs(hop.a.y - hop.b.y) <= SAME;
}

/** two lines on top of each other cannot be told apart: worse than crossing */
const OVERLAP = 4;
const TOO_CLOSE = 5;

/** How often the arrows of two nets get in each other's way. */
function conflicts(one: Piece[], other: Piece[]): number {
  let n = 0;
  for (const p of one) {
    for (const q of other) {
      if (p.flat === q.flat) {
        if (p.flat && Math.abs(p.at - q.at) < TOO_CLOSE && Math.min(p.to, q.to) - Math.max(p.from, q.from) > 1e-6) n += OVERLAP;
        continue;
      }
      const [h, v] = p.flat ? [p, q] : [q, p];
      if (v.at > h.from && v.at < h.to && h.at > v.from && h.at < v.to) n += 1;
    }
  }
  return n;
}

/**
 * The left-to-right order of the vertical lines in one space between columns. How two nets cross depends only on which
 * of their lines is further left, so every pair is worked out once for both cases.
 */
function orderLanes(hops: Hop[]): { order: string[]; crossings: number } {
  const all = [...new Set(hops.map((h) => h.net))];
  const bent = new Set(hops.filter((h) => !isStraight(h)).map((h) => h.net));
  const nets = all.filter((n) => bent.has(n));
  const at = (net: string, lane: number) => hops.filter((h) => h.net === net).flatMap((h) => pieces(h, lane));
  const [left, right] = [new Map(all.map((n) => [n, at(n, 1 / 3)])), new Map(all.map((n) => [n, at(n, 2 / 3)]))];
  let fixed = 0;
  all.forEach((a, i) => {
    for (const b of all.slice(i + 1)) if (!bent.has(a) || !bent.has(b)) fixed += conflicts(left.get(a)!, left.get(b)!);
  });
  const cost = nets.map((a) => nets.map((b) => (a === b ? 0 : conflicts(left.get(a)!, right.get(b)!))));

  let best = { order: nets.map((_, i) => i), crossings: Infinity };
  const extend = (order: number[], crossings: number) => {
    if (crossings >= best.crossings) return;
    if (order.length === nets.length) {
      best = { order, crossings };
      return;
    }
    nets.forEach((_, i) => {
      if (!order.includes(i)) extend([...order, i], crossings + order.reduce((n, j) => n + cost[j][i], 0));
    });
  };
  extend([], 0);
  return { order: best.order.map((i) => nets[i]), crossings: best.crossings + fixed };
}

// ---------------------------------------------------------------------------------------------------------------
// The best order
// ---------------------------------------------------------------------------------------------------------------

/** one crossing is worse than any detour */
const CROSSING = 1000;

interface Try {
  arrangement: Omit<Arrangement, 'zones' | 'height'> & { inner: number };
  cost: number;
}

/** One order worked out completely, or null as soon as it is known to be worse than `limit`. */
function attempt(p: Plan, order: Order, sizes: Sizes, limit = Infinity): Try | null {
  const next = joined(p, order);
  const rows = stacked(p, order, sizes, next);
  const inner = setHeights(p, rows, sizes);
  const { hops, uprights } = connect(p, rows, next);
  const items = new Map(rows.flat().map(({ item }) => [item.key, item]));
  const passed = uprights.reduce((n, u) => {
    const [top, bottom] = [items.get(u.from)!.top, items.get(u.to)!.top].sort((a, b) => a - b);
    return n + rows[p.stackOf.get(u.from)!].filter(({ item }) => !item.box && item.top > top && item.top < bottom).length;
  }, 0);
  const travel = hops.reduce((n, h) => n + Math.abs(h.a.y - h.b.y), 0);
  // what is stored stands above the outside services, unless turning them round makes the map clearly simpler
  const turned = order.some((s) => s.length > 1 && s[0].column === 'outside') ? 1500 : 0;
  let cost = passed * CROSSING + travel + turned;
  const lanes: string[][] = [];
  for (let g = 0; g < rows.length; g++) {
    if (cost >= limit) return null;
    const best = orderLanes(hops.filter((h) => h.gutter === g));
    lanes.push(best.order);
    cost += best.crossings * CROSSING;
  }
  const crossings = Math.round((cost - travel - turned) / CROSSING);
  return { arrangement: { stacks: rows.map((r) => r.map((x) => x.item)), hops, uprights, lanes, crossings, inner }, cost };
}

function permutations<T>(list: T[]): T[][] {
  return list.length <= 1 ? [list] : list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest]));
}
const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));
const MAX_TRIES = 2500;

function* allOrders(groups: Order): Generator<Order> {
  if (!groups.length) {
    yield [];
    return;
  }
  const [first, ...rest] = groups;
  const inside = first.reduce<Order[number][]>((done, g) => done.flatMap((d) => permutations(g.keys).map((keys) => [...d, { ...g, keys }])), [[]]);
  const turned = first.length > 1 ? inside.map((g) => [...g].reverse()) : [];
  for (const head of [...inside, ...turned]) for (const tail of allOrders(rest)) yield [head, ...tail];
}

/** For very full maps: swap two things of one column as long as that helps. */
function climb(p: Plan, start: Order, sizes: Sizes): Order {
  let [best, cost] = [start, attempt(p, start, sizes)!.cost];
  for (let tries = 0, better = true; better && tries < MAX_TRIES; ) {
    better = false;
    best.forEach((stack, s) =>
      stack.forEach((group, g) => {
        for (let i = 0; i < group.keys.length; i++) {
          for (let j = i + 1; j < group.keys.length; j++) {
            const keys = [...best[s][g].keys];
            [keys[i], keys[j]] = [keys[j], keys[i]];
            const order = best.map((x, a) => (a === s ? x.map((y, b) => (b === g ? { ...y, keys } : y)) : x));
            const now = attempt(p, order, sizes, cost);
            tries++;
            if (now && now.cost < cost) [best, cost, better] = [order, now.cost, true];
          }
        }
      }),
    );
  }
  return best;
}

function bestOrder(p: Plan, sizes: Sizes): Order {
  const count = p.groups.reduce((n, s) => n * s.reduce((m, g) => m * factorial(g.keys.length), s.length), 1);
  if (count > MAX_TRIES) return climb(p, p.groups, sizes);
  let best = p.groups;
  let cost = Infinity;
  for (const order of allOrders(p.groups)) {
    const now = attempt(p, order, sizes, cost);
    if (now && now.cost < cost) [best, cost] = [order, now.cost];
  }
  return best;
}

const cache = new WeakMap<StartMap, Map<Sizes, Arrangement>>();

export function arrange(map: StartMap, sizes: Sizes): Arrangement {
  const known = cache.get(map) ?? new Map<Sizes, Arrangement>();
  cache.set(map, known);
  const found = known.get(sizes);
  if (found) return found;
  const p = plan(map);
  const { inner, ...arrangement } = attempt(p, bestOrder(p, sizes), sizes)!.arrangement;
  const result = withHeadings(arrangement, inner, sizes);
  known.set(sizes, result);
  return result;
}

/**
 * Moves everything below the headings and gives every column its area: from its heading, just above the first thing in
 * it, to just below the last. A column with one box is a small area beside the others, not a tall empty one.
 */
function withHeadings(a: Omit<Arrangement, 'zones' | 'height'>, inner: number, sizes: Sizes): Arrangement {
  const down = sizes.heading;
  const height = inner + sizes.heading + sizes.foot;
  for (const item of a.stacks.flat()) {
    item.top += down;
    item.line += down;
  }
  for (const h of a.hops) {
    h.a.y += down;
    h.b.y += down;
  }
  const zones: Arrangement['zones'] = a.stacks.flatMap((items, stack) =>
    [...new Set(items.map((i) => i.column))].map((column) => {
      const boxes = items.filter((i) => i.column === column && i.box);
      let top = Math.min(...boxes.map((i) => i.top)) - sizes.heading;
      const bottom = Math.max(...boxes.map((i) => i.top + i.height)) + sizes.foot;
      // an arrow that passes above the boxes runs outside the area, unless it would cross the heading: then the area
      // grows so that the arrow passes below its heading
      const lanes = items.filter((i) => i.column === column && !i.box && i.top < top + sizes.heading).sort((x, y) => y.top - x.top);
      for (const lane of lanes) if (lane.line >= top - 2) top = Math.min(top, lane.top - sizes.heading);
      return { column, stack, top, height: bottom - top };
    }),
  );
  return { ...a, zones, height };
}
