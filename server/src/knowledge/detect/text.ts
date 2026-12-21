/** Ideas proven by exact words of another language inside the code: SQL, HTTP headers, addresses of databases, options. */
import type { CanonicalConceptSlug } from '../validate.js';
import type { CodeFile } from './code.js';
import { asksLanguageModel } from './facts.js';
import type { Proof, Use, Words } from './proof.js';
import { INDEXES, TRANSACTIONS } from './words.js';

interface TextRule {
  idea: CanonicalConceptSlug;
  what: Words;
  /** found in the text without comments; with `bare` also without what is written inside quotes */
  pattern: RegExp;
  bare?: boolean;
  /** the words mean this only in such a file */
  where: (f: CodeFile) => boolean;
}

const imports = (packages: RegExp) => (f: CodeFile) => f.importsFrom(packages);
const answersRequests = (f: CodeFile): boolean => f.facts.routes.length > 0 || (f.facts.responses?.length ?? 0) > 0;
const isCode = (f: CodeFile): boolean => f.family === 'js' || f.family === 'py';

/**
 * A limit of tries given a value: `max_retries=2`, `maxRetries: 3`, `PARTIAL_MAX_ATTEMPTS = 4`, `sec_max_retries: int = 4`,
 * `Field(default=1)`. A count that starts at 0, a parameter without a value and a value worked out elsewhere are no limit.
 */
