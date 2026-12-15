/**
 * Offline node explanations (FR-08/FR-10): composed from analysis facts + curated concept library.
 * Each depth answers a different teaching objective (AC-06) - not longer/shorter versions of one text:
 *   D0 everyday role, D1 project role & relationships, D2 files/symbols/routes/data/technologies,
 *   D3 mechanism (flow steps, calls, branches, errors), D4 foundations (concepts, prerequisites),
 *   D5 trade-offs (dependents, failure points, missing handling, curated alternatives).
 */
import type { AnswerBlock, ArchLevel, ArchNode, Depth, EntryPoint, ExplainVariant, ExplanationStyle, Flow, FlowStep, Layer, NodeKind, SymbolInfo, TechnologyInstance } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import {
  derived,
  enclosingSymbol,
  fileLines,
  fileRef,
  incoming,
  linkedTests,
  nodeConceptIds,
  nodeEntryPoints,
  nodeFilePaths,
  nodeFlows,
  nodeSymbols,
  nodeTechs,
  outgoing,
  stepsInNode,
  symbolForNode,
  symbolRef,
  KIND_CONCEPT,
} from './graph.js';
import { lib, queries } from './safe.js';
import { conceptBlocks, conceptName, mathConcepts, prerequisiteOrder } from './concepts.js';
import { findTimeoutRetry, hasErrorHandling } from './patterns.js';
import { isTransactionStep, stepOrdinal } from './flow-paths.js';
import { docStatements, fitsLanguages, languagesOf, symbolDisplay } from './evidence.js';
import {
  blk,
  bullets,
  code,
  dedupeJumps,
  esc,
  fact,
  general,
  illustrative,
  inference,
  joinList,
  loc,
  lowerFirst,
  plural,
  unknown,
  type Jump,
} from './util.js';

export interface ComposeOptions {
  depth: Depth;
  variant: ExplainVariant;
  style: ExplanationStyle;
}

export interface Composed {
  title: string;
  blocks: AnswerBlock[];
  jumps: Jump[];
  prerequisites: string[];
}

export const VARIANT_LABEL: Record<ExplainVariant, string> = {
  default: '',
  simpler: 'simpler',
  deeper: 'deeper',
  concrete: 'concrete',
  formal: 'formal',
  shorter: 'shorter',
  math: 'math',
  'line-by-line': 'line by line',
};

export function titleFor(name: string, depth: Depth, variant: ExplainVariant): string {
  const v = VARIANT_LABEL[variant];
  return `${name} — ${DEPTH_LABELS[depth]}${v && variant !== 'simpler' && variant !== 'deeper' ? ` (${v})` : ''}`;
}

const KIND_PHRASE: Record<NodeKind, string> = {
  system: 'the whole application, seen from the outside',
  actor: 'someone or something that uses the system',
  external: 'an outside service that this project talks to but does not contain',
  client: 'the part people see and click on: it shows information and sends their actions to the rest of the system',
  service: 'a program that waits for requests and answers them',
  worker: 'a background helper that processes jobs without anyone waiting on it',
  cli: 'a program you run by typing a command',
  library: 'a shared toolbox of code that other parts reuse',
  pipeline: 'an assembly line that moves data through a series of processing steps',
  notebook: 'an interactive document that mixes code, results and notes',
  datastore: 'the place where the application keeps information so it is still there later',
  cache: 'a short-term memory that keeps recently used answers close at hand so they can be returned faster',
  queue: 'a waiting line where work is dropped off to be handled later',
  'ai-service': 'a part that sends text to an AI model and uses what comes back',
  component: 'a group of related code that takes care of one area of responsibility',
  crosscutting: 'shared plumbing used by many parts (for example configuration, logging or security checks)',
  'test-suite': 'a set of automated checks that confirm the code behaves as expected',
  config: 'settings that tell the application how to run',
  deployment: 'instructions for packaging and starting the application',
  file: 'one source file',
  class: 'a blueprint that bundles data together with the actions that work on it',
  function: 'a named set of instructions that does one job when it is called',
  endpoint: 'an address on the server that answers one kind of request',
  job: 'a task that runs on a schedule or when something triggers it',
};

const LEVEL_PHRASE: Record<ArchLevel, string> = {
  A0: 'This is the outermost view of the system.',
  A1: 'It is one of the main runnable or deployable units of the project.',
  A2: 'It is a component: a group of related files inside a larger unit.',
  A3: 'It is a single file.',
  A4: 'It is a single piece of code (such as a function or class) inside a file.',
};

const LAYER_PHRASE: Record<Layer, string> = {
  actor: 'outside the software',
  interface: 'where requests or people enter the system',
  application: 'where the work of a feature is coordinated',
  domain: 'where the core rules of the problem live',
  data: 'where information is stored and retrieved',
  ai: 'where AI models are used',
  infrastructure: 'the machinery that runs and connects everything',
  external: 'outside this repository',
  crosscutting: 'shared across many parts',
  test: 'the automated checks',
  tooling: 'developer tooling and scripts',
};

