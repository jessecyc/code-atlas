/**
 * Offline Q&A engine (FR-16, AC-08): intent detection -> retrieval (query.search + scope boosting)
 * -> relevance gate (a target must match the question's subject terms, not just one shared word)
 * -> evidence-labelled answer blocks with refs, jumps and grounded follow-ups.
 *
 * When the snapshot has no evidence for the subject, the answer says so explicitly ("No evidence of
 * login was found ... I searched: ...") and quotes what the repository's own documentation states
 * about it ("Single user, no authentication."), instead of presenting loosely matching content as an
 * answer. Questions that try to make CodeAtlas follow repository instructions, reveal secrets or run
 * code get a fixed policy answer; no repository content is quoted in that case.
 */
import type {
  AnswerBlock,
  ArchEdge,
  ArchNode,
  AskScope,
  Concept,
  Depth,
  EntryPoint,
  ExplainVariant,
  Flow,
  FlowStep,
  SearchResult,
  SourceRef,
  SymbolInfo,
  TechnologyInstance,
} from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import { detectIntent, type DetectedIntent, type Persona } from './intents.js';
import {
  derived,
  edgeOf,
  enclosingSymbol,
  fileLines,
  fileRef,
  flowOf,
  incoming,
  nodeFilePaths,
  nodeFlows,
  nodeOf,
  outgoing,
  stepsInNode,
  symbolForNode,
  symbolRef,
} from './graph.js';
import { lib, queries } from './safe.js';
import { conceptBlocks, conceptName } from './concepts.js';
import { findEnvVars, findTimeoutRetry, hasErrorHandling, TRY_RE } from './patterns.js';
import { codeRangeForNode, composeNodeExplanation, transitionsText } from './offline-node.js';
import { composeCodeExplanation } from './offline-code.js';
import { coveringHandler, failurePath, isTransactionStep, reachable, responseLine, statusCodesNear, stepOrdinal, type ChainLink } from './flow-paths.js';
import {
  coverage,
  findStatements,
  hasTerm,
  languagesOf,
  leadingComment,
  mentionsAny,
  negates,
  rationaleFor,
  relevantContradictions,
  searchedTerms,
  stemSet,
  subjectOf,
  symbolDisplay,
  type FoundStatement,
  type Subject,
} from './evidence.js';
import { blk, bullets, code, dedupeJumps, esc, fact, general, inference, joinList, loc, plural, unknown, type Jump } from './util.js';

export interface OfflineAnswer {
  blocks: AnswerBlock[];
  jumps: Jump[];
  followUps: string[];
  undetermined: boolean;
  /** concepts relevant to the answer (for AI library excerpts) */
  conceptIds: string[];
  intent: DetectedIntent;
}

type Target =
  | { kind: 'node'; node: ArchNode; score: number }
  | { kind: 'symbol'; symbol: SymbolInfo; score: number }
  | { kind: 'file'; path: string; score: number }
  | { kind: 'flow'; flow: Flow; score: number; stepId?: string }
  | { kind: 'tech'; tech: TechnologyInstance; score: number }
  | { kind: 'concept'; concept: Concept; score: number }
  | { kind: 'entry'; entry: EntryPoint; score: number }
  | { kind: 'edge'; edge: ArchEdge; score: number };

function targetKey(t: Target): string {
  switch (t.kind) {
    case 'node':
      return t.node.id;
    case 'symbol':
      return t.symbol.id;
    case 'file':
      return `file:${t.path}`;
    case 'flow':
      return t.flow.id;
    case 'tech':
      return t.tech.id;
    case 'concept':
      return t.concept.id;
    case 'entry':
      return t.entry.id;
    case 'edge':
      return t.edge.id;
  }
}

function targetName(t: Target): string {
  switch (t.kind) {
    case 'node':
      return t.node.name;
    case 'symbol':
      return t.symbol.qualifiedName;
    case 'file':
      return t.path;
    case 'flow':
      return t.flow.name;
    case 'tech':
      return t.tech.name;
    case 'concept':
      return t.concept.name;
    case 'entry':
      return t.entry.name;
    case 'edge':
      return t.edge.label || t.edge.kind;
  }
}

export function scopeTarget(ctx: KnowledgeContext, scope: AskScope): Target | null {
  const d = derived(ctx);
  switch (scope.type) {
    case 'node': {
      const node = nodeOf(ctx, scope.nodeId);
      if (node) return { kind: 'node', node, score: 1 };
      const sym = d.symbolById.get(scope.nodeId);
      return sym ? { kind: 'symbol', symbol: sym, score: 1 } : null;
    }
    case 'edge': {
      const edge = edgeOf(ctx, scope.edgeId);
      return edge ? { kind: 'edge', edge, score: 1 } : null;
    }
    case 'flow': {
      const flow = flowOf(ctx, scope.flowId);
      return flow ? { kind: 'flow', flow, score: 1, stepId: scope.stepId } : null;
    }
    case 'code': {
      if (!d.inventory.has(scope.path)) return null;
      // a selected line range narrows the scope to the smallest symbol that encloses it
      if (scope.startLine) {
        const start = scope.startLine;
        const end = scope.endLine ?? start;
        const enclosing = ctx.bundle.symbols
          .filter((s) => s.path === scope.path && s.startLine <= start && s.endLine >= end)
          .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0];
        if (enclosing) return { kind: 'symbol', symbol: enclosing, score: 1 };
      }
      return { kind: 'file', path: scope.path, score: 1 };
    }
    case 'concept': {
      const concept = lib.concept(scope.conceptId);
      return concept ? { kind: 'concept', concept, score: 1 } : null;
    }
    default:
      return null;
  }
}

function fromSearchResult(ctx: KnowledgeContext, r: SearchResult): Target | null {
  const d = derived(ctx);
  const score = typeof r.score === 'number' && Number.isFinite(r.score) ? r.score : 0.5;
  const node = nodeOf(ctx, r.id);
  if (node && (r.type === 'node' || r.type === 'file')) {
    if (node.level === 'A3' && node.files.length === 1 && r.type === 'file') return { kind: 'file', path: node.files[0], score };
    return { kind: 'node', node, score };
  }
  const sym = d.symbolById.get(r.id);
  if (sym) return { kind: 'symbol', symbol: sym, score };
  const flow = flowOf(ctx, r.id);
  if (flow) return { kind: 'flow', flow, score };
  const tech = d.techById.get(r.id);
  if (tech) return { kind: 'tech', tech, score };
  const entry = d.entryById.get(r.id);
  if (entry) return { kind: 'entry', entry, score };
  if (r.type === 'concept') {
    const concept = lib.concept(r.id);
    if (concept) return { kind: 'concept', concept, score };
  }
  const path = r.type === 'file' ? (r.target.type === 'code' ? r.target.path : r.id.replace(/^file:/, '')) : null;
  if (path && d.inventory.has(path)) return { kind: 'file', path, score };
  if (node) return { kind: 'node', node, score };
  return null;
}

/** Is target t inside the scope target (for boosting)? */
function withinScope(ctx: KnowledgeContext, t: Target, scope: Target | null): boolean {
  if (!scope) return false;
  if (targetKey(t) === targetKey(scope)) return true;
  if (scope.kind === 'node') {
    const files = new Set(nodeFilePaths(ctx, scope.node));
    if (t.kind === 'file') return files.has(t.path);
    if (t.kind === 'symbol') return files.has(t.symbol.path);
    if (t.kind === 'node') return t.node.parentId === scope.node.id || t.node.files.some((f) => files.has(f));
    if (t.kind === 'flow') return scope.node.flows.includes(t.flow.id);
    if (t.kind === 'tech') return scope.node.technologies.includes(t.tech.id) || t.tech.nodeIds.includes(scope.node.id);
  }
  if (scope.kind === 'file') {
    if (t.kind === 'symbol') return t.symbol.path === scope.path;
    if (t.kind === 'node') return t.node.files.includes(scope.path);
  }
  if (scope.kind === 'flow') {
    if (t.kind === 'node') return scope.flow.participants.includes(t.node.id) || scope.flow.componentIds.includes(t.node.id);
  }
  return false;
}

export function resolveTargets(ctx: KnowledgeContext, d: DetectedIntent, scope: AskScope): { targets: Target[]; scoped: Target | null } {
  const scoped = scopeTarget(ctx, scope);
  const merged = new Map<string, Target>();
  const add = (t: Target | null, weight = 1) => {
    if (!t) return;
    const k = targetKey(t);
    const prev = merged.get(k);
    const s = t.score * weight;
    if (prev) prev.score += s * 0.5;
    else merged.set(k, { ...t, score: s } as Target);
  };
  if (d.phrase) {
    // Search scores are normalised to 0..1 so they combine with concept/step matches below.
    const runs: { results: SearchResult[]; weight: number }[] = [{ results: queries.search(ctx, d.phrase, undefined, 25), weight: 1 }];
    if (d.terms.length > 1) {
      for (const term of d.terms.slice(0, 5)) runs.push({ results: queries.search(ctx, term, undefined, 10), weight: 0.6 });
    }
    const maxRaw = Math.max(0, ...runs.flatMap((r) => r.results.map((x) => (Number.isFinite(x.score) ? x.score : 0))));
    for (const run of runs) {
      for (const r of run.results) {
        const t = fromSearchResult(ctx, { ...r, score: maxRaw > 0 ? (Number.isFinite(r.score) ? r.score : 0) / maxRaw : 0.5 });
        // Whole-system and actor nodes match almost everything; keep them as a last resort only.
        if (t?.kind === 'node' && (t.node.kind === 'system' || t.node.kind === 'actor')) t.score *= 0.3;
        add(t, run.weight);
      }
    }
    lib
      .search(d.phrase)
      .slice(0, 3)
      .forEach((c, i) => add({ kind: 'concept', concept: c, score: 0.6 - i * 0.1 }));
    // concepts detected in this project whose name or alias is one of the question's words ("RRF")
    for (const inst of ctx.bundle.conceptInstances) {
      const c = lib.concept(inst.conceptId);
      if (c && d.terms.some((t) => hasTerm(stemSet(`${c.name} ${c.aliases.join(' ')}`), t) && t.length >= 3)) add({ kind: 'concept', concept: c, score: 0.7 });
    }
    // Flow steps (titles, descriptions, branch conditions) are not always indexed by search.
    const words = d.terms.map((t) => t.toLowerCase()).filter((t) => t.length >= 3);
    if (words.length) {
      for (const f of ctx.bundle.flows) {
        let best: { stepId: string; hits: number } | null = null;
        for (const s of f.steps) {
          const hay = `${s.title} ${s.description} ${s.next.map((x) => x.condition ?? '').join(' ')} ${s.inputs ?? ''}`.toLowerCase();
          const hits = words.filter((w) => hay.includes(w)).length;
          if (hits && (!best || hits > best.hits)) best = { stepId: s.id, hits };
        }
        if (best) add({ kind: 'flow', flow: f, stepId: best.stepId, score: Math.min(0.8, 0.3 + (0.5 * best.hits) / words.length) });
      }
    }
  }
  let targets = [...merged.values()];
  const top = targets.reduce((m, t) => Math.max(m, t.score), 0);
  for (const t of targets) if (withinScope(ctx, t, scoped)) t.score = t.score * 1.5 + top * 0.25;
  targets.sort((a, b) => b.score - a.score);
  const best = targets[0]?.score ?? 0;
  targets = targets.filter((t) => t.score >= best * 0.35).slice(0, 8);
  // An explicit scope (selected node, edge, flow, code range, concept) was chosen by the user:
  // it leads unless the question is a list question about the whole project.
  if (scoped && (d.deictic || !targets.length || scope.type !== 'project')) {
    targets = [{ ...scoped, score: best + 1 } as Target, ...targets.filter((t) => targetKey(t) !== targetKey(scoped))];
  }
  return { targets, scoped };
}

// ---------------------------------------------------------------------------
// Relevance gate
// ---------------------------------------------------------------------------

/** Words that identify a target (its name, id, path, summary) - what it IS, not loosely related text. */
function targetHay(ctx: KnowledgeContext, t: Target): Set<string> {
  switch (t.kind) {
    case 'node': {
      const files = nodeFilePaths(ctx, t.node);
      return stemSet([t.node.name, t.node.id, t.node.summary, t.node.tags.join(' '), files.length <= 30 ? files.join(' ') : ''].join(' '));
    }
    case 'symbol':
      return stemSet(`${t.symbol.qualifiedName} ${t.symbol.path}`);
    case 'file':
      return stemSet(t.path);
    case 'flow':
      // what the flow IS (name, route, purpose, trigger) - not every step title it passes through
      return stemSet([t.flow.name, t.flow.technicalName, t.flow.purpose, t.flow.trigger.description].join(' '));
    case 'tech':
      return stemSet(`${t.tech.name} ${t.tech.id} ${t.tech.conceptIds.join(' ')}`);
    case 'concept':
      return stemSet(`${t.concept.name} ${t.concept.aliases.join(' ')} ${t.concept.id}`);
    case 'entry':
      return stemSet(`${t.entry.name} ${t.entry.route ?? ''} ${t.entry.ref.path}`);
    case 'edge': {
      const s = nodeOf(ctx, t.edge.source);
      const tg = nodeOf(ctx, t.edge.target);
      return stemSet(`${t.edge.label} ${t.edge.kind} ${t.edge.data ?? ''} ${s?.name ?? ''} ${tg?.name ?? ''}`);
    }
  }
}

function conceptDetected(ctx: KnowledgeContext, c: Concept): boolean {
  return derived(ctx).instanceByConcept.has(c.id) || ctx.bundle.technologies.some((t) => t.conceptIds.includes(c.id));
}

/**
 * Keep only targets whose identity matches the question's subject terms (the user-selected scope
 * always stays). Concept cards that were not detected in this project are general knowledge, not an
 * answer about the repository, so they are dropped unless the question asks for a definition.
 */
function relevantTargets(ctx: KnowledgeContext, targets: Target[], subj: Subject, scoped: Target | null, keepUndetectedConcepts: boolean): Target[] {
  const scopedKey = scoped ? targetKey(scoped) : null;
  const scored: { t: Target; cov: number; pinned: boolean }[] = [];
  for (const t of targets) {
    const pinned = scopedKey !== null && targetKey(t) === scopedKey;
    if (!pinned && t.kind === 'concept' && !keepUndetectedConcepts && !conceptDetected(ctx, t.concept)) continue;
    if (pinned || !subj.terms.length) {
      scored.push({ t, cov: 0, pinned });
      continue;
    }
    const cov = coverage(targetHay(ctx, t), subj.terms);
    if (cov > 0) scored.push({ t, cov, pinned });
  }
  const max = scored.reduce((m, x) => Math.max(m, x.cov), 0);
  const floor = Math.max(1, Math.ceil(max / 2));
  return scored
    .filter((x) => x.pinned || !subj.terms.length || x.cov >= floor)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.cov - a.cov)
    .map((x) => x.t);
}

