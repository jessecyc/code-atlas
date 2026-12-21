/**
 * Which of the three text levels an explanation is written for. The profile and the API still speak of depths 0 to 5;
 * a level covers two of them. Precedence: what was asked for > idea > project > field of knowledge > general choice.
 */
import type { Depth, ExplainVariant, LearnerProfile, TextLevel } from '@codeatlas/shared';
import { levelOfDepth } from '@codeatlas/shared';
import { getConcept } from '../knowledge/index.js';

type DepthDecision = 'concept-override' | 'project-override' | 'domain-override' | 'global';

interface Reader {
  profile: LearnerProfile;
  projectId: string;
}

export function effectiveDepth({ profile, projectId }: Reader, conceptId: string | null): { depth: Depth; decidedBy: DepthDecision } {
  const category = conceptId ? getConcept(conceptId)?.category : undefined;
  const choices: [DepthDecision, Depth | undefined][] = [
    ['concept-override', conceptId ? profile.conceptDepth[conceptId] : undefined],
    ['project-override', profile.projectDepth[projectId]],
    ['domain-override', category && profile.domainDepth[category]],
  ];
  const chosen = choices.find(([, depth]) => depth !== undefined);
  return chosen ? { depth: chosen[1]!, decidedBy: chosen[0] } : { depth: profile.globalDepth, decidedBy: 'global' };
}

const LEVELS: TextLevel[] = ['plain', 'works', 'deep'];

/** "Simpler" and "deeper" are one level down and up, as far as there is one. */
export function requestedLevel(reader: Reader, asked: { depth?: Depth; variant?: ExplainVariant }, conceptId: string | null): TextLevel {
  const level = LEVELS.indexOf(levelOfDepth(asked.depth ?? effectiveDepth(reader, conceptId).depth));
  const step = asked.variant === 'simpler' ? -1 : asked.variant === 'deeper' ? 1 : 0;
  return LEVELS[Math.min(LEVELS.length - 1, Math.max(0, level + step))];
}