const ANALOGY: Partial<Record<NodeKind, string>> = {
  client: 'like the front counter of a shop — it is where customers place orders and see results, while the real work happens in the back.',
  service: 'like a kitchen that takes order tickets, prepares the dish and sends it back out.',
  worker: 'like staff working through a pile of tasks in the back office while the front desk keeps serving customers.',
  cli: 'like a vending machine panel: you type a command, it carries out that one action.',
  library: 'like a shared toolbox that several workers borrow from.',
  pipeline: 'like a factory conveyor belt where each station does one step to the material passing by.',
  datastore: 'like a well-organised filing cabinet: things are put in labelled folders so they can be found again later.',
  cache: 'like keeping the most-requested files on your desk instead of walking to the archive every time.',
  queue: 'like a ticket line at a deli counter: requests wait their turn and are served in order.',
  'ai-service': 'like asking a very well-read assistant a question and using their written reply.',
  external: 'like a supplier the shop orders from: you rely on it, but you cannot see inside its warehouse.',
  component: 'like one department in a company, responsible for one kind of work.',
  crosscutting: 'like the building’s electricity and plumbing: every room uses it.',
  'test-suite': 'like a checklist an inspector runs through before signing off.',
  config: 'like the settings panel on an appliance.',
  deployment: 'like the packing and shipping instructions for a product.',
  class: 'like a form template: each filled-in copy holds its own data, and the template defines what you can do with it.',
  function: 'like a recipe step: give it ingredients (inputs), it produces a result (output).',
  endpoint: 'like a specific service window at a government office: each window handles one kind of request.',
  job: 'like an alarm clock that starts a chore at set times.',
  file: 'like one chapter of a book.',
};

interface NodeFacts {
  inc: { edge: import('@codeatlas/shared').ArchEdge; node: ArchNode }[];
  out: { edge: import('@codeatlas/shared').ArchEdge; node: ArchNode }[];
  flows: Flow[];
  techs: TechnologyInstance[];
  eps: EntryPoint[];
  files: string[];
  syms: SymbolInfo[];
  lim: number;
}

function gather(ctx: KnowledgeContext, node: ArchNode, lim: number): NodeFacts {
  return {
    inc: incoming(ctx, node.id).filter((x) => x.edge.kind !== 'tests'),
    out: outgoing(ctx, node.id),
    flows: nodeFlows(ctx, node),
    techs: nodeTechs(ctx, node),
    eps: nodeEntryPoints(ctx, node),
    files: nodeFilePaths(ctx, node),
    syms: nodeSymbols(ctx, node, lim + 2),
    lim,
  };
}

function firstRef(e: { evidence: { refs: import('@codeatlas/shared').SourceRef[] } }) {
  return e.evidence.refs[0];
}

function stepNumber(flow: Flow, step: FlowStep): number {
  return stepOrdinal(flow, step);
}

/** Curated general items (failure modes, trade-offs) that fit the node's languages ("Losing `this`" is JS-only). */
function fitting(ctx: KnowledgeContext, node: ArchNode, items: string[]): string[] {
  const langs = languagesOf(ctx, nodeFilePaths(ctx, node).slice(0, 200));
  return items.filter((t) => fitsLanguages(t, langs));
}

/** Design notes the repository documents in the node's own files (module docstrings / comments). */
const NOTE_RE = /\b(no|not|never|without|instead|because|trade-?offs?|simple|simpler|exact|brute[- ]force|approximat\w*|stand-?in|deliberately|limitation|fast enough|only)\b/i;

function documentedDesignNotes(ctx: KnowledgeContext, node: ArchNode, max = 6): AnswerBlock[] {
  const files = nodeFilePaths(ctx, node);
  if (!files.length || files.length > 60) return [];
  const paths = new Set(files);
  // round-robin over the files so one long docstring does not crowd out the others
  const byFile = new Map<string, ReturnType<typeof docStatements>>();
  for (const st of docStatements(ctx)) {
    if (st.source !== 'comment' || !paths.has(st.path) || !NOTE_RE.test(st.text) || st.text.length < 25 || st.text.length > 320) continue;
    byFile.set(st.path, [...(byFile.get(st.path) ?? []), st]);
  }
  const found: ReturnType<typeof docStatements> = [];
  for (let round = 0; found.length < max && round < 3; round++) {
    for (const list of byFile.values()) if (list[round] && found.length < max) found.push(list[round]);
  }
  if (!found.length) return [];
  return [
    blk(
      'documented',
      `Design notes documented in the code (what the repository says about its own choices and limits):\n\n${bullets(found.map((st) => `“${esc(st.text, 300)}” (${loc({ path: st.path, startLine: st.startLine, endLine: st.endLine })})`), max)}`,
      found.map((st) => fileRef(ctx, st.path, st.startLine, st.endLine)).filter((r): r is NonNullable<typeof r> => Boolean(r)),
    ),
  ];
}

function stepTitle(flow: Flow, id: string): string {
  return flow.steps.find((s) => s.id === id)?.title ?? id;
}

/** Non-normal transitions rendered as " → error when `x` to “title”". */
export function transitionsText(flow: Flow, step: FlowStep): string {
  const parts = step.next
    .filter((t) => t.kind !== 'normal' || t.condition)
    .map((t) => `${t.kind}${t.condition ? ` when ${code(t.condition, 100)}` : ''} → “${esc(stepTitle(flow, t.stepId), 80)}”`);
  return parts.length ? ` (${parts.join('; ')})` : '';
}

