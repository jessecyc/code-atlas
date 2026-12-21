/** Reads a JavaScript / TypeScript expression into the small value form of values.ts (literals, names, gaps). */
import ts from 'typescript';
import type { SymbolInfo } from '@codeatlas/shared';
import { collapse } from './common.js';
import type { JsExtractor } from './typescript.js';
import { exprPath, literalText, propName, unwrap } from './tsUtil.js';
import { NONE, UNKNOWN, textVal, type TextPart, type Val } from './values.js';

const MAX_DEPTH = 7;
const MAX_ITEMS = 60;
/** Methods that do not change what a literal says: `method.toUpperCase()`, `url.toString()`. */
const SAME_TEXT_METHOD = /^(toString|trim|toUpperCase|toLowerCase|valueOf)$/;

export class JsValues {
  constructor(private readonly x: JsExtractor) {}

  /** `owner` is the named function the expression belongs to; only its parameters can be followed to callers. */
  read(e: ts.Expression | undefined, owner: SymbolInfo | null, depth = 0): Val {
    if (!e || depth > MAX_DEPTH) return e ? UNKNOWN : NONE;
    const u = unwrap(e);
    const next = (x: ts.Expression | undefined) => this.read(x, owner, depth + 1);
    if (ts.isStringLiteral(u) || ts.isNoSubstitutionTemplateLiteral(u)) return textVal(u.text);
    if (ts.isTemplateExpression(u)) {
      const parts: TextPart[] = u.head.text ? [u.head.text] : [];
      for (const s of u.templateSpans) {
        parts.push({ src: this.source(s.expression), val: next(s.expression) });
        if (s.literal.text) parts.push(s.literal.text);
      }
      return { k: 'text', parts };
    }
    if (ts.isNumericLiteral(u)) return { k: 'number', value: Number(u.text) };
    if (u.kind === ts.SyntaxKind.NullKeyword) return NONE;
    if (ts.isIdentifier(u)) return this.identifier(u, owner, depth);
    if (ts.isPropertyAccessExpression(u)) return this.property(u, owner, depth);
    if (ts.isConditionalExpression(u)) return { k: 'either', options: [next(u.whenTrue), next(u.whenFalse)], decided: 'running' };
    if (ts.isBinaryExpression(u)) return this.binary(u, next);
    if (ts.isObjectLiteralExpression(u)) return this.object(u, next);
    if (ts.isArrayLiteralExpression(u)) return { k: 'list', items: u.elements.slice(0, MAX_ITEMS).map((i) => (ts.isSpreadElement(i) ? UNKNOWN : next(i))) };
    if (ts.isNewExpression(u)) return this.newUrl(u, next);
    if (ts.isCallExpression(u)) return this.call(u, next);
    return UNKNOWN;
  }

  private source(e: ts.Expression): string {
    return collapse(e.getText(this.x.sf), 60);
  }

