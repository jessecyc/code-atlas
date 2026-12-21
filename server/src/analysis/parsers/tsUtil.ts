/**
 * Syntax-only helpers over the TypeScript AST (no type checker, no Program).
 */
import ts from 'typescript';
import { collapse } from './common.js';
import type { SymbolInfo } from '@codeatlas/shared';

/** Lexical context while walking a file. */
export interface Scope {
  /** nearest enclosing named symbol (null = module level) */
  sym: SymbolInfo | null;
  /** nearest enclosing class symbol */
  cls: SymbolInfo | null;
  /** parameter / callback-local names visible here (closure-inclusive) */
  params: Set<string>;
  /** ordered parameters of the nearest *named* function (HTTP-wrapper detection) */
  ownParams: string[];
  /** parameter type annotations of the nearest function (TS) */
  paramTypes: Map<string, string>;
  inFunction: boolean;
  parent: Scope | null;
}

export function moduleScope(): Scope {
  return { sym: null, cls: null, params: new Set(), ownParams: [], paramTypes: new Map(), inFunction: false, parent: null };
}

/** Strip parentheses, `await`, type assertions and non-null assertions. */
export function unwrap(e: ts.Expression): ts.Expression {
  let cur = e;
  for (;;) {
    if (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur) || ts.isTypeAssertionExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isAwaitExpression(cur)) {
      cur = cur.expression;
    } else return cur;
  }
}

/** Dotted access path of an expression: `this.repo.save`, `db.prepare(...).run`, `handlers[...]`. */
export function exprPath(e: ts.Expression): string {
  const u = unwrap(e);
  if (ts.isIdentifier(u)) return u.text;
  if (ts.isPrivateIdentifier(u)) return u.text;
  if (u.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  if (u.kind === ts.SyntaxKind.SuperKeyword) return 'super';
  if (u.kind === ts.SyntaxKind.ImportKeyword) return 'import';
  if (ts.isPropertyAccessExpression(u)) return `${exprPath(u.expression)}.${u.name.text}`;
  if (ts.isElementAccessExpression(u)) {
    const a = u.argumentExpression;
    if (ts.isStringLiteralLike(a) && /^[A-Za-z_$][\w$]*$/.test(a.text)) return `${exprPath(u.expression)}.${a.text}`;
    return `${exprPath(u.expression)}[…]`;
  }
  if (ts.isCallExpression(u)) return `${exprPath(u.expression)}(...)`;
  if (ts.isNewExpression(u)) return `new ${exprPath(u.expression)}(...)`;
  if (ts.isMetaProperty(u)) return `${ts.tokenToString(u.keywordToken) ?? 'meta'}.${u.name.text}`;
  return collapse(u.getText(), 60);
}

/** Root identifier of an access chain (`this` for this.x.y, `db` for db.prepare(...).run). */
export function rootIdent(e: ts.Expression): string | null {
  let cur = unwrap(e);
  for (;;) {
    if (ts.isIdentifier(cur)) return cur.text;
    if (cur.kind === ts.SyntaxKind.ThisKeyword) return 'this';
    if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur) || ts.isCallExpression(cur)) cur = unwrap(cur.expression);
    else return null;
  }
}

export function isFunctionLike(n: ts.Node | undefined): n is ts.ArrowFunction | ts.FunctionExpression {
  return !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n));
}

/** Default value of a parameter visible at `node` (`function ask(url, send = fetch)`). */
export function parameterDefault(node: ts.Node, name: string): ts.Expression | null {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    if (!ts.isFunctionLike(p)) continue;
    const param = p.parameters.find((x) => ts.isIdentifier(x.name) && x.name.text === name);
    if (param) return param.initializer ?? null;
  }
  return null;
}

/**
 * Wrappers that hand back the function they are given, so `const save = debounce(() => ..., 300)` names that function
 * "save". Only the name depends on this list; what the code does is read from the function itself.
 */
const FUNCTION_WRAPPER = /^(?:(?:React|_|lodash)\.)?(useCallback|useEvent|useEffectEvent|debounce|throttle|once|memoize|memo|forwardRef|observer|cache|asyncHandler|catchAsync|wrapAsync)$/;

export function isFunctionWrapper(call: ts.CallExpression): boolean {
  return FUNCTION_WRAPPER.test(exprPath(call.expression)) && call.arguments.length > 0;
}