/** One entry per step source location (the same step appears in every flow that passes through it). */
function dedupeSteps(items: { f: Flow; s: FlowStep }[]): { f: Flow; s: FlowStep; flows: string[] }[] {
  const out = new Map<string, { f: Flow; s: FlowStep; flows: string[] }>();
  for (const { f, s } of items) {
    const k = s.ref?.startLine ? `${s.title}|${s.ref.path}:${s.ref.startLine}` : `${f.id}|${s.id}`;
    const cur = out.get(k);
    if (cur) {
      if (!cur.flows.includes(f.name)) cur.flows.push(f.name);
    } else out.set(k, { f, s, flows: [f.name] });
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------
// Depth composers
// ---------------------------------------------------------------------------

function d0(ctx: KnowledgeContext, node: ArchNode, g: NodeFacts, opts: ComposeOptions): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  blocks.push(fact(`**${esc(node.name)}** is ${KIND_PHRASE[node.kind] ?? 'one part of the project'}. ${LEVEL_PHRASE[node.level]}`, node.evidence.refs));
  if (node.external) {
    blocks.push(fact('Its own code is not part of this repository — the project only talks to it from the outside.', g.inc.map((x) => firstRef(x.edge))));
  }
  if (g.flows.length) {
    const acts = g.flows.slice(0, 4).map((f) => `“${esc(lowerFirst(f.name), 80)}”`);
    blocks.push(fact(`What people notice: it does part of the work behind ${joinList(acts, 4)}.`, g.flows.map((f) => f.trigger.ref ?? f.evidence.refs[0])));
  } else if (g.eps.length) {
    blocks.push(fact(`It is a starting point: work begins here when ${joinList(g.eps.slice(0, 3).map((e) => code(e.name)))} is triggered.`, g.eps.map((e) => e.ref)));
  } else if (node.kind !== 'actor' && node.kind !== 'system') {
    blocks.push(unknown(`No end-to-end feature flow through ${esc(node.name)} was mapped, so what a user would notice from it cannot be determined from this snapshot.`));
  }
  if (g.inc.length) {
    // one part can depend on this one in several ways (several edges): name it once
    const names = [...new Set(g.inc.map((x) => `**${esc(x.node.name)}**`))];
    blocks.push(fact(`Other parts rely on it: ${joinList(names, 3)} ${names.length > 1 ? 'use' : 'uses'} it.`, g.inc.slice(0, 3).map((x) => firstRef(x.edge))));
  }
  if (opts.style !== 'formal' && opts.variant !== 'formal' && ANALOGY[node.kind]) {
    blocks.push(illustrative(`Analogy: ${esc(node.name)} is ${ANALOGY[node.kind]}`));
  }
  return blocks;
}

function d1(ctx: KnowledgeContext, node: ArchNode, g: NodeFacts): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  const crumbs = queries
    .breadcrumb(ctx, node.id)
    .filter((c) => c.id !== node.id)
    .map((c) => esc(c.name, 60));
  const role = `${esc(node.summary || `${node.kind} ${node.name}`, 400)}\n\nKind: ${node.kind} · level ${node.level} · ${node.layer} layer (${LAYER_PHRASE[node.layer] ?? node.layer})${crumbs.length ? ` · part of ${crumbs.join(' › ')}` : ''}.`;
  if (node.evidence.status === 'source-confirmed' || node.evidence.status === 'runtime-observed') {
    blocks.push(fact(role, node.evidence.refs));
  } else {
    blocks.push(inference(`${role}\n\nWhy this is ${node.evidence.status}: ${esc(node.evidence.rationale ?? 'the classification is heuristic', 240)}`, node.evidence.refs));
  }
  if (node.documented) {
    blocks.push(blk('documented', `Documented purpose (from the repository's own documentation): “${esc(node.documented.text, 500)}”`, [node.documented.ref]));
  }
  if (node.aiSummary) {
    blocks.push(
      inference(
        `AI-written summary generated during analysis by ${esc(node.aiSummary.model, 60)} (not verified by static analysis): ${esc(node.aiSummary.text, 600)}`,
        node.aiSummary.refs,
      ),
    );
  }
  if (g.inc.length) {
    blocks.push(
      fact(
        `Used by ${plural(g.inc.length, 'part')}:\n\n${bullets(
          g.inc.map((x) => `**${esc(x.node.name)}** — ${esc(x.edge.label || x.edge.kind, 100)}`),
          g.lim,
        )}`,
        g.inc.map((x) => firstRef(x.edge)),
      ),
    );
  }
  if (g.out.length) {
    blocks.push(
      fact(
        `Uses ${plural(g.out.length, 'part')}:\n\n${bullets(
          g.out.map((x) => `**${esc(x.node.name)}** — ${esc(x.edge.label || x.edge.kind, 100)}${x.node.external ? ' (external)' : ''}`),
          g.lim,
        )}`,
        g.out.map((x) => firstRef(x.edge)),
      ),
    );
  }
  if (!g.inc.length && !g.out.length) {
    blocks.push(unknown(`No incoming or outgoing relationships were detected for ${esc(node.name)} in the analyzed source.`));
  }
  if (g.flows.length) {
    blocks.push(
      fact(
        `Takes part in ${plural(g.flows.length, 'flow')}:\n\n${bullets(
          g.flows.map((f) => `**${esc(f.name)}** (${code(f.technicalName)})${f.status === 'partial' ? ' — partially mapped' : ''}`),
          g.lim,
        )}`,
        g.flows.map((f) => f.trigger.ref ?? f.evidence.refs[0]),
      ),
    );
  }
  if (g.eps.length) {
    blocks.push(fact(`Entry points hosted here: ${joinList(g.eps.map((e) => code(e.name)), g.lim)}.`, g.eps.map((e) => e.ref)));
  }
  return blocks;
}

