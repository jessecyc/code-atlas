/**
 * JS/TS extractor built on the TypeScript compiler API in syntax-only mode
 * (`ts.createSourceFile`, no Program, no type checking, nothing is executed).
 *
 * Produces a ParsedFile (imports, exports, symbols, calls, branches, error
 * handling, dynamic constructs, module doc, main-module detection) and the
 * FileLink side information the cross-file post-pass needs. Framework-specific
 * call patterns (routes, HTTP, data access, messaging, AI, jobs, CLI) are
 * recognised by JsPatterns in tsPatterns.ts, controls on the page by jsControls.ts,
 * answers and started programs by jsAnswers.ts.
 */
import ts from 'typescript';
import type { ParsedCall, ParsedConditional, ParsedConditionalArm, ParsedFile, ParsedImport, SymbolInfo, SymbolKind } from '@codeatlas/shared';
import { PARSER, basename, collapse, emptyParsed, fileId, firstParagraph, newSymbol, uniqueQName } from './common.js';
import { JsAnswers } from './jsAnswers.js';
import { JsControls } from './jsControls.js';
import { JsValues } from './jsValues.js';
import { CONTEXT, newFileLink, type CallMeta, type FileLink, type MutationTarget, type ParseUnit } from './linkTypes.js';
import { resolveJsSpecifier, type ResolverContext } from './resolve.js';
import { parseSqlTables, type SqlTable } from './sql.js';
import { JsPatterns } from './tsPatterns.js';
import {
  bindingNames,
  containsJsx,
  exprPath,
  hasModifier,
  innerFunction,
  isAsyncFn,
  isAwaited,
  isFunctionLike,
  isFunctionWrapper,
  literalText,
  moduleScope,
  objProp,
  propName,
  rootIdent,
  simpleTypeName,
  unwrap,
  argsPreview,
  type Scope,
} from './tsUtil.js';
import { UNKNOWN } from './values.js';

export interface JsExtractOptions {
  /** language id reported in ParsedFile.language */
  language: string;
  /** parser id reported (html/vue wrappers use their own) */
  parser?: string;
  /** script kind override (masked HTML/Vue content) */
  scriptKind?: ts.ScriptKind;
}

