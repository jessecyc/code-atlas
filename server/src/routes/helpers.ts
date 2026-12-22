/**
 * Project / revision resolution with workspace isolation (AC-11): a project outside the workspace or a
 * revision belonging to another project is always a 404, never a leak.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Project } from '@codeatlas/shared';
import type { RevisionRow } from '../db/index.js';
import type { IndexedBundle } from '../services/bundles.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, parse } from './errors.js';
import { idParam } from './schemas.js';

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
function resolveRevision(app: AppContext, project: Project, rev: string): RevisionRow {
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

/** project routes that work without the analysis result */
const WITHOUT_ANALYSIS = /^\/api\/projects\/:id(\/(jobs|refresh|ai)\b|\/revisions\/:rev(\/ai)?$|$)/;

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

/** the project and version of the address, for what does not need the analysis result */
export function revisionFromParams(app: AppContext, req: FastifyRequest): Pick<RevisionScope, 'project' | 'revision'> {
  const { id, rev } = parse(scopeParams, req.params, 'params');
  const project = requireProject(app, id);
  return { project, revision: resolveRevision(app, project, rev) };
}

/** project + revision + indexed bundle; 409 when the revision has no completed analysis */
export function revisionScope(app: AppContext, req: FastifyRequest): RevisionScope {
  const { project, revision } = revisionFromParams(app, req);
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
