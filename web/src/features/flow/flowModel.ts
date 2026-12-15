/**
 * Pure flow-walk helpers for the Flow lab (BRD FR-09). No React, unit-tested.
 *
 * A flow is a branching graph of steps. The stepper walks ONE path through it:
 * from `startStepId`, following the user's branch choices (or the default),
 * stopping at the end of the path or when a transition loops back to a step that
 * was already visited (loops are shown, never followed forever).
 *
 * Step numbering rule (UX-7), identical to the server (server/src/analysis/flows/step-graph.ts and
 * assemble.ts) so that a step has one number everywhere (code annotations, overview, catalog, stepper):
 * - the MAIN PATH is the default walk: follow the first `normal` transition, else the first `branch`,
 *   else the first `async`; `error` and `loop` transitions are never followed by default (CONF-2);
 * - a main-path step is "Step N" (N = its position on the main path = FlowStep.index);
 * - a step off the main path is a branch step: "error branch of step N" / "branch of step N", where N is
 *   the main-path step it departs from; substeps are "inside step N".
 */
import type { Flow, FlowStep, FlowTransition } from '@codeatlas/shared';

/** decision step id -> chosen next step id */
export type Choices = Record<string, string>;

export interface WalkEntry {
  stepId: string;
  /** transition used to arrive at this step (null for the first step) */
  via: FlowTransition | null;
  /** previous step on the walk */
  from: string | null;
}

export interface Walk {
  entries: WalkEntry[];
  /** set when the last step's chosen transition points back to an earlier step */
  loopsBackTo: string | null;
  /** the transition that loops back (for labelling) */
  loopVia: FlowTransition | null;
}

/** transitions the default walk may take, in order of preference (never error or loop) */
const DEFAULT_KINDS: FlowTransition['kind'][] = ['normal', 'branch', 'async'];
/** all transitions, in order of preference, for reaching a step the user asked for */
const KIND_PREFERENCE: FlowTransition['kind'][] = ['normal', 'branch', 'async', 'error', 'loop'];

export function stepIndex(flow: Flow): Map<string, FlowStep> {
  return new Map(flow.steps.map((s) => [s.id, s]));
}

/** Outgoing transitions whose target exists in the flow. */
export function validNext(step: FlowStep, steps: Map<string, FlowStep>): FlowTransition[] {
  return step.next.filter((t) => steps.has(t.stepId));
}

/** True when the step offers more than one distinct continuation. */
export function isDecision(step: FlowStep, steps: Map<string, FlowStep>): boolean {
  return new Set(validNext(step, steps).map((t) => t.stepId)).size > 1;
}

/**
 * The transition taken when the user has not chosen: normal > branch > async. Error and loop
 * transitions are never followed by default: the walk ends there and they are offered as choices.
 */
export function defaultNext(step: FlowStep, steps: Map<string, FlowStep>): FlowTransition | null {
  const next = validNext(step, steps);
  for (const kind of DEFAULT_KINDS) {
    const t = next.find((n) => n.kind === kind);
    if (t) return t;
  }
  return null;
}

export function chosenNext(step: FlowStep, steps: Map<string, FlowStep>, choices: Choices): FlowTransition | null {
  const chosen = choices[step.id];
  if (chosen) {
    const t = validNext(step, steps).find((n) => n.stepId === chosen);
    if (t) return t;
  }
  return defaultNext(step, steps);
}

export function computeWalk(flow: Flow, choices: Choices = {}): Walk {
  const steps = stepIndex(flow);
  const entries: WalkEntry[] = [];
  const seen = new Set<string>();
  let cur = steps.get(flow.startStepId) ?? flow.steps.find((s) => !s.isSubstep) ?? null;
  let via: FlowTransition | null = null;
  let from: string | null = null;
  let loopsBackTo: string | null = null;
  let loopVia: FlowTransition | null = null;
  const limit = flow.steps.length + 1;
  while (cur && entries.length < limit) {
    entries.push({ stepId: cur.id, via, from });
    seen.add(cur.id);
    const t = chosenNext(cur, steps, choices);
    if (!t) {
      // a loop back is not followed by default, but the end of the path says where it would go
      const back = validNext(cur, steps).find((n) => n.kind === 'loop' && seen.has(n.stepId));
      if (back) {
        loopsBackTo = back.stepId;
        loopVia = back;
      }
      break;
    }
    if (seen.has(t.stepId)) {
      loopsBackTo = t.stepId;
      loopVia = t;
      break;
    }
    from = cur.id;
    via = t;
    cur = steps.get(t.stepId) ?? null;
  }
  return { entries, loopsBackTo, loopVia };
}

export interface StepNumber {
  /** on the main path (the default walk) */
  main: boolean;
  /** position on the main path; for other steps the main-path step they branch off (or sit inside) */
  n: number | null;
  /** "Step 4", "Error branch of step 4", "Branch of step 2", "Inside step 5" */
  label: string;
}

/** The main path: the default walk without any choices. */
export function mainPath(flow: Flow): string[] {
  return computeWalk(flow, {}).entries.map((e) => e.stepId);
}

