/**
 * Offline flow-step explanations (FR-09 step inspector): what happens, why (decision conditions),
 * inputs/outputs/state change, next steps and branches, concepts. Examples are labelled illustrative.
 */
import type { AnswerBlock, Flow, FlowStep, FlowStepKind } from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import { edgeOf, enclosingSymbol, fileLines, fileRef, flowOf, nodeOf } from './graph.js';
import { lib } from './safe.js';
import { conceptBlocks, conceptName, prerequisiteOrder } from './concepts.js';
import { type ComposeOptions, type Composed, titleFor, transitionsText } from './offline-node.js';
import { coveringHandler, isTransactionStep, stepOrdinal, topLevelStepCount, type ChainLink } from './flow-paths.js';
import { leadingComment } from './evidence.js';
import { blk, bullets, code, dedupeJumps, esc, fact, general, illustrative, inference, joinList, loc, unknown, type Jump } from './util.js';

export { stepOrdinal } from './flow-paths.js';

const STEP_PLAIN: Record<FlowStepKind, string> = {
  trigger: 'This is where the whole sequence starts — something (a person, a timer or another program) sets it off.',
  call: 'One part of the program hands a task to another part and waits for the result.',
  request: 'A message is sent across a boundary (for example from the browser to the server).',
  validate: 'The program checks that the incoming information is acceptable before doing anything with it.',
  decision: 'The program chooses between different paths depending on a condition.',
  transform: 'Information is reshaped into the form the next step needs.',
  read: 'Stored information is looked up.',
  write: 'Information is saved or changed so it is kept for later.',
  return: 'A result is handed back to whoever asked.',
  error: 'Something went wrong and the program reports the problem instead of continuing normally.',
  'async-handoff': 'Work is handed off to be finished later, without making the requester wait.',
  render: 'Something is displayed on screen.',
  'external-call': 'The program asks an outside service for something.',
  loop: 'The same steps are repeated for several items.',
  unresolved: 'The analysis could not work out exactly what happens here.',
};

const STEP_CONCEPT: Partial<Record<FlowStepKind, string>> = {
  validate: 'concept:input-validation',
  read: 'concept:sql',
  write: 'concept:database-transactions',
  request: 'concept:http',
  'async-handoff': 'concept:queues-and-backpressure',
  error: 'concept:error-handling',
  'external-call': 'concept:client-server-model',
  render: 'concept:react-components',
  call: 'concept:functions-and-call-stack',
  loop: 'concept:data-structures',
};

function stepRefs(s: FlowStep) {
  return [s.ref, ...s.evidence.refs];
}

function chainLines(flow: Flow, chain: ChainLink[]): string[] {
  return chain.map((l) => {
    const via = l.via && (l.via.kind !== 'normal' || l.via.condition) ? ` — ${l.via.condition ? `when ${code(l.via.condition, 80)} ` : ''}→ ${l.via.kind}` : '';
    return `**${esc(l.step.title, 80)}** (${l.step.kind})${via}${l.step.ref ? ` — ${loc(l.step.ref)}` : ''}`;
  });
}

