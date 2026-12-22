/**
 * Shared hooks: the data of the pages (TanStack Query) and whether things may move. Query keys are hierarchical so
 * invalidation is predictable:
 *   ['projects'] | ['project', pid] | ['rev', pid, rev, <resource>, ...] | ['ai', pid, rev]
 * `rev` is the real id of the version on screen, never the word "active": two versions can then never be mixed on one
 * page, and a new version is fetched because its key is new (layout/useProjectUpdates.ts handles the rest).
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  LEVEL_DEPTH,
  levelOfDepth,
  type AppSettings,
  type Depth,
  type DoorsResponse,
  type FactsResponse,
  type HomeResponse,
  type LearnerProfile,
  type ProfilePatch,
  type ProjectDetailResponse,
  type ReadingResponse,
  type TextLevel,
} from '@codeatlas/shared';
import { useUi } from '../state/ui';
import { api, getJson, insightApi, putJson } from './api';

const RUNNING = new Set(['queued', 'importing', 'inventorying', 'mapping', 'enriching']);

export function useProject(projectId: string) {
  return useQuery({
    queryKey: ['project', projectId],
    queryFn: ({ signal }) => getJson<ProjectDetailResponse>(api.project(projectId), signal),
    enabled: Boolean(projectId),
    // another tab can read the project again: notice it on return, and now and then while the page is open
    refetchOnWindowFocus: true,
    refetchInterval: (q) => (RUNNING.has(q.state.data?.latestJob?.status ?? '') ? 1000 : 15_000),
  });
}

/** Current project and the version on screen. `pinned` is true when the address names a version with ?rev=. */
export function useProjectParams(): { projectId: string; rev: string; pinned: boolean } {
  const { projectId = '' } = useParams();
  const [sp] = useSearchParams();
  const project = useProject(projectId);
  const pinned = sp.get('rev');
  return { projectId, rev: pinned ?? project.data?.activeRevision?.id ?? 'active', pinned: Boolean(pinned) };
}

/** A result that belongs to one version of a project. */
function useOfVersion<T>(projectId: string, rev: string, key: (string | number)[], path: string, enabled = true) {
  return useQuery({
    queryKey: ['rev', projectId, rev, ...key],
    queryFn: ({ signal }) => getJson<T>(path, signal),
    enabled: Boolean(projectId) && enabled,
    staleTime: 60_000,
  });
}

/** Everything the Overview shows, in one request. */
export function useHome(projectId: string, rev: string, enabled = true) {
  return useOfVersion<HomeResponse>(projectId, rev, ['home'], insightApi.home(projectId, rev), enabled);
}
export function useDoors(projectId: string, rev: string, enabled = true) {
  return useOfVersion<DoorsResponse>(projectId, rev, ['doors'], insightApi.doors(projectId, rev), enabled);
}
export function useFacts(projectId: string, rev: string, enabled = true) {
  return useOfVersion<FactsResponse>(projectId, rev, ['facts'], insightApi.facts(projectId, rev), enabled);
}
/** What was read, file by file. */
export function useReading(projectId: string, rev: string, enabled = true) {
  return useOfVersion<ReadingResponse>(projectId, rev, ['reading'], insightApi.reading(projectId, rev), enabled);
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

/**
 * How texts are written for this reader. One choice for the whole app, remembered in the profile: choosing a level
 * anywhere (components/LevelSwitch) changes it everywhere and for the next visit.
 */
export function useTextLevel(): [TextLevel, (level: TextLevel) => void] {
  const qc = useQueryClient();
  const profile = useProfile();
  const save = useMutation({
    mutationFn: (level: TextLevel) => putJson<LearnerProfile>(api.profile(), { globalDepth: LEVEL_DEPTH[level] } satisfies ProfilePatch),
    onMutate: (level) => {
      qc.setQueryData<LearnerProfile>(['profile'], (p) => (p ? { ...p, globalDepth: LEVEL_DEPTH[level] } : p));
    },
    onSuccess: (p) => qc.setQueryData(['profile'], p),
    onError: () => void qc.invalidateQueries({ queryKey: ['profile'] }),
  });
  return [levelOfDepth(profile.data?.globalDepth ?? 1), save.mutate];
}

/** The depth requests are made with: the stored depth of the reader's text level. */
export function useDefaultDepth(): Depth {
  const [level] = useTextLevel();
  return LEVEL_DEPTH[level];
}

const LESS_MOTION = '(prefers-reduced-motion: reduce)';

