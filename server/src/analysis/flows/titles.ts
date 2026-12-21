/**
 * Plain-language titles for individual flow steps (data access, AI calls, decisions,
 * errors, responses). Inputs are parser facts; outputs are short sentences.
 */
import { articleFor, code, extractStatusCode, humanize, payloadPhrase, preview, singular, statusPhrase } from './text.js';
import type { AiEvent, BranchEvent, DataEvent } from './types.js';

/** 'change': the database itself is changed (a view, an index, who may read it), not its rows */
type SqlVerb = 'select' | 'insert' | 'update' | 'delete' | 'create' | 'upsert' | 'change' | null;

export function sqlVerb(statement: string | null): SqlVerb {
  if (!statement) return null;
  const s = statement.replace(/^[\s`'"(]+/, '').toLowerCase();
  if (/^(with\b[\s\S]*?\bselect|select)\b/.test(s)) return 'select';
  if (/^insert\b|^replace\s+into\b/.test(s)) return /on conflict|on duplicate/.test(s) ? 'upsert' : 'insert';
  if (/^update\b/.test(s)) return 'update';
  if (/^delete\b/.test(s)) return 'delete';
  if (/^drop\s+(table|database|schema|collection)\b|^truncate\b/.test(s)) return 'delete';
  if (/^create\s+(?:temp(?:orary)?\s+|virtual\s+|unlogged\s+)?table\b/.test(s)) return 'create';
  if (/^(create|drop|alter|grant|revoke|comment\s+on)\b/.test(s)) return 'change';
  if (/^upsert\b|^merge\b/.test(s)) return 'upsert';
  return null;
}

/**
 * `CREATE INDEX ... ON notes`, `GRANT SELECT ON notes`: nothing is saved in `notes`, the database itself is changed. What
 * is shown is the statement, an index without the table and columns it is for. Null for every other statement.
 */
export function databaseChange(statement: string | null): string | null {
  return statement && sqlVerb(statement) === 'change' ? statement.replace(/^(\W*create\s+(?:unique\s+)?index\b.*?)\s+on\s[\s\S]*$/i, '$1') : null;
}

/** Table name from a SQL statement preview when the parser did not supply one. */
export function sqlTable(statement: string | null): string | null {
  if (!statement) return null;
  const m =
    /\binsert\s+(?:or\s+\w+\s+)?into\s+["'`[]?([\w.]+)/i.exec(statement) ??
    /\bupdate\s+["'`[]?([\w.]+)/i.exec(statement) ??
    /\bdelete\s+from\s+["'`[]?([\w.]+)/i.exec(statement) ??
    /\bfrom\s+["'`[]?([\w.]+)/i.exec(statement) ??
    /\bcreate\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+|virtual\s+|unlogged\s+|materialized\s+)?(?:table|view)\s+(?:if\s+not\s+exists\s+)?["'`[]?([\w.]+)/i.exec(statement) ??
    /\bcreate\s+(?:unique\s+)?index\b[\s\S]*?\bon\s+["'`[]?([\w.]+)/i.exec(statement) ??
    /\b(?:drop|alter)\s+(?:table|view|index)\s+(?:if\s+exists\s+)?["'`[]?([\w.]+)/i.exec(statement) ??
    // SQLAlchemy: `select(db.notes.c.id)`, `insert(db.notes)`; a bare name may be a variable
    /^(?:select|insert|update|delete)\(\s*\w+\.(\w+)(?=\s*[),]|\.c\.)/.exec(statement);
  return m ? m[1] : null;
}

/** asking whether a file is there, or making the folder for it, says nothing about what is read or saved */
const FOLDER_WORK = /^\w+\.(exists|existsSync|pathExists|is_file|is_dir|isfile|isdir|l?stat|l?statSync|access|accessSync|mkdir|mkdirSync|makedirs|ensureDir)$/;

/**
 * Statements that set how the connection behaves or group other statements, and looks at folders: nothing is read or
 * saved by them. Making or changing tables, views and roles changes the database, so it is not upkeep.
 */
export const isUpkeep = (ev: Pick<DataEvent, 'statement'>): boolean =>
  FOLDER_WORK.test(ev.statement ?? '') ||
  // `client.set(key, value)` is written down as "set" alone
  /^\W*(PRAGMA|SET(?=\s)|VACUUM|ANALYZE|BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION|\$?transaction|atomic|transaction\.atomic)\b/i.test(ev.statement ?? '');

function rowPhrase(table: string): string {
  const one = singular(humanize(table).split(' ').pop() ?? table);
  const words = humanize(table).split(' ');
  words[words.length - 1] = one;
  const w = words.join(' ');
  return `${articleFor(w)} ${w} row`;
}

/** "Insert a task row", "Read tasks from SQLite database", "Store the session in the cache" */
export function dataTitle(ev: DataEvent, storeName: string, storeKind: string | null): string {
  const verb = sqlVerb(ev.statement);
  const table = ev.target ?? sqlTable(ev.statement);
  const v = ev.via.toLowerCase();
  const change = databaseChange(ev.statement);
  if (change) return `Run ${preview(change, 80)}`;
  if (ev.deletes && !verb) return `Delete ${table ? `"${table}"` : v === 'fs' || v === 'open' ? 'a file' : 'data'}${v === 'fs' || v === 'open' ? '' : ` from the ${storeName.replace(/^the /i, '')}`}`;
  if (verb && table) {
    switch (verb) {
      case 'insert':
        return `Insert ${rowPhrase(table)}`;
      case 'upsert':
        return `Insert or update ${rowPhrase(table)}`;
      case 'update':
        return `Update rows in ${table}`;
      case 'delete':
        return `Delete rows from ${table}`;
      case 'create':
        return `Create the ${table} table`;
      case 'select':
        return `Read ${table} from the ${storeName.replace(/^the /i, '')}`;
    }
  }
  if (storeKind === 'cache' || /redis/.test(v)) {
    return ev.access === 'write' ? `Store ${table ? `"${table}"` : 'a value'} in the cache` : `Look up ${table ? `"${table}"` : 'a key'} in the cache`;
  }
  if (v === 'fs' || v === 'open') return ev.access === 'write' ? `Write file ${table ?? ''}`.trim() : `Read file ${table ?? ''}`.trim();
  if (/pandas|polars/.test(v)) return ev.access === 'write' ? `Save the DataFrame${table ? ` to ${table}` : ''}` : `Load ${table ?? 'data'} into a DataFrame`;
  if (/localstorage/.test(v)) return ev.access === 'write' ? 'Save to browser storage' : 'Read from browser storage';
  const what = table ? humanize(table) : 'data';
  if (ev.access === 'write') return `Save ${what} to the ${storeName.replace(/^the /i, '')}`;
  if (ev.access === 'read') return `Read ${what} from the ${storeName.replace(/^the /i, '')}`;
  return `Access ${what} in the ${storeName.replace(/^the /i, '')}`;
}

/** State change sentence for a write. */
export function dataStateChange(ev: DataEvent, storeName: string): string | undefined {
  if (ev.access !== 'write' && !['insert', 'update', 'delete', 'upsert', 'create'].includes(sqlVerb(ev.statement) ?? '')) return undefined;
  const table = ev.target ?? sqlTable(ev.statement);
  switch (sqlVerb(ev.statement)) {
    case 'insert':
      return `Adds a row to \`${table ?? '?'}\` in the ${storeName}`;
    case 'upsert':
      return `Adds or replaces a row in \`${table ?? '?'}\` in the ${storeName}`;
    case 'update':
      return `Changes rows in \`${table ?? '?'}\` in the ${storeName}`;
    case 'delete':
      return `Removes rows from \`${table ?? '?'}\` in the ${storeName}`;
    case 'create':
      return `Creates table \`${table ?? '?'}\` in the ${storeName}`;
    default:
      return `Writes ${table ? `\`${table}\`` : 'data'} to the ${storeName}`;
  }
}

/** Title for a group of statements run in one transaction. */
export function transactionTitle(events: DataEvent[]): string {
  const inserts = events.filter((e) => sqlVerb(e.statement) === 'insert');
  if (inserts.length === events.length && inserts.length > 0) {
    const tables = inserts.map((e) => e.target ?? sqlTable(e.statement) ?? 'a').map((t) => rowPhrase(t));
    const uniq = [...new Set(tables)];
    return `Insert ${uniq.length > 1 ? uniq.slice(0, -1).join(', ') + ' and ' + uniq[uniq.length - 1] : uniq[0]} in one transaction`;
  }
  const writes = events.filter((e) => e.access === 'write').length;
  return `Run ${events.length} database statement${events.length === 1 ? '' : 's'} (${writes} write${writes === 1 ? '' : 's'}) in one transaction`;
}

/** "Ask Claude (Anthropic API) to generate a response", "Compute embeddings with OpenAI API" */
export function aiTitle(ev: AiEvent, providerName: string): string {
  const op = (ev.operation ?? '').toLowerCase();
  if (ev.runsLocally) return `Run a model on this computer (${providerName}${ev.operation ? `, ${ev.operation}` : ''})`;
  if (/embed|encode/.test(op) || /sentence-transformers/.test(ev.provider)) return `Compute embeddings with ${providerName}`;
  if (/rerank/.test(op)) return `Rerank candidates with ${providerName}`;
  if (/messages|chat|complet|generate|invoke|predict/.test(op)) {
    if (/anthropic/i.test(ev.provider)) return `Ask Claude (${providerName}) to generate a response`;
    return `Ask the ${providerName} model to generate a response`;
  }
  return `Call ${providerName}${ev.operation ? ` (${ev.operation})` : ''}`;
}

/** What is known about the exit of a decision, used as evidence for its title. */
export interface DecisionContext {
  /** HTTP status of the early exit, when known */
  status?: number;
  outcome?: 'return' | 'throw' | 'continue' | 'other';
  /** expression of the exit ("res.status(401).json(...)", "new ValidationError(...)") */
  outcomeText?: string;
}

/** Error-type checks: `err instanceof ApiError && ...`, `isinstance(e, (KeyError, ValueError))`. */
function errorTypeTitle(c: string): string | null {
  const js = /^\(?\s*([\w$.]+)\s+instanceof\s+([\w$.]+)\s*\)?/.exec(c);
  const py = /^isinstance\(\s*([\w.]+)\s*,\s*\(?\s*([\w.]+)/.exec(c);
  const m = js ?? py;
  if (!m) return null;
  const subject = m[1];
  const cls = m[2].split('.').pop() ?? m[2];
  const rest = c
    .slice(m[0].length)
    .replace(/^\s*\)?\s*/, '')
    .replace(/^(&&|\|\||and\b|or\b)\s*/, '')
    .trim();
  const joiner = /^\s*\)?\s*(\|\||or\b)/.test(c.slice(m[0].length)) ? ' or' : ' and';
  const isError = /(Error|Exception)$/.test(cls) || /^(err|error|e|ex|exc)$/i.test(subject);
  const head = isError ? `Check whether the error is ${articleFor(cls)} ${cls}` : `Check whether ${code(subject)} is ${articleFor(cls)} ${cls}`;
  return rest ? `${head}${joiner} ${code(rest)}` : head;
}

const AUTH_STATUS = new Set([401]);
const PERMISSION_STATUS = new Set([403]);
/** `!req.user`, `not request.user`, `req.session.userId == null` - a request without an authenticated user */
const AUTH_ABSENT =
  /^(?:!\s*|not\s+)(?:req|request|ctx\.state|ctx|context|g)\.(?:user|current_user|session(?:\.\w+)?)\s*$|\b(?:req|request|ctx\.state)\.(?:user|session(?:\.\w+)?)\s*(?:===?|==|is)\s*(?:null|undefined|None)\b/;
const AUTH_CALLS = /\b(?:isAuthenticated|is_authenticated|isLoggedIn|is_logged_in|jwt\.verify|verifyToken|verify_token|verifyJwt|verify_jwt)\b/;
const AUTH_ERRORS = /\b(?:Unauthori[sz]ed\w*|Unauthenticated\w*|AuthenticationError|AuthenticationFailed|NotAuthenticated|LoginRequired)\b/;
const PERMISSION_CALLS = /\b(?:hasPermission|has_permission|hasRole|has_role|isAuthorized|is_authorized|checkPermission|check_permission|canAccess|can_access|isAdmin|is_admin|is_superuser|has_perm|has_perms)\b/;
const PERMISSION_ERRORS = /\b(?:Forbidden\w*|PermissionDenied|PermissionError|AccessDenied\w*|NotAuthorized\w*)\b/;

/**
 * Classification of a decision with the evidence it rests on. Authentication, permission and validation
 * are claimed only with real evidence (ROB-1): the exit's status code (401/403/400/422), the error it
 * raises (Unauthorized/Forbidden/ValidationError), or a well-known check (absent `req.user`,
 * `isAuthenticated()`, `jwt.verify`, `hasPermission(...)`, `result.success` of a schema). A condition
 * that merely mentions "user", "token", "role" or "error" is described by its own text.
 */
export function classifyDecision(condition: string, ctx: DecisionContext = {}): { title: string; concept: string | null } {
  const c = condition.trim();
  const exit = `${ctx.outcomeText ?? ''}`;
  const typeCheck = errorTypeTitle(c);
  if (typeCheck) return { title: typeCheck, concept: 'error-handling' };
  if ((ctx.status !== undefined && AUTH_STATUS.has(ctx.status)) || AUTH_ERRORS.test(exit) || AUTH_ABSENT.test(c) || AUTH_CALLS.test(c)) {
    return { title: 'Check that the caller is authenticated', concept: 'authentication' };
  }
  if ((ctx.status !== undefined && PERMISSION_STATUS.has(ctx.status)) || PERMISSION_ERRORS.test(exit) || PERMISSION_CALLS.test(c)) {
    return { title: 'Check that the caller is allowed', concept: 'authorization' };
  }
  const badRequest = ctx.status === 400 || ctx.status === 422 || /\bValidation\w*Error\b|\bValueError\b/.test(exit);
  const validationWords = /\b(?:is_?valid|isValid|valid|validat\w*|invalid|is_?invalid)\b/i.test(c);
  const validationResult = /\.success\b|\b(?:errors|issues)\b/.test(c) || /\b(?:valid|invalid|required|missing)\b/i.test(exit);
  if (validationWords || (badRequest && validationResult)) {
    // a plain presence check ("!input.name") is described more precisely by its own text
    const presence = presenceTitle(c);
    return { title: presence && !validationWords ? presence : 'Check whether the input is valid', concept: 'input-validation' };
  }
  if (/\b(cache|cached)\b|cache_?hit|cacheHit/i.test(c)) return { title: 'Check whether a cached result exists', concept: 'caching' };
  return { title: plainDecisionTitle(c), concept: null };
}

/** "Check that the name exists" for `!input.name` / `not row` / `x is None`; null for other conditions */
function presenceTitle(c: string): string | null {
  const missing = /^!\s*([A-Za-z_$][\w$.]*)$/.exec(c) ?? /^not\s+([A-Za-z_][\w.]*)$/.exec(c) ?? /^([A-Za-z_$][\w$.]*)\s*(?:===?|is)\s*(?:null|undefined|None)$/.exec(c);
  if (!missing) return null;
  const last = missing[1].split('.').pop() ?? missing[1];
  // boolean flags are not things that "exist"
  if (/^(success|ok|valid|done|ready|enabled|disabled|active|visible|empty|open|closed|exists|allowed|checked)$/i.test(last)) return null;
  if (/(ed|ing|able)$/i.test(last) || /^(is|has|can|should)[A-Z_]/.test(last)) return `Check ${code(c)}`;
  const words = humanize(last);
  return `Check that the ${words} ${/s$/.test(last) && !/ss$/.test(last) ? 'exist' : 'exists'}`;
}

function plainDecisionTitle(c: string): string {
  if (/^!\s*[\w$.]*\.ok$|\.ok\s*===?\s*false|\bnot\s+[\w.]*\.ok\b|status_code\s*!=|\.status\s*(>=|!==?)/.test(c)) return 'Check whether the response succeeded';
  const presence = presenceTitle(c);
  if (presence) return presence;
  if (/\.length\s*===?\s*0|^not\s+\w+$|\bempty\b/i.test(c)) return 'Check for empty input';
  return `Check ${code(c)}`;
}

function isValidationContext(ev: BranchEvent): boolean {
  return /valid|\berrors?\b|invalid|missing|required|issues/i.test(`${ev.condition} ${ev.outcomeText ?? ''}`);
}

/** Error name from a throw/raise text ("throw new ValidationError('x')" -> "ValidationError"). */
export function errorName(text: string | undefined): string | null {
  if (!text) return null;
  const m = /\bnew\s+([A-Z][\w.]*)/.exec(text) ?? /\braise\s+([A-Z][\w.]*)/.exec(text) ?? /^\s*([A-Z][\w.]*(?:Error|Exception))\b/.exec(text);
  return m ? m[1] : null;
}

/** `raise typer.Exit()`, `raise SystemExit(code)`: the program ends, but nothing says that something went wrong */
export function isPlainExit(text: string | undefined): boolean {
  const given = /\braise\s+(?:[\w.]+\.)?(?:SystemExit|Exit)\b\s*(?:\((.*)\)?)?/s.exec(text ?? '');
  return given !== null && !/^\s*(code\s*=\s*)?([1-9]\d*\s*\)?$|[rbf]?["'])/.test(given[1] ?? '');
}

/** Title of the alternate step of an early-exit branch. */
export function branchExitTitle(ev: BranchEvent, status: number | undefined): string {
  if (status && status >= 400) {
    if ((status === 400 || status === 422) && isValidationContext(ev)) return `Respond ${status} with validation errors`;
    return `Respond ${status} ${statusPhrase(status)}`.trim();
  }
  if (ev.outcome === 'throw') {
    const name = errorName(ev.outcomeText);
    return name ? `Throw ${name}` : 'Throw an error';
  }
  if (status) return `Respond ${status} ${statusPhrase(status)}`.trim() + ' early';
  return 'Return early';
}

/** Title for a server response call. */
export function responseTitle(status: number | undefined, args: string | undefined, opts: { render?: boolean; redirect?: boolean; json?: boolean }): string {
  if (opts.redirect) return `Redirect to ${args ? preview(args, 40) : 'another page'}`;
  if (opts.render) return `Render the ${args ? preview(args.split(',')[0], 40).replace(/['"`]/g, '') : 'page'} template`;
  const payload = payloadPhrase(args, status);
  if (status) return `Respond ${status} ${statusPhrase(status)}${payload ? ' ' + payload : ''}`.replace(/\s+/g, ' ').trim();
  if (payload) return `Respond ${payload}${opts.json && !/JSON/.test(payload) ? ' as JSON' : ''}`;
  return 'Send the response';
}

/** "Throw ValidationError" / "Respond 404 Not Found" for a standalone throw/raise. */
export function throwTitle(text: string): string {
  const status = /HTTPException|HttpError|abort|status/i.test(text) ? extractStatusCode(text) : undefined;
  if (status) return `Respond ${status} ${statusPhrase(status)}`.trim();
  const name = errorName(text);
  return name ? `Throw ${name}` : /rethrow|^\s*(throw|raise)\s*\w*\s*;?$/.test(text) ? 'Re-throw the error' : 'Throw an error';
}
