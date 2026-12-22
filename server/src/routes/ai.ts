/** Whether AI can be used for a project, and deleting the texts it wrote. Texts are written on request, in ./ask.ts. */
import type { FastifyInstance } from 'fastify';
import type { AiStateResponse, DeleteResponse } from '@codeatlas/shared';
import type { AppContext } from '../services/types.js';
import { projectFromParams, revisionFromParams } from './helpers.js';

export function registerAiRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/projects/:id/revisions/:rev/ai', async (req): Promise<AiStateResponse> => {
    const { project } = revisionFromParams(ctx, req);
    return { access: ctx.settings.access(project), texts: ctx.repos.ai.countTexts(project.id) };
  });

  app.delete('/api/projects/:id/ai', async (req): Promise<DeleteResponse> => {
    const project = projectFromParams(ctx, req);
    const texts = ctx.repos.ai.deleteContent(project.id);
    ctx.repos.db.checkpoint();
    return {
      deleted: true,
      removed: [texts === 1 ? '1 text written by AI' : `${texts} texts written by AI`],
      limitations: ['What was sent to Anthropic to write them cannot be taken back; Anthropic decides how long it keeps it.'],
    };
  });
}
