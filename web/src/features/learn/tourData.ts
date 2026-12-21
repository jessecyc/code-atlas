/** The guided tour: its stops, and ticking them off. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TourResponse, TourStop } from '@codeatlas/shared';
import { getJson, insightApi, putJson } from '../../lib/api';

const tourKey = (projectId: string) => ['project', projectId, 'tour'];

export function useTour(projectId: string) {
  return useQuery({
    queryKey: tourKey(projectId),
    queryFn: ({ signal }) => getJson<TourResponse>(insightApi.tour(projectId), signal),
    enabled: Boolean(projectId),
  });
}

/** Ticks stops off (or not) at once; the server's answer follows. */
export function useTickStops(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ stopIds, done }: { stopIds: TourStop['id'][]; done: boolean }) => {
      let tour: TourResponse | undefined;
      for (const id of stopIds) tour = await putJson<TourResponse>(insightApi.tourStop(projectId, id), { done });
      return tour;
    },
    onMutate: async ({ stopIds, done }) => {
      await qc.cancelQueries({ queryKey: tourKey(projectId) });
      qc.setQueryData<TourResponse>(tourKey(projectId), (t) => (t ? { ...t, stops: t.stops.map((s) => (stopIds.includes(s.id) ? { ...s, done } : s)) } : t));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: tourKey(projectId) }),
  });
}
