/**
 * What the reader has done with an idea (MasteryRecord.state), and review flags after a new version.
 *
 * States: not-explored -> explored -> self-reported -> practiced -> demonstrated, plus needs-review.
 *  - 'explored' (opening an idea) only lifts not-explored; reading never counts as practice.
 *  - 'self-reported' (the reader says they know it) lifts not-explored and explored only.
 *  - Answers are counted per question, not per click, inside an evidence window (see MasteryEvidence):
 *      practiced    = at least one question answered right, or AI feedback that the own words cover most of the idea;
 *      demonstrated = at least two DIFFERENT questions answered right on the first try. Trying again, or the right
 *                     answer after a wrong one, counts as practice only.
 *  - A wrong answer after demonstrated -> needs-review and a new window.
 *  - Own words can reach practiced at most and never clear needs-review.
 *  - A user correction ('correct') may lower a state or set self-reported / explored / needs-review, but never grants
 *    practiced or demonstrated beyond what the recorded answers support. Lowering starts a new window.
 *  - Records about parts of one project (written by earlier versions) are flagged for review when that code changed.
 *  - attempts / correct count the answers in the current window.
 * The words of `basis` are the words of the Learn page: Opened, Tried, Shown you know it, Look again.
 */
import type { AnalysisBundle, CheckResult, Flow, MasteryRecord, MasteryState, RevisionDiff } from '@codeatlas/shared';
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

const WORDS: Record<MasteryState, string> = {
  'not-explored': 'Not opened',
  explored: 'Opened',
  'self-reported': 'You know this',
  'needs-review': 'Look again',
  practiced: 'Tried',
  demonstrated: 'Shown you know it',
};

