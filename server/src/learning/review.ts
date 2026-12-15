/**
 * Spaced review (BRD FR-14 P1: optional spaced review of personal knowledge gaps).
 *
 * Schedule rules (pure; applied by nextMastery after every mastery transition):
 *  - A correct deterministic answer on a subject that is not scheduled yet schedules it
 *    (interval 1 day, nextReviewAt = now + 1 day).
 *  - A correct deterministic answer while the subject is DUE is a successful review: the interval
 *    grows along the ladder 1 -> 3 -> 7 -> 14 -> 30 -> 60 days (capped at 60) and
 *    nextReviewAt = now + interval.
 *  - A correct answer BEFORE the due date (e.g. a second check in the same sitting) leaves the
 *    schedule unchanged, so cramming never stretches the interval.
 *  - A miss on a practiced / demonstrated / needs-review (or already scheduled) subject resets the
 *    interval to 1 day (nextReviewAt = now + 1 day). The mastery state follows the existing rules
 *    (a miss after demonstrated -> needs-review); a miss on an unscheduled, never-practiced subject
 *    schedules nothing.
 *  - Rubric / AI-graded attempts and ungraded answers never change the schedule.
 *  - Reset clears the schedule (and a "review off" choice); a correction to a state below practiced
 *    clears the schedule; other events keep it.
 *  - "Review off" (user choice, server-side flag) keeps the subject unscheduled until turned on.
 *
 * Items are due when nextReviewAt has passed and the state is practiced, demonstrated or
 * needs-review (a missed review stays a personal knowledge gap until answered correctly).
 */
import type { MasteryRecord, MasteryState } from '@codeatlas/shared';
import type { MasteryEvent, StoredMasteryRecord } from './types.js';

/** Review interval ladder in days: each successful review moves one step up (capped at the last). */
export const REVIEW_LADDER_DAYS: readonly number[] = [1, 3, 7, 14, 30, 60];
/** Longest snooze a user may ask for, in days. */
export const MAX_SNOOZE_DAYS = 60;
const DAY_MS = 86_400_000;

/** States that take part in spaced review. */
export const REVIEWABLE_STATES: readonly MasteryState[] = ['practiced', 'demonstrated', 'needs-review'];

type ScheduleFields = Pick<StoredMasteryRecord, 'state' | 'nextReviewAt' | 'reviewIntervalDays' | 'reviewOff'>;

function reviewable(state: MasteryState): boolean {
  return REVIEWABLE_STATES.includes(state);
}

/** Next ladder interval after `current` days (null / unknown -> the first step). */
export function nextIntervalDays(current: number | null | undefined): number {
  const ladder = REVIEW_LADDER_DAYS;
  if (typeof current !== 'number' || !Number.isFinite(current) || current <= 0) return ladder[0];
  return ladder.find((d) => d > current) ?? ladder[ladder.length - 1];
}

/** Due time in ms, or null when not scheduled (or the stored value is not a valid date). */
export function dueTime(rec: Pick<MasteryRecord, 'nextReviewAt'> | null | undefined): number | null {
  const at = rec?.nextReviewAt;
  if (typeof at !== 'string' || !at) return null;
  const t = Date.parse(at);
  return Number.isFinite(t) ? t : null;
}

export function isScheduled(rec: Pick<MasteryRecord, 'nextReviewAt'> | null | undefined): boolean {
  return dueTime(rec) !== null;
}

/** True when the subject takes part in review and its review date has passed. */
export function isDue(rec: Pick<MasteryRecord, 'state' | 'nextReviewAt'>, now: number = Date.now()): boolean {
  const t = dueTime(rec);
  return t !== null && t <= now && reviewable(rec.state);
}

/** Due items, oldest due date first (ties by subject id, so the order is stable). */
export function dueForReview<T extends MasteryRecord>(records: T[], now: number = Date.now()): T[] {
  return records
    .filter((r) => isDue(r, now))
    .sort((a, b) => (dueTime(a) ?? 0) - (dueTime(b) ?? 0) || a.subjectId.localeCompare(b.subjectId));
}

function at(now: Date, days: number): string {
  return new Date(now.getTime() + days * DAY_MS).toISOString();
}

function scheduled<T extends ScheduleFields>(rec: T, intervalDays: number, now: Date): T {
  return { ...rec, reviewIntervalDays: intervalDays, nextReviewAt: at(now, intervalDays) };
}

function cleared<T extends ScheduleFields>(rec: T): T {
  return { ...rec, nextReviewAt: null, reviewIntervalDays: null };
}

