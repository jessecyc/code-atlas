/** Registers every API route of shared/src/api.ts. */
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../services/types.js';
import { registerAiRoutes } from './ai.js';
import { registerAnalysisRoutes } from './analysis.js';
import { registerAskRoutes } from './ask.js';
import { registerGitHubRoutes } from './github.js';
import { registerInsightRoutes } from './insight.js';
import { registerMetaRoutes } from './meta.js';
import { registerProjectRoutes } from './projects.js';

export function registerRoutes(app: FastifyInstance, ctx: AppContext): void {
  registerMetaRoutes(app, ctx);
  registerProjectRoutes(app, ctx);
  registerGitHubRoutes(app, ctx);
  registerAnalysisRoutes(app, ctx);
  registerInsightRoutes(app, ctx);
  registerAiRoutes(app, ctx);
  registerAskRoutes(app, ctx);
}

