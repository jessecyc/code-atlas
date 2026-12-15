/**
 * Markdown export sections (FR-18). Repository text is rendered inert (mdSafe / code spans),
 * every repo fact carries its evidence label and path:line reference, user notes are labelled
 * as user notes, and source excerpts appear only when the user opted in.
 */
import type { AnalysisBundle, ArchNode, ExportRequest, Flow, FlowStep, MasteryRecord, NavTarget, NodeAlias, Note, SourceRef } from '@codeatlas/shared';
import type { KnowledgeContext } from '../explain/types.js';
import {
  ancestorAt,
  conceptName,
  evidenceLabel,
  extraDescription,
  incomingTransition,
  lookups,
  mdCell,
  mdCode,
  mdFence,
  mdQuote,
  mdSafe,
  offPathSteps,
  parseSubjectId,
  primaryPath,
  rankComponents,
  rankFlows,
  rangeLabel,
  resolveSubject,
  safeConcept,
  sourceExcerpt,
  unitsOf,
  type Lookups,
} from '../learning/util.js';
import { summarizeMastery } from '../learning/mastery.js';
import { architectureMermaid } from './mermaid.js';

export type ExportSection = ExportRequest['sections'][number];
export const ALL_SECTIONS: ExportSection[] = ['overview', 'architecture', 'flows', 'concepts', 'notes', 'progress', 'coverage'];

export interface RevisionInfo {
  number?: number | null;
  commitSha?: string | null;
  label?: string | null;
  ref?: string | null;
  importedAt?: string | null;
}

export interface MarkdownInput {
  ctx: KnowledgeContext;
  sections: ExportSection[];
  includeSnippets: boolean;
  notes: Note[];
  mastery: MasteryRecord[];
  revision: RevisionInfo | null;
  generatedAt: string;
  /** user aliases by node id (user annotations; the generated name is always shown next to them) */
  aliases?: AliasIndex;
}

export type AliasIndex = ReadonlyMap<string, NodeAlias>;

const NO_ALIASES: AliasIndex = new Map();

/** aliases of this project, indexed by node id */
export function aliasIndex(aliases: NodeAlias[] | undefined, projectId: string): Map<string, NodeAlias> {
  return new Map((aliases ?? []).filter((a) => a.projectId === projectId || !a.projectId).map((a) => [a.nodeId, a] as const));
}

/** plain-text display name: "Alias (user alias of "Generated name")" or the generated name */
export function aliasedName(name: string, nodeId: string, aliases: AliasIndex): string {
  const a = aliases.get(nodeId);
  return a ? `${a.alias} (user alias of "${name}")` : name;
}

/** Markdown display name (inert): the alias is bold-free and always followed by the generated name. */
function mdName(n: Pick<ArchNode, 'id' | 'name'>, aliases: AliasIndex, cell = false): string {
  const esc = cell ? mdCell : mdSafe;
  const a = aliases.get(n.id);
  return a ? `${esc(a.alias)} _(user alias; generated name: ${esc(n.name)})_` : esc(n.name);
}

const MAX_SNIPPETS = 40;
const SNIPPET_LINES = 15;

export const EVIDENCE_LEGEND: Record<string, string> = {
  'source-confirmed': 'directly backed by the cited source location',
  inferred: 'derived by heuristics from the source; may be wrong',
  unknown: 'could not be determined from the snapshot',
  documented: 'stated in project documentation; not verified against the code',
  'user note': 'your own annotation, not generated analysis',
  'user alias': 'a display name you chose for a part; the generated name is always shown next to it',
  'illustrative example': 'made-up example data, never real data from the project',
};

export function revisionLabel(revisionId: string, rev: RevisionInfo | null): string {
  return rev?.number ? `r${rev.number}` : `revision ${revisionId.slice(0, 12)}`;
}