function d2(ctx: KnowledgeContext, node: ArchNode, g: NodeFacts): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  const inv = derived(ctx).inventory;
  if (g.files.length) {
    const items = g.files.map((p) => {
      const f = inv.get(p);
      return `${code(p, 140)}${f ? ` — ${plural(f.lines, 'line')}${f.language ? `, ${f.language}` : ''}${f.redactions ? `, ${plural(f.redactions, 'redacted value')}` : ''}` : ''}`;
    });
    blocks.push(fact(`Lives in ${plural(g.files.length, 'file')}:\n\n${bullets(items, g.lim + 2)}`, g.files.slice(0, g.lim).map((p) => fileRef(ctx, p))));
  } else if (!node.external) {
    blocks.push(unknown(`No source files are mapped to ${esc(node.name)} in this snapshot.`));
  }
  if (g.syms.length) {
    blocks.push(
      fact(
        `Key code (${node.level === 'A1' || node.level === 'A2' ? 'exported and most-connected symbols' : 'symbols'}):\n\n${bullets(
          g.syms.map(
            (s) =>
              `${code(symbolDisplay(s), 140)} — ${s.kind}${s.isAsync ? ', async' : ''}${s.exported ? ', exported' : ''} in ${loc(s)}${s.doc ? `: ${esc(s.doc, 120)}` : ''}`,
          ),
          g.lim + 2,
        )}`,
        g.syms.map((s) => symbolRef(ctx, s)),
      ),
    );
  }
  const routes = g.eps.filter((e) => e.kind === 'http-route');
  if (routes.length) {
    blocks.push(
      fact(
        `HTTP routes handled here:\n\n${bullets(routes.map((r) => `${code(`${r.method ?? ''} ${r.route ?? r.name}`.trim())} → ${loc(r.ref)}`), g.lim + 2)}`,
        routes.map((r) => r.ref),
      ),
    );
  }
  const otherEps = g.eps.filter((e) => e.kind !== 'http-route');
  if (otherEps.length) {
    blocks.push(fact(`Other entry points: ${joinList(otherEps.map((e) => `${code(e.name)} (${e.kind})`), g.lim)}.`, otherEps.map((e) => e.ref)));
  }
  const dataEdges = g.out.filter((x) => x.edge.kind === 'reads' || x.edge.kind === 'writes');
  // each data-access site once (the same step appears in every flow that passes through it)
  const dataSteps = dedupeSteps(g.flows.flatMap((f) => stepsInNode(ctx, f, node).filter((s) => s.kind === 'read' || s.kind === 'write').map((s) => ({ f, s })))).map((x) => x.s);
  if (dataEdges.length || dataSteps.length) {
    const lines = [
      ...dataEdges.map(
        (x) =>
          `${x.edge.kind} **${esc(x.node.name)}**${x.edge.data ? ` — data: ${esc(x.edge.data, 120)}` : ''}${x.edge.description ? ` — ${esc(x.edge.description, 140)}` : ''}`,
      ),
      ...dataSteps.map((s) =>
        isTransactionStep(ctx, s)
          ? `transaction: ${esc(s.title, 80)} — opens a database transaction around the writes that follow it${s.ref ? ` (${loc(s.ref)})` : ''}`
          : `${s.kind}: ${esc(s.title, 80)} — ${esc(s.description, 160)}${s.ref ? ` (${loc(s.ref)})` : ''}`,
      ),
    ];
    blocks.push(fact(`Data access:\n\n${bullets(lines, g.lim + 2)}`, [...dataEdges.map((x) => firstRef(x.edge)), ...dataSteps.map((s) => s.ref ?? s.evidence.refs[0])]));
  }
  const calls = g.out.filter((x) => x.edge.kind === 'http' || x.edge.kind === 'invokes-ai' || x.edge.kind === 'publishes' || x.edge.kind === 'consumes' || (x.node.external && x.edge.kind !== 'reads' && x.edge.kind !== 'writes'));
  if (calls.length) {
    blocks.push(
      fact(
        `Calls across a boundary:\n\n${bullets(
          calls.map((x) => `${x.edge.kind} → **${esc(x.node.name)}**${x.edge.protocol ? ` over ${esc(x.edge.protocol, 40)}` : ''}${x.edge.async ? ' (asynchronous)' : ''}`),
          g.lim,
        )}`,
        calls.map((x) => firstRef(x.edge)),
      ),
    );
  }
  if (g.techs.length) {
    const files = new Set(g.files);
    const techRefs = g.techs.flatMap((t) => {
      const local = t.usageSites.filter((u) => files.has(u.path));
      return (local.length ? local : t.usageSites.length ? t.usageSites : t.declaredIn).slice(0, 1);
    });
    blocks.push(
      fact(
        `Technologies used here:\n\n${bullets(
          g.techs.map((t) => {
            const local = t.usageSites.filter((u) => files.has(u.path));
            const where = local[0] ?? t.usageSites[0];
            return `**${esc(t.name)}**${t.version ? ` ${code(t.version, 30)}` : ''} (${t.category}) — ${
              t.used ? `referenced from source${where ? `, e.g. ${loc(where)}` : ''}` : 'declared in a manifest but not referenced from analyzed source'
            }`;
          }),
          g.lim + 2,
        )}`,
        techRefs,
      ),
    );
  }
  const tests = linkedTests(ctx, node);
  if (tests.direct.length) {
    blocks.push(fact(`Tests that exercise it: ${joinList(tests.direct.map((p) => code(p, 100)), g.lim)}.`, tests.direct.slice(0, g.lim).map((p) => fileRef(ctx, p))));
  } else if (tests.viaParent) {
    blocks.push(
      fact(
        `No test references it directly; tests of the enclosing **${esc(tests.viaParent.parent.name)}** may exercise it indirectly: ${joinList(tests.viaParent.tests.map((p) => code(p, 100)), g.lim)}.`,
        tests.viaParent.tests.slice(0, g.lim).map((p) => fileRef(ctx, p)),
      ),
    );
  }
  return blocks;
}

