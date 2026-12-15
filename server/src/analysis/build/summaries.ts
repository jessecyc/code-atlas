/**
 * Fact-based one-sentence summaries ("What is it?") for every node. Summaries are composed
 * only from deterministic facts (routes, handlers, symbols, edges, stores) - never from
 * guesses - e.g. "Express HTTP API exposing 4 routes under /api/tasks; reads and writes
 * SQLite database." Documented text (module docstrings) is used for files when present and
 * kept separately in node.documented.
 */
import type { ArchEdge, ArchNode } from '@codeatlas/shared';
import type { BuildContext } from './context.js';
import { storeFacts } from './externals.js';
import { moduleNameOf } from './resolve.js';
import { inNonProductDir } from './units.js';
import { basename, commonRoutePrefix, firstSentence, listText, plural, titleCase } from './util.js';

const FRAMEWORK_NAMES: Record<string, string> = {
  express: 'Express', fastify: 'Fastify', koa: 'Koa', hono: 'Hono', next: 'Next.js', nextjs: 'Next.js', flask: 'Flask',
  fastapi: 'FastAPI', django: 'Django', aiohttp: 'aiohttp', http: 'Node http', starlette: 'Starlette', nestjs: 'NestJS',
};

function sentence(parts: string[]): string {
  const p = parts.filter(Boolean);
  if (p.length === 0) return '';
  const s = p.join('; ');
  return s[0].toUpperCase() + s.slice(1) + (s.endsWith('.') ? '' : '.');
}

/** adjacency index built once per summary pass (avoids O(nodes x edges) scans) */
const adjacency = new WeakMap<BuildContext, { out: Map<string, ArchEdge[]>; in: Map<string, ArchEdge[]> }>();

function adj(ctx: BuildContext): { out: Map<string, ArchEdge[]>; in: Map<string, ArchEdge[]> } {
  let a = adjacency.get(ctx);
  if (!a) {
    a = { out: new Map(), in: new Map() };
    for (const e of ctx.edges.values()) {
      (a.out.get(e.source) ?? a.out.set(e.source, []).get(e.source)!).push(e);
      (a.in.get(e.target) ?? a.in.set(e.target, []).get(e.target)!).push(e);
    }
    adjacency.set(ctx, a);
  }
  return a;
}

function outgoing(ctx: BuildContext, id: string): { kind: string; target: ArchNode; data?: string; label: string }[] {
  const out: { kind: string; target: ArchNode; data?: string; label: string }[] = [];
  for (const e of adj(ctx).out.get(id) ?? []) {
    const t = ctx.nodes.get(e.target);
    if (t) out.push({ kind: e.kind, target: t, data: e.data, label: e.label });
  }
  return out;
}

function incoming(ctx: BuildContext, id: string): { kind: string; source: ArchNode }[] {
  const out: { kind: string; source: ArchNode }[] = [];
  for (const e of adj(ctx).in.get(id) ?? []) {
    const s = ctx.nodes.get(e.source);
    if (s) out.push({ kind: e.kind, source: s });
  }
  return out;
}

/** "reads and writes SQLite database (tasks)", "calls Anthropic API (Claude)" ... */
function resourcePhrases(ctx: BuildContext, id: string): string[] {
  const out = outgoing(ctx, id);
  const phrases: string[] = [];
  const byTarget = new Map<string, { node: ArchNode; kinds: Set<string>; data: Set<string> }>();
  for (const o of out) {
    if (o.kind === 'configures' && o.label.startsWith('defines') && o.target.id.startsWith('store:')) {
      phrases.push(`defines the schema of ${o.target.name}${o.data ? ` (${listText(o.data.split(', '), 4)})` : ''}`);
      continue;
    }
    if (!['reads', 'writes', 'uses', 'publishes', 'consumes', 'invokes-ai', 'http'].includes(o.kind)) continue;
    if (o.kind === 'http' && !o.target.external) continue;
    const entry = byTarget.get(o.target.id) ?? { node: o.target, kinds: new Set<string>(), data: new Set<string>() };
    entry.kinds.add(o.kind);
    // model calls are summarized by the SDK operation (label), not by the request fields (data)
    if (o.kind === 'invokes-ai') {
      const ops = o.label.replace(/^invokes\s+/, '');
      if (ops && ops !== 'model') entry.data.add(ops);
    } else if (o.data) for (const d of o.data.split(', ')) entry.data.add(d);
    byTarget.set(o.target.id, entry);
  }
  for (const { node, kinds, data } of byTarget.values()) {
    const d = data.size ? ` (${listText([...data], 3)})` : '';
    if (kinds.has('reads') && kinds.has('writes')) phrases.push(`reads and writes ${node.name}${d}`);
    else if (kinds.has('writes')) phrases.push(`writes to ${node.name}${d}`);
    else if (kinds.has('reads')) phrases.push(`reads from ${node.name}${d}`);
    else if (kinds.has('publishes')) phrases.push(`publishes to ${node.name}${d}`);
    else if (kinds.has('consumes')) phrases.push(`consumes from ${node.name}${d}`);
    else if (kinds.has('invokes-ai')) phrases.push(`calls ${node.name}${d}`);
    else if (kinds.has('http')) phrases.push(`calls external ${node.name}`);
    else phrases.push(`uses ${node.name}`);
  }
  return phrases.slice(0, 4);
}

