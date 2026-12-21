/**
 * How the facts of one function nest: which of them only happen in one arm of an if/else, switch or ternary, and
 * which belong to a try body, its handlers or its finally block. Decided by line ranges.
 *
 * The parsers record exact ranges (ParsedConditional, ParsedTryRegion). Without them (facts rebuilt from a stored
 * analysis) early exits and try/catch records are used instead: the arm of an early exit ends at its exit statement,
 * and a catch block is located by its first statement or by the first use of its parameter.
 */
import type { ParsedConditional } from '@codeatlas/shared';
import { calleeName, stripCallChain } from './classify.js';
import { partsOfLine, placeOf, type LineParts } from './one-line.js';
import { extractStatusCode } from './text.js';
import type { BranchEvent, FactEvent, FactProvider, Scope } from './types.js';

/** One catch (or except) handler of a try statement inside a scope. */
export interface CatchRegion {
  key: string;
  /** groups the handlers of one try statement */
  tryKey: string;
  tryLine: number;
  /** last line of the try body */
  tryEnd: number;
  /** Infinity when a rebuilt catch block could not be located */
  catchLine: number;
  /** last line of the catch region (exact, or next try statement / end of scope) */
  endLine: number;
  text: string;
  /** exception types the handler catches; null = catches everything */
  types: string[] | null;
  /** line ranges come from the syntax tree */
  exact: boolean;
  /** how a reconstructed catch block was located (shown in the catch step's evidence) */
  locatedBy?: string;
}

/** A try statement: its body, its handlers and its finally block. */
export interface TryInfo {
  key: string;
  start: number;
  bodyEnd: number;
  end: number;
  catches: CatchRegion[];
  fin: { startLine: number; endLine: number } | null;
}

export interface ArmInfo {
  label: string;
  startLine: number;
  endLine: number;
  exits: 'return' | 'throw' | 'continue' | 'break' | null;
}

/** A conditional construct inside a scope (exact from the parser, or reconstructed from an early exit). */
export interface CondInfo {
  key: string;
  line: number;
  kind: ParsedConditional['kind'] | 'exit-branch';
  condition: string;
  arms: ArmInfo[];
  /** one of the arms always runs (else / default / both sides of a ternary) */
  exhaustive: boolean;
  /** last line of the construct */
  end: number;
  /** arm ranges from the syntax tree (vs. reconstructed from an early-exit branch fact) */
  exact: boolean;
  /** early-exit branch fact recorded for the first arm (status code, exit expression) */
  branch?: BranchEvent;
  /** the parts of its line, when an arm starts on the line of the condition: line numbers cannot tell them apart */
  parts?: LineParts;
}

/** Anything that stands on a line of a scope. */
export interface Placed {
  ev: FactEvent;
}

/** Items of a scope grouped by the control structures that contain them. */
export type Entry<T extends Placed> =
  | { t: 'item'; item: T }
  | { t: 'cond'; cond: CondInfo; pre: Entry<T>[]; arms: { arm: ArmInfo; body: Entry<T>[] }[]; unknown: Entry<T>[] }
  | { t: 'try'; info: TryInfo; body: Entry<T>[]; catches: { region: CatchRegion; body: Entry<T>[] }[]; fin: Entry<T>[] };

export type CondEntry<T extends Placed> = Extract<Entry<T>, { t: 'cond' }>;
export type TryEntry<T extends Placed> = Extract<Entry<T>, { t: 'try' }>;

/** A branch of a manually dispatched request handler that serves one route (ParsedRoute.bodyRange). */
export interface LineWindow {
  startLine: number;
  endLine: number;
  /** line of the condition that picks this branch: not a step of the route */
  dispatchLine?: number;
}

const lastPart = (dotted: string): string => dotted.split('.').pop() ?? dotted;
const isCatchAllType = (t: string): boolean => t === 'Exception' || t === 'BaseException';

// ---------------------------------------------------------------------------------------------------------------
// Try statements
// ---------------------------------------------------------------------------------------------------------------