export function limitationsText(bundle: AnalysisBundle, revLabel: string): string[] {
  const cov = bundle.coverage;
  const ai = bundle.nodes.some((n) => n.aiSummary);
  return [
    `This export was produced by static analysis of a repository snapshot (${revLabel}). It describes source code and configuration; it does not observe the running system, so runtime behaviour, production topology and performance are not verified (nothing here is runtime-observed).`,
    `Relationships labelled inferred may be wrong. ${cov.unresolvedReferences} unresolved references and ${cov.dynamicConstructs} dynamic constructs in this revision can hide connections; ${cov.partialFlows} flow(s) are only partially mapped.`,
    `Coverage: ${cov.analyzedFiles} of ${cov.eligibleFiles} eligible files analyzed; ${cov.excludedFiles} excluded, ${cov.unsupportedFiles} unsupported, ${cov.errorFiles} with parse errors.${cov.limits.truncated ? ' The import hit a size limit, so the snapshot is incomplete.' : ''}`,
    `Secret-like values were redacted before analysis (${cov.redactedValues} values) and the content of excluded files is never included, but automatic secret detection is never guaranteed to be complete. Review before sharing.`,
    ...(ai ? ['Some summaries were written by an AI model; they are labelled as AI-written and may be wrong.'] : []),
  ];
}

export function buildMarkdown(input: MarkdownInput): string {
  const { ctx } = input;
  const bundle = ctx.bundle;
  const revLabel = revisionLabel(ctx.revisionId, input.revision);
  const state = { snippets: 0 };
  const parts: string[] = [];
  const rev = input.revision;
  parts.push(`# CodeAtlas export: ${mdSafe(ctx.projectName)}`);
  parts.push(
    [
      '| | |',
      '|---|---|',
      `| Project | ${mdCell(ctx.projectName)} |`,
      `| Revision | ${rev?.number ? `r${rev.number} · ` : ''}${mdCode(ctx.revisionId)}${rev?.commitSha ? ` · commit ${mdCode(rev.commitSha)}` : ''}${rev?.ref ? ` · ref ${mdCode(rev.ref)}` : ''} |`,
      rev?.label ? `| Revision label | ${mdCell(rev.label)} |` : '',
      `| Generated | ${input.generatedAt} |`,
      `| Analysis version | ${mdCell(bundle.analysisVersion)} |`,
      `| Sections | ${input.sections.join(', ')} |`,
      `| Source snippets | ${input.includeSnippets ? `Included: short redacted excerpts (at most ${SNIPPET_LINES} lines each), each labelled with path, lines and revision` : 'Not included: references (path:line) only'} |`,
    ]
      .filter(Boolean)
      .join('\n'),
  );
  parts.push(`**Evidence legend:** ${Object.entries(EVIDENCE_LEGEND).map(([k, v]) => `**${k}**: ${v}`).join('; ')}.`);
  parts.push(`## Limitations\n${limitationsText(bundle, revLabel).join('\n\n')}`);

  for (const s of input.sections) {
    switch (s) {
      case 'overview':
        parts.push(overviewSection(ctx));
        break;
      case 'architecture':
        parts.push(architectureSection(ctx, input.aliases ?? NO_ALIASES));
        break;
      case 'flows':
        parts.push(flowsSection(input, revLabel, state));
        break;
      case 'concepts':
        parts.push(conceptsSection(input, revLabel, state));
        break;
      case 'notes':
        parts.push(notesSection(input));
        break;
      case 'progress':
        parts.push(progressSection(input));
        break;
      case 'coverage':
        parts.push(coverageSection(ctx));
        break;
    }
  }
  parts.push(`---\n_Generated by CodeAtlas from ${revLabel} (${mdCode(ctx.revisionId)}). References are relative to the repository root at that revision._`);
  return parts.filter((p) => p && p.trim()).join('\n\n') + '\n';
}

function refText(ref: SourceRef | null | undefined, revisionId: string): string {
  if (!ref) return '_no source reference_';
  const lines = ref.startLine ? `:${ref.startLine}${ref.endLine && ref.endLine !== ref.startLine ? `-${ref.endLine}` : ''}` : '';
  const other = ref.revisionId && ref.revisionId !== revisionId ? ` (from revision ${mdCode(ref.revisionId.slice(0, 12))})` : '';
  const status = ref.status && ref.status !== 'valid' ? ` _(reference ${ref.status})_` : '';
  return `${mdCode(`${ref.path}${lines}`)}${other}${status}`;
}

function snippet(input: MarkdownInput, ref: SourceRef | null | undefined, revLabel: string, state: { snippets: number }): string {
  if (!input.includeSnippets || !ref || state.snippets >= MAX_SNIPPETS) return '';
  const ex = sourceExcerpt(input.ctx.bundle, input.ctx.getFileContent, ref, SNIPPET_LINES);
  if (!ex) return '';
  state.snippets++;
  return `_Excerpt from ${mdCode(rangeLabel(ref.path, ex.startLine, ex.endLine))}, ${revLabel}, redacted:_\n\n${mdFence(ex.text, ex.language ?? '')}`;
}

