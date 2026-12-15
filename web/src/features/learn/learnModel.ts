/**
 * Pure helpers for the learning workspace (BRD FR-13/FR-14). No React, unit-tested.
 */
import type { LearningPath, LearningPathsResponse, Lesson, LessonProgress, MasteryState, NavTarget } from '@codeatlas/shared';

/**
 * Insert (or replace) a just-created path in the cached paths list, so navigating to it does not
 * briefly show "this learning path no longer exists" while the list refetches. Undefined stays
 * undefined (the list query then shows its own loading state).
 */
export function upsertPath(data: LearningPathsResponse | undefined, path: LearningPath): LearningPathsResponse | undefined {
  if (!data) return data;
  const rest = data.paths.filter((p) => p.id !== path.id);
  return { ...data, paths: [path, ...rest] };
}

/** Rank used for correction options (mirrors the server state machine). */
const STATE_RANK: Record<MasteryState, number> = {
  'not-explored': 0,
  explored: 1,
  'self-reported': 2,
  'needs-review': 3,
  practiced: 4,
  demonstrated: 5,
};

/**
 * What a user correction may set (BRD FR-14 "allow user correction"): any lower state, self-reported,
 * explored or a review flag. "Practiced" and "demonstrated" come from check results only, so they
 * are offered only when the record is already at least that high (the server enforces the same rule).
 */
export function correctionOptions(current: MasteryState): { state: MasteryState; disabled: boolean; reason?: string }[] {
  const all: MasteryState[] = ['not-explored', 'explored', 'self-reported', 'practiced', 'demonstrated', 'needs-review'];
  return all.map((state) => {
    const evidenceOnly = (state === 'practiced' || state === 'demonstrated') && STATE_RANK[state] > STATE_RANK[current];
    return evidenceOnly
      ? { state, disabled: true, reason: state === 'demonstrated' ? 'needs first-try correct answers on two different checks' : 'needs a correctly answered check' }
      : { state, disabled: false };
  });
}

/** Move an item from one index to another (returns a new array; out-of-range is a no-op). */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return list.slice();
  const out = list.slice();
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

export type LessonStatus = LessonProgress['status'];

export function lessonStatusMap(progress: LessonProgress[], pathId: string): Map<string, LessonStatus> {
  const m = new Map<string, LessonStatus>();
  for (const p of progress) if (p.pathId === pathId) m.set(p.lessonId, p.status);
  return m;
}

/** Lesson to resume: first in progress, else first not started (skipped/completed are passed over). */
export function resumeLesson(path: LearningPath, statuses: Map<string, LessonStatus>): Lesson | null {
  const inProgress = path.lessons.find((l) => statuses.get(l.id) === 'in-progress');
  if (inProgress) return inProgress;
  const fresh = path.lessons.find((l) => (statuses.get(l.id) ?? 'not-started') === 'not-started');
  return fresh ?? null;
}

export function pathCompletion(path: LearningPath, statuses: Map<string, LessonStatus>): { done: number; skipped: number; total: number } {
  let done = 0;
  let skipped = 0;
  for (const l of path.lessons) {
    const s = statuses.get(l.id);
    if (s === 'completed') done++;
    else if (s === 'skipped') skipped++;
  }
  return { done, skipped, total: path.lessons.length };
}

/**
 * Mastery subject id -> navigation target.
 *   concept:<slug>                       -> concept
 *   project:<projectId>:flow:<slug>      -> flow
 *   project:<projectId>:<nodeId>         -> node
 */
export function subjectTarget(subjectId: string, projectId: string): NavTarget | null {
  if (subjectId.startsWith('concept:')) return { type: 'concept', conceptId: subjectId };
  const prefix = `project:${projectId}:`;
  const rest = subjectId.startsWith(prefix) ? subjectId.slice(prefix.length) : subjectId.startsWith('project:') ? null : subjectId;
  if (!rest) return null;
  if (rest.startsWith('flow:')) return { type: 'flow', flowId: rest };
  if (rest.startsWith('concept:')) return { type: 'concept', conceptId: rest };
  return { type: 'node', nodeId: rest };
}

/** Readable fallback label for an id ("concept:rest-api" -> "Rest api", "comp:server/routes" -> "server/routes"). */
export function humanizeId(id: string): string {
  const bare = id.replace(/^project:[^:]+:/, '');
  if (bare.startsWith('concept:')) {
    const slug = bare.slice('concept:'.length).replace(/-/g, ' ');
    return slug.charAt(0).toUpperCase() + slug.slice(1);
  }
  return bare.replace(/^[a-z-]+:/, '');
}
