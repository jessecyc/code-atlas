/**
 * TanStack Query hooks for explorer data. Query keys follow ['rev', pid, rev, <resource>, ...].
 */
import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import type {
  ArchitectureResponse,
  ChildrenResponse,
  EdgeDetailResponse,
  FlowDetailResponse,
  FlowListResponse,
  LensId,
  LensResponse,
  NodeDetailResponse,
  PathResponse,
  SearchResponse,
} from '@codeatlas/shared';
import { api, getJson } from '../../lib/api';
import type { ChildrenChunk } from './model';

export function useArchitecture(pid: string, rev: string, enabled = true) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'architecture'],
    queryFn: ({ signal }) => getJson<ArchitectureResponse>(api.architecture(pid, rev), signal),
    enabled: Boolean(pid) && enabled,
    staleTime: 60_000,
  });
}

export function useLensData(pid: string, rev: string, lens: LensId, enabled = true) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'lens', lens],
    queryFn: ({ signal }) => getJson<LensResponse>(api.lens(pid, rev, lens), signal),
    enabled: Boolean(pid) && enabled && lens !== 'system',
    staleTime: 60_000,
  });
}

export interface ChildrenState {
  chunks: ChildrenChunk[];
  loading: Set<string>;
  errors: Map<string, unknown>;
  refetch: (parentId: string) => void;
}

/** Lazily fetched children for every requested parent (results kept in the query cache). */
export function useChildren(pid: string, rev: string, parents: string[], enabled = true): ChildrenState {
  const results = useQueries({
    queries: parents.map((parent) => ({
      queryKey: ['rev', pid, rev, 'children', parent],
      queryFn: ({ signal }: { signal: AbortSignal }) => getJson<ChildrenResponse>(api.children(pid, rev, parent), signal),
      enabled: Boolean(pid) && enabled,
      staleTime: 5 * 60_000,
    })),
  });
  const signature = results.map((r, i) => `${parents[i]}:${r.status}:${r.dataUpdatedAt}:${r.errorUpdatedAt}`).join('|');
  return useMemo(() => {
    const chunks: ChildrenChunk[] = [];
    const loading = new Set<string>();
    const errors = new Map<string, unknown>();
    results.forEach((r, i) => {
      const parent = parents[i];
      if (r.data) chunks.push({ parentId: parent, nodes: r.data.nodes, edges: r.data.edges });
      else if (r.isError) errors.set(parent, r.error);
      else loading.add(parent);
    });
    const refetch = (parentId: string) => {
      const idx = parents.indexOf(parentId);
      if (idx >= 0) void results[idx].refetch();
    };
    return { chunks, loading, errors, refetch };
    // signature captures every relevant change of `results`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
}

export function useNodeDetail(pid: string, rev: string, nodeId: string | null) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'node', nodeId],
    queryFn: ({ signal }) => getJson<NodeDetailResponse>(api.node(pid, rev, nodeId!), signal),
    enabled: Boolean(pid && nodeId),
    staleTime: 60_000,
  });
}

export function isAggregateEdgeId(id: string | null | undefined): boolean {
  return Boolean(id && id.startsWith('agg|'));
}

export function useEdgeDetail(pid: string, rev: string, edgeId: string | null) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'edge', edgeId],
    queryFn: ({ signal }) => getJson<EdgeDetailResponse>(api.edge(pid, rev, edgeId!), signal),
    enabled: Boolean(pid && edgeId && !isAggregateEdgeId(edgeId)),
    staleTime: 60_000,
  });
}

export function useFlowList(pid: string, rev: string, enabled = true) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'flows'],
    queryFn: ({ signal }) => getJson<FlowListResponse>(api.flows(pid, rev), signal),
    enabled: Boolean(pid) && enabled,
    staleTime: 60_000,
  });
}

export function useFlowDetail(pid: string, rev: string, flowId: string | null) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'flow', flowId],
    queryFn: ({ signal }) => getJson<FlowDetailResponse>(api.flow(pid, rev, flowId!), signal),
    enabled: Boolean(pid && flowId),
    staleTime: 60_000,
  });
}

export function usePath(pid: string, rev: string, from: string | null, to: string | null) {
  return useQuery({
    queryKey: ['rev', pid, rev, 'path', from, to],
    queryFn: ({ signal }) => getJson<PathResponse>(api.path(pid, rev, from!, to!), signal),
    enabled: Boolean(pid && from && to && from !== to),
    staleTime: 60_000,
  });
}

export function useSearch(pid: string, rev: string, q: string) {
  const query = q.trim();
  return useQuery({
    queryKey: ['rev', pid, rev, 'search', query, 'explorer'],
    queryFn: ({ signal }) => getJson<SearchResponse>(`${api.search(pid, rev, query, 'node,file,symbol,flow,technology,concept,entry-point')}&limit=12`, signal),
    enabled: Boolean(pid) && query.length >= 2,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
}