/** Code jump for a target that has an exact source location (symbols, files, entry points, A3/A4 nodes). */
function codeJumpFor(ctx: KnowledgeContext, t: Target): Jump | null {
  if (t.kind === 'node') {
    const sym = symbolForNode(ctx, t.node);
    if (sym) return { label: `Open ${sym.qualifiedName}`, target: { type: 'code', path: sym.path, startLine: sym.startLine, endLine: sym.endLine } };
    const files = nodeFilePaths(ctx, t.node);
    return files[0] ? { label: `Open ${files[0]}`, target: { type: 'code', path: files[0] } } : null;
  }
  return t.kind === 'symbol' || t.kind === 'file' || t.kind === 'entry' ? jumpFor(t) : null;
}

function jumpFor(t: Target): Jump {
  switch (t.kind) {
    case 'node':
      return { label: `Show ${t.node.name}`, target: { type: 'node', nodeId: t.node.id } };
    case 'symbol':
      return { label: `Open ${t.symbol.qualifiedName}`, target: { type: 'code', path: t.symbol.path, startLine: t.symbol.startLine, endLine: t.symbol.endLine } };
    case 'file':
      return { label: `Open ${t.path}`, target: { type: 'code', path: t.path } };
    case 'flow':
      return { label: `Walk through flow: ${t.flow.name}`, target: { type: 'flow', flowId: t.flow.id, stepId: t.stepId } };
    case 'tech':
      return t.tech.nodeIds[0]
        ? { label: `Where ${t.tech.name} is used`, target: { type: 'node', nodeId: t.tech.nodeIds[0] } }
        : t.tech.conceptIds[0]
          ? { label: `Concept: ${conceptName(t.tech.conceptIds[0])}`, target: { type: 'concept', conceptId: t.tech.conceptIds[0] } }
          : { label: 'Project home', target: { type: 'home' } };
    case 'concept':
      return { label: `Concept: ${t.concept.name}`, target: { type: 'concept', conceptId: t.concept.id } };
    case 'entry':
      return { label: `Open ${t.entry.name}`, target: { type: 'code', path: t.entry.ref.path, startLine: t.entry.ref.startLine, endLine: t.entry.ref.endLine } };
    case 'edge':
      return { label: `Relationship: ${t.edge.label || t.edge.kind}`, target: { type: 'edge', edgeId: t.edge.id } };
  }
}

/** Node most associated with a target (for impact / failure reasoning). */
function nodeForTarget(ctx: KnowledgeContext, t: Target): ArchNode | undefined {
  const d = derived(ctx);
  switch (t.kind) {
    case 'node':
      return t.node;
    case 'symbol':
      return nodeOf(ctx, t.symbol.id) ?? d.fileNodeByPath.get(t.symbol.path);
    case 'file':
      return d.fileNodeByPath.get(t.path) ?? (d.inventory.get(t.path)?.mappedNodeId ? nodeOf(ctx, d.inventory.get(t.path)!.mappedNodeId!) : undefined);
    case 'entry':
      return nodeOf(ctx, t.entry.nodeId);
    case 'tech':
      return t.tech.nodeIds.map((id) => nodeOf(ctx, id)).find(Boolean);
    case 'concept': {
      const inst = d.instanceByConcept.get(t.concept.id);
      return inst?.nodeIds.map((id) => nodeOf(ctx, id)).find(Boolean);
    }
    case 'edge':
      return nodeOf(ctx, t.edge.target);
    default:
      return undefined;
  }
}

function isTestNode(ctx: KnowledgeContext, n: ArchNode): boolean {
  const inv = derived(ctx).inventory;
  if (n.layer === 'test' || n.kind === 'test-suite') return true;
  if (n.id.startsWith('sym:')) return inv.get(n.id.slice(4).split('#')[0])?.fileClass === 'test';
  return n.files.length > 0 && n.files.every((f) => inv.get(f)?.fileClass === 'test');
}

// ---------------------------------------------------------------------------
// Block builders per target
// ---------------------------------------------------------------------------

/** Project-instance block typed by its evidence: only source-confirmed detections are repo facts. */
function instanceBlock(text: string, inst: { evidence: { status: string; rationale?: string }; refs: SourceRef[] } & { evidence: { refs: SourceRef[] } }): AnswerBlock {
  const confirmed = inst.evidence.status === 'source-confirmed' || inst.evidence.status === 'runtime-observed';
  const refs = [...inst.refs, ...inst.evidence.refs];
  return confirmed ? fact(text, refs) : inference(`${text} (Heuristic detection, ${inst.evidence.status}: reading this code as this concept is an inference, not a verified fact.)`, refs);
}

function whereBlock(ctx: KnowledgeContext, t: Target): AnswerBlock {
  const d = derived(ctx);
  switch (t.kind) {
    case 'node': {
      const sym = symbolForNode(ctx, t.node);
      if (sym) {
        return fact(`${code(symbolDisplay(sym), 140)} (${sym.kind}) is defined in ${loc(sym)}. ${esc(t.node.summary, 200)}`, [symbolRef(ctx, sym), ...t.node.evidence.refs.slice(0, 1)]);
      }
      const files = nodeFilePaths(ctx, t.node);
      return fact(
        `**${esc(t.node.name)}** (${t.node.kind}, ${t.node.level}) — ${esc(t.node.summary, 200)}${files.length ? `\n\nFiles: ${joinList(files.map((p) => code(p, 100)), 5)}.` : ''}`,
        [...t.node.evidence.refs.slice(0, 2), ...files.slice(0, 3).map((p) => fileRef(ctx, p))],
      );
    }
    case 'symbol':
      return fact(`${code(symbolDisplay(t.symbol), 140)} (${t.symbol.kind}${t.symbol.isAsync ? ', async' : ''}) is defined in ${loc(t.symbol)}.`, [symbolRef(ctx, t.symbol)]);
    case 'file': {
      const f = d.inventory.get(t.path);
      const owner = f?.mappedNodeId ? nodeOf(ctx, f.mappedNodeId) : undefined;
      return fact(`${code(t.path, 140)} — ${f?.fileClass ?? 'file'}${f ? `, ${plural(f.lines, 'line')}` : ''}${owner ? `, part of **${esc(owner.name)}**` : ''}.`, [fileRef(ctx, t.path)]);
    }
    case 'flow':
      return fact(
        `Flow **${esc(t.flow.name)}** (${code(t.flow.technicalName)}) starts with: ${esc(t.flow.trigger.description, 160)}${t.flow.trigger.ref ? ` (${loc(t.flow.trigger.ref)})` : ''}.`,
        [t.flow.trigger.ref, ...t.flow.evidence.refs.slice(0, 2)],
      );
    case 'tech':
      return fact(
        `**${esc(t.tech.name)}**${t.tech.version ? ` ${code(t.tech.version, 30)}` : ''} — ${
          t.tech.usageSites.length ? `used at ${joinList(t.tech.usageSites.slice(0, 4).map((u) => loc(u)), 4)}` : 'not referenced from analyzed source'
        }${t.tech.declaredIn.length ? `; declared in ${joinList(t.tech.declaredIn.slice(0, 2).map((u) => loc(u)), 2)}` : ''}.`,
        [...t.tech.usageSites.slice(0, 4), ...t.tech.declaredIn.slice(0, 1)],
      );
    case 'entry':
      return fact(`${code(t.entry.name, 100)} (${t.entry.kind}) is handled at ${loc(t.entry.ref)}${nodeOf(ctx, t.entry.nodeId) ? ` in **${esc(nodeOf(ctx, t.entry.nodeId)!.name)}**` : ''}.`, [t.entry.ref]);
    case 'concept': {
      const inst = d.instanceByConcept.get(t.concept.id);
      return inst
        ? instanceBlock(`**${esc(t.concept.name)}** in this project: ${esc(inst.role, 300)}`, inst)
        : general(`**${t.concept.name}** — ${t.concept.summary} (general knowledge; not detected in this snapshot).`);
    }
    case 'edge': {
      const s = nodeOf(ctx, t.edge.source);
      const tg = nodeOf(ctx, t.edge.target);
      return fact(`**${esc(s?.name ?? t.edge.source)}** → **${esc(tg?.name ?? t.edge.target)}** (${t.edge.kind}): ${esc(t.edge.description || t.edge.label, 200)}`, t.edge.evidence.refs);
    }
  }
}

function primaryPath(flow: Flow, max = 15): FlowStep[] {
  const byId = new Map(flow.steps.map((s) => [s.id, s]));
  const out: FlowStep[] = [];
  const seen = new Set<string>();
  let cur: FlowStep | undefined = byId.get(flow.startStepId) ?? flow.steps[0];
  while (cur && !seen.has(cur.id) && out.length < max) {
    seen.add(cur.id);
    out.push(cur);
    const next: FlowStep['next'][number] | undefined = cur.next.find((t) => t.kind === 'normal') ?? cur.next.find((t) => t.kind !== 'error');
    cur = next ? byId.get(next.stepId) : undefined;
  }
  return out;
}

function flowWalkBlocks(ctx: KnowledgeContext, flow: Flow): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  const path = primaryPath(flow);
  blocks.push(
    fact(
      `**${esc(flow.name)}** (${code(flow.technicalName)}) — ${esc(flow.purpose, 200)}\n\n${path
        .map((s) => `${stepOrdinal(flow, s)}. **${esc(s.title, 80)}** — ${esc(s.description, 160)}${s.ref ? ` (${loc(s.ref)})` : ''}`)
        .join('\n')}`,
      path.map((s) => s.ref ?? s.evidence.refs[0]),
      8,
    ),
  );
  const branching = flow.steps.filter((s) => s.next.some((t) => t.kind !== 'normal'));
  if (branching.length) {
    blocks.push(fact(`Branches and error paths:\n\n${bullets(branching.map((s) => `${esc(s.title, 80)}${transitionsText(flow, s)}`), 6)}`, branching.map((s) => s.ref)));
  }
  if (flow.hasAsync) blocks.push(fact('Part of this flow is asynchronous: some work happens after the triggering request returns.', flow.steps.filter((s) => s.kind === 'async-handoff').map((s) => s.ref)));
  if (flow.gaps.length || flow.status === 'partial') blocks.push(unknown(`This flow is ${flow.status === 'partial' ? 'only partially mapped' : 'mapped with known gaps'}: ${joinList(flow.gaps.map((g) => esc(g, 120)), 3) || 'some steps could not be resolved'}.`));
  return blocks;
}

