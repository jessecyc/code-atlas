/**
 * Converts the JSON produced by python_extract.py into the ParsedFile contract
 * plus FileLink side information (bindings, instances, mounts, pending refs) for
 * the cross-file post-pass. Import resolution against the snapshot happens here.
 */
import type { ParsedCall, ParsedCliCommand, ParsedFile, ParsedImport, ParsedMessaging, ParsedRoute, ParsedUiHandler, SymbolInfo } from '@codeatlas/shared';
import { aiOperation, isAiFunction } from './aiProviders.js';
import { PARSER, collapse, emptyParsed, fileId, joinRoutePath, newSymbol, uniqueQName } from './common.js';
import { newFileLink, type FileLink, type ParseUnit } from './linkTypes.js';
import { withBase } from './requests.js';
import { pythonPackageName, resolvePythonModule, type ResolverContext } from './resolve.js';
import { classifySql, parseSqlTables, type SqlTable } from './sql.js';
import { NONE, type Val } from './values.js';

/** Raw extractor output for one file (see python_extract.py). */
export interface PyRaw {
  path: string;
  ok: boolean;
  error: string | null;
  moduleDoc?: string | null;
  isMain?: boolean;
  mainCalls?: string[];
  allNames?: string[] | null;
  imports?: { module: string; level: number; names: [string, string | null][]; line: number; kind: string; dynamic: boolean; typeOnly: boolean }[];
  symbols?: { name: string; qname: string; kind: string; line: number; endLine: number; signature: string | null; doc: string | null; isAsync: boolean; parent: string | null; exported: boolean }[];
  moduleVars?: string[];
  constants?: Record<string, string>;
  classBases?: Record<string, string[]>;
  classFields?: Record<string, Record<string, string>>;
  instances?: [string, string, string][];
  /** scope, callee, line, arguments as text, awaited, called on a parameter, recognised as a fact, what is needed to follow it */
  calls?: [string | null, string, number, string, boolean, boolean, boolean, PyFollowed | null][];
  routes?: { method: string; rawPath: string; ownPrefix: string; overridable: boolean; handler: string; handlerIsSymbol: boolean; line: number; framework: string; routerVar: string; routerScope: string; middleware: string[]; handlerText: string; name?: string | null; sends?: Val | null; bodyStart?: number; bodyEnd?: number }[];
  appMiddleware?: [string, string, number][];
  routerPrefixes?: Record<string, [string, boolean]>;
  /** Django: form or serializer -> the class whose rows it saves */
  formModels?: Record<string, string>;
  /** page, line, function */
  templates?: [string, number, string | null][];
  mounts?: { parentVar: string; parentScope: string; prefix: string; targetExpr: string | null; targetModule: string | null; override: boolean; line: number; framework: string }[];
  http?: { method: string | null; methodVal: Val | null; url: string | null; address: Val; base: string | null; via: string; line: number; scope: string | null; client: string | null }[];
  answers?: { status: Val; body: Val; line: number; scope: string | null }[];
  starts?: { via: string; line: number; scope: string | null; program: Val; args: Val; shell: boolean }[];
  ui?: { event: string; element: string; control: string; label: string | null; labelFrom: ParsedUiHandler['labelFrom']; line: number; scope: string | null; handler: string | null; handlerText: string; bodyStart: number | null; bodyEnd: number | null }[];
  values?: Record<string, Val>;
  results?: Record<string, Val>;
  returned?: Record<string, string[]>;
  data?: { kind: string; target: string | null; statement: string | null; via: string; line: number; scope: string | null; sql: string | null; redisOp: string | null }[];
  cli?: { name: string; framework: string; handler: string | null; line: number; handlerIsRef?: boolean; help?: string; helpLine?: number; parent?: string | null; app?: string; bodyStart?: number; bodyEnd?: number }[];
  /** [app or group as written, name of the command group] */
  cliGroups?: [string, string | null][];
  jobs?: { name: string; schedule: string | null; framework: string; handler: string | null; line: number; handlerIsRef?: boolean }[];
  messaging?: { kind: 'publish' | 'consume'; channel: string | null; via: string; line: number; scope: string | null; channelIdent: string | null; handler: string | null }[];
  env?: [string, number][];
  branches?: { scope: string | null; condition: string; line: number; outcome: 'return' | 'throw' | 'continue' | 'other'; outcomeText?: string; statusCode?: number }[];
  errors?: { scope: string | null; kind: 'except' | 'finally' | 'raise'; line: number; text: string }[];
  conditionals?: { scope: string | null; kind: 'if' | 'match' | 'ternary' | 'logical'; line: number; condition: string; arms: { label: string; start: number; end: number; exits: 'return' | 'throw' | 'continue' | 'break' | null }[] }[];
  tryRegions?: { scope: string | null; tryStart: number; tryEnd: number; catches: { start: number; end: number; param: string | null; types: string[] }[]; finally: { start: number; end: number } | null }[];
  dynamic?: [number, string][];
  airflow?: { dagId: string; schedule: string | null; line: number; handler: string | null; tasks: { taskId: string; callable: string | null; line: number; operator: string }[]; deps: [string, string][]; var?: string }[];
  langgraph?: { var: string; line: number; nodes: { name: string; fn: string; line: number }[]; edges: [string, string][]; conditional: { from: string; router: string; targets: string[]; line: number }[] }[];
}

