/**
 * Mastery state machine (FR-12, FR-14, AC-09) and revision review flags (FR-17).
 *
 * States: not-explored -> explored -> self-reported -> practiced -> demonstrated, plus needs-review.
 *  - 'explored' (opening content) only lifts not-explored; it NEVER yields practiced/demonstrated.
 *  - 'self-reported' lifts not-explored/explored only.
 *  - Evidence is counted per CHECK, not per answer, inside an evidence window (see MasteryEvidence):
 *      practiced    = at least one deterministic check answered correctly, or a self-explanation
 *                     (rubric / AI-graded) covering at least half of its rubric;
 *      demonstrated = at least two DIFFERENT deterministic checks answered correctly on the first try
 *                     (no earlier miss on that check in the window). Retrying a check, or getting it
 *                     right after a miss, counts as practice only.
 *  - An incorrect answer after demonstrated -> needs-review and a new window (recover with two
 *    different first-try correct checks: practiced, then demonstrated).
 *  - Rubric / AI-graded attempts can reach at most practiced and never clear needs-review.
 *  - revision-changed -> needs-review for project-specific subjects only; project evidence from an
 *    earlier revision stops counting once the user answers on a new revision.
 *  - User correction ('correct') may lower a state, set self-reported / explored / needs-review, but
 *    never grants practiced or demonstrated beyond what the recorded check results support. Lowering
 *    starts a new evidence window. The basis always says "Corrected by user".
 *  - counts (attempts/correct) are deterministic answers in the current window.
 */
import type { AnalysisBundle, Flow, MasteryRecord, MasteryState, RevisionDiff } from '@codeatlas/shared';
import type { MasteryEvent, MasteryEvidence, StoredMasteryRecord } from './types.js';
import { applyReviewSchedule } from './review.js';
import { nowIso, parseSubjectId } from './util.js';

const RANK: Record<MasteryState, number> = {
  'not-explored': 0,
  explored: 1,
  'self-reported': 2,
  'needs-review': 3,
  practiced: 4,
  demonstrated: 5,
};

const LABEL: Record<MasteryState, string> = {
  'not-explored': 'not explored',
  explored: 'explored',
  'self-reported': 'self-reported familiar',
  'needs-review': 'needs review',
  practiced: 'practiced',
  demonstrated: 'demonstrated',
};

/** Different checks answered correctly on the first try that "demonstrated" needs. */
export const DEMONSTRATE_MIN_CHECKS = 2;
/** Share of a self-explanation rubric that counts as practice. */
export const EXPLAIN_PRACTICE_SCORE = 0.5;
/** Placeholder for attempts recorded without a check id: they can never add up to two distinct checks. */
const UNKNOWN_CHECK = '(unidentified check)';
const LATEST = ' Latest: ';

/** Answer counts (used where per-check evidence is not available, e.g. an earlier revision). */
export function countsText(attempts: number, correct: number): string {
  if (attempts <= 0) return 'no checks answered yet';
  return `${correct} of ${attempts} submitted answer${attempts === 1 ? '' : 's'} correct`;
}

/** Per-check evidence in words ("2 different checks answered correctly (2 on the first try); 3 answers submitted"). */
export function checksText(ev: MasteryEvidence, attempts: number): string {
  const parts: string[] = [];
  if (attempts <= 0 && !ev.correct.length && !ev.missed.length) parts.push('no checks answered yet');
  else {
    const n = ev.correct.length;
    parts.push(`${n} different check${n === 1 ? '' : 's'} answered correctly${n ? ` (${ev.firstTry.length} on the first try)` : ''}`);
    const open = ev.missed.filter((id) => !ev.correct.includes(id)).length;
    if (open) parts.push(`${open} missed and not yet answered correctly`);
    parts.push(`${attempts} answer${attempts === 1 ? '' : 's'} submitted`);
  }
  if (typeof ev.explainScore === 'number') parts.push(`best self-explanation covered ${Math.round(ev.explainScore * 100)}% of its rubric`);
  return parts.join('; ');
}

