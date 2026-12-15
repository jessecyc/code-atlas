/**
 * Project-specific learning paths (FR-13). Every goal produces lessons built from this
 * revision's analysis facts (units, components, flows, technologies, concept instances,
 * coverage) with code locations, evidence labels, navigation targets and checks.
 * Deterministic: same bundle + profile + mastery => same lessons (except createdAt).
 * Competence is never inferred from clicks or time; skips come from the stated profile
 * or demonstrated mastery and are always recorded in the rationale.
 */
import { DEPTH_LABELS } from '@codeatlas/shared';
import type {
  ArchNode,
  CheckKind,
  Flow,
  FlowStep,
  Goal,
  LearningPath,
  Lesson,
  NavTarget,
  SourceRef,
  TechCategory,
  TechnologyInstance,
} from '@codeatlas/shared';
import type { KnowledgeContext } from '../explain/types.js';
import { impactOf } from '../analysis/query.js';
import { finalSafetyPass } from '../export/safety.js';
import { generateChecks } from './checks.js';
import type { InternalCheck } from './types.js';
import {
  ancestorAt,
  CATEGORY_LABEL,
  codeTarget,
  componentEdges,
  componentsOf,
  conceptName,
  dependentsOf,
  depthFor,
  depthText,
  evidenceLabel,
  extraDescription,
  familiarityFor,
  incomingTransition,
  isComfortable,
  lookups,
  masteryFor,
  mdCell,
  mdCode,
  mdFence,
  mdSafe,
  nowIso,
  offPathSteps,
  primaryPath,
  projectSubjectId,
  rankComponents,
  rankFlows,
  rangeLabel,
  refLabel,
  safeConcept,
  sentence,
  shortHash,
  sourceExcerpt,
  systemNode,
  topoSort,
  truncate,
  unique,
  uniqueRefs,
  unitsOf,
  type Lookups,
} from './util.js';

/** Honest absence wording: what was searched, never "the repository does not document". */
const NO_RATIONALE_FOUND = 'no documented rationale found in the README, docs or source docstrings searched';
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const CODE_TIP =
  '> **Reading tip:** you do not need to understand every line. Focus on the names of functions and files, and on where data comes from and goes to.';

const GOAL_TITLE: Record<Goal, (name: string) => string> = {
  'understand-app': (n) => `Understand ${n}`,
  'learn-stack': (n) => `Learn the stack of ${n}`,
  'trace-feature': (n) => `Trace the features of ${n}`,
  'maintain-debug': (n) => `Maintain and debug ${n}`,
  'explain-project': (n) => `Explain ${n}`,
  'prepare-change': (n) => `Prepare a change to ${n}`,
};

const GOAL_DESCRIPTION: Record<Goal, string> = {
  'understand-app': 'A guided tour from the big picture to the main components, the main user flows and the key concepts this project relies on, followed by practice.',
  'learn-stack': 'The technologies this project actually uses, grouped by purpose, with the concepts behind them in prerequisite order and real usage sites.',
  'trace-feature': 'Step-by-step walkthroughs of the mapped feature flows, from trigger to result, with branches, error paths and code locations.',
  'maintain-debug': 'Where things can go wrong: error paths, logging and configuration, tests, dependency impact and likely investigation points.',
  'explain-project': 'A progressively deeper walkthrough that ends with you explaining the project in your own words, backed by source evidence.',
  'prepare-change': 'Advice for planning a change: relevant modules, their inputs and outputs, dependents, risks and tests. CodeAtlas never edits your repository.',
};

interface LessonSpec {
  key: string;
  title: string;
  objective: string;
  minutes: number;
  kind: Lesson['kind'];
  prerequisites?: string[];
  sections: string[];
  targets: (NavTarget | null | undefined)[];
  evidence: (SourceRef | null | undefined)[];
  checkIds?: string[];
  conceptIds?: string[];
}

class PathBuilder {
  readonly lk: Lookups;
  readonly checks: InternalCheck[];
  readonly lessons: Lesson[] = [];
  readonly rationale: string[] = [];
  readonly pathId: string;
  readonly revShort: string;

  constructor(
    readonly ctx: KnowledgeContext,
    readonly goal: Goal,
  ) {
    this.lk = lookups(ctx.bundle);
    let checks: InternalCheck[] = [];
    try {
      checks = generateChecks(ctx);
    } catch {
      checks = [];
    }
    this.checks = checks;
    this.pathId = `path:${goal}:${shortHash(`${ctx.projectId}|${ctx.revisionId}|${goal}`, 10)}`;
    this.revShort = ctx.revisionId.length > 12 ? ctx.revisionId.slice(0, 12) : ctx.revisionId;
  }

  id(key: string): string {
    return `lesson:${this.goal}:${key}`;
  }

  checkIds(filter: (c: InternalCheck) => boolean, max = 4): string[] {
    return this.checks.filter(filter).slice(0, max).map((c) => c.id);
  }

  add(spec: LessonSpec | null): string | null {
    if (!spec) return null;
    const id = this.id(spec.key);
    if (this.lessons.some((l) => l.id === id)) return id;
    const codeHeavy = spec.kind === 'component' || spec.kind === 'flow' || spec.kind === 'debug' || spec.kind === 'change';
    const tip = this.ctx.profile.comfortWithCode === 'none' && codeHeavy;
    const minutes = Math.max(1, Math.round(spec.minutes * (tip ? 1.3 : 1)));
    const rawBody = [
      `**Objective:** ${spec.objective}`,
      `_Estimated time: about ${minutes} minute${minutes === 1 ? '' : 's'} (approximate; take the time you need)._`,
      tip ? CODE_TIP : '',
      ...spec.sections,
    ]
      .filter((s) => s && s.trim())
      .join('\n\n');
    // defense in depth: lesson bodies quote analysis text and redacted source; never let a secret-like value through
    const body = finalSafetyPass(rawBody, `lesson-${spec.key}.md`).text;
    const targets: NavTarget[] = [];
    const seenT = new Set<string>();
    for (const t of spec.targets) {
      if (!t) continue;
      const k = JSON.stringify(t);
      if (!seenT.has(k)) {
        seenT.add(k);
        targets.push(t);
      }
    }
    // every lesson links somewhere (BRD 13.3); the project home is the honest fallback
    if (!targets.length) targets.push({ type: 'home' });
    this.lessons.push({
      id,
      title: spec.title,
      objective: spec.objective,
      estimatedMinutes: minutes,
      kind: spec.kind,
      prerequisites: unique((spec.prerequisites ?? []).filter((p): p is string => Boolean(p) && p !== id)),
      body,
      targets,
      evidence: uniqueRefs(spec.evidence, 12),
      checkIds: unique(spec.checkIds ?? []),
      conceptIds: unique(spec.conceptIds ?? []),
    });
    return id;
  }

  excerptSection(ref: SourceRef | null | undefined, title = 'Example in this project'): string {
    if (!ref) return '';
    const ex = sourceExcerpt(this.ctx.bundle, this.ctx.getFileContent, ref, 12);
    if (!ex) return `### ${title}\nOpen ${mdCode(refLabel(ref))} in the code explorer to see the real code.`;
    return `### ${title}\nReal source — redacted copy of ${mdCode(rangeLabel(ref.path, ex.startLine, ex.endLine))} (from the analyzed revision):\n\n${mdFence(ex.text, ex.language ?? '')}`;
  }

  finish(): LearningPath {
    const ids = new Set(this.lessons.map((l) => l.id));
    for (const l of this.lessons) l.prerequisites = l.prerequisites.filter((p) => ids.has(p));
    const total = this.lessons.reduce((s, l) => s + l.estimatedMinutes, 0);
    const perWeek = this.ctx.profile.studyMinutesPerWeek;
    const pace = perWeek && perWeek > 0 ? ` At about ${perWeek} minutes per week that is roughly ${Math.max(1, Math.ceil(total / perWeek))} week(s).` : '';
    return {
      id: this.pathId,
      projectId: this.ctx.projectId,
      revisionId: this.ctx.revisionId,
      goal: this.goal,
      title: GOAL_TITLE[this.goal](this.ctx.projectName),
      description: `${GOAL_DESCRIPTION[this.goal]} ${this.lessons.length} lessons, about ${total} minutes in total (approximate).${pace} Lessons can be skipped or reordered.`,
      lessons: this.lessons,
      generatedBy: 'deterministic',
      rationale: unique(this.rationale),
      createdAt: nowIso(),
    };
  }
}

export function generatePath(ctx: KnowledgeContext, goal: Goal): LearningPath {
  const b = new PathBuilder(ctx, goal);
  switch (goal) {
    case 'understand-app':
      buildUnderstand(b);
      break;
    case 'learn-stack':
      buildLearnStack(b);
      break;
    case 'trace-feature':
      buildTrace(b);
      break;
    case 'maintain-debug':
      buildMaintain(b);
      break;
    case 'explain-project':
      buildExplain(b);
      break;
    case 'prepare-change':
      buildChange(b);
      break;
    default:
      buildUnderstand(b);
  }
  profileRationale(b);
  return b.finish();
}

// ---------------------------------------------------------------------------
// Goal builders
// ---------------------------------------------------------------------------

function buildUnderstand(b: PathBuilder): void {
  b.rationale.push('Goal "understand the app": system tour, then system units, main components, main user flows, key concepts (prerequisites first) and practice.');
  const tour = b.add(tourLesson(b));
  const units = b.add(unitsLesson(b, 'units', 'The system units and how they connect', [tour]));
  const all = componentsOf(b.ctx.bundle).filter((c) => c.kind !== 'test-suite');
  const comps = rankComponents(b.ctx.bundle).filter((c) => c.kind !== 'test-suite').slice(0, 5);
  if (comps.length) b.rationale.push(`Included the ${comps.length} most central of ${all.length} components (ranked by files, flows, entry points and dependents).`);
  for (const c of comps) b.add(componentLesson(b, c, [units ?? tour]));
  const flows = rankFlows(b.ctx.bundle).slice(0, 3);
  if (flows.length) b.rationale.push(`Included ${flows.length} of ${b.ctx.bundle.flows.length} flows, user-facing and fully mapped flows first.`);
  else b.rationale.push('No flows were mapped in this revision, so the path has no flow walkthroughs (see Coverage for why).');
  const flowLessons = flows.map((f) => b.add(flowLesson(b, f, { prereqs: [units ?? tour], kinds: ['order-steps', 'locate-code', 'predict'], deep: false })));
  const conceptIds = unique(b.ctx.bundle.conceptInstances.map((i) => i.conceptId));
  conceptPlan(b, conceptIds, { foundations: false, max: 8, prereqs: [tour], tradeoffs: false });
  // a mixed set: one check per kind (identify, order, predict, locate, then the system explanation)
  practiceLesson(b, [...flowLessons, units], (c) => c.kind !== 'self-explain' || !c.flowId, 5, [
    'identify-component',
    'order-steps',
    'predict',
    'locate-code',
    'self-explain',
    'multiple-choice',
  ]);
}

