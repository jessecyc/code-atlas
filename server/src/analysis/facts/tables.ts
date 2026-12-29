/** Database tables and their fields, and where the code reads and writes them. */
import type { DataFacts, FactRef } from '@codeatlas/shared';
import { looksLikeSql, parseSqlTables } from '../parsers/sql.js';
import { isDatabaseVia } from '../resources.js';
import { escapeRegExp, groupBy, uniqueRefs, type FactsContext, type Found } from './context.js';

type Table = DataFacts['tables'][number];
/** `variable` is the name the code uses for the table when that is not the table's own name */
interface Declared {
  table: Table;
  variable: string | null;
}

export function buildTables(ctx: FactsContext): Table[] {
  const statements = ctx.found('sql');
  const calls = databaseCalls(ctx);
  const declared = [...inDatabaseFiles(ctx), ...inCode(ctx, statements), ...writtenAsCode(ctx), ...inPrisma(ctx)];
  const tables = [...groupBy([...declared, ...onlyUsed(ctx, declared, calls)], (d) => ownName(d.table.name)).values()].map(oneOf);
  addLaterFields(ctx, tables, statements);
  for (const d of tables) addUses(ctx, d, statements, calls);
  return tables.map(({ table, variable }) => (variable && ownName(variable) !== ownName(table.name) ? { ...table, calledAs: variable } : table)).sort((a, b) => a.ref.path.localeCompare(b.ref.path) || (a.ref.line ?? 0) - (b.ref.line ?? 0));
}

/** "public.todos", "Todos" and "todos" are one table */
export const ownName = (table: string): string => table.slice(table.lastIndexOf('.') + 1).toLowerCase();

/** a table that is written down twice (a migration and a class) keeps the name the code uses for it */
const oneOf = (same: Declared[]): Declared => ({ ...(same.find((d) => d.table.fields.length) ?? same[0]), variable: same.find((d) => d.variable)?.variable ?? null });

// ---------------------------------------------------------------------------------------------------------------
// CREATE TABLE
// ---------------------------------------------------------------------------------------------------------------

function tablesIn(text: string, path: string, line: number, ctx: FactsContext): Declared[] {
  return parseSqlTables(text, line).map((t) => ({
    variable: null,
    table: {
      name: t.name.replace(/^public\./i, ''),
      fields: t.columns.map((c) => ({ name: c.name, type: c.type || null, key: c.pk ? 'primary' : c.fk ? 'foreign' : null, ...(c.fk ? { of: c.fk.table } : {}) })),
      ref: ctx.ref(path, t.line),
      readAt: [],
      writtenAt: [],
    },
  }));
}

function inDatabaseFiles(ctx: FactsContext): Declared[] {
  return ctx.ownTexts(/\.(sql|psql|pgsql)$/i).filter(({ path }) => ctx.isApp(path)).flatMap(({ path, text }) => tablesIn(text, path, 1, ctx));
}

/**
 * CREATE TABLE inside a string is only a table of this app when the database gets to see it: the string itself is
 * run, or a statement that is run uses one of the tables of that file. Examples in teaching text are neither.
 */
function inCode(ctx: FactsContext, statements: Found<'sql'>[]): Declared[] {
  const used = statements.filter((s) => s.run && !isDefinition(s.text));
  return [...groupBy(statements.filter((s) => isDefinition(s.text)), (s) => s.path)].flatMap(([path, definitions]) => {
    const tables = definitions.flatMap((d) => tablesIn(d.text, path, d.line, ctx));
    const real = definitions.some((d) => d.run) || tables.some(({ table }) => used.some((s) => usesTable(s.text, table.name) !== null));
    return real ? tables : [];
  });
}

const isDefinition = (sql: string): boolean => /\bCREATE\s+(?:\w+\s+){0,2}TABLE\b/i.test(sql);

