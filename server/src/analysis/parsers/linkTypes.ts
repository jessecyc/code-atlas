/**
 * Internal (non-contract) side information each per-file extractor hands to the
 * cross-file post-pass in link.ts: import bindings, export tables, instance types,
 * router variables / mounts, and references that can only be resolved once every
 * file has been parsed (route handlers, consumer callbacks, imported constants).
 */
import type { ParsedCall, ParsedCliCommand, ParsedDataAccess, ParsedFile, ParsedHttpCall, ParsedRoute, ParsedUiHandler, SymbolInfo } from '@codeatlas/shared';
import type { ComponentInfo, ComponentUse, ControlLabel } from './controlTypes.js';
import type { Val } from './values.js';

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
  /** the file the route sends (`res.sendFile(path)`) */
  sends?: Val;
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
  /** arguments of a call that may go to a project function, so its parameters can be followed (see values.ts) */
  args?: Val[];
  /** Python keyword arguments */
  named?: Record<string, Val>;
  /** names given as arguments, which may be functions (`sse(work)`, `run({ onDone: finish })`) */
  references?: { index: number | null; name: string | null; expr: string }[];
}

/** What `save.mutate()` runs: an inline function, a function by name, or whatever a custom hook returns. */
export type MutationTarget = { symbol: SymbolInfo } | { expr: string } | { hook: string };

/** A request; its address and method are settled in the post-pass. */
export interface RequestSite {
  fact: ParsedHttpCall;
  address: Val;
  /** address every request of the client starts with (`axios.create({ baseURL })`) */
  base: string;
  /** null when the method in `fact` is final */
  method: Val | null;
  /** options object that may name the method (`fetch(url, options)`); GET when it does not */
  options: Val | null;
  /** `http.get(url)` on an object made elsewhere: a request only when that object comes from an HTTP package */
  client?: string;
  scope: SymbolInfo | null;
}

export interface AnswerSite {
  line: number;
  status: Val;
  body: Val;
  scope: SymbolInfo | null;
}

export interface StartSite {
  line: number;
  via: string;
  program: Val;
  args: Val;
  /** one command line (`exec("npm install")`) instead of program and arguments */
  shell: boolean;
  scope: SymbolInfo | null;
}

/** A call that looks like a request to an AI model; kept only when its receiver comes from a provider's package. */
export interface AiSite {
  line: number;
  operation: string;
  /** expression the operation is called on, e.g. "this.client", "getClient(...)" */
  receiver: string;
  /** callee of the call, to mark it as recognised */
  callee: string;
  model: Val;
  scope: SymbolInfo | null;
}

/** A call shaped like a query of a database library; kept only when its object comes from that library (stores.ts). */
export interface StoreSite {
  line: number;
  kind: 'read' | 'write';
  /** table or collection, when it is written in the code */
  target: string | null;
  operation: string;
  via: 'supabase' | 'firestore' | 'drizzle' | 'mongodb' | 'prisma';
  /** expression the query starts from, e.g. "db", "ctx.db" */
  client: string;
  /** the shape or the name is proof enough */
  sure: boolean;
  callee: string;
  scope: SymbolInfo | null;
}

/** A control found while parsing: its text, and whether a helper or component really draws it, is settled in the post-pass. */
export interface ControlSite {
  ui: ParsedUiHandler;
  kind: 'native' | 'helper' | 'component';
  /** element tag, helper function ("h") or component ("Button") as written */
  target: string;
  /** helper: position of the tag name in the arguments; component: name of the property that takes the handler */
  tagIndex: number;
  prop: string;
  label: ControlLabel;
  scope: SymbolInfo | null;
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

/** marks a result that is a React context: "context:AuthContext" */
export const CONTEXT = 'context:';

/** A page the code sends (`render_template("list.html")`), or one that another page includes. */
export interface TemplateSite {
  name: string;
  line: number;
  scope: SymbolInfo | null;
  part?: boolean;
}

/** A form of a page that the server fills in: its address is a name, or missing. */
export interface FormSite {
  method: string;
  /** the function or route named by `url_for("add")` / `{% url "add" %}`; null: the address that showed the page */
  endpoint: string | null;
  line: number;
}

export interface FileLink {
  path: string;
  /** prefix each router of the file was made with */
  routerPrefixes: Map<string, { prefix: string; overridable: boolean }>;
  /** Django: form or serializer -> the class whose rows it saves */
  formModels: Map<string, string>;
  templates: TemplateSite[];
  forms: FormSite[];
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
  /** `x.transaction(fn)` in a file without a database driver: kept when an imported project file has one */
  pendingTransactions: ParsedDataAccess[];
  /** values of module-level constants and of class fields ("Class.field"), and what each function returns */
  values: Map<string, Val>;
  results: Map<SymbolInfo, Val>;
  /** per function (null: module): callable name ("save.mutate", "rename") -> the request function of a mutation hook */
  mutations: Map<SymbolInfo | null, Map<string, MutationTarget>>;
  /** functions that return a mutation (`return useMutation({ mutationFn })`) */
  mutationHooks: Map<SymbolInfo, MutationTarget>;
  /** functions that return an object of things made inside them (`return { open, save }`): property -> expression there */
  returnedMembers: Map<SymbolInfo, Map<string, string>>;
  /** React: name of a context in this file -> the component that fills it, whose `returnedMembers` hold what it gives */
  contexts: Map<string, SymbolInfo>;
  /** functions that hand back a context (`useAuth = () => useContext(AuthContext)`) */
  contextHooks: Map<SymbolInfo, string>;
  /** per function (null: module): name taken out of a call result (`const { save } = useActions()`) */
  takenOut: Map<SymbolInfo | null, Map<string, { callee: string; key: string }>>;
  /** names a function returns ("client", "new Anthropic"), to follow where an object was created */
  returned: Map<SymbolInfo, string[]>;
  requests: RequestSite[];
  answers: AnswerSite[];
  starts: StartSite[];
  aiSites: AiSite[];
  storeSites: StoreSite[];
  /** Typer / click: the app or group object each command was added to, and the names groups are mounted under */
  commandApps: { command: ParsedCliCommand; app: string }[];
  commandGroups: { expr: string; name: string }[];
  controls: ControlSite[];
  /** functions that create the element named by one of their parameters: position of that parameter */
  elementHelpers: Map<SymbolInfo, number>;
  components: Map<string, ComponentInfo>;
  componentUses: ComponentUse[];
  /** HTML pages: elements with an id, so scripts of the page can name what they listen to */
  elementsById: Map<string, { tag: string; label: ControlLabel }>;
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
  pendingModelFacts: { fact: ParsedDataAccess; local: string; method: string; callee: string; /** other classes have this method too, so only a model that is created there counts */ onlyModels?: true }[];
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
    routerPrefixes: new Map(),
    formModels: new Map(),
    templates: [],
    forms: [],
    mounts: [],
    pendingRefs: [],
    pendingConsts: [],
    calls: [],
    sqlDriver: null,
    pendingVia: [],
    pendingTransactions: [],
    values: new Map(),
    results: new Map(),
    mutations: new Map(),
    mutationHooks: new Map(),
    returnedMembers: new Map(),
    contexts: new Map(),
    contextHooks: new Map(),
    takenOut: new Map(),
    returned: new Map(),
    requests: [],
    answers: [],
    starts: [],
    aiSites: [],
    storeSites: [],
    commandApps: [],
    commandGroups: [],
    controls: [],
    elementHelpers: new Map(),
    components: new Map(),
    componentUses: [],
    elementsById: new Map(),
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