/** Facts for a transaction-boundary step: the wrapper line, the writes it wraps, the repo's own comment, general semantics. */
function transactionFacts(ctx: KnowledgeContext, flow: Flow, step: FlowStep): { blocks: AnswerBlock[] } {
  const r = step.ref!;
  const lines = fileLines(ctx, r.path) ?? [];
  const sym = r.startLine ? enclosingSymbol(ctx, r.path, r.startLine) : undefined;
  const inside = flow.steps.filter(
    (s) => s.id !== step.id && s.kind === 'write' && s.ref?.path === r.path && s.ref.startLine != null && r.startLine != null && s.ref.startLine >= r.startLine && (!sym || s.ref.startLine <= sym.endLine),
  );
  const wrapped = (inside.length ? inside : flow.steps.filter((s) => s.id !== step.id && s.kind === 'write').slice(0, 3)).slice(0, 4);
  const src = (lines[(r.startLine ?? 1) - 1] ?? '').trim();
  const blocks: AnswerBlock[] = [
    fact(
      `This step is a database transaction boundary: ${code(src, 120)} (${loc(r)}) wraps ${wrapped.length ? joinList(wrapped.map((s) => `“${esc(s.title, 60)}”${s.ref ? ` (${loc(s.ref)})` : ''}`), 4) : 'the writes that follow'}, so they are saved together or not at all.`,
      [r, ...wrapped.map((s) => s.ref)],
    ),
  ];
  const note = r.startLine ? leadingComment(ctx, r.path, r.startLine) : null;
  if (note) {
    const ref = fileRef(ctx, r.path, note.startLine, note.endLine);
    blocks.push(blk('documented', `The code comment above it says: “${esc(note.text, 360)}”`, ref ? [ref] : []));
  }
  blocks.push(general('In general, a database transaction is all-or-nothing: its writes are committed together at the end, and if any of them fails (or the wrapped function throws) the transaction is rolled back so none of them are kept.'));
  return { blocks };
}