/** Different questions answered right on the first try that "demonstrated" needs. */
export const DEMONSTRATE_MIN_CHECKS = 2;
/** AI feedback score from which own words count as practice. */
export const EXPLAIN_PRACTICE_SCORE = 0.5;
const LATEST = ' Latest: ';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "2 different questions answered right (1 on the first try)" */
function answersText(ev: MasteryEvidence, attempts: number): string {
  if (attempts <= 0 && !ev.correct.length && !ev.missed.length) return typeof ev.explainScore === 'number' ? 'explained in own words' : 'no questions answered yet';
  const right = ev.correct.length;
  const parts = [`${plural(right, 'different question')} answered right${right ? ` (${ev.firstTry.length} on the first try)` : ''}`];
  const open = ev.missed.filter((id) => !ev.correct.includes(id)).length;
  if (open) parts.push(`${open} still to get right`);
  if (typeof ev.explainScore === 'number') parts.push('explained in own words');
  return parts.join('; ');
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

/** Highest state the answers in the window support (null: none). */
function supportedState(ev: MasteryEvidence): 'demonstrated' | 'practiced' | null {
  if (ev.firstTry.length >= DEMONSTRATE_MIN_CHECKS) return 'demonstrated';
  if (ev.correct.length > 0 || (ev.explainScore ?? 0) >= EXPLAIN_PRACTICE_SCORE) return 'practiced';
  return null;
}

/** One sentence that says what the state rests on. */
function headFor(state: MasteryState, ev: MasteryEvidence, attempts: number): string {
  const answers = answersText(ev, attempts);
  switch (state) {
    case 'demonstrated':
      return `${WORDS[state]}: ${answers}.`;
    case 'practiced':
      return `${WORDS[state]}: ${answers}. Shown you know it needs ${DEMONSTRATE_MIN_CHECKS} different questions right on the first try.`;
    case 'needs-review':
      return `${WORDS[state]}: ${answers}. Get ${DEMONSTRATE_MIN_CHECKS} different questions right on the first try to show it again.`;
    case 'self-reported':
      return `${WORDS[state]}: you said so.`;
    case 'explored':
      return attempts > 0 || ev.correct.length || typeof ev.explainScore === 'number' ? `${WORDS[state]}: ${answers}.` : `${WORDS[state]}. Reading is not counted as practice.`;
    default:
      return `${WORDS[state]} yet.`;
  }
}

/** The basis without its trailing "Latest: ..." part (so a new latest event can be appended). */
function stripLatest(basis: string): string {
  const i = basis.lastIndexOf(LATEST);
  return (i >= 0 ? basis.slice(0, i) : basis).trim();
}

/** The mastery event of an answer: its score and the question it belongs to. */
export function attemptEvent(result: Pick<CheckResult, 'correct' | 'evaluation' | 'score'> & { checkId: string }): MasteryEvent {
  return { type: 'attempt', correct: result.correct, evaluation: result.evaluation, score: result.score, checkId: result.checkId };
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
    : { subjectId, projectId, state: 'not-explored', basis: headFor('not-explored', emptyEvidence(), 0), attempts: 0, correct: 0, updatedAt: nowIso(), revisionId: isProject ? revisionId : null };
  const changed = (patch: Partial<StoredMasteryRecord>): StoredMasteryRecord => ({ ...base, ...patch, updatedAt: nowIso() });

  switch (event.type) {
    case 'explored':
      if (base.state !== 'not-explored') return base;
      return changed({ state: 'explored', basis: headFor('explored', emptyEvidence(), 0), revisionId: isProject ? revisionId : base.revisionId });
    case 'self-reported':
      if (base.state !== 'not-explored' && base.state !== 'explored') return base;
      return changed({ state: 'self-reported', basis: headFor('self-reported', evidenceOf(base), base.attempts) });
    case 'reset':
      return changed({ state: 'not-explored', attempts: 0, correct: 0, evidence: emptyEvidence(), basis: 'You reset it.', revisionId: isProject ? revisionId : null });
    case 'correct':
      return applyCorrection(base, event, isProject, revisionId, changed);
    case 'revision-changed':
      if (!isProject || base.state === 'not-explored') return base;
      // the earlier answers belong to the earlier version: they no longer support any state
      return changed({ state: 'needs-review', basis: `${WORDS['needs-review']}: ${event.reason.trim().slice(0, 300)}.`, evidence: emptyEvidence() });
    case 'attempt':
      return applyAttempt(base, event, isProject, revisionId, changed);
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
  const head = `Changed by you to "${WORDS[requested]}"${note ? `: ${note}` : ''}.`;
  // answers on an earlier version of a project subject do not support anything on this one
  const sameRevision = !isProject || !base.revisionId || !revisionId || base.revisionId === revisionId;
  const ev = sameRevision ? evidenceOf(base) : emptyEvidence();
  const lowering = RANK[requested] < RANK[base.state];
  if ((requested === 'practiced' || requested === 'demonstrated') && !lowering && requested !== base.state) {
    const supported = supportedState(ev);
    if (requested === 'demonstrated' ? supported !== 'demonstrated' : supported === null) {
      // saying so never makes it practiced or demonstrated: keep the best state the answers support
      const candidates: MasteryState[] = [base.state, 'self-reported', ...(supported && RANK[supported] <= RANK[requested] ? [supported] : [])];
      const target = candidates.reduce((a, b) => (RANK[b] > RANK[a] ? b : a));
      return changed({ state: target, basis: `${head} Kept as "${WORDS[target]}": the answers so far are ${answersText(ev, base.attempts)}.` });
    }
  }
  if (lowering) {
    return changed({
      state: requested,
      attempts: 0,
      correct: 0,
      evidence: emptyEvidence(),
      basis: `${head} Earlier answers no longer count.`,
      revisionId: isProject ? (revisionId ?? base.revisionId) : base.revisionId,
    });
  }
  return changed({ state: requested, basis: head });
}

function applyAttempt(
  base: StoredMasteryRecord,
  event: Extract<MasteryEvent, { type: 'attempt' }>,
  isProject: boolean,
  revisionId: string | null,
  changed: (patch: Partial<StoredMasteryRecord>) => StoredMasteryRecord,
): StoredMasteryRecord {
  const deterministic = event.evaluation === 'deterministic';
  if (deterministic && event.correct === null) return base; // not an answer
  if (!deterministic && typeof event.score !== 'number') return base; // nothing was judged

  // the window: answers on an earlier version of a project subject, or counts kept before answers were told apart, do not count
  let attempts = base.attempts;
  let correct = base.correct;
  let ev = evidenceOf(base);
  const restarted = (isProject && base.revisionId && revisionId && base.revisionId !== revisionId) || (!base.evidence && base.attempts > 0);
  if (restarted) {
    attempts = 0;
    correct = 0;
    ev = emptyEvidence();
  }
  const rev = isProject ? revisionId : base.revisionId;

  if (deterministic) {
    const id = event.checkId ?? '';
    attempts += 1;
    let state: MasteryState = base.state;
    let latest: string;
    if (event.correct) {
      correct += 1;
      const isNew = !ev.correct.includes(id);
      const first = isNew && !ev.missed.includes(id);
      if (isNew) ev.correct.push(id);
      if (first) ev.firstTry.push(id);
      latest = first ? 'right on the first try' : isNew ? 'right after a wrong answer' : 'right again';
      state = base.state === 'demonstrated' || ev.firstTry.length >= DEMONSTRATE_MIN_CHECKS ? 'demonstrated' : 'practiced';
    } else {
      latest = 'a wrong answer';
      if (!ev.missed.includes(id)) ev.missed.push(id);
      ev.firstTry = ev.firstTry.filter((x) => x !== id);
      if (base.state === 'demonstrated') {
        state = 'needs-review';
        ev = { firstTry: [], correct: [], missed: [id] };
        attempts = 1;
        correct = 0;
      } else if (base.state === 'not-explored') state = 'explored';
    }
    return changed({ state, attempts, correct, evidence: ev, basis: `${headFor(state, ev, attempts)}${LATEST}${latest}.`, revisionId: rev });
  }

  // own words with AI feedback: at most practiced, never clears needs-review
  const score = Math.max(0, Math.min(1, event.score as number));
  const kept = (state: MasteryState) => (restarted || base.state === 'not-explored' ? headFor(state, ev, attempts) : stripLatest(base.basis));
  if (event.correct === false || score < EXPLAIN_PRACTICE_SCORE) {
    const state: MasteryState = base.state === 'not-explored' ? 'explored' : base.state;
    return changed({ state, attempts, correct, evidence: ev, basis: `${kept(state)}${LATEST}own words that miss part of the idea.`, revisionId: rev });
  }
  ev.explainScore = Math.max(ev.explainScore ?? 0, score);
  const state: MasteryState = RANK[base.state] < RANK.practiced && base.state !== 'needs-review' ? 'practiced' : base.state;
  return changed({ state, attempts, correct, evidence: ev, basis: `${headFor(state, ev, attempts)}${LATEST}own words that cover the idea.`, revisionId: rev });
}

// ---------------------------------------------------------------------------
// Review flags after a new version (records about parts of one project, written by earlier versions)
// ---------------------------------------------------------------------------

/**
 * Mastery records needing review after a revision diff (project-specific subjects only).
 * When the compared bundles are given, a flow is also flagged when code it runs through changed
 * (any step whose node changed or was removed, or a step of the new flow on an added or changed node).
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
    return `code it runs through changed in the new version (${names.join(', ')}${hits.size > 3 ? ', ...' : ''})`;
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
    if (flowRemoved.has(id)) reason = 'it no longer exists in the new version';
    else if (flowChanged.has(id) || nodeChanged.has(id)) reason = 'it changed in the new version';
    else if (nodeRemoved.has(id) || epRemoved.has(id)) reason = 'it was removed in the new version';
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
