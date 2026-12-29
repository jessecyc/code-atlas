/**
 * Reads the facts of one JavaScript or TypeScript file with the TypeScript parser. Text only: nothing is resolved,
 * imported or run here. Scripts inside an HTML page are read in place, so every line number is the page's own.
 */
import ts from 'typescript';
import { looksLikeSql } from '../../parsers/sql.js';
import { hasModifier, literalText, objProp, propName, unwrap } from '../../parsers/tsUtil.js';
import { ANY_FOLDER, emptyFactsIr, MODEL_NAME, WEB_ADDRESS, type DeviceUse, type Expr, type FactsIr, type FileOpKind, type FunctionIr, type ImportIr, type ModuleIr } from './ir.js';
import { tableOfCall, tableOfClass } from './js-tables.js';
import { isEnvObject, Lowering, optionOf } from './lower.js';

const FS_MODULE = /^(node:)?fs(\/promises)?$|^fs-extra$|^graceful-fs$/;
const CHILD_PROCESS = /^(node:)?child_process$|^execa$|^cross-spawn$/;
const HTTP_MODULE = /^(node:)?https?$/;
const SQLITE_MODULE = /^better-sqlite3$|^node:sqlite$|^bun:sqlite$|^sqlite3$/;

const FILE_OPS: Record<string, FileOpKind> = {
  readFile: 'read', readFileSync: 'read', createReadStream: 'read', readJson: 'read', readJSON: 'read', readJsonSync: 'read',
  writeFile: 'write', writeFileSync: 'write', appendFile: 'write', appendFileSync: 'write', createWriteStream: 'write',
  outputFile: 'write', writeJson: 'write', writeJSON: 'write', outputJson: 'write', writeJsonSync: 'write',
  unlink: 'delete', unlinkSync: 'delete', rm: 'delete', rmSync: 'delete', rmdir: 'delete', rmdirSync: 'delete', remove: 'delete',
};
const COPY = /^(copyFile|copyFileSync|cp|cpSync|copy)$/;
const MOVE = /^(rename|renameSync|move)$/;
const START_PROGRAM = /^(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork|execa)$/;
const RUN_SQL = /^(prepare|exec|execute|query|run|all|get|raw|unsafe|queryRaw|executeRaw)$/;
const AI_CALL =
  /(^|\.)(messages|responses|completions|embeddings|images|speech|transcriptions)\.(create|stream|parse|countTokens|generate|edit)$|(^|\.)generateContent(Stream)?$|^(generateText|streamText|generateObject|streamObject)$|^ollama\.(chat|generate|embed)$/;
const PROMPT_NAME = /^(SYSTEM|PROMPT|INSTRUCTIONS)(_[A-Z0-9]+)*$|_(SYSTEM|PROMPT|INSTRUCTIONS)$/;
const PROMPT_MIN_CHARS = 40;
const DEFAULT_PARAM = /^(fallback|def|default\w*|dflt|otherwise|d)$/i;
const CLEANS_HTML = /sanitiz|purify|escape/i;

type FunctionNode = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration | ts.ConstructorDeclaration | ts.AccessorDeclaration;
/** where a called function comes from: the module and its exported name */
type Owner = { from: string; name: string | null };

const isFunctionNode = (n: ts.Node): n is FunctionNode => ts.isFunctionLike(n) && 'body' in n && !!n.body;

export function readJavaScript(path: string, text: string): ModuleIr {
  const kind = /\.[cm]?ts$/.test(path) ? ts.ScriptKind.TS : /\.tsx$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.JSX;
  return new JavaScriptReader(path, ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind)).read();
}

/** The scripts written inside a page, with everything else blanked so lines stay where they are; null when there are none. */
export function inlineScripts(html: string): string | null {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  let out = '';
  let at = 0;
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(m[1])?.[1];
    if (/\bsrc\s*=/i.test(m[1]) || (type && !/^(module|text\/javascript|application\/javascript|text\/babel)$/i.test(type))) continue;
    const start = m.index + m[0].indexOf('>') + 1;
    out += blank(html.slice(at, start)) + m[2];
    at = start + m[2].length;
  }
  return out.trim() ? out + blank(html.slice(at)) : null;
}

class JavaScriptReader {
  private readonly m: ModuleIr;
  private readonly facts: FactsIr = emptyFactsIr();
  private readonly lowering: Lowering;
  /** functions and blocks with names of their own -> index in ModuleIr.functions */
  private readonly scopes = new Map<ts.Node, number>();

  constructor(
    path: string,
    private readonly file: ts.SourceFile,
  ) {
    this.m = { path, language: 'js', error: null, imports: record(), exportsFrom: [], constants: record(), fields: record(), functions: [], calls: [], facts: this.facts };
    this.lowering = new Lowering((name) => this.importOf(name));
  }

  read(): ModuleIr {
    this.declare(this.file, null, null);
    this.visit(this.file, null);
    this.m.calls = this.m.calls.filter((c) => this.mayBeLocal(c.f));
    return this.m;
  }

