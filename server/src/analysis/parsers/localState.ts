/**
 * Handlers that only change what is on screen: they set local state or compute values, but send, store or open nothing.
 * Also finds the function a local name stands for.
 */
import ts from 'typescript';
import { exprPath, innerFunction, isFunctionLike, propName, unwrap } from './tsUtil.js';

/** React-style state setter: setOpen(...), setItems(...) */
const SETTER = /^set[A-Z]\w*$/;
const NAVIGATION = /^(navigate|redirect|goto)$|^(router|history|navigation|location|Router)\.|^window\.(location|history|open)\b/;
/** Calls rooted here are pure / local (no I/O): Math.max, JSON.parse, console.log, Number(x) ... */
const TRIVIAL_ROOTS = new Set([
  'Math', 'JSON', 'Number', 'String', 'Boolean', 'Object', 'Array', 'Date', 'console', 'Symbol', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'encodeURIComponent', 'decodeURIComponent', 'structuredClone', 'Set', 'Map', 'URLSearchParams', 'RegExp', 'Intl', 'setTimeout', 'clearTimeout',
  'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask',
]);
/** Methods that only compute values or touch the focused DOM node (no request, storage or navigation). */
const TRIVIAL_METHODS = new Set([
  'preventDefault', 'stopPropagation', 'stopImmediatePropagation', 'persist', 'focus', 'blur', 'select', 'scrollIntoView', 'scrollTo', 'toggle',
  'map', 'filter', 'reduce', 'find', 'findIndex', 'findLast', 'findLastIndex', 'some', 'every', 'includes', 'indexOf', 'slice', 'concat', 'join',
  'split', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'replace', 'replaceAll', 'sort', 'toSorted', 'reverse', 'toReversed',
  'flat', 'flatMap', 'at', 'keys', 'values', 'entries', 'toString', 'toFixed', 'startsWith', 'endsWith', 'padStart', 'padEnd', 'has', 'getTime',
  'toISOString', 'valueOf', 'localeCompare', 'charAt', 'substring', 'with', 'then', 'catch', 'finally',
]);

/**
 * A handler is not significant when it provably only updates local UI state: React state setters,
 * preventDefault/focus-style DOM calls, pure builtins, and same-file functions that do only that.
 * Requests, storage, navigation, prop callbacks and anything unresolved keep it significant.
 */
export function handlerSignificant(handler: ts.Expression, at: ts.Node): boolean {
  return trivialHandler(handler, at, 0) !== true;
}

function trivialHandler(handler: ts.Expression, at: ts.Node, depth: number): boolean | null {
  if (depth > 3) return null;
  const u = unwrap(handler);
  if (isFunctionLike(u)) return trivialBody(u.body, at, depth);
  if (ts.isIdentifier(u)) {
    if (SETTER.test(u.text)) return true;
    const decl = localFunction(u.text, at);
    return decl ? trivialBody(decl, at, depth + 1) : null;
  }
  if (ts.isPropertyAccessExpression(u) && u.expression.kind === ts.SyntaxKind.ThisKeyword) {
    const decl = classMethod(u.name.text, at);
    return decl ? trivialBody(decl, at, depth + 1) : null;
  }
  return null;
}

function trivialBody(body: ts.Node, at: ts.Node, depth: number): boolean | null {
  if (depth > 3) return null; // deep (or mutually recursive) helpers: unknown, keep significant
  let verdict: boolean | null = true;
  const visit = (n: ts.Node): void => {
    if (verdict !== true) return;
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const r = trivialCall(n, at, depth);
      if (r !== true) {
        verdict = r === null ? false : r;
        return;
      }
    } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = exprPath(n.left);
      if (/^(window\.)?location\b|^document\.(cookie|location)$|^(window\.)?(localStorage|sessionStorage)\b/.test(left)) {
        verdict = false; // navigation / persistent storage
        return;
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(body);
  return verdict;
}

function trivialCall(n: ts.CallExpression | ts.NewExpression, at: ts.Node, depth: number): boolean | null {
  const c = exprPath(n.expression);
  const segs = c.split('.');
  const root = segs[0];
  const last = segs[segs.length - 1];
  if (NAVIGATION.test(c)) return false;
  if (ts.isNewExpression(n)) return TRIVIAL_ROOTS.has(c) ? true : false;
  if (segs.length === 1 && SETTER.test(c)) return true; // React state setter
  if (c === 'this.setState' || c === 'this.forceUpdate') return true;
  if (TRIVIAL_ROOTS.has(root) && root !== c) return true; // Math.max, JSON.parse, console.log, Object.keys ...
  if (segs.length === 1 && TRIVIAL_ROOTS.has(root)) return true; // Number(x), String(x), parseInt(x)
  if (segs.length > 1 && TRIVIAL_METHODS.has(last) && !/^(window|document|localStorage|sessionStorage|navigator|history|location|router|api|client|db|store|socket|ws)$/.test(root)) return true;
  if (segs.length === 1) {
    const decl = localFunction(c, at);
    if (decl) return trivialBody(decl, at, depth + 1);
  }
  if (segs.length === 2 && root === 'this') {
    const decl = classMethod(last, at);
    if (decl) return trivialBody(decl, at, depth + 1);
  }
  return false;
}

/** Body of a function named `name` declared in an enclosing function body or at module level of this file. */
export function localFunction(name: string, at: ts.Node): ts.Node | null {
  const fromStatements = (stmts: readonly ts.Statement[]): ts.Node | null => {
    for (const st of stmts) {
      if (ts.isFunctionDeclaration(st) && st.name?.text === name && st.body) return st.body;
      if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || d.name.text !== name || !d.initializer) continue;
          const fn = innerFunction(d.initializer);
          if (fn) return fn.body;
        }
      }
    }
    return null;
  };
  for (let p: ts.Node | undefined = at.parent; p; p = p.parent) {
    if (ts.isBlock(p) || ts.isSourceFile(p)) {
      const hit = fromStatements(p.statements);
      if (hit) return hit;
    }
  }
  return null;
}

function classMethod(name: string, at: ts.Node): ts.Node | null {
  for (let p: ts.Node | undefined = at.parent; p; p = p.parent) {
    if (!ts.isClassLike(p)) continue;
    for (const m of p.members) {
      if (propName(m.name) !== name) continue;
      if (ts.isMethodDeclaration(m) && m.body) return m.body;
      if (ts.isPropertyDeclaration(m) && m.initializer && isFunctionLike(unwrap(m.initializer))) return (unwrap(m.initializer) as ts.ArrowFunction).body;
    }
    return null;
  }
  return null;
}
