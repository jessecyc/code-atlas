/**
 * Next-step recommendations (FR-12): every recommendation states why it is made,
 * is dismissible (stable ids so a dismissal sticks) and navigates somewhere concrete.
 * Competence is never inferred from clicks or time: only mastery records
 * (explicit states / check results) and the self-reported profile are used.
 */
import type { MasteryRecord, NavTarget, Recommendation } from '@codeatlas/shared';
import type { KnowledgeContext } from '../explain/types.js';
import { generateChecks } from './checks.js';
import { dueForReview, reviewWhen, REVIEW_LADDER_DAYS } from './review.js';
import {
  conceptName,
  familiarityFor,
  isComfortable,
  parseSubjectId,
  projectSubjectId,
  rankFlows,
  resolveSubject,
  safeConcept,
  shortHash,
  systemNode,
  topoSort,
  truncate,
  unique,
} from './util.js';

const MAX_RECOMMENDATIONS = 8;

/**
 * Target of the "N items due for review" recommendation: the Learn page's Review tab.
 * NavTarget has no review variant, so the reserved learning-path id "review" is used; the web
 * Learn page maps /learn?path=review to its Review tab (real path ids are "path:<goal>:<hash>").
 */
export const REVIEW_TARGET: NavTarget = { type: 'lesson', pathId: 'review', lessonId: 'due' };

const CHECK_PHRASE: Record<string, string> = {
  'locate-code': 'try locating the code',
  'order-steps': 'try putting its steps in order',
  predict: 'try predicting a branch',
  'identify-component': 'try identifying the component that handles it',
  'multiple-choice': 'try a short concept check',
  'self-explain': 'try explaining it in your own words',
};