  // ------------------------------------------------------------------------------------------------------------
  // names: imports, constants, functions and what is given to them
  // ------------------------------------------------------------------------------------------------------------

  private importOf(name: string): ImportIr | undefined {
    return Object.hasOwn(this.m.imports, name) ? this.m.imports[name] : undefined;
  }

  /** First pass: every name must be known before the expressions that use it are read. */
  private declare(n: ts.Node, scope: number | null, cls: string | null): void {
    if (ts.isImportDeclaration(n)) return this.declareImport(n);
    if (ts.isExportDeclaration(n)) return this.declareReexport(n);
    if (ts.isVariableDeclaration(n)) this.declareRequire(n);
    if ((ts.isVariableDeclaration(n) || ts.isParameter(n)) && ts.isIdentifier(n.name) && n.initializer && standsForEnv(n.initializer)) this.lowering.envNames.add(n.name.text);
    let inner = scope;
    const block = declaresInBlock(n);
    if (isFunctionNode(n) || block) {
      inner = this.m.functions.length;
      this.scopes.set(n, inner);
      const own = { parent: scope, params: [], locals: record<Expr[]>(), returns: [] };
      const of = block ? null : objectAround(n);
      this.m.functions.push(block ? { name: '', cls: null, block: true, ...own } : { name: functionName(n as FunctionNode), cls: ts.isClassLike(n.parent) ? cls : null, ...(of ? { of } : {}), ...own });
    }
    const innerClass = ts.isClassLike(n) ? (n.name?.text ?? null) : cls;
    ts.forEachChild(n, (c) => this.declare(c, inner, innerClass));
  }

  private declareImport(n: ts.ImportDeclaration): void {
    const from = literalText(n.moduleSpecifier);
    const clause = n.importClause;
    if (from === null || !clause) return;
    if (clause.name) this.m.imports[clause.name.text] = { from, name: 'default' };
    const named = clause.namedBindings;
    if (named && ts.isNamespaceImport(named)) this.m.imports[named.name.text] = { from, name: null };
    if (named && ts.isNamedImports(named)) for (const e of named.elements) this.m.imports[e.name.text] = { from, name: (e.propertyName ?? e.name).text };
  }

  /** export { x } from './y.js' · export * from './y.js' */
  private declareReexport(n: ts.ExportDeclaration): void {
    const from = literalText(n.moduleSpecifier);
    if (from === null) return;
    if (!n.exportClause) this.m.exportsFrom.push({ from });
    else if (ts.isNamedExports(n.exportClause)) for (const e of n.exportClause.elements) this.m.imports[e.name.text] ??= { from, name: (e.propertyName ?? e.name).text };
  }

  /** const fs = require('fs') · const { join } = require('path') · const x = await import('./x.js') */
  private declareRequire(n: ts.VariableDeclaration): void {
    const call = n.initializer && unwrap(n.initializer);
    if (!call || !ts.isCallExpression(call) || (call.expression.getText() !== 'require' && call.expression.kind !== ts.SyntaxKind.ImportKeyword)) return;
    const from = literalText(call.arguments[0]) ?? endOfPath(call.arguments[0]);
    if (from === null) return;
    if (ts.isIdentifier(n.name)) this.m.imports[n.name.text] = { from, name: null };
    else if (ts.isObjectBindingPattern(n.name)) {
      for (const e of n.name.elements) if (ts.isIdentifier(e.name)) this.m.imports[e.name.text] = { from, name: propName(e.propertyName) ?? e.name.text };
    }
  }

  /** Second pass: values and facts. `scope` is the function the node is written in. */
  private visit(n: ts.Node, scope: number | null): void {
    const inner = this.scopes.get(n);
    if (inner !== undefined && isFunctionNode(n)) this.readFunction(n, this.m.functions[inner]);
    this.readNames(n, scope);
    this.readNode(n, scope);
    this.readText(n);
    ts.forEachChild(n, (c) => this.visit(c, inner ?? scope));
  }

  private readFunction(n: FunctionNode, fn: FunctionIr): void {
    n.parameters.forEach((p, i) => {
      const name = ts.isIdentifier(p.name) ? p.name.text : `#${i}`;
      fn.params.push({ name, default: p.initializer ? this.lowering.lower(p.initializer) : null });
      if (ts.isObjectBindingPattern(p.name)) this.readPattern(p.name, { k: 'name', n: name }, fn.locals);
    });
    if (n.body && !ts.isBlock(n.body)) fn.returns.push(this.lowering.lower(n.body));
  }

  /** `const { port = 3000 } = options`: port is options.port, or 3000 */
  private readPattern(pattern: ts.ObjectBindingPattern, of: Expr, into: Record<string, Expr[]>): void {
    for (const e of pattern.elements) {
      if (!ts.isIdentifier(e.name) || e.dotDotDotToken) continue;
      const from: Expr = { k: 'get', of, n: propName(e.propertyName) ?? e.name.text };
      add(into, e.name.text, e.initializer ? { k: 'or', of: [from, this.lowering.lower(e.initializer)] } : from);
    }
  }

