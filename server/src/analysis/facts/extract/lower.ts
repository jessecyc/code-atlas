/** Turns JavaScript / TypeScript expressions into the small expressions of ir.ts. Syntax only, no type checker. */
import ts from 'typescript';
import { literalText, objProp, propName, unwrap } from '../../parsers/tsUtil.js';
import { UNKNOWN, type Expr, type ImportIr } from './ir.js';

const MAX_ITEMS = 200;
const SAME_VALUE_METHOD = /^(trim|trimEnd|trimStart|toString|normalize|valueOf)$/;
const SAME_VALUE_CALL = /^(String|Number|parseInt|parseFloat|encodeURIComponent|encodeURI|Object\.freeze|fileURLToPath|url\.fileURLToPath)$/;

export const PATH_MODULE = /^(node:)?path(\/posix|\/win32)?$/;

/** What an identifier stands for when it comes from another module, for telling `join` of node:path from any other `join`. */
export type ImportLookup = (name: string) => ImportIr | undefined;

export function isEnvObject(e: ts.Expression): boolean {
  const u = unwrap(e);
  if (!ts.isPropertyAccessExpression(u) || u.name.text !== 'env') return false;
  const owner = unwrap(u.expression);
  if (ts.isMetaProperty(owner)) return true; // import.meta.env
  return ts.isIdentifier(owner) ? owner.text === 'process' || owner.text === 'Bun' : ts.isPropertyAccessExpression(owner) && owner.name.text === 'process';
}

export class Lowering {
  /** local names for process.env: `const env = process.env` */
  readonly envNames = new Set<string>();
  constructor(private readonly imported: ImportLookup) {}

  isEnv(e: ts.Expression): boolean {
    const u = unwrap(e);
    return isEnvObject(u) || (ts.isIdentifier(u) && this.envNames.has(u.text));
  }

  /** name of the setting an expression reads, or undefined when it reads none; null when the name is not literal */
  settingName(e: ts.Expression): string | null | undefined {
    if (ts.isPropertyAccessExpression(e)) return this.isEnv(e.expression) ? e.name.text : undefined;
    if (ts.isElementAccessExpression(e)) return this.isEnv(e.expression) ? literalText(e.argumentExpression) : undefined;
    if (ts.isCallExpression(e) && e.expression.getText() === 'Deno.env.get' && e.arguments[0]) return literalText(e.arguments[0]);
    return undefined;
  }

