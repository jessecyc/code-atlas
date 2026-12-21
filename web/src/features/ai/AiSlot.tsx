/**
 * A place where AI would help: what it would give, and one button that leads to the next real step. Never a sample of
 * the text. `block` at most once per page; every further place uses `line`.
 * For texts that CodeAtlas stores (project, part, door) use AiSection, which shows this slot by itself.
 */
import type { ReactNode } from 'react';
import { Sparkles } from 'lucide-react';
import type { AiAccessInfo } from '@codeatlas/shared';
import { Button } from '../../components/Button';
import { errorMessage } from '../../lib/api';
import { useProjectParams } from '../../lib/hooks';
import { useAiState, useNextAiStep, type AiItems } from './aiState';

export function AiMark({ size = 16 }: { size?: number }) {
  return <Sparkles size={size} className="ui-ai-mark" aria-hidden />;
}

/** The look of a slot, for a known state. `gives` is what would appear here, without a full stop: "A plain summary of this project". */
export function AiSlotView({ gives, size = 'block', note, action }: { gives: ReactNode; size?: 'block' | 'line'; note: ReactNode; action?: ReactNode }) {
  if (size === 'line') {
    return (
      <div className="ui-ai-line">
        <AiMark size={14} />
        <span>
          {gives}: {note}
        </span>
        {action}
      </div>
    );
  }
  return (
    <div className="ui-ai">
      <AiMark size={18} />
      <div>
        <strong>{gives}</strong>
        {note}
      </div>
      {action ? <div className="ui-actions">{action}</div> : null}
    </div>
  );
}

/** The button of a slot; a link-like one inside a line. */
export function AiSlotButton({ size = 'block', loading, onClick, children }: { size?: 'block' | 'line'; loading?: boolean; onClick: () => void; children: ReactNode }) {
  if (size === 'line') {
    return (
      <button type="button" className="ui-link" onClick={onClick} disabled={loading} aria-busy={loading || undefined}>
        {children}
      </button>
    );
  }
  return (
    <Button onClick={onClick} loading={loading}>
      {children}
    </Button>
  );
}

/** AI cannot be used right now: why, in the server's words, and the next step. */
export function AiLocked({ gives, size = 'block', access, items }: { gives: ReactNode; size?: 'block' | 'line'; access: AiAccessInfo; items?: AiItems }) {
  const { projectId, rev } = useProjectParams();
  const step = useNextAiStep(projectId, rev, items);
  const { action } = access;
  const note = size === 'line' ? 'available with AI.' : `Available with AI. ${access.message}`;
  return (
    <AiSlotView
      gives={gives}
      size={size}
      note={step.error ? <span role="alert">{errorMessage(step.error).message}</span> : note}
      action={
        action ? (
          <AiSlotButton size={size} loading={step.pending} onClick={() => step.run(action)}>
            {action.label}
          </AiSlotButton>
        ) : null
      }
    />
  );
}

/**
 * For help that is not a stored text (a question of one's own, feedback on an answer). When AI can be used it shows
 * `children`, or nothing.
 */
export function AiSlot({ gives, size, children }: { gives: ReactNode; size?: 'block' | 'line'; children?: ReactNode }) {
  const { projectId, rev } = useProjectParams();
  const state = useAiState(projectId, rev);
  if (!state.data) return null;
  if (state.data.access.state === 'ready') return children ?? null;
  return <AiLocked gives={gives} size={size} access={state.data.access} />;
}
