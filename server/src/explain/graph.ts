/**
 * Derived lookups over an AnalysisBundle for explanation / Q&A / inspector composition,
 * plus small fallbacks used when a query helper is unavailable (keeps explanations working
 * even if a read-side query throws).
 */
import type {
  AnalysisBundle,
  ArchEdge,
  ArchNode,
  CodeAnnotation,
  ConceptInstance,
  EdgeDetailResponse,
  EntryPoint,
  Flow,
  FlowStep,
  FlowSummary,
  InventoryFile,
  NodeKind,
  SearchResult,
  SourceRef,
  SymbolDetailResponse,
  SymbolInfo,
  TechnologyInstance,
} from '@codeatlas/shared';
import type { KnowledgeContext } from './types.js';
import { refKindFor } from './util.js';

export interface Derived {
  inventory: Map<string, InventoryFile>;
  symbolById: Map<string, SymbolInfo>;
  symbolsByPath: Map<string, SymbolInfo[]>;
  out: Map<string, ArchEdge[]>;
  inc: Map<string, ArchEdge[]>;
  children: Map<string, ArchNode[]>;
  fileNodeByPath: Map<string, ArchNode>;
  techById: Map<string, TechnologyInstance>;
  instanceByConcept: Map<string, ConceptInstance>;
  entryById: Map<string, EntryPoint>;
  callers: Map<string, string[]>;
  nodeById: Map<string, ArchNode>;
}

const derivedCache = new WeakMap<AnalysisBundle, Derived>();

export function derived(ctx: Pick<KnowledgeContext, 'bundle'>): Derived {
  const b = ctx.bundle;
  const hit = derivedCache.get(b);
  if (hit) return hit;
  const d: Derived = {
    inventory: new Map(b.inventory.map((f) => [f.path, f])),
    symbolById: new Map(b.symbols.map((s) => [s.id, s])),
    symbolsByPath: new Map(),
    out: new Map(),
    inc: new Map(),
    children: new Map(),
    fileNodeByPath: new Map(),
    techById: new Map(b.technologies.map((t) => [t.id, t])),
    instanceByConcept: new Map(b.conceptInstances.map((c) => [c.conceptId, c])),
    entryById: new Map(b.entryPoints.map((e) => [e.id, e])),
    callers: new Map(),
    nodeById: new Map(b.nodes.map((n) => [n.id, n])),
  };
  for (const s of b.symbols) {
    const list = d.symbolsByPath.get(s.path) ?? [];
    list.push(s);
    d.symbolsByPath.set(s.path, list);
    for (const c of s.calls) {
      const callers = d.callers.get(c) ?? [];
      callers.push(s.id);
      d.callers.set(c, callers);
    }
  }
  for (const list of d.symbolsByPath.values()) list.sort((a, b2) => a.startLine - b2.startLine);
  for (const e of b.edges) {
    (d.out.get(e.source) ?? d.out.set(e.source, []).get(e.source)!).push(e);
    (d.inc.get(e.target) ?? d.inc.set(e.target, []).get(e.target)!).push(e);
  }
  for (const n of b.nodes) {
    if (n.parentId) (d.children.get(n.parentId) ?? d.children.set(n.parentId, []).get(n.parentId)!).push(n);
    if (n.level === 'A3' && n.files.length === 1) d.fileNodeByPath.set(n.files[0], n);
  }
  derivedCache.set(b, d);
  return d;
}

export function nodeOf(ctx: KnowledgeContext, id: string): ArchNode | undefined {
  return ctx.ix?.nodeById?.get(id) ?? derived(ctx).nodeById.get(id);
}

export function flowOf(ctx: KnowledgeContext, id: string): Flow | undefined {
  return ctx.ix?.flowById?.get(id) ?? ctx.bundle.flows.find((f) => f.id === id);
}

export function edgeOf(ctx: KnowledgeContext, id: string): ArchEdge | undefined {
  return ctx.ix?.edgeById?.get(id) ?? ctx.bundle.edges.find((e) => e.id === id);
}

export function incoming(ctx: KnowledgeContext, id: string): { edge: ArchEdge; node: ArchNode }[] {
  return (derived(ctx).inc.get(id) ?? [])
    .map((edge) => ({ edge, node: nodeOf(ctx, edge.source) }))
    .filter((x): x is { edge: ArchEdge; node: ArchNode } => Boolean(x.node))
    .sort((a, b) => b.edge.weight - a.edge.weight);
}

