/** Helpers over the curated concept library (general knowledge, always labelled 'general'). */
import type { AnswerBlock, Concept, Depth, MasteryRecord } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import { lib } from './safe.js';
import { excerpt, general } from './util.js';

export function conceptName(id: string): string {
  return lib.concept(id)?.name ?? id.replace(/^concept:/, '').replace(/-/g, ' ');
}

/** Library text at a depth; when the depth is not meaningful, the nearest available depth plus the curated note. */
export function conceptDepthText(c: Concept, depth: Depth): { text: string | null; usedDepth: Depth | null; note: string | null } {
  const direct = c.depths[depth];
  if (direct) return { text: direct, usedDepth: depth, note: null };
  const note = c.depthNotes?.[depth] ?? null;
  for (let d = depth - 1; d >= 0; d--) {
    const t = c.depths[d as Depth];
    if (t) return { text: t, usedDepth: d as Depth, note };
  }
  for (let d = depth + 1; d <= 5; d++) {
    const t = c.depths[d as Depth];
    if (t) return { text: t, usedDepth: d as Depth, note };
  }
  return { text: null, usedDepth: null, note };
}

/**
 * Depth label for curated (general) text. "D1 Role in this project" would present library text as the
 * project's role, so general D1 text is labelled as the concept's typical role instead.
 */
export function generalDepthLabel(d: Depth): string {
  return d === 1 ? 'D1 Typical role (general, not specific to this project)' : DEPTH_LABELS[d];
}

/** One 'general' block with the library excerpt for a concept at a depth (plus a not-meaningful note). */
export function conceptBlocks(c: Concept, depth: Depth, maxChars = 700, lead?: string): AnswerBlock[] {
  const { text, usedDepth, note } = conceptDepthText(c, depth);
  const out: AnswerBlock[] = [];
  const head = lead ?? `**${c.name}**`;
  if (text && usedDepth != null) {
    const label = usedDepth === depth ? generalDepthLabel(depth) : `${generalDepthLabel(usedDepth)} (closest available level)`;
    out.push(general(`${head} — ${label}:\n\n${excerpt(text, maxChars)}`));
  } else {
    out.push(general(`${head}: ${c.summary}`));
  }
  if (note && usedDepth !== depth) out.push(general(`Why ${DEPTH_LABELS[depth]} is not covered for ${c.name}: ${note}`));
  return out;
}

const KNOWN_STATES = new Set<MasteryRecord['state']>(['demonstrated', 'practiced']);

/**
 * Prerequisite-ordered learning list: expands prerequisites (bounded depth, loop-safe), orders
 * prerequisites before dependents, and separates concepts the learner already demonstrated/practiced.
 */
export function prerequisiteOrder(
  seedIds: string[],
  mastery: MasteryRecord[],
  maxExpand = 2,
): { ordered: string[]; known: string[] } {
  const state = new Map(mastery.map((m) => [m.subjectId, m.state]));
  const visited = new Set<string>();
  const ordered: string[] = [];
  const visit = (id: string, depth: number, stack: Set<string>) => {
    if (visited.has(id) || stack.has(id)) return;
    stack.add(id);
    const c = lib.concept(id);
    if (c && depth < maxExpand) for (const p of c.prerequisites) visit(p, depth + 1, stack);
    stack.delete(id);
    if (!visited.has(id)) {
      visited.add(id);
      ordered.push(id);
    }
  };
  for (const id of seedIds) visit(id, 0, new Set());
  const known = ordered.filter((id) => KNOWN_STATES.has(state.get(id) as MasteryRecord['state']));
  return { ordered: ordered.filter((id) => !known.includes(id)), known };
}

/** Concepts (from a list) whose library category is math or statistics, plus their direct math prerequisites. */
export function mathConcepts(ids: string[]): Concept[] {
  const out = new Map<string, Concept>();
  const consider = (id: string) => {
    const c = lib.concept(id);
    if (c && (c.category === 'math' || c.category === 'statistics')) out.set(c.id, c);
  };
  for (const id of ids) {
    consider(id);
    for (const p of lib.concept(id)?.prerequisites ?? []) consider(p);
  }
  return [...out.values()];
}
