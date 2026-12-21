/** Keeps that the idea was opened, says what the reader did with it, and lets them say that they know it already. */
import { useEffect, useRef } from 'react';
import { errorMessage } from '../../lib/api';
import { PROGRESS_WORDS, isKnown } from '../learn/progressModel';
import { useProgress, useUpdateProgress } from '../learn/progressData';

export function IdeaProgress({ ideaId, projectId }: { ideaId: string; projectId: string }) {
  const progress = useProgress(projectId);
  const known = useUpdateProgress(projectId);
  const { mutate: keepOpened } = useUpdateProgress(projectId);
  const state = progress.data ? (progress.data.mastery.find((m) => m.subjectId === ideaId)?.state ?? 'not-explored') : undefined;

  // once per opening: an entry that the reader removes while the panel is open stays removed
  const kept = useRef(false);
  useEffect(() => {
    if (state === undefined || kept.current) return;
    kept.current = true;
    if (state === 'not-explored') keepOpened({ ideaId, action: 'explored' });
  }, [ideaId, state, keepOpened]);

  if (!state || state === 'not-explored') return null;
  return (
    <section className="idea-part idea-progress">
      <span>
        My progress: <strong>{PROGRESS_WORDS[state]}</strong>
      </span>
      {isKnown(state) ? null : (
        <button type="button" className="ui-link" disabled={known.isPending} onClick={() => known.mutate({ ideaId, action: 'correct', state: 'self-reported' })}>
          I know this already
        </button>
      )}
      {known.error ? (
        <p className="idea-error" role="alert">
          That was not saved. {errorMessage(known.error).message}
        </p>
      ) : null}
    </section>
  );
}
