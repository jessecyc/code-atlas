/** Tables and collections that JavaScript code describes: Mongoose and Sequelize models, Drizzle tables, TypeORM classes. */
import ts from 'typescript';
import { literalText, objProp, propName, unwrap } from '../../parsers/tsUtil.js';
import type { DeclaredTable } from './ir.js';

type Field = DeclaredTable['fields'][number];
type Named = Omit<DeclaredTable, 'line'>;

const DRIZZLE_TABLE = /^(pg|mysql|sqlite|singlestore)Table$/;
const TYPEORM_COLUMN = /^(Primary\w*Column|Column|CreateDateColumn|UpdateDateColumn|DeleteDateColumn|VersionColumn)$/;

/** `mongoose.model('Goal', goalSchema)`, `pgTable('notes', {...})`, `sequelize.define('Task', {...})`; `from` is the package a name was imported from */
export function tableOfCall(n: ts.CallExpression, from: (name: string) => string | undefined): Named | null {
  const callee = unwrap(n.expression);
  const [first, second] = n.arguments;
  const name = literalText(first);
  if (!name) return null;
  const last = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
  const root = ts.isPropertyAccessExpression(callee) ? callee.expression.getText() : last;
  if (last === 'model' && from(root) === 'mongoose') return { name, variable: variableOf(n), fields: schemaFields(second) };
  if (DRIZZLE_TABLE.test(last) && from(root)?.startsWith('drizzle-orm')) return { name, variable: variableOf(n), fields: properties(second).map(drizzleField) };
  if (last === 'define' && /sequelize$/i.test(root) && second) return { name, variable: variableOf(n), fields: properties(second).map(modelField) };
  return null;
}

/** `@Entity('tasks') class Task { @Column() title: string }` */
export function tableOfClass(n: ts.ClassDeclaration): Named | null {
  const entity = decorator(n, /^Entity$/);
  if (!entity || !n.name) return null;
  const fields = n.members.flatMap((m): Field[] => {
    const name = propName(m.name);
    if (!name || !ts.isPropertyDeclaration(m)) return [];
    const column = decorator(m, TYPEORM_COLUMN);
    const other = decorator(m, /^(ManyToOne|OneToOne)$/);
    if (column) return [{ name, type: m.type?.getText() ?? null, key: /^Primary/.test(nameOf(column)) ? 'primary' : null }];
    return other && decorator(m, /^JoinColumn$|^ManyToOne$/) ? [{ name, type: m.type?.getText() ?? null, key: 'foreign', ...(m.type ? { of: m.type.getText() } : {}) }] : [];
  });
  const [given] = entity.arguments;
  return { name: literalText(given) ?? literalText(objProp(given, 'name') ?? undefined) ?? n.name.text.toLowerCase(), variable: n.name.text, fields };
}

const nameOf = (call: ts.CallExpression): string => call.expression.getText();

function decorator(n: ts.HasDecorators, wanted: RegExp): ts.CallExpression | null {
  for (const d of ts.getDecorators(n) ?? []) if (ts.isCallExpression(d.expression) && wanted.test(nameOf(d.expression))) return d.expression;
  return null;
}

/** `const notes = pgTable(...)`, also through `mongoose.models.User || mongoose.model(...)` */
function variableOf(n: ts.Node): string | null {
  let at = n.parent;
  while (at && (ts.isBinaryExpression(at) || ts.isParenthesizedExpression(at) || ts.isAsExpression(at))) at = at.parent;
  return at && ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) ? at.name.text : null;
}

function properties(e: ts.Expression | undefined): ts.PropertyAssignment[] {
  const o = e && unwrap(e);
  return o && ts.isObjectLiteralExpression(o) ? o.properties.filter(ts.isPropertyAssignment) : [];
}

/** the fields of `new Schema({...})`, written in the call or given a name in the same file */
function schemaFields(e: ts.Expression | undefined): Field[] {
  let schema = e && unwrap(e);
  if (schema && ts.isIdentifier(schema)) schema = declared(schema.getSourceFile(), schema.text);
  const made = schema && (ts.isNewExpression(schema) || ts.isCallExpression(schema)) && /(^|\.)Schema$/.test(schema.expression.getText()) ? schema.arguments?.[0] : undefined;
  return properties(made).map(modelField);
}

function declared(file: ts.SourceFile, name: string): ts.Expression | undefined {
  for (const s of file.statements) {
    if (!ts.isVariableStatement(s)) continue;
    for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return unwrap(d.initializer);
  }
  return undefined;
}

/** `text: String`, `user: { type: ObjectId, ref: 'User' }`, `title: DataTypes.STRING` */
function modelField(p: ts.PropertyAssignment): Field {
  const given = unwrap(p.initializer);
  const value = ts.isArrayLiteralExpression(given) && given.elements[0] ? unwrap(given.elements[0]) : given;
  const type = ts.isObjectLiteralExpression(value) ? objProp(value, 'type') : value;
  const of = ts.isObjectLiteralExpression(value) ? literalText(objProp(value, 'ref') ?? undefined) : null;
  const primary = ts.isObjectLiteralExpression(value) && objProp(value, 'primaryKey')?.kind === ts.SyntaxKind.TrueKeyword;
  return { name: propName(p.name) ?? '', type: type && !ts.isObjectLiteralExpression(unwrap(type)) ? type.getText().split('.').pop()! : null, key: primary ? 'primary' : of ? 'foreign' : null, ...(of ? { of } : {}) };
}

/** `id: serial('id').primaryKey()`, `author: integer('author_id').references(() => users.id)` */
function drizzleField(p: ts.PropertyAssignment): Field {
  let at = unwrap(p.initializer);
  let [key, of]: [Field['key'], string | undefined] = [null, undefined];
  while (ts.isCallExpression(at) && ts.isPropertyAccessExpression(unwrap(at.expression))) {
    const link = unwrap(at.expression) as ts.PropertyAccessExpression;
    if (link.name.text === 'primaryKey') key = 'primary';
    if (link.name.text === 'references') of = /=>\s*(\w+)\./.exec(at.arguments[0]?.getText() ?? '')?.[1];
    at = unwrap(link.expression);
  }
  const column = ts.isCallExpression(at) ? at : null;
  return { name: literalText(column?.arguments[0]) ?? propName(p.name) ?? '', type: column?.expression.getText() ?? null, key: key ?? (of ? 'foreign' : null), ...(of ? { of } : {}) };
}
