/**
 * Builds the KnowledgeContext consumed by explain / ask / inspector / learning / export modules:
 * revision-scoped file access, learner profile, project mastery, AI client (only when every gate
 * passes) and a persistent explanation cache scoped to project + revision (+ mode).
 */
import type { Project } from '@codeatlas/shared';
import type { KnowledgeContext } from '../explain/types.js';
import type { RevisionRow } from '../db/index.js';
import type { IndexedBundle } from './bundles.js';
import type { AppContext } from './types.js';

export interface ContextOptions {
  /** resolve the AI client (default true). Read-only views that never call AI can pass false. */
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
  const access =
    opts.withAi === false
      ? { client: null, reason: 'AI not used for this view.', model: '' }
      : app.settings.aiForProject(project);
  // cache namespace includes the mode so offline answers are not served as AI answers (and vice versa)
  const ns = access.client ? `ai:${access.model}|` : 'offline|';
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
    ai: access.client,
    aiBlockReason: access.client ? null : access.reason,
    cache: {
      get: (key: string) => {
        try {
          return repos.workspace.cacheGet(project.id, revision.id, ns + key);
        } catch {
          return undefined;
        }
      },
      set: (key: string, value: unknown) => {
        try {
          repos.workspace.cacheSet(project.id, revision.id, ns + key, value);
        } catch {
          /* cache is best effort */
        }
      },
    },
  };
}
