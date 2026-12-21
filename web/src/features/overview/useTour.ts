/** Which stops of the guided tour are done (GET and PUT /learning/tour). Without an answer nothing counts as done. */
import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TourResponse, TourStop } from '@codeatlas/shared';
import { getJson, insightApi, putJson } from '../../lib/api';

export function useTour(projectId: string) {
  const qc = useQueryClient();
  const key = ['project', projectId, 'tour'];
  const tour = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getJson<TourResponse>(insightApi.tour(projectId), signal),
    retry: false,
  });
  const { mutate } = useMutation({
    mutationFn: (stop: TourStop['id']) => putJson<TourResponse>(insightApi.tourStop(projectId, stop), { done: true }),
    onSuccess: (answer) => qc.setQueryData(key, answer),
  });
  const stops = tour.data?.stops;
  return {
    isDone: (stop: TourStop['id']) => Boolean(stops?.find((s) => s.id === stop)?.done),
    markDone: useCallback((stop: TourStop['id']) => mutate(stop), [mutate]),
  };
}
