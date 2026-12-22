/** What every request about a project works from: its proven facts, the text of its files and the language of the reader. */
import type { AnalysisBundle, UiLanguage } from '@codeatlas/shared';
import type { RevisionScope } from '../routes/helpers.js';
import type { AppContext } from '../services/types.js';
import { ProjectSource } from './source.js';
import { wantedLength, type Length } from './text.js';

export interface AiContext {
  scope: RevisionScope;
  insight: NonNullable<AnalysisBundle['insight']>;
  source: ProjectSource;
  language: UiLanguage;
}

/** null when the stored result comes from an older CodeAtlas: the project is read again before AI writes about it */
export function aiContext(app: AppContext, scope: RevisionScope): AiContext | null {
  const insight = scope.entry.bundle.insight;
  if (!insight) return null;
  const { project, revision, entry } = scope;
  const source = new ProjectSource(entry.bundle, (path) => app.repos.projects.getFileContent(project.id, revision.id, path));
  return { scope, insight, source, language: app.repos.learning.getProfile().language };
}

/** "at most 140 characters" in the instructions */
export function atMost(ctx: AiContext, length: Length): string {
  return `at most ${wantedLength(length, ctx.language)} characters`;
}
