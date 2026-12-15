/**
 * Flow builder (BRD FR-09): turns significant entry points into ordered, branching,
 * evidence-linked flows by walking the resolved call graph, stitching client fetch calls
 * to matching backend routes, and modelling async hand-offs (queues/jobs) explicitly.
 *
 * Implementation lives in ./flows/*:
 *   factory.ts       one flow per entry point (+ Airflow DAG / LangGraph flows), memoized for stitching
 *   walker.ts        bounded call-graph walk (depth <= 6, <= 40 steps, cycles -> loop steps)
 *   facts-parsed.ts  parser facts -> per-scope events, call resolution (static / inferred)
 *   classify.ts      unresolved-call classification and concept detection
 *   match-route.ts   client URL <-> route pattern matching
 *   pipelines.ts     readers for ParsedFile.extra.airflow / extra.langgraph
 *   assemble.ts      StepGraph -> Flow, purpose sentence, flow membership on nodes/edges
 */
import type { AnalysisIssue, ArchEdge, ArchNode, EntryPoint, Flow, ParsedFile, SymbolInfo } from '@codeatlas/shared';
import { FlowFactory } from './flows/factory.js';
import { matchRouteScore } from './flows/match-route.js';

export { attachFlowsToGraph } from './flows/assemble.js';

export interface FlowBuildInput {
  revisionId: string;
  parsed: ParsedFile[];
  /** all symbols by id */
  symbols: Map<string, SymbolInfo>;
  /** nodes built so far (A0..A4) */
  nodes: ArchNode[];
  edges: ArchEdge[];
  /** all entry points (flowId null on input) */
  entryPoints: EntryPoint[];
  /** file path -> component (A2) node id */
  componentOfFile: Map<string, string>;
}

export interface FlowBuildResult {
  flows: Flow[];
  /** same entry points with flowId or unmappedReason set */
  entryPoints: EntryPoint[];
  issues: AnalysisIssue[];
}

export function buildFlows(input: FlowBuildInput): FlowBuildResult {
  const factory = new FlowFactory(input);
  const { flows, entryPoints } = factory.buildAll();
  return { flows, entryPoints, issues: factory.issues };
}

/** Match a client-side URL (e.g. "/api/tasks/" + id, `/api/tasks/${id}`) to a route pattern ("/api/tasks/:id"). Returns a score 0..1. */
export function matchRoute(url: string, method: string | null, routePath: string, routeMethod: string): number {
  return matchRouteScore(url, method, routePath, routeMethod);
}