  private binary(u: ts.BinaryExpression, next: (e: ts.Expression) => Val): Val {
    const op = u.operatorToken.kind;
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) return { k: 'either', options: [next(u.left), next(u.right)], decided: 'first' };
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return { k: 'either', options: [next(u.right), NONE], decided: 'running' };
    if (op !== ts.SyntaxKind.PlusToken) return UNKNOWN;
    const l = next(u.left);
    const r = next(u.right);
    const mayBeText = (v: Val) => v.k === 'text' || v.k === 'name' || v.k === 'param' || v.k === 'call';
    if (l.k !== 'text' && r.k !== 'text' && !(mayBeText(l) && mayBeText(r))) return UNKNOWN;
    const parts = (v: Val, e: ts.Expression): TextPart[] => (v.k === 'text' ? v.parts : [{ src: this.source(e), val: v }]);
    return { k: 'text', parts: [...parts(l, u.left), ...parts(r, u.right)] };
  }

  private object(u: ts.ObjectLiteralExpression, next: (e: ts.Expression) => Val): Val {
    const props: Record<string, Val> = {};
    const rest: Val[] = [];
    for (const p of u.properties.slice(0, MAX_ITEMS)) {
      if (ts.isSpreadAssignment(p)) rest.push(next(p.expression));
      else if (ts.isShorthandPropertyAssignment(p)) props[p.name.text] = next(p.name);
      else if (ts.isPropertyAssignment(p)) {
        const name = propName(p.name);
        if (name) props[name] = next(p.initializer);
      }
    }
    return { k: 'object', props, rest };
  }

  private property(u: ts.PropertyAccessExpression, owner: SymbolInfo | null, depth: number): Val {
    const path = exprPath(u);
    if (path === 'import.meta.dirname') return { k: 'here', up: 0 };
    if (path === 'process.execPath') return textVal('node');
    const key = u.name.text;
    const of = this.read(u.expression, owner, depth + 1);
    if (u.expression.kind === ts.SyntaxKind.ThisKeyword) return { k: 'name', path: ['this', key] };
    if (of.k === 'param') return { k: 'param', index: of.index, name: of.name, path: [...of.path, key] };
    if (of.k === 'name') return { k: 'name', path: [...of.path, key] };
    if (of.k === 'object') return of.props[key] ?? (of.rest.length ? UNKNOWN : NONE);
    if (key === 'href' && of.k === 'text') return of;
    return UNKNOWN;
  }

  private newUrl(u: ts.NewExpression, next: (e: ts.Expression | undefined) => Val): Val {
    if (exprPath(u.expression) !== 'URL' || !u.arguments?.length) return UNKNOWN;
    const [rel, base] = u.arguments;
    if (base && this.isThisFile(base)) return this.joined([{ src: '', val: { k: 'here', up: 0 } }, { src: this.source(rel), val: next(rel) }]);
    // always a text with one or two parts: `url.pathname` is not a property of what the address was made from
    const path: TextPart = { src: this.source(rel), val: next(rel) };
    return { k: 'text', parts: base && !/^https?:/.test(literalText(rel) ?? '') ? [{ src: this.source(base), val: next(base) }, path] : [path] };
  }

  private call(u: ts.CallExpression, next: (e: ts.Expression | undefined) => Val): Val {
    const callee = exprPath(u.expression);
    const [a0] = u.arguments;
    if (/^(path\.)?(posix\.)?(join|resolve)$/.test(callee)) return this.joined(u.arguments.map((a) => ({ src: this.source(a), val: next(a) })));
    if (/^(path\.)?dirname$/.test(callee) && a0) {
      if (this.isThisFile(a0)) return { k: 'here', up: 0 };
      const of = next(a0);
      return of.k === 'here' ? { k: 'here', up: of.up + 1 } : UNKNOWN;
    }
    if (/^(url\.)?(fileURLToPath|pathToFileURL)$/.test(callee) || callee === 'JSON.stringify') return next(a0);
    const target = unwrap(u.expression);
    if (!u.arguments.length && ts.isPropertyAccessExpression(target) && SAME_TEXT_METHOD.test(target.name.text)) return next(target.expression);
    if (/[()[\]\s…]/.test(callee)) return UNKNOWN;
    return { k: 'call', callee, args: u.arguments.slice(0, 6).map((a) => (ts.isSpreadElement(a) ? UNKNOWN : next(a))) };
  }

  /** Path segments joined with '/': `path.join(ROOT, 'data', name)`. */
  private joined(items: { src: string; val: Val }[]): Val {
    const parts = items.flatMap((i, n): TextPart[] => [...(n ? ['/'] : []), ...(i.val.k === 'text' ? i.val.parts : [i])]);
    return { k: 'text', parts };
  }

  /** `import.meta.url`, `__filename`, also wrapped in fileURLToPath(). */
  private isThisFile(e: ts.Expression): boolean {
    const u = unwrap(e);
    if (ts.isCallExpression(u) && /(^|\.)fileURLToPath$/.test(exprPath(u.expression))) return !!u.arguments[0] && this.isThisFile(u.arguments[0]);
    return /^(import\.meta\.(url|filename)|__filename)$/.test(exprPath(u));
  }

  private identifier(id: ts.Identifier, owner: SymbolInfo | null, depth: number): Val {
    const name = id.text;
    if (name === 'undefined') return NONE;
    if (name === '__dirname') return { k: 'here', up: 0 };
    for (let p: ts.Node | undefined = id.parent; p; p = p.parent) {
      if (ts.isFunctionLike(p)) {
        const hit = this.parameter(p, name, owner, depth);
        if (hit) return hit;
      } else if (ts.isBlock(p) || ts.isCaseOrDefaultClause(p)) {
        const hit = this.localConstant(p.statements, name, owner, depth);
        if (hit) return hit;
      } else if (bindsInside(p, name)) return UNKNOWN;
    }
    return { k: 'name', path: [name] };
  }

  /** A parameter of the owning function can be followed to its callers; one of any other function cannot. */
  private parameter(fn: ts.SignatureDeclaration, name: string, owner: SymbolInfo | null, depth: number): Val | null {
    for (let index = 0; index < fn.parameters.length; index++) {
      const p = fn.parameters[index];
      const path = bindingPath(p.name, name);
      if (!path) continue;
      if (p.dotDotDotToken || path.rest || !owner || this.x.functionSymbols.get(fn) !== owner) return UNKNOWN;
      const def = path.initializer ?? (path.keys.length ? undefined : p.initializer);
      return { k: 'param', index, name, path: path.keys, ...(def ? { fallback: this.read(def, owner, depth + 1) } : {}) };
    }
    return null;
  }

  private localConstant(statements: readonly ts.Statement[], name: string, owner: SymbolInfo | null, depth: number): Val | null {
    for (const st of statements) {
      if (ts.isFunctionDeclaration(st) && st.name?.text === name) return { k: 'name', path: [name] };
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        const path = bindingPath(d.name, name);
        if (!path) continue;
        if (!(d.parent.flags & ts.NodeFlags.Const) || !d.initializer || path.rest) return UNKNOWN;
        return this.membersOf(this.read(d.initializer, owner, depth + 1), path.keys, path.initializer ? this.read(path.initializer, owner, depth + 1) : null);
      }
    }
    return null;
  }

  /** `const { url, method = 'GET' } = opts` */
  private membersOf(of: Val, keys: string[], fallback: Val | null): Val {
    if (!keys.length) return of;
    if (of.k === 'param') return { k: 'param', index: of.index, name: of.name, path: [...of.path, ...keys], ...(fallback ? { fallback } : {}) };
    if (of.k === 'name' && !fallback) return { k: 'name', path: [...of.path, ...keys] };
    if (of.k === 'object') return keys.length === 1 ? of.props[keys[0]] ?? fallback ?? UNKNOWN : UNKNOWN;
    return UNKNOWN;
  }
}