function buildLearnStack(b: PathBuilder): void {
  b.rationale.push('Goal "learn the stack": technologies grouped by purpose with real usage sites, then the concepts behind them in prerequisite order.');
  const techs = b.ctx.bundle.technologies;
  const intro = b.add(stackOverviewLesson(b));
  const groupLessons: (string | null)[] = [];
  for (const cat of TECH_ORDER) {
    const list = techs.filter((t) => t.category === cat).sort(techSort);
    if (list.length) groupLessons.push(b.add(techGroupLesson(b, cat, list, [intro])));
  }
  if (!techs.length) b.rationale.push('No technologies were detected in this revision; only concepts are listed.');
  const conceptIds = unique([...b.ctx.bundle.conceptInstances.map((i) => i.conceptId), ...techs.flatMap((t) => t.conceptIds)]).filter((id) => id.startsWith('concept:'));
  conceptPlan(b, conceptIds, { foundations: true, max: 12, prereqs: [intro], tradeoffs: true });
  practiceLesson(b, groupLessons, (c) => c.kind === 'multiple-choice', 6);
}

function buildTrace(b: PathBuilder): void {
  b.rationale.push('Goal "trace a feature": entry points first, then step-by-step walkthroughs of the mapped flows with checks for each.');
  const eps = b.add(entryPointsLesson(b));
  const flows = rankFlows(b.ctx.bundle).slice(0, 8);
  if (b.ctx.bundle.flows.length > flows.length) b.rationale.push(`Showing the first ${flows.length} of ${b.ctx.bundle.flows.length} flows (user-facing and fully mapped first); the rest are in the Flow lab.`);
  if (!flows.length) b.rationale.push('No flows were mapped in this revision; use the Flow lab "focus" tool to trace from a chosen start node.');
  const lessons = flows.map((f) => b.add(flowLesson(b, f, { prereqs: [eps], deep: true })));
  practiceLesson(b, lessons, (c) => c.evaluation === 'deterministic' && c.kind !== 'multiple-choice', 4, ['identify-component', 'predict', 'locate-code', 'order-steps']);
}

function buildMaintain(b: PathBuilder): void {
  b.rationale.push('Goal "maintain/debug": error paths, logging and configuration, tests, dependency impact and likely investigation points.');
  const errors = b.add(errorPathsLesson(b));
  const config = b.add(configLesson(b));
  const tests = b.add(testsLesson(b));
  const impact = b.add(impactLesson(b));
  const investigate = b.add(investigationLesson(b, [errors, config]));
  practiceLesson(
    b,
    [errors, config, tests, impact, investigate],
    (c) => c.kind === 'predict' || (c.kind === 'locate-code' && /error|validat/i.test(c.prompt)),
    6,
    ['predict', 'locate-code'],
  );
}

function buildExplain(b: PathBuilder): void {
  b.rationale.push('Goal "explain my project": a progressively deeper walkthrough, each stage ending with a source-backed self-explanation.');
  const sysCheck = b.checkIds((c) => c.kind === 'self-explain' && !c.flowId, 1);
  const pitch = b.add({ ...tourLesson(b), key: 'pitch', title: 'The one-minute explanation', objective: 'Say what the project is for, what it can do and what it is built with.', checkIds: [] });
  const arch = b.add(unitsLesson(b, 'architecture', 'The architecture in a few boxes', [pitch]));
  const flows = rankFlows(b.ctx.bundle).slice(0, 2);
  const flowLessons = flows.map((f) => b.add(flowLesson(b, f, { prereqs: [arch ?? pitch], deep: true, kinds: ['self-explain', 'order-steps'] })));
  const design = b.add(designChoicesLesson(b, [arch ?? pitch]));
  const limits = b.add(limitationsLesson(b, [design]));
  if (b.ctx.profile.goals.includes('explain-project')) {
    b.add(portfolioLesson(b, [limits]));
    b.rationale.push('Included the optional portfolio/interview framing because "explain my project" is one of your saved goals; skip it if it is not relevant.');
  } else {
    b.rationale.push('Portfolio/interview framing is not included by default; add "explain my project" to your profile goals to get it.');
  }
  b.add({
    key: 'practice',
    title: 'Explain it without hints',
    objective: 'Explain the whole system from memory, then compare with the rubric.',
    minutes: 10,
    kind: 'practice',
    prerequisites: [...flowLessons, limits].filter((x): x is string => Boolean(x)),
    sections: [
      'Close the other panels and explain the project as if to a new teammate: purpose, main parts, one flow end to end, and one limitation. Then open the rubric and tick what you covered.',
      'Self-explanations are **self-assessed** against a rubric (or AI-graded when AI mode is on — AI grading may be wrong and is not a credential). They can mark a topic as practiced, never as demonstrated.',
    ],
    targets: [{ type: 'home' }],
    evidence: b.ctx.bundle.overview.purposeEvidence.refs,
    checkIds: sysCheck,
  });
}

function buildChange(b: PathBuilder): void {
  b.rationale.push('Goal "prepare a change": scope the change, then for the most central components their inputs/outputs, dependents, risks and tests. Advice only; CodeAtlas never edits the repository.');
  const scope = b.add(scopingLesson(b));
  const comps = rankComponents(b.ctx.bundle).filter((c) => c.kind !== 'test-suite').slice(0, 4);
  if (comps.length) b.rationale.push(`Covered the ${comps.length} most central components; open any other component's inspector for the same change-impact view.`);
  const lessons = comps.map((c) => b.add(changeComponentLesson(b, c, [scope])));
  const checklist = b.add(checklistLesson(b, [...lessons, scope]));
  practiceLesson(b, [checklist], (c) => c.kind === 'identify-component' || c.kind === 'locate-code', 5, ['locate-code', 'identify-component']);
}

// ---------------------------------------------------------------------------
// Lessons: overview
// ---------------------------------------------------------------------------

function tourLesson(b: PathBuilder): LessonSpec {
  const bundle = b.ctx.bundle;
  const o = bundle.overview;
  const cov = bundle.coverage;
  const sys = systemNode(bundle);
  const units = unitsOf(bundle);
  const comps = componentsOf(bundle);
  const caps = o.capabilities.slice(0, 8).map((c) => {
    const flow = c.flowId ? b.lk.flowById.get(c.flowId) : undefined;
    return `- ${mdSafe(c.name)}${flow ? ` — flow "${mdSafe(flow.name)}"` : ''} _(${evidenceLabel(c.evidence)})_`;
  });
  const epKinds = new Map<string, number>();
  for (const ep of bundle.entryPoints) epKinds.set(ep.kind, (epKinds.get(ep.kind) ?? 0) + 1);
  const sections = [
    `### What this project is for\n${mdSafe(o.purpose) || '_The purpose could not be determined from the repository._'} _(evidence: ${evidenceLabel(o.purposeEvidence)})_`,
    b.ctx.profile.style === 'analogy'
      ? '### Intuition\n_Illustrative analogy:_ think of the project as a city map. System units are districts, components are buildings inside them, and flows are the routes a request travels between buildings.'
      : '',
    `### Main capabilities\n${caps.length ? caps.join('\n') : '_No capabilities were identified from the analysis._'}`,
    `### Kind of project and stack\n- Kind: ${o.archetype.length ? o.archetype.map(mdSafe).join(', ') : 'not determined'}\n- Stack: ${o.stack.length ? o.stack.map(mdSafe).join(', ') : 'not determined'}`,
    `### Shape of the system\n- ${units.length} system unit${units.length === 1 ? '' : 's'}, ${comps.length} component${comps.length === 1 ? '' : 's'}, ${bundle.entryPoints.length} entry point${bundle.entryPoints.length === 1 ? '' : 's'}${
      epKinds.size ? ` (${[...epKinds.entries()].map(([k, n]) => `${n} ${k}`).join(', ')})` : ''
    }, ${bundle.flows.length} mapped flow${bundle.flows.length === 1 ? '' : 's'}.`,
    `### How complete is this map?\nAnalyzed ${cov.analyzedFiles} of ${cov.eligibleFiles} eligible files (${cov.excludedFiles} excluded, ${cov.unsupportedFiles} unsupported, ${cov.errorFiles} with errors). This is static analysis of the analyzed revision (shown in the project header): it describes the code, not observed runtime behaviour.${
      cov.uncertainties.length ? `\n\n${cov.uncertainties.slice(0, 3).map((u) => `- ${mdSafe(u)}`).join('\n')}` : ''
    }`,
    o.recommendedStart.length ? `### Where to start\n${o.recommendedStart.slice(0, 5).map((r) => `- **${mdSafe(r.label)}** — ${mdSafe(r.reason)}`).join('\n')}` : '',
  ];
  return {
    key: 'tour',
    title: `System tour: ${b.ctx.projectName}`,
    objective: 'Build a mental model of what the project does, its main parts and how complete the analysis is.',
    minutes: 6,
    kind: 'tour',
    sections,
    targets: [{ type: 'home' }, sys ? { type: 'node', nodeId: sys.id } : null, { type: 'coverage' }, ...o.recommendedStart.slice(0, 2).map((r) => r.target)],
    evidence: [...o.purposeEvidence.refs, ...o.capabilities.flatMap((c) => c.evidence.refs.slice(0, 1))],
  };
}

