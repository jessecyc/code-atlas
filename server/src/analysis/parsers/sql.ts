/**
 * SQL helpers: statement classification (read/write + target table) used by the
 * JS and Python extractors for embedded SQL strings, a small CREATE TABLE /
 * CREATE INDEX / CREATE VIEW parser, and the `.sql` file parser.
 *
 * This is a tolerant, regex/tokenizer based reader, not a full SQL grammar:
 * it understands the common DDL/DML shapes and leaves anything else as 'unknown'.
 */
import type { ParsedDataAccess, ParsedFile } from '@codeatlas/shared';
import { LineIndex, PARSER, collapse, emptyParsed, firstParagraph, oneSpace } from './common.js';

export interface SqlClassification {
  kind: ParsedDataAccess['kind'];
  verb: string | null;
  table: string | null;
}

export interface SqlColumn {
  name: string;
  type: string;
  pk: boolean;
  fk: { table: string; column: string | null } | null;
}

export interface SqlTable {
  name: string;
  line: number;
  columns: SqlColumn[];
}

const SQL_START = /^\s*(?:--[^\n]*\n\s*|\/\*[^*]*(?:\*(?!\/)[^*]*)*\*\/\s*)*(SELECT|INSERT|UPDATE|DELETE|REPLACE|UPSERT|MERGE|CREATE|DROP|ALTER|TRUNCATE|WITH|PRAGMA|BEGIN|COMMIT|ROLLBACK|VACUUM|ANALYZE|EXPLAIN|GRANT|SHOW|DESCRIBE|ATTACH|COPY)\b/i;

/** True when a string literal plausibly contains SQL (used to avoid treating any `.query('x')` as SQL). */
export function looksLikeSql(text: string | null | undefined): boolean {
  if (!text) return false;
  if (!SQL_START.test(text)) return false;
  // require a second SQL-ish keyword to avoid matching prose like "Select a file"
  return /\b(FROM|INTO|SET|TABLE|INDEX|VIEW|VALUES|WHERE|AS|EXISTS|TRANSACTION|JOIN|DATABASE|SCHEMA|TRIGGER|KEY)\b|^\s*(PRAGMA|BEGIN|COMMIT|ROLLBACK|VACUUM)\b/i.test(text);
}

function stripSqlComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
}