/** `for (const url of urls)`, `catch (e)`: a name that has another value each time. */
function bindsInside(p: ts.Node, name: string): boolean {
  const declared = ts.isForOfStatement(p) || ts.isForInStatement(p) || ts.isForStatement(p) ? p.initializer : undefined;
  if (declared && ts.isVariableDeclarationList(declared)) return declared.declarations.some((d) => bindingPath(d.name, name) !== null);
  return ts.isCatchClause(p) && !!p.variableDeclaration && bindingPath(p.variableDeclaration.name, name) !== null;
}

/** Where a name is bound inside a (destructured) binding: the property keys that lead to it, and its default. */
function bindingPath(binding: ts.BindingName, name: string): { keys: string[]; initializer?: ts.Expression; rest: boolean } | null {
  if (ts.isIdentifier(binding)) return binding.text === name ? { keys: [], rest: false } : null;
  if (!ts.isObjectBindingPattern(binding)) return binding.elements.some((e) => ts.isBindingElement(e) && bindingPath(e.name, name)) ? { keys: [], rest: true } : null;
  for (const e of binding.elements) {
    const inner = bindingPath(e.name, name);
    if (!inner) continue;
    const key = e.propertyName ? propName(e.propertyName) : ts.isIdentifier(e.name) ? e.name.text : null;
    if (e.dotDotDotToken || !key) return { keys: [], rest: true };
    const initializer = inner.initializer ?? (inner.keys.length ? undefined : e.initializer);
    return { keys: [key, ...inner.keys], ...(initializer ? { initializer } : {}), rest: inner.rest };
  }
  return null;
}
