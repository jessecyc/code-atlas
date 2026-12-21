/**
 * Builds the KnowledgeContext of the learning and export modules: file access for one version, the learner's profile and
 * progress, and the AI client when AI may be used. Explanations and questions have their own path (see src/explain).
 */
import type { Project } from '@codeatlas/shared';
import type { KnowledgeContext } from '../explain/types.js';
import type { RevisionRow } from '../db/index.js';
import type { IndexedBundle } from './bundles.js';
import type { AppContext } from './types.js';

export interface ContextOptions {
  /** resolve the AI client (default true); views that never ask AI pass false */
  withAi?: boolean;
}

export function buildKnowledgeContext(
  app: AppContext,
  project: Project,
  revision: RevisionRow,
  entry: IndexedBundle,
  opts: ContextOptions = {},
): KnowledgeContext {
  const { repos } = app;
  const fileCache = new Map<string, string | null>();
  return {
    projectId: project.id,
    projectName: project.name,
    revisionId: revision.id,
    bundle: entry.bundle,
    ix: entry.ix,
    getFileContent: (p: string) => {
      if (fileCache.has(p)) return fileCache.get(p) ?? null;
      const c = repos.projects.getFileContent(project.id, revision.id, p);
      if (fileCache.size < 256) fileCache.set(p, c);
      return c;
    },
    profile: repos.learning.getProfile(),
    mastery: repos.learning.masteryForProject(project.id),
    ai: opts.withAi === false ? null : app.settings.aiForProject(project).client,
  };
}
