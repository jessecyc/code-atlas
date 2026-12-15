/**
 * Practice check generation (FR-14). Deterministic: ids are content hashes, option order
 * comes from seeded shuffles, so the same revision always yields the same checks.
 * Answers stay on the server; toPublicCheck() strips them.
 */
import type {
  AnalysisBundle,
  ArchEdge,
  ArchNode,
  Concept,
  ConceptCheck,
  ConceptInstance,
  EntryPoint,
  Flow,
  FlowStep,
  FlowStepKind,
  FlowTransition,
  PracticeCheck,
} from '@codeatlas/shared';
import type { KnowledgeContext } from '../explain/types.js';
import type { InternalCheck } from './types.js';
import {
  componentOf,
  componentsOf,
  lookups,
  primaryPath,
  projectSubjectId,
  rankFlows,
  refLabel,
  repNode,
  rangeLabel,
  safeConcept,
  sentence,
  sourceExcerpt,
  extraDescription,
  seededShuffle,
  shortHash,
  systemNode,
  truncate,
  unique,
  uniqueRefs,
  unitsOf,
  type Lookups,
} from './util.js';

const LIMITS = {
  identify: 12,
  flows: 12,
  locatePerFlow: 2,
  predictPerFlow: 2,
  edgeLocate: 6,
  selfExplainFlows: 8,
  conceptChecksPerConcept: 4,
  orderMax: 7,
  orderMin: 4,
};

const checkCache = new WeakMap<AnalysisBundle, Map<string, InternalCheck[]>>();

/** All checks for the revision (stable ids), optionally filtered by subject (concept/node/flow id). */
export function generateChecks(ctx: KnowledgeContext, subject?: string): InternalCheck[] {
  const key = `${ctx.projectId}|${ctx.ai ? 'ai' : 'offline'}`;
  let perBundle = checkCache.get(ctx.bundle);
  if (!perBundle) {
    perBundle = new Map();
    checkCache.set(ctx.bundle, perBundle);
  }
  let all = perBundle.get(key);
  if (!all) {
    all = buildAllChecks(ctx);
    perBundle.set(key, all);
  }
  if (!subject) return all.slice();
  const projectSubject = subject.startsWith('project:') ? subject : projectSubjectId(ctx.projectId, subject);
  const matched = all.filter(
    (c) =>
      c.subjectId === subject ||
      c.subjectId === projectSubject ||
      c.conceptId === subject ||
      c.flowId === subject ||
      c.nodeId === subject,
  );
  // A concept card can always offer its curated checks, even without a project instance.
  if (subject.startsWith('concept:') && !matched.some((c) => c.kind === 'multiple-choice')) {
    const concept = safeConcept(subject);
    if (concept) matched.push(...curatedChecks(concept, null));
  }
  return matched;
}

/** Client-visible check: answer, explanation, option feedback, evidence and subject removed. */
export function toPublicCheck(check: InternalCheck): PracticeCheck {
  const out: PracticeCheck = {
    id: check.id,
    kind: check.kind,
    prompt: check.prompt,
    hints: check.hints.slice(),
    evaluation: check.evaluation,
    depth: check.depth,
  };
  if (check.options) out.options = check.options.slice();
  if (check.items) out.items = check.items.map((i) => ({ id: i.id, label: i.label }));
  if (check.rubric) out.rubric = check.rubric.slice();
  if (check.conceptId) out.conceptId = check.conceptId;
  if (check.nodeId) out.nodeId = check.nodeId;
  if (check.flowId) out.flowId = check.flowId;
  return out;
}

// ---------------------------------------------------------------------------

function buildAllChecks(ctx: KnowledgeContext): InternalCheck[] {
  const lk = lookups(ctx.bundle);
  const out: InternalCheck[] = [];
  out.push(...identifyChecks(ctx, lk));
  const flows = rankFlows(ctx.bundle).slice(0, LIMITS.flows);
  for (const flow of flows) {
    const primary = primaryPath(flow);
    const order = orderCheck(ctx, flow, primary);
    if (order) out.push(order);
    out.push(...predictChecks(ctx, flow, primary));
    out.push(...flowLocateChecks(ctx, lk, flow));
  }
  out.push(...edgeLocateChecks(ctx, lk, out));
  for (const flow of flows.slice(0, LIMITS.selfExplainFlows)) {
    const s = flowSelfExplain(ctx, flow);
    if (s) out.push(s);
  }
  const sys = systemSelfExplain(ctx);
  if (sys) out.push(sys);
  out.push(...conceptChecks(ctx));
  const seen = new Set<string>();
  return out.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}

