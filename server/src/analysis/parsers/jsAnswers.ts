/**
 * What JavaScript / TypeScript code answers to a request (status code and body), and the other programs it starts.
 * Values are recorded as written and read in the post-pass (answers.ts, programs.ts).
 */
import ts from 'typescript';
import type { JsExtractor } from './typescript.js';
import { exprPath, isFunctionLike, numericLiteral, objProp, rootIdent, unwrap, type Scope } from './tsUtil.js';
import { NONE, UNKNOWN, type Val } from './values.js';

const RESPONSE_NAME = /^_?(res|resp|response|reply)$/;
const CONTEXT_NAME = /^(c|ctx|context)$/;
const SENDS_BODY = /^(json|jsonp|send|end)$/;
const STATUS_METHOD = /^(status|code|sendStatus|writeHead)$/;
const ERROR_CLASS = /(Error|Exception)$/;
const DEFAULT_STATUS = 200;

/** Functions that start another program; `shell`: the command is one line for a shell, `node`: the first argument is a script. */
const STARTERS: Record<string, { shell: boolean; node?: boolean }> = {
  spawn: { shell: false },
  spawnSync: { shell: false },
  execFile: { shell: false },
  execFileSync: { shell: false },
  exec: { shell: true },
  execSync: { shell: true },
  fork: { shell: false, node: true },
  execa: { shell: false },
  execaSync: { shell: false },
  execaCommand: { shell: true },
  execaNode: { shell: false, node: true },
};
const PROCESS_PACKAGE = /^(node:child_process|execa|cross-spawn|shelljs)$/;

export class JsAnswers {
  /** names made with promisify(exec): the function they start programs with */
  private readonly promisified = new Map<string, string>();

  constructor(private readonly x: JsExtractor) {}

  onCall(node: ts.CallExpression, callee: string, scope: Scope): void {
    this.programStart(node, callee, scope);
    const target = unwrap(node.expression);
    if (!ts.isPropertyAccessExpression(target)) {
      if (ts.isIdentifier(target) && this.x.pkgOf(target.text) === 'http-errors') this.recordError(node, scope);
      return;
    }
    const method = target.name.text;
    const root = rootIdent(target.expression);
    if (/^(Next)?Response\.(json|redirect)$/.test(callee)) {
      this.record(node, this.statusOption(node.arguments[1], scope), node.arguments[0], scope);
    } else if (root && RESPONSE_NAME.test(root) && scope.params.has(root)) this.responseCall(node, method, target.expression, scope);
    else if (root && CONTEXT_NAME.test(root) && scope.params.has(root) && this.x.importedPkgs.has('hono') && /^(json|text|html|body|notFound)$/.test(method)) {
      this.record(node, method === 'notFound' ? { k: 'number', value: 404 } : node.arguments[1] ? this.x.values.read(node.arguments[1], scope.sym) : { k: 'number', value: DEFAULT_STATUS }, node.arguments[0], scope);
    } else if (method === 'throw' && root && CONTEXT_NAME.test(root) && this.x.importedPkgs.has('koa')) this.recordError(node, scope);
  }

  onNew(node: ts.NewExpression, callee: string, scope: Scope): void {
    if (/^(Next)?Response$/.test(callee)) this.record(node, this.statusOption(node.arguments?.[1], scope), node.arguments?.[0], scope);
    else if (ERROR_CLASS.test(callee)) this.recordError(node, scope);
  }

  // -------------------------------------------------------------------------
  // answers
  // -------------------------------------------------------------------------

  private responseCall(node: ts.CallExpression, method: string, recv: ts.Expression, scope: Scope): void {
    const [a0, a1] = node.arguments;
    const read = (e: ts.Expression) => this.x.values.read(e, scope.sym);
    if (method === 'sendStatus' && a0) this.record(node, read(a0), undefined, scope);
    else if (method === 'redirect') this.record(node, a1 ? read(a0) : { k: 'number', value: 302 }, undefined, scope);
    else if (/^(sendFile|download|render)$/.test(method)) this.record(node, this.statusBefore(node, recv, scope) ?? { k: 'number', value: DEFAULT_STATUS }, undefined, scope);
    else if (method === 'writeHead' && a0 && !this.bodyFollows(node)) this.record(node, read(a0), undefined, scope);
    else if (SENDS_BODY.test(method)) {
      const status = this.statusBefore(node, recv, scope);
      if (status || a0) this.record(node, status ?? { k: 'number', value: DEFAULT_STATUS }, a0, scope);
    }
  }

  private record(node: ts.Node, status: Val, body: ts.Expression | undefined, scope: Scope): void {
    this.x.link.answers.push({
      line: this.x.lineOf(node),
      status,
      body: body ? this.x.values.read(body, scope.sym) : NONE,
      scope: scope.sym,
    });
  }

  /** `new HttpError(404, 'Not found')`, also with the status in an options object or handed in by the caller. */
  private recordError(node: ts.CallExpression | ts.NewExpression, scope: Scope): void {
    const args = [...(node.arguments ?? [])];
    const literal = args.findIndex((a) => isHttpStatus(numericLiteral(a)));
    const option = args.map((a) => objProp(a, 'status') ?? objProp(a, 'statusCode')).find((v) => v !== null);
    const handedIn = args.findIndex((a) => ts.isIdentifier(unwrap(a)) && /^(status|statusCode|code)$/.test((unwrap(a) as ts.Identifier).text));
    const at = literal >= 0 ? literal : handedIn;
    const status = at >= 0 ? this.x.values.read(args[at], scope.sym) : option ? this.x.values.read(option, scope.sym) : null;
    if (!status || (status.k !== 'number' && status.k !== 'param')) return;
    this.x.link.answers.push({
      line: this.x.lineOf(node),
      status,
      body: { k: 'list', items: args.filter((_, i) => i !== at).map((a) => this.x.values.read(a, scope.sym)) },
      scope: scope.sym,
    });
  }

