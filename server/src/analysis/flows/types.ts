/**
 * Internal types of the flow builder.
 *
 * The walker is fed by a FactProvider (the facts of the parsers, see facts-parsed.ts).
 */
import type { FlowGap, FlowStep, ParsedCall, ParsedConditional, ParsedTryRegion, SymbolInfo } from '@codeatlas/shared';
import { config } from '../../config.js';
import type { GraphVisit } from './graph-runs.js';
import type { InnerFunction } from './source-text.js';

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
  /** project functions handed over as arguments */
  passes?: ParsedCall['passes'];
  /** the callee is this parameter of the enclosing function */
  param?: ParsedCall['calleeParam'];
  /** the target is one of several the code picks while it runs; every option has its own call event */
  choice?: Choice;
  /** the target runs as this node of an agent graph, which is added to it at `place` */
  visit?: GraphVisit;
  place?: { path: string; line: number };
  /** a condition that is not written around the call */
  onlyWhen?: string;
  /** what is called is a function picked from a list of them */
  runsPicked?: boolean;
  /** only these lines of the target run now */
  window?: { startLine: number; endLine: number };
}

/** One of several functions of which only one runs: a method that several classes have, `options.send ?? defaultSend`. */
export interface Choice {
  /** the call as written */
  by: string;
  /** what the picked function is called on: "system" */
  receiver: string;
  options: string[];
  /** the option this event stands for */
  option: string;
  line: number;
  /** what the pick depends on, when the code shows it */
  known?: KnownPick;
}

/** `system = build_system(req.system)`: which class comes out of build_system() for which value */
export interface KnownPick {
  /** the value that is looked at, or the function that picks */
  by: string;
  /** class -> what has to be true for it */
  when: ReadonlyMap<string, string>;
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
  /** the data is removed */
  deletes?: boolean;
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
  /** outside service, when the call itself names it and no address is written */
  service?: string;
  /** the project function called on this line that sends the request */
  wrapper?: string;
  /** a condition that is not written around the request */
  onlyWhen?: string;
  resourceId?: string;
  edgeId?: string;
}

export interface AiEvent {
  type: 'ai';
  line: number;
  provider: string;
  operation: string | null;
  model?: string | null;
  runsLocally?: boolean;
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

/** another program started on the computer */
export interface ProcessEvent {
  type: 'process';
  line: number;
  program: string | null;
  command: string | null;
  script: string | null;
  via: string;
}

/** a server of the project starts here; it is written in the file `path` */
export interface ServerEvent {
  type: 'server';
  line: number;
  path: string;
}

/** an answer written in the code, with its status and text */
export interface ResponseEvent {
  type: 'response';
  line: number;
  status: number | null;
  message: string | null;
}

/** the browser is sent to another page; null when the address is put together while running */
export interface OpenEvent {
  type: 'open';
  line: number;
  target: string | null;
}

/** where a helper sends the request whose address its callers hand over; the request itself is listed at the caller */
export interface SentEvent {
  type: 'sent';
  line: number;
}

export type FactEvent = CallEvent | BranchEvent | DataEvent | HttpEvent | AiEvent | MessagingEvent | DynamicEvent | ThrowEvent | ProcessEvent | ServerEvent | ResponseEvent | OpenEvent | SentEvent;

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
  /** the name is a variable or parameter somewhere in the file; only known while the text is at hand */
  isLocalName?(path: string, name: string): boolean;
  /** every class of the project */
  classes?(): SymbolInfo[];
  /** names behind `extends` in the header of a JavaScript class, comma separated; '' when there are none */
  classHeader?(cls: SymbolInfo): string;
  /** functions that are written in a scope but only stored or returned there; they are scopes of their own */
  storedIn?(scopeId: string): { name: string; scopeId: string }[];
  /** one line of a file, only known while the text is at hand */
  lineText?(path: string, line: number): string | undefined;
  /** functions written inside an expression of a scope around a line: a `return` there leaves only the innermost one */
  innerFunctions?(scopeId: string, line: number): InnerFunction[];
  /** what decides which class a variable holds, when the function that makes it says so */
  pickOf?(scopeId: string, receiver: string, line: number): KnownPick | null;
  /** the method a call runs, when the classes of the names before it are written down */
  methodOf?(scopeId: string, callee: string, line: number): string | null;
  /** the class of what a loop goes through one by one (`for r in self.retrievers`), when the list says so */
  elementClass?(scopeId: string, name: string, line: number): SymbolInfo | null;
  /** everything between the brackets of a call on this line; null when it does not stand there */
  argumentsAt?(path: string, line: number, callee: string): string | null;
  /** the project function a call written like this runs in a scope */
  targetOf?(scopeId: string, callee: string): string | null;
  /** objects of the class are made outside of tests, or somebody else may make them */
  canExist?(cls: SymbolInfo): boolean;
  /** an object of the class is made when a file is loaded, outside of every function */
  isMadeOnLoad?(classId: string): boolean;
  /** the outcome of a check whether something is missing that the start of the server has filled, for a request; null for any other */
  filledAtStart?(path: string, condition: string): boolean | null;
  /** functions of the project that are kept in a field of this name when an object is made */
  functionsKeptAs?(field: string): string[];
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
  gaps: FlowGap[];
  routeLabel: string;
  flowName: string;
}

/** Order of facts recorded on the same line: arguments are evaluated before the call that receives them. */
export function sameLineRank(e: FactEvent): number {
  switch (e.type) {
    case 'call':
      return e.args && e.args.includes('(') ? 1 : -1;
    case 'server':
      return -2;
    case 'branch':
      return 2;
    case 'response':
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
  if (a.type === 'call' && b.type === 'call') {
    // `sendJson(res, 201, addNote(x))`, `store().list()`: the inner call and the call that makes the receiver run first
    const aFirst = mentions(b.args, lastSegment(a.callee)) || mentions(b.callee, lastSegment(a.callee));
    const bFirst = mentions(a.args, lastSegment(b.callee)) || mentions(a.callee, lastSegment(b.callee));
    if (aFirst !== bFirst) return aFirst ? -1 : 1;
  }
  // `api("/notes")`: the request is what happens, the helper that sends it comes second
  if (a.type === 'http' && b.type === 'call' && a.wrapper === b.target) return -1;
  if (b.type === 'http' && a.type === 'call' && b.wrapper === a.target) return 1;
  return sameLineRank(a) - sameLineRank(b);
}

function lastSegment(callee: string): string {
  let plain = callee;
  for (let inner = ''; inner !== plain; ) {
    inner = plain;
    plain = plain.replace(/\([^()]*\)/g, '');
  }
  return plain.split('.').pop()?.trim() ?? '';
}

function mentions(args: string | undefined, name: string): boolean {
  if (!args || !name || !/^[A-Za-z_$][\w$]*$/.test(name)) return false;
  return new RegExp(`(^|[^\\w$])${name.replace(/\$/g, '\\$')}\\s*\\(`).test(args);
}