function clean(text: string | null | undefined, max = 120): string {
  return truncate((text ?? '').replace(/[`"]/g, "'"), max);
}

// ---------------------------------------------------------------------------
// identify-component
// ---------------------------------------------------------------------------

const LAYER_ROLE: Record<ArchNode['layer'], string> = {
  actor: 'is an actor outside the code',
  interface: 'handles a different part of the interface',
  application: 'holds other application logic',
  domain: 'holds domain logic',
  data: 'only stores or reads data',
  ai: 'wraps AI/model calls',
  infrastructure: 'provides infrastructure',
  external: 'is an external system',
  crosscutting: 'is a cross-cutting concern (such as logging, configuration or auth)',
  test: 'contains tests',
  tooling: 'contains build or tooling code',
};

function entryLabel(ep: EntryPoint): string {
  if (ep.method && ep.route) return ep.method.includes(' ') ? ep.method : `${ep.method.toUpperCase()} ${ep.route}`;
  if (ep.method) return ep.method;
  if (ep.route) return ep.route;
  return ep.name;
}

function identifyPrompt(ep: EntryPoint, label: string): string {
  switch (ep.kind) {
    case 'http-route':
      return `Which component handles ${clean(label)}?`;
    case 'cli':
      return `Which component implements the command "${clean(label)}"?`;
    case 'job':
      return `Which component runs the job "${clean(label)}"?`;
    case 'ui-event':
      return `Which component handles the UI event "${clean(label)}"?`;
    case 'event-consumer':
      return `Which component consumes the event "${clean(label)}"?`;
    default:
      return `Which component contains the entry point "${clean(label)}"?`;
  }
}

function epRank(ep: EntryPoint): number {
  const kind = ep.kind === 'http-route' || ep.kind === 'ui-event' ? 0 : ep.kind === 'cli' || ep.kind === 'job' ? 1 : 2;
  return (ep.significant ? 0 : 10) + kind;
}

function optionLabels(nodes: ArchNode[]): string[] {
  const counts = new Map<string, number>();
  for (const n of nodes) counts.set(n.name, (counts.get(n.name) ?? 0) + 1);
  return nodes.map((n) => ((counts.get(n.name) ?? 0) > 1 ? `${n.name} (${n.id.replace(/^comp:/, '')})` : n.name));
}

function identifyChecks(ctx: KnowledgeContext, lk: Lookups): InternalCheck[] {
  const comps = componentsOf(ctx.bundle);
  if (comps.length < 2) return [];
  // most important flows first, so the one check per answer goes to the main entry point
  const flowRank = new Map(rankFlows(ctx.bundle).map((f, i) => [f.id, i]));
  const fRank = (ep: EntryPoint) => (ep.flowId && flowRank.has(ep.flowId) ? flowRank.get(ep.flowId)! : Number.MAX_SAFE_INTEGER);
  const eps = ctx.bundle.entryPoints
    .filter((ep) => ep.kind !== 'test' && ep.kind !== 'library-export' && ep.ref?.path)
    .sort((a, b) => epRank(a) - epRank(b) || fRank(a) - fRank(b) || a.id.localeCompare(b.id));
  const out: InternalCheck[] = [];
  const seenLabels = new Set<string>();
  // one identify check per answer: "which component handles X?" asked for four routes of the same
  // component has the same answer every time and measures nothing after the first one
  const seenAnswers = new Set<string>();
  for (const ep of eps) {
    if (out.length >= LIMITS.identify) break;
    const label = entryLabel(ep);
    if (seenLabels.has(label)) continue;
    const correct = componentOf(lk, ep.nodeId, ep.ref.path);
    if (!correct || correct.level !== 'A2' || correct.external) continue;
    if (seenAnswers.has(correct.id)) continue;
    seenLabels.add(label);
    seenAnswers.add(correct.id);
    const flow = ep.flowId ? lk.flowById.get(ep.flowId) : undefined;
    const inFlow = new Set(flow?.componentIds ?? []);
    const others = comps.filter((c) => c.id !== correct.id);
    const seed = `identify|${ep.id}|${correct.id}`;
    const distractors = [
      ...seededShuffle(others.filter((c) => inFlow.has(c.id)), `${seed}|1`),
      ...seededShuffle(others.filter((c) => !inFlow.has(c.id) && c.parentId === correct.parentId), `${seed}|2`),
      ...seededShuffle(others.filter((c) => !inFlow.has(c.id) && c.parentId !== correct.parentId), `${seed}|3`),
    ].slice(0, 3);
    const ordered = seededShuffle([correct, ...distractors], seed);
    const labels = optionLabels(ordered);
    const answerIndex = ordered.findIndex((n) => n.id === correct.id);
    const where = refLabel(ep.ref);
    const optionFeedback: Record<number, string> = {};
    ordered.forEach((n, i) => {
      if (i === answerIndex) return;
      const step = flow?.steps.find((s) => s.componentId === n.id);
      optionFeedback[i] = step
        ? `${labels[i]} takes part in this flow (step "${clean(step.title, 80)}"), but it does not register the entry point; the route is registered in ${where}.`
        : `${labels[i]} ${LAYER_ROLE[n.layer] ?? 'is a different component'}; the entry point is registered in ${where}.`;
    });
    const id = `chk:identify:${shortHash(`${seed}|${labels.join('|')}`)}`;
    out.push({
      id,
      kind: 'identify-component',
      prompt: identifyPrompt(ep, label),
      options: labels,
      hints: [
        ep.kind === 'http-route'
          ? 'Find where the route is registered (the call that attaches its handler, for example app.post, router.get or a route decorator), then check which component contains that file.'
          : 'Find where this entry point is declared, then check which component contains that file.',
        flow ? `Open "${clean(flow.name, 80)}" in the Flow lab and look at its first step.` : 'Use search to look up the entry point name.',
      ],
      flowId: flow?.id,
      evaluation: 'deterministic',
      depth: 1,
      answer: { optionIndex: answerIndex },
      explanation: `${label} is registered in ${where}, which belongs to the ${correct.name} component${correct.summary ? ` (${truncate(correct.summary, 160)})` : ''}.`,
      optionFeedback,
      evidence: uniqueRefs([ep.ref, ...correct.evidence.refs.slice(0, 2)]),
      subjectId: projectSubjectId(ctx.projectId, flow?.id ?? ep.id),
      extra: { evidenceOnIncorrect: [ep.ref] },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// order-steps
// ---------------------------------------------------------------------------

/** Only facts read from the source become graded answers; inferred steps are never an answer key. */
function confirmed(step: FlowStep | undefined): boolean {
  return Boolean(step) && step!.evidence?.status === 'source-confirmed';
}

function orderCheck(ctx: KnowledgeContext, flow: Flow, primaryAll: FlowStep[]): InternalCheck | null {
  // the relative order of source-confirmed steps is a fact; inferred steps are left out
  const primary = primaryAll.filter(confirmed);
  if (primary.length < LIMITS.orderMin) return null;
  const steps = primary.slice(0, LIMITS.orderMax);
  const truncated = primary.length > LIMITS.orderMax;
  const partial = primary.length < primaryAll.length;
  const key = `order|${flow.id}|${steps.map((s) => s.id).join(',')}`;
  const items = steps.map((s) => ({ id: `it-${shortHash(`${key}|${s.id}`, 8)}`, label: clean(s.title, 140) }));
  let shuffled = seededShuffle(items, key);
  if (shuffled.every((it, i) => it.id === items[i].id)) shuffled = [...shuffled.slice(1), shuffled[0]];
  return {
    id: `chk:order:${shortHash(`${key}|${items.map((i) => i.label).join('|')}`)}`,
    kind: 'order-steps',
    prompt: partial
      ? `Put these steps of "${clean(flow.name, 100)}" in the order they happen (steps the analysis only inferred are left out).`
      : `Put the steps of "${clean(flow.name, 100)}" in the order they happen${truncated ? ` (the first ${steps.length} steps)` : ''}.`,
    items: shuffled,
    hints: ['Start from the trigger: what starts this flow?', `The first step is "${items[0].label}".`],
    flowId: flow.id,
    evaluation: 'deterministic',
    depth: 1,
    answer: { order: items.map((i) => i.id) },
    explanation: `The ${partial ? 'source-confirmed steps' : truncated ? `first ${steps.length} steps` : 'steps'} of "${flow.name}" in order: ${steps
      .map((s, i) => `${i + 1}. ${clean(s.title, 120)}${s.ref ? ` (${refLabel(s.ref)})` : ''}`)
      .join('; ')}.`,
    evidence: uniqueRefs(steps.map((s) => s.ref)),
    subjectId: projectSubjectId(ctx.projectId, flow.id),
    extra: { evidenceOnIncorrect: uniqueRefs([steps[0].ref]) },
  };
}

// ---------------------------------------------------------------------------
// predict
// ---------------------------------------------------------------------------

/** Steps that are decision points written in the code (an if / guard / validation result). */
const DECISION_KINDS: FlowStepKind[] = ['decision', 'validate'];
/** try/catch hand-offs: "an error is raised in the try block" is not a condition written in the code */
const TRY_CATCH_RE = /raised in the try block|\bcatch block\b/i;

/**
 * A predict check needs a real decision: a decision/validate step whose branch or error transition
 * carries the condition from the source. Try/catch error edges (anchored on whatever step ran last
 * in the try block, e.g. "Respond 201 Created") and other error hand-offs are not decisions, so a
 * prompt claiming that step "checks a condition" would be false.
 */
function isRealDecision(step: FlowStep, t: FlowTransition, target: FlowStep): boolean {
  if (!DECISION_KINDS.includes(step.kind)) return false;
  if ((t.kind !== 'branch' && t.kind !== 'error') || !t.condition?.trim()) return false;
  if (TRY_CATCH_RE.test(t.condition) || TRY_CATCH_RE.test(target.title)) return false;
  return confirmed(step) && confirmed(target);
}

function predictChecks(ctx: KnowledgeContext, flow: Flow, primary: FlowStep[]): InternalCheck[] {
  const byId = new Map(flow.steps.map((s) => [s.id, s]));
  const candidates: { step: FlowStep; t: FlowTransition; target: FlowStep }[] = [];
  for (const step of flow.steps) {
    if (step.isSubstep) continue;
    for (const t of step.next) {
      const target = byId.get(t.stepId);
      if (target && target.id !== step.id && isRealDecision(step, t, target)) candidates.push({ step, t, target });
    }
  }
  candidates.sort((a, b) => Number(a.t.kind !== 'error') - Number(b.t.kind !== 'error') || a.step.index - b.step.index);
  const pool = [...primary, ...flow.steps.filter((s) => !s.isSubstep && !primary.includes(s))];
  const out: InternalCheck[] = [];
  for (const { step, t, target } of candidates) {
    if (out.length >= LIMITS.predictPerFlow) break;
    const normal = step.next.find((n) => n.kind === 'normal');
    const normalStep = normal ? byId.get(normal.stepId) : undefined;
    const seed = `predict|${flow.id}|${step.id}|${t.stepId}|${t.condition}`;
    const titles = new Set<string>([clean(target.title, 140)]);
    const distractors: FlowStep[] = [];
    const take = (s: FlowStep | undefined) => {
      if (!s || s.id === step.id || s.id === target.id || distractors.length >= 3) return;
      const lbl = clean(s.title, 140);
      if (titles.has(lbl)) return;
      titles.add(lbl);
      distractors.push(s);
    };
    take(normalStep);
    for (const s of seededShuffle(pool, seed)) take(s);
    if (distractors.length < 1) continue;
    const ordered = seededShuffle([target, ...distractors], seed);
    const labels = ordered.map((s) => clean(s.title, 140));
    const answerIndex = ordered.findIndex((s) => s.id === target.id);
    const cond = clean(t.condition, 120);
    const optionFeedback: Record<number, string> = {};
    ordered.forEach((s, i) => {
      if (i === answerIndex) return;
      optionFeedback[i] =
        normalStep && s.id === normalStep.id
          ? `That is what happens when the condition is false: the flow continues normally to "${labels[i]}".`
          : `"${labels[i]}" is a different step of this flow${s.ref ? ` (${refLabel(s.ref)})` : ''}; it is not what follows when this condition is true.`;
    });
    out.push({
      id: `chk:predict:${shortHash(`${seed}|${labels.join('|')}`)}`,
      kind: 'predict',
      prompt: `In "${clean(flow.name, 100)}", the step "${clean(step.title, 100)}" checks whether "${cond}" holds. If it does, what happens next?`,
      options: labels,
      hints: [
        'Open the decision point in the code and follow the body of the branch.',
        step.ref ? `The condition is checked at ${refLabel(step.ref)}.` : 'Open the flow in the Flow lab and look at the branch choices.',
      ],
      flowId: flow.id,
      conceptId: t.kind === 'error' ? 'concept:error-handling' : undefined,
      evaluation: 'deterministic',
      depth: 2,
      answer: { optionIndex: answerIndex },
      explanation: `When "${cond}" is true, the flow goes to "${clean(target.title, 140)}"${target.ref ? ` (${refLabel(target.ref)})` : ''}${
        extraDescription(target.title, target.description) ? `: ${sentence(truncate(target.description, 200))}` : '.'
      }${normalStep ? ` Otherwise it continues to "${clean(normalStep.title, 140)}".` : ''}`,
      optionFeedback,
      evidence: uniqueRefs([step.ref, target.ref]),
      subjectId: projectSubjectId(ctx.projectId, flow.id),
      extra: { evidenceOnIncorrect: uniqueRefs([step.ref]) },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// locate-code
// ---------------------------------------------------------------------------

const LOCATE_KINDS: FlowStepKind[] = ['write', 'validate', 'error', 'read', 'external-call', 'request'];

function stepTargetName(ctx: KnowledgeContext, lk: Lookups, step: FlowStep): string | null {
  const edge = step.edgeId ? lk.edgeById.get(step.edgeId) : undefined;
  const target = edge ? lk.nodeById.get(edge.target) : undefined;
  if (target && target.id !== step.nodeId) return target.name;
  return null;
}

function locatePrompt(flowName: string, kind: FlowStepKind, target: string | null, condition: string | null): string {
  const f = `"${clean(flowName, 100)}"`;
  switch (kind) {
    case 'write':
      return `Find the line where ${f} writes data${target ? ` to ${target}` : ' to storage'}.`;
    case 'read':
      return `Find the line where ${f} reads data${target ? ` from ${target}` : ''}.`;
    case 'validate':
      return `Find the code that validates the input in ${f}.`;
    case 'error':
      return `Find where ${f} produces its error result${condition ? ` (when "${condition}")` : ''}.`;
    case 'external-call':
      return `Find the line where ${f} calls ${target ?? 'an external system'}.`;
    case 'request':
      return `Find the line where ${f} sends its request${target ? ` to ${target}` : ''}.`;
    default:
      return `Find the code for this step of ${f}.`;
  }
}

/** Names that denote validation rules (schemas, validators), e.g. createTaskSchema, TaskValidator. */
const RULE_NAME_RE = /schema|validat|rules?$/i;
/** ...but not the error a failed validation raises (ValidationError, SchemaException). */
const NOT_RULE_RE = /(error|exception|failure)$/i;
const RULE_SYMBOL_KINDS = new Set(['constant', 'variable', 'class', 'function', 'type', 'interface']);

/**
 * The validation rules a validate step applies, when the code names them: identifiers in the source
 * of the validate step and of the steps that lead to it (e.g. `parseOrThrow(createTaskSchema, input)`
 * in the caller) that resolve to a schema/validator symbol defined elsewhere. Both the call that
 * validates and the rules it applies are correct answers to "find the code that validates the input".
 */
function validationRuleRegions(ctx: KnowledgeContext, flow: Flow, step: FlowStep): { path: string; startLine: number; endLine: number; name: string }[] {
  const ordered = [...flow.steps].sort((a, b) => a.index - b.index);
  const at = ordered.findIndex((s) => s.id === step.id);
  const context = ordered.slice(Math.max(0, at - 6), at + 1).filter((s) => s.ref?.path && s.ref.startLine);
  const idents = new Set<string>();
  for (const s of context) {
    const ex = sourceExcerpt(ctx.bundle, ctx.getFileContent, s.ref, 30);
    for (const m of ex?.text.matchAll(/[A-Za-z_$][\w$]*/g) ?? []) idents.add(m[0]);
  }
  if (!idents.size) return [];
  const inStep = (path: string, line: number) => path === step.ref!.path && line >= step.ref!.startLine! && line <= (step.ref!.endLine ?? step.ref!.startLine!);
  const testPaths = new Set(ctx.bundle.inventory.filter((f) => f.fileClass === 'test').map((f) => f.path));
  const out: { path: string; startLine: number; endLine: number; name: string }[] = [];
  const seen = new Set<string>();
  for (const sym of ctx.bundle.symbols) {
    if (out.length >= 3) break;
    if (!idents.has(sym.name) || !RULE_NAME_RE.test(sym.name) || NOT_RULE_RE.test(sym.name) || !RULE_SYMBOL_KINDS.has(sym.kind)) continue;
    if (!sym.startLine || testPaths.has(sym.path) || inStep(sym.path, sym.startLine)) continue;
    const k = `${sym.path}:${sym.startLine}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ path: sym.path, startLine: sym.startLine, endLine: Math.max(sym.startLine, sym.endLine ?? sym.startLine), name: sym.qualifiedName || sym.name });
  }
  return out;
}

