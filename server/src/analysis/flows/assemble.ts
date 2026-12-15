/**
 * Turning a finished StepGraph into a Flow: indexes, participants, purpose sentence,
 * evidence and status. Also the helper that records flow membership on nodes/edges.
 */
import type { ArchEdge, ArchNode, EntryPointKind, Evidence, Flow, FlowStep, FlowTransition, SourceRef } from '@codeatlas/shared';
import type { GraphContext } from './graph-context.js';
import { defaultTransition, type StepGraph } from './step-graph.js';

export { DEFAULT_WALK_ORDER, defaultTransition } from './step-graph.js';

export interface FlowMeta {
  id: string;
  name: string;
  technicalName: string;
  category: Flow['category'];
  trigger: { kind: EntryPointKind; description: string; ref?: SourceRef };
  entryPointId: string | null;
  actors: string[];
  preconditions: string[];
  /** extra evidence refs (handler definition, DAG definition, ...) */
  refs: SourceRef[];
  /** how the flow was built, shown as the flow's evidence rationale */
  rationale: string;
  /** any part of the walk relied on heuristic resolution */
  inferred: boolean;
}

export interface BuiltFlow {
  flow: Flow;
  /** dangling ends of the primary path (for splicing into other flows) */
  endIds: string[];
  /** ends of catch-block error paths (for splicing) */
  errorEndIds: string[];
}

/**
 * Main path of a flow: the default walk from the start step (normal, else branch, else async; never
 * error or loop). See the step numbering rule in step-graph.ts.
 */
export function primaryPath(flow: Pick<Flow, 'steps' | 'startStepId'>): FlowStep[] {
  const byId = new Map(flow.steps.map((s) => [s.id, s]));
  const out: FlowStep[] = [];
  const seen = new Set<string>();
  let cur = byId.get(flow.startStepId);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.push(cur);
    const n = defaultTransition(cur, (id) => byId.has(id));
    cur = n ? byId.get(n.stepId) : undefined;
  }
  return out;
}

export interface StepNumber {
  /** on the main path (default walk) */
  main: boolean;
  /** position on the main path; for other steps the main-path step they branch off (or sit inside) */
  n: number | null;
  /** "step 4", "error branch of step 4", "branch of step 2", "inside step 5" */
  label: string;
}

/**
 * Numbers and labels of all steps by the step numbering rule (step-graph.ts): main-path steps are
 * "step N"; a step only reachable off the main path is "<kind> branch of step N", where N is the
 * main-path step it departs from and <kind> is the transition that leaves the main path; substeps
 * are "inside step N" (or inside the branch step that holds them).
 */
export function stepNumbering(flow: Pick<Flow, 'steps' | 'startStepId'>): Map<string, StepNumber> {
  const out = new Map<string, StepNumber>();
  const main = primaryPath(flow);
  main.forEach((s, i) => out.set(s.id, { main: true, n: i + 1, label: `step ${i + 1}` }));
  const byId = new Map(flow.steps.map((s) => [s.id, s]));
  // breadth-first from the main path: the first departure decides the anchor and the kind
  const queue: { id: string; n: number; via: FlowTransition['kind'] }[] = [];
  for (const s of main) {
    for (const t of s.next) {
      if (!out.has(t.stepId) && byId.has(t.stepId) && !byId.get(t.stepId)!.isSubstep) queue.push({ id: t.stepId, n: out.get(s.id)!.n!, via: t.kind });
    }
  }
  while (queue.length) {
    const q = queue.shift()!;
    if (out.has(q.id)) continue;
    const kind = q.via === 'error' ? 'error branch' : q.via === 'async' ? 'async branch' : q.via === 'loop' ? 'loop' : 'branch';
    out.set(q.id, { main: false, n: q.n, label: `${kind} of step ${q.n}` });
    for (const t of byId.get(q.id)?.next ?? []) {
      if (!out.has(t.stepId) && byId.has(t.stepId) && !byId.get(t.stepId)!.isSubstep) queue.push({ id: t.stepId, n: q.n, via: q.via });
    }
  }
  const parentOf = new Map<string, string>();
  for (const s of flow.steps) for (const c of s.substeps) if (!parentOf.has(c)) parentOf.set(c, s.id);
  const labelOf = (id: string, depth = 0): StepNumber => {
    const hit = out.get(id);
    if (hit) return hit;
    const parent = parentOf.get(id);
    if (parent && depth < 20) {
      const p = labelOf(parent, depth + 1);
      const v: StepNumber = { main: false, n: p.n, label: p.main ? `inside step ${p.n}` : p.label.startsWith('inside') ? p.label : `inside the ${p.label}` };
      out.set(id, v);
      return v;
    }
    const v: StepNumber = { main: false, n: null, label: 'branch step' };
    out.set(id, v);
    return v;
  };
  for (const s of flow.steps) labelOf(s.id);
  return out;
}

/** Step counts as shown to users: main path and all top-level steps (including branches). */
export function stepCounts(flow: Pick<Flow, 'steps' | 'startStepId'>): { main: number; total: number } {
  return { main: primaryPath(flow).length, total: flow.steps.filter((s) => !s.isSubstep).length };
}