  private statusOption(options: ts.Expression | undefined, scope: Scope): Val {
    if (!options) return { k: 'number', value: DEFAULT_STATUS };
    const status = objProp(options, 'status');
    if (status) return this.x.values.read(status, scope.sym);
    return ts.isObjectLiteralExpression(unwrap(options)) ? { k: 'number', value: DEFAULT_STATUS } : UNKNOWN;
  }

  /** Status set in the same chain (`res.status(404).json(...)`) or just before in the same block. */
  private statusBefore(node: ts.Node, recv: ts.Expression, scope: Scope): Val | null {
    let link = unwrap(recv);
    while (ts.isCallExpression(link)) {
      const of = unwrap(link.expression);
      if (!ts.isPropertyAccessExpression(of)) break;
      if (STATUS_METHOD.test(of.name.text) && link.arguments[0]) return this.x.values.read(link.arguments[0], scope.sym);
      link = unwrap(of.expression);
    }
    const st = statementOf(node);
    const siblings = st && ts.isBlock(st.parent) ? st.parent.statements : [];
    let found: Val | null = null;
    for (const s of siblings) {
      if (s === st) break;
      if (!ts.isExpressionStatement(s)) continue;
      const e = unwrap(s.expression);
      if (ts.isBinaryExpression(e) && /^\w+\.(statusCode|status)$/.test(exprPath(e.left))) found = this.x.values.read(e.right, scope.sym);
      else if (ts.isCallExpression(e) && /^\w+\.(status|code|writeHead)$/.test(exprPath(e.expression)) && e.arguments[0]) found = this.x.values.read(e.arguments[0], scope.sym);
    }
    return found;
  }

  /** `res.writeHead(404); res.end("...")`: the answer is recorded with its text at the second call. */
  private bodyFollows(node: ts.Node): boolean {
    const st = statementOf(node);
    if (!st || !ts.isBlock(st.parent)) return false;
    const after = st.parent.statements.slice(st.parent.statements.indexOf(st as ts.Statement) + 1);
    return after.some((s) => ts.isExpressionStatement(s) && ts.isCallExpression(unwrap(s.expression)) && /\.(end|send|json)$/.test(exprPath((unwrap(s.expression) as ts.CallExpression).expression)));
  }

  /** The file a route handler sends when that is all it does: `(req, res) => res.sendFile(path.join(ROOT, "x.js"))`. */
  sentFile(fn: ts.FunctionLikeDeclaration): Val | null {
    const sent: ts.Expression[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && /\.(sendFile|download)$/.test(exprPath(n.expression)) && n.arguments[0]) sent.push(n.arguments[0]);
      ts.forEachChild(n, visit);
    };
    if (fn.body) visit(fn.body);
    return sent.length === 1 ? this.x.values.read(sent[0], null) : null;
  }

  // -------------------------------------------------------------------------
  // programs
  // -------------------------------------------------------------------------

  /** `const run = promisify(execFile)` */
  onVariable(name: string, init: ts.Expression): void {
    if (!ts.isCallExpression(init) || !/^(util\.)?promisify$/.test(exprPath(init.expression)) || !init.arguments[0]) return;
    const starter = this.starterName(exprPath(init.arguments[0]));
    if (starter) this.promisified.set(name, starter);
  }

  private starterName(callee: string): string | null {
    const known = this.promisified.get(callee);
    if (known) return known;
    const parts = callee.split('.');
    const pkg = this.x.pkgOf(parts[0]);
    if (!pkg || !PROCESS_PACKAGE.test(pkg)) return null;
    const imported = parts.length > 1 ? parts[parts.length - 1] : this.x.link.bindings.get(parts[0])?.imported ?? parts[0];
    const name = imported === 'default' || imported === '=' ? (pkg === 'cross-spawn' ? 'spawn' : pkg) : imported;
    return name in STARTERS ? name : null;
  }

  private programStart(node: ts.CallExpression, callee: string, scope: Scope): void {
    const name = this.starterName(callee);
    const [command, second] = node.arguments;
    if (!name || !command) return;
    const read = (e: ts.Expression | undefined) => this.x.values.read(e, scope.sym);
    const { shell, node: runsNode } = STARTERS[name];
    const options = node.arguments.map((a) => unwrap(a)).find((a) => ts.isObjectLiteralExpression(a));
    const inShell = shell || objProp(options, 'shell')?.kind === ts.SyntaxKind.TrueKeyword;
    const args = second && !ts.isObjectLiteralExpression(unwrap(second)) && !isFunctionLike(unwrap(second)) ? read(second) : NONE;
    this.x.link.starts.push({
      line: this.x.lineOf(node),
      via: name,
      program: runsNode ? { k: 'list', items: [{ k: 'text', parts: ['node'] }, read(command)] } : read(command),
      args,
      shell: inShell,
      scope: scope.sym,
    });
  }
}

function isHttpStatus(n: number | null): boolean {
  return n !== null && Number.isInteger(n) && n >= 300 && n <= 599;
}

/** The statement a node belongs to, unless a function starts in between. */
function statementOf(node: ts.Node): ts.Node | null {
  for (let p: ts.Node | undefined = node; p; p = p.parent) {
    if (ts.isExpressionStatement(p) || ts.isReturnStatement(p)) return p;
    if (ts.isFunctionLike(p)) return null;
  }
  return null;
}
