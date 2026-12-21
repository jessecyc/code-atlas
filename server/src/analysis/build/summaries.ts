/**
 * One line of counted facts for every node ("Answers 4 addresses under /api/tasks; reads and saves SQLite
 * database"). Facts only: what the author wrote about a file or folder stands beside it as a quote
 * (node.documented), and what something is for is not guessed.
 */
import type { ArchEdge, ArchNode, ParsedFile } from '@codeatlas/shared';
import { isFolderEntry } from '../inventory.js';
import type { BuildContext } from './context.js';
import { storeFacts } from './externals.js';
import { inNonProductDir, isScheduledJob } from './units.js';
import { basename, commonRoutePrefix, listText, plural } from './util.js';

function sentence(parts: string[]): string {
  const s = parts.filter(Boolean).join('; ');
  return s ? `${s[0].toUpperCase()}${s.slice(1)}${s.endsWith('.') ? '' : '.'}` : '';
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

function outgoing(ctx: BuildContext, id: string): { edge: ArchEdge; target: ArchNode }[] {
  return (adj(ctx).out.get(id) ?? []).flatMap((edge) => {
    const target = ctx.nodes.get(edge.target);
    return target ? [{ edge, target }] : [];
  });
}

function sourcesOf(ctx: BuildContext, id: string, kinds: ArchEdge['kind'][], level: ArchNode['level']): ArchNode[] {
  const nodes = (adj(ctx).in.get(id) ?? []).filter((e) => kinds.includes(e.kind)).map((e) => ctx.nodes.get(e.source));
  return [...new Set(nodes.filter((n): n is ArchNode => n?.level === level))];
}

/** "reads and saves SQLite database", "sends requests to GitHub" ... */
function resourcePhrases(ctx: BuildContext, id: string): string[] {
  const byTarget = new Map<string, { node: ArchNode; kinds: Set<string> }>();
  for (const { edge, target } of outgoing(ctx, id)) {
    if (!target.id.startsWith('store:') && !target.external) continue;
    const entry = byTarget.get(target.id) ?? { node: target, kinds: new Set<string>() };
    entry.kinds.add(edge.kind);
    byTarget.set(target.id, entry);
  }
  return [...byTarget.values()].slice(0, 4).map(({ node, kinds }) => `${phraseFor(node, kinds)} ${node.name}`);
}

function phraseFor(target: ArchNode, kinds: Set<string>): string {
  if (target.external) return 'sends requests to';
  if (kinds.has('reads') && kinds.has('writes')) return 'reads and saves';
  if (kinds.has('writes')) return 'saves to';
  if (kinds.has('reads')) return 'reads';
  if (kinds.has('publishes')) return 'sends messages through';
  if (kinds.has('consumes')) return 'receives messages from';
  return kinds.has('configures') ? 'defines the tables of' : 'uses';
}

/** Program code of a node without tests, examples and docs, which would describe something else. */
function productFacts(ctx: BuildContext, files: string[], root = ''): { files: number; parsed: ParsedFile[] } {
  const product = files.filter((p) => {
    const f = ctx.files.get(p);
    const comp = ctx.nodes.get(f?.inv.mappedNodeId ?? '');
    return f !== undefined && ['source', 'notebook'].includes(f.inv.fileClass) && !f.inv.auxiliary && comp?.kind !== 'test-suite' && !inNonProductDir(p, root);
  });
  return { files: product.length, parsed: product.flatMap((p) => ctx.parsedByPath.get(p) ?? []) };
}

/** what a group of files provably does, as counts */
function workFacts(parsed: ParsedFile[]): string[] {
  const count = (of: (p: ParsedFile) => number) => parsed.reduce((n, p) => n + of(p), 0);
  const routes = parsed.flatMap((p) => p.routes.filter((r) => r.method.toUpperCase() !== 'USE').map((r) => r.path));
  const components = count((p) => p.symbols.filter((s) => s.kind === 'component').length);
  const commands = [...new Set(parsed.flatMap((p) => p.cliCommands.map((c) => c.name)))].filter((c) => c !== '__main__');
  const jobs = parsed.flatMap((p) => p.jobs.filter(isScheduledJob).map((j) => j.name));
  const prefix = commonRoutePrefix(routes);
  return [
    routes.length ? `answers ${plural(routes.length, 'address', 'addresses')}${prefix ? ` under ${prefix}` : ''}` : '',
    components ? `draws ${plural(components, 'screen component')}` : '',
    commands.length ? `offers ${plural(commands.length, 'command')} (${listText(commands)})` : '',
    jobs.length ? `runs ${plural(jobs.length, 'job')} (${listText(jobs)})` : '',
  ];
}

function unitSummary(ctx: BuildContext, n: ArchNode): string {
  const facts = productFacts(ctx, n.files, ctx.units.find((u) => u.id === n.id)?.root);
  const users = sourcesOf(ctx, n.id, ['calls', 'imports'], 'A1');
  return sentence([plural(facts.files, 'program file'), ...workFacts(facts.parsed), ...resourcePhrases(ctx, n.id), users.length ? `used by ${listText(users.map((u) => u.name))}` : '']);
}

function componentSummary(ctx: BuildContext, n: ArchNode): string {
  const size = plural(n.files.length, n.kind === 'test-suite' ? 'test file' : 'file');
  if (n.kind === 'test-suite') {
    const checked = outgoing(ctx, n.id).filter((o) => o.edge.kind === 'tests').map((o) => o.target.name);
    return sentence([size, checked.length ? `check ${listText(checked)}` : '']);
  }
  if (n.kind === 'config' || n.kind === 'deployment') return sentence([`${size}: ${listText(n.files.map(basename), 4)}`]);
  const inside = [...ctx.nodes.values()].filter((x) => x.parentId === n.id && x.level === 'A2');
  const users = sourcesOf(ctx, n.id, ['calls', 'imports', 'http'], 'A2').filter((u) => u.kind !== 'test-suite');
  return sentence([
    inside.length ? `${plural(n.fileCount, 'file')} in ${plural(inside.length, 'folder')}` : size,
    ...workFacts(productFacts(ctx, n.files).parsed),
    ...resourcePhrases(ctx, n.id),
    users.length ? `used by ${listText(users.map((u) => u.name), 3)}` : '',
  ]);
}

function fileSummary(ctx: BuildContext, n: ArchNode): string {
  const f = ctx.files.get(n.files[0]);
  const functions = f?.parsed?.symbols.filter((s) => ['function', 'class', 'component'].includes(s.kind) && !s.parentId).length ?? 0;
  return sentence([
    f ? plural(f.inv.lines, 'line') : 'file',
    functions ? plural(functions, 'function or class', 'functions and classes') : '',
    ...(f?.parsed ? workFacts([f.parsed]) : []),
    ...resourcePhrases(ctx, n.id),
  ]);
}

function symbolSummary(ctx: BuildContext, n: ArchNode): string {
  const sym = ctx.symbolById.get(n.id);
  if (!sym) return '';
  const answers = (ctx.parsedByPath.get(sym.path)?.routes ?? []).filter((r) => r.handlerSymbolId === sym.id).map((r) => `${r.method.toUpperCase()} ${r.path}`);
  const callees = sym.calls.map((c) => ctx.symbolById.get(c)?.qualifiedName).filter((x): x is string => Boolean(x));
  return sentence([answers.length ? `answers ${listText(answers)}` : '', callees.length ? `calls ${listText(callees, 3)}` : '', ...resourcePhrases(ctx, n.id)]);
}

function storeSummary(ctx: BuildContext, n: ArchNode): string {
  const facts = storeFacts.get(ctx)?.get(n.id);
  const tables = [...(facts?.tables ?? [])];
  const images = [...(facts?.vias ?? [])].filter((v) => v.startsWith('compose:')).map((v) => v.slice('compose:'.length));
  return sentence([
    facts?.files.size ? `used in ${plural(facts.files.size, 'file')}` : '',
    tables.length ? listText(tables, 5) : '',
    images.length ? `set up with Docker Compose (${listText(images)})` : '',
  ]);
}

function serviceSummary(ctx: BuildContext, n: ArchNode): string {
  const facts = storeFacts.get(ctx)?.get(n.id);
  return sentence(['a service outside this project', facts?.files.size ? `used in ${plural(facts.files.size, 'file')}` : '']);
}

function systemSummary(ctx: BuildContext): string {
  const stores = [...ctx.nodes.values()].filter((x) => x.id.startsWith('store:') && x.level === 'A1');
  const services = [...ctx.nodes.values()].filter((x) => x.external);
  return sentence([
    `${plural(ctx.units.length, 'part')} (${listText(ctx.units.map((u) => u.name), 4)})`,
    stores.length ? `stores data in ${listText(stores.map((s) => s.name), 3)}` : '',
    services.length ? `contacts ${listText(services.map((s) => s.name), 3)}` : '',
  ]);
}

function summaryOf(ctx: BuildContext, n: ArchNode): string {
  if (n.kind === 'system') return systemSummary(ctx);
  if (n.id.startsWith('store:')) return storeSummary(ctx, n);
  if (n.external) return serviceSummary(ctx, n);
  if (n.level === 'A1') return unitSummary(ctx, n);
  if (n.level === 'A2') return componentSummary(ctx, n);
  return n.level === 'A3' ? fileSummary(ctx, n) : symbolSummary(ctx, n);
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
    if (n.level === 'A0' && n.kind === 'system') n.fileCount = [...ctx.files.values()].filter((f) => !isFolderEntry(f.inv)).length;
    else if (n.level === 'A1' || n.level === 'A2') n.fileCount = n.files.length;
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

  for (const n of ctx.nodes.values()) if (!n.summary) n.summary = summaryOf(ctx, n) || `${n.name}.`;
}
