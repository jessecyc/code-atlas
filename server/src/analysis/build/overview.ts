/**
 * Project overview (purpose, capabilities, archetype tags, stack, recommended starting
 * points) and lens availability. Purpose comes from documentation when it exists and is
 * labelled as a documented claim; otherwise it is an explicitly inferred one-liner.
 */
import type {
  AnalysisBundle,
  DataModelFacts,
  EntryPoint,
  Evidence,
  Flow,
  LensAvailability,
  ProjectOverview,
  TechnologyInstance,
} from '@codeatlas/shared';
import { stepCounts } from '../flows/assemble.js';
import type { BuildContext } from './context.js';
import { hasDeploymentConfig, type DeploymentScan } from './deployment.js';
import { findReadme, firstParagraph } from './readme.js';
import { dirname, listText, plural, truncate } from './util.js';

const CAPABILITY_ORDER: Flow['category'][] = ['user-action', 'api', 'cli', 'job', 'pipeline', 'event', 'other'];
const RELATIONAL = ['store:sqlite', 'store:postgresql', 'store:mysql', 'store:database'];
const VECTOR_LIBS = /^(chromadb|faiss|faiss-cpu|pinecone|@pinecone-database\/pinecone|qdrant-client|weaviate-client|rank_bm25|rank-bm25|sentence_transformers|sentence-transformers|lancedb|pgvector|hnswlib)$/;
const ML_LIBS = /^(torch|tensorflow|keras|sklearn|scikit-learn|xgboost|lightgbm|transformers|jax|catboost)$/;
const STATS_LIBS = /^(scipy|statsmodels|pingouin|pymc|lifelines)$/;

export function archetypeTags(ctx: BuildContext, scan: DeploymentScan, flows: Flow[]): string[] {
  const tags: string[] = [];
  const nodes = [...ctx.nodes.values()];
  const units = ctx.units;
  const parsed = ctx.parsedFiles();
  const imports = new Set(parsed.flatMap((p) => p.imports.filter((i) => i.isExternal && i.packageName).map((i) => i.packageName!)));
  const has = (id: string) => ctx.nodes.has(id);
  const hasUi = units.some((u) => u.kind === 'client') || parsed.some((p) => p.uiHandlers.length > 0);
  const hasRoutes = parsed.some((p) => p.routes.length > 0) || units.some((u) => u.tags.includes('http-api'));
  if (hasUi) tags.push('web-ui');
  if (hasRoutes) tags.push('http-api');
  if (hasUi && hasRoutes) tags.push('full-stack');
  if (RELATIONAL.some(has)) tags.push('relational-db');
  if (has('store:mongodb')) tags.push('document-db');
  if (has('store:redis') || has('store:memcached')) tags.push('cache');
  if (nodes.some((n) => n.kind === 'queue' && n.id !== 'store:in-process-events')) tags.push('message-queue');
  const ai = nodes.some((n) => n.kind === 'ai-service');
  if (ai) tags.push('ai-llm');
  if (ai && (has('store:vector-index') || has('ext:embedding-model') || [...imports].some((i) => VECTOR_LIBS.test(i)))) tags.push('ai-rag');
  if ([...imports].some((i) => ML_LIBS.test(i))) tags.push('machine-learning');
  if ([...imports].some((i) => STATS_LIBS.test(i))) tags.push('statistical-analysis');
  if (units.some((u) => u.kind === 'pipeline') || parsed.some((p) => p.jobs.some((j) => /airflow|dagster|prefect|luigi|kedro/i.test(j.framework)))) tags.push('data-pipeline');
  void flows;
  if (units.some((u) => u.kind === 'worker')) tags.push('worker');
  if (units.some((u) => u.kind === 'cli') || parsed.some((p) => p.cliCommands.length > 0)) tags.push('cli');
  if (ctx.eligibleFiles().some((f) => f.inv.fileClass === 'notebook')) tags.push('notebook-analysis');
  if (units.length > 0 && units.every((u) => u.kind === 'library')) tags.push('library');
  const ownManifests = units.filter((u) => u.manifest && u.root !== '').length;
  if (ownManifests >= 2 || ctx.src.manifests.some((m) => dirname(m.path) === '' && m.workspaces.length > 0)) tags.push('monorepo');
  if (scan.dockerfiles.length || scan.composeFiles.length) tags.push('containerized');
  return tags;
}