export function scriptKindFor(path: string): ts.ScriptKind {
  const p = path.toLowerCase();
  if (p.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (p.endsWith('.ts') || p.endsWith('.mts') || p.endsWith('.cts')) return ts.ScriptKind.TS;
  if (p.endsWith('.jsx')) return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

const MAX_CALLS_PER_FILE = 20_000;
const MAX_FOLLOWED_ARGS = 6;
const MAX_FOLLOWED_RETURNS = 3;

/** Hooks that wrap a request in an object: the request runs on `save.mutate()` / `trigger()`. */
const MUTATION_HOOK = /^(useMutation|useSWRMutation|createMutation)$/;
const MUTATION_PACKAGE = /^(@tanstack\/(react|vue|solid|svelte)-query|react-query|swr)$/;
const MUTATION_CALL = /^(mutate|mutateAsync|trigger)$/;

const LOGICAL_OPS = new Set([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

type ArmExit = ParsedConditionalArm['exits'];

/**
 * What a field / variable is initialised with, for receiver typing: the class of `new X()`, the
 * callee of a simple factory call (`createClient()`, resolved later through return annotations or
 * import bindings), or 'Array' / 'Object' for literals. Null when nothing useful is known.
 */
/** `useContext(AuthContext)` -> "AuthContext" */
function contextRead(e: ts.Expression): string | null {
  const u = unwrap(e);
  const [name] = ts.isCallExpression(u) && /^(React\.)?(useContext|use)$/.test(exprPath(u.expression)) ? u.arguments : [];
  return name && ts.isIdentifier(name) ? name.text : null;
}

function initType(e: ts.Expression): string | null {
  const u = unwrap(e);
  const context = contextRead(u);
  if (context) return CONTEXT + context;
  if (ts.isConditionalExpression(u)) return initType(u.whenTrue) ?? initType(u.whenFalse);
  if (ts.isBinaryExpression(u) && LOGICAL_OPS.has(u.operatorToken.kind)) return initType(u.right);
  if (ts.isNewExpression(u)) return exprPath(u.expression);
  if (ts.isCallExpression(u)) {
    const c = exprPath(u.expression);
    return /[()[\]\s…]/.test(c) || c === 'require' ? null : c;
  }
  if (ts.isArrayLiteralExpression(u)) return 'Array';
  if (ts.isObjectLiteralExpression(u)) return 'Object';
  return null;
}

/**
 * True when evaluating the expression runs a call / `new` (i.e. it does something worth branching on).
 * Calls inside nested function bodies (callbacks, JSX handlers) do not run at this point and do not count.
 */
function hasCall(n: ts.Node): boolean {
  if (ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isTaggedTemplateExpression(n)) return true;
  if (ts.isFunctionLike(n)) return false;
  return !!ts.forEachChild(n, (c) => (hasCall(c) ? true : undefined));
}

interface ObjectOwner {
  /** qualified-name prefix for members ('' = members are top-level names) */
  prefix: string;
  exported: boolean;
  parent: SymbolInfo | null;
}

export class JsExtractor {
  readonly sf: ts.SourceFile;
  readonly pf: ParsedFile;
  readonly link: FileLink;
  readonly byQName = new Map<string, SymbolInfo>();
  /** inline functions that were given a synthetic symbol by a registration (route, job, ...) */
  readonly synthetic = new Map<ts.Node, SymbolInfo>();
  readonly objectOwners = new Map<ts.ObjectLiteralExpression, ObjectOwner>();
  /** local name -> external package name (from import bindings) */
  readonly localPkg = new Map<string, string>();
  /** every package imported by this file */
  readonly importedPkgs = new Set<string>();
  /** names bound to string constants anywhere in the file (unique names only) */
  readonly stringConsts = new Map<string, string>();
  /** local names that are exported */
  readonly exportedLocals = new Set<string>();
  /** require() calls bound by a declaration: call -> imported names */
  private readonly requireNames = new Map<ts.CallExpression, string[]>();
  /** SQL tables found in embedded CREATE TABLE strings */
  readonly tables: SqlTable[] = [];
  /** named functions and inline handlers by their syntax node */
  readonly functionSymbols = new Map<ts.Node, SymbolInfo>();
  readonly values: JsValues;
  readonly answers: JsAnswers;
  readonly controls: JsControls;
  readonly patterns: JsPatterns;
  private runsWhenStarted = false;
  private callCount = 0;
  truncated = false;

  constructor(
    readonly path: string,
    readonly text: string,
    readonly ctx: ResolverContext,
    readonly opts: JsExtractOptions,
  ) {
    this.sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, opts.scriptKind ?? scriptKindFor(path));
    this.pf = emptyParsed(path, opts.language, opts.parser ?? PARSER.ts);
    this.link = newFileLink(path, 'js');
    this.values = new JsValues(this);
    this.answers = new JsAnswers(this);
    this.patterns = new JsPatterns(this);
    this.controls = new JsControls(this, (path) => this.patterns.originOf(path));
  }

  // -------------------------------------------------------------------------
  // positions / text
  // -------------------------------------------------------------------------

  lineOf(node: ts.Node): number {
    return this.sf.getLineAndCharacterOfPosition(node.getStart(this.sf)).line + 1;
  }

  endLineOf(node: ts.Node): number {
    return this.sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  }

  textOf(node: ts.Node, max = 120): string {
    return collapse(node.getText(this.sf), max);
  }

  // -------------------------------------------------------------------------
  // entry point
  // -------------------------------------------------------------------------

  run(): ParseUnit {
    const diag = (this.sf as unknown as { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics;
    if (diag && diag.length) {
      const d = diag[0];
      const line = d.start !== undefined ? this.sf.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
      this.pf.parseError = `syntax error at line ${line}: ${collapse(ts.flattenDiagnosticMessageText(d.messageText, ' '), 160)} (best-effort extraction continued)`;
    }
    this.prescan();
    this.collectModuleDecls();
    this.patterns.prescanOrigins();
    this.pf.moduleDoc = this.moduleDoc();
    this.pf.conditionals = [];
    this.pf.tryRegions = [];
    const scope = moduleScope();
    for (const st of this.sf.statements) this.visit(st, scope);
    this.patterns.finish();
    this.detectMain();
    if (this.tables.length) this.pf.extra = { ...(this.pf.extra ?? {}), tables: this.tables };
    this.pf.exports = [...new Set([...this.link.exports.keys(), ...(this.link.defaultLocal || this.link.defaultMembers.size || this.link.defaultInstance ? ['default'] : [])])];
    return { parsed: this.pf, link: this.link };
  }

  // -------------------------------------------------------------------------
  // symbols
  // -------------------------------------------------------------------------

  addSymbol(
    name: string,
    qname: string,
    kind: SymbolKind,
    node: ts.Node,
    parent: SymbolInfo | null,
    exported: boolean,
  ): SymbolInfo {
    const line = this.lineOf(node);
    const q = uniqueQName(this.byQName, qname, line);
    const sym = newSymbol(this.path, name, q, kind, line, this.endLineOf(node), exported);
    if (parent) sym.parentId = parent.id;
    this.byQName.set(q, sym);
    this.pf.symbols.push(sym);
    return sym;
  }

  /** Create (once) a synthetic symbol for an inline function registered as a handler. */
  syntheticFor(fn: ts.Node, name: string, kind: SymbolKind, scope: Scope, nested = false): SymbolInfo {
    const existing = this.synthetic.get(fn);
    if (existing) return existing;
    // '#' separates path and qualified name in symbol ids, so keep it out of synthetic names
    const clean = name.replace(/#/g, '').replace(/\s+/g, ' ').trim();
    const qname = nested && scope.sym ? `${scope.sym.qualifiedName}.${clean}` : clean;
    const sym = this.addSymbol(clean, qname, kind, fn, scope.sym, false);
    if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
      sym.signature = this.signatureOf(fn);
      if (isAsyncFn(fn)) sym.isAsync = true;
    }
    this.synthetic.set(fn, sym);
    return sym;
  }

  private signatureOf(fn: ts.SignatureDeclarationBase): string {
    const params = fn.parameters.map((p) => collapse(p.getText(this.sf), 60)).join(', ');
    const ret = fn.type ? `: ${collapse(fn.type.getText(this.sf), 60)}` : '';
    return collapse(`(${params})${ret}`, 200);
  }

  /** First JSDoc paragraph, or adjacent `//` comment block, attached to a declaration. */
  private docOf(node: ts.Node): string | undefined {
    let target: ts.Node = node;
    if (ts.isVariableDeclaration(node) && node.parent && ts.isVariableDeclarationList(node.parent) && node.parent.parent) target = node.parent.parent;
    else if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && node.parent) {
      const p = node.parent;
      if (ts.isVariableDeclaration(p) && p.parent?.parent) target = p.parent.parent;
      else if (ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) target = p;
      else if (ts.isBinaryExpression(p) && p.parent && ts.isExpressionStatement(p.parent)) target = p.parent;
    }
    const ranges = ts.getLeadingCommentRanges(this.text, target.getFullStart()) ?? [];
    if (!ranges.length) return undefined;
    const last = ranges[ranges.length - 1];
    const raw = this.text.slice(last.pos, last.end);
    if (raw.startsWith('/**')) {
      const body = raw
        .replace(/^\/\*\*+/, '')
        .replace(/\*+\/$/, '')
        .split('\n')
        .map((l) => l.replace(/^\s*\*\s?/, ''))
        .join('\n');
      const beforeTags = body.split(/\n\s*@/)[0].replace(/^\s*@\w+.*$/m, '');
      return firstParagraph(beforeTags) ?? undefined;
    }
    if (raw.startsWith('//')) {
      // merge consecutive // lines directly above the declaration
      const lines: string[] = [];
      for (let i = ranges.length - 1; i >= 0; i--) {
        const r = this.text.slice(ranges[i].pos, ranges[i].end);
        if (!r.startsWith('//')) break;
        lines.unshift(r.replace(/^\/\/\s?/, ''));
      }
      const joined = lines.join('\n');
      if (/eslint|@ts-|prettier-ignore|istanbul/i.test(joined)) return undefined;
      return firstParagraph(joined) ?? undefined;
    }
    return undefined;
  }

  private moduleDoc(): string | null {
    let start = 0;
    if (this.text.startsWith('#!')) start = this.text.indexOf('\n') + 1;
    const ranges = ts.getLeadingCommentRanges(this.text, start) ?? [];
    // group consecutive // comments into blocks
    const blocks: string[] = [];
    let cur: string[] = [];
    let lastEnd = -1;
    for (const r of ranges) {
      const raw = this.text.slice(r.pos, r.end);
      if (raw.startsWith('//')) {
        const gap = lastEnd >= 0 ? this.text.slice(lastEnd, r.pos) : '';
        if (cur.length && /\n\s*\n/.test(gap)) {
          blocks.push(cur.join('\n'));
          cur = [];
        }
        cur.push(raw.replace(/^\/\/\s?/, ''));
      } else {
        if (cur.length) blocks.push(cur.join('\n'));
        cur = [];
        blocks.push(
          raw
            .replace(/^\/\*+!?/, '')
            .replace(/\*+\/$/, '')
            .split('\n')
            .map((l) => l.replace(/^\s*\*\s?/, ''))
            .join('\n'),
        );
      }
      lastEnd = r.end;
    }
    if (cur.length) blocks.push(cur.join('\n'));
    for (const b of blocks) {
      if (/copyright|license|spdx|eslint|@ts-|prettier|@flow|jshint|global\s/i.test(b.slice(0, 200))) continue;
      const doc = firstParagraph(b.replace(/^\s*@\w+.*$/gm, ''));
      if (doc) return doc;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // imports / exports
  // -------------------------------------------------------------------------

  addImport(spec: string, names: string[], node: ts.Node, kind: ParsedImport['kind'], opts: { typeOnly?: boolean; isDynamic?: boolean } = {}): ParsedImport {
    const res = opts.isDynamic
      ? { resolvedPath: null, isExternal: false, packageName: null }
      : resolveJsSpecifier(this.ctx, this.path, spec);
    const imp: ParsedImport = {
      specifier: spec,
      names,
      line: this.lineOf(node),
      kind,
      resolvedPath: res.resolvedPath,
      isExternal: res.isExternal,
      packageName: res.packageName,
      isDynamic: !!opts.isDynamic,
      ...(opts.typeOnly ? { typeOnly: true } : {}),
    };
    if (res.packageName && res.isExternal) this.importedPkgs.add(res.packageName);
    this.pf.imports.push(imp);
    return imp;
  }

  bind(local: string, imported: string, imp: ParsedImport): void {
    this.link.bindings.set(local, { local, imported, resolvedPath: imp.resolvedPath, specifier: imp.specifier, line: imp.line });
    if (imp.isExternal && imp.packageName) this.localPkg.set(local, imp.packageName);
  }

  /** Package an identifier refers to (via import bindings), e.g. 'express', 'node:fs'. */
  pkgOf(local: string | null): string | null {
    if (!local) return null;
    return this.localPkg.get(local) ?? null;
  }

  private markExported(local: string, exportedAs: string): void {
    this.exportedLocals.add(local);
    if (exportedAs === 'default') this.link.defaultLocal = local;
    else this.link.exports.set(exportedAs, { local });
  }

  /** Top-level import/export declarations and CommonJS export assignments. */
  private collectModuleDecls(): void {
    for (const st of this.sf.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
        const spec = st.moduleSpecifier.text;
        const clause = st.importClause;
        const names: string[] = [];
        const binds: [string, string][] = [];
        let allTypes = !!clause?.isTypeOnly;
        if (clause) {
          if (clause.name) {
            names.push('default');
            binds.push([clause.name.text, 'default']);
            allTypes = allTypes || false;
          }
          const nb = clause.namedBindings;
          if (nb && ts.isNamespaceImport(nb)) {
            names.push('*');
            binds.push([nb.name.text, '*']);
          } else if (nb && ts.isNamedImports(nb)) {
            const types = nb.elements.map((el) => el.isTypeOnly);
            for (const el of nb.elements) {
              const imported = (el.propertyName ?? el.name).text;
              names.push(imported);
              binds.push([el.name.text, imported]);
            }
            if (!clause.isTypeOnly && !clause.name && nb.elements.length && types.every(Boolean)) allTypes = true;
          }
        }
        const imp = this.addImport(spec, names, st, 'static', { typeOnly: allTypes });
        for (const [l, i] of binds) this.bind(l, i, imp);
      } else if (ts.isImportEqualsDeclaration(st) && ts.isExternalModuleReference(st.moduleReference)) {
        const lit = st.moduleReference.expression;
        if (ts.isStringLiteral(lit)) {
          const imp = this.addImport(lit.text, ['*'], st, 'require', { typeOnly: st.isTypeOnly });
          this.bind(st.name.text, '=', imp);
        }
      } else if (ts.isExportDeclaration(st)) {
        if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
          const spec = st.moduleSpecifier.text;
          const ec = st.exportClause;
          if (!ec) {
            const imp = this.addImport(spec, ['*'], st, 'static', { typeOnly: st.isTypeOnly });
            this.link.starExports.push(imp.resolvedPath);
          } else if (ts.isNamespaceExport(ec)) {
            const imp = this.addImport(spec, ['*'], st, 'static', { typeOnly: st.isTypeOnly });
            this.link.exports.set(ec.name.text, { reexport: { resolvedPath: imp.resolvedPath, imported: '*' } });
          } else {
            const names = ec.elements.map((el) => (el.propertyName ?? el.name).text);
            const imp = this.addImport(spec, names, st, 'static', { typeOnly: st.isTypeOnly });
            for (const el of ec.elements) {
              this.link.exports.set(el.name.text, { reexport: { resolvedPath: imp.resolvedPath, imported: (el.propertyName ?? el.name).text } });
            }
          }
        } else if (st.exportClause && ts.isNamedExports(st.exportClause)) {
          for (const el of st.exportClause.elements) this.markExported((el.propertyName ?? el.name).text, el.name.text);
        }
      } else if (ts.isExportAssignment(st)) {
        this.handleDefaultExport(st.expression);
      } else if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) {
        if (hasModifier(st, ts.SyntaxKind.ExportKeyword)) {
          const n = st.name?.text ?? 'default';
          this.markExported(n, hasModifier(st, ts.SyntaxKind.DefaultKeyword) ? 'default' : n);
        }
        if (st.name) this.link.moduleVars.add(st.name.text);
      } else if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) {
        if (hasModifier(st, ts.SyntaxKind.ExportKeyword)) this.markExported(st.name.text, hasModifier(st, ts.SyntaxKind.DefaultKeyword) ? 'default' : st.name.text);
        this.link.moduleVars.add(st.name.text);
      } else if (ts.isVariableStatement(st)) {
        const exported = hasModifier(st, ts.SyntaxKind.ExportKeyword);
        for (const d of st.declarationList.declarations) {
          for (const n of bindingNames(d.name)) {
            this.link.moduleVars.add(n);
            if (exported) this.markExported(n, n);
          }
          if (ts.isIdentifier(d.name) && d.initializer && st.declarationList.flags & ts.NodeFlags.Const) this.link.values.set(d.name.text, this.values.read(d.initializer, null));
        }
      } else if (ts.isExpressionStatement(st) && ts.isBinaryExpression(st.expression) && st.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        this.handleCjsAssignment(st.expression);
      }
    }
  }

  private handleCjsAssignment(be: ts.BinaryExpression): void {
    const left = exprPath(be.left);
    let right = unwrap(be.right);
    // module.exports = exports = x
    while (ts.isBinaryExpression(right) && right.operatorToken.kind === ts.SyntaxKind.EqualsToken) right = unwrap(right.right);
    if (left === 'module.exports') {
      this.handleDefaultExport(right);
      return;
    }
    const m = /^(?:module\.)?exports\.([\w$]+)$/.exec(left);
    if (m) {
      const name = m[1];
      let local = name;
      if (ts.isIdentifier(right)) local = right.text;
      else if (ts.isPropertyAccessExpression(right)) local = exprPath(right);
      this.exportedLocals.add(local);
      this.link.exports.set(name, { local });
      this.link.defaultMembers.set(name, local);
    }
  }

  private handleDefaultExport(expr: ts.Expression): void {
    const e = unwrap(expr);
    if (ts.isIdentifier(e)) {
      this.link.defaultLocal = e.text;
      this.exportedLocals.add(e.text);
    } else if (ts.isObjectLiteralExpression(e)) {
      this.objectOwners.set(e, { prefix: '', exported: true, parent: null });
      for (const p of e.properties) {
        if (ts.isShorthandPropertyAssignment(p)) {
          this.link.defaultMembers.set(p.name.text, p.name.text);
          this.exportedLocals.add(p.name.text);
        } else if (ts.isPropertyAssignment(p)) {
          const name = propName(p.name);
          if (!name) continue;
          const init = unwrap(p.initializer);
          if (ts.isIdentifier(init)) {
            this.link.defaultMembers.set(name, init.text);
            this.exportedLocals.add(init.text);
          } else if (ts.isPropertyAccessExpression(init)) this.link.defaultMembers.set(name, exprPath(init));
          else this.link.defaultMembers.set(name, name); // inline function / value: symbol named `name`
        } else if (ts.isMethodDeclaration(p)) {
          const name = propName(p.name);
          if (name) this.link.defaultMembers.set(name, name);
        }
      }
    } else if (ts.isNewExpression(e)) {
      this.link.defaultInstance = exprPath(e.expression);
    } else if (ts.isFunctionExpression(e) || ts.isClassExpression(e)) {
      this.link.defaultLocal = e.name?.text ?? 'default';
    } else if (ts.isArrowFunction(e)) {
      this.link.defaultLocal = 'default';
    } else if (ts.isCallExpression(e) && isFunctionWrapper(e) && ts.isIdentifier(unwrap(e.arguments[0]))) {
      this.link.defaultLocal = exprPath(e.arguments[0]); // export default memo(Panel)
    }
  }

  // -------------------------------------------------------------------------
  // prescan: origins of variables, string constants
  // -------------------------------------------------------------------------

  private prescan(): void {
    const ambiguous = new Set<string>();
    const walk = (n: ts.Node, depth: number): void => {
      if (ts.isVariableDeclaration(n) && n.initializer) {
        if (ts.isIdentifier(n.name)) {
          const name = n.name.text;
          const init = unwrap(n.initializer);
          const lit = literalText(init);
          if (lit !== null) {
            if (this.stringConsts.has(name) && this.stringConsts.get(name) !== lit) ambiguous.add(name);
            this.stringConsts.set(name, lit);
            if (depth === 0) this.link.constants.set(name, lit);
          }
        }
      }
      const nextDepth = ts.isFunctionLike(n) || ts.isClassLike(n) ? depth + 1 : depth;
      ts.forEachChild(n, (c) => walk(c, nextDepth));
    };
    for (const st of this.sf.statements) walk(st, 0);
    for (const a of ambiguous) {
      this.stringConsts.delete(a);
      this.link.constants.delete(a);
    }
    // templates that only reference known constants (`${API}/tasks`)
    const walkTpl = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name) && !this.stringConsts.has(n.name.text) && !ambiguous.has(n.name.text)) {
        const init = unwrap(n.initializer);
        if (ts.isTemplateExpression(init) || ts.isBinaryExpression(init)) {
          const t = this.patterns.urlText(init);
          if (t && !t.includes('${')) this.stringConsts.set(n.name.text, t);
        }
      }
      ts.forEachChild(n, walkTpl);
    };
    walkTpl(this.sf);
    // collect bindings early so origin detection knows packages (imports are collected in collectModuleDecls,
    // which runs after prescan; origins are therefore computed lazily by JsPatterns)
  }

  // -------------------------------------------------------------------------
  // the walk
  // -------------------------------------------------------------------------

  visit(node: ts.Node, scope: Scope): void {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)
    ) {
      this.visitFunction(node, scope);
      return;
    }
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      this.visitClass(node, scope);
      return;
    }
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      const name = node.name.text;
      const qname = scope.sym ? `${scope.sym.qualifiedName}.${name}` : name;
      const sym = this.addSymbol(name, qname, ts.isInterfaceDeclaration(node) ? 'interface' : 'type', node, scope.sym, !scope.sym && this.exportedLocals.has(name));
      const doc = this.docOf(node);
      if (doc) sym.doc = doc;
      return; // nothing executable inside
    }
    if (ts.isEnumDeclaration(node)) {
      const name = node.name.text;
      this.addSymbol(name, scope.sym ? `${scope.sym.qualifiedName}.${name}` : name, 'type', node, scope.sym, !scope.sym && this.exportedLocals.has(name));
      return;
    }
    if (ts.isVariableDeclaration(node)) this.onVariableDeclaration(node, scope);
    else if (ts.isCallExpression(node)) this.onCall(node, scope);
    else if (ts.isNewExpression(node)) this.onNew(node, scope);
    else if (ts.isIfStatement(node)) this.onIf(node, scope);
    else if (ts.isSwitchStatement(node)) this.onSwitch(node, scope);
    else if (ts.isConditionalExpression(node)) this.onTernary(node, scope);
    else if (ts.isBinaryExpression(node) && LOGICAL_OPS.has(node.operatorToken.kind)) this.onLogical(node, scope);
    else if (ts.isTryStatement(node)) this.onTry(node, scope);
    else if (ts.isThrowStatement(node)) this.onThrow(node, scope);
    else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) this.patterns.onMemberAccess(node, scope);
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) this.onAssignment(node, scope);
    else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      this.onProvider(node, scope);
      this.controls.onJsxElement(node, scope);
    }
    else if (ts.isTaggedTemplateExpression(node)) this.patterns.onTaggedTemplate(node, scope);
    else if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) this.controls.onMarkup(node, scope);
    else if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(unwrap(node.initializer)) && ts.isObjectLiteralExpression(node.parent)) {
      // nested object literal inside a symbolised object: members become owner.prop.member
      const owner = this.objectOwners.get(node.parent);
      const name = propName(node.name);
      if (owner && name) {
        this.objectOwners.set(unwrap(node.initializer) as ts.ObjectLiteralExpression, {
          prefix: owner.prefix ? `${owner.prefix}.${name}` : name,
          exported: owner.exported,
          parent: owner.parent,
        });
      }
    }
    ts.forEachChild(node, (c) => this.visit(c, scope));
  }

  private nameForFunction(
    fn: ts.FunctionLikeDeclaration,
    scope: Scope,
  ): { name: string; qname: string; kind: SymbolKind; parent: SymbolInfo | null; exported: boolean } | null {
    const qualify = (n: string, parent: SymbolInfo | null = scope.sym) => (parent ? `${parent.qualifiedName}.${n}` : n);
    if (ts.isFunctionDeclaration(fn)) {
      const name = fn.name?.text ?? 'default';
      const exported = !scope.sym && (hasModifier(fn, ts.SyntaxKind.ExportKeyword) || this.exportedLocals.has(name));
      return { name, qname: qualify(name), kind: 'function', parent: scope.sym, exported };
    }
    const p = fn.parent;
    if (ts.isMethodDeclaration(fn) || ts.isConstructorDeclaration(fn) || ts.isGetAccessorDeclaration(fn) || ts.isSetAccessorDeclaration(fn)) {
      const name = ts.isConstructorDeclaration(fn) ? 'constructor' : propName(fn.name);
      if (!name) return null;
      if (ts.isClassLike(p) && scope.cls) {
        const priv = hasModifier(fn, ts.SyntaxKind.PrivateKeyword) || (fn.name !== undefined && ts.isPrivateIdentifier(fn.name));
        return { name, qname: `${scope.cls.qualifiedName}.${name}`, kind: 'method', parent: scope.cls, exported: scope.cls.exported && !priv };
      }
      if (ts.isObjectLiteralExpression(p)) {
        const owner = this.objectOwners.get(p);
        if (!owner) return null;
        return { name, qname: owner.prefix ? `${owner.prefix}.${name}` : name, kind: owner.prefix ? 'method' : 'function', parent: owner.parent, exported: owner.exported };
      }
      return null;
    }
    // arrow functions / function expressions: named by their syntactic position
    let e: ts.Node = fn;
    while (e.parent && (ts.isParenthesizedExpression(e.parent) || ts.isAsExpression(e.parent) || ts.isSatisfiesExpression(e.parent) || (ts.isCallExpression(e.parent) && e.parent.arguments[0] === e && isFunctionWrapper(e.parent)))) e = e.parent;
    const pp = e.parent;
    if (!pp) return null;
    const fnName = ts.isFunctionExpression(fn) && fn.name ? fn.name.text : null;
    if (ts.isVariableDeclaration(pp) && pp.initializer === e && ts.isIdentifier(pp.name)) {
      const name = pp.name.text;
      const moduleLevel = !scope.sym && !scope.inFunction;
      return { name, qname: qualify(name), kind: 'function', parent: scope.sym, exported: moduleLevel && this.exportedLocals.has(name) };
    }
    if (ts.isPropertyAssignment(pp) && pp.initializer === e && ts.isObjectLiteralExpression(pp.parent)) {
      const owner = this.objectOwners.get(pp.parent);
      const name = propName(pp.name);
      if (!owner || !name) return null;
      return { name, qname: owner.prefix ? `${owner.prefix}.${name}` : name, kind: owner.prefix ? 'method' : 'function', parent: owner.parent, exported: owner.exported };
    }
    if (ts.isPropertyDeclaration(pp) && pp.initializer === e && scope.cls) {
      const name = propName(pp.name);
      if (!name) return null;
      return { name, qname: `${scope.cls.qualifiedName}.${name}`, kind: 'method', parent: scope.cls, exported: scope.cls.exported };
    }
    if (ts.isBinaryExpression(pp) && pp.right === e && pp.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = exprPath(pp.left);
      if (left === 'module.exports') {
        const name = fnName ?? 'default';
        return { name, qname: name, kind: 'function', parent: null, exported: true };
      }
      let m = /^(?:module\.)?exports\.([\w$]+)$/.exec(left);
      if (m) return { name: m[1], qname: m[1], kind: 'function', parent: null, exported: true };
      m = /^([\w$]+)\.prototype\.([\w$]+)$/.exec(left);
      if (m) {
        const cls = this.byQName.get(m[1]) ?? null;
        return { name: m[2], qname: `${m[1]}.${m[2]}`, kind: 'method', parent: cls, exported: cls?.exported ?? false };
      }
      m = /^([\w$]+)\.([\w$]+)$/.exec(left);
      if (m && this.byQName.has(m[1]) && !scope.inFunction) {
        const owner = this.byQName.get(m[1]) ?? null;
        return { name: m[2], qname: `${m[1]}.${m[2]}`, kind: 'method', parent: owner, exported: owner?.exported ?? false };
      }
      return null;
    }
    if (ts.isExportAssignment(pp)) {
      const name = fnName ?? 'default';
      return { name, qname: name, kind: 'function', parent: null, exported: true };
    }
    return null;
  }

  private visitFunction(fn: ts.FunctionLikeDeclaration, scope: Scope): void {
    let sym = this.synthetic.get(fn) ?? null;
    if (!sym) {
      const info = this.nameForFunction(fn, scope);
      if (info) {
        sym = this.addSymbol(info.name, info.qname, info.kind, fn, info.parent, info.exported);
        sym.signature = this.signatureOf(fn);
        const doc = this.docOf(fn);
        if (doc) sym.doc = doc;
        if (isAsyncFn(fn)) sym.isAsync = true;
        if (/^[A-Z]/.test(info.name) && info.kind === 'function' && containsJsx(fn)) sym.kind = 'component';
      }
    }
    if (sym) this.functionSymbols.set(fn, sym);
    const own: string[] = [];
    const types = new Map<string, string>();
    for (const p of fn.parameters) {
      const names = bindingNames(p.name);
      own.push(...names);
      const t = simpleTypeName(p.type);
      if (t && ts.isIdentifier(p.name)) types.set(p.name.text, t);
    }
    if (sym && types.size) {
      const inst = this.instancesFor(sym);
      for (const [v, t] of types) inst.set(v, t);
    }
    // express-style error middleware: (err, req, res, next)
    if (fn.parameters.length === 4 && /^(err|error|e|er|ex|exception)$/i.test(fn.parameters[0].name.getText(this.sf))) {
      this.pf.errorHandling.push({
        symbolId: (sym ?? scope.sym)?.id ?? fileId(this.path),
        kind: 'error-middleware',
        line: this.lineOf(fn),
        text: collapse(`error middleware (${fn.parameters.map((p) => p.name.getText(this.sf)).join(', ')})`, 120),
      });
    }
    const isClassMember = ts.isClassLike(fn.parent);
    const inner: Scope = {
      sym: sym ?? scope.sym,
      cls: isClassMember ? scope.cls : scope.cls,
      params: new Set([...scope.params, ...own]),
      ownParams: sym ? own : scope.ownParams,
      paramTypes: types,
      inFunction: true,
      parent: scope,
    };
    if (sym) this.onFunction(fn, sym, inner);
    ts.forEachChild(fn, (c) => this.visit(c, inner));
  }

  /** What a named function hands back, and whether it creates elements for its callers. */
  private onFunction(fn: ts.FunctionLikeDeclaration, sym: SymbolInfo, scope: Scope): void {
    this.controls.recordElementHelper(fn);
    const returned = returnedExpressions(fn);
    if (!returned.length) return;
    const [first] = returned;
    if (returned.length === 1 && this.isMutationHook(first)) this.link.mutationHooks.set(sym, this.mutationTarget(first as ts.CallExpression, 'request', scope));
    this.link.returned.set(sym, returned.map((e) => initType(e) ?? exprPath(e)));
    const object = unwrap(first);
    const context = returned.map((e) => contextRead(e) ?? (ts.isIdentifier(unwrap(e)) ? contextRead(declaredIn(fn, (unwrap(e) as ts.Identifier).text) ?? e) : null)).find((c) => c);
    if (context) this.link.contextHooks.set(sym, context);
    if (returned.length === 1 && ts.isObjectLiteralExpression(object)) this.link.returnedMembers.set(sym, new Map(functionNames(object, 0).map((m) => [m.name ?? '', m.expr])));
    if (returned.length > MAX_FOLLOWED_RETURNS) return;
    const options = returned.map((e) => this.values.read(e, sym));
    if (options.every((o) => o.k === 'unknown')) return;
    this.link.results.set(sym, options.length === 1 ? options[0] : { k: 'either', options, decided: 'running' });
  }

  // -------------------------------------------------------------------------
  // mutations: const save = useMutation({ mutationFn: (body) => postJson(...) }); ... save.mutate(body)
  // -------------------------------------------------------------------------

  private isMutationHook(e: ts.Expression): boolean {
    const u = unwrap(e);
    if (!ts.isCallExpression(u)) return false;
    const callee = exprPath(u.expression);
    return MUTATION_HOOK.test(callee.split('.').pop() ?? '') && MUTATION_PACKAGE.test(this.pkgOf(callee.split('.')[0]) ?? '');
  }

  private mutationTarget(call: ts.CallExpression, name: string, scope: Scope): MutationTarget {
    const options = call.arguments.map((a) => unwrap(a)).find((a) => ts.isObjectLiteralExpression(a));
    const request = objProp(options, 'mutationFn') ?? call.arguments.map((a) => unwrap(a)).find((a) => isFunctionLike(a)) ?? call.arguments[call.arguments.length - 1];
    const fn = request ? innerFunction(request) : null;
    return fn ? { symbol: this.syntheticFor(fn, name, 'function', scope, true) } : { expr: request ? exprPath(request) : '' };
  }

  private onMutation(decl: ts.VariableDeclaration, scope: Scope): void {
    const init = decl.initializer ? unwrap(decl.initializer) : undefined;
    if (!init || !ts.isCallExpression(init)) return;
    const isHook = this.isMutationHook(init);
    const names = new Map<string, MutationTarget>();
    if (ts.isIdentifier(decl.name) && isHook) {
      const target = this.mutationTarget(init, decl.name.text, scope);
      for (const call of ['mutate', 'mutateAsync', 'trigger']) names.set(`${decl.name.text}.${call}`, target);
    } else if (ts.isObjectBindingPattern(decl.name)) {
      const run = decl.name.elements.find((e) => ts.isIdentifier(e.name) && MUTATION_CALL.test((e.propertyName && propName(e.propertyName)) ?? e.name.text));
      const local = run ? exprPath(run.name as ts.Identifier) : null;
      if (local) names.set(local, isHook ? this.mutationTarget(init, local, scope) : { hook: exprPath(init.expression) });
    }
    if (!names.size) return;
    const known = this.link.mutations.get(scope.sym) ?? new Map<string, MutationTarget>();
    for (const [name, target] of names) known.set(name, target);
    this.link.mutations.set(scope.sym, known);
  }

  instancesFor(sym: SymbolInfo | null): Map<string, string> {
    let m = this.link.instances.get(sym);
    if (!m) {
      m = new Map();
      this.link.instances.set(sym, m);
    }
    return m;
  }

  private classFieldsFor(cls: SymbolInfo): Map<string, string> {
    let m = this.link.classFields.get(cls.qualifiedName);
    if (!m) {
      m = new Map();
      this.link.classFields.set(cls.qualifiedName, m);
    }
    return m;
  }

  private visitClass(node: ts.ClassDeclaration | ts.ClassExpression, scope: Scope): void {
    let name = node.name?.text ?? null;
    if (!name && node.parent && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) name = node.parent.name.text;
    if (!name && (ts.isExportAssignment(node.parent) || hasModifier(node, ts.SyntaxKind.DefaultKeyword))) name = 'default';
    if (!name && node.parent && ts.isBinaryExpression(node.parent) && exprPath(node.parent.left) === 'module.exports') name = 'default';
    if (!name) {
      ts.forEachChild(node, (c) => this.visit(c, { ...scope, cls: null }));
      return;
    }
    const qname = scope.sym ? `${scope.sym.qualifiedName}.${name}` : name;
    const heritage = node.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
    const bases = heritage ? heritage.types.map((t) => exprPath(t.expression)) : [];
    const isComponent = bases.some((b) => /(^|\.)(Pure)?Component$/.test(b));
    const exported = !scope.sym && (hasModifier(node, ts.SyntaxKind.ExportKeyword) || this.exportedLocals.has(name));
    const sym = this.addSymbol(name, qname, isComponent ? 'component' : 'class', node, scope.sym, exported);
    const doc = this.docOf(node);
    if (doc) sym.doc = doc;
    if (bases.length) this.link.classBases.set(sym.qualifiedName, bases);
    const fields = this.classFieldsFor(sym);
    for (const m of node.members) {
      if (ts.isPropertyDeclaration(m)) {
        const fname = propName(m.name);
        if (!fname) continue;
        const t = simpleTypeName(m.type);
        if (t) fields.set(fname, t);
        if (m.initializer) {
          this.setFieldValue(sym, fname, m.initializer);
          const it = initType(unwrap(m.initializer));
          if (it && (!t || ts.isNewExpression(unwrap(m.initializer)))) fields.set(fname, it);
        }
      } else if (ts.isConstructorDeclaration(m)) {
        for (const p of m.parameters) {
          const isProp = ts.canHaveModifiers(p) && (ts.getModifiers(p) ?? []).some((x) => [ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword, ts.SyntaxKind.ReadonlyKeyword].includes(x.kind));
          const t = simpleTypeName(p.type);
          if (isProp && t && ts.isIdentifier(p.name)) fields.set(p.name.text, t);
        }
      }
    }
    const inner: Scope = { ...scope, sym, cls: sym, parent: scope };
    ts.forEachChild(node, (c) => this.visit(c, inner));
  }

  /** `const { save, open: show } = useActions()` */
  private recordTakenOut(pattern: ts.ObjectBindingPattern, callee: string, scope: Scope): void {
    const names = this.link.takenOut.get(scope.sym) ?? new Map<string, { callee: string; key: string }>();
    for (const e of pattern.elements) {
      const key = (e.propertyName && propName(e.propertyName)) ?? (ts.isIdentifier(e.name) ? e.name.text : null);
      if (key && ts.isIdentifier(e.name) && !e.dotDotDotToken) names.set(e.name.text, { callee, key });
    }
    this.link.takenOut.set(scope.sym, names);
  }

  /** `<AuthContext.Provider value={{ user, login }}>`, also with the object kept under a name or in useMemo */
  private onProvider(el: ts.JsxOpeningElement | ts.JsxSelfClosingElement, scope: Scope): void {
    const tag = /^([\w$]*Context)(?:\.Provider)?$/.exec(el.tagName.getText(this.sf))?.[1];
    const given = tag && scope.sym ? el.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText(this.sf) === 'value') : undefined;
    const written = given?.initializer && ts.isJsxExpression(given.initializer) ? given.initializer.expression : undefined;
    if (!tag || !scope.sym || !written) return;
    let value = unwrap(written);
    const around = ts.findAncestor(el, isFunctionLike) as ts.FunctionLikeDeclaration | undefined;
    if (ts.isIdentifier(value) && around) value = unwrap(declaredIn(around, value.text) ?? value);
    if (ts.isCallExpression(value) && /useMemo$/.test(exprPath(value.expression))) {
      const made = value.arguments[0] && unwrap(value.arguments[0]);
      const [back] = made && isFunctionLike(made) ? returnedExpressions(made) : [];
      if (back) value = unwrap(back);
    }
    if (!ts.isObjectLiteralExpression(value)) return;
    const known = this.link.returnedMembers.get(scope.sym) ?? new Map<string, string>();
    for (const m of functionNames(value, 0)) known.set(m.name ?? '', m.expr);
    this.link.returnedMembers.set(scope.sym, known);
    this.link.contexts.set(tag, scope.sym);
  }

  /** A field that is set in two places has no single value. */
  private setFieldValue(cls: SymbolInfo, field: string, value: ts.Expression): void {
    const key = `${cls.qualifiedName}.${field}`;
    this.link.values.set(key, this.link.values.has(key) ? UNKNOWN : this.values.read(value, null));
  }

  private onVariableDeclaration(decl: ts.VariableDeclaration, scope: Scope): void {
    if (!decl.initializer) return;
    const init = unwrap(decl.initializer);
    this.onMutation(decl, scope);
    const moduleLevel = !scope.inFunction && !scope.sym;
    // require / dynamic import bindings
    let reqCall: ts.CallExpression | null = null;
    let member: string | null = null;
    if (ts.isCallExpression(init) && this.isRequireCall(init)) reqCall = init;
    else if (ts.isCallExpression(init) && init.expression.kind === ts.SyntaxKind.ImportKeyword) reqCall = init;
    else if (ts.isPropertyAccessExpression(init) && ts.isCallExpression(unwrap(init.expression)) && this.isRequireCall(unwrap(init.expression) as ts.CallExpression)) {
      reqCall = unwrap(init.expression) as ts.CallExpression;
      member = init.name.text;
    }
    if (reqCall) {
      const names: string[] = [];
      const pending: [string, string][] = [];
      if (ts.isIdentifier(decl.name)) {
        const imported = member ?? (reqCall.expression.kind === ts.SyntaxKind.ImportKeyword ? '*' : '=');
        names.push(member ?? '*');
        pending.push([decl.name.text, imported]);
      } else if (ts.isObjectBindingPattern(decl.name)) {
        for (const el of decl.name.elements) {
          if (!ts.isIdentifier(el.name)) continue;
          const imported = el.propertyName ? propName(el.propertyName) ?? el.name.text : el.name.text;
          names.push(imported);
          pending.push([el.name.text, member ? `${member}.${imported}` : imported]);
        }
      }
      this.requireNames.set(reqCall, names);
      // binding is created when the call itself is visited (so the import record exists); stash pairs
      this.pendingBindings.set(reqCall, pending);
    }
    // values destructured from a call inside a function (React `const [x, setX] = useState()`,
    // `const { mutate } = useMutation()`) are local callables, not resolvable symbols
    if (scope.inFunction && !reqCall && !ts.isIdentifier(decl.name) && ts.isCallExpression(init)) {
      for (const n of bindingNames(decl.name)) scope.params.add(n);
    }
    if (!reqCall && ts.isObjectBindingPattern(decl.name) && ts.isCallExpression(init)) this.recordTakenOut(decl.name, contextRead(init) ? CONTEXT + contextRead(init) : exprPath(init.expression), scope);
    // const { A, B } = process.env
    if (ts.isObjectBindingPattern(decl.name) && exprPath(init) === 'process.env') {
      for (const el of decl.name.elements) {
        const n = el.propertyName ? propName(el.propertyName) : ts.isIdentifier(el.name) ? el.name.text : null;
        if (n) this.pf.envVars.push({ name: n, line: this.lineOf(el) });
      }
    }
    if (!ts.isIdentifier(decl.name)) return;
    const name = decl.name.text;
    // instance types: const svc = new TaskService(db); const repo = createRepo() (resolved through return annotations)
    if (ts.isNewExpression(init)) this.instancesFor(moduleLevel ? null : scope.sym).set(name, exprPath(init.expression));
    else if (ts.isCallExpression(init) && !reqCall) {
      const c = exprPath(init.expression);
      if (!/[()[\]\s…]/.test(c)) {
        const inst = this.instancesFor(moduleLevel ? null : scope.sym);
        if (!inst.has(name)) inst.set(name, contextRead(init) ? CONTEXT + contextRead(init) : c);
      }
    }
    // symbolise module-level object literals that carry functions (service objects, controllers)
    if (ts.isObjectLiteralExpression(init) && moduleLevel && this.objectHasFunctions(init)) {
      const exported = this.exportedLocals.has(name);
      const isConst = !!(decl.parent.flags & ts.NodeFlags.Const);
      const sym = this.addSymbol(name, name, exported && isConst ? 'constant' : 'variable', decl, null, exported);
      const doc = this.docOf(decl);
      if (doc) sym.doc = doc;
      this.objectOwners.set(init, { prefix: sym.qualifiedName, exported, parent: sym });
    } else if (moduleLevel && !innerFunction(init) && !ts.isClassExpression(init)) {
      // router/app variables and exported constants become symbols
      if (this.patterns.isRouterVar(name)) {
        if (!this.byQName.has(name)) this.addSymbol(name, name, 'variable', decl, null, this.exportedLocals.has(name));
      } else if (this.exportedLocals.has(name) && !reqCall) {
        const isConst = !!(decl.parent.flags & ts.NodeFlags.Const);
        const sym = this.addSymbol(name, name, isConst ? 'constant' : 'variable', decl, null, true);
        const doc = this.docOf(decl);
        if (doc) sym.doc = doc;
      }
    }
    this.answers.onVariable(name, init);
    this.patterns.onVariable(decl, name, init, scope);
  }

  private readonly pendingBindings = new Map<ts.CallExpression, [string, string][]>();

  private objectHasFunctions(obj: ts.ObjectLiteralExpression, depth = 0): boolean {
    for (const p of obj.properties) {
      if (ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p)) return true;
      if (ts.isPropertyAssignment(p)) {
        const i = unwrap(p.initializer);
        if (ts.isArrowFunction(i) || ts.isFunctionExpression(i)) return true;
        if (depth < 2 && ts.isObjectLiteralExpression(i) && this.objectHasFunctions(i, depth + 1)) return true;
      }
    }
    return false;
  }

  isRequireCall(c: ts.CallExpression): boolean {
    return ts.isIdentifier(c.expression) && c.expression.text === 'require' && c.arguments.length >= 1;
  }

  private onCall(node: ts.CallExpression, scope: Scope): void {
    // require(...) / import(...)
    const isImportCall = node.expression.kind === ts.SyntaxKind.ImportKeyword;
    if (isImportCall || this.isRequireCall(node)) {
      const arg = node.arguments[0];
      const lit = literalText(arg);
      if (lit !== null) {
        const imp = this.addImport(lit, this.requireNames.get(node) ?? (isImportCall ? ['*'] : []), node, isImportCall ? 'dynamic' : 'require');
        for (const [local, imported] of this.pendingBindings.get(node) ?? []) this.bind(local, imported, imp);
      } else if (arg) {
        const text = this.textOf(arg, 80);
        this.addImport(text, [], node, isImportCall ? 'dynamic' : 'require', { isDynamic: true });
        this.pf.dynamic.push({ line: this.lineOf(node), description: `${isImportCall ? 'import' : 'require'}() with a computed specifier: ${isImportCall ? 'import' : 'require'}(${text})` });
      }
      return;
    }
    const callee = exprPath(node.expression);
    this.controls.onElementCall(node, scope);
    const meta = this.recordCall(node, callee, scope);
    this.answers.onCall(node, callee, scope);
    const before = this.factCount();
    this.patterns.onCall(node, callee, scope);
    // calls recognised as an effect (data access, HTTP, messaging, AI, registrations) are not "unresolved code"
    if (meta && this.factCount() !== before) meta.external = true;
  }

  private onNew(node: ts.NewExpression, scope: Scope): void {
    const callee = `new ${exprPath(node.expression)}`;
    const meta = this.recordCall(node, callee, scope);
    this.answers.onNew(node, exprPath(node.expression), scope);
    const before = this.factCount();
    this.patterns.onNew(node, exprPath(node.expression), scope);
    if (meta && this.factCount() !== before) meta.external = true;
  }

  private factCount(): number {
    const p = this.pf;
    return p.routes.length + p.httpCalls.length + p.dataAccess.length + p.uiHandlers.length + p.cliCommands.length + p.jobs.length + p.messaging.length + p.aiCalls.length + this.link.mounts.length;
  }

  private recordCall(node: ts.CallExpression | ts.NewExpression, callee: string, scope: Scope): CallMeta | null {
    if (this.callCount >= MAX_CALLS_PER_FILE) {
      this.truncated = true;
      return null;
    }
    this.callCount++;
    const call: ParsedCall = {
      fromSymbolId: scope.sym?.id ?? null,
      callee,
      line: this.lineOf(node),
      resolvedSymbolId: null,
      argsPreview: argsPreview(node.arguments),
      ...(isAwaited(node) ? { isAwait: true } : {}),
    };
    this.pf.calls.push(call);
    const root = rootIdent(node.expression);
    const paramRoot = !!root && root !== 'this' && scope.params.has(root) && !scope.paramTypes.has(root);
    const meta: CallMeta = { call, scope: scope.sym, paramRoot };
    if (paramRoot) {
      const handedIn = this.values.read(node.expression, scope.sym);
      if (handedIn.k === 'param') call.calleeParam = { index: handedIn.index, name: handedIn.path[handedIn.path.length - 1] ?? handedIn.name };
    }
    const args = [...(node.arguments ?? [])].slice(0, MAX_FOLLOWED_ARGS);
    if (args.length && this.mayBeProject(root, scope)) meta.args = args.map((a) => (ts.isSpreadElement(a) ? UNKNOWN : this.values.read(a, scope.sym)));
    const references = args.flatMap((a, index) => functionNames(a, index));
    if (references.length) meta.references = references;
    this.link.calls.push(meta);
    return meta;
  }

  /** The callee can be a function of the project: anything but a package, a builtin or a parameter. */
  private mayBeProject(root: string | null, scope: Scope): boolean {
    if (!root || this.localPkg.has(root)) return false;
    if (root === 'this' || this.link.moduleVars.has(root)) return true;
    const binding = this.link.bindings.get(root);
    return binding ? binding.resolvedPath !== null : !!scope.sym && !scope.params.has(root);
  }

  // -------------------------------------------------------------------------
  // conditionals (if / else-if / else, switch, ternary, short-circuit) and try regions
  // -------------------------------------------------------------------------

  /**
   * Line range of a statement used as a conditional arm: for a block, the lines of its first
   * through last statement (so the `if (...) {` / `} else if (...) {` lines, which carry the
   * conditions, stay outside the arm); otherwise the statement itself.
   */
  stmtRange(st: ts.Statement): { startLine: number; endLine: number } {
    if (ts.isBlock(st) && st.statements.length) {
      return { startLine: this.lineOf(st.statements[0]), endLine: this.endLineOf(st.statements[st.statements.length - 1]) };
    }
    return { startLine: this.lineOf(st), endLine: this.endLineOf(st) };
  }

  private isExitCall(s: ts.Statement): boolean {
    return ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) && /^process\.exit$/.test(exprPath(s.expression.expression));
  }

  /**
   * How a statement list ends when it always leaves the enclosing block: code written after the
   * conditional does not run after this arm. `switchArm`: an unlabeled trailing `break` only ends the
   * case (execution continues after the switch), so it is not an exit.
   */
  private exitOf(st: ts.Statement | undefined, switchArm = false): ArmExit {
    if (!st) return null;
    if (ts.isBlock(st)) return this.exitOf(st.statements[st.statements.length - 1], switchArm);
    if (ts.isReturnStatement(st)) return 'return';
    if (ts.isThrowStatement(st)) return 'throw';
    if (ts.isContinueStatement(st)) return 'continue';
    if (ts.isBreakStatement(st)) return switchArm && !st.label ? null : 'break';
    if (this.isExitCall(st)) return 'return'; // process.exit(): nothing after it runs
    if (ts.isTryStatement(st)) {
      // both the block and the handler leave, or there is no handler
      const own = this.exitOf(st.tryBlock, switchArm);
      return st.finallyBlock && this.exitOf(st.finallyBlock) ? 'return' : own && st.catchClause ? (this.exitOf(st.catchClause.block, switchArm) ? own : null) : own;
    }
    if (ts.isIfStatement(st) && st.elseStatement) {
      const a = this.exitOf(st.thenStatement, switchArm);
      const b = this.exitOf(st.elseStatement, switchArm);
      if (!a || !b) return null;
      return a === b ? a : a === 'return' || b === 'return' ? 'return' : a;
    }
    return null;
  }

  private pushConditional(scope: Scope, kind: ParsedConditional['kind'], line: number, condition: string, arms: Omit<ParsedConditionalArm, 'id'>[]): void {
    if (!arms.length) return;
    const symbolId = scope.sym?.id ?? fileId(this.path);
    this.pf.conditionals?.push({
      symbolId,
      kind,
      line,
      condition,
      arms: arms.map((a, i) => ({ id: `${symbolId}@${line}:${i}`, ...a })),
    });
  }

  /** if / else-if / else chain, emitted once at the head of the chain. */
  private conditionalChain(node: ts.IfStatement, scope: Scope): void {
    if (ts.isIfStatement(node.parent) && node.parent.elseStatement === node) return; // an else-if: part of the parent's chain
    // `if (require.main === module)` is the script entry guard, not a decision (as `__name__ == "__main__"` in Python)
    if (/^(require\.main\s*===?\s*module|module\s*===?\s*require\.main|import\.meta\.main)$/.test(this.textOf(node.expression, 120))) return;
    const arms: Omit<ParsedConditionalArm, 'id'>[] = [];
    let cur: ts.IfStatement | undefined = node;
    while (cur) {
      arms.push({ label: this.textOf(cur.expression, 120), ...this.stmtRange(cur.thenStatement), exits: this.exitOf(cur.thenStatement) });
      const els: ts.Statement | undefined = cur.elseStatement;
      if (els && ts.isIfStatement(els)) cur = els;
      else {
        if (els) arms.push({ label: 'else', ...this.stmtRange(els), exits: this.exitOf(els) });
        cur = undefined;
      }
    }
    this.pushConditional(scope, 'if', this.lineOf(node), this.textOf(node.expression, 120), arms);
  }

  private onSwitch(node: ts.SwitchStatement, scope: Scope): void {
    this.patterns.manualSwitchRoutes(node, scope);
    const arms: Omit<ParsedConditionalArm, 'id'>[] = [];
    let pending: string[] = []; // empty cases fall through into the next non-empty one
    for (const clause of node.caseBlock.clauses) {
      const label = ts.isCaseClause(clause) ? `case ${this.textOf(clause.expression, 80)}` : 'default';
      if (!clause.statements.length) {
        pending.push(label);
        continue;
      }
      const stmts = clause.statements;
      arms.push({
        label: [...pending, label].join(', '),
        startLine: this.lineOf(stmts[0]),
        endLine: this.endLineOf(stmts[stmts.length - 1]),
        exits: this.exitOf(stmts[stmts.length - 1], true),
      });
      pending = [];
    }
    if (pending.length) {
      // trailing empty cases (`case 'x': default:` with no body) still name a path that does nothing
      const line = this.endLineOf(node.caseBlock);
      arms.push({ label: pending.join(', '), startLine: line, endLine: line, exits: null });
    }
    this.pushConditional(scope, 'switch', this.lineOf(node), this.textOf(node.expression, 120), arms);
  }

  private onTernary(node: ts.ConditionalExpression, scope: Scope): void {
    this.patterns.manualChoice(node, scope);
    if (!hasCall(node.whenTrue) && !hasCall(node.whenFalse)) return; // value selection only
    this.pushConditional(scope, 'ternary', this.lineOf(node), this.textOf(node.condition, 120), [
      { label: 'then', startLine: this.lineOf(node.whenTrue), endLine: this.endLineOf(node.whenTrue), exits: null },
      { label: 'else', startLine: this.lineOf(node.whenFalse), endLine: this.endLineOf(node.whenFalse), exits: null },
    ]);
  }

  /** `a && b()`, `a || b()`, `a ?? b()`: the right side only runs on one outcome of the left. */
  private onLogical(node: ts.BinaryExpression, scope: Scope): void {
    if (!hasCall(node.right)) return;
    const op = node.operatorToken.kind;
    const label = op === ts.SyntaxKind.AmpersandAmpersandToken ? 'then' : op === ts.SyntaxKind.BarBarToken ? 'else' : 'when null/undefined';
    this.pushConditional(scope, 'logical', this.lineOf(node), this.textOf(node.left, 120), [
      { label, startLine: this.lineOf(node.right), endLine: this.endLineOf(node.right), exits: null },
    ]);
  }

  private onIf(node: ts.IfStatement, scope: Scope): void {
    this.conditionalChain(node, scope);
    if (!scope.inFunction && asksWhetherStarted(node.expression)) this.runsWhenStarted = true;
    if (!scope.inFunction) return;
    this.patterns.manualRoute(node, scope);
    const then = node.thenStatement;
    const stmts = ts.isBlock(then) ? [...then.statements] : [then];
    const isExitCall = (s: ts.Statement) => this.isExitCall(s);
    const exit = [...stmts].reverse().find((s) => ts.isReturnStatement(s) || ts.isThrowStatement(s) || ts.isContinueStatement(s) || ts.isBreakStatement(s) || isExitCall(s));
    if (!exit) return;
    let outcome: 'return' | 'throw' | 'continue' | 'other' = 'return';
    let outcomeText: string | undefined;
    if (isExitCall(exit)) {
      outcome = 'other';
      outcomeText = this.textOf(exit, 100);
    } else if (ts.isReturnStatement(exit)) {
      outcomeText = exit.expression ? `return ${this.textOf(exit.expression, 100)}` : 'return';
      // `return res.status(400)...` is the typical guard; if the return is preceded by a response call, show it
      if (!exit.expression && stmts.length > 1) outcomeText = `${this.textOf(stmts[stmts.length - 2], 90)}; return`;
    } else if (ts.isThrowStatement(exit)) {
      outcome = 'throw';
      outcomeText = `throw ${this.textOf(exit.expression, 100)}`;
    } else {
      outcome = 'continue';
      outcomeText = ts.isBreakStatement(exit) ? 'break' : 'continue';
    }
    // prefer the status set by the exit statement itself, then anything earlier in the block
    const statusCode = this.patterns.findStatusCode(exit) ?? this.patterns.findStatusCode(then);
    this.pf.branches.push({
      symbolId: scope.sym?.id ?? fileId(this.path),
      condition: this.textOf(node.expression, 120),
      line: this.lineOf(node),
      outcome,
      ...(outcomeText ? { outcomeText } : {}),
      ...(statusCode !== null ? { statusCode } : {}),
    });
  }

  private onTry(node: ts.TryStatement, scope: Scope): void {
    const sid = scope.sym?.id ?? fileId(this.path);
    const cc = node.catchClause;
    let finallyRange: { startLine: number; endLine: number } | null = null;
    if (node.finallyBlock) {
      // the `finally` keyword itself (the block's `{` may sit on a later line)
      const kw = this.text.lastIndexOf('finally', node.finallyBlock.getStart(this.sf));
      const start = kw >= 0 && kw > node.tryBlock.getEnd() ? this.sf.getLineAndCharacterOfPosition(kw).line + 1 : this.lineOf(node.finallyBlock);
      finallyRange = { startLine: start, endLine: this.endLineOf(node.finallyBlock) };
    }
    this.pf.tryRegions?.push({
      symbolId: sid,
      tryStart: this.lineOf(node),
      tryEnd: this.endLineOf(node.tryBlock),
      catches: cc
        ? [
            {
              startLine: this.lineOf(cc),
              endLine: this.endLineOf(cc.block),
              param: cc.variableDeclaration ? collapse(cc.variableDeclaration.name.getText(this.sf), 60) : null,
              // JS/TS catch clauses are untyped (`catch (e: unknown)` at most): no exception types
              types: [],
            },
          ]
        : [],
      finally: finallyRange,
    });
    if (node.catchClause) {
      const v = node.catchClause.variableDeclaration ? ` (${node.catchClause.variableDeclaration.name.getText(this.sf)})` : '';
      const first = node.catchClause.block.statements[0];
      const body = first ? ` { ${this.textOf(first, 80)} }` : ' { }';
      this.pf.errorHandling.push({ symbolId: sid, kind: 'try-catch', line: this.lineOf(node), text: collapse(`try/catch${v}${body}`, 120) });
    }
    if (node.finallyBlock) {
      const first = node.finallyBlock.statements[0];
      this.pf.errorHandling.push({ symbolId: sid, kind: 'finally', line: this.lineOf(node.finallyBlock), text: collapse(`finally { ${first ? this.textOf(first, 80) : ''} }`, 120) });
    }
  }

  private onThrow(node: ts.ThrowStatement, scope: Scope): void {
    this.pf.errorHandling.push({
      symbolId: scope.sym?.id ?? fileId(this.path),
      kind: 'throw',
      line: this.lineOf(node),
      text: collapse(`throw ${node.expression.getText(this.sf)}`, 120),
    });
  }

  private onAssignment(node: ts.BinaryExpression, scope: Scope): void {
    const left = exprPath(node.left);
    const right = unwrap(node.right);
    // this.repo = new Repo() / this.repo = repo (typed constructor param)
    const m = /^this\.([\w$]+)$/.exec(left);
    if (m && scope.cls) {
      this.setFieldValue(scope.cls, m[1], right);
      const fields = this.classFieldsFor(scope.cls);
      const t = initType(right) ?? (ts.isIdentifier(right) ? this.instancesFor(scope.sym).get(right.text) : undefined);
      if (t) fields.set(m[1], t);
      else if (ts.isIdentifier(right) && scope.paramTypes.has(right.text)) fields.set(m[1], scope.paramTypes.get(right.text) as string);
    }
    // `client = ref ? new Client(a) : new Client(b)`, also for a module variable that is set inside a function
    const created = ts.isIdentifier(node.left) ? initType(right) : null;
    if (created && !/^(Array|Object)$/.test(created)) this.instancesFor(scope.inFunction && !this.link.moduleVars.has(left) ? scope.sym : null).set(left, created);
    this.patterns.onAssignment(node, left, right, scope);
  }

  private detectMain(): void {
    const base = basename(this.path).replace(/\.[^.]+$/, '');
    if (this.text.startsWith('#!')) {
      this.pf.isMainModule = true;
      this.pf.cliCommands.unshift({ name: base, framework: 'bin', handlerSymbolId: null, line: 1 });
    }
    if (this.runsWhenStarted || this.patterns.listensAtModuleLevel()) this.pf.isMainModule = true;
  }
}

