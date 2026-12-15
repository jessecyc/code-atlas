import type { AnalysisBundle, LearnerProfile, MasteryRecord } from '@codeatlas/shared';
import type { AiClient } from '../ai/index.js';
import type { BundleIndex } from '../analysis/query.js';

/** Everything explanation / Q&A / inspector / learning code needs, provided by the API layer. */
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
  /** null when AI is disabled/unconfigured/not consented (offline mode) */
  ai: AiClient | null;
  /** why AI is not used, for the honest mode note */
  aiBlockReason: string | null;
  /** explanation cache (project/revision/subject/depth/variant/language scoped) */
  cache: {
    get: (key: string) => unknown | undefined;
    set: (key: string, value: unknown) => void;
  };
}
