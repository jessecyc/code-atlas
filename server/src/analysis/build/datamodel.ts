/**
 * What the project's data looks like: SQL tables, Prisma models, Python ORM / pydantic classes, and Mongoose,
 * Sequelize and TypeORM models, each with the place it is defined.
 *
 * CREATE TABLE inside a string counts only when the program really has that table: the statement is run, or other
 * statements read or write it. Otherwise it is example text.
 */
import type { DataModelFacts, SymbolInfo } from '@codeatlas/shared';
import { parseSqlTables, type SqlTable } from '../parsers/sql.js';
import { slug } from '../resources.js';
import type { BuildContext, FileEntry } from './context.js';
import { lineOfOffset } from './util.js';

type Entity = DataModelFacts['entities'][number];
type Field = Entity['fields'][number];
type Relation = DataModelFacts['relations'][number];

function tableFields(t: SqlTable): { fields: Field[]; relations: { to: string; label: string }[] } {
  const relations: { to: string; label: string }[] = [];
  const fields = t.columns.map((c): Field => {
    const references = c.fk ? `${c.fk.table}${c.fk.column ? `.${c.fk.column}` : ''}` : undefined;
    if (c.fk) relations.push({ to: c.fk.table, label: `${c.name} → ${references}` });
    return { name: c.name, ...(c.type ? { type: c.type } : {}), ...(c.pk ? { key: 'primary' as const } : c.fk ? { key: 'foreign' as const } : {}), ...(references ? { references } : {}) };
  });
  return { fields, relations };
}

/** tables of one file: those of a schema file or of a statement that is run, else those in its text */
function tablesOf(f: FileEntry, isUsed: (table: string) => boolean): SqlTable[] {
  const recorded = (f.parsed?.extra?.tables ?? []) as SqlTable[];
  const text = f.content ?? '';
  const written = ['source', 'schema', 'config'].includes(f.inv.fileClass) && /CREATE\s+(TEMP\w*\s+)?TABLE/i.test(text) ? parseSqlTables(text) : [];
  // the parser notes where the statement is run; the definition is where it is written
  if (recorded.length) return recorded.map((t) => ({ ...t, line: written.find((w) => w.name === t.name)?.line ?? t.line }));
  return /\.sql$/i.test(f.inv.path) || written.filter((t) => isUsed(t.name)).length * 2 > written.length ? written : [];
}

const PY_ORM_BASES = /\b(Base|db\.Model|models\.Model|DeclarativeBase|SQLModel|Document|DynamicDocument|Model)\b/;
const PY_SCHEMA_BASES = /\b(BaseModel|TypedDict|Schema)\b/;

