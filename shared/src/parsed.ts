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
  /** the address is answered by a route of this project (`import "/vendor/marked.js"`): where that route is */
  servedBy?: { path: string; line: number; route: string };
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
  /**
   * Project functions handed over as arguments (`sse(work)`, `run({ onDone: finish })`): the callee may run them.
   * `name` is the keyword or the property of an options object; `index` is null for a keyword argument.
   */
  passes?: { index: number | null; name: string | null; symbolId: string }[];
  /** the callee is this parameter of the enclosing function: what runs is decided by the caller (match with `passes`) */
  calleeParam?: { index: number; name: string };
  /**
   * The callee is a property of the enclosing component (`onSave(id)`) and the only place that uses the component hands
   * in this function. Kept apart from `resolvedSymbolId`: the component does not depend on the code that uses it.
   */
  handedInSymbolId?: string;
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
  /** the name other code uses instead of the address: `path("new/", view, name="post_new")` */
  name?: string;
  /** symbol id of the enclosing router/app variable if any */
  routerName?: string;
  /** additional middleware expressions applied (e.g. validate, auth) */
  middleware: string[];
  /**
   * For routes dispatched manually inside one handler (node:http `if (req.method === 'GET' && req.url === '/x') {...}`),
   * the line range of the branch body that serves this route; flows start and end inside it.
   */
  bodyRange?: { startLine: number; endLine: number };
  /** how many entries at the start of `middleware` apply to every route of the server or router (`app.use(fn)`) */
  sharedMiddleware?: number;
  /** the one file this route sends: a project file, or a file of an installed package */
  serves?: { file: string | null; packageName: string | null };
}

/** An answer written in the code: `res.status(404).json({ error: "..." })`, `raise HTTPException(404, "...")`. */
export interface ParsedResponse {
  /** null when it is decided while running */
  status: number | null;
  /** literal text given to the caller; a part that is filled in while running is written as "…" */
  message: string | null;
  line: number;
  /** function the answer is written in (a helper that only passes on its own parameters has one entry per caller) */
  fromSymbolId: string | null;
}

export interface ParsedHttpCall {
  method: string | null;
  /** literal or template URL text; may be partial */
  url: string | null;
  line: number;
  /** fetch | axios | requests | httpx | aiohttp | urllib | other */
  via: string;
  fromSymbolId: string | null;
  /** the project function called on this line that sends the request; the request inside it is the same one */
  wrapperSymbolId?: string;
  /** inside such a function: the address is handed in by its callers, and each caller has its own entry */
  addressFromCaller?: boolean;
  /** outside service reached through its own library, which writes no address: `stripe.customers.create()` */
  service?: string;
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
  /** the data is removed (DELETE, unlink, removeItem); `kind` is 'write' then */
  deletes?: boolean;
}

/** Another program started on the computer (child_process, subprocess, os.system ...). */
export interface ParsedProcessStart {
  /** program name when it is written in the code ("git", "npm", "node"); null when decided while running */
  program: string | null;
  /** command as written; a part that is filled in while running is written as "…" */
  command: string | null;
  /** project file the program runs, when known */
  script: string | null;
  line: number;
  /** spawn | spawnSync | exec | subprocess.run | os.system ... */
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
  /** visible label of the control, exactly as written: button/link text, aria-label, title, placeholder */
  label?: string | null;
  /** where the label is written; 'label' is the text of a <label> that belongs to the field */
  labelFrom?: 'text' | 'aria-label' | 'title' | 'placeholder' | 'label' | 'value' | 'alt' | null;
  labelLine?: number;
  /** the file `labelLine` is in, when the text is written in another file: a shared button component, a page found by id */
  labelPath?: string;
  /** the texts the control switches between (`busy ? "Saving" : "Save"`); `label` joins them with " / " */
  labelOptions?: string[];
  /** part of the text is filled in while running and is missing from `label` */
  labelPartial?: boolean;
  /**
   * true for a real control on the page: a DOM element, or a component of the project that was followed to the DOM
   * element it draws (see `control`); false for a property handed to any other component
   */
  intrinsic?: boolean;
  /** HTML tag of the control when known: "button", "input", "form" ... */
  control?: string | null;
  /**
   * the handler is only a property (or parameter) of the enclosing component or function: what happens is decided where
   * it is used. Those places have their own entries when the property was followed to this control
   */
  fromProp?: string | null;
  /** the lines that run when there is no handler function (`if st.button("Ask"):`) */
  bodyRange?: { startLine: number; endLine: number };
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
  /** the author's help text, exactly as written (help=, description, or the first paragraph of the docstring) */
  help?: string | null;
  helpLine?: number;
  /** program or command group this is a command of ("notes_evals" for `notes_evals run`) */
  parent?: string | null;
  /** the branch that runs this command when all commands share one function (`if args.command == "run":`) */
  bodyRange?: { startLine: number; endLine: number };
}

export interface ParsedJob {
  name: string;
  /** cron expression / schedule text when literal */
  schedule: string | null;
  /** airflow | celery | apscheduler | node-cron | github-actions | other; 'timer' for setInterval, which is not a scheduled job */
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
  /**
   * The service or model family the call is proven to go to: the receiver was created from an import of its package.
   * anthropic | openai | google | cohere | mistral | groq | huggingface | sentence-transformers | other ...
   * Libraries such as LangChain or LangGraph are never a provider.
   */
  provider: string;
  /** e.g. "messages.create", "embeddings" */
  operation: string | null;
  line: number;
  fromSymbolId: string | null;
  /** model name when it is written in the code (directly or through a constant) */
  model?: string | null;
  /** the library runs the model on this computer; nothing is sent to a service */
  runsLocally?: boolean;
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
  responses?: ParsedResponse[];
  processStarts?: ParsedProcessStart[];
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
  scripts: {
    name: string;
    command: string;
    line: number | null;
    /** commands declared as "package.module:function": the project file and function they run */
    targetPath?: string | null;
    targetSymbolId?: string | null;
  }[];
  /** bin / main / module / entry fields resolved to paths */
  entryFiles: string[];
  /** workspaces (npm) or packages (monorepo) */
  workspaces: string[];
}