/** Try statements of a scope; `unlocated` are the lines of try statements whose catch block could not be found. */
export function readTries(p: FactProvider, scope: Scope, events: FactEvent[]): { tries: TryInfo[]; unlocated: number[] } {
  const exact = p.tryRegions ? p.tryRegions(scope.id) : null;
  if (!exact) return rebuildTries(p, scope, events);
  const records = p.catches(scope.id);
  const py = /\.pyi?$/.test(scope.path);
  const tries = [...exact].sort((a, b) => a.tryStart - b.tryStart).map((t): TryInfo => {
    const catches = t.catches.map((h, i): CatchRegion => {
      const named = h.types.map(lastPart).filter(Boolean);
      const rec = py ? records.find((r) => r.kind === 'catch' && r.line === h.startLine) : records.find((r) => r.kind === 'try' && r.line === t.tryStart);
      return {
        key: `${scope.id}@${t.tryStart}:${i}`,
        tryKey: `${scope.id}@try${t.tryStart}`,
        tryLine: t.tryStart,
        tryEnd: t.tryEnd,
        catchLine: h.startLine,
        endLine: h.endLine,
        text: rec?.text ?? (py ? `except ${named.join(', ') || 'Exception'}${h.param ? ` as ${h.param}` : ''}` : `try/catch${h.param ? ` (${h.param})` : ''} {…}`),
        types: !named.length || named.some(isCatchAllType) ? null : named,
        exact: true,
      };
    });
    return {
      key: `${scope.id}@try${t.tryStart}`,
      start: t.tryStart,
      bodyEnd: t.tryEnd,
      end: Math.max(t.tryEnd, ...t.catches.map((h) => h.endLine), t.finally?.endLine ?? 0),
      catches,
      fin: t.finally,
    };
  });
  return { tries, unlocated: [] };
}

function rebuildTries(p: FactProvider, scope: Scope, events: FactEvent[]): { tries: TryInfo[]; unlocated: number[] } {
  const { regions, unlocated } = rebuildCatches(p, scope, events);
  const byKey = new Map<string, CatchRegion[]>();
  for (const r of regions) byKey.set(r.tryKey, [...(byKey.get(r.tryKey) ?? []), r]);
  const tries = [...byKey].map(([key, rs]): TryInfo => {
    const located = rs.filter((r) => Number.isFinite(r.catchLine));
    const start = Math.min(...rs.map((r) => r.tryLine));
    const end = Math.max(...rs.map((r) => r.endLine));
    return { key, start, bodyEnd: located.length ? Math.min(...located.map((r) => r.catchLine)) - 1 : end, end, catches: rs, fin: null };
  });
  return { tries, unlocated };
}