export function composeFlowStepExplanation(ctx: KnowledgeContext, flowId: string, stepId: string, opts: ComposeOptions): Composed | null {
  const flow = flowOf(ctx, flowId);
  const step = flow?.steps.find((s) => s.id === stepId);
  if (!flow || !step) return null;
  const node = nodeOf(ctx, step.nodeId);
  const comp = step.componentId ? nodeOf(ctx, step.componentId) : undefined;
  const edge = step.edgeId ? edgeOf(ctx, step.edgeId) : undefined;
  const prev = flow.steps.filter((s) => s.next.some((t) => t.stepId === step.id));
  const total = topLevelStepCount(flow);
  // A transaction wrapper (db.transaction(...), BEGIN ... COMMIT, `with conn:`) is a boundary around
  // other writes, not a write of its own: explain atomicity and point at the writes it wraps.
  const tx = (step.kind === 'write' || step.kind === 'call') && isTransactionStep(ctx, step) ? transactionFacts(ctx, flow, step) : null;
  const conceptIds = [
    ...new Set([...(tx ? ['concept:database-transactions'] : []), ...step.concepts, ...(STEP_CONCEPT[step.kind] ? [STEP_CONCEPT[step.kind]!] : [])]),
  ].filter((id) => lib.concept(id));
  const lim = opts.variant === 'shorter' ? 3 : 6;
  const blocks: AnswerBlock[] = [];
  const confirmed = step.evidence.status === 'source-confirmed' || step.evidence.status === 'runtime-observed';

  const head = `${step.isSubstep ? `Internal sub-step of step ${stepOrdinal(flow, step)}` : `Step ${stepOrdinal(flow, step)} of ${total}`} in **${esc(flow.name)}** (${code(flow.technicalName)}): **${esc(step.title, 120)}**, performed by **${esc(node?.name ?? step.nodeId, 80)}**${comp && comp.id !== node?.id ? ` in ${esc(comp.name, 60)}` : ''}.`;
  blocks.push(confirmed ? fact(head, stepRefs(step)) : inference(`${head} This step is ${step.evidence.status}: ${esc(step.evidence.rationale ?? 'statically inferred', 200)}`, stepRefs(step)));

  switch (opts.depth) {
    case 0: {
      if (tx) blocks.push(...tx.blocks);
      else blocks.push(fact(`${STEP_PLAIN[step.kind]} Here: ${esc(step.description, 300)}`, stepRefs(step)));
      if (step.example && (step.example.input || step.example.output)) {
        blocks.push(
          illustrative(
            `Illustrative example (not actual data):${step.example.input ? ` in ${code(step.example.input, 160)}` : ''}${step.example.output ? ` → out ${code(step.example.output, 160)}` : ''}`,
          ),
        );
      }
      break;
    }
    case 1: {
      blocks.push(fact(`Why it is in this flow: the flow's purpose is “${esc(flow.purpose, 240)}”.`, flow.evidence.refs));
      if (prev.length) {
        const why = prev.map((p) => {
          const t = p.next.find((x) => x.stepId === step.id)!;
          return `after **${esc(p.title, 80)}**${t.condition ? ` when ${code(t.condition, 100)}` : ''}${t.kind !== 'normal' ? ` (${t.kind} path)` : ''}`;
        });
        blocks.push(fact(`It runs ${joinList(why, 3)}.`, prev.map((p) => p.ref)));
      } else if (flow.startStepId === step.id) {
        blocks.push(fact(`It is the trigger: ${esc(flow.trigger.description, 200)}.`, [flow.trigger.ref]));
      }
      if (tx) blocks.push(...tx.blocks.slice(0, 1));
      if (conceptIds.length) blocks.push(general(`Concepts involved: ${joinList(conceptIds.map((id) => `**${esc(conceptName(id))}**`), 4)}.`));
      break;
    }
    case 2: {
      blocks.push(step.ref ? fact(`Code: ${loc(step.ref)}${step.ref.symbol ? ` in ${code(step.ref.symbol, 80)}` : ''}.`, [step.ref]) : unknown('No exact source location was recorded for this step.'));
      if (tx) {
        blocks.push(...tx.blocks);
      } else {
        blocks.push(step.inputs ? fact(`Inputs: ${esc(step.inputs, 300)}`, stepRefs(step)) : unknown('Inputs of this step were not determined.'));
        blocks.push(step.outputs ? fact(`Outputs: ${esc(step.outputs, 300)}`, stepRefs(step)) : unknown('Outputs of this step were not determined.'));
      }
      if (step.stateChanges && !tx) blocks.push(fact(`State change: ${esc(step.stateChanges, 300)}`, stepRefs(step)));
      else if (step.kind === 'write' && !tx) blocks.push(unknown('This step writes data, but the exact state change was not determined.'));
      if (edge) blocks.push(fact(`Crosses the relationship ${esc(edge.label || edge.kind, 80)}${edge.protocol ? ` over ${esc(edge.protocol, 40)}` : ''}${edge.data ? `, carrying ${esc(edge.data, 120)}` : ''}.`, edge.evidence.refs));
      break;
    }
    case 3: {
      if (step.next.length) {
        blocks.push(
          fact(
            `What can happen next:\n\n${bullets(
              step.next.map((t) => `${t.kind}${t.condition ? ` when ${code(t.condition, 120)}` : ''} → **${esc(flow.steps.find((s) => s.id === t.stepId)?.title ?? t.stepId, 80)}**`),
              lim,
            )}`,
            stepRefs(step),
          ),
        );
      } else blocks.push(fact('This is a final step of the flow (no further transitions were mapped).', stepRefs(step)));
      if (step.substeps.length) {
        const subs = step.substeps.map((id) => flow.steps.find((s) => s.id === id)).filter((s): s is FlowStep => Boolean(s));
        blocks.push(fact(`Internal sub-steps (expandable):\n\n${bullets(subs.map((s) => `${esc(s.title, 80)} (${s.kind})${transitionsText(flow, s)}`), lim)}`, subs.map((s) => s.ref)));
      }
      if (step.kind === 'decision' || step.kind === 'validate') {
        const conds = step.next.filter((t) => t.condition);
        if (!conds.length) blocks.push(unknown('The exact condition for this decision was not captured by the analysis.'));
      }
      if (flow.gaps.length) blocks.push(unknown(`Known gaps in this flow:\n\n${bullets(flow.gaps.map((gp) => esc(gp, 160)), 4)}`));
      break;
    }
    case 4: {
      if (!conceptIds.length) blocks.push(unknown('No library concept is linked to this step.'));
      for (const id of conceptIds.slice(0, 3)) blocks.push(...conceptBlocks(lib.concept(id)!, 4, 600));
      break;
    }
    default: {
      const errors = step.next.filter((t) => t.kind === 'error');
      if (tx) blocks.push(...tx.blocks.slice(1));
      if (errors.length) {
        blocks.push(fact(`Failure handling mapped: ${joinList(errors.map((t) => `${t.condition ? `${code(t.condition, 80)} → ` : ''}“${esc(flow.steps.find((s) => s.id === t.stepId)?.title ?? t.stepId, 60)}”`), 3)}.`, stepRefs(step)));
      } else if (['write', 'external-call', 'request', 'read', 'call'].includes(step.kind)) {
        // where an exception from this step ends up: the catch-style handler mapped for the code after it
        const cover = coveringHandler(flow, step, { avoid: /valid/i });
        if (cover) {
          blocks.push(fact(`Error handling mapped in this flow:\n\n${bullets(chainLines(flow, cover.chain), 6)}`, cover.chain.map((l) => l.step.ref ?? l.step.evidence.refs[0])));
          blocks.push(
            inference(
              `No error branch is mapped on this ${step.kind} step itself. If it throws, the exception propagates up the call chain to the nearest enclosing handler: “${esc(cover.chain[0]?.step.title ?? 'the catch block', 60)}”${cover.chain[0]?.step.ref ? ` (${loc(cover.chain[0].step.ref)})` : ''}, mapped as the error exit of the code around “${esc(cover.from.title, 60)}”${cover.from.ref ? ` (${loc(cover.from.ref)})` : ''}. Inferred from the static call structure, not observed at runtime.`,
              [cover.from.ref, step.ref],
            ),
          );
        } else if (step.kind !== 'call') {
          blocks.push(inference(`No error transition was mapped from this ${step.kind} step and no handler was found in the flow; if it fails, the failure propagates to the caller (not determined statically).`, stepRefs(step)));
        }
      }
      if (step.kind === 'async-handoff') blocks.push(general('After an asynchronous hand-off, ordering and completion are not guaranteed; retries can cause duplicate processing unless consumers are idempotent.'));
      for (const id of conceptIds.slice(0, 2)) {
        const c = lib.concept(id)!;
        if (c.failureModes.length || c.tradeoffs.length) blocks.push(general(`**${c.name}** — general trade-offs and failure modes:\n\n${bullets([...c.tradeoffs.slice(0, 2), ...c.failureModes.slice(0, 2)], 4)}`));
      }
      if (flow.status === 'partial') blocks.push(unknown(`This flow is only partially mapped: ${joinList(flow.gaps.map((gp) => esc(gp, 100)), 3) || 'some steps could not be resolved'}.`));
    }
  }
  if (opts.variant === 'concrete' && step.example && (step.example.input || step.example.output) && opts.depth !== 0) {
    blocks.push(illustrative(`Illustrative example (not actual data):${step.example.input ? ` in ${code(step.example.input, 160)}` : ''}${step.example.output ? ` → out ${code(step.example.output, 160)}` : ''}`));
  }
  if (opts.variant === 'shorter') blocks.splice(3);

  const jumps: Jump[] = [
    { label: `Back to flow: ${flow.name}`, target: { type: 'flow', flowId: flow.id, stepId: step.id } },
    ...(node ? [{ label: `Show ${node.name}`, target: { type: 'node' as const, nodeId: node.id } }] : []),
    ...(step.ref ? [{ label: `Open ${step.ref.path}`, target: { type: 'code' as const, path: step.ref.path, startLine: step.ref.startLine, endLine: step.ref.endLine } }] : []),
    ...conceptIds.slice(0, 2).map((id) => ({ label: `Concept: ${conceptName(id)}`, target: { type: 'concept' as const, conceptId: id } })),
    ...(edge ? [{ label: `Relationship: ${edge.label || edge.kind}`, target: { type: 'edge' as const, edgeId: edge.id } }] : []),
  ];
  return {
    title: titleFor(`${flow.name} · ${step.title}`, opts.depth, opts.variant),
    blocks,
    jumps: dedupeJumps(jumps),
    prerequisites: prerequisiteOrder(conceptIds, ctx.mastery).ordered.slice(0, 6),
  };
}