interface PyFollowed {
  args?: Val[];
  named?: Record<string, Val>;
  refs?: [number | null, string | null, string][];
  param?: [number, string];
}

const SQL_DRIVER_MODULES: [string, string][] = [
  ['sqlite3', 'sqlite3'],
  ['aiosqlite', 'sqlite3'],
  ['psycopg2', 'psycopg2'],
  ['psycopg', 'psycopg'],
  ['asyncpg', 'postgres'],
  ['pymysql', 'mysql'],
  ['mysql', 'mysql'],
  ['sqlalchemy', 'sqlalchemy'],
  ['sqlmodel', 'sqlalchemy'],
  ['flask_sqlalchemy', 'sqlalchemy'],
  ['duckdb', 'duckdb'],
];

export interface PyConvertOptions {
  language: string;
  parser?: string;
  /** maps extractor line numbers to real file lines (notebooks) */
  lineMap?: (line: number) => number;
}

/** Convert one extractor result. Returns null when the extractor reported a failure (caller falls back). */
export function convertPython(raw: PyRaw, path: string, ctx: ResolverContext, opts: PyConvertOptions): ParseUnit | null {
  if (!raw.ok) return null;
  const L = opts.lineMap ?? ((n: number) => n);
  const pf = emptyParsed(path, opts.language, opts.parser ?? PARSER.python);
  const link = newFileLink(path, 'py');
  const byRawQ = new Map<string, SymbolInfo>();
  const byQ = new Map<string, SymbolInfo>();

  // ---- symbols
  for (const s of raw.symbols ?? []) {
    const start = L(s.line);
    const q = uniqueQName(byQ, s.qname, start);
    const parent = s.parent ? byRawQ.get(s.parent) : undefined;
    const sym = newSymbol(path, s.name, q, s.kind as SymbolInfo['kind'], start, L(s.endLine), s.exported);
    if (parent) sym.parentId = parent.id;
    if (s.signature) sym.signature = s.signature;
    if (s.doc) sym.doc = s.doc;
    if (s.isAsync) sym.isAsync = true;
    pf.symbols.push(sym);
    byQ.set(q, sym);
    if (!byRawQ.has(s.qname)) byRawQ.set(s.qname, sym);
  }
  const scopeSym = (q: string | null | undefined): SymbolInfo | null => (q ? byRawQ.get(q) ?? null : null);
  const scopeId = (q: string | null | undefined): string | null => scopeSym(q)?.id ?? null;

  // ---- imports and bindings
  for (const imp of raw.imports ?? []) addImports(pf, link, ctx, path, imp, L);
  for (const v of raw.moduleVars ?? []) link.moduleVars.add(v);
  for (const [k, v] of Object.entries(raw.constants ?? {})) link.constants.set(k, v);
  for (const [k, v] of Object.entries(raw.classBases ?? {})) link.classBases.set(k, v);
  for (const [k, v] of Object.entries(raw.classFields ?? {})) link.classFields.set(k, new Map(Object.entries(v)));
  for (const [scope, v, t] of raw.instances ?? []) {
    const key = scope ? scopeSym(scope) : null;
    if (scope && !key) continue;
    let m = link.instances.get(key);
    if (!m) {
      m = new Map();
      link.instances.set(key, m);
    }
    if (!m.has(v)) m.set(v, t);
  }
  const mods = new Set((raw.imports ?? []).filter((i) => i.level === 0).map((i) => i.module.split('.')[0]).concat((raw.imports ?? []).flatMap((i) => (i.kind === 'import' ? i.names.map((n) => n[0].split('.')[0]) : []))));
  link.sqlDriver = SQL_DRIVER_MODULES.find(([m]) => mods.has(m))?.[1] ?? null;

  for (const [name, v] of Object.entries(raw.values ?? {})) link.values.set(name, v);
  for (const [q, v] of Object.entries(raw.results ?? {})) if (scopeSym(q)) link.results.set(scopeSym(q) as SymbolInfo, v);
  for (const [q, names] of Object.entries(raw.returned ?? {})) if (scopeSym(q)) link.returned.set(scopeSym(q) as SymbolInfo, names);

  // ---- calls
  for (const [scope, callee, line, args, isAwait, paramRoot, external, followed] of raw.calls ?? []) {
    const call: ParsedCall = { fromSymbolId: scopeId(scope), callee, line: L(line), resolvedSymbolId: null, ...(args ? { argsPreview: args } : {}), ...(isAwait ? { isAwait: true } : {}) };
    if (followed?.param) call.calleeParam = { index: followed.param[0], name: followed.param[1] };
    pf.calls.push(call);
    link.calls.push({
      call,
      scope: scopeSym(scope),
      paramRoot,
      ...(external ? { external: true } : {}),
      ...(followed?.args ? { args: followed.args } : {}),
      ...(followed?.named ? { named: followed.named } : {}),
      ...(followed?.refs ? { references: followed.refs.map(([index, name, expr]) => ({ index, name, expr })) } : {}),
    });
    addAiSite(link, call, scopeSym(scope), followed);
  }

  // ---- routes / mounts
  for (const r of raw.routes ?? []) {
    const fullPath = r.ownPrefix ? joinRoutePath(r.ownPrefix, r.rawPath) : r.framework === 'django' ? joinRoutePath(r.rawPath) : r.rawPath;
    const everywhere = (raw.appMiddleware ?? []).filter(([app]) => app === r.routerVar).map(([, name]) => name);
    const route: ParsedRoute = {
      method: r.method,
      path: fullPath,
      handlerSymbolId: r.handlerIsSymbol ? scopeId(r.handler) : null,
      handlerText: r.handlerText || r.handler,
      line: L(r.line),
      framework: r.framework,
      middleware: [...everywhere, ...r.middleware],
      ...(r.name ? { name: r.name } : {}),
      ...(everywhere.length ? { sharedMiddleware: everywhere.length } : {}),
      ...(r.bodyStart && r.bodyEnd ? { bodyRange: { startLine: L(r.bodyStart), endLine: L(r.bodyEnd) } } : {}),
    };
    pf.routes.push(route);
    if (!route.handlerSymbolId) link.pendingRefs.push({ target: route as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: r.handler, scope: null });
    const routerKey = r.routerScope ? `${path}::${r.routerScope}::${r.routerVar}` : `${path}::${r.routerVar}`;
    link.routes.push({ route, routerKey, rawPath: r.rawPath, ownPrefix: r.ownPrefix, ownPrefixOverridable: r.overridable, scope: null, ...(r.sends ? { sends: r.sends } : {}) });
  }
  for (const [name, [prefix, overridable]] of Object.entries(raw.routerPrefixes ?? {})) link.routerPrefixes.set(name, { prefix, overridable });
  for (const [form, model] of Object.entries(raw.formModels ?? {})) link.formModels.set(form, model);
  for (const [name, line, scope] of raw.templates ?? []) link.templates.push({ name, line: L(line), scope: scopeSym(scope) });
  for (const m of raw.mounts ?? []) {
    const parentKey = m.parentScope ? `${path}::${m.parentScope}::${m.parentVar}` : `${path}::${m.parentVar}`;
    const middleware = (raw.appMiddleware ?? []).filter(([app]) => app === m.parentVar).map(([, name]) => name);
    if (m.targetModule) {
      const res = resolvePythonModule(ctx, path, m.targetModule, 0);
      link.mounts.push({ parentKey, prefix: m.prefix, line: L(m.line), target: { kind: 'module', resolvedPath: res.resolvedPath }, middleware, overridesOwnPrefix: m.override, framework: m.framework });
    } else if (m.targetExpr) {
      link.mounts.push({ parentKey, prefix: m.prefix, line: L(m.line), target: { kind: 'ref', expr: m.targetExpr, scope: null }, middleware, overridesOwnPrefix: m.override, framework: m.framework });
    }
  }

  // ---- HTTP, data, messaging, AI
  for (const h of raw.http ?? []) {
    const fact = { method: h.method, url: withBase(h.base ?? '', h.url), line: L(h.line), via: h.via, fromSymbolId: scopeId(h.scope) };
    if (!h.client) pf.httpCalls.push(fact);
    link.requests.push({ fact, address: h.address, base: h.base ?? '', method: h.methodVal, options: null, scope: scopeSym(h.scope), ...(h.client ? { client: h.client } : {}) });
  }
  for (const a of raw.answers ?? []) link.answers.push({ line: L(a.line), status: a.status, body: a.body, scope: scopeSym(a.scope) });
  for (const p of raw.starts ?? []) link.starts.push({ line: L(p.line), via: p.via, program: p.program, args: p.args, shell: p.shell, scope: scopeSym(p.scope) });
  const tables: SqlTable[] = [];
  for (const d of raw.data ?? []) {
    let kind = d.kind as 'read' | 'write' | 'unknown' | 'sql';
    let target = d.target;
    let statement = d.statement;
    if (kind === 'sql' && d.sql) {
      const cls = classifySql(d.sql);
      kind = cls.kind;
      target = cls.table;
      statement = collapse(d.sql, 120);
      if (/CREATE\s+(?:TEMP\w*\s+)?TABLE/i.test(d.sql)) for (const t of parseSqlTables(d.sql, L(d.line))) if (!tables.some((x) => x.name === t.name)) tables.push(t);
    }
    const fact = { kind: (kind === 'sql' ? 'unknown' : kind) as 'read' | 'write' | 'unknown', target, statement, line: L(d.line), via: d.via, fromSymbolId: scopeId(d.scope) };
    pf.dataAccess.push(fact);
    if (fact.via === 'sql') link.pendingVia.push({ fact, receiverRoot: '' });
    if (d.redisOp === 'push' || d.redisOp === 'pop') link.redisLists.push({ op: d.redisOp, key: d.target, line: L(d.line), scope: scopeSym(d.scope), via: 'redis' });
  }
  for (const m of raw.messaging ?? []) {
    const fact: ParsedMessaging = { kind: m.kind, channel: m.channel, via: m.via, line: L(m.line), fromSymbolId: scopeId(m.scope) };
    pf.messaging.push(fact);
    if (fact.channel === null && m.channelIdent) link.pendingConsts.push({ target: fact as unknown as Record<string, unknown>, field: 'channel', ident: m.channelIdent });
    if (m.handler) {
      const local = byRawQ.get(m.handler);
      if (local) fact.fromSymbolId = local.id;
      else link.pendingRefs.push({ target: fact as unknown as Record<string, unknown>, field: 'fromSymbolId', expr: m.handler, scope: scopeSym(m.scope) });
    }
  }

  // ---- CLI and jobs (handler: local qualified name, or an expression resolved in the post-pass)
  const handlerFor = (target: Record<string, unknown>, handler: string | null | undefined) => {
    if (!handler) return;
    const local = byRawQ.get(handler);
    if (local) target.handlerSymbolId = local.id;
    else link.pendingRefs.push({ target, field: 'handlerSymbolId', expr: handler, scope: null });
  };
  for (const c of raw.cli ?? []) {
    const cmd: ParsedCliCommand = {
      name: c.name,
      framework: c.framework,
      handlerSymbolId: null,
      line: L(c.line),
      ...(c.help ? { help: c.help, helpLine: L(c.helpLine ?? c.line) } : {}),
      ...(c.parent ? { parent: c.parent } : {}),
      ...(c.bodyStart && c.bodyEnd ? { bodyRange: { startLine: L(c.bodyStart), endLine: L(c.bodyEnd) } } : {}),
    };
    pf.cliCommands.push(cmd);
    if (c.app) link.commandApps.push({ command: cmd, app: c.app });
    handlerFor(cmd as unknown as Record<string, unknown>, c.handler);
  }
  for (const [expr, name] of raw.cliGroups ?? []) if (name) link.commandGroups.push({ expr, name });
  for (const u of raw.ui ?? []) {
    const ui: ParsedUiHandler = {
      event: u.event,
      element: `<${u.element}>`,
      control: u.control,
      handlerSymbolId: null,
      handlerText: u.handlerText,
      line: L(u.line),
      label: u.label,
      ...(u.label ? { labelFrom: u.labelFrom, labelLine: L(u.line) } : {}),
      intrinsic: true,
      componentName: null,
      significant: true,
      ...(u.bodyStart && u.bodyEnd ? { bodyRange: { startLine: L(u.bodyStart), endLine: L(u.bodyEnd) } } : {}),
    };
    pf.uiHandlers.push(ui);
    if (u.handler) link.pendingRefs.push({ target: ui as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: u.handler, scope: scopeSym(u.scope) });
  }
  for (const j of raw.jobs ?? []) {
    const job = { name: j.name, schedule: j.schedule, framework: j.framework, handlerSymbolId: null as string | null, line: L(j.line) };
    pf.jobs.push(job);
    handlerFor(job as unknown as Record<string, unknown>, j.handler);
  }

  // ---- env, branches, errors, dynamic
  const seenEnv = new Set<string>();
  for (const [name, line] of raw.env ?? []) {
    const key = `${name}@${line}`;
    if (seenEnv.has(key)) continue;
    seenEnv.add(key);
    pf.envVars.push({ name, line: L(line) });
  }
  for (const b of raw.branches ?? []) {
    pf.branches.push({ symbolId: scopeId(b.scope) ?? fileId(path), condition: b.condition, line: L(b.line), outcome: b.outcome, ...(b.outcomeText ? { outcomeText: b.outcomeText } : {}), ...(b.statusCode ? { statusCode: b.statusCode } : {}) });
  }
  for (const e of raw.errors ?? []) pf.errorHandling.push({ symbolId: scopeId(e.scope) ?? fileId(path), kind: e.kind, line: L(e.line), text: e.text });
  // conditional arms and try regions with exact line ranges (an extractor that predates them reports none: leave undefined)
  if (raw.conditionals) {
    pf.conditionals = raw.conditionals.map((c) => {
      const symbolId = scopeId(c.scope) ?? fileId(path);
      const line = L(c.line);
      return {
        symbolId,
        kind: c.kind,
        line,
        condition: c.condition,
        arms: c.arms.map((a, i) => ({ id: `${symbolId}@${line}:${i}`, label: a.label, startLine: L(a.start), endLine: L(a.end), exits: a.exits })),
      };
    });
  }
  if (raw.tryRegions) {
    pf.tryRegions = raw.tryRegions.map((t) => ({
      symbolId: scopeId(t.scope) ?? fileId(path),
      tryStart: L(t.tryStart),
      tryEnd: L(t.tryEnd),
      catches: t.catches.map((c) => ({ startLine: L(c.start), endLine: L(c.end), param: c.param, types: c.types })),
      finally: t.finally ? { startLine: L(t.finally.start), endLine: L(t.finally.end) } : null,
    }));
  }
  for (const [line, description] of raw.dynamic ?? []) pf.dynamic.push({ line: L(line), description });

  pf.moduleDoc = raw.moduleDoc ?? null;
  pf.isMainModule = !!raw.isMain;
  link.mainCalls = raw.mainCalls ?? [];
  pf.exports = raw.allNames ?? pf.symbols.filter((s) => !s.parentId && s.exported).map((s) => s.name);

  // ---- structured extras: Airflow DAGs, LangGraph graphs, embedded SQL tables
  const extra: Record<string, unknown> = {};
  const dags = (raw.airflow ?? []).map((d) => ({
    dagId: d.dagId,
    schedule: d.schedule,
    line: L(d.line),
    handlerSymbolId: d.handler ? scopeId(d.handler) : null,
    tasks: d.tasks.map((t) => {
      const task: Record<string, unknown> = { taskId: t.taskId, callable: t.callable, line: L(t.line), operator: t.operator, callableSymbolId: t.callable ? scopeId(t.callable) : null };
      if (t.callable && !task.callableSymbolId) link.pendingRefs.push({ target: task, field: 'callableSymbolId', expr: t.callable, scope: null });
      return task;
    }),
    deps: d.deps,
  }));
  if (dags.length) {
    extra.airflow = dags[0];
    if (dags.length > 1) extra.airflowDags = dags;
  }
  const graphs = (raw.langgraph ?? []).map((g) => ({
    var: g.var,
    line: L(g.line),
    nodes: g.nodes.map((n) => {
      const node: Record<string, unknown> = { name: n.name, fn: n.fn, line: L(n.line), symbolId: scopeId(n.fn) };
      if (!node.symbolId) link.pendingRefs.push({ target: node, field: 'symbolId', expr: n.fn, scope: null });
      return node;
    }),
    edges: g.edges,
    conditional: g.conditional.map((c) => {
      const cond: Record<string, unknown> = { from: c.from, router: c.router, targets: c.targets, line: L(c.line), routerSymbolId: scopeId(c.router) };
      if (!cond.routerSymbolId) link.pendingRefs.push({ target: cond, field: 'routerSymbolId', expr: c.router, scope: null });
      return cond;
    }),
  }));
  if (graphs.length) {
    extra.langgraph = graphs[0];
    if (graphs.length > 1) extra.langgraphs = graphs;
  }
  if (tables.length) extra.tables = tables;
  if (Object.keys(extra).length) pf.extra = extra;
  return { parsed: pf, link };
}