const ARCHETYPE_PHRASES: [string, string][] = [
  ['full-stack', 'web application with a browser UI and an HTTP API'],
  ['http-api', 'HTTP API service'],
  ['web-ui', 'web front-end'],
  ['data-pipeline', 'data pipeline'],
  ['cli', 'command-line tool'],
  ['notebook-analysis', 'notebook-based analysis project'],
  ['library', 'library'],
];

function inferredPurpose(ctx: BuildContext, tags: string[], techs: TechnologyInstance[]): string {
  const main = ARCHETYPE_PHRASES.find(([t]) => tags.includes(t))?.[1] ?? 'software project';
  const extras: string[] = [];
  if (tags.includes('ai-rag')) extras.push('retrieval-augmented AI features');
  else if (tags.includes('ai-llm')) extras.push('calls to an AI model API');
  if (tags.includes('relational-db')) extras.push('a relational database');
  if (tags.includes('document-db')) extras.push('a document database');
  if (tags.includes('message-queue')) extras.push('a message queue');
  if (tags.includes('machine-learning')) extras.push('machine-learning libraries');
  // main programming languages by number of source files (markup/style files excluded)
  const counts = new Map<string, number>();
  for (const f of ctx.eligibleFiles()) {
    const l = f.inv.language;
    if (!l || f.inv.fileClass !== 'source' || /^(html?|css|scss|less|json|ya?ml|toml|markdown|text|dotenv)$/.test(l)) continue;
    counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  const langName = (l: string) => techs.find((t) => t.category === 'language' && t.id === `tech:${l}`)?.name ?? l.charAt(0).toUpperCase() + l.slice(1);
  const langs = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([l]) => langName(l));
  return `A ${langs.length ? `${listText(langs)} ` : ''}${main}${extras.length ? ` using ${listText(extras)}` : ''} (inferred from the code structure; no documented purpose was found).`;
}

function stackNames(techs: TechnologyInstance[]): string[] {
  const pick = (cat: TechnologyInstance['category']) =>
    techs.filter((t) => t.category === cat && t.used && t.scope !== 'test').sort((a, b) => b.usageSites.length - a.usageSites.length);
  const langs = pick('language').filter((t) => !['HTML', 'CSS', 'JSON', 'YAML', 'Markdown'].includes(t.name)).slice(0, 3);
  const names = [...langs, ...pick('framework').slice(0, 3), ...pick('database').slice(0, 2), ...pick('ai').slice(0, 2), ...pick('infrastructure').slice(0, 1)].map((t) => t.name);
  return [...new Set(names)].slice(0, 8);
}

