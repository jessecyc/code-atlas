/**
 * Intermediate, deterministic per-file facts produced by language parsers and
 * consumed by the architecture / flow builders. Server-internal, but kept in
 * the shared package so parser and builder modules agree on one contract.
 *
 * All line numbers are 1-based. Paths are POSIX-style, relative to the snapshot root.
 */

import type { SymbolInfo } from './model.js';

export interface ParsedImport {
  /** module specifier as written, e.g. "./db", "express", "app.services.search" */
  specifier: string;
  /** imported names (default import as "default", namespace as "*") */
  names: string[];
  line: number;
  kind: 'static' | 'dynamic' | 'require' | 'from-import' | 'import';
  /** resolved snapshot path for internal imports; null when unresolved/external */
  resolvedPath: string | null;
  isExternal: boolean;
  /** package / top-level module name for external imports ("express", "numpy", "@scope/pkg") */
  packageName: string | null;
  /** true when the specifier is computed at runtime (dynamic import with non-literal) */
  isDynamic: boolean;
  typeOnly?: boolean;
}

export interface ParsedCall {
  /** enclosing symbol id (sym:...) or null at module level */
  fromSymbolId: string | null;
  /** callee expression text, e.g. "db.prepare", "validateTask", "self.repo.save" */
  callee: string;
  line: number;
  /** resolved target symbol id when determinable (filled by parser or builder) */
  resolvedSymbolId: string | null;
  /** argument preview (first ~80 chars), for flow step descriptions */
  argsPreview?: string;
  isAwait?: boolean;
}

export interface ParsedRoute {
  method: string; // GET, POST, ..., ALL, or 'WS'
  path: string;
  /** handler symbol id if resolvable, else handler expression text */
  handlerSymbolId: string | null;
  handlerText: string;
  line: number;
  /** express | fastify | koa | hono | next | flask | fastapi | django | aiohttp | http | other */
  framework: string;
  /** symbol id of the enclosing router/app variable if any */
  routerName?: string;
  /** additional middleware expressions applied (e.g. validate, auth) */
  middleware: string[];
  /**
   * For routes dispatched manually inside one handler (node:http `if (req.method === 'GET' && req.url === '/x') {...}`),
   * the line range of the branch body that serves this route; flows start and end inside it.
   */
  bodyRange?: { startLine: number; endLine: number };
}

export interface ParsedHttpCall {
  method: string | null;
  /** literal or template URL text; may be partial */
  url: string | null;
  line: number;
  /** fetch | axios | requests | httpx | aiohttp | urllib | other */
  via: string;
  fromSymbolId: string | null;
}

export interface ParsedDataAccess {
  kind: 'read' | 'write' | 'unknown';
  /** table/collection/key name when literal, else null */
  target: string | null;
  /** SQL text preview or ORM method */
  statement: string | null;
  line: number;
  /** sqlite | better-sqlite3 | pg | mysql | prisma | sqlalchemy | sqlite3 | mongodb | redis | fs | pandas | other */
  via: string;
  fromSymbolId: string | null;
}

export interface ParsedUiHandler {
  /** event name, e.g. "submit", "click", "onClick" */
  event: string;
  /** element selector / component name when literal */
  element: string | null;
  handlerSymbolId: string | null;
  handlerText: string;
  line: number;
  /** visible label of the control when known: button/link text, aria-label, title, placeholder */
  label?: string | null;
  /** true for DOM/intrinsic elements (lowercase JSX tags, DOM nodes); false for props passed to custom components */
  intrinsic?: boolean;
  /** enclosing UI component name (React component / Vue component) when known */
  componentName?: string | null;
  /** false for trivial local-state handlers that should not become significant entry points */
  significant?: boolean;
}

export interface ParsedCliCommand {
  name: string;
  /** argparse | click | typer | commander | yargs | process.argv | __main__ | bin */
  framework: string;
  handlerSymbolId: string | null;
  line: number;
}

export interface ParsedJob {
  name: string;
  /** cron expression / schedule text when literal */
  schedule: string | null;
  /** airflow | celery | apscheduler | node-cron | setInterval | github-actions | other */
  framework: string;
  handlerSymbolId: string | null;
  line: number;
}

export interface ParsedMessaging {
  kind: 'publish' | 'consume';
  /** topic / queue / channel name when literal */
  channel: string | null;
  /** kafka | rabbitmq | redis | sqs | pubsub | eventemitter | other */
  via: string;
  line: number;
  fromSymbolId: string | null;
}

export interface ParsedAiCall {
  /** anthropic | openai | langchain | langgraph | huggingface | sentence-transformers | other */
  provider: string;
  /** e.g. "messages.create", "embeddings" */
  operation: string | null;
  line: number;
  fromSymbolId: string | null;
}