/** A call written like a request to an AI model; the post-pass checks where the object it is called on comes from. */
function addAiSite(link: FileLink, call: ParsedCall, scope: SymbolInfo | null, followed: PyFollowed | null): void {
  const imported = call.callee.includes('.') ? undefined : link.bindings.get(call.callee);
  const single = imported && !imported.resolvedPath && isAiFunction(imported.specifier, imported.imported) ? imported.imported : null;
  const operation = aiOperation(call.callee) ?? single;
  if (!operation) return;
  const named = followed?.named ?? {};
  const loads = /(^|\.)(from_pretrained|SentenceTransformer|CrossEncoder)$/.test(operation) ? followed?.args?.[0] : undefined;
  link.aiSites.push({
    line: call.line,
    operation,
    receiver: single ? call.callee : call.callee.slice(0, -operation.length - 1),
    callee: call.callee,
    model: named.model ?? named.model_name ?? loads ?? named['**'] ?? NONE,
    scope,
  });
}

function addImports(pf: ParsedFile, link: FileLink, ctx: ResolverContext, path: string, imp: NonNullable<PyRaw['imports']>[number], L: (n: number) => number): void {
  const line = L(imp.line);
  const typeOnly = imp.typeOnly ? { typeOnly: true } : {};
  if (imp.kind === 'dynamic') {
    if (imp.dynamic) {
      pf.imports.push({ specifier: imp.module, names: [], line, kind: 'dynamic', resolvedPath: null, isExternal: false, packageName: null, isDynamic: true });
      return;
    }
    const r = resolvePythonModule(ctx, path, imp.module, 0);
    pf.imports.push({ specifier: imp.module, names: [], line, kind: 'dynamic', resolvedPath: r.resolvedPath, isExternal: !r.internal, packageName: r.internal ? null : pythonPackageName(imp.module), isDynamic: false });
    return;
  }
  if (imp.kind === 'import') {
    for (const [name, asname] of imp.names) {
      const r = resolvePythonModule(ctx, path, name, 0);
      pf.imports.push({ specifier: name, names: ['*'], line, kind: 'import', resolvedPath: r.resolvedPath, isExternal: !r.internal, packageName: r.internal ? null : pythonPackageName(name), isDynamic: false, ...typeOnly });
      const local = asname ?? name;
      link.bindings.set(local, { local, imported: '=', resolvedPath: r.resolvedPath, specifier: name, line });
    }
    return;
  }
  // from-import
  const dots = '.'.repeat(imp.level);
  const spec = `${dots}${imp.module}`;
  const base = resolvePythonModule(ctx, path, imp.module, imp.level);
  const internal = base.internal || imp.level > 0;
  const remaining: string[] = [];
  for (const [name, asname] of imp.names) {
    const local = asname ?? name;
    if (name === '*') {
      link.starImports.push(base.resolvedPath);
      remaining.push('*');
      continue;
    }
    // `from pkg import module` binds a submodule when one exists
    const sub = internal ? resolvePythonModule(ctx, path, imp.module ? `${imp.module}.${name}` : name, imp.level) : null;
    if (sub?.resolvedPath && sub.resolvedPath !== base.resolvedPath) {
      const subImp: ParsedImport = { specifier: imp.module ? `${spec}.${name}` : `${spec}${name}`, names: ['*'], line, kind: 'from-import', resolvedPath: sub.resolvedPath, isExternal: false, packageName: null, isDynamic: false, ...typeOnly };
      pf.imports.push(subImp);
      link.bindings.set(local, { local, imported: '=', resolvedPath: sub.resolvedPath, specifier: subImp.specifier, line });
      continue;
    }
    remaining.push(name);
    link.bindings.set(local, { local, imported: name, resolvedPath: base.resolvedPath, specifier: spec, line });
  }
  if (remaining.length || !imp.names.length) {
    pf.imports.push({
      specifier: spec,
      names: remaining,
      line,
      kind: 'from-import',
      resolvedPath: base.resolvedPath,
      isExternal: !internal,
      packageName: internal ? null : pythonPackageName(imp.module),
      isDynamic: false,
      ...typeOnly,
    });
  }
}
