/**
 * The conversation on screen, kept per project while the page is open: closing the panel, opening another page or
 * following a source never loses it. Earlier conversations are kept by the server (EarlierQuestions).
 */
import { create } from 'zustand';
import type { AskResponse, AskScope, Depth, ExplainVariant } from '@codeatlas/shared';

/** What a question is about: what is sent, and its name on the screen. */
export interface About {
  scope: AskScope;
  label: string;
}
export const WHOLE_PROJECT: About = { scope: { type: 'project' }, label: 'the whole project' };

export interface AskTurn {
  id: string;
  question: string;
  about: About;
  depth: Depth;
  variant: ExplainVariant;
  status: 'pending' | 'done' | 'error';
  answer?: AskResponse;
  error?: { message: string; recovery?: string };
}

export interface AskConversation {
  conversationId: string | null;
  turns: AskTurn[];
  /** typed but not sent */
  draft: string;
}
export const EMPTY_CONVERSATION: AskConversation = { conversationId: null, turns: [], draft: '' };

interface AskStore {
  byProject: Record<string, AskConversation>;
  update: (projectId: string, change: (c: AskConversation) => Partial<AskConversation>) => void;
}

export const useAskStore = create<AskStore>((set) => ({
  byProject: {},
  update: (projectId, change) =>
    set((s) => {
      const now = s.byProject[projectId] ?? EMPTY_CONVERSATION;
      return { byProject: { ...s.byProject, [projectId]: { ...now, ...change(now) } } };
    }),
}));

export function useConversationOnScreen(projectId: string): AskConversation {
  return useAskStore((s) => s.byProject[projectId]) ?? EMPTY_CONVERSATION;
}

let turns = 0;
export const newTurnId = (): string => `turn-${Date.now().toString(36)}-${++turns}`;
