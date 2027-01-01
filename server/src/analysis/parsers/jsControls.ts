/**
 * Controls of a page written in JavaScript / TypeScript: JSX elements, element helpers such as
 * `h("button", { onclick }, "Save")`, and listeners added to DOM nodes.
 *
 * What a control says, and whether a component or helper really draws one, can depend on another file. Both are
 * recorded here as written and settled in the post-pass (controls.ts). A helper is recognised by what it does, never
 * by its name.
 */
import ts from 'typescript';
import type { ParsedUiHandler } from '@codeatlas/shared';
import { HTML_TAGS, collapse } from './common.js';
import { GAP, USER_EVENTS, emptyLabel, type ComponentElement, type ComponentUse, type ControlLabel, type LabelPart } from './controlTypes.js';
import { delegatedSelector, madeElements, matchesSelector, type MadeElement } from './delegation.js';
import type { ControlSite } from './linkTypes.js';
import { FILLED_IN, allElements, attrOf, calledFunction, labelOf, parseMarkup, readable } from './markup.js';
import { handlerSignificant, localFunction } from './localState.js';
import type { JsExtractor } from './typescript.js';
import { containsCall, exprPath, fnSummary, isFunctionLike, literalText, objProp, propName, rootIdent, unwrap, type Scope } from './tsUtil.js';

/** Where a variable was created, as far as the pattern rules know ("element" with a selector, "xhr" ...). */
type OriginLookup = (path: string | null) => { kind: string; detail?: string | null } | null;

type JsxOpening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
type NamedFunction = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration;

/** The properties of a component, or the parameters of a function, by the local names they have inside it. */
interface Inputs {
  name: string;
  byLocal: Map<string, string>;
  /** name that holds all of them: `props`, `this.props` */
  all: string | null;
  /** name that holds the ones not taken out: `{ label, ...rest }` */
  rest: string | null;
}

/** A call whose arguments read like an element: a tag name, then properties, then children. */
interface ElementCall {
  tag: string;
  tagIndex: number;
  attrs: ts.ObjectLiteralExpression | undefined;
  children: readonly ts.Expression[];
}

interface NewControl {
  event: string;
  element: string;
  control: string | null;
  intrinsic: boolean;
  handler: ts.Expression;
  node: ts.Node;
  scope: Scope;
  /** prefix of the name an inline handler gets */
  owner?: string;
  /** give an inline handler its own symbol also when it calls nothing */
  always: boolean;
  inputs: Inputs | null;
}

/** Events that are never user actions: async completion, transport, process and stream signals. */
const NON_UI_EVENTS = new Set([
  'abort', 'message', 'messageerror', 'error', 'open', 'close', 'data', 'end', 'finish', 'exit', 'connect', 'connection', 'disconnect',
  'timeout', 'drain', 'readable', 'request', 'response', 'upgrade', 'listening', 'uncaughtException', 'unhandledRejection', 'beforeExit',
  'SIGINT', 'SIGTERM', 'SIGHUP', 'online', 'offline', 'storage', 'statechange', 'success', 'upgradeneeded', 'blocked', 'versionchange',
  'complete', 'progress', 'loadstart', 'loadend', 'readystatechange', 'icecandidate', 'track', 'datachannel', 'controllerchange',
  'updatefound', 'install', 'activate', 'fetch', 'push', 'sync', 'animationend', 'transitionend', 'animationstart', 'transitionstart',
]);
/** Page lifecycle events: a UI entry ("Load the page") only when registered on window/document. */
const PAGE_EVENTS = new Set(['load', 'DOMContentLoaded', 'beforeunload', 'unload', 'pagehide', 'pageshow', 'visibilitychange', 'hashchange', 'popstate', 'resize']);
const NODE_BUILTIN_PKGS = new Set(['fs', 'path', 'http', 'https', 'http2', 'net', 'child_process', 'worker_threads', 'os', 'stream', 'zlib', 'cluster', 'dgram', 'tls', 'readline', 'events', 'crypto', 'url', 'util']);
const FIELD = /^(input|select|textarea|option|datalist)$/;
/** Attributes that can name a control, or say what kind it is. */
const LABEL_ATTR = /^(aria-label|title|placeholder|label|alt|value|type)$/;
const NOTHING = /^(undefined|null|false|true)$/;
const MAX_TEXT_DEPTH = 4;
const MAX_LABEL_DISTANCE = 10;

export class JsControls {
  private readonly inputsByFunction = new Map<ts.Node, Inputs>();
  private linkedLabels: Map<string, LabelPart[]> | null = null;
  private browserishCache: boolean | undefined;
  private made: MadeElement[] | null = null;

  constructor(
    private readonly x: JsExtractor,
    private readonly originOf: OriginLookup,
  ) {}

  // -------------------------------------------------------------------------
  // recording
  // -------------------------------------------------------------------------

  private record(c: NewControl): ParsedUiHandler {
    const target = this.handlerTarget(c.handler);
    const name = `${c.owner ?? ''} ${c.element} ${c.event} handler`.trim();
    const inline = target.fn && (c.always || containsCall(target.fn)) ? this.x.syntheticFor(target.fn, name, 'function', c.scope) : null;
    const ui: ParsedUiHandler = {
      event: c.event,
      element: c.element,
      handlerSymbolId: inline?.id ?? null,
      handlerText: target.text,
      line: this.x.lineOf(c.node),
      label: null,
      intrinsic: c.intrinsic,
      componentName: this.componentNameAt(c.node),
      significant: handlerSignificant(c.handler, c.node),
    };
    if (c.control) ui.control = c.control;
    const prop = c.inputs ? this.onlyInput(c.handler, c.inputs) : null;
    if (prop) ui.fromProp = prop;
    this.x.pf.uiHandlers.push(ui);
    for (const expr of target.refs) this.x.link.pendingRefs.push({ target: ui as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr, scope: c.scope.sym });
    return ui;
  }

