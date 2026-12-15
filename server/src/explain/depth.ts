/**
 * Explanation depth (FR-10, FR-12): independent of architecture level.
 * Effective default: concept override > project override > domain override (concept category) > global.
 * A per-request depth (or a simpler/deeper variant) always wins over these defaults.
 */
import type { Depth, ExplainVariant } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import { lib } from './safe.js';

export type DepthDecision = 'concept-override' | 'project-override' | 'domain-override' | 'global';

export function clampDepth(n: number | null | undefined, fallback: Depth = 1): Depth {
  if (n == null || !Number.isFinite(n)) return fallback;
  return Math.min(5, Math.max(0, Math.round(n))) as Depth;
}

export function computeEffectiveDepth(
  ctx: Pick<KnowledgeContext, 'profile' | 'projectId'>,
  conceptId: string | null,
): { depth: Depth; decidedBy: DepthDecision } {
  const p = ctx.profile;
  if (conceptId && p.conceptDepth && p.conceptDepth[conceptId] != null) {
    return { depth: clampDepth(p.conceptDepth[conceptId]), decidedBy: 'concept-override' };
  }
  if (p.projectDepth && p.projectDepth[ctx.projectId] != null) {
    return { depth: clampDepth(p.projectDepth[ctx.projectId]), decidedBy: 'project-override' };
  }
  if (conceptId && p.domainDepth) {
    const c = lib.concept(conceptId);
    const d = c ? p.domainDepth[c.category] : undefined;
    if (d != null) return { depth: clampDepth(d), decidedBy: 'domain-override' };
  }
  return { depth: clampDepth(p.globalDepth, 1), decidedBy: 'global' };
}

/** Apply a variant's depth shift to a base depth. */
export function applyVariant(depth: Depth, variant: ExplainVariant): Depth {
  if (variant === 'simpler') return clampDepth(depth - 1);
  if (variant === 'deeper') return clampDepth(depth + 1);
  return depth;
}

export function depthLabel(d: Depth): string {
  return DEPTH_LABELS[d];
}

export const DEPTH_OBJECTIVE: Record<Depth, string> = {
  0: 'plain-language intuition for someone with no relevant experience: a relatable role, no jargon',
  1: 'its role in this project and how it fits into features',
  2: 'practical implementation: files, APIs, configuration, data types and code behaviour',
  3: 'mechanism: internal steps, state, control flow, branches and error handling',
  4: 'foundations: the underlying concepts, prerequisites, algorithms and theory',
  5: 'expert trade-offs: constraints, failure modes, alternatives and impact of change, with evidence',
};
