/** What the reader has done with each idea, in words, and when an idea comes back (tested in learn.test.ts). */
import type { MasteryRecord, MasteryState, ProgressResponse } from '@codeatlas/shared';
import { count, dayText, listText } from '../../lib/words';

export const PROGRESS_WORDS: Record<MasteryState, string> = {
  'not-explored': 'Not opened',
  explored: 'Opened',
  'self-reported': 'You know this',
  practiced: 'Tried',
  demonstrated: 'Shown you know it',
  'needs-review': 'Look again',
};

/** the reader said so, or showed it */
export function isKnown(state: MasteryState | undefined): boolean {
  return state === 'self-reported' || state === 'practiced' || state === 'demonstrated';
}

/** "What an earlier CodeAtlas kept about your progress in 3 lessons and on 2 parts of this project is not shown here." */
export function earlierProgressText(earlier: ProgressResponse['earlier']): string {
  const kept = [earlier?.lessons ? `in ${count(earlier.lessons, 'lesson')}` : '', earlier?.parts ? `on ${count(earlier.parts, 'part')} of this project` : ''].filter(Boolean);
  return kept.length ? `What an earlier CodeAtlas kept about your progress ${listText(kept)} is not shown here.` : '';
}

/** Ideas are kept by their library id; records of earlier versions about parts of one project are not shown any more. */
export function isIdea(record: Pick<MasteryRecord, 'subjectId' | 'state'>): boolean {
  return record.subjectId.startsWith('concept:') && record.state !== 'not-explored';
}

export interface ProgressGroups {
  /** their date has come, oldest first (decided by the server) */
  due: MasteryRecord[];
  /** showed it, or said so */
  known: MasteryRecord[];
  tried: MasteryRecord[];
  opened: MasteryRecord[];
  /** the idea that comes back first, when nothing is due */
  next: MasteryRecord | null;
}
export function groupProgress(records: MasteryRecord[], serverDue: MasteryRecord[] = []): ProgressGroups {
  const due = serverDue.filter(isIdea);
  const dueIds = new Set(due.map((r) => r.subjectId));
  const rest = records.filter((r) => isIdea(r) && !dueIds.has(r.subjectId)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const inState = (...states: MasteryState[]) => rest.filter((r) => states.includes(r.state));
  const dated = rest.filter((r) => r.nextReviewAt).sort((a, b) => a.nextReviewAt!.localeCompare(b.nextReviewAt!));
  return {
    due,
    known: inState('demonstrated', 'self-reported'),
    tried: inState('practiced', 'needs-review'),
    opened: inState('explored'),
    next: due.length ? null : (dated[0] ?? null),
  };
}

/** "tomorrow", "in 3 days", "on 20 Dec"; "now" when the date has passed */
export function comesBack(iso: string, now = new Date()): string {
  const days = Math.ceil((Date.parse(iso) - now.getTime()) / 86_400_000);
  if (days <= 0) return 'now';
  if (days === 1) return 'tomorrow';
  return days < 7 ? `in ${days} days` : `on ${dayText(iso, now)}`;
}

/** What happened and when: "Last tried on 12 Dec. Comes back tomorrow." No counts of right and wrong: nothing is graded. */
export function progressNote(r: MasteryRecord, now = new Date()): string {
  const day = dayText(r.updatedAt, now);
  const back = r.nextReviewAt && Date.parse(r.nextReviewAt) > now.getTime() ? ` Comes back ${comesBack(r.nextReviewAt, now)}.` : '';
  switch (r.state) {
    case 'explored':
      return `First opened on ${day}.`;
    case 'self-reported':
      return `You said so on ${day}.`;
    case 'demonstrated':
      return `You found the answers right away, last on ${day}.${back}`;
    default:
      return `Last tried on ${day}.${back}`;
  }
}