export function outgoing(ctx: KnowledgeContext, id: string): { edge: ArchEdge; node: ArchNode }[] {
  return (derived(ctx).out.get(id) ?? [])
    .map((edge) => ({ edge, node: nodeOf(ctx, edge.target) }))
    .filter((x): x is { edge: ArchEdge; node: ArchNode } => Boolean(x.node))
    .sort((a, b) => b.edge.weight - a.edge.weight);
}

/** The node itself plus all containment descendants (bounded). */
export function descendantIds(ctx: KnowledgeContext, id: string, max = 5000): Set<string> {
  const d = derived(ctx);
  const out = new Set<string>([id]);
  const queue = [id];
  while (queue.length && out.size < max) {
    const cur = queue.shift()!;
    for (const c of d.children.get(cur) ?? []) {
      if (!out.has(c.id)) {
        out.add(c.id);
        queue.push(c.id);
      }
    }
  }
  return out;
}

export function symbolForNode(ctx: KnowledgeContext, node: ArchNode): SymbolInfo | undefined {
  const d = derived(ctx);
  return d.symbolById.get(node.id) ?? (node.symbols.length === 1 && node.level === 'A4' ? d.symbolById.get(node.symbols[0]) : undefined);
}

export function nodeFilePaths(ctx: KnowledgeContext, node: ArchNode): string[] {
  if (node.files.length) return node.files;
  const sym = symbolForNode(ctx, node);
  if (sym) return [sym.path];
  const paths = node.symbols.map((s) => derived(ctx).symbolById.get(s)?.path).filter((p): p is string => Boolean(p));
  return [...new Set(paths)];
}

const SYMBOL_KIND_RANK: Record<string, number> = {
  'route-handler': 0,
  class: 1,
  component: 2,
  function: 3,
  method: 4,
  interface: 6,
  type: 7,
  constant: 8,
  variable: 9,
  module: 10,
};

/** Key symbols of a node: its own symbols, or for components the exported symbols of its files. */
export function nodeSymbols(ctx: KnowledgeContext, node: ArchNode, max = 8): SymbolInfo[] {
  const d = derived(ctx);
  const own = node.symbols.map((id) => d.symbolById.get(id)).filter((s): s is SymbolInfo => Boolean(s));
  const self = symbolForNode(ctx, node);
  let pool: SymbolInfo[] = own.length ? own : self ? [self] : [];
  if (!pool.length) {
    pool = nodeFilePaths(ctx, node)
      .slice(0, 60)
      .flatMap((p) => d.symbolsByPath.get(p) ?? [])
      .filter((s) => !s.parentId);
  }
  return [...pool]
    .sort(
      (a, b) =>
        Number(b.exported) - Number(a.exported) ||
        (SYMBOL_KIND_RANK[a.kind] ?? 5) - (SYMBOL_KIND_RANK[b.kind] ?? 5) ||
        b.calls.length - a.calls.length ||
        a.path.localeCompare(b.path) ||
        a.startLine - b.startLine,
    )
    .slice(0, max);
}

export function nodeTechs(ctx: KnowledgeContext, node: ArchNode): TechnologyInstance[] {
  const d = derived(ctx);
  const ids = new Set(node.technologies);
  const out: TechnologyInstance[] = [];
  for (const t of ctx.bundle.technologies) {
    if (ids.has(t.id) || t.nodeIds.includes(node.id)) out.push(t);
  }
  for (const id of ids) {
    if (!out.some((t) => t.id === id)) {
      const t = d.techById.get(id);
      if (t) out.push(t);
    }
  }
  return out;
}

export function nodeFlows(ctx: KnowledgeContext, node: ArchNode): Flow[] {
  const ids = new Set(node.flows);
  const out: Flow[] = [];
  for (const f of ctx.bundle.flows) {
    if (ids.has(f.id) || f.componentIds.includes(node.id) || f.participants.includes(node.id)) out.push(f);
  }
  return out;
}

export function nodeEntryPoints(ctx: KnowledgeContext, node: ArchNode): EntryPoint[] {
  const d = derived(ctx);
  const own = node.entryPoints.map((id) => d.entryById.get(id)).filter((e): e is EntryPoint => Boolean(e));
  if (own.length) return own;
  const ids = descendantIds(ctx, node.id, 2000);
  return ctx.bundle.entryPoints.filter((e) => ids.has(e.nodeId));
}