function unitsLesson(b: PathBuilder, key: string, title: string, prereqs: (string | null)[]): LessonSpec | null {
  const bundle = b.ctx.bundle;
  const units = unitsOf(bundle);
  if (!units.length) {
    b.rationale.push('No system units (A1) were identified, so the units lesson was left out.');
    return null;
  }
  const actors = bundle.nodes.filter((n) => n.kind === 'actor');
  const rel = new Map<string, { from: ArchNode; to: ArchNode; kinds: Set<string>; status: string }>();
  for (const e of bundle.edges) {
    const s = ancestorAt(b.lk, e.source, 'A1') ?? actorOrNull(b.lk, e.source);
    const t = ancestorAt(b.lk, e.target, 'A1') ?? actorOrNull(b.lk, e.target);
    if (!s || !t || s.id === t.id) continue;
    const k = `${s.id}|${t.id}`;
    const cur = rel.get(k) ?? { from: s, to: t, kinds: new Set<string>(), status: e.evidence.status };
    cur.kinds.add(e.kind);
    if (e.evidence.status === 'source-confirmed') cur.status = 'source-confirmed';
    rel.set(k, cur);
  }
  const rows = [...rel.values()].sort((a, b2) => a.from.name.localeCompare(b2.from.name) || a.to.name.localeCompare(b2.to.name)).slice(0, 20);
  return {
    key,
    title,
    objective: 'Name the separately running or deployable parts of the system and how they talk to each other.',
    minutes: 5 + Math.min(5, Math.ceil(units.length / 2)),
    kind: 'tour',
    prerequisites: prereqs.filter(Boolean) as string[],
    sections: [
      `### The units\n${units
        .slice(0, 12)
        .map(
          (u) =>
            `- **${mdSafe(u.name)}** (${u.kind}${u.external ? ', external — its implementation is not in this repository' : ''}): ${mdSafe(u.summary) || '_no summary_'} — ${u.fileCount} file${u.fileCount === 1 ? '' : 's'} _(evidence: ${evidenceLabel(u.evidence)})_`,
        )
        .join('\n')}`,
      actors.length ? `### Who uses it\n${actors.map((a) => `- ${mdSafe(a.name)}${a.summary ? ` — ${mdSafe(a.summary)}` : ''}`).join('\n')}` : '',
      rows.length
        ? `### How they connect\n| From | Relationship | To | Evidence |\n|---|---|---|---|\n${rows
            .map((r) => `| ${mdCell(r.from.name)} | ${[...r.kinds].join(', ')} | ${mdCell(r.to.name)} | ${r.status} |`)
            .join('\n')}`
        : '### How they connect\n_No relationships between units were found by static analysis._',
    ],
    targets: units.slice(0, 6).map((u) => ({ type: 'node' as const, nodeId: u.id })),
    evidence: units.flatMap((u) => u.evidence.refs.slice(0, 2)),
  };
}

function actorOrNull(lk: Lookups, id: string): ArchNode | null {
  const n = lk.nodeById.get(id);
  return n && n.level === 'A0' && n.kind !== 'system' ? n : null;
}

function entryPointsLesson(b: PathBuilder): LessonSpec {
  const eps = b.ctx.bundle.entryPoints.slice().sort((a, c) => a.kind.localeCompare(c.kind) || a.id.localeCompare(c.id));
  const byKind = new Map<string, typeof eps>();
  for (const ep of eps) byKind.set(ep.kind, [...(byKind.get(ep.kind) ?? []), ep]);
  const sections = [...byKind.entries()].map(([kind, list]) => {
    const lines = list.slice(0, 15).map((ep) => {
      const flow = ep.flowId ? b.lk.flowById.get(ep.flowId) : undefined;
      const label = ep.method && ep.route ? `${ep.method} ${ep.route}` : ep.name;
      return `- ${mdCode(label)} at ${mdCode(refLabel(ep.ref))}${flow ? ` → flow "${mdSafe(flow.name)}"` : ep.unmappedReason ? ` — not mapped to a flow: ${mdSafe(ep.unmappedReason)}` : ''}`;
    });
    return `### ${kind} (${list.length})\n${lines.join('\n')}${list.length > 15 ? `\n- … and ${list.length - 15} more` : ''}`;
  });
  return {
    key: 'entry-points',
    title: 'Where things start: entry points',
    objective: 'Know every way the system can be triggered (routes, UI events, commands, jobs) and which flow each one starts.',
    minutes: 4 + Math.min(6, Math.ceil(eps.length / 4)),
    kind: 'tour',
    sections: sections.length ? sections : ['_No entry points were detected in this revision. See Coverage for unresolved files._'],
    targets: [{ type: 'home' }, ...eps.filter((e) => e.flowId).slice(0, 3).map((e) => ({ type: 'flow' as const, flowId: e.flowId! }))],
    evidence: eps.map((e) => e.ref),
  };
}

// ---------------------------------------------------------------------------
// Lessons: components and flows
// ---------------------------------------------------------------------------

function edgeLines(b: PathBuilder, node: ArchNode, dir: 'in' | 'out'): string[] {
  const edges = componentEdges(b.ctx.bundle).filter((e) => (dir === 'in' ? e.target.id : e.source.id) === node.id);
  return edges.slice(0, 8).map((e) => {
    const other = dir === 'in' ? e.source : e.target;
    const detail = e.details.map((x) => mdSafe(x)).join(', ');
    const ref = e.refs[0];
    return `- ${dir === 'in' ? '←' : '→'} **${mdSafe(other.name)}** (${e.kinds.join(', ')}${detail ? `; ${detail}` : ''})${ref ? ` — ${mdCode(refLabel(ref))}` : ''} _(${e.status})_`;
  });
}

function componentLesson(b: PathBuilder, node: ArchNode, prereqs: (string | null)[]): LessonSpec {
  const parent = node.parentId ? b.lk.nodeById.get(node.parentId) : undefined;
  const files = node.files.slice().sort();
  const fileSet = new Set(files);
  const symbols = b.ctx.bundle.symbols.filter((s) => fileSet.has(s.path) && s.exported && !s.parentId).slice(0, 6);
  const flows = node.flows.map((id) => b.lk.flowById.get(id)).filter((f): f is Flow => Boolean(f));
  const techs = node.technologies.map((id) => b.ctx.bundle.technologies.find((t) => t.id === id)?.name ?? id);
  const incoming = edgeLines(b, node, 'in');
  const outgoing = edgeLines(b, node, 'out');
  const exampleRef = b.ctx.bundle.entryPoints.find((e) => node.entryPoints.includes(e.id))?.ref ?? node.evidence.refs.find((r) => r.startLine) ?? symbolRef(b, symbols[0]);
  const subject = projectSubjectId(b.ctx.projectId, node.id);
  return {
    key: `component:${shortHash(node.id, 8)}`,
    title: `Component: ${node.name}`,
    objective: `Explain what ${node.name} is responsible for, where it lives and what it talks to.`,
    minutes: 6 + Math.min(4, Math.ceil(node.fileCount / 5)),
    kind: 'component',
    prerequisites: prereqs.filter(Boolean) as string[],
    sections: [
      `### What it is\n${mdSafe(node.summary) || '_No summary available._'} _(evidence: ${evidenceLabel(node.evidence)}; confidence ${Math.round(node.confidence * 100)}%)_`,
      node.documented ? `Documented purpose _(documented in ${mdCode(refLabel(node.documented.ref))}; not verified against the code)_: ${mdSafe(node.documented.text)}` : '',
      node.aiSummary ? `AI-written summary _(AI, ${mdSafe(node.aiSummary.model)}; may be wrong)_: ${mdSafe(node.aiSummary.text)}` : '',
      `### Where it lives\n- Part of: ${parent ? `**${mdSafe(parent.name)}**` : '_top level_'}\n- ${node.fileCount} file${node.fileCount === 1 ? '' : 's'}: ${files
        .slice(0, 8)
        .map(mdCode)
        .join(', ')}${files.length > 8 ? `, … and ${files.length - 8} more` : ''}`,
      symbols.length ? `### Key exported symbols\n${symbols.map((s) => `- ${mdCode(s.qualifiedName)} (${s.kind}) — ${mdCode(`${s.path}:${s.startLine}`)}`).join('\n')}` : '',
      `### How it connects\n${[...incoming, ...outgoing].join('\n') || '_No relationships were found by static analysis._'}`,
      flows.length ? `### Flows that pass through it\n${flows.slice(0, 6).map((f) => `- "${mdSafe(f.name)}" (${mdSafe(f.technicalName)})`).join('\n')}` : '',
      techs.length ? `### Technologies used here\n${techs.map((t) => `- ${mdSafe(t)}`).join('\n')}` : '',
      `### Tests\n${node.tests.length ? node.tests.slice(0, 6).map((t) => `- ${mdCode(t)}`).join('\n') : '_No tests were linked to this component by static analysis (tests may still exist)._'}`,
      b.excerptSection(exampleRef),
    ],
    targets: [{ type: 'node', nodeId: node.id }, exampleRef ? codeTarget(exampleRef) : null, ...flows.slice(0, 2).map((f) => ({ type: 'flow' as const, flowId: f.id }))],
    evidence: [...node.evidence.refs, exampleRef],
    checkIds: b.checkIds((c) => c.subjectId === subject || c.nodeId === node.id, 3),
    conceptIds: node.concepts,
  };
}

function symbolRef(b: PathBuilder, s: { path: string; startLine: number; endLine: number } | undefined): SourceRef | undefined {
  return s ? { revisionId: b.ctx.revisionId, path: s.path, startLine: s.startLine, endLine: s.endLine, kind: 'code' } : undefined;
}

