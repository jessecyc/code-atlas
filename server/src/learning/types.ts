/**
 * Server-internal learning types. Re-exported from ./index.ts (public module surface).
 */
import type { MasteryRecord, PracticeCheck } from '@codeatlas/shared';

/** A question of the library with what never leaves the server: the right answer and why. */
export interface InternalCheck extends PracticeCheck {
  conceptId: string;
  answer: { optionIndex?: number; why?: string };
  /** progress is kept per idea */
  subjectId: string;
}

/**
 * Evidence kept with a mastery record (server-internal: stored with the record, stripped before a
 * record leaves the server). Covers the current evidence window only: the window restarts on reset,
 * on a new revision (project subjects), on a review flag and when the user lowers the state.
 */
export interface MasteryEvidence {
  /** deterministic checks answered correctly on the first try in the window (no earlier miss on that check) */
  firstTry: string[];
  /** deterministic checks answered correctly at least once in the window (any try) */
  correct: string[];
  /** deterministic checks answered incorrectly at least once in the window */
  missed: string[];
  /** best self-explanation score (AI feedback, 0..1) in the window */
  explainScore?: number;
}

/**
 * A mastery record as stored (the contract record plus internal evidence and the user's
 * "review off" choice; both are stripped before a record leaves the server).
 */
export type StoredMasteryRecord = MasteryRecord & { evidence?: MasteryEvidence; reviewOff?: boolean };

export type MasteryEvent =
  | { type: 'explored' }
  | { type: 'self-reported' }
  | {
      type: 'attempt';
      correct: boolean | null;
      evaluation: PracticeCheck['evaluation'];
      /** optional 0..1 score (AI feedback on own words); a low score never lifts the state */
      score?: number | null;
      /** the check answered; distinct checks are what count toward "demonstrated" */
      checkId?: string;
    }
  | { type: 'reset' }
  | { type: 'correct'; state: MasteryRecord['state']; note?: string }
  | { type: 'revision-changed'; reason: string };