  private addSite(site: Omit<ControlSite, 'scope'>, scope: Scope): void {
    this.x.link.controls.push({ ...site, scope: scope.sym });
  }

  /** The function a handler stands for, also inside `handleSubmit(save)`, `fn.bind(this)`, `busy ? undefined : save`. */
  private handlerTarget(e: ts.Expression): { fn?: ts.ArrowFunction | ts.FunctionExpression; refs: string[]; text: string } {
    const u = unwrap(e);
    if (isFunctionLike(u)) return { fn: u, refs: [], text: fnSummary(u) };
    if (isReference(u)) {
      const given = ts.isIdentifier(u) ? behindFormHook(u) : null;
      return given ? { ...this.handlerTarget(given), text: exprPath(u) } : { refs: [exprPath(u)], text: exprPath(u) };
    }
    const text = collapse(u.getText(this.x.sf), 80);
    if (ts.isConditionalExpression(u)) {
      const branches = [u.whenTrue, u.whenFalse].filter((b) => !NOTHING.test(b.getText(this.x.sf)));
      return branches.length === 1 ? { ...this.handlerTarget(branches[0]), text } : { refs: [], text };
    }
    if (ts.isBinaryExpression(u) && u.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return { ...this.handlerTarget(u.right), text };
    if (!ts.isCallExpression(u)) return { refs: [], text };
    const callee = unwrap(u.expression);
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'bind') return { refs: [exprPath(callee.expression)], text };
    const fn = u.arguments.map((a) => unwrap(a)).find(isFunctionLike);
    if (fn) return { fn, refs: [], text };
    return { refs: [...u.arguments.filter(isReference), callee].map((a) => exprPath(a)), text };
  }

  // -------------------------------------------------------------------------
  // JSX
  // -------------------------------------------------------------------------

  onJsxElement(el: JsxOpening, scope: Scope): void {
    const tag = el.tagName.getText(this.x.sf);
    const native = isIntrinsicTag(el.tagName);
    const htmlTag = native ? tag.slice(tag.lastIndexOf('.') + 1) : null;
    const component = this.componentAt(el);
    const label = this.jsxLabel(el, htmlTag ?? tag);
    const handlers: ComponentElement['handlers'] = {};
    const given: ComponentUse['given'] = {};
    for (const a of el.attributes.properties) {
      const value = ts.isJsxAttribute(a) ? jsxValue(a) : undefined;
      if (!ts.isJsxAttribute(a) || !value) continue;
      const name = a.name.getText(this.x.sf);
      // React form actions: <form action={save}>
      const isAction = /^(action|formAction)$/.test(name) && /^(form|button|input)$/.test(htmlTag ?? '');
      if (!/^on[A-Z]/.test(name) && !isAction) {
        if (!native && isReference(unwrap(value))) given[name] = { expr: exprPath(value) };
        continue;
      }
      const ui = this.record({ event: isAction ? 'onSubmit' : name, element: `<${tag}>`, control: htmlTag, intrinsic: native, handler: value, node: a, scope, owner: scope.sym?.name, always: false, inputs: component });
      this.addSite({ ui, kind: native ? 'native' : 'component', target: htmlTag ?? tag, tagIndex: 0, prop: name, label }, scope);
      given[name] = { ui };
      const called = component ? this.calledInputs(value, component, a) : [];
      if (called.length) handlers[name] = called;
    }
    if (!native && Object.keys(given).length) this.x.link.componentUses.push({ component: tag, scope: scope.sym, given });
    if (component) this.addComponentElement(component, { tag: htmlTag ?? tag, native, handlers, rest: this.receivesRest(el, component), label });
  }

  private addComponentElement(component: Inputs, element: ComponentElement): void {
    if (!element.rest && !Object.keys(element.handlers).length) return;
    const info = this.x.link.components.get(component.name) ?? { name: component.name, named: [...component.byLocal.values()], elements: [] };
    info.elements.push(element);
    this.x.link.components.set(component.name, info);
  }

  private receivesRest(el: JsxOpening, component: Inputs): boolean {
    return el.attributes.properties.some((p) => ts.isJsxSpreadAttribute(p) && [component.rest, component.all].includes(exprPath(p.expression)));
  }

  private jsxLabel(el: JsxOpening, tag: string): ControlLabel {
    const label = emptyLabel(this.x.lineOf(el));
    for (const a of el.attributes.properties) {
      if (!ts.isJsxAttribute(a) || !a.initializer) continue;
      const name = a.name.getText(this.x.sf);
      if (!LABEL_ATTR.test(name)) continue;
      label.attrs[name] = ts.isStringLiteral(a.initializer) ? [{ text: readable(a.initializer.text) }] : this.exprParts(jsxValue(a), el, 0);
    }
    const full = ts.isJsxOpeningElement(el) ? el.parent : null;
    if (full && tag === 'form') label.children = this.submitText(full.children);
    else if (full && !FIELD.test(tag)) label.children = this.jsxText(full, 0);
    label.around = this.labelAround(full ?? el, this.jsxAttrSource(el, /^id$/));
    return label;
  }

