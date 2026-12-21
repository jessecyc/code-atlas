/**
 * Mutable step graph used while a flow is assembled, plus the "cursor" that keeps track
 * of the dangling ends of the primary path (so the next primary step can be linked).
 */
import type { Evidence, FlowGap, FlowGapKind, FlowStep, FlowStepKind, FlowTransition, SourceRef } from '@codeatlas/shared';

export interface StepInit {
  title: string;
  description: string;
  kind: FlowStepKind;
  nodeId: string;
  componentId: string | null;
  fromNodeId?: string;
  edgeId?: string;
  ref?: SourceRef;
  inputs?: string;
  outputs?: string;
  stateChanges?: string;
  concepts?: string[];
  evidence: Evidence;
}

/**
 * Step numbering rule (UX-7) - one counter everywhere a step number or a step count is shown:
 * - the MAIN PATH is the default walk: from the start step follow the first `normal` transition, else
 *   the first `branch`, else the first `async`; `error` and `loop` transitions are never followed by
 *   default; the walk stops at a step already on it.
 * - FlowStep.index = 1-based position on the main path for main-path steps. Steps off it (other
 *   branches, error paths) are numbered after the main path in creation order and are shown as branch
 *   steps ("error branch of step 4"); substeps come last and are shown as "inside step N".
 * Implemented here (finalize), in assemble.ts (primaryPath, stepNumbering) and, identically, in
 * web/src/features/flow/flowModel.ts (defaultNext, stepNumbering); used by code annotations, the
 * overview ("Walks N steps on its main path"), the catalog and the Flow lab stepper.
 */
export const DEFAULT_WALK_ORDER: readonly FlowTransition['kind'][] = ['normal', 'branch', 'async'];

/** The transition the default walk takes from a step (never `error` or `loop`). */
export function defaultTransition(step: FlowStep, exists: (id: string) => boolean = () => true): FlowTransition | undefined {
  for (const kind of DEFAULT_WALK_ORDER) {
    const t = step.next.find((n) => n.kind === kind && exists(n.stepId));
    if (t) return t;
  }
  return undefined;
}

export interface Tail {
  id: string;
  kind: FlowTransition['kind'];
  condition?: string;
}

export class StepGraph {
  readonly steps: FlowStep[] = [];
  gaps: FlowGap[] = [];
  private readonly byId = new Map<string, FlowStep>();
  private seq = 0;
  /** dangling ends of the primary path */
  tails: Tail[] = [];
  /** last steps of error paths (catch blocks) that end without a response of their own */
  errorEnds: string[] = [];
  startStepId: string | null = null;
  /** the step of the project's error handler, shared by everything that ends there */
  errorHandlerStepId: string | null = null;

  get(id: string): FlowStep | undefined {
    return this.byId.get(id);
  }

  get size(): number {
    return this.steps.length;
  }

  /** create a step (not linked) */
  add(init: StepInit, isSubstep = false): FlowStep {
    const step: FlowStep = {
      id: `s${++this.seq}`,
      index: 0,
      title: init.title,
      description: init.description,
      kind: init.kind,
      nodeId: init.nodeId,
      componentId: init.componentId,
      next: [],
      substeps: [],
      isSubstep,
      concepts: init.concepts ?? [],
      evidence: init.evidence,
    };
    if (init.fromNodeId && init.fromNodeId !== init.nodeId) step.fromNodeId = init.fromNodeId;
    if (init.edgeId) step.edgeId = init.edgeId;
    if (init.ref) step.ref = init.ref;
    if (init.inputs) step.inputs = init.inputs;
    if (init.outputs) step.outputs = init.outputs;
    if (init.stateChanges) step.stateChanges = init.stateChanges;
    this.steps.push(step);
    this.byId.set(step.id, step);
    if (!this.startStepId && !isSubstep) this.startStepId = step.id;
    return step;
  }

