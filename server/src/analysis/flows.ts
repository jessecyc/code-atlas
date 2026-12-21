/**
 * Flow builder (BRD FR-09): turns entry points into ordered, branching flows by walking the calls the code proves,
 * stitching client requests to the routes that answer them, and modelling async hand-offs (queues/jobs) explicitly.
 *
 * Implementation lives in ./flows/*:
 *   facts-parsed.ts   parser facts -> per-scope events; call-targets.ts decides which function a call runs
 *   structure.ts      nesting of these events in conditionals and try statements
 *   handlers.ts       where the code behind an entry point starts
 *   factory.ts        one flow per entry point (+ Airflow DAG / LangGraph flows), memoized for stitching
 *   walker.ts         the drawing: bounded call-graph walk
 *   trace.ts          the facts: everything that is reached, without a limit; outline.ts and effects.ts read it
 *   route-table.ts    which address answers a request (match-route.ts compares URL and pattern)
 *   address-names.ts  what an address may be called
 *   classify.ts       calls of libraries and concept detection
 *   pipelines.ts      readers for ParsedFile.extra.airflow / extra.langgraph
 *   assemble.ts       StepGraph -> Flow, flow membership on nodes/edges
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
  /** file path -> part of the project (A1): two parts that answer the same address are two servers */
  unitOfFile?: ReadonlyMap<string, string>;
  /** text of the files that were read */
  texts?: ReadonlyMap<string, string>;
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