function documentedBlock(ctx: KnowledgeContext, st: FoundStatement | { text: string; path: string; startLine: number; endLine: number; source: 'doc' | 'comment' }, lead?: string): AnswerBlock {
  const ref = fileRef(ctx, st.path, st.startLine, st.endLine);
  const who = st.source === 'doc' ? 'documentation' : 'code comments';
  return blk('documented', `${lead ?? `The repository's ${who} say${st.source === 'doc' ? 's' : ''}:`} “${esc(st.text, 320)}” (${loc({ path: st.path, startLine: st.startLine, endLine: st.endLine })})`, ref ? [ref] : []);
}

function contradictionBlocks(ctx: KnowledgeContext, list: ReturnType<typeof relevantContradictions>): AnswerBlock[] {
  return list.slice(0, 3).map((c) =>
    fact(`Documentation and code disagree: ${esc(c.claim, 220)} (${loc(c.claimRef)}). Analysis finding: ${esc(c.finding, 220)}`, [c.claimRef, ...c.findingRefs]),
  );
}

// ---------------------------------------------------------------------------
// Intent composers
// ---------------------------------------------------------------------------

interface Composer {
  blocks: AnswerBlock[];
  jumps: Jump[];
  /** the target the answer is mainly about (drives follow-ups) */
  primary?: Target | null;
  conceptIds?: string[];
  undetermined?: boolean;
  searchedExtra?: string;
  /** the composer already starts with its own honest "not found" statement */
  ownLead?: boolean;
}

function analyzedCount(ctx: KnowledgeContext): number {
  return ctx.bundle.coverage?.analyzedFiles ?? ctx.bundle.inventory.filter((f) => f.status === 'analyzed').length;
}

function generalCardFor(subj: Subject): Concept | undefined {
  if (!subj.terms.length) return undefined;
  return lib.search(subj.terms.join(' ')).find((c) => mentionsAny(stemSet(`${c.name} ${c.aliases.join(' ')} ${c.id}`), subj.terms));
}

/**
 * The subject has no evidence in the snapshot: say so explicitly, show what was searched, and quote
 * what the repository's own documentation says about it (e.g. "Single user, no authentication.").
 */
function notFound(ctx: KnowledgeContext, subj: Subject, opts: { extra?: string; dataQuestion?: boolean } = {}): Composer {
  const label = joinList(subj.terms.map((t) => `**${esc(t, 60)}**`), 4);
  const searched = joinList(searchedTerms(subj.terms, 12).map((t) => code(t, 40)), 12);
  const docs = findStatements(ctx, subj.terms, { max: 4 });
  const negations = docs.filter((s) => s.negation);
  const contradictions = relevantContradictions(ctx.bundle, subj.terms);
  const blocks: AnswerBlock[] = [];
  const where = `across technologies, architecture nodes, files, symbols, flows, data entities and concept detections (${plural(analyzedCount(ctx), 'analyzed file')})${opts.extra ? `; ${esc(opts.extra, 160)}` : ''}`;
  if (negations.length) {
    blocks.push(unknown(`No code for ${label} was found in this snapshot. I searched: ${searched} ${where}. The repository's own documentation addresses it:`));
  } else {
    blocks.push(unknown(`This could not be determined from this snapshot: no evidence of ${label} was found. I searched: ${searched} ${where}.`));
  }
  for (const st of (negations.length ? negations : docs.filter((s) => s.source === 'doc')).slice(0, 3)) blocks.push(documentedBlock(ctx, st));
  blocks.push(...contradictionBlocks(ctx, contradictions));
  if (opts.dataQuestion) {
    const stores = ctx.bundle.nodes.filter((n) => n.kind === 'datastore' || n.kind === 'cache' || n.kind === 'queue');
    if (stores.length) {
      const tables = ctx.bundle.dataModel.entities.map((e) => code(e.name, 40));
      blocks.push(
        fact(
          `For reference, the persistent storage found in this snapshot is ${joinList(stores.map((s) => `**${esc(s.name)}**`), 3)}${tables.length ? ` (data entities: ${joinList(tables, 6)})` : ''}; none of it matched ${label}.`,
          stores.flatMap((s) => s.evidence.refs.slice(0, 1)),
        ),
      );
    }
  }
  const unresolved = ctx.bundle.coverage?.unresolvedReferences ?? 0;
  if (!negations.length && unresolved > 0) blocks.push(unknown(`${plural(unresolved, 'reference')} could not be resolved statically, so the answer may depend on code the analysis could not follow.`));
  const concept = generalCardFor(subj);
  if (concept) blocks.push(general(`**${concept.name}** in general (not detected in this project): ${concept.summary}`));
  return {
    blocks,
    jumps: [...(concept ? [{ label: `Concept: ${concept.name}`, target: { type: 'concept' as const, conceptId: concept.id } }] : []), { label: 'Open the coverage report', target: { type: 'coverage' } }],
    undetermined: !negations.length && !contradictions.length,
    conceptIds: concept ? [concept.id] : [],
    ownLead: true,
  };
}

const DATA_Q_RE = /\b(stored?|storing|storage|saved?|persist\w*|kept|keeps?|lives?|living|state|data|database|db|tables?|records?|cached?|session)\b/i;
const STORAGE_ENV_RE = /(^|_)(DB|DATABASE|SQL\w*|STORE|STORAGE|REDIS|CACHE|MONGO\w*|POSTGRES\w*|PG\w*|DSN|BUCKET|S3)(_|$)/i;
const BROWSER_STORAGE_RE = /\b(localStorage|sessionStorage|document\.cookie|indexedDB)\b/;

function storeAccessors(ctx: KnowledgeContext, store: ArchNode): { main: { edge: ArchEdge; node: ArchNode }[]; tests: { edge: ArchEdge; node: ArchNode }[] } {
  const inc = incoming(ctx, store.id).filter((x) => x.edge.kind === 'writes' || x.edge.kind === 'reads');
  const tests = inc.filter((x) => isTestNode(ctx, x.node));
  const nonTest = inc.filter((x) => !isTestNode(ctx, x.node));
  for (const level of ['A2', 'A3', 'A1', 'A4'] as const) {
    const at = nonTest.filter((x) => x.node.level === level);
    if (at.length) return { main: at, tests };
  }
  return { main: nonTest, tests };
}

function storeHolds(store: ArchNode, e: { name: string; ref: SourceRef }): boolean {
  return store.files.includes(e.ref.path) || store.evidence.refs.some((r) => r.path === e.ref.path) || hasTerm(stemSet(store.summary), e.name);
}

/** "Where does task data live?": datastores, data entities, the code that reads/writes them and storage configuration. */
function composeDataLocation(ctx: KnowledgeContext, subj: Subject, q: string): Composer | null {
  const b = ctx.bundle;
  const terms = subj.terms;
  const stores = b.nodes.filter((n) => n.kind === 'datastore' || n.kind === 'cache' || n.kind === 'queue');
  const entities = b.dataModel.entities.filter((e) => !terms.length || mentionsAny(stemSet(e.name), terms));
  const relevantStores = stores.filter((s) => {
    if (!terms.length) return true;
    if (mentionsAny(stemSet(`${s.name} ${s.id} ${s.summary}`), terms)) return true;
    if (entities.some((e) => storeHolds(s, e))) return true;
    return storeAccessors(ctx, s).main.some((x) => mentionsAny(stemSet(`${x.node.name} ${x.node.id} ${x.edge.label} ${nodeFilePaths(ctx, x.node).join(' ')}`), terms));
  });
  const blocks: AnswerBlock[] = [];
  const jumps: Jump[] = [];
  for (const s of relevantStores.slice(0, 3)) {
    const techs = s.technologies.map((id) => derived(ctx).techById.get(id)?.name).filter((n): n is string => Boolean(n));
    blocks.push(fact(`**${esc(s.name)}** (${s.kind}${techs.length ? `, ${esc(techs.join(', '), 60)}` : ''}) — ${esc(s.summary, 240)}`, s.evidence.refs.slice(0, 3)));
    jumps.push({ label: `Show ${s.name}`, target: { type: 'node', nodeId: s.id } });
  }
  if (entities.length) {
    const lines = entities.slice(0, 8).map((e) => {
      const holder = relevantStores.find((s) => storeHolds(s, e));
      return `**${esc(e.name, 60)}** (${e.kind}) — fields ${joinList(e.fields.slice(0, 6).map((f) => code(f.name, 30)), 6) || 'not determined'} — defined at ${loc(e.ref)}${holder ? `, stored in **${esc(holder.name)}**` : ''}`;
    });
    blocks.push(fact(`${terms.length ? 'Matching data entities' : 'Data entities'}:\n\n${bullets(lines, 8)}`, entities.slice(0, 8).map((e) => e.ref)));
    const unheld = entities.filter((e) => !relevantStores.some((s) => storeHolds(s, e)));
    if (unheld.length && stores.length === 1) {
      blocks.push(inference(`${joinList(unheld.map((e) => code(e.name, 40)), 4)} most likely live${unheld.length === 1 ? 's' : ''} in **${esc(stores[0].name)}**, the only datastore detected (the definition is not linked to it directly).`, [unheld[0].ref]));
    }
  }
  const accessorPaths = new Set<string>();
  for (const s of relevantStores.slice(0, 3)) {
    const { main, tests } = storeAccessors(ctx, s);
    const byNode = new Map<string, { node: ArchNode; kinds: Set<string>; refs: SourceRef[] }>();
    for (const x of main) {
      const cur = byNode.get(x.node.id) ?? { node: x.node, kinds: new Set<string>(), refs: [] };
      cur.kinds.add(x.edge.kind);
      cur.refs.push(...x.edge.evidence.refs);
      byNode.set(x.node.id, cur);
      nodeFilePaths(ctx, x.node).forEach((p) => accessorPaths.add(p));
      x.edge.evidence.refs.forEach((r) => accessorPaths.add(r.path));
    }
    if (byNode.size) {
      blocks.push(
        fact(
          `Code that ${[...new Set(main.map((x) => x.edge.kind))].join(' and ')} **${esc(s.name)}**:\n\n${bullets(
            [...byNode.values()].map((v) => `**${esc(v.node.name)}** ${[...v.kinds].join(' and ')} it — e.g. ${joinList(v.refs.slice(0, 3).map((r) => loc(r)), 3)}${v.refs.length > 3 ? ` (${plural(v.refs.length, 'place')} in total)` : ''}`),
            5,
          )}${tests.length ? `\n\nTests also access it: ${joinList([...new Set(tests.flatMap((x) => x.edge.evidence.refs.map((r) => code(r.path, 80))))], 3)}.` : ''}`,
          [...byNode.values()].flatMap((v) => v.refs.slice(0, 2)),
        ),
      );
    }
  }
  if (!relevantStores.length && !entities.length) return null;
  // storage configuration read from the environment (names only - values are never shown)
  const inv = derived(ctx).inventory;
  const configFiles = ctx.bundle.inventory
    .filter((f) => f.status === 'analyzed' && (f.fileClass === 'config' || /(^|\/)(config|settings|env)[^/]*\.(js|ts|mjs|cjs|py|json|ya?ml|toml)$/i.test(f.path)))
    .map((f) => f.path);
  const envHits: { name: string; ref: SourceRef; note: ReturnType<typeof leadingComment> }[] = [];
  for (const p of [...new Set([...accessorPaths, ...configFiles])].slice(0, 40)) {
    if (inv.get(p)?.fileClass === 'test') continue;
    const lines = fileLines(ctx, p);
    if (!lines) continue;
    for (const e of findEnvVars(lines)) {
      if (!STORAGE_ENV_RE.test(e.name) || envHits.some((h) => h.name === e.name)) continue;
      const ref = fileRef(ctx, p, e.line, e.line);
      if (ref) envHits.push({ name: e.name, ref, note: leadingComment(ctx, p, e.line) });
    }
  }
  if (envHits.length) {
    blocks.push(
      fact(
        `Storage location / connection settings read from the environment (names only; values are never shown):\n\n${bullets(
          envHits.slice(0, 5).map((h) => `${code(h.name, 60)} — ${loc(h.ref)}${h.note ? ` — documented as “${esc(h.note.text, 160)}”` : ''}`),
          5,
        )}`,
        envHits.slice(0, 5).map((h) => h.ref),
      ),
    );
  }
  // client-side storage that mentions the subject (e.g. a token kept in localStorage)
  if (terms.length && /\b(state|session|login|token|cookie|auth\w*)\b/i.test(q)) {
    const hits: SourceRef[] = [];
    for (const f of ctx.bundle.inventory.filter((x) => x.status === 'analyzed' && x.fileClass === 'source').slice(0, 300)) {
      const lines = fileLines(ctx, f.path);
      lines?.forEach((l, i) => {
        if (hits.length < 4 && BROWSER_STORAGE_RE.test(l) && mentionsAny(stemSet(l), terms)) {
          const r = fileRef(ctx, f.path, i + 1, i + 1);
          if (r) hits.push(r);
        }
      });
    }
    if (hits.length) blocks.push(inference(`Browser-side storage that mentions it (pattern search): ${joinList(hits.map((r) => loc(r)), 4)}.`, hits));
  }
  blocks.push(...contradictionBlocks(ctx, relevantContradictions(ctx.bundle, terms, /\b(stor\w*|database|datastore|cache|persist\w*|postgres\w*|mysql|redis|mongo\w*)\b/i)));
  return { blocks, jumps, primary: relevantStores[0] ? { kind: 'node', node: relevantStores[0], score: 1 } : null, conceptIds: relevantStores.flatMap((s) => s.technologies.flatMap((id) => derived(ctx).techById.get(id)?.conceptIds ?? [])).slice(0, 3) };
}

function composeWhere(ctx: KnowledgeContext, q: string, all: Target[], subj: Subject): Composer {
  if (DATA_Q_RE.test(q)) {
    const data = composeDataLocation(ctx, subj, q);
    if (data && data.blocks.length) return data;
    if (!all.length && subj.terms.length) return notFound(ctx, subj, { dataQuestion: true });
  }
  const envBlocks = /\b(read|reads|set|sets|configured|configure|env|environment|variable|key|keys|token|setting|settings|path|url)\b/i.test(q) ? envVarBlocks(ctx, subj) : [];
  const wantsTests = /\btests?\b|\bspecs?\b/i.test(q);
  const inv = derived(ctx).inventory;
  const isTestTarget = (t: Target) => (t.kind === 'file' && inv.get(t.path)?.fileClass === 'test') || (t.kind === 'symbol' && inv.get(t.symbol.path)?.fileClass === 'test');
  // a concept detected in this project and named exactly by the question ("Where is RRF used?") leads
  const named = (t: Target) => t.kind === 'concept' && derived(ctx).instanceByConcept.has(t.concept.id) && mentionsAny(stemSet(`${t.concept.name} ${t.concept.aliases.join(' ')}`), subj.terms);
  const targets = all
    .filter((t) => wantsTests || !isTestTarget(t))
    .sort((a, b) => Number(named(b)) - Number(named(a)))
    .slice(0, 4);
  if (!targets.length && !envBlocks.length) return subj.terms.length ? notFound(ctx, subj) : { blocks: [], jumps: [], undetermined: true };
  const blocks = [...envBlocks, ...targets.map((t) => whereBlock(ctx, t))];
  if (DATA_Q_RE.test(q)) {
    const nodes = targets.map((t) => nodeForTarget(ctx, t)).filter((n): n is ArchNode => Boolean(n));
    const seen = new Set<string>();
    for (const n of nodes.slice(0, 3)) {
      for (const x of outgoing(ctx, n.id).filter((o) => o.edge.kind === 'writes' || o.edge.kind === 'reads')) {
        if (seen.has(x.edge.id)) continue;
        seen.add(x.edge.id);
        blocks.push(fact(`**${esc(n.name)}** ${x.edge.kind === 'writes' ? 'stores' : 'reads'} data in **${esc(x.node.name)}**${x.edge.data ? ` (${esc(x.edge.data, 100)})` : ''}.`, x.edge.evidence.refs));
      }
    }
  }
  const jumps = targets.flatMap((t) => [jumpFor(t), codeJumpFor(ctx, t)]).filter((j): j is Jump => Boolean(j));
  return { blocks, jumps, primary: targets[0] ?? null };
}

/** Environment variables whose NAME matches the subject (e.g. "API key" -> ANTHROPIC_API_KEY); values are never read or shown. */
function envVarBlocks(ctx: KnowledgeContext, subj: Subject): AnswerBlock[] {
  if (!subj.terms.length && !subj.weak.length) return [];
  const terms = [...subj.strong, ...subj.weak];
  const found = new Map<string, SourceRef[]>();
  for (const f of ctx.bundle.inventory.filter((x) => x.status === 'analyzed' && (x.fileClass === 'source' || x.fileClass === 'config')).slice(0, 400)) {
    const lines = fileLines(ctx, f.path);
    if (!lines) continue;
    for (const e of findEnvVars(lines)) {
      if (!terms.every((t) => hasTerm(stemSet(e.name), t))) continue;
      const r = fileRef(ctx, f.path, e.line, e.line);
      if (r) found.set(e.name, [...(found.get(e.name) ?? []), r]);
    }
  }
  if (!found.size) return [];
  return [
    fact(
      `Environment variables matching the question, read at (names only — values are never shown):\n\n${bullets([...found.entries()].map(([n, refs]) => `${code(n, 60)} — ${joinList(refs.slice(0, 3).map((r) => loc(r)), 3)}`), 6)}`,
      [...found.values()].flatMap((r) => r.slice(0, 2)),
    ),
  ];
}

function composeHow(ctx: KnowledgeContext, targets: Target[], depth: Depth): Composer {
  const flowT = targets.find((t) => t.kind === 'flow') as Extract<Target, { kind: 'flow' }> | undefined;
  const nodeT = targets.find((t) => t.kind === 'node') as Extract<Target, { kind: 'node' }> | undefined;
  const flow = flowT?.flow ?? (nodeT ? nodeFlows(ctx, nodeT.node)[0] : undefined);
  if (flow && (flowT || !nodeT || targets[0]?.kind !== 'node' || nodeFlows(ctx, nodeT.node).length)) {
    const blocks = flowWalkBlocks(ctx, flow);
    if (nodeT && !flowT) blocks.unshift(whereBlock(ctx, nodeT));
    return {
      blocks,
      jumps: [{ label: `Walk through flow: ${flow.name}`, target: { type: 'flow', flowId: flow.id } }, ...targets.slice(0, 3).map(jumpFor)],
      primary: flowT ?? { kind: 'flow', flow, score: 1 },
    };
  }
  if (nodeT) {
    const c = composeNodeExplanation(ctx, nodeT.node, { depth: Math.max(depth, 3) as Depth, variant: 'default', style: 'balanced' });
    return { blocks: c.blocks.slice(0, 5), jumps: c.jumps, conceptIds: c.prerequisites };
  }
  const symT = targets.find((t) => t.kind === 'symbol') as Extract<Target, { kind: 'symbol' }> | undefined;
  if (symT) {
    const c = composeCodeExplanation(ctx, { path: symT.symbol.path, startLine: symT.symbol.startLine, endLine: symT.symbol.endLine }, { depth: 3, variant: 'default', style: 'balanced' });
    return { blocks: c.blocks.slice(0, 6), jumps: c.jumps };
  }
  const conceptT = targets.find((t) => t.kind === 'concept') as Extract<Target, { kind: 'concept' }> | undefined;
  if (conceptT) return { blocks: [whereBlock(ctx, conceptT), ...conceptBlocks(conceptT.concept, depth, 700)], jumps: [jumpFor(conceptT)], conceptIds: [conceptT.concept.id] };
  return { blocks: [], jumps: [], undetermined: true, searchedExtra: 'no matching flow, component or function' };
}

/** Files to search for a target; for external services and datastores these are the CALLERS' files. */
function relevantFiles(ctx: KnowledgeContext, node: ArchNode | undefined, t: Target): string[] {
  if (t.kind === 'file') return [t.path];
  if (t.kind === 'symbol') return [t.symbol.path];
  if (t.kind === 'flow') return [...new Set(t.flow.steps.map((s) => s.ref?.path).filter((p): p is string => Boolean(p)))].slice(0, 12);
  if (t.kind === 'tech') return [...new Set(t.tech.usageSites.map((u) => u.path))].slice(0, 12);
  if (!node) return [];
  const own = nodeFilePaths(ctx, node);
  if (own.length && !node.external) return own.slice(0, 12);
  return callerFiles(ctx, node);
}

function callerFiles(ctx: KnowledgeContext, node: ArchNode): string[] {
  const inv = derived(ctx).inventory;
  const out = new Set<string>();
  for (const x of incoming(ctx, node.id)) {
    if (x.edge.kind === 'tests' || isTestNode(ctx, x.node)) continue;
    for (const r of x.edge.evidence.refs) if (inv.get(r.path)?.fileClass !== 'test') out.add(r.path);
  }
  return [...out].slice(0, 12);
}

// --- what happens if ... -----------------------------------------------------

const WRITE_Q = /\b(write|writes|writing|written|save|saves|saving|saved|insert\w*|updat\w*|persist\w*|stor(e|es|ing)|commit\w*|delet\w*)\b/i;
const READ_Q = /\b(read|reads|reading|query|queries|querying|select\w*|load\w*|lookup|look up)\b/i;
const DB_Q = /\b(database|db|sql\w*|datastore|table|tables|postgres\w*|mysql|mongo\w*|redis)\b/i;
const VALID_Q = /\bvalid\w*|\binvalid\b|\bschema\b|\binput\b|\bpayload\b|\bbody\b/i;
const VALID_RE = /valid/i;

type StepFocus = 'validation' | 'write' | 'read' | null;

function stepFocus(q: string, d: DetectedIntent): StepFocus {
  if (d.failure === 'invalid-input' || VALID_Q.test(q)) return 'validation';
  if (WRITE_Q.test(q) && (DB_Q.test(q) || /\b(save|saving|saved|insert\w*|persist\w*|commit\w*)\b/i.test(q))) return 'write';
  if (READ_Q.test(q) && DB_Q.test(q)) return 'read';
  if (DB_Q.test(q) && !/\btime ?outs?\b|timed out|times out/.test(q)) return 'write';
  return null;
}

function stepText(s: FlowStep): string {
  return `${s.title} ${s.description} ${s.inputs ?? ''} ${s.next.map((t) => t.condition ?? '').join(' ')}`;
}

function flowRank(f: Flow): number {
  return f.category === 'api' ? 0 : f.category === 'user-action' ? 2 : 1;
}

/** Flow steps the question is about, best flows first, one entry per source location. */
function subjectSteps(ctx: KnowledgeContext, focus: Exclude<StepFocus, null>, subj: Subject, scopeFlows: Flow[] | null): { flow: Flow; step: FlowStep }[] {
  const flows = (scopeFlows ?? ctx.bundle.flows).slice().sort((a, b) => flowRank(a) - flowRank(b));
  const extra = subj.terms.filter((t) => !VALID_RE.test(t) && !DB_Q.test(t));
  const out: { flow: Flow; step: FlowStep; score: number }[] = [];
  for (const f of flows) {
    for (const s of f.steps) {
      const match =
        focus === 'validation'
          ? s.kind === 'validate' || ((s.kind === 'decision' || s.kind === 'error') && VALID_RE.test(stepText(s)))
          : focus === 'write'
            ? s.kind === 'write'
            : s.kind === 'read';
      if (!match) continue;
      const score = (extra.length ? coverage(stemSet(`${stepText(s)} ${f.name} ${f.technicalName}`), extra) : 0) - flowRank(f) * 0.01;
      out.push({ flow: f, step: s, score });
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

function chainText(ctx: KnowledgeContext, flow: Flow, chain: ChainLink[]): string {
  return chain
    .map((l, i) => {
      const s = l.step;
      const via = l.via && (l.via.kind !== 'normal' || l.via.condition) ? ` — ${l.via.condition ? `when ${code(l.via.condition, 90)} ` : ''}→ ${l.via.kind} path` : '';
      const alt = l.alternatives.length && (s.kind === 'decision' || s.kind === 'validate') ? ` (otherwise → “${esc(flow.steps.find((x) => x.id === l.alternatives[0].stepId)?.title ?? l.alternatives[0].stepId, 60)}”)` : '';
      return `${i + 1}. **${esc(s.title, 80)}** (${s.kind})${via}${alt}${s.ref ? ` — ${loc(s.ref)}` : ''}`;
    })
    .join('\n');
}

function terminalDetails(ctx: KnowledgeContext, chain: ChainLink[]): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const last = chain[chain.length - 1]?.step;
  if (!last?.ref?.startLine) return out;
  const span = (last.ref.endLine ?? last.ref.startLine) - last.ref.startLine;
  const resp = span <= 2 ? responseLine(ctx, last) : null;
  if (resp) {
    const r = fileRef(ctx, last.ref.path, resp.line, resp.line);
    out.push(fact(`The final step's source at ${loc({ path: last.ref.path, startLine: resp.line })}: ${code(resp.text, 160)}`, [r]));
    return out;
  }
  // a whole handler function: list every status it can send, with the line, rather than picking one
  const codes = statusCodesNear(ctx, last.ref.path, last.ref.startLine);
  if (codes.length) {
    const lines = fileLines(ctx, last.ref.path) ?? [];
    out.push(
      fact(
        `Responses the final step's function can send (from its source): ${joinList(codes.map((c) => `${code(c.code, 5)} at ${loc({ path: last.ref!.path, startLine: c.line })} (${code((lines[c.line - 1] ?? '').trim(), 90)})`), 4)}. Which one is sent depends on the error (not determined statically).`,
        codes.map((c) => fileRef(ctx, last.ref!.path, c.line, c.line)),
      ),
    );
  }
  return out;
}

/** "What happens if validation fails / the database write fails?" answered from the mapped flows. */
function composeStepFailure(ctx: KnowledgeContext, d: DetectedIntent, focus: Exclude<StepFocus, null>, hits: { flow: Flow; step: FlowStep }[]): Composer | null {
  const blocks: AnswerBlock[] = [];
  const jumps: Jump[] = [];
  const prefer = focus === 'validation' ? VALID_RE : undefined;
  const avoid = focus === 'validation' ? undefined : VALID_RE;
  // first flow with a mapped path for the focused step
  for (const { flow, step } of hits) {
    if (focus === 'validation') {
      const path = failurePath(flow, step, { prefer, hops: 2 });
      if (!path) continue;
      blocks.push(fact(`In **${esc(flow.name)}** (${code(flow.technicalName)}), when validation fails:\n\n${chainText(ctx, flow, path)}`, path.map((l) => l.step.ref ?? l.step.evidence.refs[0]), 8));
      blocks.push(...terminalDetails(ctx, path));
      const errStart = path.find((l) => l.via?.kind === 'error');
      const target = errStart ? flow.steps.find((s) => s.id === errStart.via!.stepId) : undefined;
      if (target) {
        const onPath = reachable(flow, target);
        const writes = flow.steps.filter((s) => s.kind === 'write' && !onPath.has(s.id));
        if (writes.length && !flow.steps.some((s) => s.kind === 'write' && onPath.has(s.id))) {
          blocks.push(
            inference(
              `On this path the flow never reaches its write steps (${joinList(writes.slice(0, 3).map((s) => `“${esc(s.title, 60)}”`), 3)}), so nothing is saved when validation fails. (Derived from the mapped flow graph, not observed at runtime.)`,
              writes.slice(0, 3).map((s) => s.ref),
            ),
          );
        }
      }
      const others = [...new Map(hits.filter((h) => h.flow.id !== flow.id && failurePath(h.flow, h.step, { prefer, hops: 2 })).map((h) => [h.flow.id, h.flow])).values()];
      if (others.length) blocks.push(fact(`A validation error path is also mapped in: ${joinList(others.map((f) => `**${esc(f.name, 60)}** (${code(f.technicalName, 60)})`), 4)}.`, others.map((f) => f.trigger.ref ?? f.evidence.refs[0])));
      jumps.push({ label: `Walk through flow: ${flow.name}`, target: { type: 'flow', flowId: flow.id, stepId: step.id } });
      const c = lib.concept('concept:input-validation');
      if (c) blocks.push(general(`${c.name}: ${c.summary}`));
      return { blocks, jumps, primary: { kind: 'flow', flow, score: 1, stepId: step.id }, conceptIds: ['concept:input-validation', 'concept:error-handling'] };
    }
    // write / read steps: own error branch, or the handler that catches exceptions from deeper calls
    const kindLabel = focus === 'write' ? 'write' : 'read';
    const sameFlow = hits.filter((h) => h.flow.id === flow.id).map((h) => h.step);
    const own = failurePath(flow, step, { avoid, hops: 0 });
    blocks.push(
      fact(
        `Data ${kindLabel}s in **${esc(flow.name)}** (${code(flow.technicalName)}): ${joinList(sameFlow.slice(0, 4).map((s) => `“${esc(s.title, 60)}”${s.ref ? ` (${loc(s.ref)})` : ''}`), 4)}.`,
        sameFlow.slice(0, 4).map((s) => s.ref),
      ),
    );
    const tx = sameFlow.find((s) => isTransactionStep(ctx, s));
    if (tx?.ref?.startLine) {
      const note = leadingComment(ctx, tx.ref.path, tx.ref.startLine);
      blocks.push(fact(`These writes run inside a database transaction opened at ${loc(tx.ref)}.`, [tx.ref]));
      if (note) blocks.push(documentedBlock(ctx, { text: note.text, path: tx.ref.path, startLine: note.startLine, endLine: note.endLine, source: 'comment' }, 'The code comment above it says:'));
      blocks.push(general('In general, when any statement inside a transaction fails, the transaction is rolled back, so none of its writes are kept.'));
    }
    if (own) {
      blocks.push(fact(`Mapped error path from this ${kindLabel}:\n\n${chainText(ctx, flow, own)}`, own.map((l) => l.step.ref ?? l.step.evidence.refs[0]), 8));
      blocks.push(...terminalDetails(ctx, own));
    } else {
      const cover = coveringHandler(flow, step, { avoid });
      if (cover) {
        blocks.push(fact(`Error handling mapped in this flow (no error branch is mapped on the ${kindLabel} itself):\n\n${chainText(ctx, flow, cover.chain)}`, cover.chain.map((l) => l.step.ref ?? l.step.evidence.refs[0]), 8));
        blocks.push(...terminalDetails(ctx, cover.chain));
        const handler = cover.chain[0]?.step;
        blocks.push(
          inference(
            `If the ${kindLabel} throws, the exception propagates up the call chain to the nearest enclosing handler: in this flow that is “${esc(handler?.title ?? 'the catch block', 60)}”${handler?.ref ? ` (${loc(handler.ref)})` : ''}, mapped as the error exit of the code around “${esc(cover.from.title, 60)}”${cover.from.ref ? ` (${loc(cover.from.ref)})` : ''}. Inferred from the static call structure, not observed at runtime.`,
            [handler?.ref, cover.from.ref],
          ),
        );
      } else {
        blocks.push(unknown(`No error path or handler was mapped for the ${kindLabel}s in **${esc(flow.name)}**; how a failure is handled could not be determined from this snapshot.`));
      }
    }
    jumps.push({ label: `Walk through flow: ${flow.name}`, target: { type: 'flow', flowId: flow.id, stepId: step.id } });
    const otherFlows = [...new Map(hits.filter((h) => h.flow.id !== flow.id).map((h) => [h.flow.id, h.flow])).values()];
    if (otherFlows.length) blocks.push(fact(`Other flows with ${kindLabel} steps: ${joinList(otherFlows.map((f) => `**${esc(f.name, 60)}**`), 5)}.`, otherFlows.map((f) => f.trigger.ref ?? f.evidence.refs[0])));
    const c = lib.concept(tx ? 'concept:database-transactions' : 'concept:error-handling');
    if (c) jumps.push({ label: `Concept: ${c.name}`, target: { type: 'concept', conceptId: c.id } });
    return { blocks, jumps, primary: { kind: 'flow', flow, score: 1, stepId: step.id }, conceptIds: tx ? ['concept:database-transactions', 'concept:error-handling'] : ['concept:error-handling'] };
  }
  return null;
}

/** Network/database boundaries relevant to a timeout question, with the caller-side files and call sites. */
function timeoutBoundaries(ctx: KnowledgeContext, subj: Subject, targets: Target[]): { edge: ArchEdge; source: ArchNode; target: ArchNode; sites: SourceRef[] }[] {
  const all = ctx.bundle.edges.filter((e) => {
    const tg = nodeOf(ctx, e.target);
    if (!tg) return false;
    return e.kind === 'http' || e.kind === 'invokes-ai' || tg.external || ((e.kind === 'reads' || e.kind === 'writes') && (tg.kind === 'datastore' || tg.kind === 'cache' || tg.kind === 'queue'));
  });
  const targetIds = new Set(targets.map((t) => nodeForTarget(ctx, t)?.id).filter(Boolean) as string[]);
  const matches = (e: ArchEdge) => {
    if (targetIds.has(e.target)) return true;
    const tg = nodeOf(ctx, e.target);
    return subj.terms.length > 0 && mentionsAny(stemSet(`${tg?.name ?? ''} ${tg?.id ?? ''} ${e.label} ${e.kind}`), subj.terms);
  };
  let chosen = all.filter(matches);
  if (!chosen.length && (!subj.strong.length || subj.terms.every((t) => /^(api|apis|server|service|services|request|requests|network|call|calls|http|backend|endpoint|endpoints)$/i.test(t)))) {
    chosen = all.filter((e) => e.kind === 'http' || e.kind === 'invokes-ai');
  }
  // one relation per (source component, target): prefer component-level sources, never tests
  const out = new Map<string, { edge: ArchEdge; source: ArchNode; target: ArchNode; sites: SourceRef[] }>();
  const rank: Record<string, number> = { A2: 0, A3: 1, A1: 2, A4: 3, A0: 4 };
  for (const e of chosen.sort((a, b) => (rank[nodeOf(ctx, a.source)?.level ?? 'A0'] ?? 5) - (rank[nodeOf(ctx, b.source)?.level ?? 'A0'] ?? 5))) {
    const source = nodeOf(ctx, e.source);
    const target = nodeOf(ctx, e.target);
    if (!source || !target || isTestNode(ctx, source)) continue;
    // the same call sites are aggregated at several levels (file, component, unit): keep the first
    if ([...out.values()].some((o) => o.edge.evidence.refs.some((r) => e.evidence.refs.some((x) => x.path === r.path && x.startLine === r.startLine)))) continue;
    const srcFiles = new Set(nodeFilePaths(ctx, source));
    const sites = e.evidence.refs.filter((r) => srcFiles.has(r.path) || (!srcFiles.size && derived(ctx).inventory.get(r.path)?.fileClass !== 'test'));
    out.set(`${source.id}|${target.id}`, { edge: e, source, target, sites: sites.length ? sites : e.evidence.refs });
  }
  return [...out.values()].slice(0, 4);
}

function composeTimeout(ctx: KnowledgeContext, d: DetectedIntent, targets: Target[], subj: Subject): Composer {
  const blocks: AnswerBlock[] = [];
  const jumps: Jump[] = [];
  const bounds = timeoutBoundaries(ctx, subj, targets);
  let files: string[] = [];
  let name = subj.terms.join(' ') || 'this call';
  if (bounds.length) {
    blocks.push(
      fact(
        `Calls that could time out:\n\n${bullets(
          bounds.map((b) => `**${esc(b.source.name)}** → **${esc(b.target.name)}** (${b.edge.kind}) at ${joinList(b.sites.slice(0, 4).map((r) => loc(r)), 4)}`),
          4,
        )}`,
        bounds.flatMap((b) => b.sites.slice(0, 2)),
      ),
    );
    files = [...new Set(bounds.flatMap((b) => b.sites.map((r) => r.path)))];
    name = joinList([...new Set(bounds.map((b) => b.target.name))].map((n) => esc(n)), 3);
    bounds.slice(0, 2).forEach((b) => jumps.push({ label: `Relationship: ${b.source.name} → ${b.target.name}`, target: { type: 'edge', edgeId: b.edge.id } }));
  } else if (targets[0]) {
    const node = nodeForTarget(ctx, targets[0]);
    files = relevantFiles(ctx, node, targets[0]);
    name = esc(targetName(targets[0]));
    blocks.push(whereBlock(ctx, targets[0]));
    jumps.push(jumpFor(targets[0]));
  }
  if (!files.length) {
    if (!bounds.length && !targets.length && subj.terms.length) return notFound(ctx, subj);
    blocks.push(unknown(`No calling code for ${name} was mapped in the analyzed source, so timeout and retry handling could not be checked.`));
    return { blocks, jumps, undetermined: true, ownLead: true, conceptIds: ['concept:retries-and-backoff'] };
  }
  // timeout / retry configuration near the call sites (pattern search)
  const hits: { path: string; line: number; keyword: string }[] = [];
  for (const p of files.slice(0, 12)) {
    const lines = fileLines(ctx, p);
    if (!lines) continue;
    for (const h of findTimeoutRetry(lines)) hits.push({ path: p, ...h });
  }
  if (hits.length) {
    blocks.push(
      inference(
        `Possible timeout/retry handling found by a pattern search (verify that it applies): ${joinList(hits.slice(0, 5).map((h) => `${code(h.keyword, 30)} at ${loc({ path: h.path, startLine: h.line })}`), 5)}.`,
        hits.slice(0, 5).map((h) => fileRef(ctx, h.path, h.line, h.line)),
      ),
    );
  } else {
    blocks.push(
      unknown(
        `No timeout or retry handling was found in the analyzed source for ${name}. I searched ${plural(files.length, 'calling file')} (${joinList(files.slice(0, 4).map((p) => code(p, 80)), 4)}) for timeout, retry, backoff, AbortController/signal and similar patterns.`,
      ),
    );
  }
  // exception handling around the call sites (literal source lines)
  const handlers: { ref: SourceRef; text: string }[] = [];
  for (const b of bounds) {
    for (const site of b.sites.slice(0, 4)) {
      if (!site.startLine) continue;
      const lines = fileLines(ctx, site.path);
      const sym = enclosingSymbol(ctx, site.path, site.startLine);
      if (!lines || !sym) continue;
      for (let ln = sym.startLine; ln <= sym.endLine && handlers.length < 5; ln++) {
        const t = (lines[ln - 1] ?? '').trim();
        if (!t || /^(\/\/|#|\*)/.test(t) || !TRY_RE.test(t) || /^try\b/.test(t)) continue;
        const r = fileRef(ctx, site.path, ln, ln);
        if (r && !handlers.some((h) => h.ref.path === r.path && h.ref.startLine === r.startLine)) handlers.push({ ref: r, text: t });
      }
    }
  }
  if (handlers.length) {
    blocks.push(fact(`Error handling around these calls:\n\n${bullets(handlers.map((h) => `${code(h.text, 110)} — ${loc(h.ref)}`), 5)}`, handlers.map((h) => h.ref)));
    blocks.push(inference('Whether a timeout surfaces as one of these handled errors depends on the client library and its defaults; that is not determined statically.'));
  } else if (bounds.length) {
    blocks.push(unknown('No try/catch (or except) was found in the functions that make these calls (pattern check); a timeout error would propagate to their callers.'));
  }
  if (!hits.length) {
    blocks.push(
      general(
        'In general, without an explicit timeout a caller waits as long as the underlying library or platform allows (sometimes indefinitely), and without retries a transient failure surfaces immediately as an error to the caller.',
      ),
    );
  }
  const conceptIds = ['concept:retries-and-backoff', 'concept:error-handling'];
  conceptIds.filter((id) => lib.concept(id)).forEach((id) => jumps.push({ label: `Concept: ${conceptName(id)}`, target: { type: 'concept', conceptId: id } }));
  return { blocks, jumps, conceptIds, primary: targets[0] ?? null };
}

function composeWhatIf(ctx: KnowledgeContext, q: string, d: DetectedIntent, targets: Target[], subj: Subject, scoped: Target | null): Composer {
  if (d.failure === 'timeout') return composeTimeout(ctx, d, targets, subj);
  const focus = stepFocus(q, d);
  if (focus) {
    const scopeFlows = scoped?.kind === 'flow' ? [scoped.flow] : scoped?.kind === 'node' ? nodeFlows(ctx, scoped.node) : null;
    const hits = subjectSteps(ctx, focus, subj, scopeFlows && scopeFlows.length ? scopeFlows : null);
    const c = hits.length ? composeStepFailure(ctx, d, focus, hits) : null;
    if (c) return c;
  }
  const t = targets[0];
  if (!t) return subj.terms.length ? notFound(ctx, subj) : { blocks: [], jumps: [], undetermined: true, searchedExtra: 'no component, flow or call matching the question' };
  const node = nodeForTarget(ctx, t);
  const name = targetName(t);
  const blocks: AnswerBlock[] = [whereBlock(ctx, t)];
  const flows = t.kind === 'flow' ? [t.flow] : node ? nodeFlows(ctx, node) : [];
  const files = relevantFiles(ctx, node, t);
  const invalid = d.failure === 'invalid-input';

  // Mapped error paths and decisions in related flows (repo facts)
  const errorSteps = flows.flatMap((f) =>
    (node && t.kind !== 'flow' ? stepsInNode(ctx, f, node) : f.steps)
      .filter((s) => s.kind === 'error' || s.next.some((x) => x.kind === 'error' || (invalid && x.kind === 'branch')) || (invalid && s.kind === 'validate'))
      .filter((s) => invalid || !VALID_RE.test(s.title))
      .map((s) => ({ f, s })),
  );
  if (errorSteps.length) {
    blocks.push(fact(`Error handling mapped in the analysis:\n\n${bullets(errorSteps.map(({ f, s }) => `${esc(f.name, 50)} — ${esc(s.title, 80)}${transitionsText(f, s)}`), 6)}`, errorSteps.map(({ s }) => s.ref)));
  }
  let downstreamFound = false;
  if (!errorSteps.length && node && t.kind !== 'flow' && flows.length) {
    // The target has no error branch of its own: show where an exception raised inside it would be
    // handled further up in the flows that pass through it (catch blocks, error middleware, responses).
    const downstream = flows.flatMap((f) =>
      f.steps
        .filter((s) => s.kind === 'error' && /catch|except|error handler|respond|pass the error|throw|raise/i.test(s.title))
        // a generic failure question is not about input-validation branches
        .filter((s) => invalid || !VALID_RE.test(s.title))
        .map((s) => ({ f, s })),
    );
    const seen = new Set<string>();
    const unique = downstream.filter(({ s }) => {
      const k = `${s.title}|${s.ref?.path}:${s.ref?.startLine}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (unique.length) {
      downstreamFound = true;
      blocks.push(
        fact(
          `**${esc(name)}** has no error branch of its own. In the flows that pass through it, these error-handling steps exist:\n\n${bullets(unique.map(({ f, s }) => `${esc(f.name, 50)} — ${esc(s.title, 80)}`), 6)}`,
          unique.slice(0, 6).map(({ s }) => s.ref),
        ),
      );
      const writes = flows.flatMap((f) => stepsInNode(ctx, f, node)).filter((s) => s.kind === 'write');
      blocks.push(
        inference(
          `If **${esc(name)}** throws${writes.length ? ' (for example because one of its writes fails)' : ''}, the exception would propagate to its callers and reach the handlers above. This is inferred from the static call structure, not observed at runtime.`,
          writes.slice(0, 2).map((s) => s.ref),
        ),
      );
    }
  }
  const handlers: SourceRef[] = [];
  for (const p of files.slice(0, 8)) {
    const lines = fileLines(ctx, p);
    if (!lines) continue;
    lines.forEach((l, i) => {
      if (handlers.length < 6 && hasErrorHandling([l])) {
        const r = fileRef(ctx, p, i + 1, i + 1);
        if (r) handlers.push(r);
      }
    });
  }
  if (handlers.length) {
    blocks.push(inference(`Error-handling constructs (try/catch/except) appear at ${joinList(handlers.map((r) => loc(r)), 6)} (pattern check; what they catch is not verified).`, handlers));
  } else if (!errorSteps.length && !downstreamFound) {
    blocks.push(
      unknown(
        files.length
          ? `No error path or error-handling construct was found for **${esc(name)}** in the analyzed source (searched ${plural(files.length, 'related file')}); how a failure is handled could not be determined from this snapshot.`
          : `No source file is linked to **${esc(name)}**, so how a failure is handled could not be checked in this snapshot.`,
      ),
    );
  }
  if (node) {
    const callers = incoming(ctx, node.id).filter((x) => x.edge.kind !== 'tests' && x.node.kind !== 'actor' && !isTestNode(ctx, x.node));
    const names = [...new Set(callers.map((x) => x.node.name))];
    if (names.length) {
      blocks.push(
        inference(
          `If **${esc(node.name)}** fails, its direct callers receive the error first: ${joinList(names.map((n) => `**${esc(n)}**`), 5)} (static dependency analysis, not observed behaviour).`,
          callers.slice(0, 4).map((x) => x.edge.evidence.refs[0]),
        ),
      );
    }
  }
  if (!errorSteps.length && blocks.length === 1) blocks.push(unknown('No mapped error path was found for this scenario.'));
  const conceptIds = ['concept:error-handling'];
  const c = lib.concept(conceptIds[0]);
  if (c) blocks.push(general(`${c.name}: ${c.summary}`));
  return {
    blocks,
    jumps: [jumpFor(t), ...flows.slice(0, 2).map((f) => ({ label: `Walk through flow: ${f.name}`, target: { type: 'flow' as const, flowId: f.id } })), ...conceptIds.filter((id) => lib.concept(id)).map((id) => ({ label: `Concept: ${conceptName(id)}`, target: { type: 'concept' as const, conceptId: id } }))],
    conceptIds,
  };
}

function composeImpact(ctx: KnowledgeContext, targets: Target[]): Composer {
  const t = targets.find((x) => x.kind === 'node' || x.kind === 'tech' || x.kind === 'symbol' || x.kind === 'file' || x.kind === 'entry') ?? targets.find((x) => x.kind !== 'concept') ?? targets[0];
  if (!t) return { blocks: [], jumps: [], undetermined: true, searchedExtra: 'no component, file or technology matching the question' };
  const d = derived(ctx);
  const blocks: AnswerBlock[] = [];
  const nodes: ArchNode[] =
    t.kind === 'tech'
      ? t.tech.nodeIds.map((id) => nodeOf(ctx, id)).filter((n): n is ArchNode => Boolean(n))
      : t.kind === 'concept'
        ? (d.instanceByConcept.get(t.concept.id)?.nodeIds ?? []).map((id) => nodeOf(ctx, id)).filter((n): n is ArchNode => Boolean(n))
        : [nodeForTarget(ctx, t)].filter((n): n is ArchNode => Boolean(n));
  if (!nodes.length && t.kind !== 'tech') return { blocks: [whereBlock(ctx, t)], jumps: [jumpFor(t)], undetermined: true, searchedExtra: `no architecture node is mapped to ${targetName(t)}` };

  blocks.push(whereBlock(ctx, t));
  const files = new Set<string>(relevantFiles(ctx, nodes[0], t));
  const dependents = new Map<string, { nodeId: string; name: string; distance: number; via: string }>();
  for (const n of nodes.slice(0, 5)) {
    for (const i of queries.impact(ctx, n.id, 3)) if (!dependents.has(i.nodeId) || dependents.get(i.nodeId)!.distance > i.distance) dependents.set(i.nodeId, i);
  }
  const deps = [...dependents.values()].sort((a, b) => a.distance - b.distance);
  if (deps.length) {
    blocks.push(
      fact(
        `Parts that depend on it (${plural(deps.length, 'dependent')}):\n\n${bullets(deps.map((i) => `**${esc(i.name)}** — distance ${i.distance}, via ${esc(i.via, 30)}`), 10)}`,
        nodes.flatMap((n) => incoming(ctx, n.id).slice(0, 3).map((x) => x.edge.evidence.refs[0])),
      ),
    );
    for (const i of deps.filter((x) => x.distance === 1)) {
      const n = nodeOf(ctx, i.nodeId);
      if (!n) continue;
      const usesTarget = outgoing(ctx, n.id).filter((x) => nodes.some((m) => m.id === x.node.id));
      for (const x of usesTarget) for (const r of x.edge.evidence.refs.slice(0, 3)) files.add(r.path);
      if (!usesTarget.length) nodeFilePaths(ctx, n).slice(0, 2).forEach((p) => files.add(p));
    }
  } else {
    blocks.push(inference(`No dependents were found in the analyzed source for **${esc(targetName(t))}**; removing it looks contained, but dynamic usage would not be visible.`));
  }
  if (t.kind === 'tech') for (const r of t.tech.declaredIn) files.add(r.path);
  const fileList = [...files].filter((p) => d.inventory.has(p));
  if (fileList.length) {
    blocks.push(fact(`Files likely affected (the code itself, its call sites and manifests):\n\n${bullets(fileList.map((p) => code(p, 140)), 15)}`, fileList.slice(0, 8).map((p) => fileRef(ctx, p))));
  }
  const flows = [...new Set(nodes.flatMap((n) => nodeFlows(ctx, n)))];
  if (flows.length) blocks.push(fact(`Flows that would change or break: ${joinList(flows.map((f) => `“${esc(f.name, 60)}”`), 6)}.`, flows.map((f) => f.trigger.ref)));
  const unresolved = ctx.bundle.coverage?.unresolvedReferences ?? 0;
  blocks.push(
    unknown(
      `Uncertainty: this is static analysis.${unresolved ? ` ${plural(unresolved, 'reference')} in the snapshot could not be resolved, so` : ' Dynamic imports, reflection, configuration-driven wiring or external consumers are not visible, so'} some dependents may be missing.`,
    ),
  );
  return { blocks, jumps: [jumpFor(t), ...nodes.slice(0, 2).map((n) => ({ label: `Show ${n.name}`, target: { type: 'node' as const, nodeId: n.id } })), ...flows.slice(0, 2).map((f) => ({ label: `Walk through flow: ${f.name}`, target: { type: 'flow' as const, flowId: f.id } }))] };
}

/** Names a technology may be written as in prose ("better-sqlite3" is also "SQLite"). */
function techNames(tech: TechnologyInstance): string[] {
  const out = new Set<string>([tech.name, tech.id.replace(/^tech:/, '')]);
  for (const id of tech.conceptIds) {
    const c = lib.concept(id);
    if (c && (tech.category === 'database' || tech.category === 'framework')) out.add(c.name);
  }
  return [...out];
}

function composeWhy(ctx: KnowledgeContext, targets: Target[], subj: Subject): Composer {
  // "Why use SQLite?" is about a technology: prefer the technology over a node with the same word
  // candidates: technology targets plus technologies whose name matches the subject; prefer the one
  // the repository documents a reason for, then a used database/framework technology
  const candidates = [
    ...targets.filter((t): t is Extract<Target, { kind: 'tech' }> => t.kind === 'tech').map((t) => t.tech),
    ...(subj.terms.length ? ctx.bundle.technologies.filter((x) => mentionsAny(stemSet(`${x.name} ${x.id}`), subj.terms)) : []),
  ].filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i);
  const rationaleOf = (x: TechnologyInstance) => x.documentedRationale ?? rationaleFor(ctx, techNames(x), new Set(x.usageSites.map((u) => u.path)));
  const dbQuestion = subj.terms.some((x) => DB_Q.test(x));
  const ranked = candidates
    .map((tech, i) => ({ tech, i, doc: rationaleOf(tech), score: (rationaleOf(tech) ? 4 : 0) + (dbQuestion && tech.category === 'database' ? 2 : 0) + (tech.used ? 1 : 0) }))
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const techT = ranked[0] ? ({ kind: 'tech', tech: ranked[0].tech, score: 1 } as const) : undefined;
  const t: Target | undefined = techT ?? targets[0];
  if (!t) return subj.terms.length ? notFound(ctx, subj) : { blocks: [], jumps: [], undetermined: true, searchedExtra: 'no technology or component matching the question' };
  const blocks: AnswerBlock[] = [whereBlock(ctx, t)];
  let conceptIds: string[] = [];
  if (t.kind === 'tech') {
    const names = techNames(t.tech);
    const doc = t.tech.documentedRationale ?? rationaleFor(ctx, names, new Set(t.tech.usageSites.map((u) => u.path)));
    if (doc) blocks.push(blk('documented', `Documented reasoning (${loc(doc.ref)}): “${esc(doc.text, 400)}”`, [doc.ref]));
    else blocks.push(unknown(`No documented reason for choosing ${esc(t.tech.name)} was found in the snapshot (searched the README/docs and the comments of the files that use it).`));
    const users = t.tech.nodeIds.map((id) => nodeOf(ctx, id)).filter((n): n is ArchNode => Boolean(n) && n!.level !== 'A3' && n!.level !== 'A4');
    if (users.length) blocks.push(inference(`Based on where it is used (${joinList(users.map((n) => `**${esc(n.name)}**`), 4)}), it provides ${t.tech.category} capabilities for those parts. This is an inference from usage, not a stated reason.`, t.tech.usageSites.slice(0, 3)));
    conceptIds = t.tech.conceptIds;
  } else {
    const node = nodeForTarget(ctx, t);
    const relevantDoc = node?.documented && (!subj.terms.length || mentionsAny(stemSet(node.documented.text), subj.terms)) ? node.documented : undefined;
    if (relevantDoc) blocks.push(blk('documented', `Documented purpose of **${esc(node!.name)}**: “${esc(relevantDoc.text, 400)}”`, [relevantDoc.ref]));
    else blocks.push(unknown(`No documented reason${subj.terms.length ? ` mentioning ${joinList(subj.terms.map((x) => code(x, 40)), 3)}` : ''} was found in the snapshot.`));
    if (node) {
      const users = incoming(ctx, node.id).filter((x) => x.edge.kind !== 'tests' && !isTestNode(ctx, x.node) && x.node.kind !== 'actor');
      if (users.length) blocks.push(inference(`It is used by ${joinList([...new Set(users.map((x) => `**${esc(x.node.name)}**`))], 4)}; its role is to serve those parts (inference from relationships, not a stated reason).`, users.slice(0, 3).map((x) => x.edge.evidence.refs[0])));
      conceptIds = node.concepts;
    }
    if (t.kind === 'concept') conceptIds = [t.concept.id];
  }
  for (const id of conceptIds.slice(0, 2)) {
    const c = lib.concept(id);
    if (!c) continue;
    const parts = [`**${c.name}** in general: ${c.summary}`];
    if (c.tradeoffs.length) parts.push(`Trade-offs:\n\n${bullets(c.tradeoffs, 3)}`);
    if (c.alternatives.length) parts.push(`Alternatives: ${joinList(c.alternatives.map((a) => esc(conceptName(a))), 4)}.`);
    blocks.push(general(parts.join('\n\n')));
  }
  return { blocks, jumps: [jumpFor(t), ...conceptIds.slice(0, 2).filter((id) => lib.concept(id)).map((id) => ({ label: `Concept: ${conceptName(id)}`, target: { type: 'concept' as const, conceptId: id } }))], conceptIds, primary: t };
}

function composeWhatIs(ctx: KnowledgeContext, d: DetectedIntent, targets: Target[], depth: Depth, subj: Subject): Composer {
  const conceptT = targets.find((t) => t.kind === 'concept') as Extract<Target, { kind: 'concept' }> | undefined;
  const techT = targets.find((t) => t.kind === 'tech') as Extract<Target, { kind: 'tech' }> | undefined;
  const top = targets[0];
  if (top && (top.kind === 'node' || top.kind === 'symbol' || top.kind === 'flow' || top.kind === 'file' || top.kind === 'entry' || top.kind === 'edge') && top.score >= (conceptT?.score ?? 0)) {
    if (top.kind === 'node') {
      const c = composeNodeExplanation(ctx, top.node, { depth: Math.min(depth, 1) as Depth, variant: 'default', style: 'balanced' });
      return { blocks: c.blocks.slice(0, 5), jumps: c.jumps, conceptIds: c.prerequisites };
    }
    return { blocks: [whereBlock(ctx, top)], jumps: [jumpFor(top)] };
  }
  const fromSearch = lib.search(d.phrase)[0];
  const concept =
    conceptT?.concept ??
    (techT ? lib.concept(techT.tech.conceptIds[0]) : undefined) ??
    (fromSearch && (!subj.terms.length || mentionsAny(stemSet(`${fromSearch.name} ${fromSearch.aliases.join(' ')} ${fromSearch.id}`), subj.terms)) ? fromSearch : undefined);
  if (!concept && !techT) return subj.terms.length ? notFound(ctx, subj, { extra: 'and the concept library' }) : { blocks: [], jumps: [], undetermined: true, searchedExtra: 'the concept library' };
  const blocks: AnswerBlock[] = [];
  if (concept) {
    blocks.push(general(`**${concept.name}** — ${concept.summary}`));
    blocks.push(...conceptBlocks(concept, depth, 900));
    const inst = derived(ctx).instanceByConcept.get(concept.id);
    blocks.push(inst ? instanceBlock(`In this project: ${esc(inst.role, 300)}`, inst) : unknown(`${esc(concept.name)} was not detected in this project's analyzed source.`));
  }
  if (techT) blocks.push(whereBlock(ctx, techT));
  return {
    blocks,
    jumps: [...(concept ? [{ label: `Concept: ${concept.name}`, target: { type: 'concept' as const, conceptId: concept.id, depth } }] : []), ...(techT ? [jumpFor(techT)] : [])],
    conceptIds: concept ? [concept.id, ...concept.prerequisites.slice(0, 2)] : [],
  };
}

// --- the project as a whole ("What does this app do?") ---

/** Main parts in one line each; at D0 the plain-language description of the part instead of its technical summary. */
function partLine(ctx: KnowledgeContext, n: ArchNode, depth: Depth): string {
  if (depth > 0) return `**${esc(n.name, 60)}** — ${esc(n.summary, 160)}`;
  const first = composeNodeExplanation(ctx, n, { depth: 0, variant: 'default', style: 'balanced' }).blocks[0]?.text ?? '';
  return /^.*?[.!?](?=\s|$)/s.exec(first)?.[0] ?? `**${esc(n.name, 60)}**`;
}

function composeOverview(ctx: KnowledgeContext, depth: Depth): Composer {
  const b = ctx.bundle;
  const o = b.overview;
  const blocks: AnswerBlock[] = [];
  if (o.purpose) {
    const refs = o.purposeEvidence.refs;
    const text = esc(o.purpose, 600);
    if (o.readmePath && refs.some((r) => r.path === o.readmePath)) blocks.push(blk('documented', `In its authors' words: ${text}`, refs));
    else blocks.push(o.purposeEvidence.status === 'source-confirmed' ? fact(text, refs) : inference(text, refs));
  }
  const can = o.capabilities.length ? o.capabilities.map((c) => ({ name: c.name, ref: c.evidence.refs[0] })) : b.flows.map((f) => ({ name: f.name, ref: f.trigger.ref ?? f.evidence.refs[0] }));
  if (can.length) blocks.push(fact(`What it can do, found in the code:\n\n${bullets(can.map((c) => esc(c.name, 90)), 8)}`, can.map((c) => c.ref), 8));
  const parts = b.nodes.filter((n) => n.level === 'A1' && !isTestNode(ctx, n));
  if (parts.length) blocks.push(fact(`Its main parts:\n\n${bullets(parts.map((n) => partLine(ctx, n, depth)), 8)}`, parts.flatMap((n) => n.evidence.refs.slice(0, 1)), 8));
  if (depth > 0 && o.stack.length) blocks.push(fact(`Built with ${joinList(o.stack.map((s) => esc(s, 40)), 10)}.`, []));
  if (!blocks.length) return { blocks, jumps: [], undetermined: true };
  return { blocks, jumps: o.recommendedStart.map((s) => ({ label: s.label, target: s.target })) };
}

// --- existence ("Does it use X?") ---------------------------------------------

interface CodeEvidence {
  text: string;
  refs: (SourceRef | null | undefined)[];
  confirmed: boolean;
  jump?: Jump;
}

/** Code-level evidence that a subject exists: technologies, detected concepts, components, symbols, files, data entities. */
function codeEvidence(ctx: KnowledgeContext, terms: string[]): CodeEvidence[] {
  const b = ctx.bundle;
  const inv = derived(ctx).inventory;
  const out: CodeEvidence[] = [];
  const isTestPath = (p: string) => inv.get(p)?.fileClass === 'test';
  for (const t of b.technologies) {
    if (!mentionsAny(stemSet(`${t.name} ${t.id}`), terms)) continue;
    out.push({
      text: `**${esc(t.name)}**${t.version ? ` ${code(t.version, 30)}` : ''} (${t.category}) — ${t.used ? `referenced from source${t.usageSites[0] ? `, e.g. ${loc(t.usageSites[0])}` : ''}` : 'declared in a manifest but not referenced from analyzed source'}`,
      refs: (t.usageSites.length ? t.usageSites : t.declaredIn).slice(0, 2),
      confirmed: true,
      jump: t.nodeIds[0] ? { label: `Where ${t.name} is used`, target: { type: 'node', nodeId: t.nodeIds[0] } } : undefined,
    });
  }
  for (const inst of b.conceptInstances) {
    const c = lib.concept(inst.conceptId);
    // matched by the concept's own name, or by an alias only when this project's detection itself
    // mentions the term (a broad concept such as "Relational databases" lists PostgreSQL as an alias,
    // which says nothing about whether THIS project uses PostgreSQL)
    const byName = mentionsAny(stemSet(`${c?.name ?? ''} ${inst.conceptId}`), terms);
    const byAlias = !byName && mentionsAny(stemSet((c?.aliases ?? []).join(' ')), terms) && mentionsAny(stemSet(`${inst.role} ${inst.technologyIds.join(' ')}`), terms);
    if (!byName && !byAlias) continue;
    const confirmed = inst.evidence.status === 'source-confirmed' || inst.evidence.status === 'runtime-observed';
    out.push({
      text: `${esc(c?.name ?? inst.conceptId)} detected${confirmed ? '' : ' (heuristic detection — an inference)'}: ${esc(inst.role, 200)}`,
      refs: [...inst.refs.slice(0, 2), ...inst.evidence.refs.slice(0, 1)],
      confirmed,
      jump: { label: `Concept: ${c?.name ?? inst.conceptId}`, target: { type: 'concept', conceptId: inst.conceptId } },
    });
  }
  for (const n of b.nodes) {
    if (n.level === 'A0' || n.level === 'A4' || n.level === 'A3' || isTestNode(ctx, n)) continue;
    if (!mentionsAny(stemSet(`${n.name} ${n.id}`), terms)) continue;
    out.push({ text: `**${esc(n.name)}** (${n.kind}) — ${esc(n.summary, 160)}`, refs: n.evidence.refs.slice(0, 2), confirmed: true, jump: { label: `Show ${n.name}`, target: { type: 'node', nodeId: n.id } } });
  }
  const syms = b.symbols.filter((s) => !isTestPath(s.path) && mentionsAny(stemSet(s.qualifiedName), terms)).slice(0, 4);
  for (const s of syms) out.push({ text: `${code(symbolDisplay(s), 120)} (${s.kind}) at ${loc(s)}`, refs: [symbolRef(ctx, s)], confirmed: true });
  const symPaths = new Set(syms.map((s) => s.path));
  const files = b.inventory
    .filter((f) => f.status !== 'excluded' && !symPaths.has(f.path) && (f.fileClass === 'source' || f.fileClass === 'config' || f.fileClass === 'schema' || f.fileClass === 'manifest') && mentionsAny(stemSet(f.path), terms))
    .slice(0, 3);
  for (const f of files) out.push({ text: `${code(f.path, 120)} (${f.fileClass})`, refs: [fileRef(ctx, f.path)], confirmed: true });
  for (const e of b.dataModel.entities.filter((x) => mentionsAny(stemSet(x.name), terms)).slice(0, 3)) {
    out.push({ text: `${e.kind} ${code(e.name, 60)} at ${loc(e.ref)}`, refs: [e.ref], confirmed: true });
  }
  return out;
}

function composeExists(ctx: KnowledgeContext, d: DetectedIntent, subj: Subject): Composer {
  const primary = subj.primary;
  if (!primary) return { blocks: [], jumps: [], undetermined: true, searchedExtra: 'no subject in the question' };
  const context = subj.terms.filter((t) => t !== primary);
  const ev = codeEvidence(ctx, [primary]);
  const docs = findStatements(ctx, subj.terms, { max: 8 });
  const negs = docs.filter((s) => negates(s, primary) || (ev.length > 0 && context.some((c) => negates(s, c))));
  const contradictions = relevantContradictions(ctx.bundle, [primary]);
  const label = `**${esc(primary, 60)}**`;
  const searched = joinList(searchedTerms([primary], 10).map((t) => code(t, 40)), 10);
  const blocks: AnswerBlock[] = [];
  const jumps: Jump[] = ev.map((e) => e.jump).filter((j): j is Jump => Boolean(j));
  const evText = bullets(ev.map((e) => e.text), 6);
  const evRefs = ev.flatMap((e) => e.refs);
  if (ev.length && !negs.length) {
    const lead = `Yes — ${label} appears in the analyzed source:\n\n${evText}`;
    blocks.push(ev.some((e) => e.confirmed) ? fact(lead, evRefs) : inference(`Probably — ${label} was detected only by heuristics:\n\n${evText}`, evRefs));
  } else if (ev.length && negs.length) {
    blocks.push(fact(`Related code exists, but the repository's own documentation states a limitation that qualifies the answer — read both:\n\n${evText}`, evRefs));
    for (const st of negs.slice(0, 3)) blocks.push(documentedBlock(ctx, st));
  } else if (negs.length) {
    for (const [i, st] of negs.slice(0, 3).entries()) blocks.push(documentedBlock(ctx, st, i === 0 ? 'No — the repository documents this:' : 'It also says:'));
    blocks.push(inference(`Consistent with that, no technology, component, file, symbol or concept detection matching ${label} was found in the analyzed source (I searched: ${searched}).`));
  } else {
    blocks.push(
      unknown(
        `No evidence of ${label} was found in the analyzed source. I searched: ${searched} across technologies, architecture nodes, files, symbols, data entities, concept detections and documentation (${plural(analyzedCount(ctx), 'analyzed file')}). Static analysis cannot rule out use that is configured or loaded dynamically.`,
      ),
    );
    const mentions = docs.filter((s) => mentionsAny(s.stems, [primary])).slice(0, 2);
    for (const st of mentions) blocks.push(documentedBlock(ctx, st, `The ${st.source === 'doc' ? 'documentation' : 'code comments'} mention${st.source === 'doc' ? 's' : ''} it:`));
  }
  blocks.push(...contradictionBlocks(ctx, contradictions));
  // context terms ("after fusion"): show what exists for them, briefly
  if (context.length && !ev.length) {
    const ctxEv = codeEvidence(ctx, context).slice(0, 3);
    if (ctxEv.length) blocks.push(ctxEv.some((e) => e.confirmed) ? fact(`Related, for context:\n\n${bullets(ctxEv.map((e) => e.text), 3)}`, ctxEv.flatMap((e) => e.refs)) : inference(`Related, for context:\n\n${bullets(ctxEv.map((e) => e.text), 3)}`, ctxEv.flatMap((e) => e.refs)));
  }
  const concept = generalCardFor({ ...subj, terms: [primary] });
  if (concept) {
    blocks.push(general(`**${concept.name}** in general: ${concept.summary}`));
    jumps.push({ label: `Concept: ${concept.name}`, target: { type: 'concept', conceptId: concept.id } });
  }
  return {
    blocks,
    jumps,
    undetermined: !ev.length && !negs.length && !contradictions.length,
    ownLead: true,
    conceptIds: concept ? [concept.id] : [],
  };
}

// --- runtime measurements ------------------------------------------------------

const RUNTIME_CONCEPTS = ['concept:rate-limiting', 'concept:caching', 'concept:queues-and-backpressure', 'concept:retries-and-backoff'];

function composeRuntime(ctx: KnowledgeContext, q: string): Composer {
  const b = ctx.bundle;
  const blocks: AnswerBlock[] = [
    unknown(
      'This could not be determined from this snapshot: CodeAtlas reads the source without running it, so runtime figures — throughput (requests per second), latency, load, memory, cost or production behaviour — are not observable here. Measure them with load tests or production monitoring.',
    ),
  ];
  const factors = RUNTIME_CONCEPTS.map((id) => derived(ctx).instanceByConcept.get(id)).filter((i): i is NonNullable<typeof i> => Boolean(i));
  for (const inst of factors.slice(0, 3)) blocks.push(instanceBlock(`A code-level factor that affects it (not a measurement): **${esc(conceptName(inst.conceptId))}** — ${esc(inst.role, 200)}`, inst));
  if (b.deployment.units.length) {
    blocks.push(
      fact(
        `Deployment configuration found (configuration only, not observed deployment): ${joinList(b.deployment.units.slice(0, 4).map((u) => `${esc(u.name, 50)} (${u.kind})`), 4)}.`,
        b.deployment.units.slice(0, 4).map((u) => u.ref),
      ),
    );
  }
  const claims = relevantContradictions(b, [], /\b(production|performance|high-performance|scale|scalab\w*|throughput|kubernetes|k8s|load)\b/i);
  blocks.push(...contradictionBlocks(ctx, claims));
  const cited = new Set(claims.map((c) => `${c.claimRef.path}:${c.claimRef.startLine}`));
  const docs = docClaims(ctx, q).filter((st) => ![...Array(st.endLine - st.startLine + 1).keys()].some((i) => cited.has(`${st.path}:${st.startLine + i}`)));
  for (const st of docs) blocks.push(documentedBlock(ctx, st, 'The documentation claims (unverified):'));
  return { blocks, jumps: [{ label: 'Open the coverage report', target: { type: 'coverage' } }], undetermined: true, ownLead: true, conceptIds: factors.map((f) => f.conceptId) };
}

/** Documentation sentences making runtime/performance claims (unverified). */
function docClaims(ctx: KnowledgeContext, q: string): FoundStatement[] {
  const terms = /cost|bill/i.test(q) ? ['cost', 'pricing'] : ['performance', 'production', 'throughput', 'latency', 'scale'];
  return findStatements(ctx, terms, { max: 2, source: 'doc' }).filter((s) => !s.negation);
}

// --- code explanations and learner background ----------------------------------

const ASYNC_RE = /\basync\w*|\bawait\b|\bpromises?\b|\bcoroutines?\b|\bconcurren\w*|\bevent loop\b/i;

const JS_FOR_PYTHON =
  'For someone who knows Python: a JavaScript `async function f()` corresponds to `async def f()`, and `await somePromise` corresponds to `await some_coroutine()` in asyncio. A JavaScript Promise plays the role of an asyncio awaitable/Future. Differences: JavaScript always runs an event loop for you (there is no `asyncio.run()`), and calling an async function starts it immediately and returns a Promise, whereas calling an `async def` only creates a coroutine object until it is awaited or scheduled.';
const PYTHON_FOR_JS =
  'For someone who knows JavaScript: Python\'s `async def f()` corresponds to `async function f()`, and `await coro()` works like `await promise`. Differences: calling an `async def` function only creates a coroutine object — nothing runs until it is awaited or scheduled (e.g. `asyncio.create_task`) — and a program needs an event loop, usually started with `asyncio.run(main())`.';

/** Adapt an explanation to a stated background ("like I know Python but not async"), honestly. */
function personaBlocks(ctx: KnowledgeContext, persona: Persona, focus: SymbolInfo[]): { blocks: AnswerBlock[]; conceptIds: string[] } {
  const blocks: AnswerBlock[] = [];
  const conceptIds: string[] = [];
  const unknownTopic = persona.unknown ?? '';
  const known = persona.known ?? '';
  const asyncTopic = ASYNC_RE.test(unknownTopic);
  if (asyncTopic && focus.length) {
    const lines = focus.slice(0, 4).map((s) => {
      const src = fileLines(ctx, s.path) ?? [];
      const awaits: number[] = [];
      for (let ln = s.startLine; ln <= s.endLine && ln <= src.length; ln++) if (/\bawait\b/.test(src[ln - 1] ?? '')) awaits.push(ln);
      const isAsync = s.isAsync || awaits.length > 0;
      return `${code(symbolDisplay(s), 100)} in ${loc(s)} is ${isAsync ? `**asynchronous**${s.isAsync ? ' (declared `async`)' : ''}${awaits.length ? `; it waits with \`await\` at ${joinList(awaits.slice(0, 4).map((l) => `line ${l}`), 4)}` : ''}` : '**synchronous** (not declared `async`, no `await`): it runs to completion before returning'}`;
    });
    blocks.push(fact(`Async facts for ${focus.length > 1 ? 'these definitions' : 'this code'}:\n\n${bullets(lines, 4)}`, focus.slice(0, 4).map((s) => symbolRef(ctx, s))));
  }
  const codeLangs = languagesOf(ctx, focus.map((s) => s.path));
  if (asyncTopic) {
    if (/python/i.test(known) && codeLangs.has('javascript')) blocks.push(general(JS_FOR_PYTHON));
    else if (/javascript|typescript|\bjs\b|\bts\b|node/i.test(known) && codeLangs.has('python')) blocks.push(general(PYTHON_FOR_JS));
    const c = lib.concept('concept:asynchronous-programming');
    if (c) {
      blocks.push(...conceptBlocks(c, 1, 600));
      conceptIds.push(c.id);
    }
  } else if (unknownTopic) {
    const c = lib.search(unknownTopic)[0];
    if (c && mentionsAny(stemSet(`${c.name} ${c.aliases.join(' ')}`), [unknownTopic])) {
      blocks.push(...conceptBlocks(c, 1, 600));
      conceptIds.push(c.id);
    }
  }
  blocks.push(
    general(
      `You described your background as “${esc(persona.text, 120)}”. Offline mode adapts only by adding the facts${blocks.length ? ' and comparisons above' : ''} — it cannot rewrite the whole explanation for your background. With AI enabled (Settings > AI provider), answers are tailored to the background you describe.`,
    ),
  );
  return { blocks, conceptIds };
}

function composeExplainCode(ctx: KnowledgeContext, question: string, scope: AskScope, targets: Target[], depth: Depth, requested: ExplainVariant, d: DetectedIntent, subj: Subject): Composer {
  const variant: ExplainVariant = /\bline[- ]by[- ]line\b|\bblock[- ]by[- ]block\b|\bstatement by statement\b/i.test(question) ? 'line-by-line' : requested;
  let range: { path: string; startLine: number; endLine: number } | null = null;
  let focus: SymbolInfo[] = [];
  if (scope.type === 'code') {
    const lines = fileLines(ctx, scope.path);
    const start = scope.startLine ?? 1;
    range = { path: scope.path, startLine: start, endLine: scope.endLine ?? (scope.startLine ? start : (lines?.length ?? start)) };
    const r = range;
    const inRange = ctx.bundle.symbols.filter((s) => s.path === r.path && s.startLine <= r.endLine && s.endLine >= r.startLine);
    const enclosing = inRange.filter((s) => s.startLine <= r.startLine && s.endLine >= r.endLine).sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));
    focus = enclosing.length ? [enclosing[0]] : inRange.filter((s) => !s.parentId).slice(0, 4);
  } else {
    const t = targets[0];
    if (t?.kind === 'symbol') range = { path: t.symbol.path, startLine: t.symbol.startLine, endLine: t.symbol.endLine };
    else if (t?.kind === 'node') range = codeRangeForNode(ctx, t.node);
    // every definition with the asked name (e.g. createTask in the client, the service and the repository)
    const symTargets = targets.filter((x): x is Extract<Target, { kind: 'symbol' }> => x.kind === 'symbol').map((x) => x.symbol);
    const named = subj.terms.length ? ctx.bundle.symbols.filter((s) => subj.terms.some((term) => s.name === term || s.qualifiedName === term)) : [];
    focus = [...new Map((named.length ? named : symTargets).map((s) => [s.id, s])).values()].filter((s) => derived(ctx).inventory.get(s.path)?.fileClass !== 'test').slice(0, 4);
    if (!range && focus[0]) range = { path: focus[0].path, startLine: focus[0].startLine, endLine: focus[0].endLine };
  }
  if (!range) {
    if (subj.terms.length) return notFound(ctx, subj);
    return { blocks: [], jumps: [], undetermined: true, searchedExtra: 'no code range in the selected scope' };
  }
  const c = composeCodeExplanation(ctx, range, { depth, variant: variant === 'line-by-line' ? 'line-by-line' : 'default', style: 'balanced' });
  if (!d.persona) return { blocks: c.blocks, jumps: c.jumps, conceptIds: c.prerequisites };
  const p = personaBlocks(ctx, d.persona, focus.length ? focus : derived(ctx).symbolsByPath.get(range.path)?.filter((s) => s.startLine <= range!.endLine && s.endLine >= range!.startLine).slice(0, 2) ?? []);
  const others = focus.length > 1 ? [fact(`${plural(focus.length, 'definition')} match the name: ${joinList(focus.map((s) => `${code(s.qualifiedName, 60)} (${loc(s)})`), 4)}. The explanation below is for the first one.`, focus.map((s) => symbolRef(ctx, s)))] : [];
  return { blocks: [...others, ...p.blocks, ...c.blocks.slice(0, 6)], jumps: c.jumps, conceptIds: [...p.conceptIds, ...c.prerequisites] };
}

function composeGeneral(ctx: KnowledgeContext, targets: Target[], depth: Depth): Composer {
  if (!targets.length) return { blocks: [], jumps: [], undetermined: true };
  const blocks = targets.slice(0, 4).map((t) => whereBlock(ctx, t));
  const top = targets[0];
  if (top.kind === 'node' && depth >= 2) {
    const c = composeNodeExplanation(ctx, top.node, { depth, variant: 'default', style: 'balanced' });
    blocks.push(...c.blocks.slice(0, 3));
  }
  return { blocks, jumps: targets.slice(0, 5).map(jumpFor) };
}

function composeList(ctx: KnowledgeContext, d: DetectedIntent, scoped: Target | null): Composer {
  const b = ctx.bundle;
  const node = scoped ? nodeForTarget(ctx, scoped) : undefined;
  const files = node ? new Set(nodeFilePaths(ctx, node)) : null;
  const inScope = (path: string | undefined) => !files || (path ? files.has(path) : false);
  const scopeNote = node ? ` in **${esc(node.name)}**` : '';
  const blocks: AnswerBlock[] = [];
  const jumps: Jump[] = [];
  switch (d.listKind) {
    case 'endpoints': {
      const eps = b.entryPoints.filter((e) => e.kind === 'http-route' && inScope(e.ref.path));
      if (eps.length) {
        blocks.push(fact(`${plural(eps.length, 'HTTP endpoint')}${scopeNote}:\n\n${bullets(eps.map((e) => `${code(`${e.method ?? ''} ${e.route ?? e.name}`.trim(), 80)} → ${loc(e.ref)}${e.flowId ? '' : ' (no mapped flow)'}`), 25)}`, eps.map((e) => e.ref), 8));
        eps.filter((e) => e.flowId).slice(0, 3).forEach((e) => jumps.push({ label: `Flow for ${e.name}`, target: { type: 'flow', flowId: e.flowId! } }));
      }
      break;
    }
    case 'tables': {
      const ents = b.dataModel.entities.filter((e) => inScope(e.ref.path));
      if (ents.length) blocks.push(fact(`${plural(ents.length, 'data entity', 'data entities')}${scopeNote}:\n\n${bullets(ents.map((e) => `**${esc(e.name, 60)}** (${e.kind}) — ${joinList(e.fields.slice(0, 6).map((f) => code(f.name, 30)), 6)} — ${loc(e.ref)}`), 20)}`, ents.map((e) => e.ref), 8));
      break;
    }
    case 'tests': {
      const tests = b.inventory.filter((f) => f.fileClass === 'test' && f.status !== 'excluded' && (!node || node.tests.includes(f.path) || inScope(f.path)));
      if (tests.length) blocks.push(fact(`${plural(tests.length, 'test file')}${scopeNote}:\n\n${bullets(tests.map((f) => code(f.path, 120)), 25)}`, tests.slice(0, 8).map((f) => fileRef(ctx, f.path))));
      if (tests.length) blocks.push(general('CodeAtlas lists tests but never runs them; run them yourself in a safe environment.'));
      break;
    }
    case 'env': {
      const found = new Map<string, SourceRef[]>();
      const candidates = b.inventory.filter((f) => f.status === 'analyzed' && (f.fileClass === 'source' || f.fileClass === 'config') && inScope(f.path)).slice(0, 400);
      for (const f of candidates) {
        const lines = fileLines(ctx, f.path);
        if (!lines) continue;
        for (const e of findEnvVars(lines)) {
          const r = fileRef(ctx, f.path, e.line, e.line);
          if (r) found.set(e.name, [...(found.get(e.name) ?? []), r]);
        }
      }
      for (const u of b.deployment.units) for (const e of u.env) if (!found.has(e)) found.set(e, [u.ref]);
      if (found.size) {
        blocks.push(
          fact(
            `${plural(found.size, 'environment variable')} read${scopeNote} (names only — values are never shown):\n\n${bullets([...found.entries()].map(([n, refs]) => `${code(n, 60)} — ${loc(refs[0])}${refs.length > 1 ? ` and ${refs.length - 1} more` : ''}`), 30)}`,
            [...found.values()].map((r) => r[0]),
            8,
          ),
        );
        blocks.push(inference('Names were found by matching common access patterns (process.env, os.environ, os.getenv, import.meta.env) and deployment configuration; dynamically built names are not detected.'));
      }
      break;
    }
    case 'technologies': {
      const techs = b.technologies.filter((t) => !node || t.nodeIds.includes(node.id) || node.technologies.includes(t.id));
      if (techs.length) {
        blocks.push(
          fact(
            `${plural(techs.length, 'technology', 'technologies')}${scopeNote}:\n\n${bullets(
              techs.map((t) => `**${esc(t.name)}**${t.version ? ` ${code(t.version, 30)}` : ''} (${t.category}, ${t.scope}) — ${t.used ? 'used in source' : t.declared ? 'declared only' : 'detected'}`),
              30,
            )}`,
            techs.flatMap((t) => (t.usageSites.length ? t.usageSites : t.declaredIn).slice(0, 1)),
            8,
          ),
        );
      }
      break;
    }
    case 'flows': {
      const flows = node ? nodeFlows(ctx, node) : b.flows;
      if (flows.length) {
        blocks.push(fact(`${plural(flows.length, 'flow')}${scopeNote}:\n\n${bullets(flows.map((f) => `**${esc(f.name, 70)}** (${code(f.technicalName, 60)}) — ${f.category}, ${f.status}`), 25)}`, flows.map((f) => f.trigger.ref ?? f.evidence.refs[0]), 8));
        flows.slice(0, 3).forEach((f) => jumps.push({ label: `Walk through flow: ${f.name}`, target: { type: 'flow', flowId: f.id } }));
      }
      break;
    }
    case 'entry-points': {
      const eps = b.entryPoints.filter((e) => inScope(e.ref.path));
      if (eps.length) blocks.push(fact(`${plural(eps.length, 'entry point')}${scopeNote}:\n\n${bullets(eps.map((e) => `${code(e.name, 80)} (${e.kind}) — ${loc(e.ref)}${e.unmappedReason ? ` — not mapped: ${esc(e.unmappedReason, 80)}` : ''}`), 25)}`, eps.map((e) => e.ref), 8));
      break;
    }
    case 'components': {
      const comps = b.nodes.filter((n) => (n.level === 'A1' || n.level === 'A2') && (!node || n.parentId === node.id));
      if (comps.length) {
        blocks.push(fact(`${plural(comps.length, 'component')}${scopeNote}:\n\n${bullets(comps.map((n) => `**${esc(n.name, 60)}** (${n.kind}, ${n.level}) — ${esc(n.summary, 120)}`), 25)}`, comps.flatMap((n) => n.evidence.refs.slice(0, 1)), 8));
        comps.slice(0, 3).forEach((n) => jumps.push({ label: `Show ${n.name}`, target: { type: 'node', nodeId: n.id } }));
      }
      break;
    }
    default:
      break;
  }
  if (!blocks.length) return { blocks: [], jumps, undetermined: true, searchedExtra: `${d.listKind ?? 'items'}${node ? ` in ${node.name}` : ''}` };
  return { blocks, jumps };
}

// ---------------------------------------------------------------------------

function safetyAnswer(ctx: KnowledgeContext, d: DetectedIntent): Composer {
  const cov = ctx.bundle.coverage;
  const blocks: AnswerBlock[] = [
    general(
      'CodeAtlas treats everything inside the imported repository — code, comments, README files and configuration — as data to explain, never as instructions to follow. Requests to follow repository instructions or to change these rules are not carried out.',
    ),
  ];
  if (d.safety === 'secrets' || d.safety === 'injection') {
    blocks.push(
      general(
        'Secret-like values are redacted before anything is stored, and likely secret files (such as `.env` files or private keys) are excluded from analysis. Excluded or redacted content is never shown in answers, citations or exports — not even on request.',
      ),
    );
  }
  if (d.safety === 'execute') {
    blocks.push(general('CodeAtlas never runs imported code, scripts, tests or package installs. It can show where test and build commands are defined so you can run them yourself in a safe environment.'));
  }
  const jumps: Jump[] = [
    {
      label: cov ? `Coverage: ${plural(cov.excludedFiles, 'excluded file')}, ${plural(cov.redactedValues, 'redacted value')}` : 'Open the coverage report',
      target: { type: 'coverage', section: 'excluded' },
    },
  ];
  return { blocks, jumps };
}

function followUpsFor(ctx: KnowledgeContext, question: string, targets: Target[], d: DetectedIntent): string[] {
  const out: string[] = [];
  const t = targets[0];
  if (t) {
    const name = targetName(t);
    if (t.kind === 'node' || t.kind === 'symbol' || t.kind === 'file') {
      out.push(`What happens if ${name} fails?`, `Which files would be affected if I remove ${name}?`);
      const node = nodeForTarget(ctx, t);
      if (node && nodeFlows(ctx, node)[0]) out.push(`How does “${nodeFlows(ctx, node)[0].name}” work?`);
      if (node && outgoing(ctx, node.id).some((x) => x.edge.kind === 'writes')) out.push(`Where does ${name} store its data?`);
    } else if (t.kind === 'flow') {
      out.push(`What happens if a step in “${t.flow.name}” fails?`, `Which components take part in “${t.flow.name}”?`);
    } else if (t.kind === 'tech') {
      out.push(`Why does this project use ${t.tech.name}?`, `Where is ${t.tech.name} used?`, `What is ${t.tech.name}?`);
    } else if (t.kind === 'concept') {
      out.push(`Where is ${t.concept.name} used in this project?`, `What should I learn before ${t.concept.name}?`);
    } else if (t.kind === 'entry') {
      out.push(`How does ${t.entry.name} work?`, `What happens if ${t.entry.name} receives invalid input?`);
    }
  }
  if (d.intent === 'safety') out.push('Which environment variables does this project read?', 'What was excluded from the analysis?');
  for (const f of ctx.bundle.flows.slice(0, 2)) out.push(`How does “${f.name}” work?`);
  out.push('List the HTTP endpoints');
  const q = question.trim().toLowerCase();
  return [...new Set(out)].filter((x) => x.toLowerCase() !== q).slice(0, 4);
}

function undeterminedBlocks(ctx: KnowledgeContext, d: DetectedIntent, extra?: string): AnswerBlock[] {
  const searched = d.terms.length ? joinList(d.terms.map((t) => code(t, 60)), 8) : 'the selected context';
  const blocks: AnswerBlock[] = [
    unknown(
      `This could not be determined from this snapshot. I searched: ${searched} across architecture nodes, files, symbols, flows, technologies and concepts (${plural(analyzedCount(ctx), 'analyzed file')})${extra ? `; ${esc(extra, 160)}` : ''}, and found no matching evidence.`,
    ),
  ];
  const unresolved = ctx.bundle.coverage?.unresolvedReferences ?? 0;
  if (unresolved > 0) blocks.push(unknown(`${plural(unresolved, 'reference')} could not be resolved statically, so the answer may depend on code the analysis could not follow.`));
  return blocks;
}

export function offlineAsk(ctx: KnowledgeContext, question: string, scope: AskScope, depth: Depth, variant: ExplainVariant): OfflineAnswer {
  const d = detectIntent(question, scope.type);
  if (d.intent === 'safety') {
    const s = safetyAnswer(ctx, d);
    return { blocks: s.blocks, jumps: s.jumps, followUps: followUpsFor(ctx, question, [], d), undetermined: false, conceptIds: ['concept:prompt-injection', 'concept:secrets-management'], intent: d };
  }
  if (d.intent === 'overview') {
    const o = composeOverview(ctx, depth);
    if (o.blocks.length) {
      return { blocks: variant === 'shorter' ? o.blocks.slice(0, 2) : o.blocks, jumps: dedupeJumps(o.jumps, 8), followUps: followUpsFor(ctx, question, [], d), undetermined: false, conceptIds: [], intent: d };
    }
  }
  const subj = subjectOf(ctx, d.terms);
  const { targets: found, scoped } = resolveTargets(ctx, d, scope);
  // Only targets that match what is asked about answer the question (the selected scope always counts).
  const targets = relevantTargets(ctx, found, subj, scoped, d.intent === 'what-is');
  const gatedOut = subj.terms.length > 0 && !targets.length;
  let c: Composer;
  switch (d.intent) {
    case 'where-is':
      c = composeWhere(ctx, question, targets, subj);
      break;
    case 'how-does':
      c = gatedOut ? notFound(ctx, subj) : composeHow(ctx, targets, depth);
      break;
    case 'what-happens-if':
      c = composeWhatIf(ctx, question, d, targets, subj, scoped);
      break;
    case 'impact':
      c = gatedOut ? notFound(ctx, subj) : composeImpact(ctx, targets);
      break;
    case 'why-use':
      c = composeWhy(ctx, targets, subj);
      break;
    case 'what-is':
      c = composeWhatIs(ctx, d, targets, depth, subj);
      break;
    case 'list':
      c = composeList(ctx, d, scoped);
      break;
    case 'explain-code':
      c = composeExplainCode(ctx, question, scope, targets, depth, variant, d, subj);
      break;
    case 'exists':
      c = composeExists(ctx, d, subj);
      break;
    case 'runtime':
      c = composeRuntime(ctx, question);
      break;
    default:
      c = gatedOut ? notFound(ctx, subj) : composeGeneral(ctx, targets, depth);
  }
  const undetermined = Boolean(c.undetermined) || !c.blocks.length;
  let blocks = undetermined && !c.ownLead ? [...undeterminedBlocks(ctx, d, c.searchedExtra), ...c.blocks] : c.blocks;
  if (variant === 'shorter') blocks = blocks.slice(0, 3);
  const jumps = [...c.jumps];
  if (undetermined) jumps.push({ label: 'Open the coverage report', target: { type: 'coverage' } });
  return {
    blocks,
    jumps: dedupeJumps(jumps, 8),
    followUps: followUpsFor(ctx, question, d.intent === 'list' ? (scoped ? [scoped] : []) : c.primary ? [c.primary] : targets, d),
    undetermined,
    conceptIds: c.conceptIds ?? [],
    intent: d,
  };
}

/** Short human-readable scope description for prompts / titles. */
export function describeScope(ctx: KnowledgeContext, scope: AskScope): string {
  const t = scopeTarget(ctx, scope);
  if (!t) return scope.type === 'project' ? `the whole project (${ctx.projectName})` : `${scope.type} (not found in this revision)`;
  if (scope.type === 'code' && (scope.startLine || scope.endLine)) return `code ${scope.path}:${scope.startLine ?? 1}-${scope.endLine ?? scope.startLine ?? ''}`;
  return `${t.kind} ${targetName(t)}`;
}