  private jsxText(el: ts.JsxElement | ts.JsxFragment, depth: number): LabelPart[] {
    return this.jsxChildren(el.children, depth);
  }

  private jsxChildren(children: readonly ts.JsxChild[], depth: number): LabelPart[] {
    const out: LabelPart[] = [];
    for (const c of children) {
      if (ts.isJsxText(c)) out.push({ text: readable(c.text) });
      else if (ts.isJsxExpression(c)) out.push(...this.exprParts(c.expression, c, depth));
      else out.push({ text: ' ' }, ...this.elementText(c, depth), { text: ' ' });
    }
    return out;
  }

  /** Text of an element inside a control; a field's own options or value are not part of the label around it. */
  private elementText(e: ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment, depth: number): LabelPart[] {
    if (ts.isJsxSelfClosingElement(e) || depth >= MAX_TEXT_DEPTH) return [];
    if (ts.isJsxElement(e) && FIELD.test(e.openingElement.tagName.getText(this.x.sf))) return [];
    return this.jsxText(e, depth + 1);
  }

  /** What an expression adds to the text of a control. */
  private exprParts(e: ts.Expression | undefined, at: ts.Node, depth: number): LabelPart[] {
    if (!e) return [];
    const u = unwrap(e);
    if (ts.isJsxElement(u) || ts.isJsxSelfClosingElement(u) || ts.isJsxFragment(u)) return this.elementText(u, depth);
    if (NOTHING.test(u.getText(this.x.sf))) return [];
    if (ts.isConditionalExpression(u)) return oneOf(this.exprParts(u.whenTrue, at, depth), this.exprParts(u.whenFalse, at, depth));
    if (ts.isBinaryExpression(u) && u.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return oneOf(this.exprParts(u.right, at, depth), []);
    if (ts.isArrayLiteralExpression(u)) return u.elements.flatMap((i) => this.exprParts(i, at, depth));
    const nested = ts.isCallExpression(u) ? this.elementCall(u) : null;
    if (nested) return FIELD.test(nested.tag) || depth >= MAX_TEXT_DEPTH ? [] : [{ text: ' ' }, ...this.childText(nested.children, at, depth + 1), { text: ' ' }];
    const component = this.componentAt(at);
    const prop = component ? this.inputOf(u, component) : null;
    if (prop) return [{ prop }];
    const val = this.x.values.read(u, null);
    return val.k === 'text' && val.parts.every((p) => typeof p === 'string') ? [{ text: val.parts.join('') }] : [{ val }];
  }

  /** Text of the button that submits a form, searched in the content of the form. */
  private submitText(content: readonly ts.Node[]): LabelPart[] {
    let found: LabelPart[] | null = null;
    const seen = new Set<ts.Node>();
    const visit = (n: ts.Node): void => {
      if (found || seen.has(n)) return;
      seen.add(n);
      if (ts.isJsxElement(n) && this.isSubmit(n.openingElement)) found = this.jsxText(n, 0);
      else if (ts.isJsxSelfClosingElement(n) && this.isSubmit(n)) found = this.jsxLabel(n, 'input').attrs.value ?? [];
      else if (ts.isCallExpression(n)) {
        const el = this.elementCall(n);
        if (el?.tag === 'button' && !/^(button|reset)$/.test(literalText(objProp(el.attrs, 'type') ?? undefined) ?? '')) found = this.childText(el.children, n, 0);
      } else if (ts.isIdentifier(n)) {
        // made earlier: const go = h("button", ...); h("form", { ... }, go)
        const made = this.elementVariable(n);
        if (made) visit(made);
      }
      if (!found) ts.forEachChild(n, visit);
    };
    content.forEach(visit);
    return found ?? [];
  }

  private isSubmit(el: JsxOpening): boolean {
    const type = this.jsxAttrSource(el, /^type$/);
    return type ? /^['"]submit['"]$/.test(type) : el.tagName.getText(this.x.sf) === 'button';
  }

  private jsxAttrSource(el: JsxOpening, name: RegExp): string | null {
    const a = el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && name.test(p.name.getText(this.x.sf)));
    return a?.initializer ? (jsxValue(a) ?? a.initializer).getText(this.x.sf) : null;
  }

  // -------------------------------------------------------------------------
  // <label> texts
  // -------------------------------------------------------------------------

  /** Text of the <label> that wraps a field, or that points to its id with for / htmlFor. */
  private labelAround(el: ts.Node, id: string | null): LabelPart[] {
    let p: ts.Node | undefined = el.parent;
    for (let i = 0; p && i < MAX_LABEL_DISTANCE && !ts.isFunctionLike(p); p = p.parent, i++) {
      const outer = ts.isCallExpression(p) ? this.elementCall(p) : null;
      const isLabel = outer ? outer.tag === 'label' : ts.isJsxElement(p) && p.openingElement.tagName.getText(this.x.sf) === 'label';
      if (!isLabel) continue;
      const items: readonly ts.Node[] = outer ? outer.children : (p as ts.JsxElement).children;
      const at = items.findIndex((c) => c.pos <= el.pos && el.end <= c.end);
      const text = (from: readonly ts.Node[]) => (outer ? this.childText(from as ts.Expression[], el, 0) : this.jsxChildren(from as ts.JsxChild[], 0));
      // <label>Model <select/> <small>a hint</small></label>: the name of the field stands in front of it, if anything does
      const before = text(items.slice(0, at));
      return before.some((part) => !('text' in part) || part.text.trim()) ? before : text(items.slice(at + 1));
    }
    if (!id) return [];
    this.linkedLabels ??= this.findLinkedLabels();
    return this.linkedLabels.get(id) ?? [];
  }

  /** Labels with for / htmlFor, by the source text of that attribute. */
  private findLinkedLabels(): Map<string, LabelPart[]> {
    const out = new Map<string, LabelPart[]>();
    const visit = (n: ts.Node): void => {
      if (ts.isJsxElement(n) && n.openingElement.tagName.getText(this.x.sf) === 'label') {
        const target = this.jsxAttrSource(n.openingElement, /^(htmlFor|for)$/);
        if (target) out.set(target, this.jsxText(n, 0));
      } else if (ts.isCallExpression(n)) {
        const el = this.elementCall(n);
        const target = el?.tag === 'label' ? (objProp(el.attrs, 'for') ?? objProp(el.attrs, 'htmlFor'))?.getText(this.x.sf) : null;
        if (el && target) out.set(target, this.childText(el.children, n, 0));
      }
      ts.forEachChild(n, visit);
    };
    visit(this.x.sf);
    return out;
  }

  // -------------------------------------------------------------------------
  // element helpers: h("button.primary", { onclick: fn }, "Save")
  // -------------------------------------------------------------------------

  private elementCall(node: ts.CallExpression): ElementCall | null {
    const tagIndex = node.arguments.findIndex((a, i) => i < 3 && tagOf(a) !== null);
    if (tagIndex < 0 || (node.arguments.length === tagIndex + 1 && !/[.#]/.test(node.arguments[tagIndex].getText(this.x.sf)))) return null; // t("search") is not an element
    const rest = node.arguments.slice(tagIndex + 1);
    const first = rest[0] ? unwrap(rest[0]) : undefined;
    const attrs = first && ts.isObjectLiteralExpression(first) ? first : undefined;
    return { tag: tagOf(node.arguments[tagIndex]) ?? '', tagIndex, attrs, children: attrs || first?.kind === ts.SyntaxKind.NullKeyword ? rest.slice(1) : rest };
  }

  onElementCall(node: ts.CallExpression, scope: Scope): void {
    const el = this.elementCall(node);
    const handlers = el?.attrs ? eventHandlers(el.attrs) : [];
    if (!el || !handlers.length) return;
    const label = this.callLabel(node, el);
    const fn = this.namedFunctionAt(node);
    for (const h of handlers) {
      const ui = this.record({ event: h.event, element: `<${el.tag}>`, control: el.tag, intrinsic: true, handler: h.value, node: h.node, scope, owner: scope.sym?.name, always: true, inputs: fn ? this.inputsOf(fn, '') : null });
      this.addSite({ ui, kind: 'helper', target: exprPath(node.expression), tagIndex: el.tagIndex, prop: '', label }, scope);
    }
  }

  private callLabel(node: ts.CallExpression, el: ElementCall): ControlLabel {
    const label = emptyLabel(this.x.lineOf(node));
    for (const p of el.attrs?.properties ?? []) {
      const name = p.name ? propName(p.name) : null;
      if (name && LABEL_ATTR.test(name) && ts.isPropertyAssignment(p)) label.attrs[name] = this.exprParts(p.initializer, node, 0);
    }
    if (el.tag === 'form') label.children = this.submitText(el.children);
    else if (!FIELD.test(el.tag)) label.children = this.childText(el.children, node, 0);
    label.around = this.labelAround(node, objProp(el.attrs, 'id')?.getText(this.x.sf) ?? null);
    return label;
  }

  private childText(children: readonly ts.Expression[], at: ts.Node, depth: number): LabelPart[] {
    return children.flatMap((c): LabelPart[] => [{ text: ' ' }, ...(ts.isSpreadElement(c) ? [GAP] : this.exprParts(c, at, depth))]);
  }

  /** The element call a local variable was made with: `const go = h("button", ...)`. */
  private elementVariable(id: ts.Identifier): ts.CallExpression | null {
    for (let p: ts.Node | undefined = id.parent; p; p = p.parent) {
      if (!ts.isBlock(p) && !ts.isSourceFile(p)) continue;
      for (const st of p.statements) {
        const d = ts.isVariableStatement(st) ? st.declarationList.declarations.find((v) => ts.isIdentifier(v.name) && v.name.text === id.text) : undefined;
        if (!d) continue;
        const init = d.initializer ? unwrap(d.initializer) : null;
        return init && ts.isCallExpression(init) && this.elementCall(init) ? init : null;
      }
    }
    return null;
  }

  /**
   * A function that creates the element named by one of its parameters (`document.createElement(tag)`) is an element
   * helper: the handlers handed to it belong to a real element.
   */
  recordElementHelper(fn: ts.FunctionLikeDeclaration): void {
    const sym = this.x.functionSymbols.get(fn);
    if (!sym || !fn.body) return;
    /** local name -> position of the parameter it is made from */
    const madeFrom = new Map<string, number>();
    fn.parameters.forEach((p, i) => ts.isIdentifier(p.name) && madeFrom.set(p.name.text, i));
    const parameterIn = (n: ts.Node): number | null => {
      if (ts.isIdentifier(n)) return madeFrom.get(n.text) ?? null;
      let hit: number | null = null;
      ts.forEachChild(n, (c) => void (hit ??= parameterIn(c)));
      return hit;
    };
    const visit = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name)) {
        const from = parameterIn(n.initializer);
        if (from !== null) madeFrom.set(n.name.text, from);
      }
      const created = ts.isCallExpression(n) ? /(?:^|\.)createElement(NS)?$/.exec(exprPath(n.expression)) : null;
      const tagArg = created ? (n as ts.CallExpression).arguments[created[1] ? 1 : 0] : undefined;
      const from = tagArg ? parameterIn(tagArg) : null;
      if (from !== null) this.x.link.elementHelpers.set(sym, from);
      ts.forEachChild(n, visit);
    };
    visit(fn.body);
  }

  // -------------------------------------------------------------------------
  // HTML inside a string: box.innerHTML = `<button onclick="remove(${id})">Delete</button>`
  // -------------------------------------------------------------------------

  onMarkup(node: ts.StringLiteralLike | ts.TemplateExpression, scope: Scope): void {
    const start = node.getStart(this.x.sf);
    const source = this.x.text.slice(start + 1, node.end - 1);
    if (!/<[a-z][\w-]*\s[^<]*\b(on[a-z]+|id)\s*=/i.test(source)) return;
    // a lesson or a help text shows code between ``` marks; nobody can press what stands there
    if (/(\\?`){3}|~~~/.test(source)) return;
    const filled = ts.isTemplateExpression(node) ? this.blankExpressions(node, start + 1, source) : source;
    const root = parseMarkup(filled);
    for (const el of allElements(root)) {
      const line = this.x.sf.getLineAndCharacterOfPosition(start + 1 + el.offset).line + 1;
      const label = labelOf(el, line, root);
      const tag = el.tag.toLowerCase();
      const id = attrOf(el, 'id');
      if (id && !id.includes(FILLED_IN)) this.x.link.elementsById.set(id, { tag, label });
      for (const a of el.attrs) {
        const event = /^on([a-z]+)$/i.exec(a.name)?.[1].toLowerCase();
        // `onChange={...}` is JSX written as text, not HTML
        if (!event || !USER_EVENTS.has(event) || /^\w+\s*=\s*\{/.test(filled.slice(a.offset))) continue;
        const code = a.value.replaceAll(FILLED_IN, '');
        const ui: ParsedUiHandler = {
          event, element: `<${tag}>`, control: tag, handlerSymbolId: null, handlerText: collapse(code, 80), line: this.x.sf.getLineAndCharacterOfPosition(start + 1 + a.offset).line + 1,
          label: null, intrinsic: true, componentName: this.componentNameAt(node), significant: true,
        };
        this.x.pf.uiHandlers.push(ui);
        this.addSite({ ui, kind: 'native', target: tag, tagIndex: 0, prop: '', label }, scope);
        const callee = calledFunction(code);
        if (callee) this.x.link.pendingRefs.push({ target: ui as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: callee, scope: scope.sym });
      }
    }
  }

  /** The source of a template with every `${...}` replaced by marks of the same length, so offsets stay right. */
  private blankExpressions(node: ts.TemplateExpression, start: number, source: string): string {
    let out = source;
    for (const span of node.templateSpans) {
      const from = span.expression.getFullStart() - 2 - start;
      const to = span.literal.getStart(this.x.sf) + 1 - start;
      out = out.slice(0, from) + out.slice(from, to).replace(/[^\n]/g, FILLED_IN) + out.slice(to);
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // properties of a component, parameters of a function
  // -------------------------------------------------------------------------

  private componentAt(node: ts.Node): Inputs | null {
    for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
      const name = nameOfFunctionOrClass(p);
      if (!name || !/^[A-Z]/.test(name)) continue;
      return ts.isClassLike(p) ? { name, byLocal: new Map(), all: 'this.props', rest: null } : this.inputsOf(p as NamedFunction, name);
    }
    return null;
  }

  private namedFunctionAt(node: ts.Node): NamedFunction | null {
    for (let p: ts.Node | undefined = node.parent; p; p = p.parent) if (this.x.functionSymbols.has(p)) return p as NamedFunction;
    return null;
  }

  /** `component` is set for a component, whose first parameter holds all its properties; empty for any other function. */
  private inputsOf(fn: NamedFunction, component: string): Inputs {
    const known = this.inputsByFunction.get(fn);
    if (known) return known;
    const inputs: Inputs = { name: component, byLocal: new Map(), all: null, rest: null };
    const take = (binding: ts.BindingName): void => {
      if (!ts.isObjectBindingPattern(binding)) return;
      for (const e of binding.elements) {
        if (!ts.isIdentifier(e.name)) continue;
        if (e.dotDotDotToken) inputs.rest = e.name.text;
        else inputs.byLocal.set(e.name.text, (e.propertyName && propName(e.propertyName)) ?? e.name.text);
      }
    };
    for (const p of component ? fn.parameters.slice(0, 1) : fn.parameters) {
      if (!ts.isIdentifier(p.name)) take(p.name);
      else if (component) inputs.all = p.name.text;
      else inputs.byLocal.set(p.name.text, p.name.text);
    }
    if (inputs.all && fn.body && ts.isBlock(fn.body)) {
      // const { label, ...rest } = props;
      for (const st of fn.body.statements) {
        if (!ts.isVariableStatement(st)) continue;
        for (const d of st.declarationList.declarations) if (d.initializer && exprPath(d.initializer) === inputs.all) take(d.name);
      }
    }
    this.inputsByFunction.set(fn, inputs);
    return inputs;
  }

  private inputOf(e: ts.Expression, inputs: Inputs): string | null {
    const u = unwrap(e);
    if (ts.isIdentifier(u)) return inputs.byLocal.get(u.text) ?? null;
    if (ts.isPropertyAccessExpression(u) && inputs.all && exprPath(u.expression) === inputs.all) return u.name.text;
    return null;
  }

  /** The property a handler stands for when it does nothing else: `onClick={onRetry}`, `onClick={() => onChange(d)}`. */
  private onlyInput(handler: ts.Expression, inputs: Inputs): string | null {
    const u = unwrap(handler);
    if (!isFunctionLike(u)) return this.inputOf(u, inputs);
    const only = ts.isBlock(u.body) ? (u.body.statements.length === 1 ? u.body.statements[0] : null) : u.body;
    const expr = only && (ts.isExpressionStatement(only) || ts.isReturnStatement(only)) ? only.expression : only && !ts.isStatement(only) ? only : undefined;
    const call = expr ? unwrap(expr) : undefined;
    return call && ts.isCallExpression(call) ? this.inputOf(call.expression, inputs) : null;
  }

  /** Every property of the component that runs when the handler runs, also through functions inside the component. */
  private calledInputs(handler: ts.Expression, inputs: Inputs, at: ts.Node): string[] {
    const out = new Set<string>();
    const follow = (e: ts.Expression, depth: number): void => {
      const u = unwrap(e);
      const prop = this.inputOf(u, inputs);
      if (prop) out.add(prop);
      else if (isFunctionLike(u)) walk(u.body, depth);
      else if (ts.isIdentifier(u) && depth < 3) {
        const body = localFunction(u.text, at);
        if (body) walk(body, depth + 1);
      } else if (ts.isCallExpression(u)) walk(u, depth);
    };
    const walk = (n: ts.Node, depth: number): void => {
      if (ts.isCallExpression(n)) follow(n.expression, depth);
      ts.forEachChild(n, (c) => walk(c, depth));
    };
    follow(handler, 0);
    return [...out];
  }

  // -------------------------------------------------------------------------
  // listeners on DOM nodes
  // -------------------------------------------------------------------------

  onMemberCall(node: ts.CallExpression, method: string, recv: ts.Expression, scope: Scope): void {
    const args = node.arguments;
    if (method === 'addEventListener' && args.length >= 2) {
      const event = literalText(args[0]);
      if (event) this.listener(event, recv, args[1], node, scope);
      return;
    }
    const u = unwrap(recv);
    if (!ts.isCallExpression(u) || !/^(\$|jQuery)$/.test(exprPath(u.expression))) return;
    const shorthand = /^(click|submit|change|keyup|keydown|input|focus|blur|dblclick)$/.test(method) && args.length >= 1;
    const event = method === 'on' && args.length >= 2 ? literalText(args[0]) : shorthand ? method : null;
    if (event) this.recordListener(event, recv, args[args.length - 1], node, scope);
  }

  /** `x.onclick = fn` */
  onAssignment(node: ts.BinaryExpression, left: string, right: ts.Expression, scope: Scope): void {
    const event = /.\.on([a-z]+)$/.exec(left)?.[1];
    if (!event || !ts.isPropertyAccessExpression(node.left)) return;
    if (!USER_EVENTS.has(event) && !NON_UI_EVENTS.has(event) && !PAGE_EVENTS.has(event)) return;
    if (isFunctionLike(right) || isReference(right)) this.listener(event, node.left.expression, right, node, scope);
  }

  private listener(event: string, recv: ts.Expression, handler: ts.Expression, node: ts.Node, scope: Scope): void {
    if (this.isUiListener(event, recv)) {
      this.recordListener(event, recv, handler, node, scope);
      return;
    }
    // registered on something that is not a DOM node (a signal, a socket, a worker): an internal handoff, not a user
    // action. The callback still gets its own symbol, so its body is not read as part of the enclosing function.
    const u = unwrap(handler);
    if (isFunctionLike(u)) this.x.syntheticFor(u, `on ${event} listener`, 'function', scope, true);
  }

  private recordListener(event: string, recv: ts.Expression, handler: ts.Expression, node: ts.Node, scope: Scope): void {
    const element = this.elementName(recv);
    const control = /^<([a-z]\w*)>$/.exec(element)?.[1] ?? (HTML_TAGS.has(element) ? element : null);
    const ui = this.record({ event, element, control, intrinsic: true, handler, node, scope, always: true, inputs: null });
    const inside = this.delegatedTo(handler, node);
    if (inside) {
      ui.control = inside.tag;
      const known = (this.x.pf.extra?.delegatedControls as number[] | undefined) ?? [];
      this.x.pf.extra = { ...this.x.pf.extra, delegatedControls: [...known, ui.line] };
    }
    this.addSite({ ui, kind: 'native', target: inside ? inside.tag : element, tagIndex: 0, prop: '', label: inside ? this.nodeLabel(inside.variable, inside.variable) : this.nodeLabel(recv, node) }, scope);
  }

  /** The element inside a list that the handler looks for, when this file creates exactly one that fits. */
  private delegatedTo(handler: ts.Expression, at: ts.Node): MadeElement | null {
    const u = unwrap(handler);
    const body = isFunctionLike(u) ? u.body : ts.isIdentifier(u) ? localFunction(u.text, at) : null;
    const selector = body ? delegatedSelector(body) : null;
    if (!selector) return null;
    this.made ??= madeElements(this.x.sf);
    const fitting = this.made.filter((m) => matchesSelector(selector, m));
    return fitting.length === 1 ? fitting[0] : null;
  }

  /** Readable name of the element a listener is added to: '#task-form', 'document', '<button>'. */
  private elementName(recv: ts.Expression): string {
    const u = unwrap(recv);
    const origin = isReference(u) ? this.originOf(exprPath(u)) : null;
    if (origin?.kind === 'element' && origin.detail) return origin.detail;
    if (ts.isCallExpression(u)) {
      const c = exprPath(u.expression);
      const lit = literalText(u.arguments[0]);
      // const $ = (id) => document.getElementById(id)
      const short = /^[\w$]+$/.test(c) ? localFunction(c, recv) : null;
      const byId = short && !ts.isBlock(short) ? /^document\.getElementById\(/.test(short.getText(this.x.sf)) : /getElementById$/.test(c);
      if (lit && byId) return `#${lit}`;
      if (lit && /querySelector(All)?$|^\$$|^jQuery$/.test(c)) return lit;
    }
    return collapse(u.getText(this.x.sf), 60);
  }

  /** Text given to the DOM node beside the listener: `btn.textContent = "Save"`, `btn.setAttribute("aria-label", "Close")`. */
  private nodeLabel(recv: ts.Expression, at: ts.Node): ControlLabel {
    const label = emptyLabel(this.x.lineOf(at));
    const u = unwrap(recv);
    if (!ts.isIdentifier(u)) return label;
    const set = (key: string, value: ts.Expression): void => {
      if (/^(textContent|innerText|innerHTML)$/.test(key)) {
        if (!/</.test(literalText(value) ?? '')) label.children = this.exprParts(value, at, 0);
      } else if (LABEL_ATTR.test(key)) label.attrs[key] = this.exprParts(value, at, 0);
    };
    const visit = (n: ts.Node): void => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && exprPath(n.left.expression) === u.text) {
        set(n.left.name.text === 'ariaLabel' ? 'aria-label' : n.left.name.text, n.right);
      } else if (ts.isCallExpression(n) && n.arguments.length === 2 && exprPath(n.expression) === `${u.text}.setAttribute`) set(literalText(n.arguments[0]) ?? '', n.arguments[1]);
      ts.forEachChild(n, visit);
    };
    let around = at;
    while (around.parent && !ts.isFunctionLike(around.parent)) around = around.parent;
    visit(around);
    return label;
  }

