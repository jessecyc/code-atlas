/**
 * Revision-scoped analysis routes (FR-03 .. FR-11, FR-15). ':rev' is a revision id or 'active'.
 * All data comes from the stored bundle of a revision that belongs to the project (isolation).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AnalysisJob,
  ArchEdge,
  ArchitectureResponse,
  ArchNode,
  ChildrenResponse,
  ConceptSummary,
  CoverageResponse,
  EdgeDetailResponse,
  FileContentResponse,
  FilesResponse,
  Flow,
  FlowDetailResponse,
  FlowListResponse,
  FlowSummary,
  LensResponse,
  NodeDetailResponse,
  OverviewResponse,
  PathResponse,
  ProjectConceptsResponse,
  Recommendation,
  SearchResponse,
  SymbolDetailResponse,
  TechnologiesResponse,
  TechnologyInstance,
} from '@codeatlas/shared';
import {
  breadcrumb,
  coverageDetail,
  fileAnnotations,
  findPath,
  flowSummaries,
  focusFlow,
  getArchitecture,
  getChildren,
  getEdgeDetail,
  getLens,
  impactOf,
  search,
  symbolDetail,
} from '../analysis/query.js';
import { buildInspectorSections } from '../explain/index.js';
import { recommend } from '../learning/index.js';
import { ACTIVE_STATUSES, publicJob, publicRevision } from '../db/index.js';
import { createReanalyzeJob } from '../jobs/service.js';
import type { IndexedBundle } from '../services/bundles.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, notFound, parse } from './errors.js';
import { conceptSummary, knowledgeContext, masteryIndex, revisionScope, safeConcept, summaryOf, type RevisionScope } from './helpers.js';
import { entityId, filePath, focusFlowBody, lensId, reanalyzeBody } from './schemas.js';

const P = '/api/projects/:id/revisions/:rev';

export function summarizeFlow(f: Flow): FlowSummary {
  return {
    id: f.id,
    name: f.name,
    technicalName: f.technicalName,
    category: f.category,
    stepCount: f.steps.filter((s) => !s.isSubstep).length,
    status: f.status,
    hasErrorPath: f.hasErrorPath,
    hasAsync: f.hasAsync,
    componentIds: f.componentIds,
  };
}

export function safeFlowSummaries(entry: IndexedBundle): FlowSummary[] {
  try {
    return flowSummaries(entry.ix);
  } catch {
    return entry.bundle.flows.map(summarizeFlow);
  }
}

export function scopedRecommendations(ctx: AppContext, scope: RevisionScope): Recommendation[] {
  try {
    const dismissed = ctx.repos.learning.dismissedIds();
    return recommend(knowledgeContext(ctx, scope, { withAi: false })).filter((r) => !dismissed.has(r.id));
  } catch (err) {
    ctx.log.warn({ code: (err as Error).name }, 'recommendations unavailable');
    return [];
  }
}

function topTechnologies(techs: TechnologyInstance[]): TechnologyInstance[] {
  const rank = (t: TechnologyInstance) => (t.used ? 2 : 0) + (t.scope === 'runtime' ? 1 : 0) + Math.min(t.usageSites.length, 50) / 100;
  return [...techs].sort((a, b) => rank(b) - rank(a)).slice(0, 12);
}

function conceptSummariesFor(ids: Iterable<string>): ConceptSummary[] {
  const out: ConceptSummary[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const s = summaryOf(id);
    if (s) out.push(s);
  }
  return out;
}

export function registerAnalysisRoutes(app: FastifyInstance, ctx: AppContext): void {
  // ---------------------------------------------------------------- overview
  app.get(`${P}/overview`, async (req): Promise<OverviewResponse> => {
    const scope = revisionScope(ctx, req);
    const { bundle } = scope.entry;
    return {
      project: scope.project,
      revision: publicRevision(scope.revision),
      overview: bundle.overview,
      coverage: bundle.coverage,
      lenses: bundle.lenses,
      counts: {
        nodes: bundle.nodes.length,
        edges: bundle.edges.length,
        flows: bundle.flows.length,
        entryPoints: bundle.entryPoints.length,
        technologies: bundle.technologies.length,
        concepts: new Set(bundle.conceptInstances.map((c) => c.conceptId)).size,
        files: bundle.inventory.length,
        symbols: bundle.symbols.length,
      },
      topTechnologies: topTechnologies(bundle.technologies),
      flows: safeFlowSummaries(scope.entry),
      recommendations: scopedRecommendations(ctx, scope),
      isStale: !scope.revision.isActive,
    };
  });

  // ---------------------------------------------------------------- architecture graph
  app.get(`${P}/architecture`, async (req): Promise<ArchitectureResponse> => {
    const scope = revisionScope(ctx, req);
    return getArchitecture(scope.entry.ix);
  });

  app.get(`${P}/architecture/children`, async (req): Promise<ChildrenResponse> => {
    const scope = revisionScope(ctx, req);
    const { parent } = parse(z.object({ parent: entityId }), req.query ?? {}, 'query');
    if (!scope.entry.ix.nodeById.has(parent)) throw notFound('Node', 'The node may not exist in this revision.');
    return getChildren(scope.entry.ix, parent);
  });

  app.get(`${P}/lens/:lens`, async (req): Promise<LensResponse> => {
    const scope = revisionScope(ctx, req);
    const { lens } = parse(z.object({ lens: lensId }), { lens: (req.params as { lens?: string }).lens }, 'params');
    const res = getLens(scope.entry.ix, lens);
    if (lens === 'knowledge') {
      const mastery = masteryIndex(ctx.repos.learning.masteryForProject(scope.project.id));
      const byConcept = new Map<string, Set<string>>();
      for (const inst of scope.entry.bundle.conceptInstances) {
        const set = byConcept.get(inst.conceptId) ?? new Set<string>();
        for (const n of inst.nodeIds) set.add(n);
        byConcept.set(inst.conceptId, set);
      }
      const concepts: NonNullable<LensResponse['concepts']> = [];
      for (const [cid, nodeIds] of byConcept) {
        const c = safeConcept(cid);
        if (!c) continue;
        concepts.push({ concept: conceptSummary(c), nodeIds: [...nodeIds], mastery: mastery.get(cid) ?? null });
      }
      res.concepts = concepts;
    }
    return res;
  });

  // ---------------------------------------------------------------- node / edge / path / search
  app.get(`${P}/nodes/:nodeId`, async (req): Promise<NodeDetailResponse> => {
    const scope = revisionScope(ctx, req);
    const { nodeId } = parse(z.object({ nodeId: entityId }), { nodeId: (req.params as { nodeId?: string }).nodeId }, 'params');
    const { ix, bundle } = scope.entry;
    const node = ix.nodeById.get(nodeId);
    if (!node) {
      throw new ApiHttpError(
        404,
        'node_not_found',
        'Node not found in this revision.',
        nodeId.startsWith('sym:') ? 'Symbols are available from the symbols endpoint of their file.' : 'It may have been removed or renamed in this revision.',
      );
    }
    const parent = node.parentId ? (ix.nodeById.get(node.parentId) ?? null) : null;
    let children: ArchNode[];
    try {
      children = getChildren(ix, nodeId).nodes;
    } catch {
      children = bundle.nodes.filter((n) => n.parentId === nodeId);
    }
    const incoming: { edge: ArchEdge; node: ArchNode }[] = [];
    const outgoing: { edge: ArchEdge; node: ArchNode }[] = [];
    for (const e of bundle.edges) {
      if (e.target === nodeId) {
        const n = ix.nodeById.get(e.source);
        if (n) incoming.push({ edge: e, node: n });
      }
      if (e.source === nodeId) {
        const n = ix.nodeById.get(e.target);
        if (n) outgoing.push({ edge: e, node: n });
      }
    }
    const flowIds = new Set(node.flows);
    for (const f of bundle.flows) if (f.participants.includes(nodeId) || f.componentIds.includes(nodeId)) flowIds.add(f.id);
    const flows = safeFlowSummaries(scope.entry).filter((f) => flowIds.has(f.id));
    const technologies = bundle.technologies.filter((t) => node.technologies.includes(t.id) || t.nodeIds.includes(nodeId));
    const conceptIds = new Set(node.concepts);
    for (const ci of bundle.conceptInstances) if (ci.nodeIds.includes(nodeId)) conceptIds.add(ci.conceptId);
    const filePathOfNode = node.kind === 'file' ? node.files[0] : undefined;
    const symbols =
      node.level === 'A3' || node.kind === 'file'
        ? bundle.symbols.filter((s) => node.symbols.includes(s.id) || (filePathOfNode !== undefined && s.path === filePathOfNode))
        : [];
    const entryPoints = bundle.entryPoints.filter((e) => node.entryPoints.includes(e.id) || e.nodeId === nodeId);
    let sections: NodeDetailResponse['sections'] = [];
    try {
      sections = buildInspectorSections(knowledgeContext(ctx, scope, { withAi: false }), nodeId);
    } catch (err) {
      ctx.log.warn({ code: (err as Error).name }, 'inspector sections unavailable');
    }
    let impact: NodeDetailResponse['impact'] = [];
    try {
      impact = impactOf(ix, nodeId, 4);
    } catch {
      impact = [];
    }
    let crumbs: NodeDetailResponse['breadcrumb'];
    try {
      crumbs = breadcrumb(ix, nodeId);
    } catch {
      crumbs = [];
      let cur: ArchNode | undefined = node;
      const guard = new Set<string>();
      while (cur && !guard.has(cur.id)) {
        guard.add(cur.id);
        crumbs.unshift({ id: cur.id, name: cur.name, level: cur.level });
        cur = cur.parentId ? ix.nodeById.get(cur.parentId) : undefined;
      }
    }
    return {
      node,
      parent,
      breadcrumb: crumbs,
      children,
      incoming,
      outgoing,
      flows,
      technologies,
      concepts: conceptSummariesFor(conceptIds),
      symbols,
      entryPoints,
      tests: node.tests,
      sections,
      impact,
    };
  });

  app.get(`${P}/edges/:edgeId`, async (req): Promise<EdgeDetailResponse> => {
    const scope = revisionScope(ctx, req);
    const { edgeId } = parse(z.object({ edgeId: entityId }), { edgeId: (req.params as { edgeId?: string }).edgeId }, 'params');
    if (!scope.entry.ix.edgeById.has(edgeId)) throw new ApiHttpError(404, 'edge_not_found', 'Relationship not found in this revision.');
    const d = getEdgeDetail(scope.entry.ix, edgeId);
    if (!d) throw new ApiHttpError(404, 'edge_not_found', 'Relationship not found in this revision.');
    return d;
  });

  app.get(`${P}/path`, async (req): Promise<PathResponse> => {
    const scope = revisionScope(ctx, req);
    const q = parse(z.object({ from: entityId, to: entityId }), req.query ?? {}, 'query');
    for (const id of [q.from, q.to]) {
      if (!scope.entry.ix.nodeById.has(id)) throw new ApiHttpError(404, 'node_not_found', `Node "${id}" not found in this revision.`);
    }
    return findPath(scope.entry.ix, q.from, q.to);
  });

  const searchTypes = ['node', 'file', 'symbol', 'technology', 'concept', 'flow', 'entry-point'] as const;
  app.get(`${P}/search`, async (req): Promise<SearchResponse> => {
    const scope = revisionScope(ctx, req);
    const q = parse(
      z.object({
        q: z.string().trim().min(1).max(200),
        types: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      }),
      req.query ?? {},
      'query',
    );
    let types: string[] | undefined;
    if (q.types) {
      types = q.types
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const bad = types.filter((t) => !(searchTypes as readonly string[]).includes(t));
      if (bad.length) throw new ApiHttpError(400, 'invalid_request', `Unknown search type(s): ${bad.join(', ')}.`, `Use: ${searchTypes.join(', ')}.`);
    }
    return { query: q.q, results: search(scope.entry.ix, q.q, types, q.limit ?? 30) };
  });

  // ---------------------------------------------------------------- flows
  app.get(`${P}/flows`, async (req): Promise<FlowListResponse> => {
    const scope = revisionScope(ctx, req);
    return { flows: safeFlowSummaries(scope.entry), entryPoints: scope.entry.bundle.entryPoints };
  });

  function flowDetail(entry: IndexedBundle, flow: Flow): FlowDetailResponse {
    const { ix, bundle } = entry;
    const nodeIds = new Set<string>([...flow.participants, ...flow.componentIds]);
    for (const s of flow.steps) {
      nodeIds.add(s.nodeId);
      if (s.componentId) nodeIds.add(s.componentId);
      if (s.fromNodeId) nodeIds.add(s.fromNodeId);
    }
    const nodes = [...nodeIds].map((id) => ix.nodeById.get(id)).filter((n): n is ArchNode => Boolean(n));
    const edgeIds = new Set(flow.steps.map((s) => s.edgeId).filter((e): e is string => Boolean(e)));
    const edges = bundle.edges.filter((e) => edgeIds.has(e.id) || e.flows.includes(flow.id));
    return { flow, nodes, edges };
  }

  app.post(`${P}/flows/focus`, async (req): Promise<FlowDetailResponse> => {
    const scope = revisionScope(ctx, req);
    const body = parse(focusFlowBody, req.body ?? {});
    for (const id of [body.startNodeId, body.endNodeId].filter((x): x is string => Boolean(x))) {
      if (!scope.entry.ix.nodeById.has(id)) throw new ApiHttpError(404, 'node_not_found', `Node "${id}" not found in this revision.`);
    }
    const flow = focusFlow(scope.entry.ix, body.startNodeId, body.endNodeId, body.name);
    if (!flow) {
      throw new ApiHttpError(
        422,
        'no_flow_found',
        body.endNodeId ? 'No statically known call path connects these nodes.' : 'No statically known calls start from this node.',
        'Pick a different start node (for example a route handler or entry point), or report the missing flow as feedback.',
      );
    }
    return flowDetail(scope.entry, flow);
  });

  app.get(`${P}/flows/:flowId`, async (req): Promise<FlowDetailResponse> => {
    const scope = revisionScope(ctx, req);
    const { flowId } = parse(z.object({ flowId: entityId }), { flowId: (req.params as { flowId?: string }).flowId }, 'params');
    const flow = scope.entry.ix.flowById.get(flowId);
    if (!flow) throw new ApiHttpError(404, 'flow_not_found', 'Flow not found in this revision.', 'It may have changed in this revision; pick it again from the flow list.');
    return flowDetail(scope.entry, flow);
  });

  // ---------------------------------------------------------------- files / code
  app.get(`${P}/files`, async (req): Promise<FilesResponse> => {
    const scope = revisionScope(ctx, req);
    return { files: scope.entry.bundle.inventory };
  });

  app.get(`${P}/file`, async (req): Promise<FileContentResponse> => {
    const scope = revisionScope(ctx, req);
    const { path: p } = parse(z.object({ path: filePath }), req.query ?? {}, 'query');
    const { bundle, ix } = scope.entry;
    const file = bundle.inventory.find((f) => f.path === p);
    if (!file) throw new ApiHttpError(404, 'file_not_found', 'File not found in this revision.', 'It may have been removed, excluded by an ignore rule or renamed.');
    const content = ctx.repos.projects.getFileContent(scope.project.id, scope.revision.id, p);
    let unavailableReason: string | undefined;
    if (content === null) {
      if (file.status === 'excluded') unavailableReason = `Excluded from analysis${file.reason ? `: ${file.reason}` : ''}. Its content is not stored.`;
      else if (file.status === 'unsupported') unavailableReason = `Unsupported file${file.reason ? ` (${file.reason})` : ''}; its content is not stored.`;
      else unavailableReason = file.reason ? `Content not available: ${file.reason}.` : 'Content was not stored for this file (binary, too large or skipped during import).';
    }
    let annotations: FileContentResponse['annotations'] = [];
    try {
      annotations = fileAnnotations(ix, p);
    } catch {
      annotations = [];
    }
    const base = scope.revision.sourceLinkBase;
    return {
      revisionId: scope.revision.id,
      path: p,
      file,
      content,
      ...(unavailableReason ? { unavailableReason } : {}),
      language: file.language,
      symbols: bundle.symbols.filter((s) => s.path === p),
      annotations,
      externalUrl: base ? `${base}${p.split('/').map(encodeURIComponent).join('/')}` : null,
    };
  });

  app.get(`${P}/symbols/:symbolId`, async (req): Promise<SymbolDetailResponse> => {
    const scope = revisionScope(ctx, req);
    const { symbolId } = parse(z.object({ symbolId: entityId }), { symbolId: (req.params as { symbolId?: string }).symbolId }, 'params');
    const d = symbolDetail(scope.entry.ix, symbolId);
    if (!d) throw new ApiHttpError(404, 'symbol_not_found', 'Symbol not found in this revision.');
    return d;
  });

  app.get(`${P}/technologies`, async (req): Promise<TechnologiesResponse> => {
    const scope = revisionScope(ctx, req);
    return { technologies: scope.entry.bundle.technologies };
  });

  // ---------------------------------------------------------------- project concepts (+ prerequisite graph)
  app.get(`${P}/concepts`, async (req): Promise<ProjectConceptsResponse> => {
    const scope = revisionScope(ctx, req);
    const mastery = masteryIndex(ctx.repos.learning.masteryForProject(scope.project.id));
    const instances = new Map<string, (typeof scope.entry.bundle.conceptInstances)[number]>();
    for (const ci of scope.entry.bundle.conceptInstances) if (!instances.has(ci.conceptId)) instances.set(ci.conceptId, ci);

    // instance concepts + transitive prerequisites (bounded, cycle-safe)
    const listed = new Map<string, ReturnType<typeof safeConcept>>();
    const queue = [...instances.keys()];
    while (queue.length && listed.size < 400) {
      const id = queue.shift()!;
      if (listed.has(id)) continue;
      const c = safeConcept(id);
      if (!c) continue;
      listed.set(id, c);
      for (const pre of c.prerequisites ?? []) if (!listed.has(pre)) queue.push(pre);
    }
    const concepts: ProjectConceptsResponse['concepts'] = [];
    for (const [id, c] of listed) {
      if (!c) continue;
      concepts.push({ concept: conceptSummary(c), instance: instances.get(id) ?? null, mastery: mastery.get(id) ?? null });
    }
    const graph: ProjectConceptsResponse['graph'] = [];
    const seen = new Set<string>();
    const add = (from: string, to: string, kind: 'prerequisite' | 'related' | 'alternative') => {
      if (!listed.has(from) || !listed.has(to) || from === to) return;
      const key = kind === 'prerequisite' ? `${kind}|${from}|${to}` : `${kind}|${[from, to].sort().join('|')}`;
      if (seen.has(key)) return;
      seen.add(key);
      graph.push({ from, to, kind });
    };
    for (const [id, c] of listed) {
      if (!c) continue;
      for (const pre of c.prerequisites ?? []) add(pre, id, 'prerequisite');
      for (const r of c.related ?? []) add(id, r, 'related');
      for (const a of c.alternatives ?? []) add(id, a, 'alternative');
    }
    return { concepts, graph };
  });

  // ---------------------------------------------------------------- coverage
  app.get(`${P}/coverage`, async (req): Promise<CoverageResponse> => {
    const scope = revisionScope(ctx, req);
    return coverageDetail(scope.entry.ix);
  });

  // ---------------------------------------------------------------- reanalyze
  app.post(`${P}/reanalyze`, async (req, reply): Promise<AnalysisJob> => {
    const scope = revisionScope(ctx, req);
    const body = parse(reanalyzeBody, req.body ?? {});
    const s = body.scope;
    const { ix, bundle } = scope.entry;
    if (s.type === 'file' && !bundle.inventory.some((f) => f.path === s.path)) throw new ApiHttpError(404, 'file_not_found', 'File not found in this revision.');
    if (s.type === 'node' && !ix.nodeById.has(s.nodeId)) throw new ApiHttpError(404, 'node_not_found', 'Node not found in this revision.');
    if (s.type === 'flow' && !ix.flowById.has(s.flowId)) throw new ApiHttpError(404, 'flow_not_found', 'Flow not found in this revision.');
    const active = ctx.repos.jobs.listForProject(scope.project.id).some((j) => ACTIVE_STATUSES.includes(j.status));
    if (active) {
      throw new ApiHttpError(409, 'job_in_progress', 'An analysis is already queued or running for this project.', 'Wait for it to finish, or cancel it first.');
    }
    const job = createReanalyzeJob(ctx, scope.project, scope.revision.id, s);
    reply.status(202);
    return publicJob(job);
  });
}
