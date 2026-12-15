/**
 * Learning paths (FR-13), practice checks and grading (FR-14), mastery state machine (FR-12/AC-09),
 * recommendations and revision review flags (FR-17).
 * Checks are generated deterministically from the analysis bundle; answers never leave the server.
 *
 * Module layout:
 *   types.ts      InternalCheck, MasteryEvent
 *   util.ts       hashing / seeded shuffle / bundle lookups / subject ids / markdown safety
 *   checks.ts     generateChecks, toPublicCheck
 *   grading.ts    gradeAttempt, attemptEvent
 *   mastery.ts    nextMastery, reviewFlagsForDiff, summarizeMastery
 *   review.ts     spaced review schedule (applied by nextMastery), due items, snooze/off/on
 *   paths.ts      generatePath (all six goals)
 *   recommend.ts  recommend
 */
export type { InternalCheck, MasteryEvent, MasteryEvidence, StoredMasteryRecord } from './types.js';
export { generateChecks, toPublicCheck } from './checks.js';
export { gradeAttempt, attemptEvent, LOCATE_TOLERANCE_LINES, RUBRIC_UNCERTAINTY, AI_UNCERTAINTY } from './grading.js';
export { nextMastery, reviewFlagsForDiff, summarizeMastery } from './mastery.js';
export {
  applyReviewAction,
  applyReviewSchedule,
  dueForReview,
  isDue,
  nextIntervalDays,
  reviewWhen,
  MAX_SNOOZE_DAYS,
  REVIEW_LADDER_DAYS,
  type ReviewAction,
  type ReviewActionResult,
} from './review.js';
export { generatePath } from './paths.js';
export { recommend } from './recommend.js';
export { projectSubjectId, parseSubjectId, resolveSubject } from './util.js';
