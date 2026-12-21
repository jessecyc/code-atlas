/**
 * One listener for many rows: `list.addEventListener("click", e => { if (!e.target.closest("button[data-action=delete]")) ... })`.
 * The control a person uses is the element the handler looks for, not the list. It is matched with the elements this
 * file creates, by the same attributes the selector asks for.
 */
import ts from 'typescript';
import { exprPath, literalText, unwrap } from './tsUtil.js';

/** An element the file creates, with the attributes that are set to literal values ("" when the value is not literal). */
export interface MadeElement {
  tag: string;
  attrs: Map<string, string>;
  /** the variable it is kept in, where its text is set */
  variable: ts.Identifier;
}

/** The selector a handler looks for above the element that was clicked; null when it looks for none or for several. */
export function delegatedSelector(body: ts.Node): string | null {
  const found = new Set<string>();
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && /\.(closest|matches)$/.test(exprPath(n.expression))) {
      const selector = literalText(n.arguments[0]);
      if (selector) found.add(selector);
    }
    ts.forEachChild(n, visit);
  };
  visit(body);
  return found.size === 1 ? [...found][0] : null;
}

/** Elements made with document.createElement() and what is written about them in the same block. */
export function madeElements(file: ts.SourceFile): MadeElement[] {
  const out: MadeElement[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const made = unwrap(n.initializer);
      const tag = ts.isCallExpression(made) && exprPath(made.expression) === 'document.createElement' ? literalText(made.arguments[0]) : null;
      const block = n.parent.parent?.parent;
      if (tag && block) out.push({ tag, attrs: attributesOf(n.name.text, block), variable: n.name });
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return out;
}

function attributesOf(name: string, block: ts.Node): Map<string, string> {
  const attrs = new Map<string, string>();
  const visit = (n: ts.Node): void => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const [object, ...path] = exprPath(n.left).split('.');
      const value = literalText(n.right) ?? '';
      if (object === name && path[0] === 'dataset' && path[1]) attrs.set(`data-${path[1].replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, value);
      else if (object === name && path.length === 1) attrs.set(path[0] === 'className' ? 'class' : path[0], value);
    } else if (ts.isCallExpression(n)) {
      const callee = exprPath(n.expression);
      const first = literalText(n.arguments[0]);
      if (callee === `${name}.setAttribute` && first) attrs.set(first, literalText(n.arguments[1]) ?? '');
      else if (callee === `${name}.classList.add`) attrs.set('class', [attrs.get('class') ?? '', ...n.arguments.map((a) => literalText(a) ?? '')].join(' '));
    }
    ts.forEachChild(n, visit);
  };
  visit(block);
  return attrs;
}

/** Simple selectors only: tag, .class, #id, [attr], [attr="value"]; anything else matches nothing. */
export function matchesSelector(selector: string, el: Pick<MadeElement, 'tag' | 'attrs'>): boolean {
  if (!/^[a-z]*(?:[.#][\w-]+|\[[\w-]+(?:=(?:"[^"]*"|'[^']*'|[\w-]+))?\])*$/i.test(selector)) return false;
  const tag = /^[a-z]+/i.exec(selector)?.[0];
  if (tag && tag !== el.tag) return false;
  const classes = (el.attrs.get('class') ?? '').split(/\s+/);
  for (const [, mark, name, attr, , value] of selector.matchAll(/([.#])([\w-]+)|\[([\w-]+)(=["']?([^"'\]]*)["']?)?\]/g)) {
    if (mark === '.' && !classes.includes(name)) return false;
    if (mark === '#' && el.attrs.get('id') !== name) return false;
    if (attr && !el.attrs.has(attr)) return false;
    if (attr && value !== undefined && el.attrs.get(attr) !== value) return false;
  }
  return true;
}
