/**
 * What the two language passes (javascript.ts, python_facts.py) hand over: per file, the literal facts plus just
 * enough of the code around them to follow a value. A path or address that is not written out is kept as a small
 * expression, so one evaluator (../evaluate.ts) can follow it through constants, imports and simple helpers in
 * both languages.
 */

/** A value as the code writes it. */
export type Expr =
  | { k: 'lit'; v: string }
  /** null, None, undefined */
  | { k: 'none' }
  /** pieces of text put together */
  | { k: 'text'; of: Expr[] }
  /** path pieces joined */
  | { k: 'path'; of: Expr[] }
  /** one of these: a || b, c ? a : b */
  | { k: 'or'; of: Expr[] }
  | { k: 'name'; n: string }
  /** a field of an object, or the item of a list at this position ("0") */
  | { k: 'get'; of: Expr; n: string }
  /** an environment variable */
  | { k: 'setting'; n: string }
  /** the environment variable whose name is the value of `of`: process.env[name] inside a helper */
  | { k: 'settingNamed'; of: Expr }
  | { k: 'call'; f: Expr; a: Expr[]; kw?: Record<string, Expr> }
  /** the folder `by` levels above */
  | { k: 'up'; of: Expr; by: number }
  /** the file the expression is written in */
  | { k: 'here' }
  | { k: 'place'; v: '~' | '<temp>' | '.' }
  | { k: 'object'; of: Record<string, Expr> }
  | { k: 'list'; of: Expr[] }
  /** one item of a list (loop variable) */
  | { k: 'each'; of: Expr }
  /** the same path with another ending */
  | { k: 'ending'; of: Expr; v: Expr }
  | { k: 'unknown' };

export const UNKNOWN: Expr = { k: 'unknown' };

/** stands in ImportIr.from before the end of a path whose beginning is put together while running */
export const ANY_FOLDER = '*/';

/**
 * A function, or a block inside one that has names of its own (a loop); a block has no name, parameters or results.
 */
export interface FunctionIr {
  name: string;
  /** index of the function or block around this one in ModuleIr.functions; null at the top of the file */
  parent: number | null;
  block?: true;
  /** class the function is a method of */
  cls: string | null;
  /** object the function is written into: `const api = { home: (id) => ... }` */
  of?: string;
  params: { name: string; default: Expr | null }[];
  /** values given to names inside this function (not in functions inside it) */
  locals: Record<string, Expr[]>;
  returns: Expr[];
}

/** `scope` is everywhere the index of the function the code is in, or null at the top of the file */
export interface CallIr {
  f: Expr;
  a: Expr[];
  kw?: Record<string, Expr>;
  line: number;
  scope: number | null;
}

/** a local name that stands for something in another file */
export interface ImportIr {
  /** as written: "./config.js", ".config", "ledger.config" */
  from: string;
  /** exported name; null for the whole module */
  name: string | null;
  /** Python: number of leading dots */
  level?: number;
}

export type FileOpKind = 'read' | 'write' | 'delete';

export interface FileOp {
  op: FileOpKind;
  place: Expr;
  line: number;
  scope: number | null;
  /** the new name in "write a temporary file, then rename it" */
  moved?: boolean;
  /** the call fetches the files from the internet and saves them there */
  fetched?: boolean;
  /** the method name is shared with things that are not files: only counts when this leads to a path */
  onlyIf?: Expr;
}

/** a web address inside a string */
export interface AddressInText {
  url: string;
  host: string;
  line: number;
  /** the string starts with the address */
  whole: boolean;
  /** it contains a blank that is filled in while running */
  blank: boolean;
}

/** speech: the browser listens and turns what it hears into text; capture: microphone or camera, decided while running */
export type DeviceUse = 'microphone' | 'camera' | 'capture' | 'speech' | 'screen' | 'location' | 'notifications';

export type ServedBy = 'node' | 'bun' | 'uvicorn' | 'flask' | 'aiohttp' | 'python-http';

export interface SettingRead {
  /** null when the name is decided while running */
  name: string | null;
  aliases: string[];
  line: number;
  scope: number | null;
  /** class: a field of a settings class · checked: only tested for being there */
  how: 'read' | 'class' | 'checked';
  /** what is used instead when the setting is missing; null when nothing is written next to it */
  missing: Expr | null;
  /** source text of `missing` when it is a literal list or number, kept as written */
  missingText: string | null;
  /** settings class: the field name, used to recognise `settings.database_url` */
  field?: string;
}

export interface DeclaredTable {
  name: string;
  /** name the code uses for the table (`companies = Table("companies", ...)`) */
  variable: string | null;
  fields: { name: string; type: string | null; key: 'primary' | 'foreign' | null; of?: string }[];
  line: number;
}