export function buildOverview(ctx: BuildContext, techs: TechnologyInstance[], flows: Flow[], entryPoints: EntryPoint[], scan: DeploymentScan): ProjectOverview {
  const tags = archetypeTags(ctx, scan, flows);
  const readmePath = findReadme(ctx);
  let purpose = '';
  let purposeEvidence: Evidence | null = null;

  if (readmePath) {
    const para = firstParagraph(ctx.files.get(readmePath)!.content ?? '');
    if (para) {
      purpose = truncate(para.text, 500);
      // A README states intent; it is documentation, not inspected source behaviour, so it is never
      // labelled source-confirmed (BRD FR-04 / §13.2: documented rationale is kept apart from verified facts).
      purposeEvidence = {
        status: 'inferred',
        method: 'deterministic',
        refs: [ctx.ref(readmePath, para.startLine, para.endLine, { kind: 'doc' })],
        rationale: "Documented purpose: the README's first paragraph (the authors' claim). CodeAtlas has not verified it against the code's behaviour.",
      };
    }
  }
  if (!purpose) {
    const manifests = [...ctx.src.manifests].sort((a, b) => a.path.split('/').length - b.path.split('/').length);
    const m = manifests.find((x) => x.description && x.description.trim().length > 10);
    if (m?.description) {
      purpose = truncate(m.description, 500);
      purposeEvidence = {
        status: 'inferred',
        method: 'deterministic',
        refs: [ctx.ref(m.path, undefined, undefined, { configKey: 'description' })],
        rationale: `Documented purpose: the description field of ${m.path}.`,
      };
    }
  }
  if (!purpose || !purposeEvidence) {
    purpose = inferredPurpose(ctx, tags, techs);
    const refs = ctx.units.flatMap((u) => ctx.nodes.get(u.id)?.evidence.refs.slice(0, 2) ?? []).slice(0, 6);
    purposeEvidence = {
      status: 'inferred',
      method: 'heuristic',
      refs,
      rationale: 'No README paragraph or manifest description was found; this one-liner is inferred from detected units and technologies.',
    };
    ctx.uncertain('No documented purpose (README or manifest description) was found; the overview purpose is inferred.');
  }

  // capabilities from user-facing flows (fallback: significant entry points)
  const capabilities: ProjectOverview['capabilities'] = [];
  const seen = new Set<string>();
  const capRank = (c: Flow['category']) => {
    const i = CAPABILITY_ORDER.indexOf(c);
    return i < 0 ? CAPABILITY_ORDER.length : i;
  };
  const ordered = [...flows].filter((f) => f.category !== 'test' && f.category !== 'startup').sort((a, b) => capRank(a.category) - capRank(b.category));
  for (const f of ordered) {
    if (seen.has(f.name) || capabilities.length >= 12) continue;
    seen.add(f.name);
    capabilities.push({ name: f.name, flowId: f.id, evidence: f.evidence });
  }
  if (capabilities.length === 0) {
    for (const ep of entryPoints.filter((e) => e.significant && e.kind !== 'test').slice(0, 12)) {
      capabilities.push({
        name: ep.name,
        flowId: null,
        evidence: { status: 'source-confirmed', method: 'deterministic', refs: [ep.ref], rationale: 'Entry point without a traced flow.' },
      });
    }
  }

  // recommended starting points
  const rec: ProjectOverview['recommendedStart'] = [];
  const unitCount = ctx.units.length;
  const stores = [...ctx.nodes.values()].filter((n) => n.id.startsWith('store:')).length;
  const externals = [...ctx.nodes.values()].filter((n) => n.external).length;
  rec.push({
    label: 'Open the system map',
    reason: `See ${plural(unitCount, 'system unit')}, ${plural(stores, 'data store')} and ${plural(externals, 'external system')} at a glance.`,
    target: { type: 'node', nodeId: ctx.sysId, lens: 'system' },
  });
  const rank = (c: Flow['category']) => {
    const i = CAPABILITY_ORDER.indexOf(c);
    return i < 0 ? CAPABILITY_ORDER.length : i;
  };
  const mainFlow = [...flows]
    .filter((f) => f.category !== 'test')
    .sort(
      (a, b) =>
        rank(a.category) - rank(b.category) ||
        b.componentIds.length - a.componentIds.length ||
        Number(a.status === 'partial') - Number(b.status === 'partial') ||
        b.steps.length - a.steps.length ||
        a.id.localeCompare(b.id),
    )[0];
  if (mainFlow) {
    // one counter everywhere (UX-7): steps on the main path, plus all top-level steps including branches
    const counts = stepCounts(mainFlow);
    rec.push({
      label: `Follow "${mainFlow.name}"`,
      reason: `Walks ${plural(counts.main, 'step')} on its main path${counts.total > counts.main ? ` (${counts.total} including branches)` : ''} across ${plural(mainFlow.componentIds.length, 'component')}${mainFlow.status === 'partial' ? ' (partially mapped)' : ''}.`,
      target: { type: 'flow', flowId: mainFlow.id },
    });
  }
  const degree = new Map<string, number>();
  for (const e of ctx.edges.values()) {
    if (!['calls', 'imports', 'http', 'reads', 'writes', 'publishes', 'consumes', 'invokes-ai'].includes(e.kind)) continue;
    for (const id of [e.source, e.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  }
  const busiest = [...ctx.nodes.values()]
    .filter((n) => n.level === 'A2' && n.kind === 'component')
    .sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || b.files.length - a.files.length || a.id.localeCompare(b.id))[0];
  if (busiest) {
    rec.push({
      label: `Inspect ${busiest.name}`,
      reason: `Most connected component (${plural(degree.get(busiest.id) ?? 0, 'relationship')}, ${plural(busiest.files.length, 'file')}).`,
      target: { type: 'node', nodeId: busiest.id },
    });
  }
  return { revisionId: ctx.revisionId, purpose, purposeEvidence, capabilities, archetype: tags, stack: stackNames(techs), recommendedStart: rec, readmePath };
}

/** Add a coverage recommendation when there are visible gaps (called after coverage is built). */
export function addCoverageRecommendation(bundle: AnalysisBundle): void {
  const c = bundle.coverage;
  const gaps = c.unresolvedFiles + c.errorFiles + (c.entryPoints - c.mappedEntryPoints) + c.contradictions.length;
  if (gaps === 0 || bundle.overview.recommendedStart.some((r) => r.target.type === 'coverage')) return;
  bundle.overview.recommendedStart.push({
    label: 'Review analysis coverage',
    reason: `${gaps} known ${gaps === 1 ? 'gap or contradiction' : 'gaps or contradictions'} (unmapped entry points, unresolved files, documentation conflicts).`,
    target: { type: 'coverage' },
  });
}

/** Add "learn a key concept" once concept instances exist (pipeline, after concept detection). */
export function addConceptRecommendation(bundle: AnalysisBundle, conceptName: (id: string) => string | null): void {
  if (bundle.overview.recommendedStart.some((r) => r.target.type === 'concept')) return;
  const best = [...bundle.conceptInstances]
    .filter((ci) => ci.nodeIds.length > 0)
    .sort((a, b) => b.nodeIds.length - a.nodeIds.length || a.conceptId.localeCompare(b.conceptId))[0];
  if (!best) return;
  const name = conceptName(best.conceptId) ?? best.conceptId.replace(/^concept:/, '').replace(/-/g, ' ');
  const item = {
    label: `Learn: ${name}`,
    reason: `Used in ${plural(best.nodeIds.length, 'place')} in this project: ${truncate(best.role, 120)}`,
    target: { type: 'concept' as const, conceptId: best.conceptId },
  };
  const covIdx = bundle.overview.recommendedStart.findIndex((r) => r.target.type === 'coverage');
  if (covIdx >= 0) bundle.overview.recommendedStart.splice(covIdx, 0, item);
  else bundle.overview.recommendedStart.push(item);
}

export function buildLenses(
  ctx: BuildContext,
  flows: Flow[],
  entryPoints: EntryPoint[],
  techs: TechnologyInstance[],
  scan: DeploymentScan,
  dataModel: DataModelFacts,
): LensAvailability[] {
  const edges = [...ctx.edges.values()];
  const stores = [...ctx.nodes.values()].filter((n) => n.id.startsWith('store:'));
  const lens = (l: LensAvailability['lens'], applicable: boolean, priority: 'P0' | 'P1', reason?: string): LensAvailability =>
    reason ? { lens: l, applicable, priority, reason } : { lens: l, applicable, priority };
  const hasDecisions = flows.some((f) => f.steps.some((s) => s.kind === 'decision' || s.next.some((n) => n.kind === 'branch' || n.kind === 'loop')));
  const usesLangGraph = techs.some((t) => /langgraph/i.test(t.name) && t.used);
  const hasDataFlow = stores.length > 0 || edges.some((e) => e.kind === 'reads' || e.kind === 'writes' || e.kind === 'publishes' || e.kind === 'consumes') || dataModel.entities.length > 0;
  return [
    lens('system', ctx.units.length > 0, 'P0', ctx.units.length > 0 ? undefined : 'No system units were detected (the snapshot contains no source files).'),
    lens('flow', flows.length > 0, 'P0', flows.length > 0 ? undefined : entryPoints.some((e) => e.significant) ? 'Entry points were found, but no flow could be traced from them (see Coverage).' : 'No entry points (routes, UI handlers, CLI commands, jobs) were detected.'),
    lens('data', hasDataFlow, 'P0', hasDataFlow ? undefined : 'No data stores, data access or schemas were detected in analyzed source.'),
    lens('dependency', edges.some((e) => e.kind === 'imports' || e.kind === 'calls'), 'P0', edges.some((e) => e.kind === 'imports' || e.kind === 'calls') ? undefined : 'No internal imports or calls were found between analyzed files.'),
    lens('knowledge', techs.length > 0, 'P0', techs.length > 0 ? undefined : 'No technologies or concepts were detected.'),
    hasDeploymentConfig(scan)
      ? lens('deployment', true, 'P1', 'Configuration only - shows what is configured, not an observed deployment.')
      : lens('deployment', false, 'P1', 'No deployment configuration found in this snapshot'),
    lens('schema', dataModel.entities.length > 0, 'P1', dataModel.entities.length > 0 ? undefined : 'No tables, ORM models or schema definitions were found.'),
    lens('state', hasDecisions || usesLangGraph, 'P1', hasDecisions || usesLangGraph ? undefined : 'No branching flows, state machines or agent graphs were detected.'),
    lens('change', false, 'P1', 'Requires two analyzed revisions (see Changes)'),
  ];
}
