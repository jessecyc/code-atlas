/** Routes of the plain-facts screens (shared/src/insight.ts). Read-only; each screen has its own module in ../insight. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DoorDetailResponse, DoorsResponse, FactsResponse, HomeResponse, MapBoxResponse, QuickAnswersResponse, ReadingResponse } from '@codeatlas/shared';
import { doorDetailResponse, doorsResponse } from '../insight/doors.js';
import { homeResponse } from '../insight/home.js';
import { mapBoxResponse } from '../insight/map-box.js';
import { quickAnswersResponse } from '../insight/quick-answers.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, parse } from './errors.js';
import { revisionScope } from './helpers.js';
import { entityId } from './schemas.js';

const P = '/api/projects/:id/revisions/:rev';

export function registerInsightRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get(`${P}/home`, async (req): Promise<HomeResponse> => homeResponse(ctx, revisionScope(ctx, req)));

  app.get(`${P}/map/:boxId`, async (req): Promise<MapBoxResponse> => {
    const scope = revisionScope(ctx, req);
    const { boxId } = parse(z.object({ boxId: entityId }), { boxId: (req.params as { boxId?: string }).boxId }, 'params');
    const { folder } = parse(z.object({ folder: z.string().max(2000).optional() }), req.query ?? {}, 'query');
    const res = mapBoxResponse(scope, boxId, folder ?? null);
    if (!res) throw new ApiHttpError(404, 'part_not_found', 'This part is not in this version of the project.', 'It may have been renamed or removed. Open the map to see the current parts.');
    return res;
  });

  app.get(`${P}/doors`, async (req): Promise<DoorsResponse> => doorsResponse(revisionScope(ctx, req)));

  app.get(`${P}/doors/:doorId`, async (req): Promise<DoorDetailResponse> => {
    const scope = revisionScope(ctx, req);
    const { doorId } = parse(z.object({ doorId: entityId }), { doorId: (req.params as { doorId?: string }).doorId }, 'params');
    const { version } = parse(z.object({ version: z.coerce.number().int().min(0).max(20).optional() }), req.query ?? {}, 'query');
    const res = doorDetailResponse(scope, doorId, version ?? 0);
    if (!res) throw new ApiHttpError(404, 'door_not_found', 'This is not in this version of the project.', 'It may have been renamed or removed. Open "What it can do" to see the current list.');
    return res;
  });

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

  app.get(`${P}/quick-answers`, async (req): Promise<QuickAnswersResponse> => quickAnswersResponse(revisionScope(ctx, req)));
}