  private namesAt(scope: number | null): Record<string, Expr[]> {
    return scope === null ? this.m.constants : this.m.functions[scope].locals;
  }

  private readNames(n: ts.Node, scope: number | null): void {
    if (ts.isVariableDeclaration(n)) this.readVariable(n, scope);
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) this.readAssignment(n, scope);
    else if (ts.isReturnStatement(n) && n.expression) this.functionAt(scope)?.returns.push(this.lowering.lower(n.expression));
    else if (ts.isPropertyDeclaration(n) && n.initializer && ts.isClassLike(n.parent) && n.parent.name) this.addField(n.parent.name.text, propName(n.name), n.initializer, scope);
    else if (ts.isExportAssignment(n)) add(this.m.constants, 'default', this.lowering.lower(n.expression));
    else if (ts.isFunctionDeclaration(n) && n.name && hasModifier(n, ts.SyntaxKind.DefaultKeyword)) add(this.m.constants, 'default', { k: 'name', n: n.name.text });
  }

  private functionAt(scope: number | null): FunctionIr | null {
    let s = scope;
    while (s !== null && this.m.functions[s].block) s = this.m.functions[s].parent;
    return s === null ? null : this.m.functions[s];
  }

  private readVariable(n: ts.VariableDeclaration, scope: number | null): void {
    if (n.initializer && isEnvObject(n.initializer)) return;
    const given = this.valueOfVariable(n);
    if (ts.isIdentifier(n.name)) add(this.namesAt(scope), n.name.text, given);
    else if (ts.isObjectBindingPattern(n.name) && given) this.readPattern(n.name, given, this.namesAt(scope));
    // const [command, args] = windows ? ['cmd', [url]] : ['open', [url]]
    else if (ts.isArrayBindingPattern(n.name) && given) {
      n.name.elements.forEach((e, i) => {
        if (ts.isBindingElement(e) && ts.isIdentifier(e.name) && !e.dotDotDotToken) add(this.namesAt(scope), e.name.text, { k: 'get', of: given, n: String(i) });
      });
    }
  }

  private valueOfVariable(n: ts.VariableDeclaration): Expr | null {
    if (n.initializer) return isFunctionNode(unwrap(n.initializer)) ? null : this.lowering.lower(n.initializer);
    const loop = n.parent.parent;
    return loop && ts.isForOfStatement(loop) ? { k: 'each', of: this.lowering.lower(loop.expression) } : null;
  }

  private readAssignment(n: ts.BinaryExpression, scope: number | null): void {
    const to = unwrap(n.left);
    if (ts.isIdentifier(to)) {
      for (let s = scope; ; s = this.m.functions[s].parent) {
        const names = this.namesAt(s);
        if (Object.hasOwn(names, to.text)) return add(names, to.text, this.lowering.lower(n.right));
        if (s === null) return;
      }
    }
    const exported = /^(?:module\.)?exports\.(\w+)$|^(module\.exports)$/.exec(to.getText());
    if (exported && scope === null) add(this.m.constants, exported[1] ?? exported[2], this.lowering.lower(n.right));
    if (!ts.isPropertyAccessExpression(to) || to.expression.kind !== ts.SyntaxKind.ThisKeyword) return;
    const cls = this.functionAt(scope)?.cls;
    if (cls) this.addField(cls, to.name.text, n.right, scope);
  }

  private addField(cls: string, field: string | null, value: ts.Expression, scope: number | null): void {
    if (field === null || isFunctionNode(unwrap(value))) return;
    if (!Object.hasOwn(this.m.fields, cls)) this.m.fields[cls] = record();
    const fields = this.m.fields[cls];
    if (!Object.hasOwn(fields, field)) fields[field] = [];
    fields[field].push({ v: this.lowering.lower(value), scope });
  }

  /** only calls that may lead to a function of this project are worth keeping */
  private mayBeLocal(f: Expr): boolean {
    if (f.k === 'name') return !!this.importOf(f.n) || this.m.functions.some((x) => x.name === f.n || x.cls === f.n);
    if (f.k !== 'get' || f.of.k !== 'name') return false;
    return f.of.n === 'this' || !!this.importOf(f.of.n);
  }

  // ------------------------------------------------------------------------------------------------------------
  // facts
  // ------------------------------------------------------------------------------------------------------------

  private line(n: ts.Node): number {
    return this.file.getLineAndCharacterOfPosition(n.getStart(this.file)).line + 1;
  }

  private at(n: ts.Node, scope: number | null): { line: number; scope: number | null } {
    return { line: this.line(n), scope };
  }

  private readNode(n: ts.Node, scope: number | null): void {
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) this.readSetting(n, scope);
    else if (ts.isCallExpression(n)) this.readCall(n, scope);
    else if (ts.isNewExpression(n)) this.readNew(n, scope);
    else if (ts.isVariableDeclaration(n)) this.readDeclaration(n, scope);
    else if (ts.isBinaryExpression(n)) this.readBinary(n, scope);
    else if (ts.isExportAssignment(n)) this.readDefaultExport(n);
    else if (ts.isClassDeclaration(n)) this.table(tableOfClass(n), n);
    else if (ts.isTaggedTemplateExpression(n) && /(^|\.)(sql|query|raw)$/i.test(n.tag.getText())) this.readSql(n.template, true);
    else if (ts.isPropertyAssignment(n) && propName(n.name) === 'rejectUnauthorized' && n.initializer.kind === ts.SyntaxKind.FalseKeyword) this.risk('no-certificate-check', n);
    else if (ts.isJsxAttribute(n) && n.name.getText() === 'dangerouslySetInnerHTML' && !CLEANS_HTML.test(enclosingText(n))) this.risk('raw-html', n);
  }

  private risk(kind: FactsIr['risks'][number]['kind'], n: ts.Node): void {
    this.facts.risks.push({ kind, line: this.line(n) });
  }

  private readSetting(n: ts.PropertyAccessExpression | ts.ElementAccessExpression, scope: number | null): void {
    const name = this.lowering.settingName(n);
    if (name === undefined) return this.readWorkerSetting(n, scope);
    if (name === null) return this.readNamedByParameter(n as ts.ElementAccessExpression, scope);
    if (!isWritten(n)) this.facts.settings.push({ name, aliases: [], ...this.at(n, scope), how: 'read', ...this.missing(n, name) });
    else if (ts.isBinaryExpression(n.parent)) this.facts.settingWrites.push({ name, line: this.line(n) });
  }

  /** process.env[name]: a helper when `name` is a parameter of the function, otherwise a setting we cannot name */
  private readNamedByParameter(n: ts.ElementAccessExpression, scope: number | null): void {
    if (isWritten(n)) return;
    const arg = unwrap(n.argumentExpression);
    const fn = enclosingFunction(n);
    const nameParam = fn && ts.isIdentifier(arg) ? parameterIndex(fn, (p) => p === arg.text) : -1;
    if (!fn || nameParam < 0) {
      this.facts.settings.push({ name: null, aliases: [], ...this.at(n, scope), how: 'read', missing: null, missingText: null });
      return;
    }
    const defaultParam = parameterIndex(fn, (p) => DEFAULT_PARAM.test(p));
    this.facts.settingHelpers.push({ fn: this.scopes.get(fn)!, nameParam, defaultParam: defaultParam < 0 ? null : defaultParam });
  }

  private readWorkerSetting(n: ts.Node, scope: number | null): void {
    if (!ts.isPropertyAccessExpression(n) || !ts.isIdentifier(n.expression) || n.expression.text !== 'env' || !/^[A-Z][A-Z0-9_]+$/.test(n.name.text)) return;
    if (!this.isParameter('env', scope) || isWritten(n)) return;
    this.facts.workerSettings.push({ name: n.name.text, ...this.at(n, scope), ...this.missing(n, n.name.text) });
  }

  private isParameter(name: string, scope: number | null): boolean {
    for (let s = scope; s !== null; s = this.m.functions[s].parent) {
      const fn = this.m.functions[s];
      if (fn.params.some((p) => p.name === name)) return true;
      if (Object.hasOwn(fn.locals, name)) return fn.locals[name].some((v) => v.k === 'get');
    }
    return false;
  }

  /** What the code uses when the setting is not there, read from the expression around it. */
  private missing(n: ts.Expression, name: string): { missing: Expr | null; missingText: string | null } {
    let at: ts.Node = n;
    for (let p = at.parent; p; at = p, p = p.parent) {
      if (ts.isBinaryExpression(p) && isFallbackOperator(p.operatorToken.kind)) {
        if (p.left !== at) continue; // a fallback itself: what follows it stands one level up
        const found = this.fallback(p.right);
        // Boolean(process.env.KEY || saved()) asks whether there is one; no value stands in for the setting
        return isOnlyTested(p) && found.missing.k !== 'setting' && !firstIsSetting(found.missing) ? { missing: null, missingText: null } : found;
      }
      if (ts.isConditionalExpression(p)) {
        if (p.whenTrue === at && p.condition.getText().includes(name)) return this.fallback(p.whenFalse);
        break;
      }
      if (!keepsValue(p, at)) break;
    }
    return { missing: null, missingText: null };
  }

  private fallback(e: ts.Expression): { missing: Expr; missingText: string | null } {
    return { missing: this.lowering.lower(e), missingText: isPlainValue(e) ? e.getText().replace(/\s+/g, ' ') : null };
  }

  private readDeclaration(n: ts.VariableDeclaration, scope: number | null): void {
    if (!n.initializer) return;
    if (isEnvObject(n.initializer) && ts.isObjectBindingPattern(n.name)) {
      for (const e of n.name.elements) {
        const name = propName(e.propertyName) ?? (ts.isIdentifier(e.name) ? e.name.text : null);
        if (name === null || e.dotDotDotToken) continue;
        this.facts.settings.push({ name, aliases: [], ...this.at(e, scope), how: 'read', ...(e.initializer ? this.fallback(e.initializer) : { missing: null, missingText: null }) });
      }
    }
    if (ts.isIdentifier(n.name) && PROMPT_NAME.test(n.name.text) && textLength(n.initializer) >= PROMPT_MIN_CHARS) this.facts.prompts.push({ name: n.name.text, line: this.line(n) });
  }

  private readBinary(n: ts.BinaryExpression, scope: number | null): void {
    if (n.operatorToken.kind === ts.SyntaxKind.InKeyword && this.lowering.isEnv(n.right)) {
      const name = literalText(n.left);
      if (name) this.facts.settings.push({ name, aliases: [], ...this.at(n, scope), how: 'checked', missing: null, missingText: null });
    }
    const setsHtml = n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && /^(innerHTML|outerHTML)$/.test(n.left.name.text);
    if (setsHtml && literalText(n.right) === null && !CLEANS_HTML.test(enclosingText(n))) this.risk('raw-html', n);
  }

  /** export default { fetch(request, env) {...} }: a worker that answers every request itself */
  private readDefaultExport(n: ts.ExportAssignment): void {
    if (objProp(n.expression, 'fetch')) this.facts.ownServers.push({ line: this.line(n) });
  }

  private readCall(n: ts.CallExpression, scope: number | null): void {
    const callee = unwrap(n.expression);
    const name = callee.getText().replace(/\?\./g, '.');
    const last = ts.isPropertyAccessExpression(callee) ? callee.name.text : name;
    const f = this.lowering.lower(callee);
    if (f.k === 'name' || f.k === 'get') {
      this.m.calls.push({ f, a: n.arguments.map((a) => this.lowering.lower(ts.isSpreadElement(a) ? undefined : a)), ...this.at(n, scope) });
    }
    const owner = this.ownerOf(callee);
    if (owner && FS_MODULE.test(owner.from)) this.readFileOp(n, owner.name ?? last, scope);
    else if (owner && CHILD_PROCESS.test(owner.from)) this.readProgram(n, owner.name && owner.name !== 'default' ? owner.name : last, scope);
    else if (name === 'process.loadEnvFile' && n.arguments[0]) this.facts.files.push({ op: 'read', place: this.lowering.lower(n.arguments[0]), ...this.at(n, scope) });
    this.readRequest(n, name, owner, scope);
    this.readDevice(n, name);
    if (owner?.from === 'open' && n.arguments[0]) this.facts.opens.push({ url: this.lowering.lower(n.arguments[0]), ...this.at(n, scope) });
    this.readBrowserStorage(n, name, scope);
    this.readListen(n, name, owner, scope);
    this.table(tableOfCall(n, (x) => this.importOf(x)?.from), n);
    if (AI_CALL.test(name)) this.readAiCall(n, name, scope);
    if (RUN_SQL.test(last) && n.arguments[0]) this.readSql(n.arguments[0], true);
    if (name === 'eval') this.risk('run-text', n);
  }

  private table(found: Omit<FactsIr['tables'][number], 'line'> | null, n: ts.Node): void {
    if (found) this.facts.tables.push({ ...found, line: this.line(n) });
  }

  /** `fs.readFile`, `fs.promises.readFile`, or an imported `readFile` */
  private ownerOf(callee: ts.Expression): Owner | null {
    if (ts.isIdentifier(callee)) {
      const i = this.importOf(callee.text);
      return i ? { from: i.from, name: i.name } : null;
    }
    if (!ts.isPropertyAccessExpression(callee)) return null;
    let base: ts.Expression = unwrap(callee.expression);
    if (ts.isPropertyAccessExpression(base) && base.name.text === 'promises') base = unwrap(base.expression);
    const i = ts.isIdentifier(base) ? this.importOf(base.text) : undefined;
    return i ? { from: i.from, name: callee.name.text } : null;
  }

  private readFileOp(n: ts.CallExpression, fn: string, scope: number | null): void {
    const [first, second] = n.arguments;
    if (!first) return;
    const push = (op: FileOpKind, place: ts.Expression, moved = false) => this.facts.files.push({ op, place: this.lowering.lower(place), ...this.at(n, scope), ...(moved ? { moved } : {}) });
    if (Object.hasOwn(FILE_OPS, fn)) push(FILE_OPS[fn], first);
    else if (fn === 'open' || fn === 'openSync') push(/[wa+]/.test(literalText(second) ?? '') ? 'write' : 'read', first);
    else if (COPY.test(fn) && second) {
      push('read', first);
      push('write', second);
    } else if (MOVE.test(fn) && second) push('write', second, true);
  }

  private readProgram(n: ts.CallExpression, fn: string, scope: number | null): void {
    const first = n.arguments[0];
    if (!START_PROGRAM.test(fn) || !first) return;
    const shellOption = optionOf(n, 'shell');
    const shell = fn === 'exec' || fn === 'execSync' || (!!shellOption && shellOption.kind !== ts.SyntaxKind.FalseKeyword);
    const args = n.arguments[1] && ts.isArrayLiteralExpression(unwrap(n.arguments[1])) ? { args: this.lowering.lower(n.arguments[1]) } : {};
    this.facts.programs.push({ program: fn === 'fork' ? { k: 'lit', v: 'node' } : this.lowering.lower(first), ...args, shell, ...this.at(n, scope) });
  }

  private readRequest(n: ts.CallExpression, name: string, owner: Owner | null, scope: number | null): void {
    const viaNode = !!owner && HTTP_MODULE.test(owner.from) && /^(get|request)$/.test(owner.name ?? '');
    const viaLibrary = /^(axios|ky|got|superagent|needle)(\.(get|post|put|patch|delete|head|request))?$/.test(name);
    const viaFetch = /^(globalThis\.|window\.)?fetch$|^undici\.(request|fetch)$/.test(name);
    if (!viaFetch && !viaNode && !viaLibrary) return;
    const options = n.arguments.slice(1).map((a) => unwrap(a));
    // options built elsewhere may hold a time limit, so only a call whose options are all visible counts as having none
    const hidden = options.some((o) => ts.isIdentifier(o) || (ts.isObjectLiteralExpression(o) && o.properties.some(ts.isSpreadAssignment)));
    // ky stops by itself after ten seconds
    const timeLimit = hidden || viaNode || name.startsWith('ky') || /\b(signal|timeout)\b/i.test(n.getText());
    const first = n.arguments[0];
    const inOptions = first && ts.isObjectLiteralExpression(unwrap(first));
    const url = inOptions ? (objProp(first, 'url') ?? undefined) : first;
    // http.get({ host, path }) names only the host
    const host = inOptions && !url ? (objProp(first, 'hostname') ?? objProp(first, 'host')) : undefined;
    this.facts.requests.push({ url: host ? { k: 'text', of: [{ k: 'lit', v: 'http://' }, this.lowering.lower(host)] } : this.lowering.lower(url), timeLimit, sends: true, ...(viaFetch ? { nodeFetch: true } : {}), ...this.at(n, scope) });
  }

  /** what the page asks the browser for: the microphone, the camera, the screen, the place, notifications */
  private readDevice(n: ts.CallExpression, name: string): void {
    const add = (what: DeviceUse) => this.facts.devices.push({ what, line: this.line(n) });
    const last = name.slice(name.lastIndexOf('.') + 1);
    if (last === 'getDisplayMedia') add('screen');
    else if (last === 'getUserMedia') {
      const wants = (what: string) => {
        const e = optionOf(n, what);
        return e !== null && e.kind !== ts.SyntaxKind.FalseKeyword;
      };
      const [sound, picture] = [wants('audio'), wants('video')];
      if (sound) add('microphone');
      if (picture) add('camera');
      if (!sound && !picture) add('capture');
    } else if (/(^|\.)geolocation\.(getCurrentPosition|watchPosition)$/.test(name)) add('location');
    else if (/^(window\.|globalThis\.)?Notification\.requestPermission$/.test(name)) add('notifications');
  }

  /** `new SpeechRecognition()`, also through `const Rec = window.SpeechRecognition || window.webkitSpeechRecognition` */
  private isSpeechRecognition(e: ts.Expression, scope: number | null): boolean {
    const names = /\b(webkit)?SpeechRecognition\b/;
    const u = unwrap(e);
    if (!ts.isIdentifier(u) || names.test(u.text)) return names.test(u.getText());
    for (let s = scope; ; s = this.m.functions[s].parent) {
      const known = this.namesAt(s);
      if (Object.hasOwn(known, u.text)) return known[u.text].some((x) => names.test(JSON.stringify(x)));
      if (s === null) return false;
    }
  }

  private readBrowserStorage(n: ts.CallExpression, name: string, scope: number | null): void {
    const m = /(?:^|\.)(localStorage|sessionStorage)\.(getItem|setItem|removeItem)$/.exec(name);
    if (!m || !n.arguments[0]) return;
    this.facts.browser.push({ area: m[1] as 'localStorage' | 'sessionStorage', op: m[2] === 'getItem' ? 'read' : 'write', key: this.lowering.lower(n.arguments[0]), ...this.at(n, scope) });
  }

  private readListen(n: ts.CallExpression, name: string, owner: Owner | null, scope: number | null): void {
    const [first, second] = n.arguments;
    const lower = (e: ts.Expression | null | undefined): Expr | null => (e ? this.lowering.lower(e) : null);
    if (/\.listen$/.test(name) && first) {
      const inObject = ts.isObjectLiteralExpression(unwrap(first));
      const port = inObject ? objProp(first, 'port') : first;
      const host = inObject ? objProp(first, 'host') : second && !ts.isFunctionLike(unwrap(second)) ? second : null;
      const closes = `${name.replace(/\.listen$/, '')}.close(`;
      const probe = n.arguments.some((a) => ts.isFunctionLike(unwrap(a)) && a.getText().includes(closes));
      if (port && !ts.isFunctionLike(unwrap(port))) this.facts.listens.push({ app: null, host: lower(host), port: lower(port), by: 'node', ...(probe ? { probe } : {}), ...this.at(n, scope) });
    }
    if (/^(Bun|Deno)\.serve$/.test(name)) {
      this.facts.listens.push({ app: null, host: lower(optionOf(n, 'hostname')), port: lower(optionOf(n, 'port')), by: 'bun', ...this.at(n, scope) });
      this.facts.ownServers.push({ line: this.line(n) });
    }
    const makesServer = owner && HTTP_MODULE.test(owner.from) && owner.name === 'createServer';
    if (makesServer && (!first || isFunctionNode(unwrap(first)) || this.isOwnFunction(unwrap(first)))) this.facts.ownServers.push({ line: this.line(n) });
  }

  private isOwnFunction(e: ts.Expression): boolean {
    return ts.isIdentifier(e) && this.m.functions.some((f) => f.name === e.text);
  }

  private readAiCall(n: ts.CallExpression, callee: string, scope: number | null): void {
    const model = optionOf(n, 'model');
    this.facts.aiCalls.push({ callee, model: model ? this.lowering.lower(model) : null, ...this.at(n, scope) });
  }

  private readNew(n: ts.NewExpression, scope: number | null): void {
    const name = n.expression.getText();
    const first = n.arguments?.[0];
    if (first && ts.isIdentifier(n.expression)) this.m.calls.push({ f: { k: 'name', n: name }, a: n.arguments!.map((a) => this.lowering.lower(a)), ...this.at(n, scope) });
    if (name === 'Function') this.risk('run-text', n);
    if (this.isSpeechRecognition(n.expression, scope)) this.facts.devices.push({ what: 'speech', line: this.line(n) });
    const isBrowsers = /^(window\.|globalThis\.)?Notification$/.test(name) && !this.importOf(name) && !this.m.functions.some((f) => f.cls === name);
    if (isBrowsers) this.facts.devices.push({ what: 'notifications', line: this.line(n) });
    if (/(^|\.)WebSocketServer$/.test(name)) this.facts.ownServers.push({ line: this.line(n) });
    const from = this.importOf(name.split('.')[0])?.from;
    if (first && from && SQLITE_MODULE.test(from)) this.facts.databases.push({ engine: 'SQLite', place: this.lowering.lower(first), ...this.at(n, scope) });
  }

  // ------------------------------------------------------------------------------------------------------------
  // facts inside text
  // ------------------------------------------------------------------------------------------------------------

  private readText(n: ts.Node): void {
    if (ts.isStringLiteralLike(n)) {
      this.readAddresses(n.text, n, false);
      if (MODEL_NAME.test(n.text)) this.facts.modelNames.push({ name: n.text, line: this.line(n) });
      if (!ts.isImportDeclaration(n.parent)) this.readSql(n, false);
    } else if (ts.isJsxText(n)) this.readAddresses(n.text, n, false);
    else if (ts.isTemplateExpression(n)) {
      for (const part of [n.head, ...n.templateSpans.map((s) => s.literal)]) this.readAddresses(part.text, part, !ts.isTemplateTail(part));
      this.readSql(n, false);
    }
  }

  private readAddresses(text: string, n: ts.Node, moreFollows: boolean): void {
    for (const m of text.matchAll(WEB_ADDRESS)) {
      const reachesEnd = m.index + m[0].length === text.length;
      this.facts.addresses.push({
        url: m[0].slice(0, 200),
        host: m[2].toLowerCase(),
        line: this.line(n) + newlines(text.slice(0, m.index)),
        whole: text.slice(0, m.index).trim() === '',
        blank: (moreFollows && reachesEnd) || /\{[^}]*\}/.test(m[0]),
      });
    }
  }

  private readSql(e: ts.Expression, run: boolean): void {
    const u = unwrap(e);
    const text = ts.isStringLiteralLike(u) ? u.text : ts.isTemplateExpression(u) ? u.head.text + u.templateSpans.map((s) => `?${s.literal.text}`).join('') : null;
    if (text === null || !looksLikeSql(text)) return;
    const line = this.line(u);
    const known = this.facts.sql.find((s) => s.line === line && s.text === text);
    if (known) known.run ||= run;
    else this.facts.sql.push({ text, line, run });
  }
}

