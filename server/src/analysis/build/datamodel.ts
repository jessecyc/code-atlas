/**
 * Data-model facts (schema lens): SQL tables (from ParsedFile.extra.tables when a parser
 * provides them, otherwise CREATE TABLE statements found in schema/source text), Prisma
 * models, Python ORM / pydantic model classes, Mongoose / Sequelize / TypeORM models.
 * All extraction is parse-only and labelled by its source location.
 */
import type { DataModelFacts, SymbolInfo } from '@codeatlas/shared';
import { slug } from '../resources.js';
import type { BuildContext } from './context.js';
import { lineOfOffset } from './util.js';

type Entity = DataModelFacts['entities'][number];
type Field = Entity['fields'][number];
type Relation = DataModelFacts['relations'][number];

/** split at top-level commas (ignores commas inside parentheses) */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const SQL_CONSTRAINT = /^(PRIMARY|FOREIGN|UNIQUE|CONSTRAINT|CHECK|INDEX|KEY)\b/i;

/** Parse CREATE TABLE statements from SQL text (also SQL embedded in source strings). */
export function sqlTables(text: string): { name: string; fields: Field[]; relations: { from: string; to: string; label: string }[]; startLine: number; endLine: number }[] {
  const out: ReturnType<typeof sqlTables> = [];
  const re = /CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([A-Za-z_][\w.]*)[`"\]]?\s*\(/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const name = m[1];
    // find the matching closing parenthesis
    let depth = 1;
    let i = re.lastIndex;
    for (; i < text.length && depth > 0; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')') depth--;
    }
    const body = text.slice(re.lastIndex, i - 1);
    const fields: Field[] = [];
    const relations: { from: string; to: string; label: string }[] = [];
    for (const part of splitTopLevel(body)) {
      const p = part.replace(/\s+/g, ' ').trim();
      if (!p) continue;
      if (SQL_CONSTRAINT.test(p)) {
        const pk = /PRIMARY KEY\s*\(([^)]+)\)/i.exec(p);
        if (pk) for (const col of pk[1].split(',')) {
          const f = fields.find((x) => x.name === col.trim().replace(/[`"]/g, ''));
          if (f) f.key = 'primary';
        }
        const fk = /FOREIGN KEY\s*\(([^)]+)\)\s*REFERENCES\s+[`"]?(\w+)[`"]?\s*(?:\(([^)]+)\))?/i.exec(p);
        if (fk) {
          const col = fk[1].trim().replace(/[`"]/g, '');
          const f = fields.find((x) => x.name === col);
          const ref = `${fk[2]}${fk[3] ? `.${fk[3].trim()}` : ''}`;
          if (f) {
            f.key = f.key ?? 'foreign';
            f.references = ref;
          }
          relations.push({ from: name, to: fk[2], label: `${col} → ${ref}` });
        }
        continue;
      }
      const col = /^[`"[]?(\w+)[`"\]]?\s+([A-Za-z][\w ]*(?:\([^)]*\))?)?/.exec(p);
      if (!col) continue;
      const field: Field = { name: col[1] };
      const type = col[2]?.trim().split(/\s+(?=NOT|NULL|PRIMARY|REFERENCES|DEFAULT|UNIQUE|CHECK|AUTOINCREMENT|GENERATED)/i)[0];
      if (type) field.type = type;
      if (/PRIMARY KEY/i.test(p)) field.key = 'primary';
      const ref = /REFERENCES\s+[`"]?(\w+)[`"]?\s*(?:\(([^)]+)\))?/i.exec(p);
      if (ref) {
        field.key = field.key ?? 'foreign';
        field.references = `${ref[1]}${ref[2] ? `.${ref[2].trim()}` : ''}`;
        relations.push({ from: name, to: ref[1], label: `${field.name} → ${field.references}` });
      }
      fields.push(field);
    }
    out.push({ name, fields, relations, startLine: lineOfOffset(text, m.index), endLine: lineOfOffset(text, i) });
  }
  return out;
}

/**
 * Tables a parser recorded in ParsedFile.extra.tables. Accepts plain names and structured
 * objects ({ name, line, columns: [{ name, type, pk, fk: { table, column } }] } as produced by
 * the SQL extractor, or { fields / primaryKey / references } variants).
 */
function extraTables(extra: Record<string, unknown> | undefined): { name: string; fields: Field[]; line?: number; relations: { to: string; label: string }[] }[] {
  const raw = extra?.tables;
  if (!Array.isArray(raw)) return [];
  const out: { name: string; fields: Field[]; line?: number; relations: { to: string; label: string }[] }[] = [];
  for (const t of raw) {
    if (typeof t === 'string') {
      out.push({ name: t, fields: [], relations: [] });
      continue;
    }
    if (!t || typeof t !== 'object' || typeof (t as { name?: unknown }).name !== 'string') continue;
    const obj = t as { name: string; columns?: unknown; fields?: unknown; line?: unknown };
    const cols = Array.isArray(obj.columns) ? obj.columns : Array.isArray(obj.fields) ? obj.fields : [];
    const fields: Field[] = [];
    const relations: { to: string; label: string }[] = [];
    for (const c of cols) {
      if (typeof c === 'string') {
        fields.push({ name: c });
        continue;
      }
      if (!c || typeof c !== 'object' || typeof (c as { name?: unknown }).name !== 'string') continue;
      const cc = c as { name: string; type?: unknown; pk?: unknown; primaryKey?: unknown; key?: unknown; references?: unknown; fk?: unknown };
      const f: Field = { name: cc.name };
      if (typeof cc.type === 'string' && cc.type) f.type = cc.type;
      if (cc.pk === true || cc.primaryKey === true || cc.key === 'primary') f.key = 'primary';
      let ref: string | null = typeof cc.references === 'string' ? cc.references : null;
      if (!ref && cc.fk && typeof cc.fk === 'object' && typeof (cc.fk as { table?: unknown }).table === 'string') {
        const fk = cc.fk as { table: string; column?: unknown };
        ref = `${fk.table}${typeof fk.column === 'string' && fk.column ? `.${fk.column}` : ''}`;
      }
      if (ref) {
        f.key = f.key ?? 'foreign';
        f.references = ref;
        relations.push({ to: ref.split('.')[0], label: `${cc.name} → ${ref}` });
      }
      fields.push(f);
    }
    out.push({ name: obj.name, fields, line: typeof obj.line === 'number' ? obj.line : undefined, relations });
  }
  return out;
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

  for (const f of ctx.eligibleFiles()) {
    const path = f.inv.path;
    const text = f.content;
    const parsedTables = extraTables(f.parsed?.extra);
    if (parsedTables.length > 0) {
      for (const t of parsedTables) {
        const ref = ctx.ref(path, t.line);
        addEntity({ id: `entity:${slug(t.name)}`, name: t.name, kind: 'table', fields: t.fields, ref });
        for (const r of t.relations) relations.push({ from: t.name, to: r.to, label: r.label, ref });
      }
    }
    if (!text || !['source', 'schema', 'config'].includes(f.inv.fileClass)) continue;
    if (parsedTables.length === 0 && /CREATE\s+(TEMP\w*\s+)?TABLE/i.test(text)) {
      for (const t of sqlTables(text)) {
        addEntity({ id: `entity:${slug(t.name)}`, name: t.name, kind: 'table', fields: t.fields, ref: ctx.ref(path, t.startLine, t.endLine) });
        for (const r of t.relations) relations.push({ ...r, ref: ctx.ref(path, t.startLine, t.endLine) });
      }
    }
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