function cleanIdent(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const t = raw.replace(/[`"[\]]/g, '').trim();
  if (!t || /^\$|^\?|^:/.test(t) || t.startsWith('${')) return null;
  return t;
}

const IDENT = '((?:[`"\\[]?[\\w$.{}]+[`"\\]]?)(?:\\.[`"\\[]?[\\w$]+[`"\\]]?)?)';

/** Classify an SQL statement: SELECT -> read; INSERT/UPDATE/DELETE/REPLACE/CREATE/... -> write. */
export function classifySql(sqlText: string): SqlClassification {
  const sql = stripSqlComments(sqlText).trim();
  const m = /^(\w+)/.exec(sql);
  if (!m) return { kind: 'unknown', verb: null, table: null };
  const verb = m[1].toUpperCase();
  const grab = (re: RegExp): string | null => cleanIdent(re.exec(sql)?.[1]);
  switch (verb) {
    case 'SELECT':
      return { kind: 'read', verb, table: grab(new RegExp(`\\bFROM\\s+${IDENT}`, 'i')) };
    case 'INSERT':
    case 'REPLACE':
    case 'UPSERT':
      return { kind: 'write', verb, table: grab(new RegExp(`\\bINTO\\s+${IDENT}`, 'i')) };
    case 'UPDATE':
      return { kind: 'write', verb, table: grab(new RegExp(`^UPDATE\\s+(?:OR\\s+\\w+\\s+)?${IDENT}`, 'i')) };
    case 'DELETE':
      return { kind: 'write', verb, table: grab(new RegExp(`\\bFROM\\s+${IDENT}`, 'i')) };
    case 'MERGE':
      return { kind: 'write', verb, table: grab(new RegExp(`\\bINTO\\s+${IDENT}`, 'i')) };
    case 'TRUNCATE':
      return { kind: 'write', verb, table: grab(new RegExp(`^TRUNCATE\\s+(?:TABLE\\s+)?${IDENT}`, 'i')) };
    case 'CREATE': {
      const t = grab(new RegExp(`^CREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:TEMP(?:ORARY)?\\s+|VIRTUAL\\s+|UNLOGGED\\s+)?(?:TABLE|VIEW|MATERIALIZED\\s+VIEW)\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${IDENT}`, 'i'))
        ?? grab(new RegExp(`\\bON\\s+${IDENT}`, 'i'));
      return { kind: 'write', verb, table: t };
    }
    case 'DROP':
    case 'ALTER':
      return { kind: 'write', verb, table: grab(new RegExp(`^(?:DROP|ALTER)\\s+(?:TABLE|VIEW|INDEX)\\s+(?:IF\\s+EXISTS\\s+)?${IDENT}`, 'i')) };
    case 'WITH': {
      const w = /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+([`"[]?[\w$.]+[`"\]]?)/i.exec(sql);
      if (w) return { kind: 'write', verb, table: cleanIdent(w[2]) };
      // read: last FROM table that is not a CTE name
      const ctes = new Set([...sql.matchAll(/(\w+)\s+AS\s*\(/gi)].map((x) => x[1].toLowerCase()));
      const froms = [...sql.matchAll(/\bFROM\s+([`"[]?[\w$.]+[`"\]]?)/gi)].map((x) => cleanIdent(x[1])).filter((x): x is string => !!x);
      const real = froms.filter((f) => !ctes.has(f.toLowerCase()));
      return { kind: 'read', verb, table: real[0] ?? froms[0] ?? null };
    }
    case 'PRAGMA':
    case 'EXPLAIN':
    case 'SHOW':
    case 'DESCRIBE':
      return { kind: 'read', verb, table: null };
    case 'BEGIN':
    case 'COMMIT':
    case 'ROLLBACK':
      return { kind: 'write', verb, table: null };
    case 'COPY':
      return { kind: 'write', verb, table: grab(new RegExp(`^COPY\\s+${IDENT}`, 'i')) };
    default:
      return { kind: 'unknown', verb, table: null };
  }
}

export interface SqlStatement {
  text: string;
  /** 0-based offset of the first non-space character of the statement in the source text */
  offset: number;
}

/** Split SQL text into statements on top-level semicolons (quotes, comments and $$ bodies respected). */
export function splitSqlStatements(text: string): SqlStatement[] {
  const out: SqlStatement[] = [];
  let start = 0;
  let i = 0;
  const n = text.length;
  const push = (end: number) => {
    const raw = text.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    const body = raw.trim();
    if (body && stripSqlComments(body).trim()) out.push({ text: body, offset: start + lead });
  };
  while (i < n) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const e = text.indexOf('\n', i);
      i = e < 0 ? n : e + 1;
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === c) {
          if (text[j + 1] === c) j += 2;
          else break;
        } else j++;
      }
      i = j + 1;
    } else if (c === '$') {
      const tag = /^\$[A-Za-z_]*\$/.exec(text.slice(i, i + 40));
      if (tag) {
        const e = text.indexOf(tag[0], i + tag[0].length);
        i = e < 0 ? n : e + tag[0].length;
      } else i++;
    } else if (c === ';') {
      push(i);
      start = i + 1;
      i++;
    } else i++;
  }
  push(n);
  return out;
}

/** Split a parenthesised definition list on top-level commas. */
function splitTopLevel(body: string): { text: string; offset: number }[] {
  const parts: { text: string; offset: number }[] = [];
  let depth = 0;
  let start = 0;
  let quote: string | null = null;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      parts.push({ text: body.slice(start, i), offset: start });
      start = i + 1;
    }
  }
  parts.push({ text: body.slice(start), offset: start });
  return parts;
}

/** Find the matching close paren for the open paren at `open`. */
function matchParen(text: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Table constraints, as opposed to columns that happen to be called key, index or check: a constraint goes on with
 * its own keyword or with an opening bracket (after an optional name), a column goes on with its type.
 */
const CONSTRAINT_START =
  /^(?:CONSTRAINT\s+\S+\s+(?:PRIMARY|FOREIGN|UNIQUE|CHECK|EXCLUDE|NOT)\b|(?:PRIMARY|FOREIGN)\s+KEY\b|UNIQUE\s*(?:\(|(?:KEY|INDEX)\b|[\w`"[\]]+\s*\()|CHECK\s*\(|(?:INDEX|KEY)\s*(?:\(|[`"[]?[\w$]+[`"\]]?\s*(?:USING\s+\w+\s*)?\(\s*[`"[]?[A-Za-z_])|(?:FULLTEXT|SPATIAL)\s+(?:KEY|INDEX)?\s*[\w`"]*\s*\(|EXCLUDE\s+(?:USING\b|\())/i;

/**
 * Parse CREATE TABLE statements found anywhere in `text`. `baseLine` is the
 * 1-based line of text offset 0 (so embedded SQL strings map to real file lines).
 */
export function parseSqlTables(text: string, baseLine = 1): SqlTable[] {
  const tables: SqlTable[] = [];
  const idx = new LineIndex(text);
  const re = /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+|UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:[`"[]?[\w$]+[`"\]]?\.)?[`"[]?[\w$]+[`"\]]?)\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const name = cleanIdent(m[1]);
    if (!name) continue;
    const open = m.index + m[0].length - 1;
    const close = matchParen(text, open);
    if (close < 0) continue;
    const body = text.slice(open + 1, close);
    const columns: SqlColumn[] = [];
    const tablePk: string[] = [];
    const tableFks: { cols: string[]; table: string; col: string | null }[] = [];
    for (const part of splitTopLevel(body)) {
      const def = stripSqlComments(part.text).trim();
      if (!def) continue;
      if (CONSTRAINT_START.test(oneSpace(def))) {
        const pk = /PRIMARY\s+KEY\s*\(([^)]*)\)/i.exec(def);
        if (pk) tablePk.push(...pk[1].split(',').map((s) => cleanIdent(s) ?? '').filter(Boolean));
        const fk = /FOREIGN\s+KEY\s*\(([^)]*)\)\s*REFERENCES\s+([`"[]?[\w$.]+[`"\]]?)\s*(?:\(([^)]*)\))?/i.exec(def);
        if (fk) {
          tableFks.push({
            cols: fk[1].split(',').map((s) => cleanIdent(s) ?? '').filter(Boolean),
            table: cleanIdent(fk[2]) ?? fk[2],
            col: fk[3] ? cleanIdent(fk[3].split(',')[0]) : null,
          });
        }
        continue;
      }
      const cm = /^([`"[]?[\w$]+[`"\]]?)\s*(.*)$/s.exec(def);
      if (!cm) continue;
      const colName = cleanIdent(cm[1]);
      if (!colName) continue;
      const rest = cm[2];
      const typeMatch = /^([A-Za-z_][\w ]*?(?:\([^)]*\))?)(?=\s+(?:NOT|NULL|PRIMARY|REFERENCES|DEFAULT|UNIQUE|CHECK|CONSTRAINT|GENERATED|AUTO_INCREMENT|AUTOINCREMENT|COLLATE|ON)\b|\s*$)/i.exec(rest.trim());
      const type = (typeMatch?.[1] ?? rest.trim().split(/\s+/)[0] ?? '').trim();
      const ref = /REFERENCES\s+([`"[]?[\w$.]+[`"\]]?)\s*(?:\(\s*([`"[]?[\w$]+[`"\]]?)\s*\))?/i.exec(rest);
      columns.push({
        name: colName,
        type: collapse(type, 40),
        pk: /PRIMARY\s+KEY/i.test(rest),
        fk: ref ? { table: cleanIdent(ref[1]) ?? ref[1], column: ref[2] ? cleanIdent(ref[2]) : null } : null,
      });
    }
    for (const c of columns) {
      if (tablePk.some((p) => p.toLowerCase() === c.name.toLowerCase())) c.pk = true;
      const fk = tableFks.find((f) => f.cols.some((x) => x.toLowerCase() === c.name.toLowerCase()));
      if (fk && !c.fk) c.fk = { table: fk.table, column: fk.col };
    }
    tables.push({ name, line: baseLine + idx.line(m.index) - 1, columns });
  }
  return tables;
}

export interface SqlIndexInfo {
  name: string;
  table: string;
  columns: string[];
  unique: boolean;
  line: number;
}

export function parseSqlIndexes(text: string, baseLine = 1): SqlIndexInfo[] {
  const res: SqlIndexInfo[] = [];
  const idx = new LineIndex(text);
  const re = /\bCREATE\s+(UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([`"[]?[\w$.]+[`"\]]?)\s+ON\s+([`"[]?[\w$.]+[`"\]]?)\s*(?:USING\s+\w+\s*)?\(([^)]*)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    res.push({
      name: cleanIdent(m[2]) ?? m[2],
      table: cleanIdent(m[3]) ?? m[3],
      columns: m[4].split(',').map((s) => collapse(s.replace(/[`"[\]]/g, ''), 40)).filter(Boolean),
      unique: !!m[1],
      line: baseLine + idx.line(m.index) - 1,
    });
  }
  return res;
}

/**
 * dbt / Jinja templated SQL: `{{ ref('x') }}` -> x, `{{ source('a', 'b') }}` -> a.b, other
 * template tags blanked. Line structure is preserved so statement lines stay exact.
 */
function untemplate(content: string): { text: string; dbt: { refs: string[]; sources: string[]; materialized: string | null } | null } {
  if (!/\{\{|\{%/.test(content)) return { text: content, dbt: null };
  const refs: string[] = [];
  const sources: string[] = [];
  let materialized: string | null = null;
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  const text = content.replace(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\{#[\s\S]*?#\}/g, (tag) => {
    const ref = /^\{\{\s*ref\(\s*['"]([^'"]+)['"](?:\s*,\s*['"]([^'"]+)['"])?\s*\)\s*\}\}$/.exec(tag);
    if (ref) {
      const name = ref[2] ?? ref[1];
      refs.push(name);
      return name + blank(tag.slice(name.length));
    }
    const src = /^\{\{\s*source\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)\s*\}\}$/.exec(tag);
    if (src) {
      const name = `${src[1]}.${src[2]}`;
      sources.push(name);
      return name.length <= tag.length ? name + blank(tag.slice(name.length)) : name;
    }
    const mat = /materialized\s*=\s*['"](\w+)['"]/.exec(tag);
    if (mat) materialized = mat[1];
    return blank(tag);
  });
  return { text, dbt: { refs, sources, materialized } };
}

/** Parse a standalone `.sql` file: schema facts in extra + one ParsedDataAccess per statement. */
export function parseSqlFile(path: string, rawContent: string): ParsedFile {
  const pf = emptyParsed(path, 'sql', PARSER.sql);
  const { text: content, dbt } = untemplate(rawContent);
  const idx = new LineIndex(content);
  const tables = parseSqlTables(content);
  const indexes = parseSqlIndexes(content);
  const views: { name: string; line: number }[] = [];
  for (const m of content.matchAll(/\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"[]?[\w$.]+[`"\]]?)/gi)) {
    views.push({ name: cleanIdent(m[1]) ?? m[1], line: idx.line(m.index ?? 0) });
  }
  for (const st of splitSqlStatements(content)) {
    const cls = classifySql(st.text);
    if (!cls.verb) continue;
    const firstCode = stripSqlComments(st.text).trim();
    const codeOffset = st.offset + Math.max(0, st.text.indexOf(firstCode.slice(0, 12)));
    pf.dataAccess.push({
      kind: cls.kind,
      target: cls.table,
      statement: collapse(firstCode, 120),
      line: idx.line(codeOffset),
      via: 'sql',
      fromSymbolId: null,
    });
  }
  // leading comment block as module doc
  const lead = /^\s*((?:--[^\n]*\n\s*)+|\/\*[\s\S]*?\*\/)/.exec(rawContent);
  if (lead) pf.moduleDoc = firstParagraph(lead[1].replace(/^\s*--\s?/gm, '').replace(/^\/\*+|\*+\/$/g, '').replace(/^\s*\*\s?/gm, ''));
  pf.extra = { tables, indexes, views, statements: pf.dataAccess.length, ...(dbt ? { dbt } : {}) };
  return pf;
}
