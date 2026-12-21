import type { AnalysisBundle, LearnerProfile, MasteryRecord } from '@codeatlas/shared';
import type { AiClient } from '../ai/index.js';
import type { BundleIndex } from '../analysis/query.js';

/** One version of a project as the learning and export code sees it, provided by the API layer. */
export interface KnowledgeContext {
  projectId: string;
  projectName: string;
  revisionId: string;
  bundle: AnalysisBundle;
  ix: BundleIndex;
  /** redacted file content for the revision, null when unavailable */
  getFileContent: (path: string) => string | null;
  profile: LearnerProfile;
  mastery: MasteryRecord[];
  /** null when AI may not be used for this project right now, or is not wanted by the caller */
  ai: AiClient | null;
}
