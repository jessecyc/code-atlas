/** "Set up AI" can be opened from any page; what was waiting for it is remembered and continues afterwards. */
import { create } from 'zustand';
import type { AiGenerateRequest } from '@codeatlas/shared';

export interface AiSetupRequest {
  /** also ask to allow this project */
  projectId: string | null;
  rev?: string;
  /** texts the opener was waiting for; they are requested as soon as AI is on */
  items?: AiGenerateRequest['items'];
  /** the stored key was rejected: ask for another one */
  replaceKey?: boolean;
}

interface AiSetupState {
  request: AiSetupRequest | null;
  open: (request: AiSetupRequest) => void;
  close: () => void;
}

export const useAiSetup = create<AiSetupState>((set) => ({
  request: null,
  open: (request) => set({ request }),
  close: () => set({ request: null }),
}));
