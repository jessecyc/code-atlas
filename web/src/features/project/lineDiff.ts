/**
 * Client-side line diff (Myers O(ND)) producing a unified view with line numbers.
 * Used by the Changes page file diff viewer. Pure functions, unit-tested.
 */

export type DiffLine =
  | { type: 'equal'; text: string; oldNo: number; newNo: number }
  | { type: 'del'; text: string; oldNo: number }
  | { type: 'add'; text: string; newNo: number };

export interface DiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
  /** true when the edit distance was too large and a coarse (delete all / add all) diff was produced */
  coarse: boolean;
}

export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

export function splitLines(text: string | null | undefined): string[] {
  if (text === null || text === undefined || text === '') return [];
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Edit-script of the middle section via Myers; returns ops relative to the slices. */
function myers(a: string[], b: string[], maxD: number): ('=' | '-' | '+')[] | null {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  if (max === 0) return [];
  const offset = max;
  const v = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  let found = -1;
  outer: for (let d = 0; d <= Math.min(max, maxD); d++) {
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) x = v[offset + k + 1];
      else x = v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        trace.push(v.slice(offset - d, offset + d + 1));
        found = d;
        break outer;
      }
    }
    trace.push(v.slice(offset - d, offset + d + 1));
  }
  if (found < 0) return null;

  const ops: ('=' | '-' | '+')[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const prev = trace[d - 1];
    const at = (k: number) => prev[k + (d - 1)];
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push('=');
      x--;
      y--;
    }
    if (x === prevX) {
      ops.push('+');
      y--;
    } else {
      ops.push('-');
      x--;
    }
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    ops.push('=');
    x--;
    y--;
  }
  return ops.reverse();
}

export function diffLines(before: string[], after: string[], opts: { maxEdits?: number } = {}): DiffResult {
  const maxD = opts.maxEdits ?? 4000;
  let pre = 0;
  while (pre < before.length && pre < after.length && before[pre] === after[pre]) pre++;
  let suf = 0;
  while (
    suf < before.length - pre &&
    suf < after.length - pre &&
    before[before.length - 1 - suf] === after[after.length - 1 - suf]
  )
    suf++;
  const a = before.slice(pre, before.length - suf);
  const b = after.slice(pre, after.length - suf);

  let ops = myers(a, b, maxD);
  let coarse = false;
  if (!ops) {
    coarse = true;
    ops = [...a.map(() => '-' as const), ...b.map(() => '+' as const)];
  }

  const lines: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  let added = 0;
  let removed = 0;
  for (let i = 0; i < pre; i++) lines.push({ type: 'equal', text: before[i], oldNo: ++oldNo, newNo: ++newNo });
  let ai = 0;
  let bi = 0;
  for (const op of ops) {
    if (op === '=') {
      lines.push({ type: 'equal', text: a[ai++], oldNo: ++oldNo, newNo: ++newNo });
      bi++;
    } else if (op === '-') {
      lines.push({ type: 'del', text: a[ai++], oldNo: ++oldNo });
      removed++;
    } else {
      lines.push({ type: 'add', text: b[bi++], newNo: ++newNo });
      added++;
    }
  }
  for (let i = before.length - suf; i < before.length; i++) lines.push({ type: 'equal', text: before[i], oldNo: ++oldNo, newNo: ++newNo });
  return { lines, added, removed, coarse };
}

/** Group diff lines into hunks with `context` unchanged lines around each change. */
export function toHunks(lines: DiffLine[], context = 3): Hunk[] {
  const changeIdx: number[] = [];
  lines.forEach((l, i) => {
    if (l.type !== 'equal') changeIdx.push(i);
  });
  if (!changeIdx.length) return [];
  const ranges: [number, number][] = [];
  for (const i of changeIdx) {
    const start = Math.max(0, i - context);
    const end = Math.min(lines.length - 1, i + context);
    const last = ranges[ranges.length - 1];
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }
  return ranges.map(([s, e]) => {
    const slice = lines.slice(s, e + 1);
    let oldStart = 0;
    let newStart = 0;
    let oldCount = 0;
    let newCount = 0;
    for (const l of slice) {
      if (l.type !== 'add') {
        if (!oldStart) oldStart = l.oldNo;
        oldCount++;
      }
      if (l.type !== 'del') {
        if (!newStart) newStart = l.newNo;
        newCount++;
      }
    }
    // for pure insertions/deletions the start is the line before (unified diff convention)
    if (!oldStart) oldStart = previousNo(lines, s, 'old');
    if (!newStart) newStart = previousNo(lines, s, 'new');
    return { oldStart, oldCount, newStart, newCount, lines: slice };
  });
}

function previousNo(lines: DiffLine[], idx: number, side: 'old' | 'new'): number {
  for (let i = idx - 1; i >= 0; i--) {
    const l = lines[i];
    if (side === 'old' && l.type !== 'add') return l.oldNo;
    if (side === 'new' && l.type !== 'del') return l.newNo;
  }
  return 0;
}