// ---------------------------------------------------------------------------------------------------------------

/** `const env = process.env` and `const env = options.env ?? process.env` */
function standsForEnv(value: ts.Expression): boolean {
  const e = unwrap(value);
  return isEnvObject(e) || (ts.isBinaryExpression(e) && isFallbackOperator(e.operatorToken.kind) && isEnvObject(e.right));
}

/** names come from the project, so `constructor` or `__proto__` must be ordinary keys */
const record = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;

/** `value` null only makes the name known (`let x;`) */
function add(into: Record<string, Expr[]>, name: string, value: Expr | null): void {
  if (!Object.hasOwn(into, name)) into[name] = [];
  if (value) into[name].push(value);
}

function functionName(n: FunctionNode): string {
  if (ts.isConstructorDeclaration(n)) return 'constructor';
  if (n.name) return propName(n.name) ?? '';
  const p = n.parent;
  if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (ts.isBinaryExpression(p) && ts.isPropertyAccessExpression(p.left)) return p.left.name.text;
  return ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) ? (propName(p.name) ?? '') : '';
}

/** the constant that holds the object a function is written into: `const api = { home: (id) => ... }` */
function objectAround(n: ts.Node): string | null {
  const object = ts.isMethodDeclaration(n) ? n.parent : ts.isPropertyAssignment(n.parent) ? n.parent.parent : null;
  if (!object || !ts.isObjectLiteralExpression(object)) return null;
  let p: ts.Node = object.parent;
  while (ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isParenthesizedExpression(p) || (ts.isCallExpression(p) && p.expression.getText() === 'Object.freeze')) p = p.parent;
  return ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) ? p.name.text : null;
}

