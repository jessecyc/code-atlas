/**
 * A3 file nodes (one per mapped file, child of its component) and A4 symbol nodes.
 *
 * Only significant symbols become A4 nodes (route/UI/CLI/job handlers, symbols that touch
 * data stores, AI, HTTP or messaging, call-graph participants, exported functions/classes),
 * capped per file; every symbol still stays in bundle.symbols and in the file node's
 * `symbols` list, and can be promoted later (e.g. when a flow step needs it).
 */
import type { NodeKind, SymbolInfo } from '@codeatlas/shared';
import type { BuildContext } from './context.js';
import { basename, dirname } from './util.js';

const MAX_SYMBOL_NODES_PER_FILE = 25;
const MAX_EXPORT_ONLY_NODES_PER_FILE = 8;
const CALLABLE = new Set(['function', 'method', 'class', 'component', 'route-handler']);

interface SymbolRoles {
  routeHandlers: Set<string>;
  jobHandlers: Set<string>;
  entryHandlers: Set<string>;
  resourceUsers: Set<string>;
  callParticipants: Set<string>;
}

function collectRoles(ctx: BuildContext): SymbolRoles {
  const roles: SymbolRoles = {
    routeHandlers: new Set(),
    jobHandlers: new Set(),
    entryHandlers: new Set(),
    resourceUsers: new Set(),
    callParticipants: new Set(),
  };
  for (const p of ctx.parsedFiles()) {
    for (const r of p.routes) if (r.handlerSymbolId) roles.routeHandlers.add(r.handlerSymbolId);
    for (const j of p.jobs) if (j.handlerSymbolId) roles.jobHandlers.add(j.handlerSymbolId);
    for (const h of p.uiHandlers) if (h.handlerSymbolId) roles.entryHandlers.add(h.handlerSymbolId);
    for (const c of p.cliCommands) if (c.handlerSymbolId) roles.entryHandlers.add(c.handlerSymbolId);
    for (const list of [p.dataAccess, p.aiCalls, p.httpCalls, p.messaging] as { fromSymbolId: string | null }[][]) {
      for (const x of list) if (x.fromSymbolId) roles.resourceUsers.add(x.fromSymbolId);
    }
    for (const c of p.calls) {
      if (c.resolvedSymbolId && ctx.symbolById.has(c.resolvedSymbolId)) {
        roles.callParticipants.add(c.resolvedSymbolId);
        if (c.fromSymbolId) roles.callParticipants.add(c.fromSymbolId);
      }
    }
  }
  for (const s of ctx.symbolById.values()) {
    for (const c of s.calls) {
      if (!ctx.symbolById.has(c)) continue;
      roles.callParticipants.add(c);
      roles.callParticipants.add(s.id);
    }
  }
  return roles;
}

function priorityOf(s: SymbolInfo, roles: SymbolRoles): number {
  if (roles.routeHandlers.has(s.id) || roles.jobHandlers.has(s.id) || roles.entryHandlers.has(s.id) || s.kind === 'route-handler') return 1;
  if (roles.resourceUsers.has(s.id)) return 2;
  if (roles.callParticipants.has(s.id) && CALLABLE.has(s.kind)) return 3;
  if (s.exported && (s.kind === 'function' || s.kind === 'class' || s.kind === 'component')) return 4;
  return 0;
}

function nodeKindOf(s: SymbolInfo, roles: SymbolRoles): NodeKind {
  if (roles.routeHandlers.has(s.id) || s.kind === 'route-handler') return 'endpoint';
  if (roles.jobHandlers.has(s.id)) return 'job';
  if (s.kind === 'class') return 'class';
  return 'function';
}

const cachedRoles = new WeakMap<BuildContext, SymbolRoles>();

