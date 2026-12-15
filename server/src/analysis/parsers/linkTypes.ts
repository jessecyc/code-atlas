/**
 * Internal (non-contract) side information each per-file extractor hands to the
 * cross-file post-pass in link.ts: import bindings, export tables, instance types,
 * router variables / mounts, and references that can only be resolved once every
 * file has been parsed (route handlers, consumer callbacks, imported constants).
 */
import type { ParsedCall, ParsedDataAccess, ParsedFile, ParsedRoute, SymbolInfo } from '@codeatlas/shared';

export interface ImportBinding {
  /** local name; may be dotted for Python `import a.b.c` */
  local: string;
  /** 'default' | '*' (namespace) | '=' (whole module: require / Python module) | exported name */
  imported: string;
  resolvedPath: string | null;
  specifier: string;
  line: number;
}

export interface ExportEntry {
  /** local name (may be a dotted symbol path) that is exported */
  local?: string;
  /** `export { x as y } from './m'` */
  reexport?: { resolvedPath: string | null; imported: string };
}

export interface RouteMeta {
  route: ParsedRoute;
  /** router node key: `${path}::${var}` (module-level var) or `${path}::${scopeQName}::${var}` */
  routerKey: string;
  /** route path exactly as written in the registration */
  rawPath: string;
  /** prefix owned by the router itself (APIRouter(prefix=), Blueprint(url_prefix=), new Router({prefix})) */
  ownPrefix: string;
  /** Flask: register_blueprint(url_prefix=...) replaces the blueprint's own prefix */
  ownPrefixOverridable?: boolean;
  /** enclosing named symbol where the registration happens (factory / plugin functions) */
  scope: SymbolInfo | null;
  /** synthetic handler symbol created for an inline handler (renamed after prefix composition) */
  synthetic?: SymbolInfo;
  /** handler expression to resolve in the post-pass when not inline */
  handlerExpr?: string;
}

export type MountTarget =
  | { kind: 'router-key'; key: string }
  | { kind: 'ref'; expr: string; scope: SymbolInfo | null }
  | { kind: 'module'; resolvedPath: string | null; member?: string };

export interface MountMeta {
  parentKey: string;
  prefix: string;
  line: number;
  target: MountTarget;
  middleware: string[];
  /** Flask register_blueprint(url_prefix=...) */
  overridesOwnPrefix?: boolean;
  framework: string;
}

export interface CallMeta {
  call: ParsedCall;
  scope: SymbolInfo | null;
  /** callee root identifier is a function parameter / local callback (skip from unresolved lists) */
  paramRoot: boolean;
  /** call was recognised as an effect (data access, HTTP, messaging, AI, route/job/CLI registration) */
  external?: boolean;
  /** rendered first arguments (URL-shaped text, null when not literal-ish) for HTTP-wrapper propagation */
  argTexts?: (string | null)[];
  /** literal `method` property found in an object-literal argument */
  methodLiteral?: string | null;
}

/** A field on some fact object that holds a symbol id to fill in once the expression is resolved. */
export interface PendingRef {
  target: Record<string, unknown>;
  field: string;
  expr: string;
  scope: SymbolInfo | null;
}

/** A fact field holding an identifier whose (possibly imported) string constant value should be substituted. */
export interface PendingConst {
  target: Record<string, unknown>;
  field: string;
  ident: string;
  /** template with `\u0000` marking where the constant value goes (default: whole value) */
  template?: string;
}

export interface HttpWrapper {
  symbol: SymbolInfo;
  /** url template with `\u0000` where the wrapper's URL parameter goes */
  urlTemplate: string;
  urlParamIndex: number;
  /** literal method used by the wrapper, or 'from-options' when it forwards an options argument */
  method: string | null;
  methodFromArgs: boolean;
  via: string;
}

export interface FileLink {
  path: string;
  lang: 'js' | 'py' | 'other';
  bindings: Map<string, ImportBinding>;
  /** Python `from m import *`, classic browser scripts sharing globals */
  starImports: (string | null)[];
  exports: Map<string, ExportEntry>;
  starExports: (string | null)[];
  /** `export default x` / `module.exports = x` local name */
  defaultLocal: string | null;
  /** members of an exported object literal: member -> local name or symbol qualified name */
  defaultMembers: Map<string, string>;
  /** `module.exports = new X()` / `export default new X()` class expression */
  defaultInstance: string | null;
  /** names declared at module scope (variables, functions, classes) */
  moduleVars: Set<string>;
  /** instance types: scope symbol (null = module) -> var -> class expression or factory callee (resolved via return annotations) */
  instances: Map<SymbolInfo | null, Map<string, string>>;
  /** class qualified name -> field -> class expression */
  classFields: Map<string, Map<string, string>>;
  /** class qualified name -> base class expressions */
  classBases: Map<string, string[]>;
  /** module-level string constants (for URL / topic / table substitution) */
  constants: Map<string, string>;
  routes: RouteMeta[];
  mounts: MountMeta[];
  pendingRefs: PendingRef[];
  pendingConsts: PendingConst[];
  calls: CallMeta[];
  /** SQL driver detected from this file's imports (better-sqlite3, pg, ...) */
  sqlDriver: string | null;
  /** data-access facts whose `via` must be inferred from where the receiver comes from */
  pendingVia: { fact: { via: string }; receiverRoot: string }[];
  httpWrappers: HttpWrapper[];
  /** redis list push/pop candidates (become messaging when the same key is popped somewhere) */
  redisLists: { op: 'push' | 'pop'; key: string | null; line: number; scope: SymbolInfo | null; via: string }[];
  /** names of symbols/variables that are the program entry when this module runs as main */
  mainCalls: string[];
  /** local names bound to mongoose models in this file ('default' = the default export is a model) */
  mongooseModels: Set<string>;
  /**
   * `Name.find(...)`-style calls on an imported capitalised binding in a file that does not use mongoose:
   * recorded as data access only when the post-pass confirms the binding's defining module is a mongoose model
   * module (never inferred from the capitalised name alone).
   */
  pendingModelFacts: { fact: ParsedDataAccess; local: string; method: string; callee: string }[];
}

export function newFileLink(path: string, lang: FileLink['lang']): FileLink {
  return {
    path,
    lang,
    bindings: new Map(),
    starImports: [],
    exports: new Map(),
    starExports: [],
    defaultLocal: null,
    defaultMembers: new Map(),
    defaultInstance: null,
    moduleVars: new Set(),
    instances: new Map(),
    classFields: new Map(),
    classBases: new Map(),
    constants: new Map(),
    routes: [],
    mounts: [],
    pendingRefs: [],
    pendingConsts: [],
    calls: [],
    sqlDriver: null,
    pendingVia: [],
    httpWrappers: [],
    redisLists: [],
    mainCalls: [],
    mongooseModels: new Set(),
    pendingModelFacts: [],
  };
}

export interface ParseUnit {
  parsed: ParsedFile;
  link: FileLink;
}
