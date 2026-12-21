/** Database tables and their fields, and where the code reads and writes them. */
import type { DataFacts, FactRef } from '@codeatlas/shared';
import { parseSqlTables } from '../parsers/sql.js';
import { escapeRegExp, groupBy, uniqueRefs, type FactsContext, type Found } from './context.js';

type Table = DataFacts['tables'][number];
/** `variable` is the name the code uses for the table when that is not the table's own name */
interface Declared {
  table: Table;
  variable: string | null;
}

export function buildTables(ctx: FactsContext): Table[] {
  const statements = ctx.found('sql');
  const declared = [...inDatabaseFiles(ctx), ...inCode(ctx, statements), ...inPython(ctx), ...inPrisma(ctx)];
  const tables = [...groupBy(declared, (d) => d.table.name.toLowerCase()).values()].map((same) => same[0]);
  addLaterFields(ctx, tables, statements);
  for (const d of tables) addUses(ctx, d, statements);
  return tables.map((d) => d.table).sort((a, b) => a.ref.path.localeCompare(b.ref.path) || (a.ref.line ?? 0) - (b.ref.line ?? 0));
}

// ---------------------------------------------------------------------------------------------------------------
// CREATE TABLE
// ---------------------------------------------------------------------------------------------------------------

function tablesIn(text: string, path: string, line: number, ctx: FactsContext): Declared[] {
  return parseSqlTables(text, line).map((t) => ({
    variable: null,
    table: {
      name: t.name,
      fields: t.columns.map((c) => ({ name: c.name, type: c.type || null, key: c.pk ? 'primary' : c.fk ? 'foreign' : null })),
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
    for (const m of text.matchAll(/\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?["`]?(\w+)["`]?\s+ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)["`]?\s+(\w+)/gi)) {
      const table = tables.find((t) => t.table.name.toLowerCase() === m[1].toLowerCase())?.table;
      if (table && !/^(CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK|INDEX|KEY)$/i.test(m[2]) && !table.fields.some((f) => f.name === m[2])) table.fields.push({ name: m[2], type: m[3], key: null });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// tables written as code
// ---------------------------------------------------------------------------------------------------------------

function inPython(ctx: FactsContext): Declared[] {
  return ctx.found('tables').map((t) => ({ variable: t.variable, table: { name: t.name, fields: t.fields, ref: ctx.ref(t.path, t.line), readAt: [], writtenAt: [] } }));
}

function inPrisma(ctx: FactsContext): Declared[] {
  return ctx.ownTexts(/\.prisma$/).flatMap(({ path, text }) =>
    [...text.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)].map((m): Declared => {
      const fields = m[2].split('\n').flatMap((line): Table['fields'] => {
        const f = /^\s*(\w+)\s+(\w+)(\[\])?\??\s*(.*)$/.exec(line);
        // a field whose type is another model is a connection, not something stored here
        if (!f || f[3] || new RegExp(`^model\\s+${f[2]}\\s*\\{`, 'm').test(text)) return [];
        return [{ name: f[1], type: f[2], key: /@id\b/.test(f[4]) ? 'primary' : null }];
      });
      return { variable: m[1][0].toLowerCase() + m[1].slice(1), table: { name: m[1], fields, ref: { path, line: text.slice(0, m.index).split('\n').length }, readAt: [], writtenAt: [] } };
    }),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// where they are used
// ---------------------------------------------------------------------------------------------------------------

function usesTable(sql: string, table: string): 'read' | 'write' | null {
  const name = `["\`\\[]?(?:\\w+\\.)?${escapeRegExp(table)}\\b`;
  if (new RegExp(`\\b(INTO|UPDATE(?:\\s+OR\\s+\\w+)?|DELETE\\s+FROM|TRUNCATE(?:\\s+TABLE)?)\\s+${name}`, 'i').test(sql)) return 'write';
  return new RegExp(`\\b(FROM|JOIN)\\s+${name}`, 'i').test(sql) ? 'read' : null;
}

function addUses(ctx: FactsContext, { table, variable }: Declared, statements: Found<'sql'>[]): void {
  const uses: Record<'read' | 'write', FactRef[]> = { read: [], write: [] };
  const talksToDatabase = new Set(statements.filter((s) => s.run).map((s) => s.path));
  for (const s of statements) {
    const op = talksToDatabase.has(s.path) && !isDefinition(s.text) ? usesTable(s.text, table.name) : null;
    if (op) uses[op].push(ctx.ref(s.path, s.line));
  }
  if (variable) {
    const named = new RegExp(`(^|\\.)${escapeRegExp(variable)}(\\.|$)`);
    for (const u of ctx.found('tableUses')) if (named.test(u.variable)) uses[u.op].push(ctx.ref(u.path, u.line));
  }
  table.readAt = uniqueRefs(uses.read);
  table.writtenAt = uniqueRefs(uses.write);
}