/** Flow steps performed by the node or anything it contains. */
export function stepsInNode(ctx: KnowledgeContext, flow: Flow, node: ArchNode): FlowStep[] {
  const ids = descendantIds(ctx, node.id, 2000);
  const files = new Set(nodeFilePaths(ctx, node));
  return flow.steps.filter(
    (s) => ids.has(s.nodeId) || s.componentId === node.id || (s.ref?.path ? files.has(s.ref.path) && node.level !== 'A0' : false),
  );
}

/** Background concept by node kind (general knowledge entry point when no detected concept applies). */
export const KIND_CONCEPT: Partial<Record<NodeKind, string>> = {
  system: 'concept:client-server-model',
  external: 'concept:client-server-model',
  client: 'concept:single-page-applications',
  service: 'concept:client-server-model',
  worker: 'concept:queues-and-backpressure',
  cli: 'concept:cli-applications',
  library: 'concept:modules-and-imports',
  pipeline: 'concept:etl-pipelines',
  notebook: 'concept:dataframes',
  datastore: 'concept:relational-databases',
  cache: 'concept:caching',
  queue: 'concept:message-brokers',
  'ai-service': 'concept:large-language-models',
  component: 'concept:separation-of-concerns',
  crosscutting: 'concept:separation-of-concerns',
  'test-suite': 'concept:unit-testing',
  config: 'concept:configuration-and-environment',
  deployment: 'concept:containers',
  file: 'concept:modules-and-imports',
  class: 'concept:classes-and-objects',
  function: 'concept:functions-and-call-stack',
  endpoint: 'concept:rest-api',
  job: 'concept:workflow-orchestration',
};

/** Broad programming fundamentals: ranked after domain concepts when rolling detections up to a component. */
const FUNDAMENTAL_CONCEPTS = new Set([
  'concept:functions-and-call-stack',
  'concept:modules-and-imports',
  'concept:classes-and-objects',
  'concept:type-systems',
  'concept:data-structures',
  'concept:error-handling',
  'concept:asynchronous-programming',
  'concept:event-loop',
  'concept:algorithmic-complexity',
  'concept:package-management',
  'concept:unit-testing',
  'concept:json',
  'concept:configuration-and-environment',
]);

/**
 * Concept instances detected INSIDE a node (on its files or symbols), ranked: domain concepts before
 * programming fundamentals, then by how many of the node's files/symbols they touch.
 */
const rolledUpCache = new WeakMap<AnalysisBundle, Map<string, string[]>>();

export function rolledUpConceptIds(ctx: KnowledgeContext, node: ArchNode): string[] {
  if (node.level === 'A0') return [];
  let memo = rolledUpCache.get(ctx.bundle);
  if (!memo) rolledUpCache.set(ctx.bundle, (memo = new Map()));
  const hit = memo.get(node.id);
  if (hit) return hit;
  const result = computeRolledUp(ctx, node);
  memo.set(node.id, result);
  return result;
}

function computeRolledUp(ctx: KnowledgeContext, node: ArchNode): string[] {
  const files = new Set(nodeFilePaths(ctx, node));
  if (!files.size) return [];
  const ids = descendantIds(ctx, node.id, 3000);
  const counts = new Map<string, number>();
  for (const inst of ctx.bundle.conceptInstances) {
    if (inst.nodeIds.includes(node.id)) continue;
    let n = 0;
    for (const id of inst.nodeIds) {
      if (ids.has(id)) n++;
      else if (id.startsWith('file:') && files.has(id.slice(5))) n++;
      else if (id.startsWith('sym:') && files.has(id.slice(4).split('#')[0])) n++;
    }
    if (!n) n = inst.refs.filter((r) => files.has(r.path)).length;
    if (n) counts.set(inst.conceptId, (counts.get(inst.conceptId) ?? 0) + n);
  }
  return [...counts.entries()]
    .sort((a, b) => Number(FUNDAMENTAL_CONCEPTS.has(a[0])) - Number(FUNDAMENTAL_CONCEPTS.has(b[0])) || b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);
}

/**
 * Concepts relevant to a node, most specific first: node.concepts, instances detected on the node,
 * instances detected on its files/symbols (rolled up), technologies, kind fallback.
 */
export function nodeConceptIds(ctx: KnowledgeContext, node: ArchNode, includeKindFallback = true): string[] {
  const out: string[] = [...node.concepts];
  for (const inst of ctx.bundle.conceptInstances) if (inst.nodeIds.includes(node.id)) out.push(inst.conceptId);
  out.push(...rolledUpConceptIds(ctx, node));
  for (const t of nodeTechs(ctx, node)) out.push(...t.conceptIds);
  if (includeKindFallback && KIND_CONCEPT[node.kind]) out.push(KIND_CONCEPT[node.kind]!);
  return [...new Set(out)];
}