/** `import(pathToFileURL(path.join(ROOT, "scripts", "updater.mjs")).href)`: the written end of the path, with ANY_FOLDER in front */
function endOfPath(argument: ts.Expression | undefined): string | null {
  const parts: string[] = [];
  const last = (e: ts.Expression): void => {
    const u = unwrap(e);
    if (ts.isPropertyAccessExpression(u)) return last(u.expression);
    if (!ts.isCallExpression(u) || !u.arguments.length) return;
    if (u.arguments.length === 1) return last(u.arguments[0]);
    for (const a of [...u.arguments].reverse()) {
      const text = literalText(a);
      if (text === null) break;
      parts.unshift(text);
    }
  };
  if (argument) last(argument);
  const end = parts.join('/').replace(/^(\.{1,2}\/)+/, '');
  return /\.[cm]?[jt]sx?$/.test(end) ? `${ANY_FOLDER}${end}` : null;
}

/** a block or loop that declares names only it can see */
function declaresInBlock(n: ts.Node): boolean {
  if (ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isForStatement(n)) return true;
  if (!ts.isBlock(n) || ts.isFunctionLike(n.parent)) return false;
  return n.statements.some((s) => ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.BlockScoped) !== 0);
}

function parameterIndex(fn: FunctionNode, matches: (name: string) => boolean): number {
  return fn.parameters.findIndex((p) => ts.isIdentifier(p.name) && matches(p.name.text));
}

