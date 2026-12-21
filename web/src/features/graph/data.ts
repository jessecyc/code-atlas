/** What the detailed diagram asks the server for. */
import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { ArchitectureResponse, ChildrenResponse, NodeDetailResponse, SearchResponse } from '@codeatlas/shared';
import { api, getJson } from '../../lib/api';
import type { ChildrenChunk } from './model';

export function useArchitecture(pid: string, rev: string) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'architecture'],
    queryFn: ({ signal }) => getJson<ArchitectureResponse>(api.architecture(pid, rev), signal),
    enabled: Boolean(pid),
    staleTime: 60_000,
  });
}

export interface ChildrenState {
  chunks: ChildrenChunk[];
  errors: ReadonlySet<string>;
  retry: (parentId: string) => void;
}

/** Contents of the boxes that were opened, fetched one by one and kept. */
export function useChildren(pid: string, rev: string, parents: string[]): ChildrenState {
  const results = useQueries({
    queries: parents.map((parent) => ({
      queryKey: ['rev', pid, rev, 'children', parent],
      queryFn: ({ signal }: { signal: AbortSignal }) => getJson<ChildrenResponse>(api.children(pid, rev, parent), signal),
      enabled: Boolean(pid),
      staleTime: 5 * 60_000,
    })),
  });
  // changes whenever something in `results` does, while the array itself is new on every render
  const signature = results.map((r, i) => `${parents[i]}:${r.status}:${r.dataUpdatedAt}:${r.errorUpdatedAt}`).join('|');
  return useMemo(
    () => ({
      chunks: results.flatMap((r, i) => (r.data ? [{ parentId: parents[i], nodes: r.data.nodes, edges: r.data.edges }] : [])),
      errors: new Set(parents.filter((_, i) => results[i].isError)),
      retry: (parentId: string) => void results[parents.indexOf(parentId)]?.refetch(),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
  );
}

/** One part with its place in the project and everything that is connected to it. */
export function useNodeDetail(pid: string, rev: string, nodeId: string | null) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'node', nodeId],
    queryFn: ({ signal }) => getJson<NodeDetailResponse>(api.node(pid, rev, nodeId!), signal),
    enabled: Boolean(pid && nodeId),
    staleTime: 60_000,
  });
}

export function useFindPart(pid: string, rev: string, text: string) {
  const query = text.trim();
  return useQuery({
    queryKey: ['rev', pid, rev, 'search', query, 'diagram'],
    queryFn: ({ signal }) => getJson<SearchResponse>(`${api.search(pid, rev, query, 'node,file')}&limit=10`, signal),
    enabled: Boolean(pid) && query.length >= 2,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
}