function stepLine(b: PathBuilder, flow: Flow, s: FlowStep, n: number): string {
  const comp = s.componentId ? b.lk.nodeById.get(s.componentId)?.name : undefined;
  const byId = new Map(flow.steps.map((x) => [x.id, x]));
  const lines = [
    `${n}. **${mdSafe(s.title)}** — _${s.kind}_ · ${s.ref ? mdCode(refLabel(s.ref)) : '_no source reference_'}${comp ? ` · ${mdSafe(comp)}` : ''}${
      s.evidence.status !== 'source-confirmed' ? ` _(${evidenceLabel(s.evidence)})_` : ''
    }`,
  ];
  const desc = extraDescription(s.title, s.description);
  if (desc) lines.push(`   ${mdSafe(desc)}`);
  if (s.inputs) lines.push(`   - Inputs: ${mdSafe(s.inputs)}`);
  if (s.outputs) lines.push(`   - Outputs: ${mdSafe(s.outputs)}`);
  if (s.stateChanges) lines.push(`   - State changes: ${mdSafe(s.stateChanges)}`);
  for (const t of s.next) {
    if (t.kind === 'normal') continue;
    const target = byId.get(t.stepId);
    const label = t.kind === 'error' ? 'Error path' : t.kind === 'async' ? 'Async hand-off' : t.kind === 'loop' ? 'Loop' : 'Branch';
    lines.push(`   - ${label}${t.condition ? ` when ${mdCode(t.condition)}` : ''} → "${mdSafe(target?.title ?? t.stepId)}"`);
  }
  if (s.example && (s.example.input || s.example.output)) {
    lines.push(
      `   - _Illustrative example (not real data):_${s.example.input ? ` input ${mdCode(s.example.input)}` : ''}${s.example.output ? `${s.example.input ? ' →' : ''} output ${mdCode(s.example.output)}` : ''}`,
    );
  }
  return lines.join('\n');
}

function flowLesson(b: PathBuilder, flow: Flow, opts: { prereqs: (string | null)[]; deep: boolean; kinds?: CheckKind[] }): LessonSpec {
  const primary = primaryPath(flow);
  const off = offPathSteps(flow, primary);
  const concepts = unique(flow.steps.flatMap((s) => s.concepts));
  const trigger = flow.trigger.ref ?? primary[0]?.ref;
  const checkIds = b.checkIds((c) => c.flowId === flow.id && (!opts.kinds || opts.kinds.includes(c.kind)), opts.deep ? 5 : 3);
  return {
    key: `flow:${shortHash(flow.id, 8)}`,
    title: `Flow: ${flow.name}`,
    objective: `Follow "${flow.name}" from its trigger to its result, including branches and failure cases.`,
    minutes: 4 + Math.ceil(primary.length * 0.8) + Math.ceil(off.length * 0.5) + checkIds.length * 2,
    kind: 'flow',
    prerequisites: opts.prereqs.filter(Boolean) as string[],
    sections: [
      `### Purpose\n${mdSafe(flow.purpose) || '_Not described._'} _(evidence: ${evidenceLabel(flow.evidence)})_\n\nTechnical name: ${mdCode(flow.technicalName)} · category: ${flow.category}`,
      `### Trigger\n${mdSafe(flow.trigger.description) || flow.trigger.kind} (${flow.trigger.kind})${flow.trigger.ref ? ` at ${mdCode(refLabel(flow.trigger.ref))}` : ''}`,
      flow.status === 'partial' ? '> **Partially mapped:** static analysis could not resolve every step of this flow. See "Gaps and uncertainty" below.' : '',
      flow.preconditions.length ? `### Preconditions\n${flow.preconditions.map((p) => `- ${mdSafe(p)}`).join('\n')}` : '',
      `### Steps\n${primary.length ? primary.map((s, i) => stepLine(b, flow, s, i + 1)).join('\n') : '_No steps were mapped._'}`,
      off.length
        ? `### Other paths (branches and error handling)\n${off
            .slice(0, 10)
            .map((s) => {
              const inc = incomingTransition(flow, s.id);
              return `- **${mdSafe(s.title)}** — _${s.kind}_${s.ref ? ` · ${mdCode(refLabel(s.ref))}` : ''}${
                inc ? ` — reached from "${mdSafe(inc.from.title)}"${inc.condition ? ` when ${mdCode(inc.condition)}` : ''}` : ''
              }`;
            })
            .join('\n')}`
        : '',
      flow.gaps.length ? `### Gaps and uncertainty\n${flow.gaps.map((g) => `- ${mdSafe(g)}`).join('\n')}` : '',
      concepts.length ? `### Concepts you will meet\n${concepts.map((c) => `- ${mdSafe(conceptName(c))}`).join('\n')}` : '',
      opts.deep ? b.excerptSection(trigger, 'Where it starts in the code') : '',
    ],
    targets: [
      { type: 'flow', flowId: flow.id },
      ...primary.slice(0, 3).map((s) => ({ type: 'flow' as const, flowId: flow.id, stepId: s.id })),
      trigger ? codeTarget(trigger) : null,
      ...concepts.slice(0, 2).map((c) => ({ type: 'concept' as const, conceptId: c })),
    ],
    evidence: [...flow.evidence.refs, ...primary.map((s) => s.ref), ...off.map((s) => s.ref)],
    checkIds,
    conceptIds: concepts,
  };
}

// ---------------------------------------------------------------------------
// Lessons: concepts and technologies
// ---------------------------------------------------------------------------

function skipReason(b: PathBuilder, id: string): string | null {
  const name = conceptName(id);
  const m = masteryFor(b.ctx.mastery, id);
  if (m?.state === 'demonstrated') return `Skipped ${name}: already demonstrated (${truncate(m.basis, 120)}).`;
  const fam = familiarityFor(b.ctx.profile, id, safeConcept(id));
  if (fam && isComfortable(fam.level)) return `Skipped ${name}: you marked ${fam.source} as ${fam.level}.`;
  return null;
}

function conceptPlan(b: PathBuilder, projectIds: string[], opts: { foundations: boolean; max: number; prereqs: (string | null)[]; tradeoffs: boolean }): void {
  const instCount = (id: string) => b.ctx.bundle.conceptInstances.filter((i) => i.conceptId === id).reduce((s, i) => s + Math.max(1, i.nodeIds.length), 0);
  const project = unique(projectIds).sort((a, c) => instCount(c) - instCount(a) || a.localeCompare(c));
  const foundations: string[] = [];
  if (opts.foundations) {
    const dependents = new Map<string, number>();
    for (const id of project) for (const p of safeConcept(id)?.prerequisites ?? []) if (!project.includes(p) && safeConcept(p)) dependents.set(p, (dependents.get(p) ?? 0) + 1);
    foundations.push(...[...dependents.entries()].sort((a, c) => c[1] - a[1] || a[0].localeCompare(c[0])).slice(0, 6).map(([id]) => id));
  }
  const included: string[] = [];
  for (const id of [...project, ...foundations]) {
    const reason = skipReason(b, id);
    if (reason) b.rationale.push(reason);
    else included.push(id);
  }
  const keptProject = included.filter((id) => project.includes(id));
  const capped = keptProject.slice(0, opts.max);
  if (keptProject.length > capped.length) b.rationale.push(`Showing ${capped.length} of ${keptProject.length} project concepts (most widely used first); the rest are in the Knowledge atlas.`);
  const final = [...capped, ...included.filter((id) => foundations.includes(id))];
  if (!project.length) b.rationale.push('No project-specific concept instances were detected in this revision.');
  const ordered = topoSort(final, (id) => safeConcept(id)?.prerequisites ?? []);
  if (ordered.length > 1) b.rationale.push('Concepts are ordered so that prerequisites come before the concepts that build on them.');
  const foundationSet = new Set(foundations);
  for (const id of ordered) {
    const prereqLessons = (safeConcept(id)?.prerequisites ?? []).filter((p) => ordered.includes(p)).map((p) => b.id(conceptKey(p)));
    b.add(conceptLesson(b, id, { foundation: foundationSet.has(id), prereqs: [...opts.prereqs, ...prereqLessons], tradeoffs: opts.tradeoffs, dependents: ordered.filter((o) => (safeConcept(o)?.prerequisites ?? []).includes(id)) }));
  }
}

function conceptKey(id: string): string {
  return `concept:${id.replace(/^concept:/, '')}`;
}