/**
 * Product code of a node: source/notebook files that are not test helpers (test-suite members) or
 * auxiliary (fixtures). Routes, handlers and frameworks registered only in tests never describe a unit
 * (the same files unitStats uses to decide the unit kind).
 */
function productFiles(ctx: BuildContext, files: string[], root: string | null = null): string[] {
  const product = files.filter((p) => {
    const f = ctx.files.get(p);
    if (!f || !['source', 'notebook'].includes(f.inv.fileClass) || f.inv.auxiliary) return false;
    const comp = f.inv.mappedNodeId ? ctx.nodes.get(f.inv.mappedNodeId) : undefined;
    return comp?.kind !== 'test-suite';
  });
  // code in docs/examples/fixtures directories of the unit does not describe it (unless that is all there is)
  if (root === null) return product;
  const own = product.filter((p) => !inNonProductDir(p, root));
  return own.length ? own : product;
}

function unitSummary(ctx: BuildContext, n: ArchNode): string {
  const root = ctx.units.find((u) => u.id === n.id)?.root ?? null;
  const parsed = productFiles(ctx, n.files, root).map((p) => ctx.parsedByPath.get(p)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const routes = parsed.flatMap((p) => p.routes.filter((r) => r.method.toUpperCase() !== 'USE'));
  const frameworks = [...new Set(routes.map((r) => FRAMEWORK_NAMES[r.framework?.toLowerCase()] ?? (r.framework && r.framework !== 'other' ? titleCase(r.framework) : '')).filter(Boolean))];
  const parts: string[] = [];
  const codeFiles = productFiles(ctx, n.files, root).length;
  switch (n.kind) {
    case 'service': {
      const prefix = commonRoutePrefix(routes.map((r) => r.path));
      if (routes.length === 0) parts.push('HTTP server whose request handling is written in code (no declarative routes were recognised)');
      else parts.push(`${frameworks.length ? frameworks.join('/') + ' ' : ''}HTTP API exposing ${plural(routes.length, 'route')}${prefix ? ` under ${prefix}` : ''}`);
      break;
    }
    case 'client': {
      const ui = parsed.reduce((s, p) => s + p.uiHandlers.length, 0);
      const comps = parsed.reduce((s, p) => s + p.symbols.filter((x) => x.kind === 'component').length, 0);
      const http = outgoing(ctx, n.id).filter((o) => o.kind === 'http' && !o.target.external);
      parts.push(comps > 0 ? `Web UI with ${plural(comps, 'component')}` : ui > 0 ? `Browser client with ${plural(ui, 'UI event handler')}` : 'Client-side code');
      if (http.length) parts.push(`calls ${listText(http.map((h) => h.target.name))} over HTTP (${http.map((h) => h.label).join(', ')})`);
      break;
    }
    case 'worker': {
      const jobs = parsed.reduce((s, p) => s + p.jobs.length, 0);
      const consumers = parsed.flatMap((p) => p.messaging.filter((m) => m.kind === 'consume').map((m) => m.channel ?? m.via));
      parts.push(consumers.length ? `Background worker consuming ${listText(consumers)}` : `Background worker running ${plural(jobs, 'job')}`);
      break;
    }
    case 'pipeline': {
      const jobs = parsed.flatMap((p) => p.jobs.map((j) => j.name));
      parts.push(jobs.length ? `Data pipeline defining ${plural(jobs.length, 'job/DAG')} (${listText(jobs)})` : `Data pipeline code (${plural(codeFiles, 'file')})`);
      break;
    }
    case 'cli': {
      const cmds = parsed.flatMap((p) => p.cliCommands.map((c) => c.name));
      const mains = parsed.filter((p) => p.isMainModule).length;
      parts.push(cmds.length ? `Command-line tool with ${plural(cmds.length, 'command')} (${listText(cmds)})` : `Runnable scripts (${plural(mains || codeFiles, 'entry module')})`);
      break;
    }
    case 'notebook':
      parts.push(`${plural(codeFiles, 'notebook/analysis file')}`);
      break;
    default: {
      const exports = parsed.reduce((s, p) => s + p.exports.length, 0);
      parts.push(`Library of ${plural(codeFiles, 'module')}${exports ? ` exporting ${plural(exports, 'symbol')}` : ''}`);
    }
  }
  parts.push(...resourcePhrases(ctx, n.id));
  const used = incoming(ctx, n.id).filter((i) => (i.kind === 'calls' || i.kind === 'imports') && i.source.level === 'A1');
  if (used.length) parts.push(`used by ${listText(used.map((u) => u.source.name))}`);
  return sentence(parts);
}

function componentSummary(ctx: BuildContext, n: ArchNode): string {
  const parsed = n.files.map((p) => ctx.parsedByPath.get(p)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const parts: string[] = [];
  if (n.kind === 'test-suite') {
    const targets = outgoing(ctx, n.id).filter((o) => o.kind === 'tests').map((o) => o.target.name);
    return sentence([`${plural(n.files.length, 'test file')}${targets.length ? ` exercising ${listText(targets)}` : ''}`]);
  }
  if (n.kind === 'config' || n.kind === 'deployment') {
    const names = n.files.map((p) => basename(p));
    return sentence([`${plural(n.files.length, 'file')}: ${listText(names, 4)}`, n.kind === 'deployment' ? 'configuration only, not observed deployment' : '']);
  }
  if (n.files.length === 0) {
    // container of split sub-directory components
    const kids = [...ctx.nodes.values()].filter((x) => x.parentId === n.id && x.level === 'A2');
    if (kids.length) {
      const users = incoming(ctx, n.id).filter((i) => (i.kind === 'calls' || i.kind === 'imports' || i.kind === 'http') && i.source.level === 'A2' && i.source.kind !== 'test-suite');
      return sentence([
        `groups ${plural(kids.length, 'sub-component')} (${listText(kids.map((k) => k.name), 4)}) with ${plural(n.fileCount, 'file')}`,
        ...resourcePhrases(ctx, n.id),
        users.length ? `used by ${listText(users.map((u) => u.source.name), 3)}` : '',
      ]);
    }
  }
  const routes = parsed.flatMap((p) => p.routes.filter((r) => r.method.toUpperCase() !== 'USE').map((r) => `${r.method.toUpperCase()} ${r.path}`));
  const ui = parsed.flatMap((p) => p.uiHandlers.map((h) => `${h.event}${h.element ? ` on ${h.element}` : ''}`));
  if (routes.length) parts.push(`defines ${plural(routes.length, 'HTTP route')} (${listText(routes, 3)})`);
  if (ui.length) parts.push(`handles ${plural(ui.length, 'UI event')} (${listText(ui, 2)})`);
  if (!routes.length && !ui.length) {
    const syms = parsed.flatMap((p) => p.symbols.filter((s) => ['function', 'class', 'component'].includes(s.kind) && !s.parentId));
    parts.push(`${plural(n.files.length, 'file')}${syms.length ? ` defining ${listText(syms.map((s) => s.name), 3)}` : ''}`);
  }
  const mains = parsed.filter((p) => p.isMainModule).map((p) => basename(p.path));
  if (mains.length) parts.push(`contains the entry point${mains.length > 1 ? 's' : ''} ${listText(mains)}`);
  const uses = outgoing(ctx, n.id).filter((o) => (o.kind === 'calls' || o.kind === 'imports') && o.target.level === 'A2' && o.target.kind !== 'crosscutting');
  if (uses.length) parts.push(`uses ${listText(uses.map((u) => u.target.name), 3)}`);
  parts.push(...resourcePhrases(ctx, n.id));
  const users = incoming(ctx, n.id).filter((i) => (i.kind === 'calls' || i.kind === 'imports' || i.kind === 'http') && i.source.level === 'A2' && i.source.kind !== 'test-suite');
  if (users.length) parts.push(`used by ${listText(users.map((u) => u.source.name), 3)}`);
  return sentence(parts);
}

function fileSummary(ctx: BuildContext, n: ArchNode): string {
  const path = n.files[0];
  const entry = ctx.files.get(path);
  const p = entry?.parsed;
  if (p?.moduleDoc) return firstSentence(p.moduleDoc, 220);
  if (!p) return sentence([`${entry?.inv.fileClass ?? 'file'}${entry?.inv.language ? ` (${entry.inv.language})` : ''}${entry?.inv.status === 'analyzed' ? '' : `, ${entry?.inv.status ?? 'inventoried'}`}`]);
  const parts: string[] = [];
  const routes = p.routes.filter((r) => r.method.toUpperCase() !== 'USE').map((r) => `${r.method.toUpperCase()} ${r.path}`);
  if (routes.length) parts.push(`defines ${plural(routes.length, 'route')} (${listText(routes, 3)})`);
  if (p.uiHandlers.length) parts.push(`handles ${plural(p.uiHandlers.length, 'UI event')}`);
  if (p.cliCommands.length) parts.push(`defines CLI command${p.cliCommands.length > 1 ? 's' : ''} ${listText(p.cliCommands.map((c) => c.name))}`);
  if (p.jobs.length) parts.push(`defines ${plural(p.jobs.length, 'job')}`);
  if (!routes.length) {
    const syms = p.symbols.filter((s) => ['function', 'class', 'component'].includes(s.kind) && !s.parentId);
    if (syms.length) parts.push(`defines ${listText(syms.map((s) => s.name), 3)}`);
  }
  const internal = [...new Set(p.imports.filter((i) => !i.isExternal && i.resolvedPath).map((i) => moduleNameOf(i)))];
  if (internal.length) parts.push(`uses ${listText(internal, 3)}`);
  parts.push(...resourcePhrases(ctx, n.id).slice(0, 2));
  const http = p.httpCalls.filter((h) => h.url).map((h) => `${h.method ?? 'GET'} ${h.url}`);
  if (http.length && !parts.some((x) => x.startsWith('calls external'))) parts.push(`sends ${plural(http.length, 'HTTP request')}`);
  if (p.isMainModule) parts.push('entry point (main module or page)');
  if (parts.length === 0) parts.push(`${entry?.inv.fileClass ?? 'file'}${entry?.inv.language ? ` (${entry.inv.language})` : ''}`);
  return sentence(parts);
}

function symbolSummary(ctx: BuildContext, n: ArchNode): string {
  const sym = ctx.symbolById.get(n.id);
  if (!sym) return n.summary;
  if (sym.doc) return firstSentence(sym.doc, 200);
  const parts: string[] = [];
  const p = ctx.parsedByPath.get(sym.path);
  const routes = (p?.routes ?? []).filter((r) => r.handlerSymbolId === sym.id).map((r) => `${r.method.toUpperCase()} ${r.path}`);
  if (routes.length) parts.push(`handles ${listText(routes)}`);
  const callees = sym.calls.map((c) => ctx.symbolById.get(c)?.qualifiedName).filter((x): x is string => Boolean(x));
  if (callees.length) parts.push(`calls ${listText(callees, 3)}`);
  parts.push(...resourcePhrases(ctx, n.id).slice(0, 2));
  if (parts.length === 0) parts.push(`${sym.kind} ${sym.qualifiedName}${sym.exported ? ' (exported)' : ''}`);
  return sentence(parts);
}

function storeSummary(ctx: BuildContext, n: ArchNode): string {
  const facts = storeFacts.get(ctx)?.get(n.id);
  const users = new Set(incoming(ctx, n.id).filter((i) => i.source.level === 'A3').map((i) => i.source.id));
  const vias = facts ? [...facts.vias].filter((v) => !v.startsWith('compose:') && v !== 'schema') : [];
  const tables = facts ? [...facts.tables] : [];
  const parts: string[] = [];
  if (users.size > 0) parts.push(`${n.name} accessed from ${plural(users.size, 'file')}${vias.length ? ` via ${listText(vias)}` : ''}`);
  else parts.push(`${n.name}${n.evidence.status === 'inferred' ? ' (no data-access code found)' : ''}`);
  if (tables.length) parts.push(`${n.kind === 'queue' ? 'channels' : 'tables/keys'}: ${listText(tables, 5)}`);
  const compose = facts ? [...facts.vias].filter((v) => v.startsWith('compose:')).map((v) => v.slice(8)) : [];
  if (compose.length) parts.push(`declared as Compose image ${listText(compose)} (configuration only)`);
  return sentence(parts);
}

function externalSummary(ctx: BuildContext, n: ArchNode): string {
  const users = new Set(incoming(ctx, n.id).filter((i) => i.source.level === 'A3').map((i) => i.source.id));
  const what = n.kind === 'ai-service' ? 'external AI model service' : 'external system';
  return sentence([`${n.name}: ${what} (black box - its implementation is not in the snapshot)`, users.size ? `called from ${plural(users.size, 'file')}` : '']);
}

function systemSummary(ctx: BuildContext, n: ArchNode): string {
  const units = [...ctx.nodes.values()].filter((x) => x.level === 'A1' && x.parentId === n.id && !x.id.startsWith('store:'));
  const stores = [...ctx.nodes.values()].filter((x) => x.id.startsWith('store:'));
  const externals = [...ctx.nodes.values()].filter((x) => x.external);
  const files = [...ctx.files.values()].filter((f) => f.inv.mappedNodeId).length;
  return sentence([
    `${plural(units.length, 'system unit')} (${listText(units.map((u) => `${u.name} [${u.kind}]`), 4)})`,
    stores.length ? `${plural(stores.length, 'data store')} (${listText(stores.map((s) => s.name), 3)})` : '',
    externals.length ? `${plural(externals.length, 'external system')} (${listText(externals.map((s) => s.name), 3)})` : '',
    `${plural(files, 'mapped file')}`,
  ]);
}

/** Fill node.summary (only where empty) and childCount / fileCount. */
export function writeSummaries(ctx: BuildContext): void {
  adjacency.delete(ctx);
  // childCount / fileCount
  const children = new Map<string, ArchNode[]>();
  for (const n of ctx.nodes.values()) {
    if (!n.parentId) continue;
    const list = children.get(n.parentId) ?? [];
    list.push(n);
    children.set(n.parentId, list);
  }
  for (const n of ctx.nodes.values()) {
    n.childCount = children.get(n.id)?.length ?? 0;
    if (n.level === 'A0' && n.kind === 'system') n.fileCount = [...ctx.files.values()].filter((f) => f.inv.mappedNodeId).length;
    else if (n.level === 'A1' || n.level === 'A2') n.fileCount = n.files.filter((p) => ctx.files.get(p)?.inv.mappedNodeId).length;
    else if (n.level === 'A3') n.fileCount = 1;
  }
  // nested components: parents count the files of all nested components (any depth; split
  // containers have no files of their own)
  const own = new Map<string, number>();
  for (const n of ctx.nodes.values()) if (n.level === 'A2') own.set(n.id, n.fileCount);
  const total = (id: string, seen: Set<string>): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    return (own.get(id) ?? 0) + (children.get(id) ?? []).filter((c) => c.level === 'A2').reduce((s, c) => s + total(c.id, seen), 0);
  };
  for (const n of ctx.nodes.values()) if (n.level === 'A2') n.fileCount = total(n.id, new Set());

  for (const n of ctx.nodes.values()) {
    if (n.summary) continue;
    try {
      if (n.kind === 'system') n.summary = systemSummary(ctx, n);
      else if (n.id.startsWith('store:')) n.summary = storeSummary(ctx, n);
      else if (n.external) n.summary = externalSummary(ctx, n);
      else if (n.level === 'A1') n.summary = unitSummary(ctx, n);
      else if (n.level === 'A2') n.summary = componentSummary(ctx, n);
      else if (n.level === 'A3') n.summary = fileSummary(ctx, n);
      else if (n.level === 'A4') n.summary = symbolSummary(ctx, n);
    } catch {
      n.summary = '';
    }
    if (!n.summary) n.summary = `${titleCase(n.kind)} ${n.name}.`;
  }
}