export interface FactsIr {
  settings: SettingRead[];
  /** process.env.X = ..., os.environ.setdefault(...) */
  settingWrites: { name: string; line: number }[];
  /** functions that read the setting named by one of their parameters */
  settingHelpers: { fn: number; nameParam: number; defaultParam: number | null }[];
  /** reads of `env.NAME` where env is a parameter: the settings of a Cloudflare worker */
  workerSettings: { name: string; line: number; scope: number | null; missing: Expr | null }[];
  files: FileOp[];
  addresses: AddressInText[];
  /** `sends`: the call waits for an answer (it is not only a client object); `nodeFetch`: without a limit of its own, Node.js still ends it after five minutes */
  requests: { url: Expr; line: number; scope: number | null; timeLimit: boolean; sends: boolean; nodeFetch?: true }[];
  /** a page shown in the browser of the computer: webbrowser.open("https://...") */
  opens: { url: Expr; line: number; scope: number | null }[];
  /** what a page asks the browser for */
  devices: { what: DeviceUse; line: number }[];
  /** `program` is the whole command line or its list of words; `args`: the words behind it when the call lists them apart */
  programs: { program: Expr; args?: Expr; shell: boolean; line: number; scope: number | null }[];
  /** `probe`: closed again as soon as it opens, which only asks whether the port is free */
  listens: { app: Expr | null; host: Expr | null; port: Expr | null; by: ServedBy; probe?: true; line: number; scope: number | null }[];
  /** databases opened by the code; `engine` is empty when only the address tells */
  databases: { engine: string; place: Expr; line: number; scope: number | null }[];
  tables: DeclaredTable[];
  /** select(companies.c.id), companies.insert(); `variable` is the dotted name as written */
  tableUses: { variable: string; op: 'read' | 'write'; line: number }[];
  /** strings that hold SQL; `run` when the string itself is handed to the database */
  sql: { text: string; line: number; run: boolean }[];
  browser: { area: 'localStorage' | 'sessionStorage'; op: 'read' | 'write'; key: Expr; line: number; scope: number | null }[];
  aiCalls: { callee: string; model: Expr | null; line: number; scope: number | null }[];
  /** models loaded by name: from_pretrained("..."), TextEmbedding("...") */
  loadedModels: { model: Expr; line: number; scope: number | null }[];
  modelNames: { name: string; line: number }[];
  /** constants that hold instructions for an AI */
  prompts: { name: string; line: number }[];
  /** run-text: eval and friends */
  risks: { kind: 'raw-html' | 'run-text' | 'no-certificate-check'; line: number }[];
  /** servers written without a framework */
  ownServers: { line: number }[];
}

export interface ModuleIr {
  path: string;
  language: 'js' | 'python';
  /** the file could not be parsed */
  error: string | null;
  imports: Record<string, ImportIr>;
  /** `export * from './x.js'`, `from .x import *` */
  exportsFrom: { from: string; level?: number }[];
  /** values given at the top of the file; `default` and `module.exports` hold what the file exports as a whole */
  constants: Record<string, Expr[]>;
  /** class name -> field -> values given to it, with the function they are written in; a field that is only declared has none */
  fields: Record<string, Record<string, { v: Expr; scope: number | null }[]>>;
  functions: FunctionIr[];
  calls: CallIr[];
  facts: FactsIr;
}

export function emptyFactsIr(): FactsIr {
  return {
    settings: [],
    settingWrites: [],
    settingHelpers: [],
    workerSettings: [],
    files: [],
    addresses: [],
    requests: [],
    opens: [],
    devices: [],
    programs: [],
    listens: [],
    databases: [],
    tables: [],
    tableUses: [],
    sql: [],
    browser: [],
    aiCalls: [],
    loadedModels: [],
    modelNames: [],
    prompts: [],
    risks: [],
    ownServers: [],
  };
}

/** names of models as their makers write them; kept in step with MODEL_NAME in python_facts.py */
export const MODEL_NAME =
  /^(claude-[a-z0-9.-]*\d[a-z0-9.-]*|gpt-[a-z0-9.-]+|o[1-9](-mini|-preview|-pro)?|gemini-\d[a-z0-9.-]*|text-embedding-[a-z0-9-]+|(BAAI|Qwen|microsoft|meta-llama|mistralai|google|sentence-transformers|Xenova|openai|intfloat|facebook|cross-encoder|distilbert|answerdotai|deepseek-ai|nomic-ai)\/[\w.-]+)$/;

export const WEB_ADDRESS = /\b(https?|wss?):\/\/([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(:\d+)?([^\s"'<>)\]`]*)/g;
