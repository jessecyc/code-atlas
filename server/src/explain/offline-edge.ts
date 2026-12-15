/**
 * Offline edge explanations (FR-08 edge inspector semantics): what crosses, direction, protocol/data,
 * evidence, async/error behaviour when known, participating flows. Unknown parts are stated as unknown.
 */
import type { AnswerBlock, ArchEdge, ArchNode, EdgeKind, Flow, FlowStep, SourceRef } from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import { derived, enclosingSymbol, fileLines, flowOf, nodeFilePaths } from './graph.js';
import { leadingComment } from './evidence.js';
import { lib, queries } from './safe.js';
import { conceptBlocks, conceptName, prerequisiteOrder } from './concepts.js';
import { type ComposeOptions, type Composed, titleFor, transitionsText } from './offline-node.js';
import { blk, bullets, code, dedupeJumps, esc, fact, general, illustrative, inference, joinList, loc, plural, unknown, type Jump } from './util.js';

export const EDGE_KIND_INFO: Record<EdgeKind, { plain: string; semantics: string; concept?: string; analogy?: string }> = {
  imports: { plain: 'loads code from', semantics: 'a static code dependency: the source imports names from the target when it is loaded', concept: 'concept:modules-and-imports' },
  calls: {
    plain: 'asks for work from',
    semantics: 'a direct call: control passes to the target and comes back to the caller with a result (or an error)',
    concept: 'concept:functions-and-call-stack',
    analogy: 'like a manager handing a task to a colleague and waiting for the answer.',
  },
  http: {
    plain: 'sends web requests to',
    semantics: 'an HTTP request/response exchange across a process or network boundary',
    concept: 'concept:http',
    analogy: 'like ordering at a counter: one side asks in an agreed format, the other side answers.',
  },
  reads: { plain: 'looks up information in', semantics: 'the source reads stored data from the target', concept: 'concept:relational-databases', analogy: 'like looking something up in a filing cabinet.' },
  writes: { plain: 'saves information into', semantics: 'the source changes stored data in the target', concept: 'concept:database-transactions', analogy: 'like filing a new document in the cabinet.' },
  publishes: { plain: 'drops messages for', semantics: 'the source publishes messages or events that are delivered later, asynchronously', concept: 'concept:message-brokers', analogy: 'like posting a letter: you do not wait for it to be read.' },
  consumes: { plain: 'picks up messages from', semantics: 'the source receives messages or events from the target asynchronously', concept: 'concept:message-brokers' },
  renders: { plain: 'displays', semantics: 'UI composition: the source renders the target as part of its output', concept: 'concept:react-components' },
  configures: { plain: 'sets up', semantics: 'configuration: the source provides settings that shape how the target runs', concept: 'concept:configuration-and-environment' },
  'depends-on': { plain: 'needs', semantics: 'a declared dependency (package, service or start-up order)', concept: 'concept:package-management' },
  tests: { plain: 'checks', semantics: 'automated tests in the source exercise the target', concept: 'concept:unit-testing' },
  deploys: { plain: 'packages and runs', semantics: 'deployment configuration: the source builds or starts the target', concept: 'concept:containers' },
  uses: { plain: 'uses', semantics: 'a general usage relationship detected by the analysis' },
  'invokes-ai': {
    plain: 'asks an AI model through',
    semantics: 'a call to an AI model API (a network request to a model provider)',
    concept: 'concept:large-language-models',
    analogy: 'like sending a question to an expert by email and acting on the reply.',
  },
  schedules: { plain: 'starts on a timer', semantics: 'the source triggers the target on a schedule', concept: 'concept:workflow-orchestration' },
  interacts: { plain: 'interacts with', semantics: 'an actor interacting with the system', concept: 'concept:client-server-model' },
};

function edgeConcept(edge: ArchEdge, target: ArchNode): string | undefined {
  if ((edge.kind === 'reads' || edge.kind === 'writes') && target.kind === 'cache') return 'concept:caching';
  if ((edge.kind === 'reads' || edge.kind === 'writes') && target.technologies.some((t) => /sql/i.test(t))) return 'concept:sql';
  return EDGE_KIND_INFO[edge.kind]?.concept;
}