  link(fromId: string, toId: string, kind: FlowTransition['kind'] = 'normal', condition?: string): void {
    const from = this.byId.get(fromId);
    if (!from || (fromId === toId && kind !== 'loop')) return;
    if (from.next.some((t) => t.stepId === toId && t.kind === kind)) return;
    const t: FlowTransition = { stepId: toId, kind };
    if (condition) t.condition = condition;
    from.next.push(t);
  }

  /** add a step on the primary path, linking every dangling end to it */
  primary(init: StepInit): FlowStep {
    const step = this.add(init);
    for (const t of this.tails) this.link(t.id, step.id, t.kind, t.condition);
    this.tails = [{ id: step.id, kind: 'normal' }];
    return step;
  }

  /** add a step inside an expandable parent step (chained after the previous substep) */
  substep(parentId: string, init: StepInit): FlowStep {
    const parent = this.byId.get(parentId);
    const step = this.add(init, true);
    if (parent) {
      const prev = parent.substeps.length ? parent.substeps[parent.substeps.length - 1] : null;
      parent.substeps.push(step.id);
      if (prev) this.link(prev, step.id, 'normal');
    }
    return step;
  }

  /** a step reachable only through a non-normal transition from `fromId` */
  alternative(fromId: string, init: StepInit, kind: FlowTransition['kind'], condition?: string): FlowStep {
    const from = this.byId.get(fromId);
    const step = this.add(init, from?.isSubstep ?? false);
    this.link(fromId, step.id, kind, condition);
    return step;
  }

  /**
   * Copy steps of another graph into this one with fresh ids; returns old id -> new id.
   * Transitions and substep lists are remapped; references outside the copied set are dropped.
   */
  copyIn(steps: FlowStep[], mutate?: (copy: FlowStep, original: FlowStep) => void): Map<string, string> {
    const map = new Map<string, string>();
    const copies: [FlowStep, FlowStep][] = [];
    for (const s of steps) {
      const c: FlowStep = { ...s, id: `s${++this.seq}`, next: [], substeps: [], concepts: [...s.concepts], evidence: { ...s.evidence, refs: [...s.evidence.refs] } };
      map.set(s.id, c.id);
      copies.push([c, s]);
      this.steps.push(c);
      this.byId.set(c.id, c);
    }
    for (const [c, s] of copies) {
      c.next = s.next.filter((t) => map.has(t.stepId)).map((t) => ({ ...t, stepId: map.get(t.stepId)! }));
      c.substeps = s.substeps.filter((id) => map.has(id)).map((id) => map.get(id)!);
      if (mutate) mutate(c, s);
    }
    return map;
  }

  gap(kind: FlowGapKind, text: string, ref?: SourceRef): void {
    if (!this.gaps.some((g) => g.text === text)) this.gaps.push({ kind, text, ...(ref ? { ref } : {}) });
  }

  /**
   * Assign display indexes by the step numbering rule above: the main path (default walk from the
   * start) first, then the other top-level steps (in `primaryOrder` when given, else creation order),
   * then substeps. Returns the steps in index order.
   */
  finalize(primaryOrder?: string[]): FlowStep[] {
    const order: FlowStep[] = [];
    const seen = new Set<string>();
    let cur = this.startStepId ? this.byId.get(this.startStepId) : undefined;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      order.push(cur);
      const n = defaultTransition(cur, (id) => this.byId.has(id));
      cur = n ? this.byId.get(n.stepId) : undefined;
    }
    for (const id of primaryOrder ?? []) {
      const s = this.byId.get(id);
      if (s && !s.isSubstep && !seen.has(id)) {
        seen.add(id);
        order.push(s);
      }
    }
    for (const pass of [false, true]) {
      for (const s of this.steps) {
        if (seen.has(s.id) || s.isSubstep !== pass) continue;
        seen.add(s.id);
        order.push(s);
      }
    }
    order.forEach((s, i) => (s.index = i + 1));
    return order;
  }
}
