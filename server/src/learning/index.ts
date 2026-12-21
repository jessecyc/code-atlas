/**
 * Learning without guesses: the guided tour (facts and the author's words), the library's questions about the ideas a
 * project provably uses, feedback on an idea explained in one's own words (AI only), what the reader has done with each
 * idea, and when an idea comes back for a short review.
 *
 * Module layout:
 *   tour.ts       the seven stops of the guided tour
 *   questions.ts  the library's questions of an idea, and how a picked answer is judged
 *   feedback.ts   AI feedback on own words (409 ai_locked without AI)
 *   mastery.ts    what the reader has done with an idea (nextMastery), review flags after a new version
 *   review.ts     when an idea comes back, snooze, off and on
 *   util.ts       helpers shared with the report
 */
export type { InternalCheck, MasteryEvent, MasteryEvidence, StoredMasteryRecord } from './types.js';
export { TOUR_STOP_IDS, tourStops } from './tour.js';
export { findQuestion, gradeOption, ideaQuestions, publicQuestions, toPublicCheck, AI_UNCERTAINTY } from './questions.js';
export { ownWordsFeedback, MIN_OWN_WORDS } from './feedback.js';
export { attemptEvent, nextMastery, reviewFlagsForDiff, summarizeMastery } from './mastery.js';
export { applyReviewAction, dueForReview, MAX_SNOOZE_DAYS, type ReviewAction } from './review.js';
export { parseSubjectId, projectSubjectId, resolveSubject } from './util.js';