export function recommend(ctx: KnowledgeContext): Recommendation[] {
  const recs: Recommendation[] = [];
  const ids = new Set<string>();
  const push = (key: string, r: Omit<Recommendation, 'id' | 'dismissible'>) => {
    const id = `rec:${shortHash(`${ctx.projectId}|${key}`)}`;
    if (ids.has(id) || recs.length >= MAX_RECOMMENDATIONS) return;
    ids.add(id);
    recs.push({ id, dismissible: true, ...r });
  };

  const relevant = ctx.mastery.filter((m) => {
    const p = parseSubjectId(m.subjectId, ctx.projectId);
    return p.scope === 'concept' || (p.scope === 'project' && p.projectId === ctx.projectId);
  });
  const bySubject = new Map(relevant.map((m) => [m.subjectId, m]));
  const projectRecords = relevant.filter((m) => parseSubjectId(m.subjectId, ctx.projectId).scope === 'project' && m.state !== 'not-explored');
  const instanceConcepts = unique(ctx.bundle.conceptInstances.map((i) => i.conceptId));
  const touchedConcept = instanceConcepts.some((c) => (bySubject.get(c)?.state ?? 'not-explored') !== 'not-explored');

  // 1. review flags first
  for (const m of relevant.filter((r) => r.state === 'needs-review').sort(byUpdatedDesc).slice(0, 3)) {
    const s = resolveSubject(ctx.bundle, ctx.projectId, m.subjectId);
    if (!s.target) continue;
    push(`review|${m.subjectId}|${m.updatedAt}`, {
      label: `Review ${s.name}`,
      reason: `Flagged needs-review: ${truncate(m.basis, 220)}`,
      target: s.target,
    });
  }

  // 1b. spaced review: practiced subjects whose review date has passed
  const due = dueForReview(relevant);
  if (due.length) {
    const oldest = due[0];
    const s = resolveSubject(ctx.bundle, ctx.projectId, oldest.subjectId);
    const n = due.length;
    // the id changes when the due set changes, so a dismissal holds only for this set of items
    push(`due-review|${n}|${oldest.subjectId}|${oldest.nextReviewAt ?? ''}`, {
      label: `${n} item${n === 1 ? '' : 's'} due for review`,
      reason: `Spaced review: you practiced ${n === 1 ? 'this' : 'these'} before and the review date has passed (oldest: ${truncate(s.name, 60)}, ${reviewWhen(oldest)}). One short check per item keeps it fresh; each correct review pushes the next one further out (${REVIEW_LADDER_DAYS.join(', ')} days) and a miss brings it back to 1 day.`,
      target: REVIEW_TARGET,
    });
  }

  // 2. brand-new project: start with the system tour
  if (!projectRecords.length && !touchedConcept) {
    const sys = systemNode(ctx.bundle);
    push('tour', {
      label: 'Start with the system tour',
      reason: "You haven't explored this project yet — start with the system tour to get the big picture before the details.",
      target: sys ? { type: 'node', nodeId: sys.id } : { type: 'home' },
    });
  }

  // 3. read about it but never checked it
  const checks = generateChecks(ctx);
  const checksBySubject = new Map<string, string[]>();
  for (const c of checks) {
    const list = checksBySubject.get(c.subjectId) ?? [];
    list.push(c.kind);
    checksBySubject.set(c.subjectId, list);
  }
  const readNotChecked = relevant
    .filter((m) => (m.state === 'explored' || m.state === 'self-reported') && m.attempts === 0 && checksBySubject.has(m.subjectId))
    .sort(byUpdatedDesc)
    .slice(0, 2);
  for (const m of readNotChecked) {
    const s = resolveSubject(ctx.bundle, ctx.projectId, m.subjectId);
    if (!s.target) continue;
    const kinds = checksBySubject.get(m.subjectId) ?? [];
    const kind = kinds.find((k) => k === 'locate-code') ?? kinds[0];
    push(`practice|${m.subjectId}`, {
      label: `Practice ${s.name}`,
      reason: `You ${m.state === 'self-reported' ? 'said you are familiar with it' : 'read about it'} but haven't checked your understanding yet — ${CHECK_PHRASE[kind] ?? 'try a check'}.`,
      target: s.target,
    });
  }

  // 4. one correct check away from demonstrated
  const almost = relevant.filter((m) => m.state === 'practiced' && m.correct >= 1 && checksBySubject.has(m.subjectId)).sort(byUpdatedDesc)[0];
  if (almost) {
    const s = resolveSubject(ctx.bundle, ctx.projectId, almost.subjectId);
    if (s.target) {
      push(`confirm|${almost.subjectId}`, {
        label: `Confirm your understanding of ${s.name}`,
        reason: `Practiced (${truncate(almost.basis, 120)}). Demonstrated needs first-try correct answers on two different checks; try one you have not answered yet.`,
        target: s.target,
      });
    }
  }

  // 5. main flows not walked through yet
  let flowRecs = 0;
  for (const flow of rankFlows(ctx.bundle)) {
    if (flowRecs >= 2) break;
    const rec = bySubject.get(projectSubjectId(ctx.projectId, flow.id));
    if (rec && rec.state !== 'not-explored') continue;
    flowRecs++;
    push(`flow|${flow.id}`, {
      label: `Walk through "${truncate(flow.name, 60)}"`,
      reason: `A main ${flow.category === 'user-action' ? 'user' : flow.category} flow you haven't opened yet (${flow.steps.filter((s) => !s.isSubstep).length} steps${
        flow.hasErrorPath ? ', including an error path' : ''
      }${flow.status === 'partial' ? '; partially mapped' : ''}).`,
      target: { type: 'flow', flowId: flow.id },
    });
  }

  // 6. concepts used here, foundations first, skipping what the user marked comfortable
  const ordered = topoSort(instanceConcepts.slice().sort(), (id) => safeConcept(id)?.prerequisites ?? []);
  let conceptRecs = 0;
  for (const id of ordered) {
    if (conceptRecs >= 2) break;
    const state = bySubject.get(id)?.state ?? 'not-explored';
    if (state !== 'not-explored') continue;
    const concept = safeConcept(id);
    const fam = familiarityFor(ctx.profile, id, concept);
    if (fam && isComfortable(fam.level)) continue;
    const inst = ctx.bundle.conceptInstances.find((i) => i.conceptId === id);
    conceptRecs++;
    push(`concept|${id}`, {
      label: `Learn ${concept?.name ?? conceptName(id)}`,
      reason: `Used in this project: ${truncate(inst?.role ?? 'detected in the analysis', 160)}`,
      target: { type: 'concept', conceptId: id },
    });
  }

  // 7. honest coverage pointer when analysis has gaps
  const cov = ctx.bundle.coverage;
  const gaps = cov.errorFiles + cov.unsupportedFiles;
  if (gaps > 0 || cov.partialFlows > 0) {
    push('coverage', {
      label: 'See what could not be analyzed',
      reason: `${gaps} file${gaps === 1 ? '' : 's'} could not be fully analyzed${cov.partialFlows ? ` and ${cov.partialFlows} flow${cov.partialFlows === 1 ? ' is' : 's are'} only partially mapped` : ''}; check the coverage page before relying on the map.`,
      target: { type: 'coverage' },
    });
  }
  return recs;
}

function byUpdatedDesc(a: MasteryRecord, b: MasteryRecord): number {
  return b.updatedAt.localeCompare(a.updatedAt) || a.subjectId.localeCompare(b.subjectId);
}
