/**
 * Spaced review helpers for the Learn page's Review tab (BRD FR-14 P1). Pure, no React, unit-tested.
 * The server owns the schedule (server/src/learning/review.ts); this module only groups, labels and
 * picks checks for the client.
 */
import type { MasteryRecord, MasteryState, NavTarget, PracticeCheck } from '@codeatlas/shared';

/** Review intervals in days (mirrors the server ladder; used for the explanation text and check rotation). */
export const REVIEW_LADDER_DAYS = [1, 3, 7, 14, 30, 60] as const;
/** Snooze choices offered in the UI (the server accepts 1..60 whole days). */
export const SNOOZE_CHOICES = [1, 3, 7, 14] as const;

const DAY_MS = 86_400_000;
const REVIEWABLE: MasteryState[] = ['practiced', 'demonstrated', 'needs-review'];

/** Reserved learning-path id the server uses for the "N items due for review" recommendation target. */
export const REVIEW_PATH_ID = 'review';

/** True when a /learn?path= value is the reserved review link (real path ids look like "path:<goal>:<hash>"). */
export function isReviewLink(pathId: string | null | undefined): boolean {
  return pathId === REVIEW_PATH_ID;
}

export function isReviewTarget(t: NavTarget): boolean {
  return t.type === 'lesson' && isReviewLink(t.pathId);
}

/**
 * POST body of /api/projects/:id/progress/:subjectId/review (server route; not yet in the shared
 * contract, so the path is built here).
 */
export type ReviewActionBody = { action: 'snooze'; days: number } | { action: 'off' } | { action: 'on' };

export function reviewActionPath(projectId: string, subjectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/progress/${encodeURIComponent(subjectId)}/review`;
}

function dueMs(m: Pick<MasteryRecord, 'nextReviewAt'>): number | null {
  if (!m.nextReviewAt) return null;
  const t = Date.parse(m.nextReviewAt);
  return Number.isFinite(t) ? t : null;
}

export function isReviewable(state: MasteryState): boolean {
  return REVIEWABLE.includes(state);
}

export interface ReviewGroups {
  /** review date passed, oldest first */
  due: MasteryRecord[];
  /** scheduled for later, soonest first */
  upcoming: MasteryRecord[];
  /** practiced / demonstrated / needs-review with no review date (review turned off, or practiced before spaced review) */
  unscheduled: MasteryRecord[];
}

/**
 * Splits mastery records into due / upcoming / unscheduled. `serverDue` (ProgressResponse.dueForReview)
 * wins for the due list when present, so the client and server agree on what is due.
 */
export function groupReview(mastery: MasteryRecord[], serverDue: MasteryRecord[] | undefined, now: number = Date.now()): ReviewGroups {
  const byDate = (a: MasteryRecord, b: MasteryRecord) => (dueMs(a) ?? 0) - (dueMs(b) ?? 0) || a.subjectId.localeCompare(b.subjectId);
  const reviewable = mastery.filter((m) => isReviewable(m.state));
  const due = serverDue
    ? serverDue.slice()
    : reviewable.filter((m) => {
        const t = dueMs(m);
        return t !== null && t <= now;
      }).sort(byDate);
  const dueIds = new Set(due.map((m) => m.subjectId));
  const upcoming = reviewable.filter((m) => !dueIds.has(m.subjectId) && dueMs(m) !== null).sort(byDate);
  const unscheduled = reviewable
    .filter((m) => dueMs(m) === null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.subjectId.localeCompare(b.subjectId));
  return { due, upcoming, unscheduled };
}

function day(t: number): string {
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** "Due now", "Due since Mar 8, 2026", "In 3 days (Mar 13, 2026)", "Not scheduled". */
export function reviewWhenText(nextReviewAt: string | null | undefined, now: number = Date.now(), fmt: (t: number) => string = day): string {
  const t = dueMs({ nextReviewAt: nextReviewAt ?? null });
  if (t === null) return 'Not scheduled';
  const days = Math.round((t - now) / DAY_MS);
  if (t <= now) return days <= -1 ? `Due since ${fmt(t)}` : 'Due now';
  if (days <= 0) return `Later today (${fmt(t)})`;
  return `In ${days} day${days === 1 ? '' : 's'} (${fmt(t)})`;
}

/** "Every 3 days" style label for the current interval (null when none). */
export function intervalText(days: number | null | undefined): string | null {
  if (typeof days !== 'number' || !Number.isFinite(days) || days <= 0) return null;
  return `Interval ${days} day${days === 1 ? '' : 's'}`;
}

/**
 * The check a review runs for a subject: a deterministic check (graded automatically, so it moves
 * the schedule), rotating with the review step so successive reviews do not repeat one check.
 * Self-explanations are never picked (they do not count as a review). Null when none is available.
 */
export function pickReviewCheck(checks: PracticeCheck[], record: Pick<MasteryRecord, 'reviewIntervalDays' | 'subjectId'>): PracticeCheck | null {
  const usable = checks.filter((c) => c.evaluation === 'deterministic' && c.kind !== 'self-explain');
  if (!usable.length) return null;
  const sorted = usable.slice().sort((a, b) => a.id.localeCompare(b.id));
  const stepIdx = Math.max(0, REVIEW_LADDER_DAYS.findIndex((d) => d === record.reviewIntervalDays));
  return sorted[stepIdx % sorted.length];
}

export type ReviewOutcome = 'correct' | 'missed' | 'recorded' | 'skipped' | 'snoozed' | 'turned-off' | 'no-check';

export const OUTCOME_LABEL: Record<ReviewOutcome, string> = {
  correct: 'Correct',
  missed: 'Missed',
  recorded: 'Recorded (not graded)',
  skipped: 'Skipped',
  snoozed: 'Snoozed',
  'turned-off': 'Review turned off',
  'no-check': 'No check available',
};

export function outcomeOf(correct: boolean | null): ReviewOutcome {
  return correct === true ? 'correct' : correct === false ? 'missed' : 'recorded';
}

/** "2 correct, 1 missed, 1 skipped" (in a fixed order; empty outcomes are left out). */
export function sessionSummary(outcomes: ReviewOutcome[]): string {
  const order: ReviewOutcome[] = ['correct', 'missed', 'recorded', 'skipped', 'snoozed', 'turned-off', 'no-check'];
  const parts = order
    .map((o) => [o, outcomes.filter((x) => x === o).length] as const)
    .filter(([, n]) => n > 0)
    .map(([o, n]) => `${n} ${OUTCOME_LABEL[o].toLowerCase()}`);
  return parts.length ? parts.join(', ') : 'Nothing reviewed yet';
}
