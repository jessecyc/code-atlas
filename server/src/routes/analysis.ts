/**
 * Revision-scoped analysis routes (FR-03 .. FR-07, FR-15). ':rev' is a revision id or 'active'.
 * All data comes from the stored bundle of a revision that belongs to the project (isolation).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AnalysisJob, ArchEdge, ArchNode, FileContentResponse, FilesResponse, NodeDetailResponse, SearchResponse, SymbolDetailResponse } from '@codeatlas/shared';
import { breadcrumb, fileAnnotations, flowSummaries, getChildren, impactOf, search, symbolDetail } from '../analysis/query.js';
import { isFolderEntry } from '../analysis/inventory.js';
import { withTextHits } from '../analysis/query/search.js';
import { ACTIVE_STATUSES, publicJob } from '../db/index.js';
import { createReanalyzeJob } from '../jobs/service.js';
import type { IndexedBundle } from '../services/bundles.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, parse } from './errors.js';
import { revisionScope, type RevisionScope } from './helpers.js';
import { entityId, filePath, reanalyzeBody } from './schemas.js';

const P = '/api/projects/:id/revisions/:rev';

/** asked for by an old link or an id that this version does not have */
const gone = (code: string, what: string): ApiHttpError => new ApiHttpError(404, code, `This ${what} is not in this version of the project.`, 'It may have been renamed or removed. Open the newest version.');

const contentsCache = new WeakMap<IndexedBundle, Map<string, string>>();

/** The stored text of a version, kept as long as its bundle is in memory, so typing in the search box stays fast. */
function readContents(ctx: AppContext, scope: RevisionScope): Map<string, string> {
  const cached = contentsCache.get(scope.entry);
  if (cached) return cached;
  const contents = ctx.repos.projects.allFileContents(scope.project.id, scope.revision.id);
  contentsCache.set(scope.entry, contents);
  return contents;
}

export function registerAnalysisRoutes(app: FastifyInstance, ctx: AppContext): void {
  // ---------------------------------------------------------------- node / search
  app.get(`${P}/nodes/:nodeId`, async (req): Promise<NodeDetailResponse> => {
    const scope = revisionScope(ctx, req);
    const { nodeId } = parse(z.object({ nodeId: entityId }), { nodeId: (req.params as { nodeId?: string }).nodeId }, 'params');
    const { ix, bundle } = scope.entry;
    const node = ix.nodeById.get(nodeId);
    if (!node) throw gone('node_not_found', 'part');
    const parent = node.parentId ? (ix.nodeById.get(node.parentId) ?? null) : null;
    let children: ArchNode[];
    try {
      children = getChildren(ix, nodeId);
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
    const flows = flowSummaries(ix).filter((f) => flowIds.has(f.id));
    const technologies = bundle.technologies.filter((t) => node.technologies.includes(t.id) || t.nodeIds.includes(nodeId));
    const filePathOfNode = node.kind === 'file' ? node.files[0] : undefined;
    const symbols =
      node.level === 'A3' || node.kind === 'file'
        ? bundle.symbols.filter((s) => node.symbols.includes(s.id) || (filePathOfNode !== undefined && s.path === filePathOfNode))
        : [];
    const entryPoints = bundle.entryPoints.filter((e) => node.entryPoints.includes(e.id) || e.nodeId === nodeId);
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
      symbols,
      entryPoints,
      tests: node.tests,
      impact,
    };
  });

  const searchTypes = ['node', 'file', 'symbol', 'technology', 'flow', 'entry-point', 'door', 'text'] as const;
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
    const limit = q.limit ?? 30;
    const names = search(scope.entry.ix, q.q, types, limit);
    return { query: q.q, results: withTextHits(names, () => readContents(ctx, scope), q.q, types, limit) };
  });

  // ---------------------------------------------------------------- files / code
  app.get(`${P}/files`, async (req): Promise<FilesResponse> => {
    const scope = revisionScope(ctx, req);
    return { files: scope.entry.bundle.inventory.filter((f) => !isFolderEntry(f)) };
  });

  app.get(`${P}/file`, async (req): Promise<FileContentResponse> => {
    const scope = revisionScope(ctx, req);
    const { path: p } = parse(z.object({ path: filePath }), req.query ?? {}, 'query');
    const { bundle, ix } = scope.entry;
    const file = bundle.inventory.find((f) => f.path === p);
    if (!file) throw gone('file_not_found', 'file');
    const content = ctx.repos.projects.getFileContent(scope.project.id, scope.revision.id, p);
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
      ...(content === null ? { unavailableReason: bundle.insight?.files.find((f) => f.path === p)?.reason ?? 'The text of this file was not kept.' } : {}),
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
    if (!d) throw gone('symbol_not_found', 'function or class');
    return d;
  });

  // ---------------------------------------------------------------- reanalyze
  app.post(`${P}/reanalyze`, async (req, reply): Promise<AnalysisJob> => {
    const scope = revisionScope(ctx, req);
    const body = parse(reanalyzeBody, req.body ?? {});
    const s = body.scope;
    const { ix, bundle } = scope.entry;
    if (s.type === 'file' && !bundle.inventory.some((f) => f.path === s.path)) throw gone('file_not_found', 'file');
    if (s.type === 'node' && !ix.nodeById.has(s.nodeId)) throw gone('node_not_found', 'part');
    if (s.type === 'flow' && !ix.flowById.has(s.flowId)) throw gone('flow_not_found', 'path');
    const active = ctx.repos.jobs.listForProject(scope.project.id).some((j) => ACTIVE_STATUSES.includes(j.status));
    if (active) {
      throw new ApiHttpError(409, 'job_in_progress', 'This project is already being read.', 'Wait until it has finished, or cancel it first.');
    }
    const job = createReanalyzeJob(ctx, scope.project, scope.revision.id, s);
    reply.status(202);
    return publicJob(job);
  });
}