/** Exception types named by an except record ("except (KeyError, ValueError) as e -> ..."); null = everything. */
function exceptTypes(text: string): string[] | null {
  const m = /^except\s*\(?\s*([A-Za-z_][\w.]*(?:\s*,\s*[A-Za-z_][\w.]*)*)/.exec(text.trim());
  if (!m) return null;
  const types = m[1].split(',').map((t) => lastPart(t.trim()));
  return types.some(isCatchAllType) ? null : types;
}

function rebuildCatches(p: FactProvider, scope: Scope, events: FactEvent[]): { regions: CatchRegion[]; unlocated: number[] } {
  const catches = [...p.catches(scope.id)].sort((a, b) => a.line - b.line);
  const regions: CatchRegion[] = [];
  const unlocated: number[] = [];
  catches.forEach((c, i) => {
    const nextTry = catches[i + 1]?.line ?? Number.MAX_SAFE_INTEGER;
    const scopeEnd = Math.min(nextTry - 1, scope.endLine);
    if (c.kind === 'catch') {
      // Python `except` clause: the record line is the catch itself; the try line is not recorded
      const prev = regions[regions.length - 1];
      const tryLine = prev && Number.isFinite(prev.catchLine) ? prev.tryLine : scope.startLine;
      const region: CatchRegion = {
        key: `${scope.id}@${c.line}`, tryKey: `${scope.id}@try${tryLine}`, tryLine, tryEnd: c.line - 1, catchLine: c.line, endLine: scopeEnd,
        text: c.text, types: exceptTypes(c.text), exact: false, locatedBy: 'its except clause',
      };
      region.endLine = regionEnd(region, /->\s*(.*)$/.exec(c.text)?.[1] ?? '', events);
      regions.push(region);
      return;
    }
    const first = /\{\s*(.*?)\s*\}\s*$/.exec(c.text)?.[1]?.replace(/;$/, '').trim() ?? '';
    const found = locateCatch(c.line, nextTry, c.text, first, events);
    const region: CatchRegion = {
      key: `${scope.id}@${c.line}`, tryKey: `${scope.id}@try${c.line}`, tryLine: c.line, tryEnd: found ? found.line - 1 : scopeEnd,
      catchLine: found?.line ?? Number.POSITIVE_INFINITY, endLine: scopeEnd, text: c.text, types: null, exact: false, locatedBy: found?.by,
    };
    if (found) region.endLine = regionEnd(region, first, events);
    else if (events.some((e) => e.line !== null && e.line > c.line && e.line <= scopeEnd && e.type !== 'branch')) unlocated.push(c.line);
    regions.push(region);
  });
  return { regions, unlocated };
}

function locateCatch(tryLine: number, nextTry: number, text: string, first: string, events: FactEvent[]): { line: number; by: string } | null {
  const inside = events.filter((e) => e.line !== null && e.line > tryLine && e.line < nextTry);
  const stmt = first.replace(/^(return|await|throw|raise)\s+/, '').replace(/^(const|let|var)\s+[\w${}\[\], ]+=\s*/, '');
  const norm = stmt ? stripCallChain(stmt).toLowerCase() : '';
  const squash = (s: string) => s.replace(/\s+/g, '');
  if (norm) {
    const hit = inside.find(
      (e) =>
        (e.type === 'call' && stripCallChain(e.callee).toLowerCase() === norm) ||
        (e.type === 'throw' && /^(throw|raise)\b/.test(first) && squash(e.text).includes(squash(first.replace(/^(throw|raise)\s*/, '')))),
    );
    if (hit) return { line: hit.line!, by: 'its first statement' };
  }
  const param = /catch\s*\(\s*([A-Za-z_$][\w$]*)/.exec(text)?.[1];
  if (!param) return null;
  const use = inside.find((e) => wordIn(param, e.type === 'call' ? `${e.callee} ${e.args ?? ''}` : e.type === 'throw' ? e.text : ''));
  return use ? { line: use.line!, by: `the first use of its parameter \`${param}\`` } : null;
}

/**
 * A catch body whose first statement leaves the function (raise/throw/return) ends there;
 * otherwise it is assumed to run to the next try statement or the end of the scope.
 */
function regionEnd(r: CatchRegion, firstStatement: string, events: FactEvent[]): number {
  if (!/^(raise|throw|return)\b/.test(firstStatement.trim())) return r.endLine;
  for (const e of events) {
    if (e.line === null || e.line < r.catchLine || e.line > r.endLine) continue;
    if (e.type === 'throw' || (e.type === 'call' && /^(res|response|reply|ctx)\.|^(jsonify|abort|JSONResponse|Response|HTTPException)/.test(e.callee))) return e.line;
  }
  return r.catchLine;
}

/** a reconstructed try statement never extends past the end of the branch that contains it */
export function clipTries(tries: TryInfo[], conds: CondInfo[]): void {
  for (const t of tries) {
    if (t.catches.some((r) => r.exact)) continue;
    const arms = conds.flatMap((c) => c.arms).filter((a) => a.startLine <= t.start && a.endLine >= t.start && a.endLine < t.end);
    if (!arms.length) continue;
    const lim = Math.min(...arms.map((a) => a.endLine));
    t.end = lim;
    t.bodyEnd = Math.min(t.bodyEnd, lim);
    for (const r of t.catches) {
      r.endLine = Math.min(r.endLine, lim);
      r.tryEnd = Math.min(r.tryEnd, lim);
    }
  }
}

/** What is needed of a walked function to find the handler of an error raised in it. */
export interface Frame {
  tries: TryInfo[];
  parent: Frame | null;
  /** line of the call in the parent that entered this function */
  callLine: number | null;
}

/**
 * Nearest enclosing handler for an error raised at `line`: walks up the calls, using the call line in each
 * caller to check that it lies inside that caller's try body.
 */
export function caughtBy<F extends Frame>(p: FactProvider, frame: F, line: number | null, thrown: string | null): { frame: F; region: CatchRegion } | null {
  const thrownSym = thrown ? p.symbolsNamed(thrown).find((s) => s.kind === 'class') : undefined;
  const matches = (r: CatchRegion) =>
    !r.types || !thrown || r.types.includes(thrown) || (!!thrownSym?.signature && r.types.some((t) => wordIn(t, thrownSym.signature!)));
  const inTry = (r: CatchRegion, at: number) => (r.exact ? at >= r.tryLine && at <= r.tryEnd : at > r.tryLine && at < r.catchLine);
  let at = line;
  for (let f: F | null = frame; f; f = f.parent as F | null) {
    const regions = f.tries.flatMap((t) => t.catches);
    // code inside a catch body is not protected by the handlers of the same try statement
    const own = regions.filter((r) => at !== null && at >= r.catchLine && at <= r.endLine).map((r) => r.tryKey);
    const region = regions.find((r) => !own.includes(r.tryKey) && (at === null || inTry(r, at)) && matches(r));
    if (region) return { frame: f, region };
    at = f.callLine;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Conditionals
// ---------------------------------------------------------------------------------------------------------------

/** Conditionals of a scope, or null when the parser of its file recorded none and only early exits are known. */
export function readConds(p: FactProvider, scope: Scope, events: FactEvent[], keep: (line: number) => boolean): { conds: CondInfo[]; exact: boolean } {
  const lineOf = (line: number) => p.lineText?.(scope.path, line);
  const parsed = p.conditionals ? p.conditionals(scope.id) : null;
  const branches = events.filter((e): e is BranchEvent => e.type === 'branch');
  if (!parsed) return { conds: rebuildConds(scope, branches, events), exact: false };
  const conds = [...parsed]
    .sort((a, b) => a.line - b.line)
    .filter((c) => c.arms.length > 0 && keep(c.line))
    .map((c, i): CondInfo => {
      const arms = c.arms.map((a) => ({ label: a.label, startLine: a.startLine, endLine: Math.max(a.startLine, a.endLine), exits: a.exits }));
      return {
        key: `${scope.id}@cond${c.line}:${i}`,
        line: c.line,
        kind: c.kind,
        condition: c.condition,
        arms,
        // a short-circuit (`a && b()`) never has to run its right side
        exhaustive: c.kind === 'ternary' || (c.kind !== 'logical' && arms.some((a) => isElse(a.label))),
        end: Math.max(c.line, ...arms.map((a) => a.endLine)),
        exact: true,
        branch: c.kind === 'if' ? branches.find((b) => b.line === c.line) : undefined,
        parts: partsOfLine(lineOf(c.line), c.kind, c.condition, arms.filter((a) => a.startLine === c.line).length),
      };
    });
  return { conds, exact: true };
}

export const isElse = (label: string): boolean => /^(else|default|case\s+_|_)$/i.test(label.trim());

function rebuildConds(scope: Scope, branches: BranchEvent[], events: FactEvent[]): CondInfo[] {
  const { exitLines } = consumedByBranches(events);
  return branches.filter(leaves).map((b) => {
    const end = exitArmEnd(b, events, exitLines.get(b));
    return {
      key: `${scope.id}@exit${b.line}`, line: b.line, kind: 'exit-branch', condition: b.condition,
      arms: [{ label: b.condition, startLine: b.line, endLine: end, exits: b.outcome as 'return' | 'throw' }],
      exhaustive: false, end, exact: false, branch: b,
    };
  });
}

/** the branch ends the function */
export const leaves = (b: BranchEvent): boolean => b.outcome === 'return' || b.outcome === 'throw';

/**
 * Last line of an early-exit branch body when the parser recorded no arm ranges: the exit statement
 * is recognised by the calls its expression contains (`return sendJson(res, 200, { notes: listNotes() })`).
 */
function exitArmEnd(b: BranchEvent, events: FactEvent[], consumedLine: number | undefined): number {
  let end = consumedLine ?? b.line;
  const outcome = b.outcomeText ?? '';
  if (!outcome) return end;
  let started = false;
  for (const e of events) {
    if (e === b || e.line === null || e.line < b.line) continue;
    if (e.line > b.line + 6 || (e.type === 'branch' && e.line > b.line)) break;
    const name = e.type === 'call' ? calleeName(e.callee) : null;
    const inOutcome = !!name && wordIn(name, outcome) && !(e.line === b.line && wordIn(name, b.condition));
    if (inOutcome && e.line <= end + 2) {
      started = true;
      end = Math.max(end, e.line);
    } else if (started && e.line > end) break;
  }
  return end;
}

/** "return res.status(404).json(x)" -> "res.status(404).json(x)" */
export function stripKeyword(text: string): string {
  let t = text.trim();
  for (let i = 0; i < 3; i++) t = t.replace(/^(return|await|yield|raise|throw|new)\s+/, '');
  return t;
}

/**
 * Early-exit branches carry their outcome text ("res.status(400).json(...)", "new ValidationError()");
 * the matching response call / throw inside the branch body is represented by the branch itself and must not
 * appear a second time. Also returns the line of each matched exit statement.
 */
export function consumedByBranches(events: FactEvent[]): { consumed: Set<FactEvent>; exitLines: Map<BranchEvent, number> } {
  const consumed = new Set<FactEvent>();
  const exitLines = new Map<BranchEvent, number>();
  const norm = (s: string) => stripCallChain(s).toLowerCase();
  const squash = (s: string) => s.replace(/\s+/g, '').replace(/^(throw|raise)/, '');
  for (const b of events) {
    if (b.type !== 'branch' || !leaves(b)) continue;
    const outcome = b.outcomeText ? norm(stripKeyword(b.outcomeText)) : null;
    const branchStatus = b.statusCode ?? extractStatusCode(b.outcomeText);
    let matchedLine: number | null = null;
    for (const e of events) {
      if (e === b || e.line === null || e.line < b.line || e.line > b.line + 6 || consumed.has(e)) continue;
      if (matchedLine !== null && e.line !== matchedLine) break;
      if (e.type === 'call' && !e.target) {
        const callee = norm(e.callee);
        let matches = outcome ? outcome === callee || outcome.startsWith(callee) : b.outcome === 'return' && /^(res|response|reply|ctx)\./.test(callee);
        const callStatus = extractStatusCode(`${e.callee} ${e.args ?? ''}`);
        if (matches && branchStatus !== undefined && callStatus !== undefined && branchStatus !== callStatus) matches = false;
        if (matches) {
          consumed.add(e);
          matchedLine = e.line;
          exitLines.set(b, e.line);
        }
      } else if (e.type === 'throw' && b.outcome === 'throw') {
        const t = squash(e.text);
        const o = squash(b.outcomeText ?? '');
        if (!o || t.includes(o) || o.includes(t)) {
          consumed.add(e);
          exitLines.set(b, e.line);
          break;
        }
      }
    }
  }
  return { consumed, exitLines };
}

/** true when `word` occurs in `text` as a whole identifier */
export function wordIn(word: string, text: string): boolean {
  if (!word || !text) return false;
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w$])${esc}($|[^\\w$])`).test(text);
}

// ---------------------------------------------------------------------------------------------------------------
// Nesting
// ---------------------------------------------------------------------------------------------------------------

/**
 * Lines that belong to a windowed scope: the window itself plus the catch/finally blocks of the try statements
 * around it, without the line that picks the window.
 */
export function windowLines(window: LineWindow, tries: TryInfo[]): (line: number) => boolean {
  const handlers: [number, number][] = [];
  for (const t of tries) {
    if (t.start > window.startLine || t.bodyEnd < window.endLine) continue;
    for (const r of t.catches) if (Number.isFinite(r.catchLine)) handlers.push([r.catchLine, r.endLine]);
    if (t.fin) handlers.push([t.fin.startLine, t.fin.endLine]);
  }
  return (line) => (line >= window.startLine && line <= window.endLine) || handlers.some(([s, e]) => line >= s && line <= e);
}

type Box = { kind: 'cond'; cond: CondInfo; s: number; e: number } | { kind: 'try'; info: TryInfo; s: number; e: number };

/** Group the (line-ordered) items of a scope by the conditionals and try statements that contain them. */
export function nest<T extends Placed>(items: T[], conds: CondInfo[], tries: TryInfo[]): Entry<T>[] {
  return structure(items, [
    ...conds.map((c): Box => ({ kind: 'cond', cond: c, s: c.line, e: c.end })),
    ...tries.map((t): Box => ({ kind: 'try', info: t, s: t.start, e: t.end })),
  ]);
}

const asItem = <T extends Placed>(item: T): Entry<T> => ({ t: 'item', item });
const within = (boxes: Box[], s: number, e: number) => boxes.filter((b) => b.s >= s && b.e <= e);

function structure<T extends Placed>(items: T[], boxes: Box[]): Entry<T>[] {
  if (!boxes.length || !items.length) return items.map(asItem);
  const sorted = [...boxes].sort((a, b) => a.s - b.s || b.e - b.s - (a.e - a.s));
  const top: Box[] = [];
  for (const b of sorted) {
    if (top.some((t) => b.s >= t.s && b.s <= t.e)) continue; // nested in (or overlapping) a box already taken
    top.push(b);
  }
  const out: (Entry<T> | null)[] = [];
  const buckets = new Map<Box, T[]>();
  const slot = new Map<Box, number>();
  for (const item of items) {
    const line = item.ev.line;
    const box = line === null ? undefined : top.find((b) => line >= b.s && line <= b.e);
    if (!box) {
      out.push(asItem(item));
      continue;
    }
    if (!buckets.has(box)) {
      buckets.set(box, []);
      slot.set(box, out.length);
      out.push(null);
    }
    buckets.get(box)!.push(item);
  }
  for (const [box, its] of buckets) {
    const inner = sorted.filter((b) => b !== box && b.s >= box.s && b.e <= box.e);
    out[slot.get(box)!] = box.kind === 'cond' ? condEntry(box.cond, its, inner) : tryEntry(box.info, its, inner);
  }
  return out.filter((e): e is Entry<T> => e !== null);
}

function condEntry<T extends Placed>(cond: CondInfo, items: T[], inner: Box[]): Entry<T> {
  const pre: T[] = [];
  const unknown: T[] = [];
  const armItems = cond.arms.map(() => [] as T[]);
  for (const item of items) {
    if (item.ev === cond.branch) continue; // represented by the decision itself
    const line = item.ev.line!;
    let hits = cond.arms.map((a, i) => (line >= a.startLine && line <= a.endLine ? i : -1)).filter((i) => i >= 0);
    // `} else if (x) {`: the line ends one arm and starts the next; it belongs to the arm it starts
    if (hits.length > 1) {
      const starting = hits.filter((i) => cond.arms[i].startLine === line);
      if (starting.length === 1 && hits.every((i) => starting.includes(i) || cond.arms[i].endLine === line)) hits = starting;
    }
    const place = line === cond.line && cond.parts ? placeOf(item.ev, cond.parts) : null;
    if (typeof place === 'number' && armItems[place]) armItems[place].push(item);
    else if (place === 'test') pre.push(item);
    // `if (done) return; save();`: what follows on the line depends on the condition as well
    else if (place === 'after') (cond.arms.some((a) => a.exits !== null) ? unknown : pre).push(item);
    else if (!hits.length || (line === cond.line && isConditionPart(item.ev, cond, cond.arms[hits[0]]))) pre.push(item);
    else if (hits.length > 1) unknown.push(item);
    else armItems[hits[0]].push(item);
  }
  const inTest = inner.filter((b) => isInTest(b, cond));
  return {
    t: 'cond',
    cond,
    pre: structure(pre, inTest),
    arms: cond.arms.map((arm, i) => ({ arm, body: structure(armItems[i], within(inner.filter((b) => !inTest.includes(b)), arm.startLine, arm.endLine)) })),
    unknown: unknown.map(asItem),
  };
}

/** `if (a && b()) ...`: the check inside the condition says nothing about what depends on the whole */
function isInTest(box: Box, cond: CondInfo): boolean {
  if (box.kind !== 'cond' || (box.cond.kind !== 'logical' && box.cond.kind !== 'ternary')) return false;
  if (box.s !== cond.line) return cond.arms.every((a) => box.e < a.startLine);
  const { parts } = cond;
  return parts ? parts.test.includes(box.cond.condition) && !parts.arms.some((a) => a.includes(box.cond.condition)) : cond.arms.every((a) => a.startLine > box.e);
}

/**
 * Is an item on the condition's own line part of evaluating the condition (runs before the decision)
 * rather than part of the first arm? Decided by where its name occurs (condition vs. exit expression)
 * and by whether the arm's body continues on later lines.
 */
function isConditionPart(ev: FactEvent, cond: CondInfo, arm: ArmInfo): boolean {
  const multiLine = arm.endLine > cond.line || arm.startLine > cond.line;
  const outcome = cond.branch?.outcomeText ?? '';
  if (ev.type !== 'call') {
    if (ev.type === 'throw' || ev.type === 'response') return false;
    if (ev.type === 'branch' || multiLine) return true;
    return !(/\(/.test(outcome) && !/\(/.test(cond.condition));
  }
  // a call whose arguments contain the whole conditional (`setError(err instanceof Error ? a : b)`) always runs
  const squash = (s: string) => s.replace(/\s+/g, '');
  if (ev.args && cond.condition && squash(ev.args).includes(squash(cond.condition))) return true;
  const name = calleeName(ev.callee);
  const inCond = wordIn(name, cond.condition);
  const inOut = wordIn(name, outcome);
  if (inCond && !inOut) return true;
  if (inOut && !inCond) return false;
  return multiLine ? true : inCond;
}

function tryEntry<T extends Placed>(info: TryInfo, items: T[], inner: Box[]): Entry<T> {
  const body: T[] = [];
  const fin: T[] = [];
  const handlers = info.catches.map(() => [] as T[]);
  for (const item of items) {
    const line = item.ev.line!;
    const k = info.catches.findIndex((r) => Number.isFinite(r.catchLine) && line >= r.catchLine && line <= r.endLine);
    if (k >= 0) handlers[k].push(item);
    else if (info.fin && line >= info.fin.startLine && line <= info.fin.endLine) fin.push(item);
    else body.push(item);
  }
  return {
    t: 'try',
    info,
    body: structure(body, within(inner, info.start, info.bodyEnd)),
    catches: info.catches.map((region, i) => ({ region, body: structure(handlers[i], Number.isFinite(region.catchLine) ? within(inner, region.catchLine, region.endLine) : []) })),
    fin: info.fin ? structure(fin, within(inner, info.fin.startLine, info.fin.endLine)) : [],
  };
}

/** label of an arm as shown next to what happens in it */
export function armLabel(cond: CondInfo, arm: ArmInfo): string {
  const l = arm.label.trim();
  return !l || l === 'then' || (cond.kind === 'exit-branch' && l === cond.condition) ? cond.condition : l;
}