function stepsOnEdge(ctx: KnowledgeContext, edge: ArchEdge): { flow: Flow; step: FlowStep }[] {
  const out: { flow: Flow; step: FlowStep }[] = [];
  const flowIds = new Set(edge.flows);
  for (const f of ctx.bundle.flows) {
    for (const s of f.steps) {
      if (s.edgeId === edge.id || (s.fromNodeId === edge.source && (s.nodeId === edge.target || s.componentId === edge.target))) out.push({ flow: f, step: s });
    }
    if (flowIds.has(f.id) && !out.some((x) => x.flow.id === f.id)) {
      const s = f.steps.find((st) => st.componentId === edge.target || st.nodeId === edge.target);
      if (s) out.push({ flow: f, step: s });
    }
  }
  return out;
}

type RefUse = { kind: 'import' | 'throw' | 'construct' | 'extend' | 'call' | 'other'; name?: string; text: string };

/** What a source line does with the target: import it, raise/construct one of its classes, or call it. */
function refUse(ctx: KnowledgeContext, ref: SourceRef): RefUse {
  const text = ref.startLine ? (fileLines(ctx, ref.path)?.[ref.startLine - 1] ?? '').trim() : '';
  if (!text) return { kind: 'other', text };
  if (/^(import\b|from\s+\S+\s+import\b|export\s+[^=]*\bfrom\b)|\brequire\s*\(/.test(text)) return { kind: 'import', text };
  let m = /\b(?:throw|raise)\s+(?:new\s+)?([A-Z][\w$]*)/.exec(text);
  if (m) return { kind: 'throw', name: m[1], text };
  m = /\bnew\s+([A-Z][\w$]*)\s*\(/.exec(text);
  if (m) return { kind: 'construct', name: m[1], text };
  m = /\bextends\s+([A-Z][\w$.]*)|^class\s+\w+\(([A-Z][\w.]*)\)/.exec(text);
  if (m) return { kind: 'extend', name: m[1] ?? m[2], text };
  return { kind: 'call', text };
}

/** A 'calls' relation whose evidence is only imports / raising or constructing the target's classes. */
function typeOnlyUse(ctx: KnowledgeContext, edge: ArchEdge, target: ArchNode): { names: string[]; defs: { name: string; ref: SourceRef }[] } | null {
  if (edge.kind !== 'calls' && edge.kind !== 'uses') return null;
  const uses = edge.evidence.refs.map((r) => refUse(ctx, r));
  if (!uses.length || uses.some((u) => u.kind === 'call' || u.kind === 'other')) return null;
  const names = [...new Set(uses.map((u) => u.name).filter((n): n is string => Boolean(n)))];
  if (!names.length) return null;
  const files = new Set(nodeFilePaths(ctx, target));
  const defs = ctx.bundle.symbols
    .filter((s) => names.includes(s.name) && files.has(s.path))
    .map((s) => ({ name: s.name, ref: { revisionId: ctx.revisionId, path: s.path, startLine: s.startLine, endLine: s.endLine, kind: 'code' as const } }));
  return { names, defs };
}

/** A per-reference label: the mapped flow step or route at that line, else what the line does. */
function refLabel(ctx: KnowledgeContext, edge: ArchEdge, ref: SourceRef): string {
  if (ref.startLine) {
    for (const f of ctx.bundle.flows) {
      const s = f.steps.find((x) => x.ref?.path === ref.path && x.ref.startLine === ref.startLine && (x.kind === 'request' || x.kind === 'external-call' || x.kind === 'call' || x.kind === 'trigger'));
      if (s) return esc(s.title, 100);
    }
    const ep = ctx.bundle.entryPoints.find((e) => e.ref.path === ref.path && e.ref.startLine != null && e.ref.startLine <= ref.startLine! && (e.ref.endLine ?? e.ref.startLine) >= ref.startLine!);
    if (ep) return `${esc(ep.method && ep.route ? `${ep.method} ${ep.route}` : ep.name, 80)} (route handler)`;
  }
  const u = refUse(ctx, ref);
  if (u.kind === 'import') return 'imports it';
  if (u.kind === 'throw') return `raises ${code(u.name, 60)}`;
  if (u.kind === 'construct') return `creates a ${code(u.name, 60)}`;
  if (u.kind === 'extend') return `extends ${code(u.name, 60)}`;
  return u.text ? code(u.text, 90) : esc(edge.label || edge.kind, 80);
}

/** Request fields passed to an AI call (keyword arguments / dict keys in the calling function; pattern match). */
function aiRequestFields(ctx: KnowledgeContext, ref: SourceRef | undefined): { fields: string[]; from: number; to: number } | null {
  if (!ref?.startLine) return null;
  const lines = fileLines(ctx, ref.path);
  if (!lines) return null;
  const sym = enclosingSymbol(ctx, ref.path, ref.startLine);
  const from = sym ? sym.startLine : Math.max(1, ref.startLine - 15);
  const to = sym ? Math.min(sym.endLine, ref.startLine + 8) : Math.min(lines.length, ref.startLine + 8);
  const fields = new Set<string>();
  for (let ln = from; ln <= to; ln++) {
    const t = lines[ln - 1] ?? '';
    if (/^\s*(#|\/\/|\*)/.test(t)) continue;
    for (const m of t.matchAll(/["'](model|max_tokens|system|messages|tools|tool_choice|temperature|top_p|stop_sequences|metadata|thinking|response_format|input|prompt|max_output_tokens)["']\s*[:\]]/g)) fields.add(m[1]);
    for (const m of t.matchAll(/\b(model|max_tokens|system|messages|tools|tool_choice|temperature|top_p|stop_sequences|thinking|response_format|input|prompt)\s*[=:](?!=)/g)) fields.add(m[1]);
  }
  return fields.size ? { fields: [...fields], from, to } : null;
}

const METHOD_LIKE = /^[\w$]+(\.[\w$]+)+(\(\))?$/;

/** Doc comments above the route handlers an HTTP relation reaches ("POST /api/tasks - create a task from { title, ... }"). */
function routeDocumentation(ctx: KnowledgeContext, edge: ArchEdge): { text: string; ref: SourceRef }[] {
  const out: { text: string; ref: SourceRef }[] = [];
  const inv = derived(ctx).inventory;
  for (const r of edge.evidence.refs) {
    if (!r.startLine) continue;
    const ep = ctx.bundle.entryPoints.find((e) => e.kind === 'http-route' && e.ref.path === r.path && e.ref.startLine === r.startLine);
    if (!ep || inv.get(r.path)?.status === 'excluded') continue;
    const note = leadingComment(ctx, r.path, r.startLine);
    if (note && !out.some((o) => o.text === note.text)) out.push({ text: note.text, ref: { ...r, startLine: note.startLine, endLine: note.endLine } });
  }
  return out;
}

export function composeEdgeExplanation(ctx: KnowledgeContext, edgeId: string, opts: ComposeOptions): Composed | null {
  const detail = queries.edgeDetail(ctx, edgeId);
  if (!detail) return null;
  const { edge, source, target } = detail;
  const info = EDGE_KIND_INFO[edge.kind] ?? EDGE_KIND_INFO.uses;
  const refs = edge.evidence.refs;
  const lim = opts.variant === 'shorter' ? 3 : 6;
  const flows = detail.flows.map((f) => flowOf(ctx, f.id)).filter((f): f is Flow => Boolean(f));
  const onEdge = stepsOnEdge(ctx, edge);
  const blocks: AnswerBlock[] = [];

  const head = `**${esc(source.name)}** → **${esc(target.name)}** (${edge.kind}${edge.label && edge.label !== edge.kind ? `: ${esc(edge.label, 100)}` : ''})`;
  const confirmed = edge.evidence.status === 'source-confirmed' || edge.evidence.status === 'runtime-observed';
  const baseText = `${head}. Direction: ${esc(source.name)} initiates; ${esc(target.name)} ${edge.kind === 'consumes' ? 'provides the messages' : 'receives'}.`;
  blocks.push(confirmed ? fact(baseText, refs) : inference(`${baseText} This relationship is ${edge.evidence.status}: ${esc(edge.evidence.rationale ?? 'inferred by heuristics', 200)}`, refs));

  const typeOnly = typeOnlyUse(ctx, edge, target);
  const methodData = edge.data && METHOD_LIKE.test(edge.data.trim()) ? edge.data.trim() : null;
  const routeDocs = edge.kind === 'http' ? routeDocumentation(ctx, edge) : [];
  const stepData = [...new Set(onEdge.map(({ step }) => step.inputs).filter((x): x is string => Boolean(x) && !/^Arguments?:/i.test(x!)))].slice(0, 4);
  const unknowns: string[] = [];
  if (!edge.protocol && ['http', 'invokes-ai', 'publishes', 'consumes'].includes(edge.kind)) unknowns.push('protocol details');
  if ((!edge.data || methodData) && !routeDocs.length && !typeOnly) unknowns.push('payload/data shape');

  switch (opts.depth) {
    case 0: {
      if (typeOnly) {
        blocks.push(
          fact(
            `In everyday words: ${esc(source.name)} does not hand work to ${esc(target.name)}; it uses ${typeOnly.names.length === 1 ? 'a type' : 'types'} defined there (${joinList(typeOnly.names.map((n) => code(n, 50)), 4)}) — importing ${typeOnly.names.length === 1 ? 'it' : 'them'} and creating or raising ${typeOnly.names.length === 1 ? 'that error/object' : 'those errors/objects'}.`,
            refs,
          ),
        );
      } else blocks.push(fact(`In everyday words: ${esc(source.name)} ${info.plain} ${esc(target.name)}.`, refs.slice(0, 1)));
      if (opts.style !== 'formal' && opts.variant !== 'formal' && info.analogy && !typeOnly) blocks.push(illustrative(`Analogy: ${info.analogy}`));
      if (flows.length) blocks.push(fact(`This happens during ${joinList(flows.map((f) => `“${esc(f.name, 60)}”`), 3)}.`, flows.map((f) => f.trigger.ref)));
      break;
    }
    case 1: {
      if (typeOnly) {
        blocks.push(
          fact(
            `What crosses: no function in ${esc(target.name)} is called. The references are imports and uses of ${joinList(typeOnly.names.map((n) => code(n, 50)), 4)}${typeOnly.defs.length ? `, defined at ${joinList(typeOnly.defs.map((d) => loc(d.ref)), 3)}` : ''}.`,
            [...refs, ...typeOnly.defs.map((d) => d.ref)],
          ),
        );
      } else if (edge.description) blocks.push(fact(`What crosses and why: ${esc(edge.description, 400)}`, refs));
      blocks.push(general(`Relationship type **${edge.kind}** means ${info.semantics}.`));
      if (flows.length) {
        blocks.push(fact(`Participating flows:\n\n${bullets(flows.map((f) => `**${esc(f.name)}** (${code(f.technicalName)})`), lim)}`, flows.map((f) => f.trigger.ref ?? f.evidence.refs[0])));
      } else blocks.push(unknown('No mapped flow uses this relationship.'));
      if (unknowns.length) blocks.push(unknown(`Not determined from static analysis: ${joinList(unknowns, 3)}.`));
      break;
    }
    case 2: {
      blocks.push(edge.protocol ? fact(`Protocol: ${esc(edge.protocol, 80)}.`, refs) : unknown('The protocol is not determined from static analysis.'));
      if (methodData || (edge.kind === 'invokes-ai' && !edge.data)) {
        // e.g. "messages.create" is the API method, not the data that is sent
        if (methodData) blocks.push(fact(`API method called: ${code(methodData, 80)}.`, refs));
        const req = aiRequestFields(ctx, refs.find((r) => r.startLine));
        const r0 = refs.find((r) => r.startLine);
        if (req && r0) {
          blocks.push(
            inference(
              `The request is built with these fields (pattern match on ${loc({ path: r0.path, startLine: req.from, endLine: req.to })}): ${joinList(req.fields.map((f) => code(f, 30)), 10)}. Their values are assembled at runtime, so the exact content sent is not determined statically.`,
              [{ ...r0, startLine: req.from, endLine: req.to }],
            ),
          );
        } else blocks.push(unknown('The data sent with this call (prompt, messages, tools) is not determined statically.'));
      } else if (edge.data) blocks.push(fact(`Data transferred: ${esc(edge.data, 300)}.`, refs));
      else if (typeOnly) blocks.push(fact(`No data is passed to ${esc(target.name)}: the references import or construct ${joinList(typeOnly.names.map((n) => code(n, 50)), 4)}.`, refs));
      else if (routeDocs.length || stepData.length) {
        for (const d of routeDocs.slice(0, 4)) blocks.push(blk('documented', `Route documentation (${loc(d.ref)}): “${esc(d.text, 200)}”`, [d.ref]));
        if (stepData.length) blocks.push(fact(`Request data recorded on the mapped flow steps: ${joinList(stepData.map((x) => code(x, 80)), 4)}.`, onEdge.map(({ step }) => step.ref)));
      } else blocks.push(unknown('The payload/data shape crossing this relationship is not determined.'));
      if (detail.underlying.length) {
        const aggregated = detail.underlying.every((u) => u.description === edge.label) || detail.underlying.some((u) => /\+\d+ more/.test(u.description));
        blocks.push(
          fact(
            `Underlying references (${plural(detail.underlying.length, 'reference')}${edge.aggregatedFrom ? `, aggregated from ${plural(edge.aggregatedFrom, 'lower-level relation')}` : ''}):\n\n${bullets(
              detail.underlying.map((u) => `${aggregated ? refLabel(ctx, edge, u.ref) : esc(u.description, 120)} — ${loc(u.ref)}`),
              lim + 2,
            )}`,
            detail.underlying.map((u) => u.ref),
          ),
        );
      }
      break;
    }
    case 3: {
      if (onEdge.length) {
        blocks.push(
          fact(
            `Where it happens in flows:\n\n${bullets(
              onEdge.map(({ flow, step }) => `${esc(flow.name, 60)} — **${esc(step.title, 80)}** (${step.kind}): ${esc(step.description, 160)}${transitionsText(flow, step)}`),
              lim,
            )}`,
            onEdge.map(({ step }) => step.ref ?? step.evidence.refs[0]),
          ),
        );
      } else blocks.push(unknown('No mapped flow step crosses this relationship, so its runtime sequence is not available.'));
      blocks.push(
        edge.async
          ? fact('It is asynchronous: the sender does not wait for the receiver to finish.', refs)
          : inference('No asynchronous hand-off was detected; it is treated as a synchronous call where the caller waits for the result.', refs.slice(0, 1)),
      );
      const errors = onEdge.filter(({ step }) => step.kind === 'error' || step.next.some((t) => t.kind === 'error'));
      blocks.push(
        errors.length
          ? fact(`Error behaviour mapped: ${joinList(errors.map(({ flow, step }) => `${esc(step.title, 60)}${transitionsText(flow, step)}`), 3)}.`, errors.map(({ step }) => step.ref))
          : unknown('Error behaviour across this relationship (what happens if the target fails or is slow) was not determined.'),
      );
      break;
    }
    case 4: {
      const cid = edgeConcept(edge, target);
      const c = lib.concept(cid);
      if (c) blocks.push(...conceptBlocks(c, 4, 700));
      else blocks.push(unknown(`CodeAtlas's concept library has no foundation entry for a ${edge.kind} relationship.`));
      break;
    }
    default: {
      blocks.push(
        fact(
          `Coupling: ${plural(refs.length || edge.weight, 'underlying reference')}${edge.crossCutting ? '; marked cross-cutting (used across many parts)' : ''}. Changing ${esc(target.name)}'s interface affects ${esc(source.name)}.`,
          refs,
        ),
      );
      if (target.external && !onEdge.some(({ step }) => step.kind === 'error' || step.next.some((t) => t.kind === 'error'))) {
        blocks.push(inference(`${esc(target.name)} is external and no error path was mapped for calls to it: an outage or slow response there would propagate to ${esc(source.name)}.`, refs.slice(0, 1)));
      }
      if (!edge.async && (edge.kind === 'http' || edge.kind === 'invokes-ai')) {
        blocks.push(general('Synchronous remote calls couple the caller to the callee’s latency and availability; queues or caching trade that coupling for eventual consistency and extra moving parts.'));
      }
      const c = lib.concept(edgeConcept(edge, target));
      if (c && (c.tradeoffs.length || c.failureModes.length)) {
        blocks.push(general(`**${c.name}** trade-offs (general knowledge):\n\n${bullets([...c.tradeoffs.slice(0, 3), ...c.failureModes.slice(0, 2)], 5)}`));
      }
    }
  }

  if (opts.variant === 'shorter') blocks.splice(3);
  const cid = edgeConcept(edge, target);
  const jumps: Jump[] = [
    { label: `Show ${source.name}`, target: { type: 'node', nodeId: source.id } },
    { label: `Show ${target.name}`, target: { type: 'node', nodeId: target.id } },
    ...flows.slice(0, 3).map((f) => ({ label: `Walk through flow: ${f.name}`, target: { type: 'flow' as const, flowId: f.id } })),
    ...refs.slice(0, 1).map((r) => ({ label: `Open ${r.path}`, target: { type: 'code' as const, path: r.path, startLine: r.startLine, endLine: r.endLine } })),
  ];
  if (cid && lib.concept(cid)) jumps.push({ label: `Concept: ${conceptName(cid)}`, target: { type: 'concept', conceptId: cid } });
  return {
    title: titleFor(`${source.name} → ${target.name}`, opts.depth, opts.variant),
    blocks,
    jumps: dedupeJumps(jumps),
    prerequisites: cid && lib.concept(cid) ? prerequisiteOrder([cid], ctx.mastery).ordered.slice(0, 6) : [],
  };
}
