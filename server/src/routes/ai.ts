/** Routes of AI-written text (shared/src/insight.ts, "AI-written text"). */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AiGenerateResponse, AiStateResponse, DeleteResponse } from '@codeatlas/shared';
import { mayAskFor } from '../ai/access.js';
import { aiRunner, ensureEssentials, startAiRunner } from '../ai/runs.js';
import { slotContext, subjectExists } from '../ai/slots/index.js';
import { aiState, type Subject } from '../ai/state.js';
import { publicRun, type AiRunRow } from '../db/index.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, parse } from './errors.js';
import { projectFromParams, revisionScope } from './helpers.js';
import { entityId, idParam } from './schemas.js';

const P = '/api/projects/:id/revisions/:rev/ai';

/** asks about one part or door that may not have a text yet, so that its button can show what it costs */
const stateQuery = z.object({ part: entityId.optional(), door: entityId.optional() });

const generateBody = z.object({
  items: z
    .array(z.object({ slot: z.enum(['project', 'part', 'door']), subjectId: z.string().max(2000) }))
    .min(1)
    .max(50),
  rewrite: z.boolean().optional(),
});

const runParam = z.object({ runId: idParam });

const answer = (run: AiRunRow | null): AiGenerateResponse => ({ run: run && publicRun(run) });

export function registerAiRoutes(app: FastifyInstance, ctx: AppContext): void {
  startAiRunner(ctx);

  app.get(P, async (req): Promise<AiStateResponse> => {
    const scope = revisionScope(ctx, req);
    const { part, door } = parse(stateQuery, req.query ?? {}, 'query');
    const alsoAbout: Subject[] = [...(part ? [{ slot: 'part' as const, subjectId: part }] : []), ...(door ? [{ slot: 'door' as const, subjectId: door }] : [])];
    return aiState(ctx, scope, alsoAbout);
  });

  app.post(`${P}/generate`, async (req, reply): Promise<AiGenerateResponse> => {
    const scope = revisionScope(ctx, req);
    const { items, rewrite } = parse(generateBody, req.body ?? {});
    const slots = slotContext(ctx, scope);
    if (!slots) throw new ApiHttpError(409, 'needs_update', 'This project has to be read again first.', 'Open the project; CodeAtlas reads it again by itself.');
    if (!items.every((i) => subjectExists(slots, i.slot, i.subjectId))) {
      throw new ApiHttpError(404, 'subject_not_found', 'This is not in this version of the project.', 'It may have been renamed or removed. Open the newest version.');
    }
    const runner = aiRunner(ctx);
    const access = runner.accessFor(scope, items);
    if (!mayAskFor(access, 'user')) throw new ApiHttpError(409, 'ai_locked', access.message, undefined, access);
    const run = runner.request(scope, items, 'user', rewrite);
    return reply.status(run ? 202 : 200).send(answer(run));
  });

  app.post('/api/projects/:id/ai/ensure', async (req): Promise<AiGenerateResponse> => {
    const project = projectFromParams(ctx, req);
    await ensureEssentials(ctx, project.id, 'opened');
    return answer(aiRunner(ctx).activeRun(project.id));
  });

  app.post('/api/projects/:id/ai/runs/:runId/cancel', async (req): Promise<AiGenerateResponse> => {
    const project = projectFromParams(ctx, req);
    const { runId } = parse(runParam, { runId: (req.params as { runId?: string }).runId }, 'params');
    const run = aiRunner(ctx).cancel(project.id, runId);
    if (!run) throw new ApiHttpError(404, 'run_not_found', 'This is no longer being written.', 'Reload the page to see what is there.');
    return answer(run);
  });

  app.delete('/api/projects/:id/ai', async (req): Promise<DeleteResponse> => {
    const project = projectFromParams(ctx, req);
    const texts = aiRunner(ctx).deleteTexts(project.id);
    ctx.repos.db.checkpoint();
    return {
      deleted: true,
      removed: [texts === 1 ? '1 text written by AI' : `${texts} texts written by AI`],
      limitations: ['What was sent to Anthropic to write them cannot be taken back; Anthropic decides how long it keeps it.'],
    };
  });
}
