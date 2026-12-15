/**
 * Lessons of a path with status (icon + text), keyboard-accessible reordering (up/down),
 * skip / unskip. Order and status are saved to the server.
 */
import { ArrowDown, ArrowUp, CircleCheck, CircleDashed, CircleDot, SkipForward, Undo2 } from 'lucide-react';
import type { Lesson, LessonProgress } from '@codeatlas/shared';
import type { LessonStatus } from './learnModel';

export const LESSON_STATUS: Record<LessonStatus, { label: string; Icon: typeof CircleCheck; tone: string }> = {
  'not-started': { label: 'Not started', Icon: CircleDashed, tone: 'var(--text-3)' },
  'in-progress': { label: 'In progress', Icon: CircleDot, tone: 'var(--info)' },
  completed: { label: 'Completed', Icon: CircleCheck, tone: 'var(--ok)' },
  skipped: { label: 'Skipped', Icon: SkipForward, tone: 'var(--text-3)' },
};

export function LessonStatusBadge({ status }: { status: LessonStatus }) {
  const s = LESSON_STATUS[status];
  return (
    <span className="lesson-status" style={{ color: s.tone }}>
      <s.Icon size={13} aria-hidden />
      <span>{s.label}</span>
    </span>
  );
}

export function LessonList({
  lessons,
  statuses,
  currentId,
  onOpen,
  onMove,
  onSetStatus,
  busy,
}: {
  lessons: Lesson[];
  statuses: Map<string, LessonStatus>;
  currentId: string | null;
  onOpen: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onSetStatus: (id: string, status: LessonProgress['status']) => void;
  busy: boolean;
}) {
  return (
    <ol className="lesson-list">
      {lessons.map((l, i) => {
        const st = statuses.get(l.id) ?? 'not-started';
        return (
          <li key={l.id} className={`lesson-item ${st}${currentId === l.id ? ' current' : ''}`}>
            <button type="button" className="lesson-open" onClick={() => onOpen(l.id)} aria-current={currentId === l.id ? 'page' : undefined}>
              <span className="lesson-num" aria-hidden>
                {i + 1}
              </span>
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="lesson-title">{l.title}</span>
                <span className="lesson-meta">
                  <LessonStatusBadge status={st} />
                  <span>· about {l.estimatedMinutes} min</span>
                </span>
              </span>
            </button>
            <span className="lesson-tools">
              <button
                type="button"
                className="btn ghost sm icon"
                aria-label={`Move “${l.title}” earlier`}
                title="Move earlier"
                disabled={busy || i === 0}
                onClick={() => onMove(i, i - 1)}
              >
                <ArrowUp size={13} aria-hidden />
              </button>
              <button
                type="button"
                className="btn ghost sm icon"
                aria-label={`Move “${l.title}” later`}
                title="Move later"
                disabled={busy || i === lessons.length - 1}
                onClick={() => onMove(i, i + 1)}
              >
                <ArrowDown size={13} aria-hidden />
              </button>
              {st === 'skipped' ? (
                <button
                  type="button"
                  className="btn ghost sm icon"
                  aria-label={`Un-skip “${l.title}”`}
                  title="Un-skip"
                  onClick={() => onSetStatus(l.id, 'not-started')}
                >
                  <Undo2 size={13} aria-hidden />
                </button>
              ) : st !== 'completed' ? (
                <button
                  type="button"
                  className="btn ghost sm icon"
                  aria-label={`Skip “${l.title}”`}
                  title="Skip"
                  onClick={() => onSetStatus(l.id, 'skipped')}
                >
                  <SkipForward size={13} aria-hidden />
                </button>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
