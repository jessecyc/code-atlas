/**
 * Flow comparison (BRD FR-09 P1: compare two flows; compare the normal path with an error scenario).
 * Pure helpers, no React, unit-tested. Everything is derived on the client from flow detail responses.
 *
 * - A side is one path through one flow: the main path (default walk) of a flow, or the path of the
 *   same flow that takes a chosen error transition and then follows its error handling.
 * - Paths are aligned in order (weighted longest common subsequence): the same step of the same flow
 *   matches best, then the same code unit (node) doing the same kind of work, then the same node,
 *   then the same component doing the same kind of work. Unmatched steps are "only in A/B".
 * - Facts per side: data stores read / written (including steps inside a step, e.g. the statements of
 *   a transaction), external systems called, and branch conditions taken.
 * - A short generated summary in plain words ("Both validate input and write to SQLite; only B sends
 *   a request to api.github.com").
 */
import type { ArchNode, Flow, FlowStep, FlowStepKind, FlowTransition } from '@codeatlas/shared';
import { choicesToReach, computeWalk, stepIndex, stepNumbering, transitionLabel, validNext, type Choices, type Walk } from './flowModel';

export type SideKey = 'a' | 'b';

export interface CompareSide {
  flow: Flow;
  walk: Walk;
  nodesById: Map<string, ArchNode>;
  /** what this path is, e.g. "Main path" or "Error scenario at step 5" */
  pathLabel: string;
  /** how the side is named in the summary sentence, e.g. "the error scenario" or "“Create a task”" */
  short: string;
}

export interface CompareStep {
  step: FlowStep;
  /** position on this path (1-based) */
  position: number;
  /** step number in its own flow ("Step 5", "Error branch of step 2") */
  number: string;
  /** transition that led to this step on this path (null for the first step) */
  via: FlowTransition | null;
  /** transition taken to the next step on this path (null at the end of the path) */
  taken: FlowTransition | null;
}

export type MatchKind = 'same-step' | 'same-node' | 'same-component';

export interface CompareRow {
  a: CompareStep | null;
  b: CompareStep | null;
  match: MatchKind | null;
  /** both sides present and they continue differently from here (in words), else null */
  split: { a: string; b: string } | null;
}

export type RowStatus = 'both' | 'only-a' | 'only-b';

export function rowStatus(row: CompareRow): RowStatus {
  return row.a && row.b ? 'both' : row.a ? 'only-a' : 'only-b';
}

export const MATCH_LABEL: Record<MatchKind, string> = {
  'same-step': 'Same step',
  'same-node': 'Same code',
  'same-component': 'Same component',
};

// ---------------------------------------------------------------------------
// Paths

/** An error transition a user can pick as "this flow's error scenario". */
export interface ErrorOption {
  fromId: string;
  toId: string;
  condition: string | null;
  /** "Step 5 · Check whether the input is valid — on error `!result.success` → Throw ValidationError" */
  label: string;
  /** the failing step is on the main path */
  onMainPath: boolean;
}

