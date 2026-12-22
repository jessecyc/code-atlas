/** Routes of the plain-facts screens (shared/src/insight.ts). Read-only; each screen has its own module in ../insight. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { BlueprintFileResponse, BlueprintResponse, DoorsResponse, FactsResponse, FeatureResponse, HomeResponse, ReadingResponse } from '@codeatlas/shared';
import { blueprintFileResponse, blueprintResponse, featureResponse } from '../insight/blueprint/index.js';
import { doorsResponse } from '../insight/doors.js';
import { homeResponse } from '../insight/home.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, parse } from './errors.js';
import { revisionScope, type RevisionScope } from './helpers.js';
import { entityId } from './schemas.js';

const P = '/api/projects/:id/revisions/:rev';

export function registerInsightRoutes(app: FastifyInstance, ctx: AppContext): void {
  const reader = (scope: RevisionScope) => (path: string) => ctx.repos.projects.getFileContent(scope.project.id, scope.revision.id, path);

  app.get(`${P}/blueprint`, async (req): Promise<BlueprintResponse> => {
    const scope = revisionScope(ctx, req);
    return blueprintResponse(scope, reader(scope));
  });

  app.get(`${P}/blueprint/file`, async (req): Promise<BlueprintFileResponse> => {
    const { path } = parse(z.object({ path: z.string().min(1).max(2000) }), req.query ?? {}, 'query');
    const scope = revisionScope(ctx, req);
    const res = blueprintFileResponse(scope, reader(scope), path);
    if (!res) throw new ApiHttpError(404, 'file_not_found', 'This file is not part of the app in this version of the project.', 'It may have been renamed or removed. Open Files to see the current ones.');
    return res;
  });

  app.get(`${P}/blueprint/feature`, async (req): Promise<FeatureResponse> => {
    const { id, version } = parse(z.object({ id: entityId, version: z.coerce.number().int().min(0).max(1).default(0) }), req.query ?? {}, 'query');
    const scope = revisionScope(ctx, req);
    const res = featureResponse(scope, reader(scope), id, version);
    if (!res) throw new ApiHttpError(404, 'feature_not_found', 'This feature is not in this version of the project.', 'It may have been renamed or removed. Open Features to see the current ones.');
    return res;
  });

  app.get(`${P}/home`, async (req): Promise<HomeResponse> => homeResponse(ctx, revisionScope(ctx, req)));

  app.get(`${P}/doors`, async (req): Promise<DoorsResponse> => doorsResponse(revisionScope(ctx, req)));

  app.get(`${P}/facts`, async (req): Promise<FactsResponse> => {
    const scope = revisionScope(ctx, req);
    const insight = scope.entry.bundle.insight;
    return { revisionId: scope.revision.id, state: insight ? 'ready' : 'needs-update', facts: insight?.facts ?? null };
  });

  app.get(`${P}/reading`, async (req): Promise<ReadingResponse> => {
    const scope = revisionScope(ctx, req);
    const insight = scope.entry.bundle.insight;
    return { revisionId: scope.revision.id, state: insight ? 'ready' : 'needs-update', reading: insight?.reading ?? null, files: insight?.files ?? [] };
  });
}