function flowLocateChecks(ctx: KnowledgeContext, lk: Lookups, flow: Flow): InternalCheck[] {
  // the answer is a location read from the source; a step whose classification is only inferred
  // (e.g. "validation" from a call name) may still be asked, but source-confirmed steps come first
  // and the inference is disclosed in the explanation. Steps with unknown evidence are never asked.
  const steps = flow.steps
    .filter((s) => !s.isSubstep && s.ref?.path && s.ref.startLine && LOCATE_KINDS.includes(s.kind) && s.evidence?.status !== 'unknown')
    .sort((a, b) => LOCATE_KINDS.indexOf(a.kind) - LOCATE_KINDS.indexOf(b.kind) || Number(!confirmed(a)) - Number(!confirmed(b)) || a.index - b.index);
  const out: InternalCheck[] = [];
  const kindsUsed = new Set<FlowStepKind>();
  for (const step of steps) {
    if (out.length >= LIMITS.locatePerFlow) break;
    if (kindsUsed.has(step.kind)) continue;
    kindsUsed.add(step.kind);
    const ref = step.ref!;
    const start = ref.startLine!;
    const end = Math.max(start, ref.endLine ?? start);
    const comp = componentOf(lk, step.nodeId, ref.path);
    const incoming = flow.steps.flatMap((s) => s.next.filter((t) => t.stepId === step.id && t.condition))[0];
    // only quote conditions written in the code (not the walker's try/catch hand-off wording)
    const condition = step.kind === 'error' && incoming?.condition && !TRY_CATCH_RE.test(incoming.condition) ? clean(incoming.condition, 100) : null;
    const target = stepTargetName(ctx, lk, step);
    const key = `locate|${flow.id}|${step.id}|${step.kind}`;
    const rules = step.kind === 'validate' ? validationRuleRegions(ctx, flow, step) : [];
    const ruleComps = unique(rules.map((r) => componentOf(lk, null, r.path)?.name).filter((n): n is string => Boolean(n) && n !== comp?.name));
    const locateHint = rules.length
      ? `${comp ? `The check runs in the ${comp.name} component` : 'The check runs in this flow'}; the rules it applies are defined ${
          ruleComps.length ? `in the ${ruleComps.join(' and ')} component` : 'in the same component'
        }.`
      : comp
        ? `It happens in the ${comp.name} component.`
        : `Follow "${clean(flow.name, 80)}" in the Flow lab to find the step.`;
    out.push({
      id: `chk:locate:${shortHash(key)}`,
      kind: 'locate-code',
      prompt: rules.length
        ? `Find the code that validates the input in "${clean(flow.name, 100)}" (the validation call or the rules it applies).`
        : locatePrompt(flow.name, step.kind, target, condition),
      hints: [
        rules.length || comp ? locateHint : `It is part of "${clean(flow.name, 80)}"; step through the flow in the Flow lab.`,
        `Look in ${unique([ref.path, ...rules.map((r) => r.path)]).join(' or ')}.`,
      ],
      flowId: flow.id,
      conceptId: step.concepts[0] ?? (step.kind === 'validate' ? 'concept:input-validation' : undefined),
      evaluation: 'deterministic',
      depth: 2,
      answer: { regions: [{ path: ref.path, startLine: start, endLine: end }, ...rules.map(({ path, startLine, endLine }) => ({ path, startLine, endLine }))] },
      explanation: `This happens at ${refLabel(ref)}${ref.symbol ? ` in ${ref.symbol}` : ''}: ${sentence(clean(step.title, 140))}${
        extraDescription(step.title, step.description) ? ` ${sentence(truncate(step.description, 220))}` : ''
      }${rules.length ? ` The rules it applies are defined in ${rules.map((r) => `${r.name} (${rangeLabel(r.path, r.startLine, r.endLine)})`).join(' and ')}; both places are accepted.` : ''}${
        confirmed(step) ? '' : ` Note: the analysis inferred what this step does${step.evidence?.rationale ? ` (${sentence(truncate(step.evidence.rationale, 160)).replace(/\.$/, '')})` : ''}; the location itself is read from the source.`
      }`,
      evidence: uniqueRefs([ref, ...rules.map((r) => ({ revisionId: ref.revisionId, path: r.path, startLine: r.startLine, endLine: r.endLine, kind: 'code' as const, symbol: r.name }))]),
      subjectId: projectSubjectId(ctx.projectId, flow.id),
      extra: { locateHint, evidenceOnIncorrect: [] },
    });
  }
  return out;
}

