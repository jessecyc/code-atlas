/**
 * Data hooks for project-level resources (library, demos).
 * Query keys follow the conventions in lib/hooks.ts.
 */
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { DemoInfo, ProjectListResponse, ProjectSummary } from '@codeatlas/shared';
import { api, getJson } from '../../lib/api';
import { isRunning, listFrom } from './format';

/** Active (non-archived) projects; with includeArchived, both lists merged (robust to either server semantics). */
export function useProjects(includeArchived = false) {
  return useQuery({
    queryKey: ['projects', includeArchived ? 'all' : 'active'],
    queryFn: async ({ signal }) => {
      const active = await getJson<ProjectListResponse>(`${api.projects()}?archived=false`, signal);
      let list: ProjectSummary[] = listFrom<ProjectSummary>(active, 'projects');
      if (includeArchived) {
        const archived = await getJson<ProjectListResponse>(`${api.projects()}?archived=true`, signal);
        const seen = new Set(list.map((p) => p.id));
        for (const p of listFrom<ProjectSummary>(archived, 'projects')) if (!seen.has(p.id)) list.push(p);
      } else {
        list = list.filter((p) => !p.archived);
      }
      return list;
    },
    refetchInterval: (q) => (q.state.data?.some((p) => isRunning(p.latestJob?.status)) ? 2000 : false),
  });
}

export function useDemos(enabled = true) {
  return useQuery({
    queryKey: ['demos'],
    queryFn: async ({ signal }) => listFrom<DemoInfo>(await getJson<unknown>(api.demos(), signal), 'demos'),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** Set the document title for a top-level page. (Project sections get theirs from ProjectLayout.) */
export function useDocumentTitle(title: string | null | undefined) {
  useEffect(() => {
    if (title) document.title = `${title} · CodeAtlas`;
  }, [title]);
}
