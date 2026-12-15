/**
 * Data hooks for project-level resources (library, demos, workspace items, progress).
 * Query keys follow the conventions in lib/hooks.ts.
 */
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type {
  ArchitectureResponse,
  Bookmark,
  ConversationSummary,
  CoverageResponse,
  DemoInfo,
  Feedback,
  Note,
  ProgressResponse,
  ProjectListResponse,
  ProjectSummary,
} from '@codeatlas/shared';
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

export function useBookmarks(projectId: string) {
  return useQuery({
    queryKey: ['project', projectId, 'bookmarks'],
    queryFn: async ({ signal }) => listFrom<Bookmark>(await getJson<unknown>(api.bookmarks(projectId), signal), 'bookmarks'),
    enabled: Boolean(projectId),
  });
}

export function useNotes(projectId: string) {
  return useQuery({
    queryKey: ['project', projectId, 'notes'],
    queryFn: async ({ signal }) => listFrom<Note>(await getJson<unknown>(api.notes(projectId), signal), 'notes'),
    enabled: Boolean(projectId),
  });
}

export function useFeedbackList(projectId: string) {
  return useQuery({
    queryKey: ['project', projectId, 'feedback'],
    queryFn: async ({ signal }) => listFrom<Feedback>(await getJson<unknown>(api.feedback(projectId), signal), 'feedback'),
    enabled: Boolean(projectId),
  });
}

export function useConversations(projectId: string) {
  return useQuery({
    queryKey: ['project', projectId, 'conversations'],
    queryFn: async ({ signal }) => listFrom<ConversationSummary>(await getJson<unknown>(api.conversations(projectId), signal), 'conversations'),
    enabled: Boolean(projectId),
  });
}

export function useProgress(projectId: string, enabled = true) {
  return useQuery({
    queryKey: ['project', projectId, 'progress'],
    queryFn: ({ signal }) => getJson<ProgressResponse>(api.progress(projectId), signal),
    enabled: Boolean(projectId) && enabled,
  });
}

export function useArchitecture(projectId: string, rev: string, enabled = true) {
  return useQuery({
    queryKey: ['rev', projectId, rev, 'architecture'],
    queryFn: ({ signal }) => getJson<ArchitectureResponse>(api.architecture(projectId, rev), signal),
    enabled: Boolean(projectId) && enabled,
    staleTime: 60_000,
  });
}

export function useCoverage(projectId: string, rev: string, enabled = true) {
  return useQuery({
    queryKey: ['rev', projectId, rev, 'coverage'],
    queryFn: ({ signal }) => getJson<CoverageResponse>(api.coverage(projectId, rev), signal),
    enabled: Boolean(projectId) && enabled,
  });
}

/** Set the document title for a top-level page. (Project sections get theirs from ProjectLayout.) */
export function useDocumentTitle(title: string | null | undefined) {
  useEffect(() => {
    if (title) document.title = `${title} · CodeAtlas`;
  }, [title]);
}

/** Scroll to the element named by location.hash once `ready` (React Router does not do this). */
export function useHashScroll(ready: boolean) {
  const { hash } = useLocation();
  useEffect(() => {
    if (!ready || !hash) return;
    const t = setTimeout(() => {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (!el) return;
      el.scrollIntoView({ block: 'start' });
      const focusable = el.querySelector<HTMLElement>('h2, h3, summary');
      if (focusable) {
        if (!focusable.hasAttribute('tabindex') && focusable.tagName !== 'SUMMARY') focusable.setAttribute('tabindex', '-1');
        focusable.focus({ preventScroll: true });
      }
    }, 50);
    return () => clearTimeout(t);
  }, [ready, hash]);
}
