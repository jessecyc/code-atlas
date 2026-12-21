/**
 * Links between the pages and the ideas: an idea opens on top of the current page, so closing it returns to the exact
 * place; every other target is a page of its own.
 */
import { useCallback, useMemo } from 'react';
import { useLocation, useSearchParams, type To } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { levelOfDepth, type ConceptSummary, type InsightTarget, type TextLevel } from '@codeatlas/shared';
import { api, getJson } from '../../lib/api';
import { targetUrl, withConceptOverlay } from '../../lib/nav';

/** Address that opens an idea on the current page. A number is a depth (0..5) as the server stores it. */
export function useConceptHref(): (conceptId: string, level?: TextLevel | number) => To {
  const { pathname, search } = useLocation();
  return useCallback(
    (conceptId, level) => ({ pathname, search: withConceptOverlay(search, conceptId, typeof level === 'number' ? levelOfDepth(level) : level) }),
    [pathname, search],
  );
}

/** The version named in the address, to carry along when linking within the project. */
function usePinnedRev(): string | null {
  const [sp] = useSearchParams();
  return sp.get('rev');
}

/** Address of any target: ideas on top of this page, everything else a page. */
export function useTargetHref(projectId: string): (t: InsightTarget) => To {
  const conceptHref = useConceptHref();
  const rev = usePinnedRev();
  return useCallback((t) => (t.type === 'concept' ? conceptHref(t.conceptId, t.depth) : targetUrl(projectId, t, rev)), [conceptHref, projectId, rev]);
}

/** Every idea of the library (asked for once). */
export function useIdeaLibrary() {
  return useQuery({
    queryKey: ['concepts', 'library'],
    queryFn: ({ signal }) => getJson<{ concepts: ConceptSummary[] }>(api.concepts(), signal),
    staleTime: Infinity,
  });
}

/** Names of ideas by id; until the library has arrived, the id in readable form ("concept:rest-api" -> "Rest api"). */
export function useConceptNames(): (id: string) => string {
  const library = useIdeaLibrary();
  const names = useMemo(() => new Map((library.data?.concepts ?? []).map((c) => [c.id, c.name])), [library.data]);
  return useCallback((id) => names.get(id) ?? readableId(id), [names]);
}

function readableId(id: string): string {
  const words = id.replace(/^concept:/, '').replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
