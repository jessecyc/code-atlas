/**
 * Flows traced on request ("Trace a missing flow" -> POST flows/focus). The server may
 * not persist them, so the client keeps them for this session, keyed by project+revision.
 */
import { create } from 'zustand';
import type { Flow, FlowDetailResponse } from '@codeatlas/shared';

interface FocusState {
  flows: Record<string, FlowDetailResponse>;
  put: (projectId: string, rev: string, detail: FlowDetailResponse) => void;
}

export const useFocusFlows = create<FocusState>((set) => ({
  flows: {},
  put: (projectId, rev, detail) => set((s) => ({ flows: { ...s.flows, [focusKey(projectId, rev, detail.flow.id)]: detail } })),
}));

export function focusKey(projectId: string, rev: string, flowId: string): string {
  return `${projectId}|${rev}|${flowId}`;
}

/** The focus endpoint may answer with FlowDetailResponse, { flow } or a bare Flow (or null when nothing was found). */
export function normalizeFocusResponse(res: unknown): FlowDetailResponse | null {
  if (!res || typeof res !== 'object') return null;
  const r = res as Partial<FlowDetailResponse> & Partial<Flow>;
  if (r.flow && typeof r.flow === 'object') return { flow: r.flow, nodes: r.nodes ?? [], edges: r.edges ?? [] };
  if (typeof r.id === 'string' && Array.isArray(r.steps)) return { flow: r as Flow, nodes: [], edges: [] };
  return null;
}
