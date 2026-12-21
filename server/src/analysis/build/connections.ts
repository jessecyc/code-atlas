/**
 * Connections between parts that do not import each other:
 *  - requests of a page or program to an address another part answers (`http` edges),
 *  - one part starting a program of another (`uses` edges with the label "starts"),
 *  - a part that knows the public address of another one, read from the project's own settings.
 *
 * Every edge carries the line on both sides. When several servers answer the same address, all of them are
 * connected; catch-all addresses never count, because they match everything.
 */
import type { ParsedCall, ParsedFile, ParsedHttpCall, ParsedRoute } from '@codeatlas/shared';
import type { BuildContext, EdgeInit, Proof, UnitInfo } from './context.js';
import { safeMatchRoute } from './routes.js';
import { functionAt, insideString, ValueTracer, type CodeText } from './trace.js';
import { hostingOf, productCode } from './units.js';
import { basename, dirname, plural, segments } from './util.js';

interface RouteAt {
  route: ParsedRoute;
  path: string;
  unit: string | undefined;
}

/** the shared matcher scores 0..1; below this a part of the address is only a guess */
const MATCHES = 0.6;
/** every written part of the address is the same on both sides */
const SAME = 0.9;

/** "*", "{path:path}", "[...slug]", a regular expression: an address that answers whatever nothing else answers */
export function isCatchAll(path: string): boolean {
  return /\*|:path\}|<path:|\[\.\.\.|^\/\^|\(\?/.test(path);
}

/** `/api/update${force ? "?force=1" : ""}`: what is added behind the address is not part of it */
function withoutAddedQuery(url: string): string {
  return url.replace(/\$\{[^{}]*[?&][^{}]*\}(["'`]?)$/, '$1');
}

function isTestFile(ctx: BuildContext, path: string): boolean {
  const f = ctx.files.get(path);
  return f?.inv.fileClass === 'test' || ctx.nodes.get(f?.inv.mappedNodeId ?? '')?.kind === 'test-suite';
}

const mappedFiles = (ctx: BuildContext): ParsedFile[] => ctx.parsedFiles().filter((p) => ctx.files.get(p.path)?.inv.mappedNodeId && !isTestFile(ctx, p.path));

/** Create the edge between two places at every level that exists: function, file, folder, part. */
function connect(ctx: BuildContext, from: Proof & { symbolId: string | null }, to: Proof & { symbolId: string | null }, spec: Omit<EdgeInit, 'source' | 'target' | 'refs'>): void {
  const levels = (x: Proof & { symbolId: string | null }) => {
    const comp = ctx.componentOfFile.get(x.path);
    return [x.symbolId, `file:${x.path}`, comp, comp ? ctx.topComponentOf(comp) : null, ctx.unitOfFile.get(x.path)];
  };
  const refs = [ctx.ref(from.path, from.line), ctx.ref(to.path, to.line)];
  const targets = levels(to);
  const done = new Set<string>();
  levels(from).forEach((source, i) => {
    const target = targets[i];
    const key = `${source}|${target}`;
    if (!source || !target || source === target || done.has(key) || !ctx.nodes.has(source) || !ctx.nodes.has(target)) return;
    done.add(key);
    ctx.addEdge({ ...spec, source, target, refs });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------------------------

/** an address of another host is an outside service (hosts.ts) */
const isOutside = (url: string): boolean => /^['"`]?https?:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/i.test(url);

export function buildHttpEdges(ctx: BuildContext): void {
  const routes: RouteAt[] = mappedFiles(ctx).flatMap((p) =>
    p.routes.filter((r) => r.method.toUpperCase() !== 'USE' && !isCatchAll(r.path)).map((route) => ({ route, path: p.path, unit: ctx.unitOfFile.get(p.path) })),
  );
  if (routes.length === 0) return;
  const open: { file: ParsedFile; call: ParsedHttpCall }[] = [];
  for (const file of mappedFiles(ctx)) {
    for (const call of file.httpCalls) {
      if (call.addressFromCaller || (call.url && isOutside(call.url))) continue;
      const found = call.url ? answering(ctx, file, call, routes) : [];
      if (found.length === 0) open.push({ file, call });
      for (const { at, score } of found) connectRequest(ctx, file, call, at, score);
    }
  }
  connectOnlyServer(ctx, open);
}

/** The best route of every part that answers the address; the part of the page itself comes first. */
function answering(ctx: BuildContext, file: ParsedFile, call: ParsedHttpCall, routes: RouteAt[]): { at: RouteAt; score: number }[] {
  const url = withoutAddedQuery(call.url!);
  const scored = routes
    .filter((r) => r.path !== file.path)
    .map((at) => ({ at, score: safeMatchRoute(ctx, url, call.method, at.route.path, at.route.method) }))
    .filter((x) => x.score >= MATCHES);
  const best = Math.max(...scored.map((x) => x.score), 0);
  const ties = scored.filter((x) => Math.abs(x.score - best) < 1e-6);
  const own = ties.filter((x) => x.at.unit === ctx.unitOfFile.get(file.path));
  const perUnit = new Map<string | undefined, { at: RouteAt; score: number }>();
  for (const t of own.length ? own : ties) if (!perUnit.has(t.at.unit)) perUnit.set(t.at.unit, t);
  return [...perUnit.values()];
}

function connectRequest(ctx: BuildContext, file: ParsedFile, call: ParsedHttpCall, at: RouteAt, score: number): void {
  const label = `${at.route.method.toUpperCase()} ${at.route.path}`;
  const body = documentedBody(ctx, at.path, at.route.line);
  connect(ctx, { path: file.path, line: call.line, symbolId: call.fromSymbolId }, { path: at.path, line: at.route.line, symbolId: at.route.handlerSymbolId }, {
    kind: 'http',
    label,
    ...(body ? { data: `${label} body ${body} (documented)` } : {}),
    protocol: 'HTTP',
    rationale: score >= SAME ? `The address is answered by ${label}.` : `Part of the address is filled in while the app runs; ${label} fits it best.`,
  });
}

/** text of the connection when the address of a request is not written down */
export const ADDRESS_AT_RUNTIME = 'addresses are put together while it runs';

/**
 * Requests whose address is put together while the program runs. With exactly one part that answers requests and a
 * page that contacts nobody else, they go there; otherwise nothing is drawn.
 */
function connectOnlyServer(ctx: BuildContext, open: { file: ParsedFile; call: ParsedHttpCall }[]): void {
  const servers = ctx.units.filter((u) => u.scope === 'product' && u.tags.includes('http-api'));
  const first = servers.length === 1 ? firstRoute(ctx, servers[0]) : null;
  /** pages connected here */
  const known = new Set<string>();
  let unknown = 0;
  for (const { file, call } of open) {
    const from = ctx.unitOfFile.get(file.path);
    const page = ctx.units.find((u) => u.id === from);
    if (!page || page.kind !== 'client') continue;
    const contacts = [...ctx.edges.values()].filter((e) => e.source === page.id && (e.kind === 'http' || e.kind === 'invokes-ai') && e.label !== ADDRESS_AT_RUNTIME).map((e) => e.target);
    // other requests of this page already show the connection
    if (first && contacts.includes(servers[0].id) && !known.has(page.id)) continue;
    if (!first || contacts.some((id) => id !== servers[0].id)) {
      unknown++;
      continue;
    }
    known.add(page.id);
    connect(ctx, { path: file.path, line: call.line, symbolId: call.fromSymbolId }, { ...first, symbolId: null }, { kind: 'http', label: ADDRESS_AT_RUNTIME, protocol: 'HTTP' });
  }
  if (unknown > 0) ctx.uncertain(`${plural(unknown, 'request')} of a page ${unknown === 1 ? 'has' : 'have'} an address that is put together while it runs, so it is not known who answers.`);
}

function firstRoute(ctx: BuildContext, unit: UnitInfo): Proof | null {
  for (const f of productCode(ctx, unit)) {
    const r = f.parsed?.routes.find((x) => x.method.toUpperCase() !== 'USE');
    if (r) return { path: f.inv.path, line: r.line };
  }
  return null;
}

/**
 * Request body documented in the comment directly above a route registration, e.g.
 * "POST /api/tasks - create a task from { title, notes?, priority? }" -> "{title; notes?; priority?}"
 * (separators use ';' so the fragment survives list joining). Null when nothing is documented.
 */
function documentedBody(ctx: BuildContext, path: string, line: number): string | null {
  const text = ctx.files.get(path)?.content;
  if (!text || line < 2) return null;
  const lines = text.split(/\r?\n/);
  const block: string[] = [];
  for (let i = line - 2; i >= 0 && i >= line - 8; i--) {
    const t = lines[i].trim();
    if (!/^(\/\*\*?|\*|\/\/|#)/.test(t) && !t.endsWith('*/')) break;
    block.unshift(t.replace(/^(\/\*\*?|\*\/|\*|\/\/+|#+)\s?/, '').replace(/\*\/$/, ''));
    if (/^\/\*/.test(t)) break;
  }
  const m = /\{\s*([\w?]+(?:\s*[,;]\s*[\w?]+){0,11})\s*\}/.exec(block.join(' '));
  return m ? `{${m[1].split(/\s*[,;]\s*/).join('; ')}}` : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Programs started by other programs
// ---------------------------------------------------------------------------------------------------------------

const START_CALL = /(^|\.)(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork|Popen|run|call|check_call|check_output|create_subprocess_exec|create_subprocess_shell)$/;
const START_PACKAGE = /^((node:)?child_process|execa|cross-spawn|zx|(python:)?(subprocess|asyncio))$/;

function startsProgram(code: CodeText, call: ParsedCall): boolean {
  return START_CALL.test(call.callee) && code.parsed.imports.some((i) => START_PACKAGE.test(i.packageName ?? i.specifier));
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** how a file of another part is named in code: "server/index.js", "server", "index.js" in a path join, or -m package */
function namesProgram(path: string): RegExp {
  if (basename(path) === '__main__.py') return new RegExp(`(["'])-m\\1\\s*,\\s*(["'])${escapeRe(basename(dirname(path)))}\\2`);
  const separator = `(?:["'\`]\\s*[,/]\\s*["'\`]|/|\\\\\\\\)`;
  return new RegExp(`["'\`](?:\\.{1,2}/)*${segments(path).map(escapeRe).join(separator)}["'\`]`);
}

/** "starts": the path of a program in another part reaches a call that starts a process. */
export function buildStartEdges(ctx: BuildContext): void {
  const programs = ctx.units
    .filter((u) => u.scope === 'product')
    .flatMap((u) => productCode(ctx, u).filter((f) => f.parsed?.isMainModule && !/\.html?$/i.test(f.inv.path)).map((f) => ({ unit: u.id, path: f.inv.path, named: namesProgram(f.inv.path) })));
  const tracer = new ValueTracer(ctx, { isCall: startsProgram });
  for (const p of mappedFiles(ctx)) {
    const unit = ctx.unitOfFile.get(p.path);
    const code = unit && p.calls.some((c) => START_CALL.test(c.callee)) ? tracer.file(p.path) : null;
    if (!code) continue;
    for (const program of programs.filter((x) => x.unit !== unit)) {
      const place = startPlace(tracer, code, program.named) ?? p.processStarts?.find((s) => s.script === program.path)?.line ?? null;
      if (place === null) continue;
      const line = ctx.parsedByPath.get(program.path)?.cliCommands[0]?.line ?? 1;
      connect(ctx, { path: p.path, line: place, symbolId: functionAt(ctx, p.path, place)?.id ?? null }, { path: program.path, line, symbolId: null }, { kind: 'uses', label: 'starts', data: basename(program.path), protocol: 'process' });
    }
  }
}

function startPlace(tracer: ValueTracer, code: CodeText, named: RegExp): number | null {
  for (let i = 0; i < code.lines.length; i++) {
    const m = named.exec(code.lines[i]);
    if (m && insideString(code.lines[i], m.index + 1, code.parsed.language === 'python') && tracer.callFor(code, i + 1, m.index)) return i + 1;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Parts that run elsewhere
// ---------------------------------------------------------------------------------------------------------------

/**
 * A part set up for a hosting service is reached at an address that starts with its configured name. When the
 * project's own settings hold that address, the part that reads the setting knows where it is.
 */
export function buildHostedEdges(ctx: BuildContext): void {
  for (const hosted of ctx.units.filter((u) => u.tags.includes('hosted'))) {
    const settings = ctx.eligibleFiles().find((f) => dirname(f.inv.path) === hosted.root && hostingOf(f.inv.path));
    const name = /^\s*"?name"?\s*[=:]\s*"([\w-]+)"/m.exec(settings?.content ?? '')?.[1];
    const setting = name ? settingWithHost(ctx, name) : null;
    if (!settings || !setting) continue;
    for (const p of mappedFiles(ctx)) {
      const unit = ctx.unitOfFile.get(p.path);
      if (!unit || unit === hosted.id) continue;
      const line = (ctx.files.get(p.path)?.content ?? '').split('\n').findIndex((l) => new RegExp(`(?:\\.|\\[?["'])${setting.key}\\b`).test(l)) + 1;
      if (line === 0) continue;
      connect(ctx, { path: p.path, line, symbolId: functionAt(ctx, p.path, line)?.id ?? null }, { path: settings.inv.path, line: 1, symbolId: null }, { kind: 'uses', label: 'has the address of', data: `${setting.path}:${setting.line}`, protocol: 'HTTP' });
      const edge = ctx.edges.get(`uses|${unit}|${hosted.id}`);
      edge?.evidence.refs.push(ctx.ref(setting.path, setting.line));
    }
  }
}

function settingWithHost(ctx: BuildContext, name: string): (Proof & { key: string }) | null {
  const address = new RegExp(`["']?([\\w.-]{4,})["']?\\s*[:=]\\s*["']?https?://${escapeRe(name)}\\.`);
  for (const f of ctx.eligibleFiles()) {
    if (!['config', 'manifest'].includes(f.inv.fileClass) || !f.content?.includes(`//${name}.`)) continue;
    const lines = f.content.split('\n');
    const i = lines.findIndex((l) => address.test(l));
    if (i >= 0) return { path: f.inv.path, line: i + 1, key: address.exec(lines[i])![1] };
  }
  return null;
}