  /** DOM-ness of an event-listener receiver: 'dom' (document, window, elements, refs), 'other' (signals, sockets, emitters...), 'unknown'. */
  private listenerTarget(recv: ts.Expression): 'dom' | 'other' | 'unknown' {
    const u = unwrap(recv);
    const p = exprPath(u);
    const last = p.split('.').pop() ?? p;
    const root = rootIdent(u);
    if (/^(window|document|document\.body|document\.documentElement|window\.document)$/.test(p)) return 'dom';
    // where the receiver was created wins over its name (`const source = document.querySelector('source')`)
    const origin = this.originOf(p);
    if (origin) return origin.kind === 'element' ? 'dom' : 'other';
    if (/signal$/i.test(last) || root === 'process' || /^(socket|ws|websocket|worker|port|channel|stream|emitter|events|eventSource|source|es|xhr|req|request|res|response|server|child|proc|subprocess|db|client|connection|conn|redis|bus|eventBus)$/i.test(last)) return 'other';
    if (ts.isCallExpression(u)) {
      const c = exprPath(u.expression);
      if (/(^|\.)(querySelector(All)?|getElementById|getElementsBy\w+|closest|createElement|item)$/.test(c) || /^(\$|jQuery)$/.test(c)) return 'dom';
    }
    if (/(^|\.)current$/.test(p) && p !== 'current') return 'dom'; // React ref
    if (/(^|\.)(target|currentTarget|srcElement|body|documentElement|parentElement|parentNode|firstElementChild|lastElementChild|nextElementSibling|previousElementSibling|ownerDocument|contentWindow|defaultView|shadowRoot|form)$/.test(p) && p.includes('.')) return 'dom';
    if (p === 'this') {
      const cls = this.x.link.classBases.get(enclosingClassName(recv) ?? '') ?? [];
      if (cls.some((b) => /(HTMLElement|LitElement|Element)$/.test(b))) return 'dom';
    }
    return 'unknown';
  }