/** The function inside `useCallback(() => ...)`, `debounce(function () { ... }, 300)`; the function itself when it is not wrapped. */
export function innerFunction(e: ts.Expression): ts.ArrowFunction | ts.FunctionExpression | null {
  let u = unwrap(e);
  while (ts.isCallExpression(u) && isFunctionWrapper(u)) u = unwrap(u.arguments[0]);
  return isFunctionLike(u) ? u : null;
}

export function propName(name: ts.PropertyName | ts.BindingName | undefined): string | null {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) return name.text;
  if (ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) {
    const e = name.expression;
    if (ts.isStringLiteralLike(e)) return e.text;
    return null;
  }
  return null;
}

export function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

export function isAsyncFn(node: ts.Node): boolean {
  return hasModifier(node, ts.SyntaxKind.AsyncKeyword);
}

/** Literal string value: '...', `...` without substitutions. */
export function literalText(e: ts.Expression | undefined): string | null {
  if (!e) return null;
  const u = unwrap(e);
  if (ts.isStringLiteral(u) || ts.isNoSubstitutionTemplateLiteral(u)) return u.text;
  return null;
}

export function numericLiteral(e: ts.Expression | undefined): number | null {
  if (!e) return null;
  const u = unwrap(e);
  if (ts.isNumericLiteral(u)) return Number(u.text);
  return null;
}

/** Find a property in an object literal by name. */
export function objProp(obj: ts.Expression | undefined, name: string): ts.Expression | null {
  if (!obj) return null;
  const o = unwrap(obj);
  if (!ts.isObjectLiteralExpression(o)) return null;
  for (const p of o.properties) {
    if (ts.isPropertyAssignment(p) && propName(p.name) === name) return p.initializer;
    if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) return p.name;
    if (ts.isMethodDeclaration(p) && propName(p.name) === name) return p as unknown as ts.Expression;
  }
  return null;
}

/** Names bound by a parameter / binding pattern. */
export function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  const out: string[] = [];
  for (const el of name.elements) {
    if (ts.isOmittedExpression(el)) continue;
    out.push(...bindingNames(el.name));
  }
  return out;
}

/** Simple type name from an annotation: `TaskService`, `services.TaskService`; null for complex types. */
export function simpleTypeName(t: ts.TypeNode | undefined): string | null {
  if (!t) return null;
  if (ts.isTypeReferenceNode(t)) {
    const n = t.typeName;
    return ts.isIdentifier(n) ? n.text : `${entityName(n.left)}.${n.right.text}`;
  }
  return null;
}

function entityName(n: ts.EntityName): string {
  return ts.isIdentifier(n) ? n.text : `${entityName(n.left)}.${n.right.text}`;
}

/** Does the subtree contain JSX? */
export function containsJsx(node: ts.Node): boolean {
  let found = false;
  const walk = (n: ts.Node): void => {
    if (found) return;
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) {
      found = true;
      return;
    }
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}

export function containsCall(node: ts.Node): boolean {
  let found = false;
  const walk = (n: ts.Node): void => {
    if (found) return;
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      found = true;
      return;
    }
    ts.forEachChild(n, walk);
  };
  ts.forEachChild(node, walk);
  return found;
}

/** Short description of a function node for handlerText: `async (req, res) => {…}`. */
export function fnSummary(fn: ts.FunctionLikeDeclaration): string {
  const params = fn.parameters.map((p) => collapse(p.name.getText(), 30)).join(', ');
  const asyncKw = isAsyncFn(fn) ? 'async ' : '';
  if (ts.isArrowFunction(fn)) return `${asyncKw}(${params}) => {…}`;
  const name = fn.name && ts.isIdentifier(fn.name) ? ` ${fn.name.text}` : '';
  return `${asyncKw}function${name}(${params}) {…}`;
}

/** Text of an argument list, collapsed to ~80 chars. */
export function argsPreview(args: ts.NodeArray<ts.Expression> | undefined): string {
  if (!args || !args.length) return '';
  const parts = args.map((a) => {
    const u = a;
    if (ts.isArrowFunction(u) || ts.isFunctionExpression(u)) return fnSummary(u);
    return u.getText();
  });
  return collapse(parts.join(', '), 80);
}

export function isAwaited(node: ts.Node): boolean {
  let p = node.parent;
  while (p && (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p))) p = p.parent;
  return !!p && ts.isAwaitExpression(p);
}
