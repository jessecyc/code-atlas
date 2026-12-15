/**
 * Read-side queries over an AnalysisBundle used by the HTTP API.
 *
 * Build the index once per revision with indexBundle() and reuse it across requests;
 * additional indexes are built lazily and cached per BundleIndex (see query/ext-index.ts).
 *
 * Implementation lives in ./query/*:
 *   architecture.ts  whole-system map, children, breadcrumbs
 *   lens.ts          lens graphs (system, dependency, data, deployment, schema, state, flow, knowledge, change)
 *   graph.ts         path tracing, impact, edge detail
 *   search.ts        ranked search with navigation targets
 *   annotations.ts   code annotations and symbol detail
 *   coverage.ts      flow summaries and drillable coverage
 *   diff.ts          revision comparison
 *   focus.ts         user-focused flows (same walker as the analysis-time flow builder)
 */
import type {
  AnalysisBundle,
  ArchitectureResponse,
  ChildrenResponse,
  CodeAnnotation,
  CoverageResponse,
  EdgeDetailResponse,
  FlowSummary,
  LensId,
  LensResponse,
  PathResponse,
  RevisionDiff,
  SearchResult,
  SymbolDetailResponse,
  ArchNode,
  ArchEdge,
  Flow,
} from '@codeatlas/shared';
import { annotations, symbolInfo } from './query/annotations.js';
import { architecture, children, crumbs } from './query/architecture.js';
import { coverage, summaries } from './query/coverage.js';
import { diff } from './query/diff.js';
import { focus } from './query/focus.js';
import { edgeDetail, impact, path } from './query/graph.js';
import { lens } from './query/lens.js';
import { searchBundle } from './query/search.js';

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

/** Nodes A0..A3 (+ stores/externals) and the edges among them; A3 omitted above opts.maxNodes (default 1500). */
export function getArchitecture(ix: BundleIndex, opts?: { maxNodes?: number }): ArchitectureResponse {
  return architecture(ix, opts);
}

/** Direct children of a node (including A4 symbols of a file) and edges among them / to the parent's siblings. */
export function getChildren(ix: BundleIndex, parentId: string): ChildrenResponse {
  return children(ix, parentId);
}

/** Lens graph; knowledge lens concept payload is filled by the caller (needs concept library + mastery) */
export function getLens(ix: BundleIndex, lensId: LensId): LensResponse {
  return lens(ix, lensId);
}

/** Edge with its endpoints, underlying lower-level references and participating flows (also for lens-aggregated edge ids). */
export function getEdgeDetail(ix: BundleIndex, edgeId: string): EdgeDetailResponse | null {
  return edgeDetail(ix, edgeId);
}

/** Directed path first; then paths between contained elements; then ignoring direction; otherwise says no path is known. */
export function findPath(ix: BundleIndex, from: string, to: string): PathResponse {
  return path(ix, from, to);
}

/** Upstream dependents of a node (who breaks if it changes), bounded BFS */
export function impactOf(ix: BundleIndex, nodeId: string, maxDepth?: number): { nodeId: string; name: string; distance: number; via: string }[] {
  return impact(ix, nodeId, maxDepth);
}

/** Parent chain from the system root to the node (inclusive). */
export function breadcrumb(ix: BundleIndex, nodeId: string): { id: string; name: string; level: ArchNode['level'] }[] {
  return crumbs(ix, nodeId);
}

/** Ranked search: exact > prefix > token > substring (case-insensitive). types: node,file,symbol,technology,concept,flow,entry-point */
export function search(ix: BundleIndex, q: string, types?: string[], limit?: number): SearchResult[] {
  return searchBundle(ix, q, types, limit);
}

export function flowSummaries(ix: BundleIndex): FlowSummary[] {
  return summaries(ix);
}

/** Annotations covering line ranges of one file (symbols, nodes, routes, data access, HTTP/AI calls, flow steps, entry points, concepts). */
export function fileAnnotations(ix: BundleIndex, path: string): CodeAnnotation[] {
  return annotations(ix, path);
}

export function symbolDetail(ix: BundleIndex, symbolId: string): SymbolDetailResponse | null {
  return symbolInfo(ix, symbolId);
}

export function coverageDetail(ix: BundleIndex): CoverageResponse {
  return coverage(ix);
}

/** Compare two revisions by stable ids; review flags filled by caller from mastery records */
export function diffBundles(from: AnalysisBundle, to: AnalysisBundle, projectId: string): RevisionDiff {
  return diff(from, to, projectId);
}

/** Build a focused flow from a user-chosen start node (and optional end node) using the call graph */
export function focusFlow(ix: BundleIndex, startNodeId: string, endNodeId?: string, name?: string): Flow | null {
  return focus(ix, startNodeId, endNodeId, name);
}