/** Create (or return) the A4 node for a symbol; the parent is its class node when present, else its file node. */
export function ensureSymbolNode(ctx: BuildContext, symId: string): string | null {
  if (ctx.nodes.has(symId)) return symId;
  const s = ctx.symbolById.get(symId);
  if (!s) return null;
  const fileId = `file:${s.path}`;
  const fileNode = ctx.nodes.get(fileId);
  if (!fileNode) return null;
  let roles = cachedRoles.get(ctx);
  if (!roles) {
    roles = collectRoles(ctx);
    cachedRoles.set(ctx, roles);
  }
  const parentId = s.parentId && ctx.nodes.has(s.parentId) ? s.parentId : fileId;
  const node = ctx.addNode({
    id: s.id,
    kind: nodeKindOf(s, roles),
    level: 'A4',
    name: s.qualifiedName || s.name,
    parentId,
    layer: fileNode.layer,
    summary: '',
    tags: [s.kind, ...(s.exported ? ['exported'] : []), ...(s.isAsync ? ['async'] : [])],
    files: [s.path],
    symbols: [s.id],
    evidence: {
      status: 'source-confirmed',
      method: 'deterministic',
      refs: [ctx.symbolRef(s)],
      rationale: `${s.kind} ${s.qualifiedName} defined in ${s.path}:${s.startLine}-${s.endLine}.`,
    },
    confidence: 1,
  });
  if (s.doc) node.documented = { text: s.doc, ref: ctx.symbolRef(s) };
  return node.id;
}

export function buildFileAndSymbolNodes(ctx: BuildContext): void {
  const roles = collectRoles(ctx);
  cachedRoles.set(ctx, roles);

  for (const entry of ctx.eligibleFiles()) {
    const compId = entry.inv.mappedNodeId;
    if (!compId) continue;
    const comp = ctx.nodes.get(compId);
    if (!comp) continue;
    const path = entry.inv.path;
    const syms = ctx.symbolsByFile.get(path) ?? [];
    const fileId = `file:${path}`;
    const tags: string[] = [entry.inv.fileClass];
    if (entry.inv.language) tags.push(entry.inv.language);
    if (entry.parsed?.isMainModule) tags.push('main');
    const node = ctx.addNode({
      id: fileId,
      kind: 'file',
      level: 'A3',
      name: basename(path),
      parentId: compId,
      layer: comp.layer,
      summary: '',
      tags,
      files: [path],
      symbols: syms.map((s) => s.id),
      evidence: {
        status: 'source-confirmed',
        method: 'deterministic',
        refs: [ctx.fileRef(path)],
        rationale: `File ${path} (${entry.inv.fileClass}${entry.inv.language ? `, ${entry.inv.language}` : ''}) in ${dirname(path) || 'the repository root'}.`,
      },
      confidence: 1,
    });
    if (entry.parsed?.moduleDoc) node.documented = { text: entry.parsed.moduleDoc, ref: ctx.ref(path, 1) };

    // significant symbols -> A4 nodes (classes first so methods can nest under them)
    // exported-but-otherwise-unremarkable symbols are capped harder to keep large graphs readable
    let exportedOnly = 0;
    const ranked = syms
      .map((s) => ({ s, p: priorityOf(s, roles) }))
      .filter((x) => x.p > 0)
      .sort((a, b) => a.p - b.p || a.s.startLine - b.s.startLine)
      .filter((x) => x.p < 4 || ++exportedOnly <= MAX_EXPORT_ONLY_NODES_PER_FILE)
      .slice(0, MAX_SYMBOL_NODES_PER_FILE)
      .map((x) => x.s)
      .sort((a, b) => (a.kind === 'class' ? 0 : 1) - (b.kind === 'class' ? 0 : 1) || a.startLine - b.startLine);
    for (const s of ranked) ensureSymbolNode(ctx, s.id);
    if (syms.filter((s) => priorityOf(s, roles) > 0).length > MAX_SYMBOL_NODES_PER_FILE && ctx.once(`sym-cap`)) {
      ctx.uncertain(`Some files have more than ${MAX_SYMBOL_NODES_PER_FILE} significant symbols; only the first ${MAX_SYMBOL_NODES_PER_FILE} per file are shown as graph nodes (all symbols remain searchable).`);
    }
  }
}
