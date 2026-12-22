/**
 * Which of the three text levels an explanation is written for. The profile and the API still speak of depths 0 to 5;
 * a level covers two of them. Precedence: what was asked for > project > general choice.
 */
import type { Depth, ExplainVariant, LearnerProfile, TextLevel } from '@codeatlas/shared';
import { levelOfDepth } from '@codeatlas/shared';

interface Reader {
  profile: LearnerProfile;
  projectId: string;
}

const LEVELS: TextLevel[] = ['plain', 'works', 'deep'];

/** "Simpler" and "deeper" are one level down and up, as far as there is one. */
export function requestedLevel({ profile, projectId }: Reader, asked: { depth?: Depth; variant?: ExplainVariant }): TextLevel {
  const level = LEVELS.indexOf(levelOfDepth(asked.depth ?? profile.projectDepth[projectId] ?? profile.globalDepth));
  const step = asked.variant === 'simpler' ? -1 : asked.variant === 'deeper' ? 1 : 0;
  return LEVELS[Math.min(LEVELS.length - 1, Math.max(0, level + step))];
}
