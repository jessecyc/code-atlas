/**
 * Guarded access to the concept library and read-side queries. A failing helper must never break an
 * explanation: concept lookups degrade to "not found" and queries fall back to local equivalents.
 */
import type { CodeAnnotation, Concept, EdgeDetailResponse, SearchResult, SymbolDetailResponse } from '@codeatlas/shared';
import { getConcept, listConcepts, searchConcepts } from '../knowledge/index.js';
import { breadcrumb, fileAnnotations, getEdgeDetail, impactOf, search, symbolDetail } from '../analysis/query.js';
import type { KnowledgeContext } from './types.js';
import {
  fallbackAnnotations,
  fallbackBreadcrumb,
  fallbackEdgeDetail,
  fallbackImpact,
  fallbackSearch,
  fallbackSymbolDetail,
} from './graph.js';

function attempt<T>(fn: () => T, fallback: () => T): T {
  try {
    const v = fn();
    return v === undefined ? fallback() : v;
  } catch {
    return fallback();
  }
}

export const lib = {
  concept(id: string | null | undefined): Concept | undefined {
    if (!id) return undefined;
    return attempt<Concept | undefined>(
      () => getConcept(id),
      () => undefined,
    );
  },
  search(q: string): Concept[] {
    return attempt<Concept[]>(
      () => searchConcepts(q) ?? [],
      () => [],
    );
  },
  all(): Concept[] {
    return attempt<Concept[]>(
      () => listConcepts() ?? [],
      () => [],
    );
  },
};

export const queries = {
  search(ctx: KnowledgeContext, q: string, types?: string[], limit = 30): SearchResult[] {
    return attempt(
      () => search(ctx.ix, q, types, limit),
      () => fallbackSearch(ctx, q, limit),
    );
  },
  impact(ctx: KnowledgeContext, nodeId: string, maxDepth = 3): { nodeId: string; name: string; distance: number; via: string }[] {
    return attempt(
      () => impactOf(ctx.ix, nodeId, maxDepth),
      () => fallbackImpact(ctx, nodeId, maxDepth),
    );
  },
  breadcrumb(ctx: KnowledgeContext, nodeId: string) {
    return attempt(
      () => breadcrumb(ctx.ix, nodeId),
      () => fallbackBreadcrumb(ctx, nodeId),
    );
  },
  annotations(ctx: KnowledgeContext, path: string): CodeAnnotation[] {
    return attempt(
      () => fileAnnotations(ctx.ix, path),
      () => fallbackAnnotations(ctx, path),
    );
  },
  edgeDetail(ctx: KnowledgeContext, edgeId: string): EdgeDetailResponse | null {
    return attempt(
      () => getEdgeDetail(ctx.ix, edgeId),
      () => fallbackEdgeDetail(ctx, edgeId),
    );
  },
  symbolDetail(ctx: KnowledgeContext, symbolId: string): SymbolDetailResponse | null {
    return attempt(
      () => symbolDetail(ctx.ix, symbolId),
      () => fallbackSymbolDetail(ctx, symbolId),
    );
  },
};
