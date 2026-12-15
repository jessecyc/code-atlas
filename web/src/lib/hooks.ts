/**
 * Shared data hooks (TanStack Query). Query keys are hierarchical so invalidation is predictable:
 *   ['projects'] | ['project', pid] | ['rev', pid, rev, <resource>, ...]
 */
import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import type { Depth, LearnerProfile, OverviewResponse, ProjectDetailResponse, AppSettings } from '@codeatlas/shared';
import { api, getJson } from './api';
import { useUi } from '../state/ui';

/** Current project id + revision ("active" unless pinned with ?rev=) */
export function useProjectParams(): { projectId: string; rev: string; pinned: boolean } {
  const { projectId = '' } = useParams();
  const [sp] = useSearchParams();
  const pinned = sp.get('rev');
  return { projectId, rev: pinned ?? 'active', pinned: Boolean(pinned) };
}

export function useProject(projectId: string) {
  return useQuery({
    queryKey: ['project', projectId],
    queryFn: ({ signal }) => getJson<ProjectDetailResponse>(api.project(projectId), signal),
    enabled: Boolean(projectId),
    refetchInterval: (q) => {
      const s = q.state.data?.latestJob?.status;
      return s && ['queued', 'importing', 'inventorying', 'mapping', 'enriching'].includes(s) ? 1000 : false;
    },
  });
}

export function useOverview(projectId: string, rev: string, enabled = true) {
  return useQuery({
    queryKey: ['rev', projectId, rev, 'overview'],
    queryFn: ({ signal }) => getJson<OverviewResponse>(api.overview(projectId, rev), signal),
    enabled: Boolean(projectId) && enabled,
  });
}

export function useProfile() {
  return useQuery({
    queryKey: ['profile'],
    queryFn: ({ signal }) => getJson<LearnerProfile>(api.profile(), signal),
    staleTime: 30_000,
  });
}

export function useSettings() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: ({ signal }) => getJson<AppSettings>(api.settings(), signal),
    staleTime: 30_000,
  });
}

/** Depth to request by default: session override (top bar) > profile global depth > D1 */
export function useDefaultDepth(): Depth {
  const sessionDepth = useUi((s) => s.sessionDepth);
  const { data } = useProfile();
  return sessionDepth ?? data?.globalDepth ?? 1;
}