function conceptLesson(
  b: PathBuilder,
  id: string,
  opts: { foundation: boolean; prereqs: (string | null)[]; tradeoffs: boolean; dependents: string[] },
): LessonSpec {
  const concept = safeConcept(id);
  const name = concept?.name ?? conceptName(id);
  const inst = b.ctx.bundle.conceptInstances.find((i) => i.conceptId === id);
  const depth = depthFor(b.ctx.profile, b.ctx.projectId, concept, id);
  const dt = concept ? depthText(concept, depth) : null;
  const intuition = concept && b.ctx.profile.style === 'analogy' && depth > 0 ? concept.depths[0] : undefined;
  const formal = concept && b.ctx.profile.style === 'formal' && depth < 3 ? concept.depths[3] : undefined;
  const mastery = masteryFor(b.ctx.mastery, id);
  const prereqLines = (concept?.prerequisites ?? []).map((p) => {
    const m = masteryFor(b.ctx.mastery, p);
    const fam = familiarityFor(b.ctx.profile, p, safeConcept(p));
    const status = m && m.state !== 'not-explored' ? `your state: ${m.state}` : fam ? `you marked ${fam.source} as ${fam.level}` : 'not yet covered';
    return `- ${mdSafe(conceptName(p))} — ${status}`;
  });
  const exampleRef = inst?.refs.find((r) => r.startLine) ?? inst?.refs[0];
  const refs = (concept?.references ?? []).filter((r) => /^https:\/\//.test(r.url)).slice(0, 2);
  const sections = [
    `### What it is _(general knowledge, curated library)_\n${concept ? mdSafe(concept.summary) : '_This concept is not in the curated library yet; only project facts are shown._'}`,
    intuition ? `### Intuition (${DEPTH_LABELS[0]})\n${intuition}` : '',
    dt ? `### At your depth (${DEPTH_LABELS[dt.depth]}${dt.depth !== depth ? `; closest available to ${DEPTH_LABELS[depth]}` : ''})\n${dt.text}` : concept ? `_No curated text at ${DEPTH_LABELS[depth]}._` : '',
    formal ? `### More precisely (${DEPTH_LABELS[3]})\n${formal}` : '',
    inst
      ? `### In this project _(evidence: ${evidenceLabel(inst.evidence)})_\n${mdSafe(inst.role)}\n\n${inst.refs
          .slice(0, 5)
          .map((r) => `- ${mdCode(refLabel(r))}`)
          .join('\n')}`
      : opts.foundation
        ? `### In this project\nNot directly detected in this project. It is a foundation for: ${opts.dependents.map((d) => mdSafe(conceptName(d))).join(', ') || 'concepts used here'}.`
        : '### In this project\n_Linked through the technologies this project uses; no specific code location was detected._',
    mastery && mastery.state !== 'not-explored' ? `### Your progress\n${mastery.state} — ${mdSafe(mastery.basis)}${mastery.state === 'self-reported' ? ' You can skim or skip this lesson.' : ''}` : '',
    prereqLines.length ? `### Prerequisites\n${prereqLines.join('\n')}` : '',
    concept?.misconceptions.length ? `### Common misconceptions _(general)_\n${concept.misconceptions.slice(0, 2).map((m) => `- ${mdSafe(m)}`).join('\n')}` : '',
    opts.tradeoffs && concept?.tradeoffs.length ? `### Trade-offs _(general)_\n${concept.tradeoffs.slice(0, 3).map((t) => `- ${mdSafe(t)}`).join('\n')}` : '',
    exampleRef ? b.excerptSection(exampleRef) : '',
    refs.length ? `### References\n${refs.map((r) => `- [${mdSafe(r.title)}](${r.url}) (${r.kind})`).join('\n')}` : '',
  ];
  const projectChecks = b.checkIds((c) => c.conceptId === id, 4);
  return {
    key: conceptKey(id),
    title: `${opts.foundation ? 'Foundation' : 'Concept'}: ${name}`,
    objective: inst ? `Understand ${name} and how this project uses it.` : `Understand ${name}, which concepts used in this project build on.`,
    minutes: 5 + (dt ? 2 : 0) + (inst ? 2 : 0) + projectChecks.length,
    kind: 'concept',
    prerequisites: opts.prereqs.filter(Boolean) as string[],
    sections,
    targets: [{ type: 'concept', conceptId: id, depth }, ...(inst?.nodeIds ?? []).slice(0, 3).map((n) => ({ type: 'node' as const, nodeId: n })), exampleRef ? codeTarget(exampleRef) : null],
    evidence: inst?.refs ?? [],
    checkIds: projectChecks,
    conceptIds: [id],
  };
}

const TECH_ORDER: TechCategory[] = ['language', 'framework', 'database', 'ai', 'library', 'protocol', 'infrastructure', 'testing', 'build', 'tool', 'pattern'];
const TECH_GROUP: Record<TechCategory, string> = {
  language: 'Languages',
  framework: 'Frameworks',
  database: 'Data storage',
  ai: 'AI and machine learning',
  library: 'Libraries',
  protocol: 'Protocols',
  infrastructure: 'Infrastructure and deployment',
  testing: 'Testing',
  build: 'Build tooling',
  tool: 'Developer tools',
  pattern: 'Patterns',
};

function techSort(a: TechnologyInstance, c: TechnologyInstance): number {
  return Number(c.used) - Number(a.used) || c.usageSites.length - a.usageSites.length || a.name.localeCompare(c.name);
}

function techStatus(t: TechnologyInstance): string {
  if (t.category === 'language') return 'detected from the source files (languages are not declared in manifests)';
  if (t.declared && t.used) return 'declared in a manifest and used in the source _(source-confirmed)_';
  if (t.declared) return 'declared in a manifest, but no usage was found in the analyzed source (it may be used indirectly, for example by tooling)';
  if (t.used) return 'used in the source but not declared in a manifest';
  return 'detected from file types or configuration';
}

function stackOverviewLesson(b: PathBuilder): LessonSpec {
  const techs = b.ctx.bundle.technologies;
  const groups = TECH_ORDER.map((cat) => ({ cat, list: techs.filter((t) => t.category === cat) })).filter((g) => g.list.length);
  return {
    key: 'stack',
    title: 'Your stack at a glance',
    objective: 'See every technology this project uses, grouped by purpose, and how sure the analysis is about each.',
    minutes: 4,
    kind: 'tour',
    sections: [
      groups.length
        ? `### Technologies by purpose\n${groups.map((g) => `- **${TECH_GROUP[g.cat]}:** ${g.list.sort(techSort).map((t) => mdSafe(t.name)).join(', ')}`).join('\n')}`
        : '_No technologies were detected in this revision._',
      '### How to read the status\n- **Declared and used:** listed in a manifest and referenced from analyzed code.\n- **Declared only:** listed in a manifest, no usage found (it may still be used by tooling).\n- **Used, not declared:** referenced in code without a manifest entry.\n\nCapabilities a framework *offers* are not claimed as implemented unless the code shows them.',
    ],
    targets: [{ type: 'home' }, sysTarget(b, 'dependency')],
    evidence: techs.flatMap((t) => t.declaredIn.slice(0, 1)),
  };
}

function sysTarget(b: PathBuilder, lens?: 'dependency'): NavTarget | null {
  const sys = systemNode(b.ctx.bundle);
  return sys ? { type: 'node', nodeId: sys.id, lens } : null;
}

function techGroupLesson(b: PathBuilder, cat: TechCategory, list: TechnologyInstance[], prereqs: (string | null)[]): LessonSpec {
  const shown = list.slice(0, 12);
  const blocks = shown.map((t) => {
    const nodes = t.nodeIds.map((id) => b.lk.nodeById.get(id)?.name).filter(Boolean) as string[];
    return [
      `#### ${mdSafe(t.name)}${t.version ? ` ${mdCode(t.version)}` : ''}`,
      `- Status: ${techStatus(t)}; scope: ${t.scope}${t.version ? '' : '; version not determined'}`,
      t.usageSites.length ? `- Used at: ${t.usageSites.slice(0, 3).map((r) => mdCode(refLabel(r))).join(', ')}${t.usageSites.length > 3 ? ` (+${t.usageSites.length - 3} more)` : ''}` : '',
      t.declaredIn.length ? `- Declared in: ${t.declaredIn.slice(0, 2).map((r) => mdCode(refLabel(r))).join(', ')}` : '',
      nodes.length ? `- Used by: ${unique(nodes).slice(0, 5).map(mdSafe).join(', ')}` : '',
      t.documentedRationale
        ? `- Why it was chosen _(documented in ${mdCode(refLabel(t.documentedRationale.ref))})_: ${mdSafe(t.documentedRationale.text)}`
        : `- Why it was chosen: ${NO_RATIONALE_FOUND} (CodeAtlas does not guess).`,
      t.conceptIds.length ? `- Concepts: ${t.conceptIds.map((c) => mdSafe(conceptName(c))).join(', ')}` : '',
      ...t.notes.slice(0, 2).map((n) => `- Note: ${mdSafe(n)}`),
    ]
      .filter(Boolean)
      .join('\n');
  });
  const conceptIds = unique(shown.flatMap((t) => t.conceptIds));
  return {
    key: `tech:${cat}`,
    title: `${TECH_GROUP[cat]}: ${shown
      .slice(0, 3)
      .map((t) => t.name)
      .join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`,
    objective: `Know which ${TECH_GROUP[cat].toLowerCase()} this project uses, where, and what role each plays.`,
    minutes: 3 + Math.min(10, shown.length * 2),
    kind: 'concept',
    prerequisites: prereqs.filter(Boolean) as string[],
    sections: [...blocks, list.length > shown.length ? `_… and ${list.length - shown.length} more in the Knowledge atlas._` : ''],
    targets: [
      ...unique(shown.flatMap((t) => t.nodeIds))
        .slice(0, 3)
        .map((n) => ({ type: 'node' as const, nodeId: n })),
      ...shown
        .map((t) => t.usageSites[0] ?? t.declaredIn[0])
        .filter((r): r is SourceRef => Boolean(r))
        .slice(0, 2)
        .map((r) => codeTarget(r)),
      ...conceptIds.slice(0, 2).map((c) => ({ type: 'concept' as const, conceptId: c })),
    ],
    evidence: shown.flatMap((t) => [...t.usageSites.slice(0, 2), ...t.declaredIn.slice(0, 1)]),
    checkIds: b.checkIds((c) => c.kind === 'multiple-choice' && conceptIds.includes(c.conceptId ?? ''), 2),
    conceptIds,
  };
}

// ---------------------------------------------------------------------------
// Lessons: maintain / debug
// ---------------------------------------------------------------------------

function errorSteps(flow: Flow): { step: FlowStep; from: FlowStep | null; condition?: string }[] {
  const out: { step: FlowStep; from: FlowStep | null; condition?: string }[] = [];
  const byId = new Map(flow.steps.map((s) => [s.id, s]));
  const seen = new Set<string>();
  for (const s of flow.steps) {
    for (const t of s.next) {
      if (t.kind !== 'error') continue;
      const target = byId.get(t.stepId);
      if (target && !seen.has(target.id)) {
        seen.add(target.id);
        out.push({ step: target, from: s, condition: t.condition });
      }
    }
  }
  for (const s of flow.steps) if (s.kind === 'error' && !seen.has(s.id)) out.push({ step: s, from: null });
  return out;
}

function errorPathsLesson(b: PathBuilder): LessonSpec {
  const flows = rankFlows(b.ctx.bundle).filter((f) => f.hasErrorPath || f.steps.some((s) => s.kind === 'error'));
  const blocks = flows.slice(0, 8).map((f) => {
    const errs = errorSteps(f);
    return `#### ${mdSafe(f.name)} (${mdCode(f.technicalName)})\n${errs
      .slice(0, 6)
      .map(
        (e) =>
          `- **${mdSafe(e.step.title)}**${e.step.ref ? ` at ${mdCode(refLabel(e.step.ref))}` : ''}${e.from ? ` — after "${mdSafe(e.from.title)}"` : ''}${e.condition ? ` when ${mdCode(e.condition)}` : ''}`,
      )
      .join('\n') || '- The flow is marked as having an error path, but no explicit error step was mapped.'}`;
  });
  const eh = b.ctx.bundle.conceptInstances.find((i) => i.conceptId === 'concept:error-handling');
  return {
    key: 'errors',
    title: 'Error paths: what happens when things go wrong',
    objective: 'Find where each main flow rejects input or fails, and what the caller gets back.',
    minutes: 5 + Math.min(10, flows.length * 2),
    kind: 'debug',
    sections: [
      blocks.length ? `### Flows with error handling\n${blocks.join('\n\n')}` : '_No error paths were mapped by static analysis. That does not mean none exist; check the code of the main flows._',
      eh ? `### Error handling in this project _(evidence: ${evidenceLabel(eh.evidence)})_\n${mdSafe(eh.role)}\n\n${eh.refs.slice(0, 4).map((r) => `- ${mdCode(refLabel(r))}`).join('\n')}` : '',
      flows[0] ? b.excerptSection(errorSteps(flows[0])[0]?.step.ref, 'Example error path in the code') : '',
    ],
    targets: [...flows.slice(0, 3).map((f) => ({ type: 'flow' as const, flowId: f.id, stepId: errorSteps(f)[0]?.step.id })), eh ? { type: 'concept' as const, conceptId: eh.conceptId } : null],
    evidence: flows.flatMap((f) => errorSteps(f).map((e) => e.step.ref)),
    checkIds: b.checkIds((c) => c.kind === 'predict' || (c.kind === 'locate-code' && /error/i.test(c.prompt)), 4),
    conceptIds: eh ? [eh.conceptId] : [],
  };
}

function configLesson(b: PathBuilder): LessonSpec {
  const bundle = b.ctx.bundle;
  const cross = bundle.nodes.filter((n) => (n.kind === 'crosscutting' || n.kind === 'config' || n.layer === 'crosscutting') && n.level !== 'A4' && n.level !== 'A3').slice(0, 8);
  const configFiles = bundle.inventory.filter((f) => f.fileClass === 'config' && f.status !== 'excluded').map((f) => f.path).sort();
  const envNames = unique(bundle.deployment.units.flatMap((u) => u.env.map((e) => e.split('=')[0].trim()))).filter(Boolean).sort();
  const instances = bundle.conceptInstances.filter((i) => ['concept:logging-and-observability', 'concept:configuration-and-environment', 'concept:secrets-management'].includes(i.conceptId));
  return {
    key: 'config',
    title: 'Logging and configuration',
    objective: 'Know where the project is configured, which settings it reads, and where it logs.',
    minutes: 6,
    kind: 'debug',
    sections: [
      cross.length ? `### Cross-cutting parts\n${cross.map((n) => `- **${mdSafe(n.name)}** (${n.kind}): ${mdSafe(n.summary)}`).join('\n')}` : '',
      instances.length
        ? `### What the code shows\n${instances
            .map((i) => `- **${mdSafe(conceptName(i.conceptId))}** _(evidence: ${evidenceLabel(i.evidence)})_: ${mdSafe(i.role)}${i.refs[0] ? ` — ${mdCode(refLabel(i.refs[0]))}` : ''}`)
            .join('\n')}`
        : '### What the code shows\n_No logging or configuration patterns were detected by static analysis._',
      configFiles.length ? `### Configuration files\n${configFiles.slice(0, 15).map((p) => `- ${mdCode(p)}`).join('\n')}${configFiles.length > 15 ? `\n- … and ${configFiles.length - 15} more` : ''}` : '',
      envNames.length ? `### Environment variable names (from deployment configuration; values are never shown)\n${envNames.slice(0, 20).map((n) => `- ${mdCode(n)}`).join('\n')}` : '',
      '> Secret files and secret-like values are excluded or redacted before analysis; check the Coverage page for what was excluded.',
    ],
    targets: [...cross.slice(0, 3).map((n) => ({ type: 'node' as const, nodeId: n.id })), { type: 'coverage', section: 'excluded' }, ...instances.slice(0, 2).map((i) => ({ type: 'concept' as const, conceptId: i.conceptId }))],
    evidence: [...instances.flatMap((i) => i.refs.slice(0, 2)), ...cross.flatMap((n) => n.evidence.refs.slice(0, 1))],
    conceptIds: instances.map((i) => i.conceptId),
  };
}

function testsLesson(b: PathBuilder): LessonSpec {
  const bundle = b.ctx.bundle;
  const testFiles = bundle.inventory.filter((f) => f.fileClass === 'test').map((f) => f.path).sort();
  const suites = bundle.nodes.filter((n) => n.kind === 'test-suite');
  const comps = rankComponents(bundle).filter((c) => c.kind !== 'test-suite').slice(0, 8);
  const testTech = bundle.technologies.filter((t) => t.category === 'testing');
  return {
    key: 'tests',
    title: 'Tests: what is covered',
    objective: 'Know which tests exist, which components they exercise, and where the gaps are.',
    minutes: 5,
    kind: 'debug',
    sections: [
      `### Test files\n${testFiles.length ? `${testFiles.length} test file${testFiles.length === 1 ? '' : 's'} found:\n${testFiles.slice(0, 12).map((p) => `- ${mdCode(p)}`).join('\n')}` : '_No test files were found in this revision._'}`,
      testTech.length ? `### Test tooling\n${testTech.map((t) => `- ${mdSafe(t.name)}${t.version ? ` ${mdCode(t.version)}` : ''}`).join('\n')}` : '',
      suites.length ? `### Test suites\n${suites.map((s) => `- **${mdSafe(s.name)}**: ${mdSafe(s.summary)}`).join('\n')}` : '',
      `### Tests by component\n${comps
        .map((c) => `- **${mdSafe(c.name)}**: ${c.tests.length ? c.tests.slice(0, 3).map(mdCode).join(', ') : '_no tests linked by static analysis_'}`)
        .join('\n') || '_No components were mapped._'}`,
      '> CodeAtlas never runs tests. Run them with the project\'s own scripts; links between tests and components are static and may be incomplete.',
    ],
    targets: [...suites.slice(0, 2).map((s) => ({ type: 'node' as const, nodeId: s.id })), testFiles[0] ? { type: 'code' as const, path: testFiles[0] } : null],
    evidence: testTech.flatMap((t) => t.declaredIn.slice(0, 1)),
    conceptIds: ['concept:unit-testing', 'concept:integration-testing'].filter((c) => bundle.conceptInstances.some((i) => i.conceptId === c)),
  };
}

function dependents(b: PathBuilder, nodeId: string): { nodeId: string; name: string; distance: number; via: string }[] {
  try {
    return impactOf(b.ctx.ix, nodeId, 3);
  } catch {
    return dependentsOf(b.ctx.bundle, nodeId, 3);
  }
}

function impactLesson(b: PathBuilder): LessonSpec {
  const comps = rankComponents(b.ctx.bundle).filter((c) => c.kind !== 'test-suite');
  const rows = comps
    .map((c) => ({ c, deps: dependents(b, c.id) }))
    .sort((x, y) => y.deps.length - x.deps.length || x.c.id.localeCompare(y.c.id))
    .slice(0, 5);
  return {
    key: 'impact',
    title: 'Dependency impact: what breaks if this changes',
    objective: 'Know which components many others depend on, so you can predict the blast radius of a bug or change.',
    minutes: 5,
    kind: 'debug',
    sections: [
      rows.some((r) => r.deps.length)
        ? `### Most depended-on components\n${rows
            .map(
              ({ c, deps }) =>
                `- **${mdSafe(c.name)}** — ${deps.length} dependent${deps.length === 1 ? '' : 's'}${deps.length ? `: ${deps.slice(0, 5).map((d) => `${mdSafe(d.name)} (distance ${d.distance}, via ${d.via})`).join(', ')}` : ''}`,
            )
            .join('\n')}`
        : rows.length
          ? '_Static analysis found no dependencies between components (everything may be wired dynamically, or the project is very small)._'
          : '_No components were mapped._',
      '> Dependents are derived from static relationships (imports, calls, data access). Dynamic dispatch and runtime configuration can add dependents the analysis cannot see.',
    ],
    targets: rows.slice(0, 3).map(({ c }) => ({ type: 'node' as const, nodeId: c.id, lens: 'dependency' as const })),
    evidence: rows.flatMap(({ c }) => c.evidence.refs.slice(0, 1)),
  };
}

function investigationLesson(b: PathBuilder, prereqs: (string | null)[]): LessonSpec {
  const bundle = b.ctx.bundle;
  const cov = bundle.coverage;
  const partial = bundle.flows.filter((f) => f.status === 'partial' || f.gaps.length);
  const errorFiles = bundle.inventory.filter((f) => f.status === 'error').map((f) => f.path);
  const issues = bundle.issues.filter((i) => i.severity !== 'info').slice(0, 8);
  return {
    key: 'investigate',
    title: 'Likely investigation points',
    objective: 'Know where the analysis (and probably a debugger) needs a closer look: gaps, dynamic code, contradictions and errors.',
    minutes: 6,
    kind: 'debug',
    prerequisites: prereqs.filter(Boolean) as string[],
    sections: [
      partial.length
        ? `### Flows with gaps\n${partial
            .slice(0, 8)
            .map((f) => `- **${mdSafe(f.name)}**: ${f.gaps.slice(0, 2).map(mdSafe).join('; ') || 'partially mapped'}`)
            .join('\n')}`
        : '',
      `### Static-analysis blind spots\n- ${cov.unresolvedReferences} unresolved references, ${cov.dynamicConstructs} dynamic constructs (dynamic imports, computed calls).\n- ${cov.errorFiles} files could not be parsed${errorFiles.length ? `: ${errorFiles.slice(0, 5).map(mdCode).join(', ')}` : ''}.`,
      cov.uncertainties.length ? `### Stated uncertainties\n${cov.uncertainties.slice(0, 6).map((u) => `- ${mdSafe(u)}`).join('\n')}` : '',
      cov.contradictions.length
        ? `### Documentation vs code\n${cov.contradictions
            .slice(0, 5)
            .map((c) => `- Docs say: ${mdSafe(c.claim)} _(documented, ${mdCode(refLabel(c.claimRef))})_ — code shows: ${mdSafe(c.finding)}`)
            .join('\n')}`
        : '',
      issues.length ? `### Analysis warnings\n${issues.map((i) => `- ${mdSafe(i.message)}${i.path ? ` (${mdCode(i.path)})` : ''}`).join('\n')}` : '',
    ],
    targets: [{ type: 'coverage' }, ...partial.slice(0, 2).map((f) => ({ type: 'flow' as const, flowId: f.id }))],
    evidence: cov.contradictions.flatMap((c) => [c.claimRef, ...c.findingRefs.slice(0, 1)]),
  };
}

// ---------------------------------------------------------------------------
// Lessons: explain my project
// ---------------------------------------------------------------------------

function designChoicesLesson(b: PathBuilder, prereqs: (string | null)[]): LessonSpec {
  const techs = b.ctx.bundle.technologies.filter((t) => t.used || t.declared).sort(techSort);
  const documented = techs.filter((t) => t.documentedRationale);
  const undocumented = techs.filter((t) => !t.documentedRationale && ['framework', 'database', 'ai', 'infrastructure'].includes(t.category)).slice(0, 6);
  return {
    key: 'design',
    title: 'Design choices and trade-offs',
    objective: 'Explain why the main technologies are used — separating what the repository documents from general trade-offs.',
    minutes: 6,
    kind: 'concept',
    prerequisites: prereqs.filter(Boolean) as string[],
    sections: [
      // documented rationale (README, docs or source docstrings, as found by the analysis) is always used when present
      documented.length
        ? `### Documented reasons\n${documented.map((t) => `- **${mdSafe(t.name)}** _(documented in ${mdCode(refLabel(t.documentedRationale!.ref))})_: ${mdSafe(t.documentedRationale!.text)}`).join('\n')}`
        : `### Documented reasons\n_${cap(NO_RATIONALE_FOUND)} for the main technologies._`,
      undocumented.length
        ? `### No documented rationale found\n${undocumented
            .map((t) => {
              const c = t.conceptIds.map((id) => safeConcept(id)).find((x) => x?.tradeoffs.length);
              return `- **${mdSafe(t.name)}**: ${NO_RATIONALE_FOUND}.${
                c ? ` General trade-offs of ${mdSafe(c.name)} _(general knowledge, not a claim about this project's intent)_: ${sentence(mdSafe(c.tradeoffs[0]))}` : ''
              }`;
            })
            .join('\n')}`
        : '',
    ],
    targets: [{ type: 'home' }, ...techs.flatMap((t) => t.conceptIds).slice(0, 2).map((c) => ({ type: 'concept' as const, conceptId: c }))],
    evidence: documented.map((t) => t.documentedRationale!.ref),
    conceptIds: unique(techs.flatMap((t) => t.conceptIds)).slice(0, 6),
  };
}

function limitationsLesson(b: PathBuilder, prereqs: (string | null)[]): LessonSpec {
  const cov = b.ctx.bundle.coverage;
  const untested = rankComponents(b.ctx.bundle).filter((c) => c.kind !== 'test-suite' && !c.tests.length).slice(0, 5);
  return {
    key: 'limitations',
    title: 'Limitations and what you would improve',
    objective: 'Talk honestly about the gaps: what is untested, partial or unclear in this revision.',
    minutes: 5,
    kind: 'tour',
    prerequisites: prereqs.filter(Boolean) as string[],
    sections: [
      `### What the analysis could not confirm\n- ${cov.partialFlows} partially mapped flow${cov.partialFlows === 1 ? '' : 's'}; ${cov.unresolvedReferences} unresolved references; ${cov.errorFiles} files with parse errors.${
        cov.uncertainties.length ? `\n${cov.uncertainties.slice(0, 4).map((u) => `- ${mdSafe(u)}`).join('\n')}` : ''
      }`,
      untested.length ? `### Components without linked tests\n${untested.map((c) => `- ${mdSafe(c.name)}`).join('\n')}\n\n_Static linking may miss tests; verify before claiming there are none._` : '',
      cov.contradictions.length ? `### Docs that disagree with the code\n${cov.contradictions.slice(0, 3).map((c) => `- ${mdSafe(c.claim)} → ${mdSafe(c.finding)}`).join('\n')}` : '',
    ],
    targets: [{ type: 'coverage' }, ...untested.slice(0, 2).map((c) => ({ type: 'node' as const, nodeId: c.id }))],
    evidence: cov.contradictions.map((c) => c.claimRef),
  };
}

function portfolioLesson(b: PathBuilder, prereqs: (string | null)[]): LessonSpec {
  const flows = rankFlows(b.ctx.bundle).slice(0, 2);
  return {
    key: 'portfolio',
    title: 'Optional: portfolio and interview framing',
    objective: 'Turn your understanding into a short, honest project story.',
    minutes: 8,
    kind: 'practice',
    prerequisites: prereqs.filter(Boolean) as string[],
    sections: [
      'Optional. Prepare short answers, each backed by a code location you can show:',
      `- **The problem:** ${mdSafe(b.ctx.bundle.overview.purpose) || 'what the project is for (not determined automatically — use your own words)'}.`,
      `- **The architecture:** the main units (${unitsOf(b.ctx.bundle).slice(0, 4).map((u) => mdSafe(u.name)).join(', ') || 'see the architecture lesson'}).`,
      flows.length ? `- **A flow end to end:** ${flows.map((f) => `"${mdSafe(f.name)}"`).join(' or ')}.` : '',
      '- **A trade-off and a limitation:** use the previous two lessons; say clearly when no documented reason was found.',
      '> Only claim what you built or can show. CodeAtlas output is an aid, not a credential.',
    ],
    targets: [{ type: 'home' }, ...flows.map((f) => ({ type: 'flow' as const, flowId: f.id }))],
    evidence: b.ctx.bundle.overview.purposeEvidence.refs,
  };
}

// ---------------------------------------------------------------------------
// Lessons: prepare a change
// ---------------------------------------------------------------------------

function scopingLesson(b: PathBuilder): LessonSpec {
  const o = b.ctx.bundle.overview;
  const rows = o.capabilities.slice(0, 10).map((c) => {
    const flow = c.flowId ? b.lk.flowById.get(c.flowId) : undefined;
    const comps = (flow?.componentIds ?? []).map((id) => b.lk.nodeById.get(id)?.name).filter(Boolean) as string[];
    return `| ${mdCell(c.name)} | ${flow ? mdCell(flow.name) : '—'} | ${comps.length ? comps.map(mdCell).join(', ') : '—'} |`;
  });
  return {
    key: 'scope',
    title: 'Scoping a change',
    objective: 'Map the capability you want to change to the flows and components that implement it.',
    minutes: 5,
    kind: 'change',
    sections: [
      rows.length
        ? `### Capability → flow → components\n| Capability | Flow | Components |\n|---|---|---|\n${rows.join('\n')}`
        : '### Capability → flow → components\n_No capabilities were linked to flows. Use search or the Flow lab focus tool to find the code for your change._',
      '### How to use this path\nFor each component below you get its inputs and outputs, who depends on it, risks and tests. Pick the components your change touches.',
      '> **Advice only.** CodeAtlas reads a snapshot of your repository; it never edits files, runs commands or opens pull requests.',
    ],
    targets: [{ type: 'home' }, ...o.capabilities.filter((c) => c.flowId).slice(0, 2).map((c) => ({ type: 'flow' as const, flowId: c.flowId! }))],
    evidence: o.capabilities.flatMap((c) => c.evidence.refs.slice(0, 1)),
  };
}

function changeComponentLesson(b: PathBuilder, node: ArchNode, prereqs: (string | null)[]): LessonSpec {
  const deps = dependents(b, node.id);
  const agg = componentEdges(b.ctx.bundle);
  const inc = agg.filter((e) => e.target.id === node.id);
  const out = agg.filter((e) => e.source.id === node.id);
  const eps = b.ctx.bundle.entryPoints.filter((e) => node.entryPoints.includes(e.id) || componentOfEp(b, e.nodeId) === node.id);
  const flows = node.flows.map((id) => b.lk.flowById.get(id)).filter((f): f is Flow => Boolean(f));
  const fileSet = new Set(node.files);
  const entities = b.ctx.bundle.dataModel.entities.filter((e) => fileSet.has(e.ref.path));
  const risks: string[] = [];
  if (deps.length >= 3) risks.push(`${deps.length} parts depend on it directly or indirectly — changes can ripple.`);
  if (node.layer === 'crosscutting' || node.kind === 'crosscutting') risks.push('It is cross-cutting: many features use it.');
  if (out.some((e) => e.kinds.includes('writes'))) risks.push('It writes data: check data compatibility and migrations.');
  if ([...inc, ...out].some((e) => e.async)) risks.push('It has asynchronous relationships: ordering and retries matter.');
  if (out.some((e) => e.kinds.includes('http') || e.kinds.includes('invokes-ai') || e.target.external || e.target.kind === 'external')) risks.push('It calls external systems: failures and timeouts need handling.');
  if (flows.some((f) => f.status === 'partial')) risks.push('Some flows through it are only partially mapped: verify behaviour in the code.');
  if (!node.tests.length) risks.push('No tests are linked to it by static analysis: add or find tests before changing it.');
  if (node.evidence.status !== 'source-confirmed') risks.push(`Its role is ${node.evidence.status}, not source-confirmed: double-check the code.`);
  return {
    key: `change:${shortHash(node.id, 8)}`,
    title: `Changing ${node.name}`,
    objective: `Know what flows into and out of ${node.name}, who depends on it, the risks and the tests before changing it.`,
    minutes: 6 + Math.min(4, Math.ceil(deps.length / 3)),
    kind: 'change',
    prerequisites: prereqs.filter(Boolean) as string[],
    sections: [
      `### Role\n${mdSafe(node.summary) || '_No summary available._'} _(evidence: ${evidenceLabel(node.evidence)})_`,
      eps.length ? `### Entry points it hosts\n${eps.slice(0, 8).map((e) => `- ${mdCode(e.method && e.route ? `${e.method} ${e.route}` : e.name)} at ${mdCode(refLabel(e.ref))}`).join('\n')}` : '',
      `### Inputs (who calls or sends data to it)\n${edgeLines(b, node, 'in').join('\n') || '_None found._'}`,
      `### Outputs (what it calls, reads or writes)\n${edgeLines(b, node, 'out').join('\n') || '_None found._'}`,
      entities.length ? `### Data it defines\n${entities.map((e) => `- ${mdSafe(e.name)} (${e.kind}) — ${mdCode(refLabel(e.ref))}`).join('\n')}` : '',
      `### Dependents (impact)\n${deps.length ? deps.slice(0, 10).map((d) => `- ${mdSafe(d.name)} (distance ${d.distance}, via ${d.via})`).join('\n') : '_Nothing depends on it according to static analysis._'}`,
      `### Risks\n${risks.length ? risks.map((r) => `- ${r}`).join('\n') : '- No specific risks were detected; still run the tests.'}`,
      `### Tests to run or update\n${node.tests.length ? node.tests.map((t) => `- ${mdCode(t)}`).join('\n') : '_No linked tests._'}`,
    ],
    targets: [{ type: 'node', nodeId: node.id, lens: 'dependency' }, ...flows.slice(0, 2).map((f) => ({ type: 'flow' as const, flowId: f.id }))],
    evidence: [...node.evidence.refs, ...eps.map((e) => e.ref), ...entities.map((e) => e.ref)],
    checkIds: b.checkIds((c) => c.nodeId === node.id || c.subjectId === projectSubjectId(b.ctx.projectId, node.id), 2),
    conceptIds: node.concepts,
  };
}

function componentOfEp(b: PathBuilder, nodeId: string): string | null {
  return ancestorAt(b.lk, nodeId, 'A2')?.id ?? null;
}

function checklistLesson(b: PathBuilder, prereqs: (string | null)[]): LessonSpec {
  const bundle = b.ctx.bundle;
  const testFiles = bundle.inventory.filter((f) => f.fileClass === 'test').map((f) => f.path).sort();
  const configFiles = bundle.inventory.filter((f) => f.fileClass === 'config' && f.status !== 'excluded').map((f) => f.path).sort();
  return {
    key: 'checklist',
    title: 'Before you change: a checklist',
    objective: 'Leave with a concrete plan: what to read, what to test, what to watch.',
    minutes: 4,
    kind: 'change',
    prerequisites: prereqs.filter(Boolean) as string[],
    sections: [
      '### Checklist\n- [ ] Identify the flow(s) your change affects and read their steps.\n- [ ] List the components you will touch and their dependents.\n- [ ] Find or write tests for the behaviour you change.\n- [ ] Check configuration and environment settings the change relies on.\n- [ ] Re-import the project after the change and review the Changes page.',
      testFiles.length ? `### Tests in this repository\n${testFiles.slice(0, 10).map((p) => `- ${mdCode(p)}`).join('\n')}` : '### Tests in this repository\n_No test files were found._',
      configFiles.length ? `### Configuration files\n${configFiles.slice(0, 8).map((p) => `- ${mdCode(p)}`).join('\n')}` : '',
      '> Advice only: CodeAtlas never modifies your repository.',
    ],
    targets: [{ type: 'home' }, testFiles[0] ? { type: 'code', path: testFiles[0] } : null],
    evidence: [],
  };
}

// ---------------------------------------------------------------------------
// Practice and profile rationale
// ---------------------------------------------------------------------------

const KIND_NAME: Record<CheckKind, [string, string]> = {
  'identify-component': ['component-identification check', 'component-identification checks'],
  'order-steps': ['step-ordering check', 'step-ordering checks'],
  predict: ['prediction check', 'prediction checks'],
  'locate-code': ['code-location check', 'code-location checks'],
  'multiple-choice': ['multiple-choice concept check', 'multiple-choice concept checks'],
  'self-explain': ['self-explanation', 'self-explanations'],
};
const DEFAULT_PRACTICE_ORDER: CheckKind[] = ['identify-component', 'order-steps', 'predict', 'locate-code', 'multiple-choice', 'self-explain'];

/** Expected-answer signature: two checks with the same expected answer test the same thing. */
function answerKey(c: InternalCheck): string {
  if (c.answer.optionIndex !== undefined && c.options) return `${c.kind}|${c.options[c.answer.optionIndex]}`;
  // the primary region (the step itself): two questions answered by the same line ask the same thing
  if (c.answer.regions?.length) return `${c.kind}|${c.answer.regions[0].path}:${c.answer.regions[0].startLine}`;
  if (c.answer.order?.length) return `${c.kind}|${c.flowId ?? c.id}`;
  return `${c.kind}|${c.id}`;
}

/**
 * A varied practice set: round-robin over check kinds (in the given order), never two checks with the
 * same expected answer, and different subjects (flows, components, concepts) first.
 */
export function pickDiverseChecks(checks: InternalCheck[], max: number, kindOrder: CheckKind[] = DEFAULT_PRACTICE_ORDER): InternalCheck[] {
  const byKind = new Map<CheckKind, InternalCheck[]>();
  for (const c of checks) byKind.set(c.kind, [...(byKind.get(c.kind) ?? []), c]);
  const kinds = [...kindOrder.filter((k) => byKind.has(k)), ...[...byKind.keys()].filter((k) => !kindOrder.includes(k))];
  const out: InternalCheck[] = [];
  const answers = new Set<string>();
  const subjects = new Set<string>();
  let progress = true;
  while (out.length < max && progress) {
    progress = false;
    for (const k of kinds) {
      if (out.length >= max) break;
      const list = byKind.get(k)!;
      let i = list.findIndex((c) => !answers.has(answerKey(c)) && !subjects.has(c.subjectId));
      if (i < 0) i = list.findIndex((c) => !answers.has(answerKey(c)));
      if (i < 0) continue;
      const [c] = list.splice(i, 1);
      out.push(c);
      answers.add(answerKey(c));
      subjects.add(c.subjectId);
      progress = true;
    }
  }
  return out;
}

function kindSummary(checks: InternalCheck[]): string {
  const counts = new Map<CheckKind, number>();
  for (const c of checks) counts.set(c.kind, (counts.get(c.kind) ?? 0) + 1);
  const parts = DEFAULT_PRACTICE_ORDER.filter((k) => counts.has(k)).map((k) => {
    const n = counts.get(k)!;
    return `${n} ${KIND_NAME[k][n === 1 ? 0 : 1]}`;
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '');
}

function practiceLesson(
  b: PathBuilder,
  prereqs: (string | null)[],
  extra: (c: InternalCheck) => boolean,
  max: number,
  kindOrder: CheckKind[] = DEFAULT_PRACTICE_ORDER,
): void {
  const used = new Set(b.lessons.flatMap((l) => l.checkIds));
  const unused = b.checks.filter((c) => !used.has(c.id));
  let picked = pickDiverseChecks(unused.filter(extra), max, kindOrder);
  if (!picked.length) picked = pickDiverseChecks(unused, max, kindOrder);
  const ids = picked.map((c) => c.id);
  const deterministic = picked.some((c) => c.evaluation === 'deterministic');
  const explain = picked.some((c) => c.kind === 'self-explain');
  b.add({
    key: 'practice',
    title: 'Practice: check your understanding',
    objective: 'Use short checks to confirm what you learned; mastery only changes based on these results.',
    minutes: 3 + ids.length * 2,
    kind: 'practice',
    prerequisites: prereqs.filter(Boolean) as string[],
    sections: [
      ids.length
        ? [
            `This set has ${kindSummary(picked)}, about different parts of the project.`,
            deterministic ? 'Identification, ordering, prediction, code-location and multiple-choice checks are graded **deterministically** against the analysis.' : '',
            explain ? 'Self-explanations are **self-assessed** against a rubric (or AI-graded when AI mode is on — AI grading may be wrong and is not a credential).' : '',
          ]
            .filter(Boolean)
            .join(' ')
        : '_No additional checks could be generated for this revision. The checks attached to earlier lessons still count._',
      'Opening lessons marks topics as *explored* only. *Practiced* needs a correct answer on a check (or a self-explanation covering at least half of its rubric). *Demonstrated* needs first-try correct answers on at least two different checks about the same topic; answering a check again, or after a wrong try, counts as practice only. You can lower or reset any state on the Progress page.',
    ],
    targets: [{ type: 'home' }],
    evidence: [],
    checkIds: ids,
  });
}

function profileRationale(b: PathBuilder): void {
  const p = b.ctx.profile;
  const overrides: string[] = [];
  if (p.projectDepth?.[b.ctx.projectId] !== undefined) overrides.push(`this project: ${DEPTH_LABELS[p.projectDepth[b.ctx.projectId]]}`);
  const domains = Object.entries(p.domainDepth ?? {});
  if (domains.length) overrides.push(`${domains.length} domain override${domains.length === 1 ? '' : 's'}`);
  const concepts = Object.keys(p.conceptDepth ?? {}).length;
  if (concepts) overrides.push(`${concepts} concept override${concepts === 1 ? '' : 's'}`);
  b.rationale.push(
    `Explanations start at ${DEPTH_LABELS[p.globalDepth] ?? `D${p.globalDepth}`} (your global depth)${overrides.length ? `, with ${overrides.join(', ')}` : ''}; you can change depth in any lesson.`,
  );
  if (p.style === 'analogy') b.rationale.push('Analogies and intuition sections were added where the library has them (your style preference).');
  if (p.style === 'formal') b.rationale.push('More precise definitions were added where the library has them (your style preference).');
  if (p.comfortWithCode === 'none') b.rationale.push('Code-reading tips were added and time estimates increased because you rated your comfort with code as "none".');
  const comfortable = Object.entries(p.familiarity ?? {}).filter(([, v]) => isComfortable(v)).map(([k]) => (k in CATEGORY_LABEL ? CATEGORY_LABEL[k as keyof typeof CATEGORY_LABEL] : conceptName(k)));
  if (comfortable.length && b.goal !== 'learn-stack' && b.goal !== 'understand-app') {
    b.rationale.push(`You marked ${comfortable.join(', ')} as comfortable; related explanations can be skimmed.`);
  }
  if (p.goals.length && !p.goals.includes(b.goal)) b.rationale.push(`This goal is not among your saved goals (${p.goals.join(', ')}); the plan follows the goal you picked now.`);
  b.rationale.push('Nothing was inferred from clicks or time spent: only your stated profile and your check results shape this plan.');
}