/**
 * Tests linked to a node. `direct`: the node's own `tests` plus test files that reference it (any
 * incoming relation whose evidence lies in a test file, e.g. a test that reads a datastore).
 * `viaParent`: when nothing is direct, the tests of the nearest enclosing component (they may exercise
 * the node only indirectly - callers must say so).
 */
export function linkedTests(ctx: KnowledgeContext, node: ArchNode): { direct: string[]; viaParent: { parent: ArchNode; tests: string[] } | null } {
  const direct = directTests(ctx, node);
  if (direct.length) return { direct, viaParent: null };
  const guard = new Set<string>();
  let p = node.parentId ? nodeOf(ctx, node.parentId) : undefined;
  while (p && p.level !== 'A0' && !guard.has(p.id)) {
    guard.add(p.id);
    const t = directTests(ctx, p);
    if (t.length) return { direct: [], viaParent: { parent: p, tests: t } };
    p = p.parentId ? nodeOf(ctx, p.parentId) : undefined;
  }
  return { direct: [], viaParent: null };
}

function directTests(ctx: KnowledgeContext, node: ArchNode): string[] {
  const inv = derived(ctx).inventory;
  const isTest = (p: string) => inv.get(p)?.fileClass === 'test';
  const out = new Set(node.tests);
  for (const e of derived(ctx).inc.get(node.id) ?? []) {
    for (const r of e.evidence.refs) if (isTest(r.path)) out.add(r.path);
  }
  return [...out].filter((p) => !nodeFilePaths(ctx, node).includes(p) || node.kind === 'test-suite').sort();
}

// ---------------------------------------------------------------------------
// Files and refs
// ---------------------------------------------------------------------------

const linesCache = new WeakMap<object, Map<string, string[] | null>>();

/** Redacted file lines, or null when the file is unavailable/excluded. Never returns excluded content. */
export function fileLines(ctx: KnowledgeContext, path: string): string[] | null {
  const file = derived(ctx).inventory.get(path);
  if (!file || file.status === 'excluded') return null;
  let m = linesCache.get(ctx);
  if (!m) {
    m = new Map();
    linesCache.set(ctx, m);
  }
  if (m.has(path)) return m.get(path)!;
  let text: string | null = null;
  try {
    text = ctx.getFileContent(path);
  } catch {
    text = null;
  }
  const lines = text == null ? null : text.split(/\r?\n/);
  m.set(path, lines);
  return lines;
}

export function fileLineCount(ctx: KnowledgeContext, path: string): number {
  const lines = fileLines(ctx, path);
  if (lines) return lines.length;
  return derived(ctx).inventory.get(path)?.lines ?? 0;
}

/** A validated ref to a file (range clamped); null when the path is not in the snapshot or excluded. */
export function fileRef(ctx: KnowledgeContext, path: string, startLine?: number, endLine?: number, symbol?: string): SourceRef | null {
  const file = derived(ctx).inventory.get(path);
  if (!file || file.status === 'excluded') return null;
  const total = fileLineCount(ctx, path);
  const ref: SourceRef = { revisionId: ctx.revisionId, path, kind: refKindFor(file) };
  if (startLine && total > 0) {
    const s = Math.min(Math.max(1, Math.floor(startLine)), total);
    const e = Math.min(Math.max(s, Math.floor(endLine ?? s)), total);
    ref.startLine = s;
    ref.endLine = e;
  } else if (total > 0) {
    ref.startLine = 1;
    ref.endLine = total;
  }
  if (symbol) ref.symbol = symbol;
  return ref;
}

export function symbolRef(ctx: KnowledgeContext, s: SymbolInfo): SourceRef | null {
  return fileRef(ctx, s.path, s.startLine, s.endLine, s.qualifiedName);
}

export function nodeRefs(node: ArchNode | undefined): SourceRef[] {
  return node ? node.evidence.refs : [];
}

/** Symbols whose range overlaps [start, end] in a file, outermost first. */
export function symbolsInRange(ctx: KnowledgeContext, path: string, start: number, end: number): SymbolInfo[] {
  return (derived(ctx).symbolsByPath.get(path) ?? []).filter((s) => s.startLine <= end && s.endLine >= start);
}

