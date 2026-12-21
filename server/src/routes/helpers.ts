/**
 * Project / revision resolution with workspace isolation (AC-11): a project outside the workspace or a
 * revision belonging to another project is always a 404, never a leak.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Concept, ConceptSummary, MasteryRecord, NavTarget, Project } from '@codeatlas/shared';
import { getConcept } from '../knowledge/index.js';
import type { RevisionRow } from '../db/index.js';
import type { IndexedBundle } from '../services/bundles.js';
import { buildKnowledgeContext, type ContextOptions } from '../services/knowledge-context.js';
import type { AppContext } from '../services/types.js';
import type { KnowledgeContext } from '../explain/types.js';
import { ApiHttpError, parse } from './errors.js';
import { idParam } from './schemas.js';
import { z } from 'zod';

export interface RevisionScope {
  project: Project;
  revision: RevisionRow;
  entry: IndexedBundle;
}

export function requireProject(app: AppContext, id: string): Project {
  const p = app.repos.projects.get(id);
  if (!p) {
    throw new ApiHttpError(404, 'project_not_found', 'Project not found.', 'Open the project library and choose an existing project.');
  }
  return p;
}

export function projectFromParams(app: AppContext, req: FastifyRequest): Project {
  const { id } = parse(z.object({ id: idParam }), req.params, 'params');
  return requireProject(app, id);
}

/** resolve ':rev' (a revision id or the literal 'active') inside the project */
export function resolveRevision(app: AppContext, project: Project, rev: string): RevisionRow {
  if (rev === 'active') {
    if (!project.activeRevisionId) {
      throw new ApiHttpError(
        409,
        'no_active_revision',
        'This project has not been read yet.',
        'Wait until that has finished, or try again from the project page.',
      );
    }
    const r = app.repos.projects.getRevision(project.id, project.activeRevisionId);
    if (r) return r;
  }
  const r = app.repos.projects.getRevision(project.id, rev);
  if (!r) throw new ApiHttpError(404, 'revision_not_found', 'This version no longer exists.', 'Open the latest version, or pick another one from the list of versions.');
  return r;
}

/** project + revision + indexed bundle; 409 when the revision has no completed analysis */
export function requireAnalysis(app: AppContext, project: Project, rev: string): RevisionScope {
  const revision = resolveRevision(app, project, rev);
  const entry = app.bundles.get(project.id, revision.id);
  if (!entry) {
    throw new ApiHttpError(
      409,
      'revision_not_ready',
      `Version ${revision.number} has not been read yet.`,
      'Wait until that has finished, or try again.',
    );
  }
  return { project, revision, entry };
}

/** project routes that work without the analysis result */
const WITHOUT_ANALYSIS = /^\/api\/projects\/:id(\/(jobs|refresh|ai)\b|\/revisions\/:rev$|$)/;

/**
 * Reads the result a request needs into memory before its route runs, in small steps: the result of a big project
 * takes seconds to read, and other requests are answered meanwhile.
 */
export function registerAnalysisPreload(server: FastifyInstance, app: AppContext): void {
  server.addHook('preHandler', async (req) => {
    const route = req.routeOptions.url ?? '';
    if (!route.startsWith('/api/projects/:id') || WITHOUT_ANALYSIS.test(route)) return;
    const { id, rev = 'active' } = req.params as { id: string; rev?: string };
    const project = app.repos.projects.get(id);
    const revisionId = rev === 'active' ? project?.activeRevisionId : rev;
    if (project && revisionId) await app.bundles.load(project.id, revisionId);
  });
}

const scopeParams = z.object({ id: idParam, rev: idParam });

export function revisionScope(app: AppContext, req: FastifyRequest): RevisionScope {
  const { id, rev } = parse(scopeParams, req.params, 'params');
  const project = requireProject(app, id);
  return requireAnalysis(app, project, rev);
}

export function knowledgeContext(app: AppContext, scope: RevisionScope, opts?: ContextOptions): KnowledgeContext {
  return buildKnowledgeContext(app, scope.project, scope.revision, scope.entry, opts);
}

/** active revision scope or null (used by workspace views that degrade gracefully) */
export function activeScope(app: AppContext, project: Project): RevisionScope | null {
  if (!project.activeRevisionId) return null;
  const revision = app.repos.projects.getRevision(project.id, project.activeRevisionId);
  if (!revision) return null;
  const entry = app.bundles.get(project.id, revision.id);
  return entry ? { project, revision, entry } : null;
}

// ---------------------------------------------------------------- concepts

export function safeConcept(id: string): Concept | undefined {
  try {
    return getConcept(id);
  } catch {
    return undefined;
  }
}

export function conceptSummary(c: Concept): ConceptSummary {
  return { id: c.id, name: c.name, category: c.category, summary: c.summary, prerequisites: [...(c.prerequisites ?? [])] };
}

export function summaryOf(id: string): ConceptSummary | null {
  const c = safeConcept(id);
  return c ? conceptSummary(c) : null;
}

export function masteryIndex(records: MasteryRecord[]): Map<string, MasteryRecord> {
  return new Map(records.map((m) => [m.subjectId, m]));
}

// ---------------------------------------------------------------- stale targets

/** does a navigation target still exist in the given (active) analysis? */
export function targetExists(entry: IndexedBundle | null, target: NavTarget | null): boolean {
  if (!target) return true;
  switch (target.type) {
    case 'home':
    case 'coverage':
      return true;
    case 'concept':
      return safeConcept(target.conceptId) !== undefined;
    default:
      break;
  }
  if (!entry) return false;
  const { ix, bundle } = entry;
  switch (target.type) {
    case 'node':
      return ix.nodeById.has(target.nodeId);
    case 'edge':
      return ix.edgeById.has(target.edgeId);
    case 'flow': {
      const f = ix.flowById.get(target.flowId);
      if (!f) return false;
      return !target.stepId || f.steps.some((s) => s.id === target.stepId);
    }
    case 'code': {
      const file = bundle.inventory.find((f) => f.path === target.path);
      if (!file) return false;
      if (target.startLine && file.lines && target.startLine > file.lines) return false;
      return true;
    }
  }
  return true;
}