/**
 * Applies the review schedule to the record a mastery event produced.
 * `prev` is the record before the event (null for a new subject), `next` the record after it.
 */
export function applyReviewSchedule(
  prev: (MasteryRecord & { reviewOff?: boolean }) | null,
  next: StoredMasteryRecord,
  event: MasteryEvent,
  now: Date = new Date(),
): StoredMasteryRecord {
  switch (event.type) {
    case 'reset': {
      const { reviewOff: _off, ...rest } = next;
      return cleared(rest);
    }
    case 'correct':
      return reviewable(next.state) ? next : cleared(next);
    case 'attempt': {
      if (event.evaluation !== 'deterministic' || event.correct === null) return next;
      if (next.reviewOff) return cleared(next);
      const prevDue = dueTime(prev);
      if (event.correct) {
        if (!reviewable(next.state)) return next;
        if (prevDue === null) return scheduled(next, REVIEW_LADDER_DAYS[0], now);
        if (prevDue <= now.getTime()) return scheduled(next, nextIntervalDays(prev?.reviewIntervalDays), now);
        return next; // answered before the review date: the schedule stays as it is
      }
      const wasInReview = prevDue !== null || reviewable(prev?.state ?? 'not-explored');
      return wasInReview ? scheduled(next, REVIEW_LADDER_DAYS[0], now) : next;
    }
    default:
      return next;
  }
}

export type ReviewAction = { action: 'snooze'; days: number } | { action: 'off' } | { action: 'on' };

export type ReviewActionResult =
  | { ok: true; record: StoredMasteryRecord }
  | { ok: false; code: 'not_reviewable' | 'not_scheduled' | 'invalid_days'; message: string; recovery: string };

/**
 * User review choices for one subject (never touches state, basis or evidence):
 *  - snooze: moves the review date `days` later (from the later of now and the current date);
 *  - off:    unschedules the subject and keeps it unscheduled after future answers;
 *  - on:     schedules a practiced / demonstrated / needs-review subject; due now so it can be
 *            reviewed right away (keeps its current interval, or starts at 1 day).
 */
export function applyReviewAction(rec: StoredMasteryRecord, a: ReviewAction, now: Date = new Date()): ReviewActionResult {
  if (a.action === 'off') {
    return { ok: true, record: { ...cleared(rec), reviewOff: true } };
  }
  if (!reviewable(rec.state)) {
    return {
      ok: false,
      code: 'not_reviewable',
      message: 'Only practiced, demonstrated or needs-review subjects are scheduled for review.',
      recovery: 'Answer a practice check on it correctly first.',
    };
  }
  if (a.action === 'on') {
    const { reviewOff: _off, ...rest } = rec;
    if (isScheduled(rest)) return { ok: true, record: rest };
    const interval = typeof rest.reviewIntervalDays === 'number' && rest.reviewIntervalDays > 0 ? rest.reviewIntervalDays : REVIEW_LADDER_DAYS[0];
    return { ok: true, record: { ...rest, reviewIntervalDays: interval, nextReviewAt: now.toISOString() } };
  }
  if (!Number.isInteger(a.days) || a.days < 1 || a.days > MAX_SNOOZE_DAYS) {
    return { ok: false, code: 'invalid_days', message: `Snooze for 1 to ${MAX_SNOOZE_DAYS} whole days.`, recovery: 'Pick a shorter snooze.' };
  }
  const due = dueTime(rec);
  if (rec.reviewOff || due === null) {
    return {
      ok: false,
      code: 'not_scheduled',
      message: 'This subject is not scheduled for review, so there is nothing to snooze.',
      recovery: 'Turn review on for it first.',
    };
  }
  const from = new Date(Math.max(now.getTime(), due));
  return { ok: true, record: { ...rec, nextReviewAt: at(from, a.days) } };
}

/** Human "next review" phrase for bases and recommendations ("in 3 days (2026-12-17)"). */
export function reviewWhen(rec: Pick<MasteryRecord, 'nextReviewAt'>, now: number = Date.now()): string {
  const t = dueTime(rec);
  if (t === null) return 'not scheduled';
  const day = new Date(t).toISOString().slice(0, 10);
  const days = Math.round((t - now) / DAY_MS);
  if (t <= now) return days <= -1 ? `due since ${day}` : 'due now';
  return days <= 0 ? `later today (${day})` : `in ${days} day${days === 1 ? '' : 's'} (${day})`;
}
