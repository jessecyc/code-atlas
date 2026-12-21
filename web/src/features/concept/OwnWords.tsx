/** Explain the idea in your own words. Only AI can say something useful about that, so without it there is no text field. */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { AiAccessInfo, AttemptResponse, CheckAnswer, PracticeCheck } from '@codeatlas/shared';
import { Button } from '../../components/ui';
import { Markdown } from '../../components/Markdown';
import { api, errorMessage, postJson } from '../../lib/api';
import { AiMark, AiSlotButton, AiSlotView } from '../ai/AiSlot';
import { useAiState, useNextAiStep } from '../ai/aiState';
import { useRefreshProgress } from '../learn/progressData';

const GIVES = 'Feedback on your own explanation';
const ENOUGH = 20;

export function OwnWords({ checks, projectId, rev }: { checks: PracticeCheck[]; projectId: string; rev: string }) {
  const check = checks.find((c) => c.kind === 'self-explain');
  const ai = useAiState(projectId, rev, Boolean(check));
  if (!check || !ai.data) return null;
  const { access } = ai.data;
  return (
    <section className="idea-part">
      <h3>Say it in your own words</h3>
      {access.state === 'ready' ? <OwnWordsForm check={check} projectId={projectId} /> : <Locked access={access} projectId={projectId} rev={rev} />}
    </section>
  );
}

/** AiLocked takes the project from the page's address parts, which a panel above all pages does not have. */
function Locked({ access, projectId, rev }: { access: AiAccessInfo; projectId: string; rev: string }) {
  const step = useNextAiStep(projectId, rev);
  const { action } = access;
  return (
    <AiSlotView
      size="line"
      gives={GIVES}
      note={step.error ? <span role="alert">{errorMessage(step.error).message}</span> : 'available with AI.'}
      action={
        action ? (
          <AiSlotButton size="line" loading={step.pending} onClick={() => step.run(action)}>
            {action.label}
          </AiSlotButton>
        ) : null
      }
    />
  );
}

function OwnWordsForm({ check, projectId }: { check: PracticeCheck; projectId: string }) {
  const [text, setText] = useState('');
  const refresh = useRefreshProgress(projectId);
  const send = useMutation({
    mutationFn: (body: CheckAnswer) => postJson<AttemptResponse>(api.attempt(projectId, check.id), body),
    onSuccess: refresh,
  });
  return (
    <form
      className="idea-own"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate({ text: text.trim() });
      }}
    >
      <label className="field">
        Explain it as you would to a friend
        <textarea className="textarea" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <Button type="submit" loading={send.isPending} disabled={text.trim().length < ENOUGH}>
        {send.data ? 'Ask again' : 'Get feedback'}
      </Button>
      <div aria-live="polite">
        {send.data ? (
          <div className="idea-feedback">
            <Markdown>{send.data.feedback}</Markdown>
            <p className="idea-note">
              <AiMark size={14} /> Written by AI, so it can be wrong.
            </p>
          </div>
        ) : null}
        {send.error ? <p className="idea-error">{whatHelps(send.error)}</p> : null}
      </div>
    </form>
  );
}

function whatHelps(error: unknown): string {
  const { message, recovery } = errorMessage(error);
  return recovery ? `${message} ${recovery}` : message;
}
