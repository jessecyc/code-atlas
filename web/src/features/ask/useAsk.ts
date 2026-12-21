/** Sending a question and putting its answer where the question is. */
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { AskRequest, AskResponse, ExplainVariant } from '@codeatlas/shared';
import { api, ApiRequestError, errorMessage, postJson } from '../../lib/api';
import { useDefaultDepth } from '../../lib/hooks';
import { refreshAi } from '../ai/aiState';
import { newTurnId, useAskStore, type About, type AskTurn } from './askStore';

export interface Asking {
  ask: (question: string, about: About, variant?: ExplainVariant) => void;
  retry: (turn: AskTurn) => void;
}

async function answer(qc: QueryClient, projectId: string, rev: string, turn: AskTurn): Promise<void> {
  const { update, byProject } = useAskStore.getState();
  const change = (patch: Partial<AskTurn>) => update(projectId, (c) => ({ turns: c.turns.map((t) => (t.id === turn.id ? { ...t, ...patch } : t)) }));
  try {
    const { question, depth, variant, about } = turn;
    const body: AskRequest = { question, scope: about.scope, depth, variant, conversationId: byProject[projectId]?.conversationId ?? undefined };
    const res = await postJson<AskResponse>(api.ask(projectId, rev), body);
    change({ status: 'done', answer: res, error: undefined });
    // another conversation may have been opened meanwhile: the answer is then found under the earlier questions
    update(projectId, (c) => (c.turns.some((t) => t.id === turn.id) ? { conversationId: res.conversationId } : {}));
    void qc.invalidateQueries({ queryKey: ['project', projectId, 'conversations'] });
    void qc.invalidateQueries({ queryKey: ['ai', projectId] });
    void qc.invalidateQueries({ queryKey: ['usage'] });
  } catch (e) {
    // turned off, not allowed or limit reached since the page was loaded: the panel then shows the next step
    if (e instanceof ApiRequestError && e.code === 'ai_locked') refreshAi(qc);
    change({ status: 'error', error: errorMessage(e) });
  }
}

export function useAsk(projectId: string, rev: string): Asking {
  const qc = useQueryClient();
  const depth = useDefaultDepth();
  const { update } = useAskStore.getState();
  return {
    ask: (text, about, variant = 'default') => {
      const question = text.trim();
      if (!question) return;
      const turn: AskTurn = { id: newTurnId(), question, about, depth, variant, status: 'pending' };
      update(projectId, (c) => ({ turns: [...c.turns, turn] }));
      void answer(qc, projectId, rev, turn);
    },
    retry: (turn) => {
      update(projectId, (c) => ({ turns: c.turns.map((t) => (t.id === turn.id ? { ...t, status: 'pending', error: undefined } : t)) }));
      void answer(qc, projectId, rev, turn);
    },
  };
}