function pythonModelFields(lines: string[], sym: SymbolInfo): { fields: Field[]; relations: { to: string; label: string }[] } {
  const fields: Field[] = [];
  const relations: { to: string; label: string }[] = [];
  for (let i = sym.startLine; i < Math.min(sym.endLine, lines.length); i++) {
    const l = lines[i];
    const m = /^\s{2,}(\w+)\s*(?::\s*([^=#]+?))?\s*(?:=\s*(.+))?$/.exec(l);
    if (!m || m[1].startsWith('_') || /^(def|class|return|if|for|async|with|@)/.test(l.trim())) continue;
    const [, name, annot, value] = m;
    if (!annot && !value) continue;
    if (value && !/(Column|mapped_column|Field|relationship|models\.\w+|ForeignKey|db\.\w+|fields\.\w+)\(/.test(value) && !annot) continue;
    const f: Field = { name };
    const typeMatch = /(?:Column|mapped_column)\(\s*(?:db\.)?(\w+)/.exec(value ?? '') ?? /models\.(\w+Field|ForeignKey)/.exec(value ?? '');
    if (typeMatch) f.type = typeMatch[1];
    else if (annot) f.type = annot.trim().replace(/^Mapped\[(.+)\]$/, '$1');
    if (/primary_key\s*=\s*True/.test(value ?? '')) f.key = 'primary';
    const fk = /ForeignKey\(\s*['"]([\w.]+)['"]/.exec(value ?? '') ?? /models\.ForeignKey\(\s*['"]?(\w+)/.exec(value ?? '');
    if (fk) {
      f.key = f.key ?? 'foreign';
      f.references = fk[1];
      relations.push({ to: fk[1].split('.')[0], label: `${name} → ${fk[1]}` });
    }
    fields.push(f);
    if (fields.length >= 60) break;
  }
  return { fields, relations };
}

export function buildDataModel(ctx: BuildContext): DataModelFacts {
  const entities: Entity[] = [];
  const relations: Relation[] = [];
  const seen = new Set<string>();
  const addEntity = (e: Entity) => {
    const key = `${e.kind}:${e.name.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    entities.push(e);
  };

  const usedTables = new Set([...ctx.parsedByPath.values()].flatMap((p) => p.dataAccess.map((d) => d.target?.toLowerCase())));
  for (const f of ctx.eligibleFiles()) {
    const path = f.inv.path;
    const text = f.content;
    for (const t of tablesOf(f, (name) => usedTables.has(name.toLowerCase()))) {
      const ref = ctx.ref(path, t.line);
      const { fields, relations: refs } = tableFields(t);
      addEntity({ id: `entity:${slug(t.name)}`, name: t.name, kind: 'table', fields, ref });
      for (const r of refs) relations.push({ from: t.name, to: r.to, label: r.label, ref });
    }
    if (!text || !['source', 'schema', 'config'].includes(f.inv.fileClass)) continue;
    // Prisma models
    if (/\.prisma$/i.test(path)) {
      const re = /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
      for (let m = re.exec(text); m; m = re.exec(text)) {
        const fields: Field[] = [];
        for (const line of m[2].split(/\r?\n/)) {
          const fm = /^\s*(\w+)\s+([\w[\]?]+)(.*)$/.exec(line);
          if (!fm || fm[1].startsWith('@')) continue;
          const field: Field = { name: fm[1], type: fm[2] };
          if (/@id\b/.test(fm[3])) field.key = 'primary';
          const rel = /@relation\([^)]*references:\s*\[(\w+)\]/.exec(fm[3]);
          if (rel) {
            field.key = 'foreign';
            field.references = `${fm[2].replace(/[[\]?]/g, '')}.${rel[1]}`;
            relations.push({ from: m[1], to: fm[2].replace(/[[\]?]/g, ''), label: `${fm[1]} → ${field.references}` });
          }
          fields.push(field);
        }
        const start = lineOfOffset(text, m.index);
        addEntity({ id: `entity:${slug(m[1])}`, name: m[1], kind: 'model', fields, ref: ctx.ref(path, start, lineOfOffset(text, m.index + m[0].length)) });
      }
    }
    // JS ORMs: mongoose.model('Task', ...), sequelize.define('Task', ...), @Entity() class Task
    if (/\.(m?[jt]sx?|cjs)$/i.test(path)) {
      const jsRe = /mongoose\.model\(\s*['"](\w+)['"]|sequelize\.define\(\s*['"](\w+)['"]|@Entity\([^)]*\)\s*(?:export\s+)?class\s+(\w+)/g;
      for (let m = jsRe.exec(text); m; m = jsRe.exec(text)) {
        const name = m[1] ?? m[2] ?? m[3];
        const line = lineOfOffset(text, m.index);
        addEntity({ id: `entity:${slug(name)}`, name, kind: m[1] ? 'document' : 'model', fields: [], ref: ctx.ref(path, line) });
      }
    }
    // Python ORM / schema classes
    if (/\.py$/i.test(path)) {
      const lines = text.split(/\r?\n/);
      for (const s of ctx.symbolsByFile.get(path) ?? []) {
        if (s.kind !== 'class') continue;
        const header = s.signature ?? lines[s.startLine - 1] ?? '';
        const bases = /\(([^)]*)\)/.exec(header)?.[1] ?? '';
        if (!bases) continue;
        const orm = PY_ORM_BASES.test(bases) && !/\bBaseModel\b/.test(bases);
        const schema = !orm && PY_SCHEMA_BASES.test(bases);
        if (!orm && !schema) continue;
        const { fields, relations: rels } = pythonModelFields(lines, s);
        if (fields.length === 0) continue;
        const tableName = /__tablename__\s*=\s*['"](\w+)['"]/.exec(lines.slice(s.startLine, s.endLine).join('\n'))?.[1];
        addEntity({ id: `entity:${slug(s.name)}`, name: tableName ? `${s.name} (${tableName})` : s.name, kind: orm ? 'model' : 'schema', fields, ref: ctx.symbolRef(s) });
        for (const r of rels) relations.push({ from: s.name, to: r.to, label: r.label, ref: ctx.symbolRef(s) });
      }
    }
  }
  return { entities, relations };
}
