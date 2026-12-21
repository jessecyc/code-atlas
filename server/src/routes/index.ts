/** Registers every API route of shared/src/api.ts. */
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../services/types.js';
import { registerAiRoutes } from './ai.js';
import { registerAnalysisRoutes } from './analysis.js';
import { registerGitHubRoutes } from './github.js';
import { registerInsightRoutes } from './insight.js';
import { registerKnowledgeRoutes } from './knowledge.js';
import { registerLearningRoutes } from './learning.js';
import { registerMetaRoutes } from './meta.js';
import { registerProjectRoutes } from './projects.js';
import { registerWorkspaceRoutes } from './workspace.js';

export function registerRoutes(app: FastifyInstance, ctx: AppContext): void {
  registerMetaRoutes(app, ctx);
  registerProjectRoutes(app, ctx);
  registerGitHubRoutes(app, ctx);
  registerAnalysisRoutes(app, ctx);
  registerInsightRoutes(app, ctx);
  registerAiRoutes(app, ctx);
  registerKnowledgeRoutes(app, ctx);
  registerLearningRoutes(app, ctx);
  registerWorkspaceRoutes(app, ctx);
}

export { ApiHttpError } from './errors.js';