// ---------------------------------------------------------------------------

function overviewSection(ctx: KnowledgeContext): string {
  const o = ctx.bundle.overview;
  const lk = lookups(ctx.bundle);
  const caps = o.capabilities.map((c) => {
    const flow = c.flowId ? lk.flowById.get(c.flowId) : undefined;
    return `- ${mdSafe(c.name)}${flow ? ` (flow: ${mdSafe(flow.name)})` : ''} _[${evidenceLabel(c.evidence)}]_`;
  });
  return [
    '## Overview',
    `**Purpose** _[${evidenceLabel(o.purposeEvidence)}]_: ${mdSafe(o.purpose) || '_not determined from the repository_'}`,
    o.purposeEvidence.refs.length ? `Evidence: ${o.purposeEvidence.refs.slice(0, 4).map((r) => refText(r, ctx.revisionId)).join(', ')}` : '',
    `### Capabilities\n${caps.length ? caps.join('\n') : '_None identified._'}`,
    `### Kind of project and stack\n- Kind: ${o.archetype.length ? o.archetype.map(mdSafe).join(', ') : 'not determined'}\n- Stack: ${o.stack.length ? o.stack.map(mdSafe).join(', ') : 'not determined'}${
      o.readmePath ? `\n- README: ${mdCode(o.readmePath)}` : ''
    }`,
    o.recommendedStart.length ? `### Recommended starting points\n${o.recommendedStart.map((r) => `- **${mdSafe(r.label)}**: ${mdSafe(r.reason)}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function aggregatedRelationships(bundle: AnalysisBundle, lk: Lookups) {
  const rep = (id: string) => ancestorAt(lk, id, 'A2') ?? ancestorAt(lk, id, 'A1') ?? (lk.nodeById.get(id)?.level === 'A0' ? lk.nodeById.get(id) : null) ?? null;
  const agg = new Map<
    string,
    { s: string; t: string; sNode: ArchNode; tNode: ArchNode; kinds: Set<string>; count: number; status: string; ref: SourceRef | null; desc: string }
  >();
  for (const e of bundle.edges) {
    const s = rep(e.source);
    const t = rep(e.target);
    if (!s || !t || s.id === t.id || s.kind === 'system' || t.kind === 'system') continue;
    const key = `${s.id}|${t.id}`;
    const cur = agg.get(key) ?? { s: s.name, t: t.name, sNode: s, tNode: t, kinds: new Set<string>(), count: 0, status: e.evidence.status, ref: null, desc: e.description };
    cur.kinds.add(e.kind);
    cur.count += Math.max(1, e.weight);
    if (e.evidence.status === 'source-confirmed') cur.status = 'source-confirmed';
    cur.ref = cur.ref ?? e.evidence.refs[0] ?? null;
    agg.set(key, cur);
  }
  return [...agg.values()].sort((a, b) => a.s.localeCompare(b.s) || a.t.localeCompare(b.t));
}

function aliasesSubsection(lk: Lookups, aliases: AliasIndex): string {
  if (!aliases.size) return '';
  const rows = [...aliases.values()]
    .sort((a, b) => a.alias.localeCompare(b.alias) || a.nodeId.localeCompare(b.nodeId))
    .slice(0, 200)
    .map((a) => {
      const n = lk.nodeById.get(a.nodeId);
      return `| ${mdCell(a.alias)} | ${n ? mdCell(n.name) : '_not in this revision_'} | ${n ? n.kind : '—'} | ${mdCode(a.nodeId)} | ${a.note ? mdCell(a.note) : '—'} |`;
    });
  return [
    '### Your aliases (user annotations)',
    '_Display names you chose for parts of the map. They are your own annotations, not generated analysis; the generated name is listed next to each alias and every fact above still refers to the generated part._',
    `| Your alias | Generated name | Kind | Node id | Your note |\n|---|---|---|---|---|\n${rows.join('\n')}${aliases.size > 200 ? `\n\n_… and ${aliases.size - 200} more aliases._` : ''}`,
  ].join('\n\n');
}

function architectureSection(ctx: KnowledgeContext, aliases: AliasIndex): string {
  const bundle = ctx.bundle;
  const lk = lookups(bundle);
  const units = unitsOf(bundle);
  const comps = rankComponents(bundle);
  const rels = aggregatedRelationships(bundle, lk);
  const unitLines = units.map((u) => {
    const a = aliases.get(u.id);
    const title = a ? `**${mdSafe(a.alias)}** _(user alias; generated name: ${mdSafe(u.name)})_` : `**${mdSafe(u.name)}**`;
    const lines = [
      `- ${title} (${u.kind}${u.external ? ', external: implementation not in this repository' : ''}): ${mdSafe(u.summary) || '_no summary_'} _[${evidenceLabel(u.evidence)}; confidence ${Math.round(u.confidence * 100)}%]_ · ${u.fileCount} file${u.fileCount === 1 ? '' : 's'}`,
    ];
    if (u.documented) lines.push(`  - Documented purpose _[documented, ${refText(u.documented.ref, ctx.revisionId)}]_: ${mdSafe(u.documented.text)}`);
    if (u.aiSummary) lines.push(`  - AI-written summary _[AI, ${mdSafe(u.aiSummary.model)}; may be wrong]_: ${mdSafe(u.aiSummary.text)}`);
    return lines.join('\n');
  });
  const compRows = comps.slice(0, 80).map((c) => {
    const unit = ancestorAt(lk, c.id, 'A1');
    return `| ${mdName(c, aliases, true)} | ${unit ? mdName(unit, aliases, true) : '—'} | ${c.layer} | ${mdCell(c.summary) || '—'} | ${c.fileCount} | ${evidenceLabel(c.evidence)} |`;
  });
  const relRows = rels
    .slice(0, 80)
    .map((r) => `| ${mdName(r.sNode, aliases, true)} | ${[...r.kinds].sort().join(', ')} | ${mdName(r.tNode, aliases, true)} | ${mdCell(r.desc) || '—'} | ${r.status} | ${r.ref ? refText(r.ref, ctx.revisionId) : '—'} |`);
  return [
    '## Architecture',
    `### System units (A1)\n${unitLines.length ? unitLines.join('\n') : '_No system units were identified._'}`,
    `### Components (A2)\n${
      compRows.length
        ? `| Component | Unit | Layer | Summary | Files | Evidence |\n|---|---|---|---|---|---|\n${compRows.join('\n')}${comps.length > 80 ? `\n\n_… and ${comps.length - 80} more components._` : ''}`
        : '_No components were identified._'
    }`,
    `### Relationships\n${
      relRows.length
        ? `| From | Relationship | To | Description | Evidence | Reference |\n|---|---|---|---|---|---|\n${relRows.join('\n')}${rels.length > 80 ? `\n\n_… and ${rels.length - 80} more relationships._` : ''}`
        : '_No relationships were found by static analysis._'
    }`,
    `### Diagram\n${mdFence(architectureMermaid(bundle, aliases), 'mermaid')}\n\n_Mermaid flowchart of units and components. Arrows are static relationships found in the source (dashed = asynchronous); they are not observed runtime traffic.${
      aliases.size ? ' Labels containing "alias of" show your own aliases followed by the generated name.' : ''
    }_`,
    aliasesSubsection(lk, aliases),
  ]
    .filter(Boolean)
    .join('\n\n');
}

function stepLine(flow: Flow, s: FlowStep, n: number, revisionId: string): string {
  const byId = new Map(flow.steps.map((x) => [x.id, x]));
  const out = [`${n}. **${mdSafe(s.title)}** (${s.kind}) · ${refText(s.ref, revisionId)} _[${evidenceLabel(s.evidence)}]_`];
  const desc = extraDescription(s.title, s.description);
  if (desc) out.push(`   ${mdSafe(desc)}`);
  if (s.inputs) out.push(`   - Inputs: ${mdSafe(s.inputs)}`);
  if (s.outputs) out.push(`   - Outputs: ${mdSafe(s.outputs)}`);
  if (s.stateChanges) out.push(`   - State changes: ${mdSafe(s.stateChanges)}`);
  for (const t of s.next) {
    if (t.kind === 'normal') continue;
    out.push(`   - ${t.kind === 'error' ? 'Error path' : t.kind === 'async' ? 'Async hand-off' : t.kind === 'loop' ? 'Loop' : 'Branch'}${t.condition ? ` when ${mdCode(t.condition)}` : ''} → ${mdSafe(byId.get(t.stepId)?.title ?? t.stepId)}`);
  }
  if (s.example && (s.example.input || s.example.output)) {
    out.push(`   - _Illustrative example (not real data):_${s.example.input ? ` input ${mdCode(s.example.input)}` : ''}${s.example.output ? ` output ${mdCode(s.example.output)}` : ''}`);
  }
  return out.join('\n');
}

function flowsSection(input: MarkdownInput, revLabel: string, state: { snippets: number }): string {
  const ctx = input.ctx;
  const flows = rankFlows(ctx.bundle).slice(0, 40);
  if (!flows.length) return '## Flows\n_No flows were mapped in this revision._';
  const blocks = flows.map((f, i) => {
    const primary = primaryPath(f);
    const off = offPathSteps(f, primary);
    const steps = primary.map((s, k) => {
      const line = stepLine(f, s, k + 1, ctx.revisionId);
      const ex = k < 4 ? snippet(input, s.ref, revLabel, state) : '';
      return ex ? `${line}\n\n${ex.split('\n').map((l) => (l ? `   ${l}` : l)).join('\n')}` : line;
    });
    const offLines = off.slice(0, 15).map((s) => {
      const inc = incomingTransition(f, s.id);
      return `- **${mdSafe(s.title)}** (${s.kind}) · ${refText(s.ref, ctx.revisionId)}${inc ? ` · from "${mdSafe(inc.from.title)}"${inc.condition ? ` when ${mdCode(inc.condition)}` : ''}` : ''}`;
    });
    return [
      `### ${i + 1}. ${mdSafe(f.name)}`,
      [
        `- Technical name: ${mdCode(f.technicalName)} · category: ${f.category} · status: **${f.status}**${f.hasAsync ? ' · has asynchronous steps' : ''}`,
        `- Trigger (${f.trigger.kind}): ${mdSafe(f.trigger.description)}${f.trigger.ref ? ` · ${refText(f.trigger.ref, ctx.revisionId)}` : ''}`,
        `- Purpose: ${mdSafe(f.purpose) || '_not described_'} _[${evidenceLabel(f.evidence)}]_`,
        f.preconditions.length ? `- Preconditions: ${f.preconditions.map(mdSafe).join('; ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      `#### Steps\n${steps.join('\n') || '_No steps mapped._'}`,
      offLines.length ? `#### Branches and error paths\n${offLines.join('\n')}` : f.hasErrorPath ? '' : '#### Branches and error paths\n_No error path was mapped by static analysis._',
      f.gaps.length ? `#### Gaps\n${f.gaps.map((g) => `- ${mdSafe(g)}`).join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  });
  return [`## Flows`, ctx.bundle.flows.length > flows.length ? `_Showing ${flows.length} of ${ctx.bundle.flows.length} flows._` : '', ...blocks].filter(Boolean).join('\n\n');
}

function conceptsSection(input: MarkdownInput, revLabel: string, state: { snippets: number }): string {
  const ctx = input.ctx;
  const seen = new Set<string>();
  const insts = ctx.bundle.conceptInstances.filter((i) => (seen.has(i.conceptId) ? false : (seen.add(i.conceptId), true))).sort((a, b) => conceptName(a.conceptId).localeCompare(conceptName(b.conceptId)));
  if (!insts.length) return '## Concepts\n_No project-specific concept instances were detected in this revision._';
  const blocks = insts.map((inst) => {
    const concept = safeConcept(inst.conceptId);
    const m = input.mastery.find((r) => r.subjectId === inst.conceptId);
    const ex = snippet(input, inst.refs.find((r) => r.startLine), revLabel, state);
    return [
      `### ${mdSafe(concept?.name ?? conceptName(inst.conceptId))}`,
      `- **Concept (general knowledge):** ${concept ? mdSafe(concept.summary) : '_not in the curated library_'}`,
      `- **Role in this project** _[${evidenceLabel(inst.evidence)}]_: ${mdSafe(inst.role)}`,
      inst.refs.length ? `- **Evidence:** ${inst.refs.slice(0, 6).map((r) => refText(r, ctx.revisionId)).join(', ')}` : '- **Evidence:** _no specific code location_',
      `- **Your mastery:** ${m ? `${m.state}: ${mdSafe(m.basis)}` : 'not explored'}`,
      ex ? `\n${ex}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  });
  return ['## Concepts', ...blocks].join('\n\n');
}

function targetLabel(ctx: KnowledgeContext, t: NavTarget | null, aliases: AliasIndex = NO_ALIASES): string {
  if (!t) return 'the project';
  const lk = lookups(ctx.bundle);
  const nodeLabel = (id: string): string => {
    const n = lk.nodeById.get(id);
    return n ? aliasedName(n.name, n.id, aliases) : id;
  };
  switch (t.type) {
    case 'node':
      return lk.nodeById.has(t.nodeId) ? nodeLabel(t.nodeId) : `${t.nodeId} (not in this revision)`;
    case 'edge': {
      const e = lk.edgeById.get(t.edgeId);
      return e ? `${nodeLabel(e.source)} → ${nodeLabel(e.target)} (${e.kind})` : `${t.edgeId} (not in this revision)`;
    }
    case 'flow': {
      const f = lk.flowById.get(t.flowId);
      const step = t.stepId ? f?.steps.find((s) => s.id === t.stepId) : undefined;
      return f ? `flow "${f.name}"${step ? `, step "${step.title}"` : ''}` : `${t.flowId} (not in this revision)`;
    }
    case 'code':
      return `${t.path}${t.startLine ? `:${t.startLine}${t.endLine && t.endLine !== t.startLine ? `-${t.endLine}` : ''}` : ''}`;
    case 'concept':
      return conceptName(t.conceptId);
    case 'lesson':
      return `lesson ${t.lessonId}`;
    case 'coverage':
      return 'coverage';
    case 'home':
      return 'the project';
  }
}

function notesSection(input: MarkdownInput): string {
  const ctx = input.ctx;
  const notes = input.notes.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  if (!notes.length) return '## Your notes\n_No notes yet._';
  const blocks = notes.map((n) => {
    const flags = [n.stale ? 'its target no longer exists in this revision' : '', n.revisionId !== ctx.revisionId ? `written on revision ${n.revisionId.slice(0, 12)}` : ''].filter(Boolean);
    return [`### User note on ${mdSafe(targetLabel(ctx, n.target, input.aliases))}`, `_User note · created ${n.createdAt}${n.updatedAt !== n.createdAt ? ` · updated ${n.updatedAt}` : ''}${flags.length ? ` · ${flags.join('; ')}` : ''}_`, mdQuote(n.body)].join('\n\n');
  });
  return ['## Your notes', '_These are your own annotations (user notes). They are not generated analysis and were not verified by CodeAtlas._', ...blocks].join('\n\n');
}

function progressSection(input: MarkdownInput): string {
  const ctx = input.ctx;
  const records = input.mastery.filter((m) => {
    const p = parseSubjectId(m.subjectId, ctx.projectId);
    return p.scope === 'concept' || (p.scope === 'project' && p.projectId === ctx.projectId);
  });
  if (!records.length) return '## Learning progress\n_No progress recorded yet._';
  const s = summarizeMastery(records);
  const order = ['needs-review', 'demonstrated', 'practiced', 'self-reported', 'explored', 'not-explored'];
  const rows = records
    .map((m) => {
      const r = resolveSubject(ctx.bundle, ctx.projectId, m.subjectId);
      const nodeId = r.target?.type === 'node' ? r.target.nodeId : null;
      return { m, name: nodeId ? aliasedName(r.name, nodeId, input.aliases ?? NO_ALIASES) : r.name };
    })
    .sort((a, b) => order.indexOf(a.m.state) - order.indexOf(b.m.state) || a.name.localeCompare(b.name))
    .map(({ m, name }) => `| ${mdCell(name)} | ${parseSubjectId(m.subjectId, ctx.projectId).scope === 'concept' ? 'concept' : 'this project'} | ${m.state} | ${mdCell(m.basis)} | ${m.updatedAt} |`);
  return [
    '## Learning progress',
    `Tracked: ${s.tracked} · explored or self-reported: ${s.explored} · practiced: ${s.practiced} · demonstrated: ${s.demonstrated} · needs review: ${s.needsReview}`,
    `| Subject | Scope | State | Assessment basis | Updated |\n|---|---|---|---|---|\n${rows.join('\n')}`,
    '_States come from your check results and your own choices. Opening content only marks a topic as explored; it never counts as practice or mastery. Self-explanations are self-assessed (or AI-graded with disclosed uncertainty) and are not credentials._',
  ].join('\n\n');
}

function grouped(paths: { path: string; reason?: string; unresolvedReason?: string | null }[], key: 'reason' | 'unresolvedReason'): string {
  const groups = new Map<string, string[]>();
  for (const f of paths) {
    const r = (f[key] ?? '') || 'no reason recorded';
    groups.set(r, [...(groups.get(r) ?? []), f.path]);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([reason, list]) => `- **${mdSafe(reason)}** (${list.length}): ${list.slice(0, 20).sort().map(mdCode).join(', ')}${list.length > 20 ? `, … and ${list.length - 20} more` : ''}`)
    .join('\n');
}

function coverageSection(ctx: KnowledgeContext): string {
  const bundle = ctx.bundle;
  const cov = bundle.coverage;
  const excluded = bundle.inventory.filter((f) => f.status === 'excluded');
  const unsupported = bundle.inventory.filter((f) => f.status === 'unsupported');
  const errors = bundle.inventory.filter((f) => f.status === 'error');
  const unresolved = bundle.inventory.filter((f) => f.unresolvedReason);
  const rows: [string, string | number][] = [
    ['Files in snapshot', cov.totalFiles],
    ['Eligible files', cov.eligibleFiles],
    ['Analyzed', cov.analyzedFiles],
    ['Inventoried only', cov.inventoriedOnlyFiles],
    ['Excluded', cov.excludedFiles],
    ['Unsupported', cov.unsupportedFiles],
    ['Parse errors', cov.errorFiles],
    ['Mapped to components', cov.mappedFiles],
    ['Auxiliary (classified, not mapped)', cov.auxiliaryFiles],
    ['Unresolved', cov.unresolvedFiles],
    ['Components', cov.components],
    ['Entry points (mapped)', `${cov.entryPoints} (${cov.mappedEntryPoints})`],
    ['Flows (partial)', `${cov.flows} (${cov.partialFlows})`],
    ['Unresolved references', cov.unresolvedReferences],
    ['Dynamic constructs', cov.dynamicConstructs],
    ['Redacted secret-like values', cov.redactedValues],
  ];
  return [
    '## Coverage',
    `| Measure | Count |\n|---|---|\n${rows.map(([k, v]) => `| ${k} | ${v} |`).join('\n')}`,
    cov.byLanguage.length
      ? `### By language\n| Language | Files | Analyzed | Capability |\n|---|---|---|---|\n${cov.byLanguage.map((l) => `| ${mdCell(l.language)} | ${l.files} | ${l.analyzed} | ${l.capability} |`).join('\n')}`
      : '',
    `### Excluded files (grouped by reason)\n${excluded.length ? `${grouped(excluded, 'reason')}\n\n_The content of excluded files is never stored for display or included in exports; only their paths and reasons are listed._` : '_None._'}`,
    unsupported.length ? `### Unsupported files\n${grouped(unsupported, 'reason')}` : '',
    errors.length ? `### Files with errors\n${grouped(errors, 'reason')}` : '',
    unresolved.length ? `### Unresolved files\n${grouped(unresolved, 'unresolvedReason')}` : '',
    `### Analysis limits\n- Parsers: ${Object.entries(cov.parsers).map(([k, v]) => `${mdSafe(k)}: ${mdSafe(v)}`).join(', ') || 'not recorded'}\n- Limits: ${cov.limits.maxFiles} files, ${cov.limits.maxFileBytes} bytes per file, ${cov.limits.maxTotalBytes} bytes total${cov.limits.truncated ? ' — **limit reached: the snapshot is incomplete**' : ''}`,
    cov.uncertainties.length ? `### Uncertainties\n${cov.uncertainties.map((u) => `- ${mdSafe(u)}`).join('\n')}` : '',
    cov.contradictions.length
      ? `### Documentation vs source\n${cov.contradictions
          .map((c) => `- _${c.severity}_ · Docs claim _[documented, ${refText(c.claimRef, ctx.revisionId)}]_: ${mdSafe(c.claim)} — source shows: ${mdSafe(c.finding)} (${c.findingRefs.slice(0, 3).map((r) => refText(r, ctx.revisionId)).join(', ')})`)
          .join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}