/** `if (require.main === module)`, `if (import.meta.main)`, `if (import.meta.url === pathToFileURL(process.argv[1]).href)` */
function asksWhetherStarted(test: ts.Expression): boolean {
  const names = new Set<string>();
  const visit = (n: ts.Node): void => {
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) names.add(exprPath(n).replace('[…]', ''));
    ts.forEachChild(n, visit);
  };
  visit(test);
  return names.has('require.main') || names.has('import.meta.main') || (names.has('process.argv') && (names.has('import.meta.url') || names.has('import.meta.filename')));
}

/** Expressions a function returns itself, not those of functions inside it. */
function returnedExpressions(fn: ts.FunctionLikeDeclaration): ts.Expression[] {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const out: ts.Expression[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isReturnStatement(n)) {
      if (n.expression) out.push(n.expression);
    } else if (!ts.isFunctionLike(n) && !ts.isClassLike(n)) ts.forEachChild(n, visit);
  };
  visit(fn.body);
  return out;
}

/** the value a name was given directly in the body of a function */
function declaredIn(fn: ts.FunctionLikeDeclaration, name: string): ts.Expression | undefined {
  if (!fn.body || !ts.isBlock(fn.body)) return undefined;
  for (const s of fn.body.statements) {
    if (!ts.isVariableStatement(s)) continue;
    for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name) return d.initializer;
  }
  return undefined;
}

