/**
 * Server-internal learning types. Re-exported from ./index.ts (public module surface).
 */
import type { MasteryRecord, PracticeCheck, SourceRef } from '@codeatlas/shared';

/** Server-side check including its answer key. Never sent to the client (see toPublicCheck). */
export interface InternalCheck extends PracticeCheck {
  answer: {
    optionIndex?: number;
    order?: string[];
    /** acceptable locate-code regions */
    regions?: { path: string; startLine: number; endLine: number }[];
  };
  /** explanation shown after attempt */
  explanation: string;
  /** feedback per wrong option index (misconception corrections) */
  optionFeedback?: Record<number, string>;
  evidence: SourceRef[];
  /** subject id used for mastery: concept id or "project:<projectId>:<nodeId|flowId>" */
  subjectId: string;
  /** grading helpers that never leave the server */
  extra?: {
    /** locate-code: where to look, without revealing the line (used on a wrong file) */
    locateHint?: string;
    /** evidence that may be shown after an incorrect attempt without giving the answer away */
    evidenceOnIncorrect?: SourceRef[];
  };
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
  /** best self-explanation score (rubric self-assessed or AI-graded, 0..1) in the window */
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
      /** optional 0..1 score (rubric / AI-graded attempts); a low score never lifts the state */
      score?: number | null;
      /** the check answered; distinct checks are what count toward "demonstrated" */
      checkId?: string;
    }
  | { type: 'reset' }
  | { type: 'correct'; state: MasteryRecord['state']; note?: string }
  | { type: 'revision-changed'; reason: string };