function cap(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export function emptyEvidence(): MasteryEvidence {
  return { firstTry: [], correct: [], missed: [] };
}

function evidenceOf(rec: StoredMasteryRecord): MasteryEvidence {
  const e = rec.evidence;
  if (!e) return emptyEvidence();
  const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const out: MasteryEvidence = { firstTry: ids(e.firstTry), correct: ids(e.correct), missed: ids(e.missed) };
  if (typeof e.explainScore === 'number' && Number.isFinite(e.explainScore)) out.explainScore = e.explainScore;
  return out;
}

/** Highest check-based state the window evidence supports (null: none). */
function supportedState(ev: MasteryEvidence): 'demonstrated' | 'practiced' | null {
  if (ev.firstTry.length >= DEMONSTRATE_MIN_CHECKS) return 'demonstrated';
  if (ev.correct.length > 0 || (ev.explainScore ?? 0) >= EXPLAIN_PRACTICE_SCORE) return 'practiced';
  return null;
}

function requirement(state: 'practiced' | 'demonstrated'): string {
  return state === 'demonstrated'
    ? `"demonstrated" needs first-try correct answers on at least ${DEMONSTRATE_MIN_CHECKS} different checks`
    : '"practiced" needs at least one check answered correctly (or a self-explanation covering at least half of its rubric)';
}

/** Explanation of a check-driven state from the window evidence. */
function headFor(state: MasteryState, ev: MasteryEvidence, attempts: number): string {
  const counts = checksText(ev, attempts);
  switch (state) {
    case 'demonstrated':
      return ev.firstTry.length >= DEMONSTRATE_MIN_CHECKS
        ? `Demonstrated: ${counts}.`
        : `Demonstrated earlier (no review flag since); in the current window ${counts}.`;
    case 'practiced':
      return `Practiced: ${counts}. Demonstrated needs first-try correct answers on at least ${DEMONSTRATE_MIN_CHECKS} different checks${
        ev.firstTry.length ? ` (${ev.firstTry.length} so far)` : ''
      }; a check answered after a miss, or answered again, counts as practice only.`;
    case 'needs-review':
      return `Needs review: ${counts}. Answer ${DEMONSTRATE_MIN_CHECKS} different checks correctly on the first try to demonstrate it again.`;
    case 'self-reported':
      return `Self-reported as familiar (not verified by a check); ${counts}.`;
    case 'explored':
      return attempts > 0 || ev.correct.length || typeof ev.explainScore === 'number'
        ? `Explored: ${counts}.`
        : 'Opened this content. Reading is not an assessment, so this is not counted as practice or mastery.';
    default:
      return attempts > 0 ? `Not explored: ${counts}.` : 'Not explored yet';
  }
}

/** The basis without its trailing "Latest: ..." part (so a new latest event can be appended). */
function stripLatest(basis: string): string {
  const i = basis.lastIndexOf(LATEST);
  return (i >= 0 ? basis.slice(0, i) : basis).trim();
}

/**
 * Pure state machine. Opening content never yields practiced/demonstrated.
 * The spaced-review schedule (nextReviewAt / reviewIntervalDays) is applied after the state
 * transition (see review.ts); `now` only drives that schedule.
 */
export function nextMastery(
  prev: StoredMasteryRecord | MasteryRecord | null,
  subjectId: string,
  projectId: string | null,
  event: MasteryEvent,
  revisionId: string | null,
  now: Date = new Date(),
): StoredMasteryRecord {
  return applyReviewSchedule(prev, transition(prev, subjectId, projectId, event, revisionId), event, now);
}

function transition(
  prev: StoredMasteryRecord | MasteryRecord | null,
  subjectId: string,
  projectId: string | null,
  event: MasteryEvent,
  revisionId: string | null,
): StoredMasteryRecord {
  const isProject = parseSubjectId(subjectId, projectId).scope === 'project';
  const base: StoredMasteryRecord = prev
    ? { ...prev }
    : {
        subjectId,
        projectId,
        state: 'not-explored',
        basis: 'Not explored yet',
        attempts: 0,
        correct: 0,
        updatedAt: nowIso(),
        revisionId: isProject ? revisionId : null,
      };
  const unchanged = (): StoredMasteryRecord => base;
  const changed = (patch: Partial<StoredMasteryRecord>): StoredMasteryRecord => ({ ...base, ...patch, updatedAt: nowIso() });

  switch (event.type) {
    case 'explored': {
      if (base.state !== 'not-explored') return unchanged();
      return changed({
        state: 'explored',
        basis: 'Opened this content. Reading is not an assessment, so this is not counted as practice or mastery.',
        revisionId: isProject ? revisionId : base.revisionId,
      });
    }
    case 'self-reported': {
      if (base.state !== 'not-explored' && base.state !== 'explored') return unchanged();
      return changed({ state: 'self-reported', basis: headFor('self-reported', evidenceOf(base), base.attempts) });
    }
    case 'reset':
      return changed({
        state: 'not-explored',
        attempts: 0,
        correct: 0,
        evidence: emptyEvidence(),
        basis: 'Progress reset by you.',
        revisionId: isProject ? revisionId : null,
      });
    case 'correct':
      return applyCorrection(base, event, isProject, revisionId, changed);
    case 'revision-changed': {
      if (!isProject || base.state === 'not-explored') return unchanged();
      return changed({
        state: 'needs-review',
        basis: `Needs review: ${event.reason.trim().slice(0, 300)} (previously ${LABEL[base.state]}; ${countsText(base.attempts, base.correct)} on the earlier revision). Answer ${DEMONSTRATE_MIN_CHECKS} different checks correctly on the first try to demonstrate it again.`,
        // the earlier check results belong to the earlier revision: they no longer support any state
        evidence: emptyEvidence(),
        // keep revisionId: the counts still belong to the earlier revision
      });
    }
    case 'attempt':
      return applyAttempt(base, event, isProject, revisionId, changed, unchanged);
  }
}

function applyCorrection(
  base: StoredMasteryRecord,
  event: Extract<MasteryEvent, { type: 'correct' }>,
  isProject: boolean,
  revisionId: string | null,
  changed: (patch: Partial<StoredMasteryRecord>) => StoredMasteryRecord,
): StoredMasteryRecord {
  const note = (event.note ?? '').trim().slice(0, 300);
  const requested = event.state;
  const head = `Corrected by user to "${LABEL[requested]}": ${note || 'no note given'}.`;
  // evidence from an earlier revision of a project subject does not support anything on this one
  const sameRevision = !isProject || !base.revisionId || !revisionId || base.revisionId === revisionId;
  const ev = sameRevision ? evidenceOf(base) : emptyEvidence();
  const lowering = RANK[requested] < RANK[base.state];
  if ((requested === 'practiced' || requested === 'demonstrated') && !lowering && requested !== base.state) {
    const supported = supportedState(ev);
    const ok = requested === 'demonstrated' ? supported === 'demonstrated' : supported !== null;
    if (!ok) {
      // a user assertion never grants practiced/demonstrated: keep the best state the evidence supports
      const candidates: MasteryState[] = [base.state, 'self-reported', ...(supported && RANK[supported] <= RANK[requested] ? [supported] : [])];
      const target = candidates.reduce((a, b) => (RANK[b] > RANK[a] ? b : a));
      return changed({
        state: target,
        basis: `${head} Not applied: ${requirement(requested)}, and the recorded results are: ${checksText(ev, base.attempts)}. Recorded as "${LABEL[target]}" instead.`,
      });
    }
  }
  if (lowering) {
    return changed({
      state: requested,
      attempts: 0,
      correct: 0,
      evidence: emptyEvidence(),
      basis: `${head} Check results recorded before this correction no longer count toward practiced or demonstrated.`,
      revisionId: isProject ? revisionId ?? base.revisionId : base.revisionId,
    });
  }
  return changed({ state: requested, basis: `${head} Recorded results: ${checksText(ev, base.attempts)}.` });
}

function applyAttempt(
  base: StoredMasteryRecord,
  event: Extract<MasteryEvent, { type: 'attempt' }>,
  isProject: boolean,
  revisionId: string | null,
  changed: (patch: Partial<StoredMasteryRecord>) => StoredMasteryRecord,
  unchanged: () => StoredMasteryRecord,
): StoredMasteryRecord {
  const deterministic = event.evaluation === 'deterministic';
  if (deterministic && event.correct === null) return unchanged(); // ungraded / invalid answer
  if (!deterministic && event.score === null) return unchanged(); // nothing was graded

  // the evidence window: project answers on an earlier revision, or counts recorded before
  // per-check tracking existed, do not count
  let attempts = base.attempts;
  let correct = base.correct;
  let ev = evidenceOf(base);
  let note = '';
  if (isProject && base.revisionId && revisionId && base.revisionId !== revisionId) {
    attempts = 0;
    correct = 0;
    ev = emptyEvidence();
    note = ' Answers on a previous revision are not counted.';
  } else if (!base.evidence && base.attempts > 0) {
    attempts = 0;
    correct = 0;
    note = ' Answers recorded before per-check tracking are not counted.';
  }
  const rev = isProject ? revisionId : base.revisionId;

  if (deterministic) {
    const id = (event.checkId ?? '').trim() || UNKNOWN_CHECK;
    attempts += 1;
    let state: MasteryState = base.state;
    let latest: string;
    let transition = '';
    if (event.correct) {
      correct += 1;
      const isNew = !ev.correct.includes(id);
      const first = isNew && !ev.missed.includes(id);
      if (isNew) ev.correct.push(id);
      if (first) ev.firstTry.push(id);
      latest = first
        ? 'correct on the first try'
        : isNew
          ? 'correct after an earlier miss on the same check (counts as practice, not toward demonstrated)'
          : 'correct again on a check already answered correctly (adds no new evidence)';
      if (base.state === 'demonstrated' || ev.firstTry.length >= DEMONSTRATE_MIN_CHECKS) state = 'demonstrated';
      else {
        state = 'practiced';
        if (base.state === 'needs-review') transition = ' Practiced again after a review flag.';
      }
    } else {
      latest = 'incorrect';
      if (!ev.missed.includes(id)) ev.missed.push(id);
      ev.firstTry = ev.firstTry.filter((x) => x !== id);
      if (base.state === 'demonstrated') {
        state = 'needs-review';
        ev = { firstTry: [], correct: [], missed: [id] };
        attempts = 1;
        correct = 0;
        transition = ' Missed a check after demonstrating this, so it is flagged for review; earlier answers no longer count.';
      } else if (base.state === 'not-explored') state = 'explored';
    }
    return changed({
      state,
      attempts,
      correct,
      evidence: ev,
      basis: `${headFor(state, ev, attempts)}${transition}${note}${LATEST}${latest}.`,
      revisionId: rev,
    });
  }

  // rubric-self-assessed / ai-graded: at most practiced, never clears needs-review
  const method = event.evaluation === 'ai-graded' ? 'AI-graded explanation (may be wrong; not a credential)' : 'self-assessed explanation (not verified by CodeAtlas)';
  const scored = typeof event.score === 'number' && Number.isFinite(event.score);
  const score = scored ? Math.max(0, Math.min(1, event.score as number)) : 0;
  const pct = scored ? ` covering ${Math.round(score * 100)}% of the rubric` : ' without a score';
  // fail safe: without a score (caller did not use attemptEvent) nothing is lifted
  const weak = event.correct === false || !scored || score < EXPLAIN_PRACTICE_SCORE;
  const windowRestarted = note !== '';
  const keptHead = (state: MasteryState): string =>
    windowRestarted || base.state === 'not-explored' || state === 'practiced' || state === 'demonstrated'
      ? headFor(state, ev, attempts)
      : stripLatest(base.basis);
  if (weak) {
    const state: MasteryState = base.state === 'not-explored' ? 'explored' : base.state;
    return changed({
      state,
      attempts,
      correct,
      evidence: ev,
      basis: `${keptHead(state)}${note}${LATEST}${method}${pct}; not enough to count as practice.`,
      revisionId: rev,
    });
  }
  ev.explainScore = Math.max(ev.explainScore ?? 0, score);
  if (base.state === 'needs-review') {
    return changed({
      state: base.state,
      attempts,
      correct,
      evidence: ev,
      basis: `${keptHead(base.state)}${note}${LATEST}${method}${pct} recorded; a self-explanation does not clear a review flag, a correctly answered check does.`,
      revisionId: rev,
    });
  }
  const liftable = RANK[base.state] < RANK.practiced;
  const state: MasteryState = liftable ? 'practiced' : base.state;
  return changed({
    state,
    attempts,
    correct,
    evidence: ev,
    basis: `${headFor(state, ev, attempts)}${liftable ? ' Self-explanations can mark a topic practiced, never demonstrated.' : ''}${note}${LATEST}${method}${pct}.`,
    revisionId: rev,
  });
}

// ---------------------------------------------------------------------------
// Revision review flags
// ---------------------------------------------------------------------------

/**
 * Mastery records needing review after a revision diff (project-specific subjects only).
 * When the compared bundles are given, a flow is also flagged when code it runs through changed
 * (any step or substep whose node changed or was removed, or a step of the new flow on an added or
 * changed node), even if the flow's step titles look the same.
 */
export function reviewFlagsForDiff(
  diff: RevisionDiff,
  mastery: MasteryRecord[],
  bundles?: { from?: AnalysisBundle | null; to?: AnalysisBundle | null },
): { subjectId: string; reason: string }[] {
  const nodeRemoved = new Set(diff.nodes.removed);
  const nodeChanged = new Set(diff.nodes.changed);
  const nodeAdded = new Set(diff.nodes.added);
  const flowRemoved = new Set(diff.flows.removed);
  const flowChanged = new Set(diff.flows.changed);
  const epRemoved = new Set(diff.entryPoints.removed);
  const fromFlows = new Map((bundles?.from?.flows ?? []).map((f) => [f.id, f]));
  const toFlows = new Map((bundles?.to?.flows ?? []).map((f) => [f.id, f]));
  const touchedCode = (flowId: string): string | null => {
    const hits = new Set<string>();
    const old: Flow | undefined = fromFlows.get(flowId);
    for (const s of old?.steps ?? []) if (nodeChanged.has(s.nodeId) || nodeRemoved.has(s.nodeId)) hits.add(s.nodeId);
    const now: Flow | undefined = toFlows.get(flowId);
    for (const s of now?.steps ?? []) if (nodeAdded.has(s.nodeId) || nodeChanged.has(s.nodeId)) hits.add(s.nodeId);
    if (!hits.size) return null;
    const names = [...hits].sort().slice(0, 3).map((id) => id.replace(/^(sym|file):/, ''));
    return `code that flow ${flowId} runs through changed in the new revision (${names.join(', ')}${hits.size > 3 ? ', ...' : ''})`;
  };
  const out: { subjectId: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const rec of mastery) {
    if (seen.has(rec.subjectId) || rec.state === 'not-explored') continue;
    const parsed = parseSubjectId(rec.subjectId, rec.projectId ?? diff.projectId);
    if (parsed.scope !== 'project') continue;
    if (parsed.projectId && parsed.projectId !== diff.projectId) continue;
    const id = parsed.entityId;
    let reason: string | null = null;
    if (flowRemoved.has(id)) reason = `flow ${id} no longer exists in the new revision`;
    else if (flowChanged.has(id)) reason = `flow ${id} changed in the new revision`;
    else if (nodeRemoved.has(id)) reason = `${id} was removed in the new revision`;
    else if (nodeChanged.has(id)) reason = `${id} changed in the new revision`;
    else if (epRemoved.has(id)) reason = `entry point ${id} was removed in the new revision`;
    else if (id.startsWith('flow:')) reason = touchedCode(id);
    if (reason) {
      seen.add(rec.subjectId);
      out.push({ subjectId: rec.subjectId, reason });
    }
  }
  return out;
}

/** Counts for ProgressResponse.summary. */
export function summarizeMastery(records: MasteryRecord[]): { tracked: number; explored: number; practiced: number; demonstrated: number; needsReview: number } {
  const s = { tracked: 0, explored: 0, practiced: 0, demonstrated: 0, needsReview: 0 };
  for (const r of records) {
    if (r.state === 'not-explored') continue;
    s.tracked++;
    if (r.state === 'explored' || r.state === 'self-reported') s.explored++;
    else if (r.state === 'practiced') s.practiced++;
    else if (r.state === 'demonstrated') s.demonstrated++;
    else if (r.state === 'needs-review') s.needsReview++;
  }
  return s;
}