  /** The file reads like browser code (DOM globals or JSX) and imports no Node.js builtins. */
  private browserish(): boolean {
    if (this.browserishCache !== undefined) return this.browserishCache;
    const domRefs = /\b(document|window)\s*\.|\bquerySelector(All)?\s*\(|\bgetElementById\s*\(/.test(this.x.text) || /\.(tsx|jsx|vue|svelte|html?)$/i.test(this.x.path);
    this.browserishCache = domRefs && !this.importsNode();
    return this.browserishCache;
  }

  private importsNode(): boolean {
    return [...this.x.importedPkgs].some((p) => p.startsWith('node:') || NODE_BUILTIN_PKGS.has(p));
  }

  /** Should a listener for `event` on `recv` be recorded as a UI handler (user action / page lifecycle)? */
  private isUiListener(event: string, recv: ts.Expression): boolean {
    if (NON_UI_EVENTS.has(event)) return false;
    const target = this.listenerTarget(recv);
    if (target === 'other') return false;
    if (PAGE_EVENTS.has(event)) {
      // page lifecycle (load, DOMContentLoaded, popstate ...) only on the page itself, not on an <img> or an XHR
      const p = exprPath(unwrap(recv));
      if (/^(window|document|document\.body|window\.document)$/.test(p)) return true;
      return /^(self|globalThis)$/.test(p) && this.browserish();
    }
    if (target === 'dom') return true;
    return this.browserish() || (USER_EVENTS.has(event) && !this.importsNode());
  }

  /** Name of the nearest enclosing PascalCase function / class (the UI component), or the .vue/.svelte file name. */
  private componentNameAt(node: ts.Node): string | null {
    for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
      const n = nameOfFunctionOrClass(p);
      if (n && /^[A-Z]/.test(n)) return n;
    }
    return /([^/]+)\.(vue|svelte)$/i.exec(this.x.path)?.[1] ?? null;
  }
}

/** `const [state, formAction] = useActionState(createPost, {})`: formAction runs createPost */
function behindFormHook(name: ts.Identifier): ts.Expression | null {
  for (let at: ts.Node | undefined = name.parent; at; at = at.parent) {
    if (!ts.isBlock(at) && !ts.isSourceFile(at)) continue;
    for (const s of at.statements) {
      if (!ts.isVariableStatement(s)) continue;
      for (const d of s.declarationList.declarations) {
        const second = ts.isArrayBindingPattern(d.name) ? d.name.elements[1] : undefined;
        if (!second || !ts.isBindingElement(second) || !ts.isIdentifier(second.name) || second.name.text !== name.text) continue;
        const made = d.initializer && unwrap(d.initializer);
        return made && ts.isCallExpression(made) && /(^|\.)use(ActionState|FormState)$/.test(made.expression.getText()) ? (made.arguments[0] ?? null) : null;
      }
    }
  }
  return null;
}

/** JSX tag that renders a DOM element directly: lowercase (`button`, `my-element`), `svg:rect`, or `motion.button`-style wrappers of an HTML tag. */
function isIntrinsicTag(tag: ts.JsxTagNameExpression): boolean {
  if (ts.isIdentifier(tag)) return /^[a-z]/.test(tag.text);
  if (ts.isJsxNamespacedName(tag)) return true;
  if (ts.isPropertyAccessExpression(tag)) return HTML_TAGS.has(tag.name.text);
  return false;
}

/** "button.btn.primary", `button.btn${x}` -> "button"; null when the text does not name an HTML element. */
function tagOf(e: ts.Expression): string | null {
  const u = unwrap(e);
  const text = ts.isTemplateExpression(u) ? u.head.text : literalText(u);
  const tag = /^([a-z][a-z0-9]*)(?:[.#[][^\s<>/]*)?$/.exec(text ?? '')?.[1];
  return tag && HTML_TAGS.has(tag) ? tag : null;
}

/** `onclick: fn`, `onClick: fn` and `on: { click: fn }` in the properties given to an element helper. */
function eventHandlers(attrs: ts.ObjectLiteralExpression): { event: string; value: ts.Expression; node: ts.Node }[] {
  const out: { event: string; value: ts.Expression; node: ts.Node }[] = [];
  const add = (event: string, value: ts.Expression, node: ts.Node): void => {
    const u = unwrap(value);
    if (USER_EVENTS.has(event) && !ts.isLiteralExpression(u) && !ts.isObjectLiteralExpression(u) && !NOTHING.test(u.getText())) out.push({ event, value, node });
  };
  for (const p of attrs.properties) {
    const name = p.name ? propName(p.name) : null;
    const value = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : undefined;
    if (!name || !value) continue;
    const nested = unwrap(value);
    if (name === 'on' && ts.isObjectLiteralExpression(nested)) {
      for (const q of nested.properties) if (ts.isPropertyAssignment(q)) add(propName(q.name) ?? '', q.initializer, q);
    } else if (/^on[a-zA-Z]+$/.test(name)) add(name.slice(2).toLowerCase(), value, p);
  }
  return out;
}

/** The text of a condition: one of both sides, or nothing when neither side has any. */
function oneOf(a: LabelPart[], b: LabelPart[]): LabelPart[] {
  return [...a, ...b].some((p) => !('text' in p) || p.text.trim()) ? [{ oneOf: [a, b] }] : [];
}

function isReference(e: ts.Node): e is ts.Identifier | ts.PropertyAccessExpression {
  return ts.isIdentifier(e) || ts.isPropertyAccessExpression(e);
}

function jsxValue(a: ts.JsxAttribute): ts.Expression | undefined {
  return a.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression : undefined;
}

function nameOfFunctionOrClass(n: ts.Node): string | null {
  if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n) || ts.isFunctionExpression(n)) && n.name) return n.name.text;
  if (!ts.isArrowFunction(n) && !ts.isFunctionExpression(n) && !ts.isClassExpression(n)) return null;
  // const Foo = () => ..., const Foo = memo(() => ...), const Foo = forwardRef(function (...) {...})
  let e: ts.Node = n;
  while (e.parent && (ts.isParenthesizedExpression(e.parent) || ts.isAsExpression(e.parent) || ts.isSatisfiesExpression(e.parent) || (ts.isCallExpression(e.parent) && e.parent.arguments.includes(e as ts.Expression)))) e = e.parent;
  return e.parent && ts.isVariableDeclaration(e.parent) && ts.isIdentifier(e.parent.name) ? e.parent.name.text : null;
}

function enclosingClassName(n: ts.Node): string | null {
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) if (ts.isClassLike(p)) return p.name?.text ?? null;
  return null;
}