/** Innermost symbol enclosing a line. */
export function enclosingSymbol(ctx: KnowledgeContext, path: string, line: number): SymbolInfo | undefined {
  const cands = (derived(ctx).symbolsByPath.get(path) ?? []).filter((s) => s.startLine <= line && s.endLine >= line);
  return cands.sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0];
}

// ---------------------------------------------------------------------------
// Fallbacks for read-side queries (used only when analysis/query.ts throws)
// ---------------------------------------------------------------------------

export function fallbackImpact(ctx: KnowledgeContext, nodeId: string, maxDepth = 3): { nodeId: string; name: string; distance: number; via: string }[] {
  const seen = new Set<string>([nodeId]);
  const out: { nodeId: string; name: string; distance: number; via: string }[] = [];
  let frontier = [nodeId];
  for (let dist = 1; dist <= maxDepth && frontier.length; dist++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const { edge, node } of incoming(ctx, id)) {
        if (seen.has(node.id) || edge.kind === 'tests' || node.kind === 'actor') continue;
        seen.add(node.id);
        out.push({ nodeId: node.id, name: node.name, distance: dist, via: edge.kind });
        next.push(node.id);
      }
    }
    frontier = next;
  }
  return out.slice(0, 200);
}

export function fallbackBreadcrumb(ctx: KnowledgeContext, nodeId: string): { id: string; name: string; level: ArchNode['level'] }[] {
  const chain: { id: string; name: string; level: ArchNode['level'] }[] = [];
  let cur = nodeOf(ctx, nodeId);
  const guard = new Set<string>();
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    chain.unshift({ id: cur.id, name: cur.name, level: cur.level });
    cur = cur.parentId ? nodeOf(ctx, cur.parentId) : undefined;
  }
  return chain;
}

export function summarizeFlow(f: Flow): FlowSummary {
  return {
    id: f.id,
    name: f.name,
    technicalName: f.technicalName,
    category: f.category,
    stepCount: f.steps.length,
    status: f.status,
    hasErrorPath: f.hasErrorPath,
    hasAsync: f.hasAsync,
    componentIds: f.componentIds,
  };
}

export function fallbackEdgeDetail(ctx: KnowledgeContext, edgeId: string): EdgeDetailResponse | null {
  const edge = edgeOf(ctx, edgeId);
  if (!edge) return null;
  const source = nodeOf(ctx, edge.source);
  const target = nodeOf(ctx, edge.target);
  if (!source || !target) return null;
  return {
    edge,
    source,
    target,
    underlying: edge.evidence.refs.map((ref) => ({ description: edge.label || edge.kind, ref })),
    flows: ctx.bundle.flows.filter((f) => edge.flows.includes(f.id) || f.steps.some((s) => s.edgeId === edge.id)).map(summarizeFlow),
  };
}

export function fallbackSymbolDetail(ctx: KnowledgeContext, symbolId: string): SymbolDetailResponse | null {
  const d = derived(ctx);
  const symbol = d.symbolById.get(symbolId);
  if (!symbol) return null;
  const callers = (d.callers.get(symbolId) ?? []).map((id) => d.symbolById.get(id)).filter((s): s is SymbolInfo => Boolean(s));
  const callees = symbol.calls.map((id) => d.symbolById.get(id)).filter((s): s is SymbolInfo => Boolean(s));
  const fileNode = d.fileNodeByPath.get(symbol.path);
  return {
    symbol,
    callers,
    callees,
    unresolvedCalls: symbol.unresolvedCalls,
    nodeId: nodeOf(ctx, symbol.id)?.id ?? fileNode?.id ?? null,
    flows: ctx.bundle.flows
      .filter((f) => f.steps.some((s) => s.nodeId === symbol.id || (s.ref?.path === symbol.path && (s.ref.startLine ?? 0) >= symbol.startLine && (s.ref.startLine ?? 0) <= symbol.endLine)))
      .map(summarizeFlow),
    imports: [],
  };
}