/** One plain-language sentence describing what the flow does, derived from its steps. */
export function composePurpose(triggerText: string, steps: FlowStep[], g: GraphContext): string {
  const phrases: string[] = [];
  const add = (p: string) => {
    if (p && !phrases.includes(p)) phrases.push(p);
  };
  for (const s of steps) {
    if (s.isSubstep) continue;
    const target = g.node(s.nodeId)?.name;
    switch (s.kind) {
      case 'validate':
        add('validates the input');
        break;
      case 'decision':
        if (s.next.some((t) => t.kind === 'error')) add(/valid/i.test(s.title) ? 'rejects invalid input' : 'handles error cases');
        break;
      case 'write':
        add(`writes to ${target ?? 'a data store'}`);
        break;
      case 'read':
        add(`reads from ${target ?? 'a data store'}`);
        break;
      case 'external-call':
        add(`calls ${target ?? 'an external service'}`);
        break;
      case 'async-handoff':
        add('hands work off asynchronously');
        break;
      case 'request':
        add(s.title.replace(/^Browser sends/, 'sends').replace(/^Send/, 'sends'));
        break;
      case 'render':
        add('updates what the user sees');
        break;
      case 'return': {
        const m = /^Respond (\d{3})/.exec(s.title);
        if (m) add(`responds ${m[1]}`);
        break;
      }
      default:
        break;
    }
    if (phrases.length >= 6) break;
  }
  const body = phrases.length ? `; it ${phrases.length > 1 ? phrases.slice(0, -1).join(', ') + ' and ' + phrases[phrases.length - 1] : phrases[0]}` : '';
  return `${triggerText}${body}. (Derived from static analysis of the source.)`;
}

export function assembleFlow(meta: FlowMeta, sg: StepGraph, g: GraphContext, primaryOrder?: string[]): BuiltFlow {
  const endIds = sg.tails.map((t) => t.id);
  const errorEndIds = [...sg.errorEnds];
  const steps = sg.finalize(primaryOrder);
  const startStepId = sg.startStepId ?? steps[0]?.id ?? '';
  const byId = new Map(steps.map((s) => [s.id, s]));
  const primary = primaryOrder ? primaryOrder.map((id) => byId.get(id)).filter((s): s is FlowStep => !!s) : primaryPath({ steps, startStepId });
  const participants: string[] = [];
  const componentIds: string[] = [];
  for (const s of steps) {
    for (const id of [s.fromNodeId, s.nodeId]) {
      if (id && g.known(id) && !participants.includes(id)) participants.push(id);
    }
    if (s.componentId && g.has(s.componentId) && !componentIds.includes(s.componentId)) componentIds.push(s.componentId);
  }
  const triggerRef = meta.trigger.ref;
  const evidence: Evidence = {
    status: meta.inferred ? 'inferred' : 'source-confirmed',
    method: meta.inferred ? 'heuristic' : 'deterministic',
    refs: [...(triggerRef ? [triggerRef] : []), ...meta.refs].slice(0, 10),
    rationale: meta.rationale,
  };
  const gaps = [...sg.gaps];
  const flow: Flow = {
    id: meta.id,
    name: meta.name,
    purpose: composePurpose(meta.trigger.description, primary, g),
    technicalName: meta.technicalName,
    category: meta.category,
    trigger: meta.trigger,
    entryPointId: meta.entryPointId,
    actors: meta.actors,
    preconditions: meta.preconditions,
    participants,
    componentIds,
    steps,
    startStepId,
    evidence,
    // 'partial' means an analysis gap (unresolved dispatch, missing source, unavailable branch).
    // The display bound ("Flow limited to the step limit ...") is reported in gaps but is not an analysis gap.
    status: gaps.some((g) => !g.startsWith('Flow limited to the step limit')) ? 'partial' : 'mapped',
    gaps,
    hasErrorPath: steps.some((s) => s.kind === 'error' || s.next.some((t) => t.kind === 'error')),
    hasAsync: steps.some((s) => s.kind === 'async-handoff' || s.next.some((t) => t.kind === 'async')),
  };
  return { flow, endIds, errorEndIds };
}

/**
 * Record flow membership on nodes (participants, components) and edges (step.edgeId).
 * Mutates the given nodes/edges; safe to call once after buildFlows.
 */
export function attachFlowsToGraph(nodes: ArchNode[], edges: ArchEdge[], flows: Flow[]): void {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const edgeById = new Map(edges.map((e) => [e.id, e]));
  for (const f of flows) {
    const ids = new Set([...f.participants, ...f.componentIds]);
    for (const id of ids) {
      const n = nodeById.get(id);
      if (n && !n.flows.includes(f.id)) n.flows.push(f.id);
    }
    for (const s of f.steps) {
      if (!s.edgeId) continue;
      const e = edgeById.get(s.edgeId);
      if (e && !e.flows.includes(f.id)) e.flows.push(f.id);
    }
  }
}