function enclosingFunction(n: ts.Node): FunctionNode | null {
  for (let p = n.parent; p; p = p.parent) if (isFunctionNode(p)) return p;
  return null;
}

const enclosingText = (n: ts.Node): string => (enclosingFunction(n) ?? n).getText();

const newlines = (s: string): number => s.split('\n').length - 1;

function isWritten(n: ts.Node): boolean {
  const p = n.parent;
  if (ts.isDeleteExpression(p)) return true;
  return ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
}

const isFallbackOperator = (k: ts.SyntaxKind): boolean => k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken;

/** parents that pass a value on unchanged, so a fallback further out still belongs to it */
function keepsValue(p: ts.Node, child: ts.Node): boolean {
  if (ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) || ts.isSatisfiesExpression(p)) return true;
  if (ts.isCallExpression(p)) return p.arguments[0] === child ? /^(Number|String|parseInt|parseFloat)$/.test(p.expression.getText()) : p.expression === child;
  return ts.isPropertyAccessExpression(p) && /^(trim|toLowerCase|toUpperCase|toString)$/.test(p.name.text);
}

/** is the value of this expression only looked at as "there or not"? */
function isOnlyTested(n: ts.Node): boolean {
  let at = n;
  let p = at.parent;
  while (ts.isParenthesizedExpression(p) || (ts.isBinaryExpression(p) && isFallbackOperator(p.operatorToken.kind))) {
    at = p;
    p = p.parent;
  }
  if (ts.isCallExpression(p)) return p.arguments[0] === at && p.expression.getText() === 'Boolean';
  if (ts.isPrefixUnaryExpression(p)) return p.operator === ts.SyntaxKind.ExclamationToken;
  if (ts.isIfStatement(p)) return p.expression === at;
  return ts.isConditionalExpression(p) && p.condition === at;
}

const firstIsSetting = (e: Expr): boolean => e.k === 'or' && e.of[0]?.k === 'setting';

/** a number, true or false, a list of plain values or arithmetic on numbers: shown the way it is written */
function isPlainValue(expression: ts.Expression): boolean {
  const e = unwrap(expression);
  if (ts.isNumericLiteral(e) || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return true;
  if (ts.isArrayLiteralExpression(e)) return e.elements.length > 0 && e.elements.every((x) => isPlainValue(x) || literalText(x) !== null);
  if (ts.isPrefixUnaryExpression(e)) return isPlainValue(e.operand);
  return ts.isBinaryExpression(e) && !isFallbackOperator(e.operatorToken.kind) && isPlainValue(e.left) && isPlainValue(e.right);
}

/** characters of written text in a value, functions left out */
function textLength(expression: ts.Expression): number {
  let chars = 0;
  const walk = (n: ts.Node): void => {
    if (isFunctionNode(n)) return;
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) chars += n.text.length;
    ts.forEachChild(n, walk);
  };
  walk(unwrap(expression));
  return chars;
}
