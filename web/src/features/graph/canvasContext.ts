/**
 * Canvas-local interaction state shared with custom node/edge components.
 *  - Hover state lives in a tiny zustand store so only the hovered element re-renders.
 *  - Actions (expand/collapse/select) are provided through a stable React context.
 */
import { createContext, useContext } from 'react';
import { create } from 'zustand';
import type { GraphData, LayoutDirection } from './types';

interface HoverState {
  node: string | null;
  edge: string | null;
  setNode: (id: string | null) => void;
  setEdge: (id: string | null) => void;
}

export const useCanvasHover = create<HoverState>((set) => ({
  node: null,
  edge: null,
  setNode: (node) => set({ node }),
  setEdge: (edge) => set({ edge }),
}));

/** Where an expand/collapse came from: an in-node button keeps keyboard focus on the equivalent button afterwards. */
export type ToggleOrigin = 'button' | 'node';

export interface CanvasActions {
  expand: (id: string, origin?: ToggleOrigin) => void;
  collapse: (id: string, origin?: ToggleOrigin) => void;
  select: (id: string) => void;
  retryChildren: (id: string) => void;
}

export interface CanvasContextValue {
  actions: CanvasActions;
  direction: LayoutDirection;
  data: GraphData | null;
  /** parent ids whose children failed to load */
  childErrors: ReadonlySet<string>;
}

const noop = () => {};

export const CanvasContext = createContext<CanvasContextValue>({
  actions: { expand: noop, collapse: noop, select: noop, retryChildren: noop },
  direction: 'RIGHT',
  data: null,
  childErrors: new Set(),
});

export function useCanvasContext(): CanvasContextValue {
  return useContext(CanvasContext);
}