function d3(ctx: KnowledgeContext, node: ArchNode, g: NodeFacts): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  let anySteps = false;
  for (const f of g.flows.slice(0, 3)) {
    const steps = stepsInNode(ctx, f, node)
      .filter((s) => !s.isSubstep)
      .slice(0, 8);
    if (!steps.length) continue;
    anySteps = true;
    const lines = steps.map(
      (s) => `**${stepNumber(f, s)}. ${esc(s.title, 90)}** (${s.kind}) — ${esc(s.description, 200)}${transitionsText(f, s)}`,
    );
    blocks.push(fact(`In **${esc(f.name)}** (${code(f.technicalName)}), this part performs:\n\n${bullets(lines, 8)}`, steps.map((s) => s.ref ?? s.evidence.refs[0])));
  }
  if (!anySteps) {
    blocks.push(unknown(`No mapped flow passes through ${esc(node.name)}, so its runtime sequence is not available from this snapshot.`));
  }

  const d = derived(ctx);
  const callOut = g.out.filter((x) => x.edge.kind === 'calls');
  if (callOut.length) {
    blocks.push(
      fact(`Hands work to: ${joinList(callOut.map((x) => `**${esc(x.node.name)}**${x.edge.async ? ' (async)' : ''}`), g.lim)}.`, callOut.map((x) => firstRef(x.edge))),
    );
  }
  const own = node.level === 'A3' || node.level === 'A4' ? nodeSymbols(ctx, node, 30) : [];
  const callees = [...new Set(own.flatMap((s) => s.calls))]
    .map((id) => d.symbolById.get(id))
    .filter((s): s is SymbolInfo => Boolean(s));
  if (callees.length) {
    blocks.push(fact(`Resolved calls made from this code: ${joinList(callees.map((s) => code(s.qualifiedName, 80)), 8)}.`, callees.slice(0, 6).map((s) => symbolRef(ctx, s))));
  }
  const unresolved = [...new Set(own.flatMap((s) => s.unresolvedCalls))];
  if (unresolved.length) {
    blocks.push(
      unknown(
        `${plural(unresolved.length, 'call')} could not be resolved statically (e.g. ${joinList(unresolved.slice(0, 4).map((u) => code(u, 60)), 4)}); what they do is not determined from this snapshot.`,
        own.slice(0, 2).map((s) => symbolRef(ctx, s)).filter((r): r is NonNullable<typeof r> => Boolean(r)),
      ),
    );
  }

  const decisions = dedupeSteps(
    g.flows.flatMap((f) =>
      stepsInNode(ctx, f, node)
        .filter((s) => s.kind === 'decision' || s.kind === 'validate' || s.kind === 'error' || s.next.some((t) => t.kind === 'branch' || t.kind === 'error'))
        .map((s) => ({ f, s })),
    ),
  );
  if (decisions.length) {
    blocks.push(
      fact(
        `Decisions and error handling found (each listed once, with the flows it appears in):\n\n${bullets(
          decisions.map(({ f, s, flows }) => `${esc(s.title, 90)} (${s.kind})${transitionsText(f, s)}${s.ref ? ` — ${loc(s.ref)}` : ''}${flows.length > 1 ? ` — in ${plural(flows.length, 'flow')}` : ''}`),
          g.lim + 2,
        )}`,
        decisions.map(({ s }) => s.ref ?? s.evidence.refs[0]),
      ),
    );
  } else {
    const errLines = errorHandlingLines(ctx, node);
    if (errLines.length) {
      blocks.push(
        inference(
          `No branch or error steps were mapped in flows, but a pattern check of the source finds error-handling constructs (try/catch/except) at ${joinList(errLines.map((r) => loc(r)), 4)}.`,
          errLines,
        ),
      );
    } else {
      blocks.push(unknown(`No branch or error-handling steps were mapped for ${esc(node.name)} in the analyzed flows.`));
    }
  }

  const asyncSteps = g.flows.flatMap((f) => stepsInNode(ctx, f, node).filter((s) => s.kind === 'async-handoff'));
  const asyncEdges = g.out.filter((x) => x.edge.async);
  if (asyncSteps.length || asyncEdges.length) {
    blocks.push(
      fact(
        `Asynchronous hand-offs: ${joinList(
          [...asyncEdges.map((x) => `${x.edge.kind} → **${esc(x.node.name)}**`), ...asyncSteps.map((s) => esc(s.title, 80))],
          g.lim,
        )}. Work after a hand-off is not guaranteed to run immediately or in order.`,
        [...asyncEdges.map((x) => firstRef(x.edge)), ...asyncSteps.map((s) => s.ref)],
      ),
    );
  }

  const primary = nodeConceptIds(ctx, node)
    .map((id) => lib.concept(id))
    .find((c) => c && c.depths[3]);
  if (primary) blocks.push(...conceptBlocks(primary, 3, 600, `**${primary.name}**, in general (not specific to this repository)`));
  return blocks;
}

