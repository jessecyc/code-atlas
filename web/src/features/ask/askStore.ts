/**
 * Ask drawer conversation state, kept per project for the browser session so closing and
 * reopening the drawer (or moving between pages) keeps the thread. Server-side history is
 * loaded on demand from /conversations.
 */
import { create } from 'zustand';
import type { AskResponse, AskScope, Depth, ExplainVariant } from '@codeatlas/shared';

export interface AskTurn {
  id: string;
  question: string;
  variant: ExplainVariant;
  scope: AskScope;
  scopeLabel: string;
  depth: Depth;
  status: 'pending' | 'done' | 'error';
  answer?: AskResponse;
  error?: { message: string; recovery?: string };
}

export interface AskConversation {
  conversationId: string | null;
  turns: AskTurn[];
}

interface AskStore {
  byProject: Record<string, AskConversation>;
  addTurn: (projectId: string, turn: AskTurn) => void;
  updateTurn: (projectId: string, id: string, patch: Partial<AskTurn>) => void;
  setConversationId: (projectId: string, id: string | null) => void;
  replace: (projectId: string, conv: AskConversation) => void;
}

export const EMPTY_CONVERSATION: AskConversation = { conversationId: null, turns: [] };

export const useAskStore = create<AskStore>((set) => ({
  byProject: {},
  addTurn: (pid, turn) =>
    set((s) => {
      const c = s.byProject[pid] ?? EMPTY_CONVERSATION;
      return { byProject: { ...s.byProject, [pid]: { ...c, turns: [...c.turns, turn] } } };
    }),
  updateTurn: (pid, id, patch) =>
    set((s) => {
      const c = s.byProject[pid] ?? EMPTY_CONVERSATION;
      return { byProject: { ...s.byProject, [pid]: { ...c, turns: c.turns.map((t) => (t.id === id ? { ...t, ...patch } : t)) } } };
    }),
  setConversationId: (pid, id) =>
    set((s) => {
      const c = s.byProject[pid] ?? EMPTY_CONVERSATION;
      return { byProject: { ...s.byProject, [pid]: { ...c, conversationId: id } } };
    }),
  replace: (pid, conv) => set((s) => ({ byProject: { ...s.byProject, [pid]: conv } })),
}));

export function newTurnId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  return c && typeof c.randomUUID === 'function' ? c.randomUUID() : `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