const EDGE_LOCATE: Partial<Record<ArchEdge['kind'], (s: string, t: string) => string>> = {
  writes: (s, t) => `Find a line where ${s} writes data to ${t}.`,
  reads: (s, t) => `Find a line where ${s} reads data from ${t}.`,
  'invokes-ai': (s, t) => `Find a line where ${s} calls the AI provider ${t}.`,
  http: (s, t) => `Find a line where ${s} sends an HTTP request to ${t}.`,
  publishes: (s, t) => `Find a line where ${s} publishes a message to ${t}.`,
  consumes: (s, t) => `Find a line where ${s} consumes messages from ${t}.`,
};
const EDGE_KIND_ORDER: ArchEdge['kind'][] = ['writes', 'reads', 'http', 'invokes-ai', 'publishes', 'consumes'];

function edgeLocateChecks(ctx: KnowledgeContext, lk: Lookups, existing: InternalCheck[]): InternalCheck[] {
  const covered = new Set<string>();
  for (const c of existing) for (const r of c.answer.regions ?? []) covered.add(`${r.path}:${r.startLine}`);
  // components (A2) make the most specific question; units (A1) repeat the same lines more coarsely
  const levelRank = (id: string) => {
    const lvl = (repNode(lk, id) ?? lk.nodeById.get(id))?.level;
    return lvl === 'A2' ? 0 : lvl === 'A3' ? 1 : lvl === 'A1' ? 2 : 3;
  };
  const edges = ctx.bundle.edges
    .filter((e) => EDGE_LOCATE[e.kind] && e.evidence.refs.some((r) => r.startLine))
    .sort((a, b) => EDGE_KIND_ORDER.indexOf(a.kind) - EDGE_KIND_ORDER.indexOf(b.kind) || levelRank(a.source) - levelRank(b.source) || a.id.localeCompare(b.id));
  const out: InternalCheck[] = [];
  const seenPairs = new Set<string>();
  // the same lines asked twice (e.g. "Data access writes" and its unit "Server writes") is one question
  const seenAnswers = new Set<string>();
  const testPaths = new Set(ctx.bundle.inventory.filter((f) => f.fileClass === 'test').map((f) => f.path));
  for (const e of edges) {
    if (out.length >= LIMITS.edgeLocate) break;
    const refs = e.evidence.refs.filter((r) => r.startLine).slice(0, 10);
    if (refs.every((r) => covered.has(`${r.path}:${r.startLine}`))) continue;
    // test code writing fixtures is not how the application behaves
    if (refs.every((r) => r.kind === 'test' || testPaths.has(r.path))) continue;
    const src = repNode(lk, e.source) ?? lk.nodeById.get(e.source);
    const tgt = repNode(lk, e.target) ?? lk.nodeById.get(e.target);
    if (src && tgt && src.id === tgt.id) continue;
    if (!src || !tgt) continue;
    if (src.layer === 'test' || src.kind === 'test-suite') continue;
    const pair = `${e.kind}|${src.id}|${tgt.id}`;
    if (seenPairs.has(pair)) continue;
    const answerKey = `${e.kind}|${refs.map((r) => `${r.path}:${r.startLine}`).sort().join(',')}`;
    if (seenAnswers.has(answerKey)) continue;
    seenPairs.add(pair);
    seenAnswers.add(answerKey);
    const prompt = EDGE_LOCATE[e.kind]!(src.name, tgt.name);
    out.push({
      id: `chk:locate:${shortHash(`edge|${pair}`)}`,
      kind: 'locate-code',
      prompt,
      hints: [`Start in the ${src.name} component.`, `Look in ${refs[0].path}.`],
      nodeId: src.id,
      evaluation: 'deterministic',
      depth: 2,
      answer: { regions: refs.map((r) => ({ path: r.path, startLine: r.startLine!, endLine: Math.max(r.startLine!, r.endLine ?? r.startLine!) })) },
      explanation: `${src.name} → ${tgt.name} (${e.kind}) happens at: ${refs.map((r) => refLabel(r)).join(', ')}.`,
      evidence: refs,
      subjectId: projectSubjectId(ctx.projectId, src.id),
      extra: { locateHint: `It happens in the ${src.name} component.`, evidenceOnIncorrect: [] },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// self-explain
// ---------------------------------------------------------------------------

const KEY_STEP_KINDS: FlowStepKind[] = ['validate', 'decision', 'write', 'read', 'external-call', 'async-handoff', 'request', 'render', 'return'];

function flowSelfExplain(ctx: KnowledgeContext, flow: Flow): InternalCheck | null {
  const primary = primaryPath(flow);
  if (primary.length < 2) return null;
  const key: FlowStep[] = [primary[0]];
  for (const s of primary.slice(1)) {
    if (key.length >= 4) break;
    if (KEY_STEP_KINDS.includes(s.kind)) key.push(s);
  }
  const last = primary[primary.length - 1];
  if (!key.includes(last)) key.push(last);
  const evidenceStep = primary.find((s) => s.ref?.path);
  const rubric = [
    ...unique(key.map((s) => `Mentions the step: ${clean(s.title, 120)}`)),
    ...(flow.hasErrorPath ? ['Explains what happens when something goes wrong (the error path)'] : []),
    evidenceStep?.ref
      ? `Points to evidence in the code, for example where it starts (${refLabel(evidenceStep.ref)})`
      : 'Points to at least one place in the code where this happens',
  ];
  const keyStr = `explain|${flow.id}|${rubric.join('|')}`;
  return {
    id: `chk:explain:${shortHash(keyStr)}`,
    kind: 'self-explain',
    prompt: `Explain how "${clean(flow.name, 100)}" works, in your own words, from its trigger to its result.`,
    rubric,
    hints: ['Start with what triggers it, then follow the data step by step.', 'Step through the flow in the Flow lab before you write.'],
    flowId: flow.id,
    evaluation: ctx.ai ? 'ai-graded' : 'rubric-self-assessed',
    depth: 1,
    answer: {},
    explanation: `Reference walkthrough (from static analysis): ${primary
      .slice(0, 12)
      .map((s, i) => `${i + 1}. ${clean(s.title, 120)}${s.ref ? ` (${refLabel(s.ref)})` : ''}`)
      .join('; ')}.${flow.gaps.length ? ` Known gaps: ${flow.gaps.slice(0, 3).map((g) => truncate(g, 120)).join('; ')}.` : ''}`,
    evidence: uniqueRefs(primary.map((s) => s.ref), 12),
    subjectId: projectSubjectId(ctx.projectId, flow.id),
  };
}

function systemSelfExplain(ctx: KnowledgeContext): InternalCheck | null {
  const units = unitsOf(ctx.bundle).filter((u) => !u.external);
  const comps = componentsOf(ctx.bundle);
  if (!units.length && !comps.length) return null;
  const parts = (units.length ? units : comps).slice(0, 4).map((n) => n.name);
  const topFlow = rankFlows(ctx.bundle)[0];
  const stack = ctx.bundle.overview.stack.slice(0, 4);
  const anyRef = uniqueRefs([...ctx.bundle.overview.purposeEvidence.refs, topFlow?.trigger.ref, ...ctx.bundle.entryPoints.map((e) => e.ref)])[0];
  const rubric = [
    `Says what the project is for${ctx.bundle.overview.purpose ? ' (its purpose)' : ''}`,
    `Names the main parts: ${parts.join(', ')}`,
    ...(topFlow ? [`Describes a main flow, e.g. "${clean(topFlow.name, 80)}"`] : []),
    ...(stack.length ? [`Mentions the stack: ${stack.join(', ')}`] : []),
    anyRef ? `Points to one piece of evidence, e.g. ${refLabel(anyRef)}` : 'Points to at least one piece of evidence in the code',
  ];
  const sys = systemNode(ctx.bundle);
  const subject = sys?.id ?? 'system';
  return {
    id: `chk:explain:${shortHash(`system|${subject}|${rubric.join('|')}`)}`,
    kind: 'self-explain',
    prompt: `Explain what ${ctx.projectName} does and how its main parts work together, as if to a new teammate.`,
    rubric,
    hints: ['Start from the purpose, then the main parts, then one flow end to end.', 'The project home and the system tour lesson summarise the main parts.'],
    nodeId: sys?.id,
    evaluation: ctx.ai ? 'ai-graded' : 'rubric-self-assessed',
    depth: 1,
    answer: {},
    explanation: `Reference summary (from static analysis): ${truncate(ctx.bundle.overview.purpose || 'purpose not determined', 240)} Main parts: ${parts.join(', ')}.${
      topFlow ? ` A main flow is "${topFlow.name}" (${topFlow.steps.length} steps).` : ''
    }${stack.length ? ` Stack: ${stack.join(', ')}.` : ''}`,
    evidence: uniqueRefs([anyRef, ...ctx.bundle.overview.purposeEvidence.refs], 6),
    subjectId: projectSubjectId(ctx.projectId, subject),
  };
}

// ---------------------------------------------------------------------------
// curated concept multiple-choice
// ---------------------------------------------------------------------------

function conceptChecks(ctx: KnowledgeContext): InternalCheck[] {
  const byConcept = new Map<string, ConceptInstance>();
  for (const inst of ctx.bundle.conceptInstances) if (!byConcept.has(inst.conceptId)) byConcept.set(inst.conceptId, inst);
  const out: InternalCheck[] = [];
  for (const id of [...byConcept.keys()].sort()) {
    const concept = safeConcept(id);
    if (concept) out.push(...curatedChecks(concept, byConcept.get(id) ?? null));
  }
  return out;
}

export function curatedChecks(concept: Concept, inst: ConceptInstance | null): InternalCheck[] {
  const slug = concept.id.replace(/^concept:/, '');
  return concept.checks
    .slice(0, LIMITS.conceptChecksPerConcept)
    .filter((cc) => cc.options.length >= 2 && cc.answerIndex >= 0 && cc.answerIndex < cc.options.length)
    .map((cc: ConceptCheck, n) => {
      const optionFeedback: Record<number, string> = {};
      cc.options.forEach((opt, i) => {
        if (i === cc.answerIndex) return;
        optionFeedback[i] = `"${truncate(opt, 120)}" is not the best answer for ${concept.name}.${
          concept.misconceptions[0] ? ` A common misconception: ${truncate(concept.misconceptions[0], 200)}` : ''
        }`;
      });
      const refs = inst ? inst.refs.slice(0, 3) : [];
      return {
        id: cc.id || `check:${slug}:${n + 1}`,
        kind: 'multiple-choice' as const,
        prompt: cc.prompt,
        options: cc.options.slice(),
        hints: [
          `Open the ${concept.name} concept card at depth D${cc.depth}.`,
          inst ? `In this project: ${truncate(inst.role, 200)}` : truncate(concept.summary, 200),
        ],
        conceptId: concept.id,
        evaluation: 'deterministic' as const,
        depth: cc.depth,
        answer: { optionIndex: cc.answerIndex },
        explanation: cc.explanation,
        optionFeedback,
        evidence: refs,
        subjectId: concept.id,
        extra: { evidenceOnIncorrect: refs },
      };
    });
}