function errorHandlingLines(ctx: KnowledgeContext, node: ArchNode): import('@codeatlas/shared').SourceRef[] {
  if (node.level !== 'A3' && node.level !== 'A4') return [];
  const out: import('@codeatlas/shared').SourceRef[] = [];
  const sym = symbolForNode(ctx, node);
  const paths = sym ? [sym.path] : nodeFilePaths(ctx, node).slice(0, 3);
  for (const p of paths) {
    const lines = fileLines(ctx, p);
    if (!lines) continue;
    const from = sym ? sym.startLine : 1;
    const to = sym ? sym.endLine : lines.length;
    for (let ln = from; ln <= to && out.length < 4; ln++) {
      if (hasErrorHandling([lines[ln - 1] ?? ''])) {
        const r = fileRef(ctx, p, ln, ln);
        if (r) out.push(r);
      }
    }
  }
  return out;
}

function d4(ctx: KnowledgeContext, node: ArchNode, opts: ComposeOptions): { blocks: AnswerBlock[]; prerequisites: string[] } {
  const blocks: AnswerBlock[] = [];
  const detected = nodeConceptIds(ctx, node, false);
  const kindId = KIND_CONCEPT[node.kind];
  const ids = detected.length ? detected : kindId ? [kindId] : [];
  const concepts = ids
    .map((id) => lib.concept(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
    .slice(0, opts.variant === 'shorter' ? 2 : 4);
  if (!concepts.length) {
    blocks.push(unknown(`CodeAtlas's concept library has no entry linked to ${esc(node.name)}, so no foundations can be listed for it.`));
    return { blocks, prerequisites: [] };
  }
  if (!detected.length) {
    blocks.push(general(`No specific concept was detected for ${esc(node.name)}; below is general background for this kind of part (${node.kind}).`));
  }
  for (const c of concepts) {
    const inst = ctx.bundle.conceptInstances.find((i) => i.conceptId === c.id && (i.nodeIds.includes(node.id) || detected.includes(c.id)));
    if (inst && inst.nodeIds.includes(node.id)) {
      const text = `In this project, **${esc(c.name)}** appears here as: ${esc(inst.role, 300)}`;
      blocks.push(
        inst.evidence.status === 'source-confirmed' || inst.evidence.status === 'runtime-observed'
          ? fact(text, inst.refs)
          : inference(`${text} (heuristic detection: reading this code as ${esc(c.name)} is an inference)`, inst.refs),
      );
    }
    blocks.push(...conceptBlocks(c, 4, 650));
  }
  const { ordered, known } = prerequisiteOrder(
    concepts.map((c) => c.id),
    ctx.mastery,
  );
  const prereqs = ordered.filter((id) => !concepts.some((c) => c.id === id));
  if (prereqs.length) {
    blocks.push(
      general(
        `Foundations to study first (in order): ${joinList(prereqs.map((id) => `**${esc(conceptName(id))}**`), 6)}.${
          known.length ? ` Already practiced or demonstrated: ${joinList(known.map((id) => esc(conceptName(id))), 4)}.` : ''
        }`,
      ),
    );
  }
  return { blocks, prerequisites: prereqs.slice(0, 8) };
}

function d5(ctx: KnowledgeContext, node: ArchNode, g: NodeFacts): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  const impact = queries.impact(ctx, node.id, 3);
  if (impact.length) {
    blocks.push(
      fact(
        `Change impact: ${plural(impact.length, 'part')} depend on it directly or transitively:\n\n${bullets(
          impact.map((i) => `**${esc(i.name)}** — distance ${i.distance}, via ${esc(i.via, 40)}`),
          g.lim + 2,
        )}`,
        g.inc.slice(0, 6).map((x) => firstRef(x.edge)),
      ),
    );
  } else {
    const sym = symbolForNode(ctx, node);
    const callers = sym ? (queries.symbolDetail(ctx, sym.id)?.callers ?? []) : [];
    if (callers.length) {
      blocks.push(
        fact(
          `Change impact: ${plural(callers.length, 'direct caller')} would be affected: ${joinList(callers.map((c) => `${code(c.qualifiedName, 70)} (${loc(c)})`), 5)}.`,
          callers.slice(0, 5).map((c) => symbolRef(ctx, c)),
        ),
      );
    } else {
      blocks.push(inference(`Static analysis found nothing in this snapshot that depends on ${esc(node.name)}. It may be an entry point, used dynamically, or unused.`));
    }
  }

  const critical: NodeKind[] = ['datastore', 'cache', 'queue', 'service', 'crosscutting', 'external', 'ai-service', 'library', 'config'];
  if (g.inc.length >= 3 && (critical.includes(node.kind) || node.level === 'A1')) {
    blocks.push(
      inference(
        `Potential single point of failure: ${plural(g.inc.length, 'part')} depend on it directly (${joinList(g.inc.map((x) => esc(x.node.name)), 4)}). If it is unavailable or its contract changes, all of them are affected.`,
        g.inc.slice(0, 4).map((x) => firstRef(x.edge)),
      ),
    );
  }

  const unhandled = new Map<string, { sym: SymbolInfo; refs: import('@codeatlas/shared').SourceRef[]; flows: Set<string> }>();
  for (const f of g.flows) {
    const writes = stepsInNode(ctx, f, node).filter((s) => s.kind === 'write');
    if (!writes.length) continue;
    if (!f.hasErrorPath) {
      blocks.push(
        inference(
          `Flow **${esc(f.name)}** writes data here but no error path was mapped for the flow; a failed write may surface as an unhandled error. (Inference from the mapped flow, not observed behaviour.)`,
          writes.map((s) => s.ref),
        ),
      );
    }
    for (const w of writes) {
      if (!w.ref?.startLine) continue;
      const sym = enclosingSymbol(ctx, w.ref.path, w.ref.startLine);
      const lines = fileLines(ctx, w.ref.path);
      if (!sym || !lines || hasErrorHandling(lines.slice(sym.startLine - 1, sym.endLine))) continue;
      const cur = unhandled.get(sym.id) ?? { sym, refs: [], flows: new Set<string>() };
      if (!cur.refs.some((r) => r.path === w.ref!.path && r.startLine === w.ref!.startLine)) cur.refs.push(w.ref);
      cur.flows.add(f.name);
      unhandled.set(sym.id, cur);
    }
  }
  for (const u of [...unhandled.values()].slice(0, 4)) {
    blocks.push(
      inference(
        `No try/catch (or equivalent) was found in ${code(u.sym.qualifiedName, 80)} around its write${u.refs.length > 1 ? 's' : ''} at ${joinList(u.refs.slice(0, 4).map((r) => loc(r)), 4)} (pattern check on the source text; used in ${plural(u.flows.size, 'flow')}). An error there propagates to the caller.`,
        u.refs,
      ),
    );
  }

  const external = g.out.filter((x) => x.node.external || x.edge.kind === 'http' || x.edge.kind === 'invokes-ai');
  for (const x of external.slice(0, 3)) {
    const r = x.edge.evidence.refs.find((ref) => ref.startLine);
    if (!r?.startLine) continue;
    const sym = enclosingSymbol(ctx, r.path, r.startLine);
    const lines = fileLines(ctx, r.path);
    if (!lines) continue;
    const from = sym ? sym.startLine : Math.max(1, r.startLine - 15);
    const to = sym ? sym.endLine : Math.min(lines.length, r.startLine + 15);
    const hits = findTimeoutRetry(lines.slice(from - 1, to), from);
    if (hits.length) {
      blocks.push(
        inference(
          `Possible timeout/retry handling near the call to **${esc(x.node.name)}**: ${joinList(hits.slice(0, 3).map((h) => `${code(h.keyword, 30)} at line ${h.line}`), 3)} (pattern match; verify it applies to this call).`,
          hits.slice(0, 3).map((h) => fileRef(ctx, r.path, h.line, h.line)),
        ),
      );
    } else {
      blocks.push(
        inference(
          `No timeout or retry handling was found near the call to **${esc(x.node.name)}** (${loc(r)}; pattern check). A slow or failing dependency would directly delay or fail this path.`,
          [r],
        ),
      );
    }
  }

  const gaps = g.flows.filter((f) => f.status === 'partial').flatMap((f) => f.gaps.map((gp) => `${esc(f.name, 60)}: ${esc(gp, 160)}`));
  if (gaps.length) blocks.push(unknown(`Analysis gaps in flows through it:\n\n${bullets(gaps, 4)}`));

  const unusedDeps = g.techs.filter((t) => t.declared && !t.used);
  if (unusedDeps.length) {
    blocks.push(
      fact(
        `Declared but not referenced from analyzed source: ${joinList(unusedDeps.map((t) => `**${esc(t.name)}**`), 5)}. These may be unused, used dynamically, or used by files outside the analysis.`,
        unusedDeps.flatMap((t) => t.declaredIn.slice(0, 1)),
      ),
    );
  }

  blocks.push(...documentedDesignNotes(ctx, node));

  const concepts = nodeConceptIds(ctx, node)
    .map((id) => lib.concept(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
    .slice(0, 2);
  for (const c of concepts) {
    const parts: string[] = [];
    const tradeoffs = fitting(ctx, node, c.tradeoffs);
    const failures = fitting(ctx, node, c.failureModes);
    if (tradeoffs.length) parts.push(`Trade-offs:\n\n${bullets(tradeoffs, 3)}`);
    if (failures.length) parts.push(`Typical failure modes:\n\n${bullets(failures, 3)}`);
    if (c.alternatives.length) parts.push(`Alternatives: ${joinList(c.alternatives.map((a) => conceptName(a)), 4)}.`);
    if (parts.length) blocks.push(general(`**${c.name}** in general (not specific to this repository):\n\n${parts.join('\n\n')}`));
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// Variants
// ---------------------------------------------------------------------------

function concreteBlocks(ctx: KnowledgeContext, node: ArchNode, g: NodeFacts): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const examples = g.flows.flatMap((f) => stepsInNode(ctx, f, node).filter((s) => s.example && (s.example.input || s.example.output)).map((s) => ({ f, s })));
  for (const { f, s } of examples.slice(0, 2)) {
    out.push(
      illustrative(
        `Illustrative example for “${esc(s.title, 80)}” in ${esc(f.name, 60)} (not actual data):${s.example?.input ? ` input ${code(s.example.input, 160)}` : ''}${
          s.example?.output ? ` → output ${code(s.example.output, 160)}` : ''
        }`,
      ),
    );
  }
  const sym = g.syms[0];
  if (sym) out.push(fact(`Concretely, start reading at ${code(sym.qualifiedName, 80)} in ${loc(sym)}.`, [symbolRef(ctx, sym)]));
  const route = g.eps.find((e) => e.kind === 'http-route');
  if (route) out.push(fact(`A concrete trigger: a request to ${code(`${route.method ?? ''} ${route.route ?? route.name}`.trim())} reaches ${loc(route.ref)}.`, [route.ref]));
  if (!out.length) out.push(unknown(`No concrete example (sample step data, symbol or route) is available for ${esc(node.name)} in this snapshot.`));
  return out;
}

function formalBlocks(ctx: KnowledgeContext, node: ArchNode, g: NodeFacts): AnswerBlock[] {
  const out: AnswerBlock[] = [
    fact(
      `Formal classification: ${node.kind} at architecture level ${node.level}, ${node.layer} layer; ${plural(g.inc.length, 'incoming relationship')}, ${plural(
        g.out.length,
        'outgoing relationship',
      )}, ${plural(g.files.length, 'file')}, ${plural(g.flows.length, 'flow')}; evidence ${node.evidence.status} (${node.evidence.method}), confidence ${Math.round(node.confidence * 100)}%.`,
      node.evidence.refs,
    ),
  ];
  for (const id of nodeConceptIds(ctx, node).slice(0, 2)) {
    const c = lib.concept(id);
    if (c) out.push(general(`Definition — **${c.name}**: ${c.summary}`));
  }
  return out;
}

function mathBlocks(ctx: KnowledgeContext, node: ArchNode, depth: Depth): AnswerBlock[] {
  const ids = nodeConceptIds(ctx, node);
  const math = mathConcepts(ids);
  if (!math.length) {
    return [
      unknown(
        `No mathematical or statistical foundation is linked to ${esc(node.name)} in CodeAtlas's concept library. The closest foundations are: ${
          joinList(ids.slice(0, 4).map((id) => esc(conceptName(id))), 4) || 'none recorded'
        }.`,
      ),
    ];
  }
  return math.slice(0, 3).flatMap((c) => conceptBlocks(c, depth >= 4 ? depth : 4, 800));
}

/** Range used when a node is explained line by line (symbol range, or a single file). */
export function codeRangeForNode(ctx: KnowledgeContext, node: ArchNode): { path: string; startLine: number; endLine: number } | null {
  const sym = symbolForNode(ctx, node);
  if (sym) return { path: sym.path, startLine: sym.startLine, endLine: sym.endLine };
  const files = nodeFilePaths(ctx, node);
  if (node.level === 'A3' && files.length === 1) {
    const lines = fileLines(ctx, files[0]);
    if (lines) return { path: files[0], startLine: 1, endLine: lines.length };
  }
  return null;
}

export function nodeJumps(ctx: KnowledgeContext, node: ArchNode, g?: NodeFacts): Jump[] {
  const facts = g ?? gather(ctx, node, 6);
  const jumps: Jump[] = [{ label: `Show ${node.name} on the map`, target: { type: 'node', nodeId: node.id } }];
  for (const f of facts.flows.slice(0, 3)) jumps.push({ label: `Walk through flow: ${f.name}`, target: { type: 'flow', flowId: f.id } });
  const sym = facts.syms[0];
  if (sym) jumps.push({ label: `Open ${sym.qualifiedName}`, target: { type: 'code', path: sym.path, startLine: sym.startLine, endLine: sym.endLine } });
  else if (facts.files[0]) jumps.push({ label: `Open ${facts.files[0]}`, target: { type: 'code', path: facts.files[0] } });
  for (const id of nodeConceptIds(ctx, node).slice(0, 2)) {
    if (lib.concept(id)) jumps.push({ label: `Concept: ${conceptName(id)}`, target: { type: 'concept', conceptId: id } });
  }
  for (const x of [...facts.inc.slice(0, 1), ...facts.out.slice(0, 1)]) jumps.push({ label: `Relationship: ${x.edge.label || x.edge.kind}`, target: { type: 'edge', edgeId: x.edge.id } });
  return dedupeJumps(jumps, 10);
}

export function composeNodeExplanation(ctx: KnowledgeContext, node: ArchNode, opts: ComposeOptions): Composed {
  const lim = opts.variant === 'shorter' ? 3 : 6;
  const g = gather(ctx, node, lim);
  let blocks: AnswerBlock[];
  let prerequisites: string[] = [];
  switch (opts.depth) {
    case 0:
      blocks = d0(ctx, node, g, opts);
      break;
    case 1:
      blocks = d1(ctx, node, g);
      break;
    case 2:
      blocks = d2(ctx, node, g);
      break;
    case 3:
      blocks = d3(ctx, node, g);
      break;
    case 4: {
      const r = d4(ctx, node, opts);
      blocks = r.blocks;
      prerequisites = r.prerequisites;
      break;
    }
    default:
      blocks = d5(ctx, node, g);
  }

  if (opts.variant === 'concrete') blocks = [...concreteBlocks(ctx, node, g), ...blocks];
  if (opts.variant === 'formal') blocks = [...formalBlocks(ctx, node, g), ...blocks.filter((b) => b.type !== 'illustrative')];
  if (opts.variant === 'math') blocks = mathBlocks(ctx, node, opts.depth);
  if (opts.style === 'analogy' && opts.depth > 0 && opts.variant !== 'formal' && opts.variant !== 'shorter' && ANALOGY[node.kind]) {
    blocks.push(illustrative(`Analogy: ${esc(node.name)} is ${ANALOGY[node.kind]}`));
  }
  if (opts.variant === 'shorter') blocks = blocks.slice(0, 3);
  if (!blocks.length) blocks = [unknown(`Nothing more about ${esc(node.name)} could be determined at ${DEPTH_LABELS[opts.depth]} from this snapshot.`)];

  if (!prerequisites.length) {
    const ids = nodeConceptIds(ctx, node).filter((id) => lib.concept(id));
    prerequisites = prerequisiteOrder(ids, ctx.mastery).ordered.slice(0, 6);
  }
  return {
    title: titleFor(node.name, opts.depth, opts.variant),
    blocks,
    jumps: nodeJumps(ctx, node, g),
    prerequisites,
  };
}