/** Names in an argument that may stand for functions: `save`, `this.save`, `{ onDone: finish }`. */
function functionNames(arg: ts.Expression, index: number): NonNullable<CallMeta['references']> {
  const u = unwrap(arg);
  if (ts.isIdentifier(u) || ts.isPropertyAccessExpression(u)) return [{ index, name: null, expr: exprPath(u) }];
  if (!ts.isObjectLiteralExpression(u)) return [];
  return u.properties.flatMap((p) => {
    const value = ts.isPropertyAssignment(p) ? unwrap(p.initializer) : ts.isShorthandPropertyAssignment(p) ? p.name : undefined;
    const name = p.name ? propName(p.name) : null;
    return value && name && (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value)) ? [{ index, name, expr: exprPath(value) }] : [];
  });
}

/** Parse one JS/TS file. Never throws: syntax problems are reported via parseError. */
export function extractJs(path: string, content: string, ctx: ResolverContext, opts: JsExtractOptions): ParseUnit & { truncated: boolean } {
  const x = new JsExtractor(path, content, ctx, opts);
  const unit = x.run();
  return { ...unit, truncated: x.truncated };
}

/** Embedded CREATE TABLE in SQL strings -> extra.tables of the file. */
export function addEmbeddedTables(x: JsExtractor, sql: string, line: number): void {
  if (!/CREATE\s+(?:TEMP\w*\s+)?TABLE/i.test(sql)) return;
  for (const t of parseSqlTables(sql, line)) if (!x.tables.some((e) => e.name === t.name)) x.tables.push(t);
}