/** Error transitions reachable from the start, main-path departures first (by step number). */
export function errorOptions(flow: Flow): ErrorOption[] {
  const steps = stepIndex(flow);
  const numbers = stepNumbering(flow);
  const out: (ErrorOption & { order: number })[] = [];
  const seen = new Set<string>();
  for (const s of flow.steps) {
    if (s.isSubstep) continue;
    for (const t of validNext(s, steps)) {
      if (t.kind !== 'error') continue;
      const key = `${s.id}>${t.stepId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!choicesToReach(flow, s.id)) continue;
      const num = numbers.get(s.id);
      const target = steps.get(t.stepId);
      const cond = t.condition?.trim() || null;
      out.push({
        fromId: s.id,
        toId: t.stepId,
        condition: cond,
        onMainPath: Boolean(num?.main),
        label: `${num?.label ?? 'Step'} · ${s.title} — ${cond ? `on error \`${cond}\`` : 'on error'} → ${target?.title ?? t.stepId}`,
        order: (num?.main ? 0 : 100_000) + (num?.n ?? 9_999) * 10 + out.length / 1000,
      });
    }
  }
  return out.sort((x, y) => x.order - y.order).map(({ order: _order, ...o }) => o);
}

/**
 * The error scenario shown first: a failing check on the main path (a decision or validation step,
 * e.g. "input is invalid"), else the first main-path error, else the first one.
 */
export function defaultErrorOption(flow: Flow, options: ErrorOption[]): ErrorOption | null {
  const steps = stepIndex(flow);
  const check = (o: ErrorOption) => {
    const k = steps.get(o.fromId)?.kind;
    return k === 'decision' || k === 'validate';
  };
  return options.find((o) => o.onMainPath && check(o)) ?? options.find((o) => o.onMainPath) ?? options[0] ?? null;
}

/**
 * The path that takes the error transition `fromId -> toId` and then follows the error handling:
 * where the default walk would stop because only error transitions remain (an error step handing
 * over to a catch block or error handler), it keeps following the first error transition.
 * Null when the transition does not exist or cannot be reached from the start.
 */
export function errorScenarioWalk(flow: Flow, fromId: string, toId: string): Walk | null {
  const steps = stepIndex(flow);
  const from = steps.get(fromId);
  if (!from || !validNext(from, steps).some((t) => t.stepId === toId && t.kind === 'error')) return null;
  const base = choicesToReach(flow, fromId);
  if (!base) return null;
  let choices: Choices = { ...base, [fromId]: toId };
  for (let i = 0; i <= flow.steps.length; i++) {
    const w = computeWalk(flow, choices);
    const last = w.entries[w.entries.length - 1];
    if (!last || w.loopsBackTo) return w;
    const step = steps.get(last.stepId);
    const visited = new Set(w.entries.map((e) => e.stepId));
    const onward = step ? validNext(step, steps).find((t) => t.kind === 'error' && !visited.has(t.stepId)) : undefined;
    if (!onward || choices[last.stepId]) return w;
    choices = { ...choices, [last.stepId]: onward.stepId };
  }
  return computeWalk(flow, choices);
}

function pathOf(side: CompareSide): CompareStep[] {
  const steps = stepIndex(side.flow);
  const numbers = stepNumbering(side.flow);
  const out: CompareStep[] = [];
  side.walk.entries.forEach((e, i) => {
    const step = steps.get(e.stepId);
    if (!step) return;
    const next = side.walk.entries[i + 1];
    out.push({
      step,
      position: out.length + 1,
      number: numbers.get(step.id)?.label ?? 'Step',
      via: e.via,
      taken: next?.via ?? (i === side.walk.entries.length - 1 && side.walk.loopVia ? side.walk.loopVia : null),
    });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Alignment

function matchOf(a: CompareSide, b: CompareSide, x: FlowStep, y: FlowStep): { kind: MatchKind; score: number } | null {
  // two paths through ONE flow share exactly its steps; different steps of one flow never match
  if (a.flow.id === b.flow.id) return x.id === y.id ? { kind: 'same-step', score: 8 } : null;
  if (x.nodeId === y.nodeId) return { kind: 'same-node', score: x.kind === y.kind ? 6 : 3 };
  if (x.componentId && x.componentId === y.componentId && x.kind === y.kind) return { kind: 'same-component', score: 2 };
  return null;
}

function takenText(t: FlowTransition | null): string {
  if (!t) return 'the path ends here';
  if (t.kind === 'normal') return t.condition?.trim() ? `continues (${t.condition.trim()})` : 'continues to the next step';
  const label = transitionLabel(t);
  return label ? label.charAt(0).toLowerCase() + label.slice(1) : 'continues to the next step';
}

/** How a path leaves a step, for spotting splits: a normal continuation counts as one way whatever its label. */
function takenKey(t: FlowTransition | null): string {
  if (!t) return 'end';
  return t.kind === 'normal' ? 'normal' : `${t.kind}|${(t.condition ?? '').trim()}`;
}

/** Aligns the two paths in order (weighted LCS). Rows keep each path's own order. */
export function alignPaths(a: CompareSide, b: CompareSide): CompareRow[] {
  const pa = pathOf(a);
  const pb = pathOf(b);
  const n = pa.length;
  const m = pb.length;
  // dp[i][j] = best score aligning pa[i..] with pb[j..]
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const mt = matchOf(a, b, pa[i].step, pb[j].step);
      dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1], mt ? dp[i + 1][j + 1] + mt.score : -1);
    }
  }
  const rows: CompareRow[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m) {
      const mt = matchOf(a, b, pa[i].step, pb[j].step);
      if (mt && dp[i][j] === dp[i + 1][j + 1] + mt.score) {
        const x = pa[i];
        const y = pb[j];
        const split = takenKey(x.taken) !== takenKey(y.taken) ? { a: takenText(x.taken), b: takenText(y.taken) } : null;
        rows.push({ a: x, b: y, match: mt.kind, split });
        i++;
        j++;
        continue;
      }
      // a step only in A comes before a step only in B when both are possible
      if (dp[i][j] === dp[i + 1][j]) {
        rows.push({ a: pa[i++], b: null, match: null, split: null });
      } else {
        rows.push({ a: null, b: pb[j++], match: null, split: null });
      }
      continue;
    }
    if (i < n) rows.push({ a: pa[i++], b: null, match: null, split: null });
    else rows.push({ a: null, b: pb[j++], match: null, split: null });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Facts: data stores, external systems, branch conditions

export interface StoreUse {
  key: string;
  name: string;
  reads: number;
  writes: number;
  /** first top-level path step that touches it (for linking) */
  stepId: string;
}

/** An external system called on the path. */
export interface ExternalUse {
  key: string;
  name: string;
  calls: number;
  /** AI provider (worded "calls") or another external system (worded "sends a request to") */
  ai: boolean;
  stepId: string;
}

export interface PathCondition {
  kind: FlowTransition['kind'];
  /** condition as written in source, when known */
  condition: string | null;
  /** step the path leaves through this transition */
  stepId: string;
  stepTitle: string;
}

export interface SideFacts {
  stores: StoreUse[];
  externals: ExternalUse[];
  validates: boolean;
  handlesError: boolean;
  async: boolean;
  renders: boolean;
  /** conditions taken along the path (branch / error / loop / async transitions, and normal ones with a condition) */
  conditions: PathCondition[];
}

const STORE_KINDS = new Set(['datastore', 'cache', 'queue']);

function shortName(id: string): string {
  return id.replace(/^[a-z-]+:/, '');
}

/** Path steps plus every step inside them (substeps, recursively), each with the top-level step it belongs to. */
function stepsWithin(side: CompareSide): { step: FlowStep; top: string }[] {
  const steps = stepIndex(side.flow);
  const out: { step: FlowStep; top: string }[] = [];
  const seen = new Set<string>();
  const visit = (id: string, top: string, depth: number) => {
    const s = steps.get(id);
    if (!s || seen.has(id) || depth > 12) return;
    seen.add(id);
    out.push({ step: s, top });
    for (const c of s.substeps) visit(c, top, depth + 1);
  };
  for (const e of side.walk.entries) visit(e.stepId, e.stepId, 0);
  return out;
}

function externalName(step: FlowStep, node: ArchNode | undefined): string {
  if (node && (node.external || node.kind === 'external' || node.kind === 'ai-service')) return node.name;
  const m = /^Call (.+?) \(/.exec(step.title);
  return m ? m[1] : node?.name ?? shortName(step.nodeId);
}

export function sideFacts(side: CompareSide): SideFacts {
  const stores = new Map<string, StoreUse>();
  const externals = new Map<string, ExternalUse>();
  let validates = false;
  let handlesError = false;
  let async = false;
  let renders = false;
  for (const { step, top } of stepsWithin(side)) {
    const node = side.nodesById.get(step.nodeId);
    const kind: FlowStepKind = step.kind;
    if (kind === 'read' || kind === 'write') {
      const storeNode = node && STORE_KINDS.has(node.kind) ? node : side.nodesById.get(step.componentId ?? '') ?? node;
      const key = storeNode?.id ?? step.nodeId;
      const use = stores.get(key) ?? { key, name: storeNode?.name ?? shortName(key), reads: 0, writes: 0, stepId: top };
      if (kind === 'read') use.reads++;
      else use.writes++;
      stores.set(key, use);
    } else if (kind === 'external-call' || (kind === 'request' && node?.external)) {
      const name = externalName(step, node);
      const key = node?.external || node?.kind === 'ai-service' || node?.kind === 'external' ? node.id : `name:${name}`;
      const use = externals.get(key) ?? { key, name, calls: 0, ai: node?.kind === 'ai-service', stepId: top };
      use.calls++;
      externals.set(key, use);
    } else if (kind === 'validate') validates = true;
    else if (kind === 'error') handlesError = true;
    else if (kind === 'async-handoff') async = true;
    else if (kind === 'render') renders = true;
  }
  const steps = stepIndex(side.flow);
  const conditions: PathCondition[] = [];
  const addCondition = (t: FlowTransition, fromId: string) => {
    const condition = t.condition?.trim() || null;
    if (t.kind === 'normal' && !condition) return;
    conditions.push({ kind: t.kind, condition, stepId: fromId, stepTitle: steps.get(fromId)?.title ?? fromId });
  };
  for (const e of side.walk.entries) if (e.via && e.from) addCondition(e.via, e.from);
  if (side.walk.loopVia && side.walk.entries.length) addCondition(side.walk.loopVia, side.walk.entries[side.walk.entries.length - 1].stepId);
  // stores and external systems in the order the path first touches them
  return { stores: [...stores.values()], externals: [...externals.values()], validates, handlesError, async, renders, conditions };
}

export interface FactRow<T> {
  key: string;
  name: string;
  a: T | null;
  b: T | null;
}

function pairUp<T extends { key: string; name: string }>(xs: T[], ys: T[]): FactRow<T>[] {
  const keys = new Map<string, FactRow<T>>();
  for (const x of xs) keys.set(x.key, { key: x.key, name: x.name, a: x, b: null });
  for (const y of ys) {
    const r = keys.get(y.key);
    if (r) r.b = y;
    else keys.set(y.key, { key: y.key, name: y.name, a: null, b: y });
  }
  // A's order first, then what only B touches (in B's order)
  return [...keys.values()];
}

export interface ConditionRow {
  kind: FlowTransition['kind'];
  condition: string | null;
  /** the step each side leaves through it */
  a: PathCondition | null;
  b: PathCondition | null;
  in: 'both' | SideKey;
}

export interface Comparison {
  rows: CompareRow[];
  facts: { a: SideFacts; b: SideFacts };
  stores: FactRow<StoreUse>[];
  externals: FactRow<ExternalUse>[];
  conditions: ConditionRow[];
  counts: { shared: number; onlyA: number; onlyB: number; splits: number };
  summary: string;
}

export function compareSides(a: CompareSide, b: CompareSide): Comparison {
  const rows = alignPaths(a, b);
  const fa = sideFacts(a);
  const fb = sideFacts(b);
  const condKey = (c: PathCondition) => `${c.kind}|${c.condition ?? ''}`;
  const ca = new Map(fa.conditions.map((c) => [condKey(c), c]));
  const cb = new Map(fb.conditions.map((c) => [condKey(c), c]));
  const conditions: ConditionRow[] = [];
  for (const [k, c] of ca) {
    const other = cb.get(k) ?? null;
    conditions.push({ kind: c.kind, condition: c.condition, a: c, b: other, in: other ? 'both' : 'a' });
  }
  for (const [k, c] of cb) if (!ca.has(k)) conditions.push({ kind: c.kind, condition: c.condition, a: null, b: c, in: 'b' });
  const counts = {
    shared: rows.filter((r) => r.a && r.b).length,
    onlyA: rows.filter((r) => r.a && !r.b).length,
    onlyB: rows.filter((r) => !r.a && r.b).length,
    splits: rows.filter((r) => r.split).length,
  };
  const stores = pairUp(fa.stores, fb.stores);
  const externals = pairUp(fa.externals, fb.externals);
  return { rows, facts: { a: fa, b: fb }, stores, externals, conditions, counts, summary: summarize(a, b, fa, fb, counts) };
}

// ---------------------------------------------------------------------------
// Summary sentence

interface Activity {
  key: string;
  /** "validate input" (after "Both") */
  plural: string;
  /** "validates input" (after "only B") */
  singular: string;
  /** stores: merged into "read from and write to X" when both are in the same group */
  store?: { name: string; mode: 'read' | 'write' };
}

function activities(f: SideFacts): Activity[] {
  const out: Activity[] = [];
  if (f.validates) out.push({ key: 'validate', plural: 'validate input', singular: 'validates input' });
  for (const s of f.stores) {
    if (s.reads) out.push({ key: `read:${s.key}`, plural: `read from ${s.name}`, singular: `reads from ${s.name}`, store: { name: s.name, mode: 'read' } });
    if (s.writes) out.push({ key: `write:${s.key}`, plural: `write to ${s.name}`, singular: `writes to ${s.name}`, store: { name: s.name, mode: 'write' } });
  }
  for (const e of f.externals) {
    out.push(
      e.ai
        ? { key: `ext:${e.key}`, plural: `call ${e.name}`, singular: `calls ${e.name}` }
        : { key: `ext:${e.key}`, plural: `send a request to ${e.name}`, singular: `sends a request to ${e.name}` },
    );
  }
  if (f.async) out.push({ key: 'async', plural: 'hand work off asynchronously', singular: 'hands work off asynchronously' });
  if (f.renders) out.push({ key: 'render', plural: 'update what the user sees', singular: 'updates what the user sees' });
  if (f.handlesError) out.push({ key: 'error', plural: 'go through error handling', singular: 'goes through error handling' });
  return out;
}

/** Phrases of a group, with a read and a write of the same store merged. */
function phrases(group: Activity[], form: 'plural' | 'singular'): string[] {
  const out: string[] = [];
  const done = new Set<string>();
  for (const act of group) {
    if (done.has(act.key)) continue;
    done.add(act.key);
    if (act.store?.mode === 'read') {
      const write = group.find((g) => g.store?.mode === 'write' && g.store.name === act.store!.name && g.key === act.key.replace(/^read:/, 'write:'));
      if (write) {
        done.add(write.key);
        out.push(form === 'plural' ? `read from and write to ${act.store.name}` : `reads from and writes to ${act.store.name}`);
        continue;
      }
    }
    out.push(act[form]);
  }
  return out;
}

export function joinWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function summarize(a: CompareSide, b: CompareSide, fa: SideFacts, fb: SideFacts, counts: Comparison['counts']): string {
  const xa = activities(fa);
  const xb = activities(fb);
  const inB = new Set(xb.map((x) => x.key));
  const inA = new Set(xa.map((x) => x.key));
  const both = xa.filter((x) => inB.has(x.key));
  const onlyA = xa.filter((x) => !inB.has(x.key));
  const onlyB = xb.filter((x) => !inA.has(x.key));
  const parts: string[] = [];
  if (both.length) parts.push(`both ${joinWords(phrases(both, 'plural'))}`);
  if (onlyA.length) parts.push(`only ${a.short} ${joinWords(phrases(onlyA, 'singular'))}`);
  if (onlyB.length) parts.push(`only ${b.short} ${joinWords(phrases(onlyB, 'singular'))}`);
  const first = parts.length
    ? `${parts.join('; ')}.`
    : 'neither path validates input, touches a data store or calls an external system.';
  const steps = (n: number) => `${n} step${n === 1 ? '' : 's'}`;
  const second =
    counts.shared === 0
      ? `They share no steps (${steps(counts.onlyA)} in ${a.short}, ${steps(counts.onlyB)} in ${b.short}).`
      : `They share ${steps(counts.shared)}; ${steps(counts.onlyA)} ${counts.onlyA === 1 ? 'is' : 'are'} only in ${a.short} and ${steps(counts.onlyB)} only in ${b.short}.`;
  return `${first.charAt(0).toUpperCase()}${first.slice(1)} ${second}`;
}
