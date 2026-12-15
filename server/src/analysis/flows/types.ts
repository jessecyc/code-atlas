/**
 * Internal types of the flow builder.
 *
 * The walker is fed by a FactProvider so the same code builds flows at analysis time
 * (from parser facts) and at query time for user-focused flows (from the stored bundle).
 */
import type { FlowStep, ParsedConditional, ParsedTryRegion, SymbolInfo } from '@codeatlas/shared';
import { config } from '../../config.js';

/**
 * Hard bounds of one call-graph walk (BRD: bounded, no infinite recursion). Configurable with
 * CODEATLAS_FLOW_MAX_DEPTH (default 8, 2..64) and CODEATLAS_FLOW_MAX_STEPS (default 80, 10..5000); see config.ts.
 */
export const MAX_DEPTH = config.flow.maxDepth;
export const MAX_STEPS = config.flow.maxSteps;

/** How a call target was determined. */
export type CallResolution = 'static' | 'inferred' | 'none';

export interface CallEvent {
  type: 'call';
  /** call-site line; null when only the symbol-level call list is known */
  line: number | null;
  callee: string;
  /** resolved target symbol id */
  target: string | null;
  resolution: CallResolution;
  /** candidate targets when resolution is ambiguous */
  candidates?: string[];
  /** why an inferred resolution was made */
  rationale?: string;
  args?: string;
  isAwait?: boolean;
}

export interface BranchEvent {
  type: 'branch';
  line: number;
  condition: string;
  outcome: 'return' | 'throw' | 'continue' | 'other';
  outcomeText?: string;
  statusCode?: number;
}

export interface DataEvent {
  type: 'data';
  line: number;
  access: 'read' | 'write' | 'unknown';
  target: string | null;
  statement: string | null;
  via: string;
  /** known resource node id (query-time provider) */
  resourceId?: string;
  edgeId?: string;
}

export interface HttpEvent {
  type: 'http';
  line: number;
  method: string | null;
  url: string | null;
  via: string;
  resourceId?: string;
  edgeId?: string;
}

export interface AiEvent {
  type: 'ai';
  line: number;
  provider: string;
  operation: string | null;
  resourceId?: string;
  edgeId?: string;
}

export interface MessagingEvent {
  type: 'messaging';
  line: number;
  kind: 'publish' | 'consume';
  channel: string | null;
  via: string;
  resourceId?: string;
  edgeId?: string;
}

export interface DynamicEvent {
  type: 'dynamic';
  line: number;
  description: string;
}

export interface ThrowEvent {
  type: 'throw';
  line: number;
  text: string;
}

export type FactEvent = CallEvent | BranchEvent | DataEvent | HttpEvent | AiEvent | MessagingEvent | DynamicEvent | ThrowEvent;

/** A walkable scope: a symbol, or the module-level code of a file ("mod:<path>"). */
export interface Scope {
  id: string;
  path: string;
  /** simple name ("createTask"), or the file name for module scope */
  name: string;
  qualifiedName: string;
  startLine: number;
  endLine: number;
  symbol?: SymbolInfo;
  isModule: boolean;
}

export interface CatchRecord {
  line: number;
  text: string;
  kind: 'try' | 'catch';
}

export interface ErrorHandlerInfo {
  symbolId: string;
  path: string;
  line: number;
  text: string;
}

/** Source of facts for the walker. */
export interface FactProvider {
  readonly revisionId: string;
  /** 'parsed' = parser facts at analysis time; 'bundle' = reconstructed from a stored bundle */
  readonly origin: 'parsed' | 'bundle';
  scope(scopeId: string): Scope | null;
  /** events of one scope, sorted by line (null lines last) */
  events(scopeId: string): FactEvent[];
  /**
   * try/catch (or try/except) records inside a scope. kind 'try': `line` is the try statement and
   * `text` contains the catch block's first statement in braces (JS); kind 'catch': `line` is the
   * catch/except clause itself (Python).
   */
  catches(scopeId: string): CatchRecord[];
  /** parameter names of a scope (from the signature) */
  params(scopeId: string): string[];
  /** error-handling middleware / exception handlers in the project */
  errorHandlers(): ErrorHandlerInfo[];
  /** project symbols with a given simple name */
  symbolsNamed(name: string): SymbolInfo[];
  /** true when `identifier` is bound to an external package import in `path` */
  isExternalRoot(path: string, identifier: string): boolean;
  /** symbols defined in a file */
  symbolsInFile(path: string): SymbolInfo[];
  /**
   * Conditional constructs (if/else, switch, ternary, match) owned by a scope, with arm line ranges.
   * Returns null when the parser of the scope's file did not record them (older/heuristic parsers);
   * providers without this method are treated the same way.
   */
  conditionals?(scopeId: string): ParsedConditional[] | null;
  /** try/catch/finally regions owned by a scope with exact line ranges; null when not recorded. */
  tryRegions?(scopeId: string): ParsedTryRegion[] | null;
}

/** Steps of an already-built flow that can be spliced into another (client-server stitching). */
export interface SpliceGraph {
  steps: FlowStep[];
  startStepId: string;
  /** dangling ends of the primary path */
  endIds: string[];
  /** last steps of error paths (catch blocks) without a response of their own */
  errorEndIds: string[];
  gaps: string[];
  routeLabel: string;
  flowName: string;
}

/** Order of facts recorded on the same line: arguments are evaluated before the call that receives them. */
export function sameLineRank(e: FactEvent): number {
  switch (e.type) {
    case 'call':
      return e.args && e.args.includes('(') ? 1 : -1;
    case 'branch':
      return 2;
    case 'throw':
      return 3;
    default:
      return 0;
  }
}

export function compareEvents(a: FactEvent, b: FactEvent): number {
  const la = a.line ?? Number.MAX_SAFE_INTEGER;
  const lb = b.line ?? Number.MAX_SAFE_INTEGER;
  if (la !== lb) return la - lb;
  // `sendJson(res, 201, { note: addNote(x) })`: a call named in another call's arguments runs first
  if (a.type === 'call' && b.type === 'call') {
    const aInB = mentions(b.args, lastSegment(a.callee));
    const bInA = mentions(a.args, lastSegment(b.callee));
    if (aInB !== bInA) return aInB ? -1 : 1;
  }
  return sameLineRank(a) - sameLineRank(b);
}

function lastSegment(callee: string): string {
  return callee.replace(/\([^()]*\)/g, '').split('.').pop()?.trim() ?? '';
}

function mentions(args: string | undefined, name: string): boolean {
  if (!args || !name || !/^[A-Za-z_$][\w$]*$/.test(name)) return false;
  return new RegExp(`(^|[^\\w$])${name.replace(/\$/g, '\\$')}\\s*\\(`).test(args);
}
