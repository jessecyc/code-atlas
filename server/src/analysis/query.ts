/**
 * Read-side queries over an AnalysisBundle used by the HTTP API.
 *
 * Build the index once per revision with indexBundle() and reuse it across requests;
 * additional indexes are built lazily and cached per BundleIndex (see query/ext-index.ts).
 *
 * Implementation lives in ./query/*:
 *   architecture.ts  what is inside a part, breadcrumbs
 *   graph.ts         impact, edge detail
 *   search.ts        ranked search with navigation targets
 *   annotations.ts   code annotations and symbol detail
 *   diff.ts          comparison of two versions
 */
import type { AnalysisBundle, ArchEdge, ArchNode, CodeAnnotation, Flow, FlowSummary, SearchResult, SymbolDetailResponse } from '@codeatlas/shared';
import { annotations, symbolInfo } from './query/annotations.js';
import { children, crumbs } from './query/architecture.js';
import { diff, type VersionChanges } from './query/diff.js';
import { flowSummary } from './query/ext-index.js';
import { edgeDetail, impact, type EdgeDetail } from './query/graph.js';
import { searchBundle } from './query/search.js';

export type { EdgeDetail } from './query/graph.js';

/** Indexed, cached view of a bundle (build once per revision, reuse across requests) */
export interface BundleIndex {
  bundle: AnalysisBundle;
  nodeById: Map<string, ArchNode>;
  edgeById: Map<string, ArchEdge>;
  flowById: Map<string, Flow>;
}

export function indexBundle(bundle: AnalysisBundle): BundleIndex {
  return {
    bundle,
    nodeById: new Map(bundle.nodes.map((n) => [n.id, n])),
    edgeById: new Map(bundle.edges.map((e) => [e.id, e])),
    flowById: new Map(bundle.flows.map((f) => [f.id, f])),
  };
}

/** Direct children of a node (including A4 symbols of a file), without their longer lists. */
export function getChildren(ix: BundleIndex, parentId: string): ArchNode[] {
  return children(ix, parentId);
}

/** Edge with its endpoints, underlying lower-level references and participating flows (also for an edge between two parts whose contents are connected). */
export function getEdgeDetail(ix: BundleIndex, edgeId: string): EdgeDetail | null {
  return edgeDetail(ix, edgeId);
}

/** Upstream dependents of a node (who breaks if it changes), bounded BFS */
export function impactOf(ix: BundleIndex, nodeId: string, maxDepth?: number): { nodeId: string; name: string; distance: number; via: string }[] {
  return impact(ix, nodeId, maxDepth);
}

/** Parent chain from the system root to the node (inclusive). */
export function breadcrumb(ix: BundleIndex, nodeId: string): { id: string; name: string; level: ArchNode['level'] }[] {
  return crumbs(ix, nodeId);
}

/** Ranked search: exact > prefix > token > substring (case-insensitive). types: node,file,symbol,technology,flow,entry-point,door */
export function search(ix: BundleIndex, q: string, types?: string[], limit?: number): SearchResult[] {
  return searchBundle(ix, q, types, limit);
}

export function flowSummaries(ix: BundleIndex): FlowSummary[] {
  return ix.bundle.flows.map(flowSummary);
}

/** Annotations covering line ranges of one file (symbols, nodes, routes, data access, HTTP/AI calls, flow steps, entry points). */
export function fileAnnotations(ix: BundleIndex, path: string): CodeAnnotation[] {
  return annotations(ix, path);
}

export function symbolDetail(ix: BundleIndex, symbolId: string): SymbolDetailResponse | null {
  return symbolInfo(ix, symbolId);
}

export function diffBundles(from: AnalysisBundle, to: AnalysisBundle): VersionChanges {
  return diff(from, to);
}
