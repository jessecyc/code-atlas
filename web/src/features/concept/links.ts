/**
 * Navigation helpers shared by the flow lab, code explorer, knowledge atlas, learning
 * workspace and the drawers. Concept targets open as an overlay on top of the current
 * view (so closing returns to the exact position); every other target uses targetUrl.
 */
import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate, useSearchParams, type To } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { ConceptSummary, NavTarget } from '@codeatlas/shared';
import { api, getJson } from '../../lib/api';
import { targetUrl, withConceptOverlay } from '../../lib/nav';
import { humanizeId } from '../learn/learnModel';

/** Link destination that opens a concept overlay while keeping the current page and its params. */
export function useConceptHref(): (conceptId: string, depth?: number) => To {
  const location = useLocation();
  return useCallback(
    (conceptId: string, depth?: number) => ({ pathname: location.pathname, search: withConceptOverlay(location.search, conceptId, depth) }),
    [location.pathname, location.search],
  );
}

/** The ?rev= pin (if any) to carry along when linking within the project. */
export function usePinnedRev(): string | null {
  const [sp] = useSearchParams();
  return sp.get('rev');
}

/** Destination for any NavTarget: concepts as overlay, everything else via targetUrl (rev pin preserved). */
export function useTargetHref(projectId: string): (t: NavTarget) => To {
  const conceptHref = useConceptHref();
  const rev = usePinnedRev();
  return useCallback(
    (t: NavTarget) => (t.type === 'concept' ? conceptHref(t.conceptId, t.depth) : targetUrl(projectId, t, rev)),
    [conceptHref, projectId, rev],
  );
}

/** Imperative version of useTargetHref (for buttons). */
export function useOpenTarget(projectId: string): (t: NavTarget) => void {
  const href = useTargetHref(projectId);
  const navigate = useNavigate();
  return useCallback((t: NavTarget) => navigate(href(t)), [href, navigate]);
}

/** True when the browser has an in-app history entry to go back to. */
export function canGoBack(): boolean {
  const st = window.history.state as { idx?: number } | null;
  return typeof st?.idx === 'number' && st.idx > 0;
}

/** Display names for library concept ids (one cached request); falls back to a humanized id. */
export function useConceptNames(): (id: string) => string {
  const q = useQuery({
    queryKey: ['concepts', 'library'],
    queryFn: ({ signal }) => getJson<{ concepts: ConceptSummary[] }>(api.concepts(), signal),
    staleTime: Infinity,
  });
  const names = useMemo(() => new Map((q.data?.concepts ?? []).map((c) => [c.id, c.name])), [q.data]);
  return useCallback((id: string) => names.get(id) ?? humanizeId(id), [names]);
}