export function fallbackAnnotations(ctx: KnowledgeContext, path: string): CodeAnnotation[] {
  const out: CodeAnnotation[] = [];
  const push = (ref: SourceRef | undefined, kind: CodeAnnotation['kind'], label: string, target: CodeAnnotation['target']) => {
    if (!ref || ref.path !== path || !ref.startLine) return;
    out.push({ startLine: ref.startLine, endLine: ref.endLine ?? ref.startLine, kind, label, target });
  };
  for (const n of ctx.bundle.nodes) {
    if (n.level === 'A0') continue;
    for (const r of n.evidence.refs.slice(0, 3)) push(r, 'node', n.name, { type: 'node', nodeId: n.id });
  }
  for (const f of ctx.bundle.flows) {
    for (const s of f.steps) push(s.ref, 'flow-step', `${f.name}: ${s.title}`, { type: 'flow', flowId: f.id, stepId: s.id });
  }
  for (const ep of ctx.bundle.entryPoints) {
    push(ep.ref, ep.kind === 'http-route' ? 'route' : 'entry-point', ep.name, ep.flowId ? { type: 'flow', flowId: ep.flowId } : { type: 'node', nodeId: ep.nodeId });
  }
  for (const e of ctx.bundle.edges) {
    const kind: CodeAnnotation['kind'] | null =
      e.kind === 'reads' || e.kind === 'writes' ? 'data-access' : e.kind === 'http' ? 'http-call' : e.kind === 'invokes-ai' ? 'ai-call' : null;
    if (!kind) continue;
    for (const r of e.evidence.refs.slice(0, 5)) push(r, kind, e.label || e.kind, { type: 'edge', edgeId: e.id });
  }
  for (const c of ctx.bundle.conceptInstances) {
    for (const r of c.refs.slice(0, 5)) push(r, 'concept', c.conceptId.replace(/^concept:/, ''), { type: 'concept', conceptId: c.conceptId });
  }
  return out;
}

function tokens(q: string): string[] {
  return q
    .toLowerCase()
    .split(/[^a-z0-9_.$/-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function scoreText(toks: string[], name: string, extra = ''): number {
  const n = name.toLowerCase();
  const x = extra.toLowerCase();
  let s = 0;
  for (const t of toks) {
    if (n === t) s += 3;
    else if (n.includes(t)) s += 2;
    else if (x.includes(t)) s += 1;
  }
  return toks.length ? s / toks.length : 0;
}

export function fallbackSearch(ctx: KnowledgeContext, q: string, limit = 30): SearchResult[] {
  const toks = tokens(q);
  if (!toks.length) return [];
  const out: SearchResult[] = [];
  for (const n of ctx.bundle.nodes) {
    const s = scoreText(toks, n.name, `${n.id} ${n.summary} ${n.tags.join(' ')}`);
    if (s > 0) out.push({ type: 'node', id: n.id, label: n.name, detail: `${n.kind} (${n.level})`, target: { type: 'node', nodeId: n.id }, score: s });
  }
  for (const f of ctx.bundle.inventory) {
    if (f.status === 'excluded') continue;
    const base = f.path.split('/').pop() ?? f.path;
    const s = scoreText(toks, base, f.path) * 0.9;
    if (s > 0) out.push({ type: 'file', id: `file:${f.path}`, label: f.path, detail: f.fileClass, target: { type: 'code', path: f.path }, score: s });
  }
  for (const sym of ctx.bundle.symbols) {
    const s = scoreText(toks, sym.name, sym.qualifiedName) * 0.95;
    if (s > 0)
      out.push({
        type: 'symbol',
        id: sym.id,
        label: sym.qualifiedName,
        detail: `${sym.kind} in ${sym.path}`,
        target: { type: 'code', path: sym.path, startLine: sym.startLine, endLine: sym.endLine },
        score: s,
      });
  }
  for (const f of ctx.bundle.flows) {
    const s = scoreText(toks, f.name, `${f.technicalName} ${f.purpose}`);
    if (s > 0) out.push({ type: 'flow', id: f.id, label: f.name, detail: f.technicalName, target: { type: 'flow', flowId: f.id }, score: s });
  }
  for (const t of ctx.bundle.technologies) {
    const s = scoreText(toks, t.name, t.id);
    if (s > 0) out.push({ type: 'technology', id: t.id, label: t.name, detail: t.category, target: { type: 'node', nodeId: t.nodeIds[0] ?? '' }, score: s });
  }
  for (const ep of ctx.bundle.entryPoints) {
    const s = scoreText(toks, ep.name, `${ep.route ?? ''} ${ep.method ?? ''}`);
    if (s > 0)
      out.push({
        type: 'entry-point',
        id: ep.id,
        label: ep.name,
        detail: ep.kind,
        target: { type: 'code', path: ep.ref.path, startLine: ep.ref.startLine, endLine: ep.ref.endLine },
        score: s,
      });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