export interface ParsedEnvVar {
  name: string;
  line: number;
}

export interface ParsedBranch {
  /** enclosing symbol */
  symbolId: string;
  /** condition text, trimmed to ~120 chars */
  condition: string;
  line: number;
  /** what happens in the branch when it is an early exit */
  outcome: 'return' | 'throw' | 'continue' | 'other';
  /** for return/throw: expression preview, e.g. "res.status(400).json(...)" */
  outcomeText?: string;
  /** e.g. HTTP status code literal found in the branch */
  statusCode?: number;
}

/**
 * One arm of a conditional construct (if/else-if/else, switch case, ternary side, match case).
 * Facts (calls, data access, HTTP, AI, messaging, branches) whose line falls inside [startLine, endLine]
 * only happen when this arm is taken (containment is decided by line ranges; nested conditionals nest).
 */
export interface ParsedConditionalArm {
  /** stable id within the file, e.g. "<symbolId>@<line>:<armIndex>" */
  id: string;
  /** human-readable arm label: the condition for if/else-if arms ("!result.success"), "else", "case 'GET'", "default", "then"/"else" for ternaries */
  label: string;
  startLine: number;
  endLine: number;
  /** how the arm ends, when it always leaves the enclosing block */
  exits: 'return' | 'throw' | 'continue' | 'break' | null;
}

export interface ParsedConditional {
  /** enclosing symbol id (or "file:<path>" at module level) */
  symbolId: string;
  kind: 'if' | 'switch' | 'ternary' | 'match' | 'logical';
  line: number;
  /** tested expression text (trimmed ~120 chars); for switch/match the discriminant */
  condition: string;
  arms: ParsedConditionalArm[];
}

/** A try statement with its handler line ranges (exact, from the syntax tree). */
export interface ParsedTryRegion {
  symbolId: string;
  tryStart: number;
  tryEnd: number;
  catches: { startLine: number; endLine: number; param: string | null; types: string[] }[];
  finally: { startLine: number; endLine: number } | null;
}

export interface ParsedErrorHandling {
  symbolId: string;
  kind: 'try-catch' | 'throw' | 'error-middleware' | 'except' | 'raise' | 'finally';
  line: number;
  text: string;
}

export interface ParsedDynamic {
  line: number;
  description: string;
}

export interface ParsedFile {
  path: string;
  language: string;
  /** parser used, e.g. "typescript-compiler-api", "python-ast", "heuristic" */
  parser: string;
  /** set when parsing failed (file is then reported with status 'error' or degraded) */
  parseError: string | null;
  imports: ParsedImport[];
  /** exported names */
  exports: string[];
  symbols: SymbolInfo[];
  calls: ParsedCall[];
  routes: ParsedRoute[];
  httpCalls: ParsedHttpCall[];
  dataAccess: ParsedDataAccess[];
  uiHandlers: ParsedUiHandler[];
  cliCommands: ParsedCliCommand[];
  jobs: ParsedJob[];
  messaging: ParsedMessaging[];
  aiCalls: ParsedAiCall[];
  envVars: ParsedEnvVar[];
  branches: ParsedBranch[];
  errorHandling: ParsedErrorHandling[];
  /** all conditional constructs with arm line ranges (optional: older parsers may omit) */
  conditionals?: ParsedConditional[];
  /** try/catch/finally regions with exact line ranges (optional) */
  tryRegions?: ParsedTryRegion[];
  dynamic: ParsedDynamic[];
  /** module docstring / leading file comment (first paragraph) */
  moduleDoc: string | null;
  /** true when file has `if __name__ == "__main__"` or is a node bin / script entry */
  isMainModule: boolean;
  /** SQL files: created tables; notebooks: cell count etc. */
  extra?: Record<string, unknown>;
}

/** Manifest facts (package.json, requirements.txt, pyproject.toml, Pipfile, setup.cfg, ...) */
export interface ManifestDependency {
  name: string;
  versionSpec: string | null;
  scope: 'runtime' | 'build' | 'test' | 'dev' | 'unknown';
  manifestPath: string;
  line: number | null;
  ecosystem: 'npm' | 'pypi' | 'other';
}

export interface ManifestInfo {
  path: string;
  ecosystem: 'npm' | 'pypi' | 'docker' | 'compose' | 'ci' | 'other';
  /** package name, description */
  name: string | null;
  description: string | null;
  dependencies: ManifestDependency[];
  /** npm scripts / console_scripts / Makefile targets: name -> command text (never executed) */
  scripts: { name: string; command: string; line: number | null }[];
  /** bin / main / module / entry fields resolved to paths */
  entryFiles: string[];
  /** workspaces (npm) or packages (monorepo) */
  workspaces: string[];
}
