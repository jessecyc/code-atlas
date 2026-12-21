/**
 * Is the CodeAtlas server answering? lib/api.ts reports every request here; the shell shows one line while the server
 * is away and asks again until it is back (layout/ConnectionBand.tsx). Pages keep what they already show.
 */
import { create } from 'zustand';

interface ConnectionState {
  offline: boolean;
  setOffline: (offline: boolean) => void;
}

export const useConnection = create<ConnectionState>((set, get) => ({
  offline: false,
  setOffline: (offline) => {
    if (get().offline !== offline) set({ offline });
  },
}));
