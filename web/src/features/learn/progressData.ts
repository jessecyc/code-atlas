/** Requests for the ideas of a project and what the reader has done with them. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MasteryRecord, ProgressResponse, ProgressUpdateRequest, ProjectConceptsResponse } from '@codeatlas/shared';
import { api, getJson, postJson } from '../../lib/api';

const progressKey = (projectId: string) => ['project', projectId, 'progress'];

export function useProgress(projectId: string) {
  return useQuery({
    queryKey: progressKey(projectId),
    queryFn: ({ signal }) => getJson<ProgressResponse>(api.progress(projectId), signal),
    enabled: Boolean(projectId),
  });
}

export function useProjectIdeas(projectId: string, rev: string) {
  return useQuery({
    queryKey: ['rev', projectId, rev, 'concepts'],
    queryFn: ({ signal }) => getJson<ProjectConceptsResponse>(api.projectConcepts(projectId, rev), signal),
    enabled: Boolean(projectId),
    staleTime: 60_000,
  });
}

/** After anything that changes progress. */
export function useRefreshProgress(projectId: string): () => void {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: progressKey(projectId) });
}

export function useUpdateProgress(projectId: string) {
  const refresh = useRefreshProgress(projectId);
  return useMutation({
    mutationFn: ({ ideaId, ...body }: ProgressUpdateRequest & { ideaId: string }) => postJson<MasteryRecord>(api.progressSubject(projectId, ideaId), body),
    onSuccess: refresh,
  });
}

export type ReviewChoice = { action: 'snooze'; days: number } | { action: 'off' } | { action: 'on' };

/** When an idea comes back: later, not at all, or again. */
export function useReviewChoice(projectId: string) {
  const refresh = useRefreshProgress(projectId);
  return useMutation({
    mutationFn: ({ ideaId, ...choice }: ReviewChoice & { ideaId: string }) => postJson<MasteryRecord>(`${api.progressSubject(projectId, ideaId)}/review`, choice),
    onSuccess: refresh,
  });
}