/** Numbers and labels of all steps by the step numbering rule (see the header comment). */
export function stepNumbering(flow: Flow): Map<string, StepNumber> {
  const out = new Map<string, StepNumber>();
  const steps = stepIndex(flow);
  mainPath(flow).forEach((id, i) => out.set(id, { main: true, n: i + 1, label: `Step ${i + 1}` }));
  const queue: { id: string; n: number; via: FlowTransition['kind'] }[] = [];
  const top = (id: string) => steps.has(id) && !steps.get(id)!.isSubstep;
  for (const [id, num] of [...out]) {
    for (const t of steps.get(id)?.next ?? []) if (!out.has(t.stepId) && top(t.stepId)) queue.push({ id: t.stepId, n: num.n!, via: t.kind });
  }
  while (queue.length) {
    const q = queue.shift()!;
    if (out.has(q.id)) continue;
    const kind = q.via === 'error' ? 'Error branch' : q.via === 'async' ? 'Async branch' : q.via === 'loop' ? 'Loop' : 'Branch';
    out.set(q.id, { main: false, n: q.n, label: `${kind} of step ${q.n}` });
    for (const t of steps.get(q.id)?.next ?? []) if (!out.has(t.stepId) && top(t.stepId)) queue.push({ id: t.stepId, n: q.n, via: q.via });
  }
  const parentOf = new Map<string, string>();
  for (const s of flow.steps) for (const c of s.substeps) if (!parentOf.has(c)) parentOf.set(c, s.id);
  const labelOf = (id: string, depth = 0): StepNumber => {
    const hit = out.get(id);
    if (hit) return hit;
    const parent = parentOf.get(id);
    let v: StepNumber = { main: false, n: null, label: 'Branch step' };
    if (parent && depth < 20) {
      const p = labelOf(parent, depth + 1);
      v = { main: false, n: p.n, label: p.main ? `Inside step ${p.n}` : p.label.startsWith('Inside') ? p.label : `Inside the ${p.label.charAt(0).toLowerCase()}${p.label.slice(1)}` };
    }
    out.set(id, v);
    return v;
  };
  for (const s of flow.steps) labelOf(s.id);
  return out;
}

/** "12 steps" on the main path and the count including branches (top-level steps), for headers and lists. */
export function stepCountText(main: number, total: number): string {
  return `${main} step${main === 1 ? '' : 's'} on the main path${total > main ? ` (${total} including branches)` : ''}`;
}

/** Parent step whose `substeps` contains the given id (for anchoring substeps on the walk). */
export function parentOfSubstep(flow: Flow, stepId: string): FlowStep | null {
  return flow.steps.find((s) => s.substeps.includes(stepId)) ?? null;
}

/**
 * Choices that make the walk pass through `target` (breadth-first, so the shortest route wins).
 * Returns null when the step is unreachable from the start.
 */
export function choicesToReach(flow: Flow, target: string, base: Choices = {}): Choices | null {
  const steps = stepIndex(flow);
  const start = flow.startStepId;
  if (!steps.has(target) || !steps.has(start)) return null;
  if (target === start) return { ...base };
  const parent = new Map<string, string>();
  const queue: string[] = [start];
  const seen = new Set<string>([start]);
  while (queue.length) {
    const id = queue.shift()!;
    const step = steps.get(id)!;
    const ordered = [...validNext(step, steps)].sort((a, b) => KIND_PREFERENCE.indexOf(a.kind) - KIND_PREFERENCE.indexOf(b.kind));
    for (const t of ordered) {
      if (seen.has(t.stepId)) continue;
      seen.add(t.stepId);
      parent.set(t.stepId, id);
      if (t.stepId === target) {
        const out: Choices = { ...base };
        let child = target;
        while (child !== start) {
          const p = parent.get(child)!;
          out[p] = child;
          child = p;
        }
        return out;
      }
      queue.push(t.stepId);
    }
  }
  return null;
}

/** Human label for a transition (always textual; the UI adds icons and line styles). */
export function transitionLabel(t: FlowTransition): string {
  const cond = t.condition?.trim();
  switch (t.kind) {
    case 'error':
      return cond ? `On error: ${cond}` : 'On error';
    case 'async':
      return cond ? `Async: ${cond}` : 'Async hand-off';
    case 'loop':
      return cond ? `Loop: ${cond}` : 'Loops back';
    case 'branch':
      return cond ? `If ${cond}` : 'Alternative branch';
    default:
      return cond ?? '';
  }
}

export type CatalogGroupKey = 'user-action' | 'api' | 'cli' | 'jobs' | 'event' | 'startup' | 'test' | 'other';

export const CATALOG_GROUPS: { key: CatalogGroupKey; label: string }[] = [
  { key: 'user-action', label: 'User actions' },
  { key: 'api', label: 'API' },
  { key: 'cli', label: 'Command line' },
  { key: 'jobs', label: 'Jobs & pipelines' },
  { key: 'event', label: 'Events' },
  { key: 'startup', label: 'Startup' },
  { key: 'test', label: 'Tests' },
  { key: 'other', label: 'Other' },
];

export function catalogGroup(category: Flow['category']): CatalogGroupKey {
  switch (category) {
    case 'job':
    case 'pipeline':
      return 'jobs';
    case 'user-action':
    case 'api':
    case 'cli':
    case 'event':
    case 'startup':
    case 'test':
      return category;
    default:
      return 'other';
  }
}

/** Lane id for the sequence view: the component performing the step (or its node). */
export function laneOf(step: FlowStep): string {
  return step.componentId ?? step.nodeId;
}

/** Lanes in order of first appearance along the walk. */
export function lanesForWalk(flow: Flow, walk: Walk): string[] {
  const steps = stepIndex(flow);
  const lanes: string[] = [];
  for (const e of walk.entries) {
    const s = steps.get(e.stepId);
    if (!s) continue;
    const lane = laneOf(s);
    if (!lanes.includes(lane)) lanes.push(lane);
  }
  return lanes;
}

/** Steps (main path only, not substeps) that the current walk does not visit. */
export function stepsOffWalk(flow: Flow, walk: Walk): FlowStep[] {
  const on = new Set(walk.entries.map((e) => e.stepId));
  return flow.steps.filter((s) => !s.isSubstep && !on.has(s.id)).sort((a, b) => a.index - b.index);
}