  lower(expression: ts.Expression | undefined): Expr {
    if (!expression) return UNKNOWN;
    const e = unwrap(expression);
    if (ts.isStringLiteralLike(e)) return { k: 'lit', v: e.text };
    if (ts.isNumericLiteral(e)) return { k: 'lit', v: e.text };
    if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return { k: 'lit', v: e.getText() };
    if (e.kind === ts.SyntaxKind.NullKeyword) return { k: 'none' };
    if (ts.isTemplateExpression(e)) return this.template(e);
    if (ts.isBinaryExpression(e)) return this.binary(e);
    if (ts.isConditionalExpression(e)) return { k: 'or', of: [this.lower(e.whenTrue), this.lower(e.whenFalse)] };
    if (ts.isIdentifier(e)) return this.identifier(e.text);
    if (e.kind === ts.SyntaxKind.ThisKeyword) return { k: 'name', n: 'this' };
    if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) return this.member(e);
    if (ts.isObjectLiteralExpression(e)) return this.object(e);
    if (ts.isArrayLiteralExpression(e)) return { k: 'list', of: e.elements.slice(0, MAX_ITEMS).map((x) => this.lower(x)) };
    if (ts.isCallExpression(e)) return this.call(e);
    if (ts.isNewExpression(e)) return this.construct(e);
    return UNKNOWN;
  }

  private template(e: ts.TemplateExpression): Expr {
    return { k: 'text', of: [{ k: 'lit', v: e.head.text }, ...e.templateSpans.flatMap((s): Expr[] => [this.lower(s.expression), { k: 'lit', v: s.literal.text }])] };
  }

  private binary(e: ts.BinaryExpression): Expr {
    const of = () => [this.lower(e.left), this.lower(e.right)];
    switch (e.operatorToken.kind) {
      case ts.SyntaxKind.PlusToken:
        return { k: 'text', of: of() };
      case ts.SyntaxKind.BarBarToken:
      case ts.SyntaxKind.QuestionQuestionToken:
        return { k: 'or', of: of() };
      default:
        return UNKNOWN;
    }
  }

  private identifier(name: string): Expr {
    if (name === 'undefined') return { k: 'none' };
    if (name === '__filename') return { k: 'here' };
    if (name === '__dirname') return { k: 'up', of: { k: 'here' }, by: 1 };
    return { k: 'name', n: name };
  }

  private member(e: ts.PropertyAccessExpression | ts.ElementAccessExpression): Expr {
    const setting = this.settingName(e);
    if (setting !== undefined) return setting === null ? { k: 'settingNamed', of: this.lower((e as ts.ElementAccessExpression).argumentExpression) } : { k: 'setting', n: setting };
    const name = ts.isPropertyAccessExpression(e) ? e.name.text : ts.isNumericLiteral(e.argumentExpression) ? e.argumentExpression.text : literalText(e.argumentExpression);
    if (name === null) return UNKNOWN;
    if (ts.isMetaProperty(unwrap(e.expression))) {
      if (name === 'url' || name === 'filename') return { k: 'here' };
      if (name === 'dirname') return { k: 'up', of: { k: 'here' }, by: 1 };
    }
    if (e.getText() === 'process.execPath') return { k: 'lit', v: 'node' };
    const of = this.lower(e.expression);
    if (name === 'href' || name === 'pathname') return of;
    return of.k === 'unknown' ? UNKNOWN : { k: 'get', of, n: name };
  }

  private object(e: ts.ObjectLiteralExpression): Expr {
    const of: Record<string, Expr> = Object.create(null) as Record<string, Expr>;
    for (const p of e.properties.slice(0, MAX_ITEMS)) {
      if (ts.isPropertyAssignment(p)) {
        const name = propName(p.name);
        if (name !== null) of[name] = this.lower(p.initializer);
      } else if (ts.isShorthandPropertyAssignment(p)) of[p.name.text] = this.identifier(p.name.text);
    }
    return { k: 'object', of };
  }

  private call(e: ts.CallExpression): Expr {
    const a = e.arguments;
    const pathFn = this.pathFunction(e.expression);
    if (pathFn === 'join' || pathFn === 'resolve') return { k: 'path', of: a.map((x) => (ts.isSpreadElement(x) ? this.spreadPath(x.expression) : this.lower(x))) };
    if (pathFn === 'dirname' && a[0]) return { k: 'up', of: this.lower(a[0]), by: 1 };
    if (pathFn === 'normalize' && a[0]) return this.lower(a[0]);
    const name = e.expression.getText();
    if (SAME_VALUE_CALL.test(name) && a[0]) return this.lower(a[0]);
    if (/(^|\.)homedir$/.test(name)) return { k: 'place', v: '~' };
    if (/(^|\.)(tmpdir|mkdtemp|mkdtempSync)$/.test(name)) return { k: 'place', v: '<temp>' };
    if (name === 'process.cwd') return { k: 'place', v: '.' };
    const setting = this.settingName(e);
    if (setting) return { k: 'setting', n: setting };
    if (ts.isPropertyAccessExpression(e.expression) && SAME_VALUE_METHOD.test(e.expression.name.text)) return this.lower(e.expression.expression);
    const f = this.lower(e.expression);
    if (f.k !== 'name' && f.k !== 'get') return UNKNOWN;
    return { k: 'call', f, a: a.map((x) => this.lower(ts.isSpreadElement(x) ? undefined : x)) };
  }

  /** `join(DIR, ...(WINDOWS ? ['Scripts', 'python.exe'] : ['bin', 'python']))`: the pieces of a list as one piece of the path */
  private spreadPath(e: ts.Expression): Expr {
    const u = unwrap(e);
    if (ts.isConditionalExpression(u)) return { k: 'or', of: [this.spreadPath(u.whenTrue), this.spreadPath(u.whenFalse)] };
    return ts.isArrayLiteralExpression(u) && u.elements.every((x) => !ts.isSpreadElement(x)) ? { k: 'path', of: u.elements.map((x) => this.lower(x)) } : UNKNOWN;
  }

  /** `join`, `resolve`, `dirname` or `normalize` of node:path, whatever it is called here */
  private pathFunction(callee: ts.Expression): string | null {
    const c = unwrap(callee);
    if (ts.isIdentifier(c)) {
      const i = this.imported(c.text);
      return i && PATH_MODULE.test(i.from) ? i.name : null;
    }
    if (!ts.isPropertyAccessExpression(c)) return null;
    const owner = c.expression.getText().replace(/\.(posix|win32)$/, '');
    const i = this.imported(owner);
    return i && PATH_MODULE.test(i.from) ? c.name.text : null;
  }

  private construct(e: ts.NewExpression): Expr {
    if (e.expression.getText() !== 'URL' || !e.arguments?.[0]) return UNKNOWN;
    const [rel, base] = e.arguments;
    if (!base) return this.lower(rel);
    const from = this.lower(base);
    return from.k === 'here' ? { k: 'path', of: [{ k: 'up', of: from, by: 1 }, this.lower(rel)] } : { k: 'text', of: [from, this.lower(rel)] };
  }
}

/** Value of a named option in the first object literal of a call. */
export function optionOf(call: ts.CallExpression, name: string): ts.Expression | null {
  for (const a of call.arguments) {
    const v = objProp(a, name);
    if (v) return v;
  }
  return null;
}