const RETRY_LIMIT = /\b\w*(max_?(retries|attempts|tries)|MAX_(RETRIES|ATTEMPTS|TRIES)|max(Retries|Attempts|Tries))\w*\s*(:\s*[\w[\]|. ]+?\s*)?[:=](?!=)\s*([1-9]\d*\b|[A-Z][A-Z\d]*_[A-Z\d_]+\b|Field\(\s*default\s*=\s*[1-9])/g;

/** An option that is given a value: `name=`, `"name":`, `params["name"] =`; not a parameter with its type. */
function option(names: string, value = ''): RegExp {
  const keyword = `(?<=[({,]\\s*)(${names})\\s*=(?!=)\\s*${value}`;
  const quoted = `["'](${names})["']\\]?\\s*[:=](?!=)\\s*${value}`;
  const property = `(?<=[{,]\\s*)(${names})\\s*:(?!\\s*(str|string|list|dict|type|List|Sequence|Optional|Iterable|Array<|[A-Z]\\w*(\\[\\]|\\s*[,;|)])))\\s*${value}`;
  return new RegExp(`${keyword}|${quoted}|${property}`, 'g');
}

/** rules for the statements of a database; teaching texts and tests of other tools contain such words too */
const SQL_RULES: Omit<TextRule, 'where'>[] = [
  { idea: 'database-indexes', what: INDEXES, pattern: /\bCREATE\s+(UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(IF\s+NOT\s+EXISTS\s+)?["`]?[\w.]+["`]?\s+ON\s/gi },
  { idea: 'database-transactions', what: TRANSACTIONS, pattern: /(["'`])\s*(BEGIN(\s+(IMMEDIATE|EXCLUSIVE|DEFERRED|TRANSACTION))*|START\s+TRANSACTION|COMMIT|ROLLBACK)\s*;?\s*\1/g },
  { idea: 'approximate-nearest-neighbor', what: ['index for fast, nearly exact search', 'indexes for fast, nearly exact search'], pattern: /\bUSING\s+(hnsw|ivfflat)\b/gi },
  { idea: 'cosine-similarity', what: ['comparison of directions (cosine similarity)', 'comparisons of directions (cosine similarity)'], pattern: /\bvector_cosine_ops\b|\.cosine_distance\(/g },
  { idea: 'lexical-search-bm25', what: ['table for searching in texts', 'tables for searching in texts'], pattern: /\bUSING\s+fts5\b/gi },
  { idea: 'idempotency-and-deduplication', what: ['SQL statement that skips rows that are already there', 'SQL statements that skip rows that are already there'], pattern: /\bON\s+CONFLICT\b[^;"`]{0,200}?\bDO\s+NOTHING\b|\bINSERT\s+OR\s+IGNORE\s/g },
];

const RULES: TextRule[] = [
  { idea: 'database-indexes', what: INDEXES, pattern: /\bindex\s*=\s*True\b/g, bare: true, where: imports(/^(sqlalchemy|sqlmodel)(\.|$)/) },
  { idea: 'sqlite', what: ['address of an SQLite database in the code', 'addresses of SQLite databases in the code'], pattern: /(?<![!=<>])[:=]\s*f?["'`]sqlite(\+\w+)?:\/\//g, where: isCode },
  { idea: 'cors', what: ['place that says which other sites may use the answers', 'places that say which other sites may use the answers'], pattern: /["'`]access-control-allow-origin["'`]/gi, where: answersRequests },
  {
    idea: 'retries-and-backoff',
    what: ['place that sets how often something is tried again after it failed', 'places that set how often something is tried again after it failed'],
    pattern: RETRY_LIMIT,
    bare: true,
    where: isCode,
  },
  {
    idea: 'overfitting-and-regularization',
    what: ['setting that keeps a model from learning the examples by heart', 'settings that keep a model from learning the examples by heart'],
    pattern: /\b(weight_decay|reg_alpha|reg_lambda|lambda_l[12]|lora_dropout|early_stopping_rounds)\s*=(?!=)/g,
    bare: true,
    where: imports(/^(torch|transformers|keras|tensorflow|sklearn|lightgbm|xgboost|catboost|peft)(\.|$)/),
  },
  { idea: 'dot-product', what: ['multiplication of vectors or matrices', 'multiplications of vectors or matrices'], pattern: /[\w\])][ \t]+@[ \t]+[\w(]/g, bare: true, where: imports(/^(numpy|torch|scipy)(\.|$)/) },
];

const STANDING_INSTRUCTIONS: Words = ['place where a request to a language model gets standing instructions', 'places where requests to a language model get standing instructions'];
const FIXED_FORM: Words = ['place where a request to a language model asks for an answer in a fixed form', 'places where requests to a language model ask for answers in a fixed form'];

/** what a request to a language model is given besides the question; counted where the request is made */
const REQUEST_OPTIONS: Pick<TextRule, 'idea' | 'what' | 'pattern'>[] = [
  { idea: 'prompt-engineering', what: STANDING_INSTRUCTIONS, pattern: option('system|system_instruction|systemInstruction') },
  { idea: 'prompt-engineering', what: STANDING_INSTRUCTIONS, pattern: option('role', '["\'](system|developer)["\']') },
  { idea: 'tool-calling', what: ['place where a request to a language model is offered tools', 'places where requests to a language model are offered tools'], pattern: option('tools') },
  { idea: 'structured-outputs', what: FIXED_FORM, pattern: option('response_format|responseFormat|output_format|outputFormat|response_schema|responseSchema|text_format') },
  { idea: 'structured-outputs', what: FIXED_FORM, pattern: option('output_config|outputConfig', '\\{[^}]{0,200}?\\bformat["\']?\\s*:') },
];

export function requestOptionProofs(files: CodeFile[]): Proof[] {
  const asking = files.filter((f) => f.facts.aiCalls.some(asksLanguageModel)).map((f) => ({ f, isNearRequest: nearRequest(f) }));
  return REQUEST_OPTIONS.map(({ idea, what, pattern }) => ({ idea, what, uses: asking.flatMap(({ f, isNearRequest }) => find(f, f.code, pattern).filter((u) => isNearRequest(u.line))) }));
}

/** True for lines of a function that makes a request to a language model, calls one that does, or is called by one. */
function nearRequest({ facts }: CodeFile): (line: number) => boolean {
  const asking = new Set(facts.aiCalls.filter(asksLanguageModel).map((a) => a.fromSymbolId));
  const near = new Set(asking);
  for (const { fromSymbolId, resolvedSymbolId } of facts.calls) {
    if (resolvedSymbolId && asking.has(resolvedSymbolId)) near.add(fromSymbolId);
    if (resolvedSymbolId && asking.has(fromSymbolId)) near.add(resolvedSymbolId);
  }
  return (line) => near.has(null) || facts.symbols.some((s) => near.has(s.id) && s.startLine <= line && line <= s.endLine);
}

export function textProofs(files: CodeFile[]): Proof[] {
  const withDatabase = files.filter(talksToDatabase(files));
  return [
    ...SQL_RULES.map((rule): Proof => ({ idea: rule.idea, what: rule.what, uses: withDatabase.flatMap((f) => find(f, f.code, rule.pattern)) })),
    ...RULES.map((rule): Proof => ({ idea: rule.idea, what: rule.what, uses: files.filter(rule.where).flatMap((f) => find(f, rule.bare ? f.bare : f.code, rule.pattern)) })),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// SQL written in the code
// ---------------------------------------------------------------------------------------------------------------

/**
 * The start of an SQL statement, written in capitals as SQL in code nearly always is; a sentence such as "SELECT a file"
 * is not one. A statement can go on in the next text (Python joins texts that stand side by side), so a list of
 * columns alone counts too.
 */
const SQL =
  /^\s*(SELECT\s[\s\S]*?\bFROM\s|SELECT\s+(DISTINCT\s+)?[\w.*"`$(){}]+(\s*,\s*[\w.*"`$(){}]+)*\s*,?\s*$|INSERT\s+(OR\s+[A-Z]+\s+)?INTO\s|UPDATE\s+\S+\s+SET\s|DELETE\s+FROM\s|REPLACE\s+INTO\s|WITH\s+(RECURSIVE\s+)?\w+[\s\S]*?\bAS\s*\(|CREATE\s+(OR\s+REPLACE\s+)?(TEMP(ORARY)?\s+)?(TABLE|INDEX|UNIQUE\s+INDEX|VIEW|VIRTUAL\s+TABLE|TRIGGER|EXTENSION|ROLE|SCHEMA)\b|ALTER\s+(TABLE|ROLE|INDEX)\s|DROP\s+(TABLE|INDEX|VIEW|ROLE|TRIGGER)\s|PRAGMA\s+\w|(BEGIN|COMMIT|ROLLBACK)(\s+[A-Z]+)*\s*;?\s*$|ROLLBACK\s+TO\s|SAVEPOINT\s|RELEASE\s+(SAVEPOINT\s+)?\S|VACUUM\b|ATTACH\s+DATABASE\s|EXPLAIN\s|SET\s+(LOCAL|SESSION|TRANSACTION)\s|GRANT\s+\w|REVOKE\s+\w|TRUNCATE\s)/;
/** statements that carry values */
const WITH_VALUES = /^\s*(SELECT|INSERT|UPDATE|DELETE|REPLACE|WITH)\s/;
/** `?`, `$1`, `%s`, `%(name)s`, `:name`, `@name`: the value is handed over beside the statement */
const PLACEHOLDER = /\?|\$\d|%s|%\(\w+\)s|(?<![:\w]):[a-z_]\w*|(?<![\w.])@[a-z_]\w*/i;
/** a tag that marks a template as SQL: sql`SELECT ...` */
const SQL_TAG = /(^|\.)sql$/i;

const DATABASE_PACKAGE = /^(sqlite3|better-sqlite3|node:sqlite|aiosqlite|pg|postgres|mysql2?|pymysql|psycopg2?|asyncpg|duckdb|sqlalchemy|sqlmodel|knex|mssql)(\/|\.|$)/;

/**
 * Files that work with a database: they import a database package, the parsers saw them send SQL, or such a file
 * imports them (a file of statements, for example). A text elsewhere counts only when it is handed straight to a
 * function: in a teaching text or a list of quiz answers SQL is only an example.
 */
function talksToDatabase(files: CodeFile[]): (f: CodeFile) => boolean {
  const near = new Set<string>();
  for (const f of files) {
    if (!f.importsFrom(DATABASE_PACKAGE) && !f.facts.dataAccess.some((a) => a.statement && a.statement !== 'transaction')) continue;
    near.add(f.path);
    for (const i of f.facts.imports) if (i.resolvedPath) near.add(i.resolvedPath);
  }
  return (f) => near.has(f.path);
}

/** "SQL is written in 120 places": a text with one or more statements, in a file that works with a database or handed to a function. */
export function sqlProofs(files: CodeFile[]): Proof[] {
  const isNear = talksToDatabase(files);
  const written = files.flatMap((f) =>
    f.family === 'js' || f.family === 'py'
      ? f.texts.filter((t) => SQL.test(t.text) && (t.before === '(' || SQL_TAG.test(t.before) || isNear(f))).map((t) => ({ f, t }))
      : [],
  );
  const kept = written.filter(({ t }) => WITH_VALUES.test(t.text) && PLACEHOLDER.test(t.text) && !(t.after === '%' && /%s|%\(\w+\)s/.test(t.text)));
  const use = ({ f, t }: (typeof written)[number]): Use => ({ path: f.path, line: t.line });
  return [
    { idea: 'sql', what: ['place where SQL is written', 'places where SQL is written'], uses: [...written.map(use), ...files.flatMap(statementsOfSqlFile)] },
    { idea: 'sql-injection', what: ['SQL statement that keeps values apart from the command', 'SQL statements that keep values apart from the command'], uses: kept.map(use) },
  ];
}

/** `{{ config(...) }}` and `{% if %}`: a template around the SQL, as dbt writes it */
const TEMPLATE_TAGS = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g;

/** every statement of an .sql file, at the line where it starts */
function statementsOfSqlFile(f: CodeFile): Use[] {
  if (f.family !== 'sql') return [];
  const out: Use[] = [];
  let line = 1;
  const sql = f.code.join('\n').replace(TEMPLATE_TAGS, (tag) => tag.replace(/[^\n]/g, ' '));
  for (const statement of sql.split(';')) {
    const start = statement.search(/\S/);
    if (start >= 0 && SQL.test(statement.toUpperCase())) out.push({ path: f.path, line: line + (statement.slice(0, start).match(/\n/g)?.length ?? 0) });
    line += statement.match(/\n/g)?.length ?? 0;
  }
  return out;
}

function find(f: CodeFile, lines: string[], pattern: RegExp, having?: RegExp): Use[] {
  const text = lines.join('\n');
  const out: Use[] = [];
  let line = 1;
  let counted = 0;
  for (const m of text.matchAll(pattern)) {
    for (; counted < m.index; counted++) if (text[counted] === '\n') line++;
    if (!having || having.test(m[0])) out.push({ path: f.path, line });
  }
  return out;
}