/** ALTER TABLE x ADD COLUMN y */
function addLaterFields(ctx: FactsContext, tables: Declared[], statements: Found<'sql'>[]): void {
  const texts = [...ctx.ownTexts(/\.(sql|psql|pgsql)$/i).filter(({ path }) => ctx.isApp(path)).map(({ text }) => text), ...statements.map((s) => s.text)];
  for (const text of texts) {
    for (const m of text.matchAll(/\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?["`]?((?:\w+\.)?\w+)["`]?\s+ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)["`]?\s+(\w+)/gi)) {
      const table = tables.find((t) => ownName(t.table.name) === ownName(m[1]))?.table;
      if (table && !/^(CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK|INDEX|KEY)$/i.test(m[2]) && !table.fields.some((f) => f.name === m[2])) table.fields.push({ name: m[2], type: m[3], key: null });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// tables written as code
// ---------------------------------------------------------------------------------------------------------------

/** classes of an ORM, and tables or models made by a call */
function writtenAsCode(ctx: FactsContext): Declared[] {
  return ctx.found('tables').map((t) => ({ variable: t.variable, table: { name: t.name, fields: t.fields, ref: ctx.ref(t.path, t.line), readAt: [], writtenAt: [] } }));
}

function inPrisma(ctx: FactsContext): Declared[] {
  return ctx.ownTexts(/\.prisma$/).flatMap(({ path, text }) =>
    [...text.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)].map((m): Declared => {
      const fields = m[2].split('\n').flatMap((line): Table['fields'] => {
        const f = /^\s*(\w+)\s+(\w+)(\[\])?\??\s*(.*)$/.exec(line);
        // a field whose type is another model is a connection, not something stored here
        if (!f || f[3] || new RegExp(`^model\\s+${f[2]}\\s*\\{`, 'm').test(text)) return [];
        const of = new RegExp(`^\\s*\\w+\\s+(\\w+)\\??\\s+@relation\\([^)]*fields:\\s*\\[\\s*${f[1]}\\b`, 'm').exec(m[2])?.[1];
        return [{ name: f[1], type: f[2], key: /@id\b/.test(f[4]) ? 'primary' : of ? 'foreign' : null, ...(of ? { of } : {}) }];
      });
      return { variable: m[1][0].toLowerCase() + m[1].slice(1), table: { name: m[1], fields, ref: { path, line: text.slice(0, m.index).split('\n').length }, readAt: [], writtenAt: [] } };
    }),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// where they are used
// ---------------------------------------------------------------------------------------------------------------

interface DatabaseCall {
  /** table, collection or class as the code writes it */
  name: string;
  op: 'read' | 'write';
  via: string;
  ref: FactRef;
}

/** Calls of database libraries, as the parsers of the project found them: `prisma.post.create()`, `Post.objects.all()`. */
function databaseCalls(ctx: FactsContext): DatabaseCall[] {
  return ctx.parsed
    .filter((p) => ctx.isApp(p.path))
    .flatMap((p) => p.dataAccess.flatMap((d): DatabaseCall[] => (d.target && d.kind !== 'unknown' && isDatabaseVia(d.via) && !looksLikeSql(d.statement) ? [{ name: d.target, op: d.kind, via: d.via, ref: ctx.fileRef(p.path, d.line) }] : [])));
}

/** libraries that name the table in the call itself, so it exists also when nothing in the project describes it */
const NAMES_ITS_TABLE = /^(supabase|firestore|mongodb)$/;

function onlyUsed(ctx: FactsContext, declared: Declared[], calls: DatabaseCall[]): Declared[] {
  const known = new Set(declared.flatMap((d) => [ownName(d.table.name), ...(d.variable ? [ownName(d.variable)] : [])]));
  return calls
    .filter((c) => NAMES_ITS_TABLE.test(c.via) && !known.has(ownName(c.name)))
    .map((c): Declared => ({ variable: null, table: { name: c.name, fields: [], ref: c.ref, readAt: [], writtenAt: [] } }));
}

function usesTable(sql: string, table: string): 'read' | 'write' | null {
  const name = `["\`\\[]?(?:\\w+["\`\\]]?\\.["\`\\[]?)?${escapeRegExp(table.slice(table.lastIndexOf('.') + 1))}\\b`;
  if (new RegExp(`\\b(INTO|UPDATE(?:\\s+OR\\s+\\w+)?|DELETE\\s+FROM|TRUNCATE(?:\\s+TABLE)?)\\s+${name}`, 'i').test(sql)) return 'write';
  return new RegExp(`\\b(FROM|JOIN)\\s+${name}`, 'i').test(sql) ? 'read' : null;
}

function addUses(ctx: FactsContext, { table, variable }: Declared, statements: Found<'sql'>[], calls: DatabaseCall[]): void {
  const uses: Record<'read' | 'write', FactRef[]> = { read: [], write: [] };
  const talksToDatabase = new Set(statements.filter((s) => s.run).map((s) => s.path));
  for (const s of statements) {
    const op = talksToDatabase.has(s.path) && !isDefinition(s.text) ? usesTable(s.text, table.name) : null;
    if (op) uses[op].push(ctx.ref(s.path, s.line));
  }
  const names = new Set([ownName(table.name), ...(variable ? [ownName(variable)] : [])]);
  for (const c of calls) if (names.has(ownName(c.name))) uses[c.op].push(c.ref);
  if (variable) {
    const named = new RegExp(`(^|\\.)${escapeRegExp(variable)}(\\.|$)`);
    for (const u of ctx.found('tableUses')) if (named.test(u.variable)) uses[u.op].push(ctx.ref(u.path, u.line));
  }
  table.readAt = uniqueRefs(uses.read);
  table.writtenAt = uniqueRefs(uses.write);
}
