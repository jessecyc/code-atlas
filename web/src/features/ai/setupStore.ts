/** "Set up AI" can be opened from any page. */
import { create } from 'zustand';

export interface AiSetupRequest {
  /** also ask to allow this project */
  projectId: string | null;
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
