/**
 * Shared helpers for learning paths, checks, recommendations and exports.
 * Everything here is deterministic: no Math.random, no clock reads (except nowIso()).
 */
import { createHash } from 'node:crypto';
import type {
  AnalysisBundle,
  ArchEdge,
  ArchNode,
  Concept,
  ConceptCategory,
  Depth,
  EntryPoint,
  Evidence,
  Familiarity,
  Flow,
  FlowStep,
  FlowTransition,
  InventoryFile,
  LearnerProfile,
  MasteryRecord,
  NavTarget,
  SourceRef,
} from '@codeatlas/shared';
import { getConcept } from '../knowledge/index.js';

// ---------------------------------------------------------------------------
// Hashing and seeded randomness
// ---------------------------------------------------------------------------

export function shortHash(input: string, len = 12): string {
  return createHash('sha256').update(input).digest('hex').slice(0, len);
}

/** Small deterministic PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates shuffle seeded from a string: same seed, same order. */
export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
  const out = items.slice();
  const rnd = mulberry32(parseInt(shortHash(seed, 8), 16));
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function unique<T>(items: Iterable<T>): T[] {
  return [...new Set(items)];
}

export function slugify(name: string, fallback = 'project'): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return s || fallback;
}

export function humanizeSlug(id: string): string {
  const slug = id.replace(/^[a-z]+:/, '').replace(/[-_]+/g, ' ').trim();
  return slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : id;
}

export function truncate(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…` : t;
}

// ---------------------------------------------------------------------------
// Markdown safety (repository text is untrusted data)
// ---------------------------------------------------------------------------

/**
 * Make repository-derived free text inert inside Markdown: single line, no raw HTML,
 * no link/image syntax (so nothing is auto-loaded by any Markdown viewer).
 */
export function mdSafe(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/\r?\n+/g, ' ')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .trim();
}

/** Same as mdSafe but also safe inside a GFM table cell. */
export function mdCell(text: string | null | undefined): string {
  return mdSafe(text).replace(/\|/g, '\\|');
}

/** Inline code span for identifiers / paths / conditions (no HTML is interpreted inside). */
export function mdCode(text: string | null | undefined): string {
  const t = (text ?? '').replace(/\r?\n+/g, ' ').replace(/`/g, "'").trim();
  return t ? `\`${t}\`` : '';
}

/** Fenced code block whose fence cannot be closed by the content. */
export function mdFence(text: string, lang = ''): string {
  let longest = 0;
  for (const m of text.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  const safeLang = /^[a-z0-9+#-]{0,20}$/i.test(lang) ? lang : '';
  return `${fence}${safeLang}\n${text}\n${fence}`;
}

/** Multi-line user text as a Markdown blockquote. */
export function mdQuote(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => `> ${l.replace(/</g, '&lt;').replace(/>/g, '&gt;')}`)
    .join('\n');
}

// ---------------------------------------------------------------------------
// References and evidence
// ---------------------------------------------------------------------------

export function rangeLabel(path: string, start: number, end: number): string {
  return `${path}:${start}${end !== start ? `-${end}` : ''}`;
}

/** End a fragment with exactly one period. */
export function sentence(text: string | null | undefined): string {
  const t = (text ?? '').trim().replace(/[.\s]+$/, '');
  return t ? `${t}.` : '';
}

/** Description worth showing next to a title (skips descriptions that just repeat it). */
export function extraDescription(title: string, description: string | null | undefined): string {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return description && norm(description) !== norm(title) ? description : '';
}

export function refLabel(ref: SourceRef | null | undefined): string {
  if (!ref) return 'no source reference';
  if (!ref.startLine) return ref.path;
  const end = ref.endLine && ref.endLine !== ref.startLine ? `-${ref.endLine}` : '';
  return `${ref.path}:${ref.startLine}${end}`;
}

export function codeTarget(ref: SourceRef): NavTarget {
  return { type: 'code', path: ref.path, startLine: ref.startLine, endLine: ref.endLine };
}

export function evidenceLabel(e: Evidence | null | undefined): string {
  if (!e) return 'unknown';
  return e.method === 'deterministic' ? e.status : `${e.status}, ${e.method}`;
}

export function uniqueRefs(refs: (SourceRef | null | undefined)[], max = 20): SourceRef[] {
  const seen = new Set<string>();
  const out: SourceRef[] = [];
  for (const r of refs) {
    if (!r || !r.path) continue;
    const key = `${r.path}|${r.startLine ?? ''}|${r.endLine ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
    if (out.length >= max) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Bundle lookups (cached per bundle object)
// ---------------------------------------------------------------------------

export interface Lookups {
  nodeById: Map<string, ArchNode>;
  edgeById: Map<string, ArchEdge>;
  flowById: Map<string, Flow>;
  epById: Map<string, EntryPoint>;
  invByPath: Map<string, InventoryFile>;
  childrenOf: Map<string, ArchNode[]>;
  outEdges: Map<string, ArchEdge[]>;
  inEdges: Map<string, ArchEdge[]>;
}

const lookupCache = new WeakMap<AnalysisBundle, Lookups>();

export function lookups(bundle: AnalysisBundle): Lookups {
  const cached = lookupCache.get(bundle);
  if (cached) return cached;
  const lk: Lookups = {
    nodeById: new Map(bundle.nodes.map((n) => [n.id, n])),
    edgeById: new Map(bundle.edges.map((e) => [e.id, e])),
    flowById: new Map(bundle.flows.map((f) => [f.id, f])),
    epById: new Map(bundle.entryPoints.map((e) => [e.id, e])),
    invByPath: new Map(bundle.inventory.map((f) => [f.path, f])),
    childrenOf: new Map(),
    outEdges: new Map(),
    inEdges: new Map(),
  };
  for (const n of bundle.nodes) {
    if (!n.parentId) continue;
    const list = lk.childrenOf.get(n.parentId) ?? [];
    list.push(n);
    lk.childrenOf.set(n.parentId, list);
  }
  for (const e of bundle.edges) {
    const o = lk.outEdges.get(e.source) ?? [];
    o.push(e);
    lk.outEdges.set(e.source, o);
    const i = lk.inEdges.get(e.target) ?? [];
    i.push(e);
    lk.inEdges.set(e.target, i);
  }
  lookupCache.set(bundle, lk);
  return lk;
}

/** Walk up the containment hierarchy to the first ancestor (or self) at `level`. */
export function ancestorAt(lk: Lookups, nodeId: string | null | undefined, level: ArchNode['level']): ArchNode | null {
  let cur = nodeId ? lk.nodeById.get(nodeId) : undefined;
  for (let guard = 0; cur && guard < 32; guard++) {
    if (cur.level === level) return cur;
    cur = cur.parentId ? lk.nodeById.get(cur.parentId) : undefined;
  }
  return null;
}

/** The A2 component containing a node or a file path (falls back to the A1 unit). */
export function componentOf(lk: Lookups, nodeId: string | null | undefined, path?: string | null): ArchNode | null {
  const viaNode = ancestorAt(lk, nodeId, 'A2');
  if (viaNode) return viaNode;
  if (path) {
    const inv = lk.invByPath.get(path);
    const viaMapped = ancestorAt(lk, inv?.mappedNodeId ?? null, 'A2');
    if (viaMapped) return viaMapped;
    const viaFile = ancestorAt(lk, `file:${path}`, 'A2');
    if (viaFile) return viaFile;
    const unit = ancestorAt(lk, inv?.mappedNodeId ?? `file:${path}`, 'A1');
    if (unit) return unit;
  }
  return ancestorAt(lk, nodeId, 'A1');
}

export function systemNode(bundle: AnalysisBundle): ArchNode | null {
  return bundle.nodes.find((n) => n.level === 'A0' && n.kind === 'system') ?? null;
}

export function unitsOf(bundle: AnalysisBundle): ArchNode[] {
  return bundle.nodes
    .filter((n) => n.level === 'A1' && n.kind !== 'actor')
    .sort((a, b) => Number(a.external) - Number(b.external) || b.fileCount - a.fileCount || a.id.localeCompare(b.id));
}

export function componentsOf(bundle: AnalysisBundle): ArchNode[] {
  return bundle.nodes.filter((n) => n.level === 'A2' && !n.external).sort((a, b) => a.id.localeCompare(b.id));
}

/** Components ranked by how central they are (files, flows, entry points, dependents). */
export function rankComponents(bundle: AnalysisBundle): ArchNode[] {
  const lk = lookups(bundle);
  const score = (n: ArchNode) =>
    n.fileCount + 3 * n.flows.length + 2 * n.entryPoints.length + (lk.inEdges.get(n.id)?.length ?? 0) + (n.kind === 'test-suite' ? -100 : 0);
  return componentsOf(bundle).sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
}

const FLOW_CATEGORY_RANK: Record<Flow['category'], number> = {
  'user-action': 0,
  api: 1,
  cli: 2,
  job: 3,
  pipeline: 3,
  event: 4,
  startup: 5,
  other: 6,
  test: 7,
};

/** Flows ranked: user-facing first, mapped before partial, then by size; ties by id. */
export function rankFlows(bundle: AnalysisBundle): Flow[] {
  return bundle.flows
    .slice()
    .sort(
      (a, b) =>
        FLOW_CATEGORY_RANK[a.category] - FLOW_CATEGORY_RANK[b.category] ||
        Number(a.status === 'partial') - Number(b.status === 'partial') ||
        b.steps.length - a.steps.length ||
        a.id.localeCompare(b.id),
    );
}

/** Primary path: start step, then "normal" (or async) transitions; substeps excluded. */
export function primaryPath(flow: Flow): FlowStep[] {
  const byId = new Map(flow.steps.map((s) => [s.id, s]));
  const nonSub = flow.steps.filter((s) => !s.isSubstep).sort((a, b) => a.index - b.index);
  const out: FlowStep[] = [];
  const seen = new Set<string>();
  let cur: FlowStep | undefined = byId.get(flow.startStepId) ?? nonSub[0];
  while (cur && !seen.has(cur.id) && out.length < 60) {
    seen.add(cur.id);
    out.push(cur);
    const step: FlowStep = cur;
    const t: FlowTransition | undefined = step.next.find((n) => n.kind === 'normal') ?? step.next.find((n) => n.kind === 'async');
    cur = t ? byId.get(t.stepId) : undefined;
    if (cur?.isSubstep) break;
  }
  if (out.length < 2 && nonSub.length >= 2) {
    // transitions missing: fall back to display order, skipping branch-only targets
    const branchTargets = new Set<string>();
    const normalTargets = new Set<string>();
    for (const s of flow.steps) {
      for (const t of s.next) (t.kind === 'branch' || t.kind === 'error' ? branchTargets : normalTargets).add(t.stepId);
    }
    return nonSub.filter((s) => !branchTargets.has(s.id) || normalTargets.has(s.id));
  }
  return out;
}

/** Steps reached only through branch/error transitions (not on the primary path, not substeps). */
export function offPathSteps(flow: Flow, primary: FlowStep[]): FlowStep[] {
  const onPath = new Set(primary.map((s) => s.id));
  return flow.steps.filter((s) => !s.isSubstep && !onPath.has(s.id)).sort((a, b) => a.index - b.index);
}

/** Incoming transition (from another step) leading to `stepId`, if any. */
export function incomingTransition(flow: Flow, stepId: string): { from: FlowStep; kind: string; condition?: string } | null {
  for (const s of flow.steps) {
    for (const t of s.next) if (t.stepId === stepId) return { from: s, kind: t.kind, condition: t.condition };
  }
  return null;
}

/** Representative node for aggregation: A2 component, else A1 unit, else the A0 actor/external itself. */
export function repNode(lk: Lookups, id: string): ArchNode | null {
  const c = ancestorAt(lk, id, 'A2');
  if (c) return c;
  const u = ancestorAt(lk, id, 'A1');
  if (u) return u;
  const n = lk.nodeById.get(id);
  return n && n.level === 'A0' && n.kind !== 'system' ? n : null;
}

export interface AggregatedEdge {
  source: ArchNode;
  target: ArchNode;
  kinds: string[];
  refs: SourceRef[];
  status: Evidence['status'];
  async: boolean;
  details: string[];
}

const aggCache = new WeakMap<AnalysisBundle, AggregatedEdge[]>();

/** Edges aggregated to component (A2) / unit (A1) level, whatever level the bundle stores them at. */
export function componentEdges(bundle: AnalysisBundle): AggregatedEdge[] {
  const cached = aggCache.get(bundle);
  if (cached) return cached;
  const lk = lookups(bundle);
  const STATUS_RANK: Record<Evidence['status'], number> = { 'source-confirmed': 0, 'runtime-observed': 1, inferred: 2, unknown: 3 };
  const agg = new Map<string, AggregatedEdge & { kindSet: Set<string>; detailSet: Set<string> }>();
  for (const e of bundle.edges) {
    const s = repNode(lk, e.source);
    const t = repNode(lk, e.target);
    if (!s || !t || s.id === t.id) continue;
    const key = `${s.id}|${t.id}`;
    let cur = agg.get(key);
    if (!cur) {
      cur = { source: s, target: t, kinds: [], refs: [], status: e.evidence.status, async: false, details: [], kindSet: new Set(), detailSet: new Set() };
      agg.set(key, cur);
    }
    cur.kindSet.add(e.kind);
    for (const d of [e.protocol, e.data]) if (d) cur.detailSet.add(d);
    if (cur.refs.length < 5) cur.refs.push(...e.evidence.refs.slice(0, 5 - cur.refs.length));
    if (STATUS_RANK[e.evidence.status] < STATUS_RANK[cur.status]) cur.status = e.evidence.status;
    cur.async = cur.async || e.async;
  }
  const out: AggregatedEdge[] = [...agg.values()]
    .map(({ kindSet, detailSet, ...rest }) => ({ ...rest, kinds: [...kindSet].sort(), details: [...detailSet].slice(0, 3) }))
    .sort((a, b) => a.source.id.localeCompare(b.source.id) || a.target.id.localeCompare(b.target.id));
  aggCache.set(bundle, out);
  return out;
}

const NON_DEPENDENCY = new Set(['tests', 'configures', 'deploys']);

/** Bounded reverse BFS at component level: who depends on `nodeId` (excluding tests/config/deploy links). */
export function dependentsOf(bundle: AnalysisBundle, nodeId: string, maxDepth = 3): { nodeId: string; name: string; distance: number; via: string }[] {
  const lk = lookups(bundle);
  const start = repNode(lk, nodeId) ?? lk.nodeById.get(nodeId);
  if (!start) return [];
  const reverse = new Map<string, { node: ArchNode; via: string }[]>();
  for (const e of componentEdges(bundle)) {
    const kinds = e.kinds.filter((k) => !NON_DEPENDENCY.has(k));
    if (!kinds.length) continue;
    const list = reverse.get(e.target.id) ?? [];
    list.push({ node: e.source, via: kinds.join(', ') });
    reverse.set(e.target.id, list);
  }
  const out: { nodeId: string; name: string; distance: number; via: string }[] = [];
  const seen = new Set<string>([start.id]);
  let frontier = [start.id];
  for (let d = 1; d <= maxDepth && frontier.length; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const { node, via } of reverse.get(id) ?? []) {
        if (seen.has(node.id)) continue;
        seen.add(node.id);
        out.push({ nodeId: node.id, name: node.name, distance: d, via });
        next.push(node.id);
      }
    }
    frontier = next;
  }
  return out.slice(0, 50);
}

// ---------------------------------------------------------------------------
// Concepts, depth and profile
// ---------------------------------------------------------------------------

/** Concept lookup that degrades gracefully if the library is unavailable. */
export function safeConcept(id: string): Concept | undefined {
  try {
    return getConcept(id);
  } catch {
    return undefined;
  }
}

export function conceptName(id: string): string {
  return safeConcept(id)?.name ?? humanizeSlug(id);
}

export const CATEGORY_LABEL: Record<ConceptCategory, string> = {
  language: 'languages',
  web: 'web',
  backend: 'backend',
  frontend: 'frontend',
  data: 'data engineering',
  database: 'databases',
  'ai-ml': 'AI/ML',
  statistics: 'statistics',
  'distributed-systems': 'distributed systems',
  devops: 'DevOps',
  security: 'security',
  testing: 'testing',
  'programming-fundamentals': 'programming fundamentals',
  math: 'math',
  architecture: 'software architecture',
};

/** Effective default depth: concept override > project override > domain override > global. */
export function depthFor(profile: LearnerProfile, projectId: string, concept: Concept | undefined, conceptId: string): Depth {
  const c = profile.conceptDepth?.[conceptId];
  if (c !== undefined) return c;
  const p = profile.projectDepth?.[projectId];
  if (p !== undefined) return p;
  const d = concept ? profile.domainDepth?.[concept.category] : undefined;
  if (d !== undefined) return d;
  return profile.globalDepth ?? 1;
}

/** Curated text closest to the requested depth (prefers lower depths when missing). */
export function depthText(concept: Concept, depth: Depth): { depth: Depth; text: string } | null {
  const order: Depth[] = [depth];
  for (let k = 1; k <= 5; k++) {
    if (depth - k >= 0) order.push((depth - k) as Depth);
    if (depth + k <= 5) order.push((depth + k) as Depth);
  }
  for (const d of order) {
    const t = concept.depths[d];
    if (t && t.trim()) return { depth: d, text: t };
  }
  return null;
}

/** Self-reported familiarity for a concept: concept id, then its domain, then comfort ratings. */
export function familiarityFor(
  profile: LearnerProfile,
  conceptId: string,
  concept: Concept | undefined,
): { level: Familiarity; source: string } | null {
  const fam = profile.familiarity ?? {};
  if (fam[conceptId]) return { level: fam[conceptId], source: conceptName(conceptId) };
  if (concept && fam[concept.category]) return { level: fam[concept.category], source: CATEGORY_LABEL[concept.category] };
  if (concept && (concept.category === 'math' || concept.category === 'statistics') && profile.comfortWithMath && profile.comfortWithMath !== 'some') {
    return { level: profile.comfortWithMath, source: 'math (your comfort-with-math rating)' };
  }
  if (concept && concept.category === 'programming-fundamentals' && profile.comfortWithCode && profile.comfortWithCode !== 'some') {
    return { level: profile.comfortWithCode, source: 'code (your comfort-with-code rating)' };
  }
  return null;
}

export function isComfortable(level: Familiarity | undefined | null): boolean {
  return level === 'comfortable' || level === 'expert';
}

/** Prerequisite-first ordering inside `ids`; ties keep the given order; cycles are broken safely. */
export function topoSort(ids: string[], prereqsOf: (id: string) => string[]): string[] {
  const set = new Set(ids);
  const indeg = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const id of ids) indeg.set(id, 0);
  for (const id of ids) {
    for (const p of unique(prereqsOf(id))) {
      if (!set.has(p) || p === id) continue;
      indeg.set(id, (indeg.get(id) ?? 0) + 1);
      const list = dependents.get(p) ?? [];
      list.push(id);
      dependents.set(p, list);
    }
  }
  const pos = new Map(ids.map((id, i) => [id, i]));
  const ready = ids.filter((id) => indeg.get(id) === 0);
  const out: string[] = [];
  while (ready.length) {
    ready.sort((a, b) => (pos.get(a) ?? 0) - (pos.get(b) ?? 0));
    const id = ready.shift() as string;
    out.push(id);
    for (const d of dependents.get(id) ?? []) {
      const n = (indeg.get(d) ?? 0) - 1;
      indeg.set(d, n);
      if (n === 0) ready.push(d);
    }
  }
  // cycle remainder: keep given order
  for (const id of ids) if (!out.includes(id)) out.push(id);
  return out;
}

// ---------------------------------------------------------------------------
// Mastery subjects
// ---------------------------------------------------------------------------

export function projectSubjectId(projectId: string, entityId: string): string {
  return `project:${projectId}:${entityId}`;
}

export function parseSubjectId(
  subjectId: string,
  projectId?: string | null,
): { scope: 'concept' | 'project' | 'other'; projectId: string | null; entityId: string } {
  if (subjectId.startsWith('concept:')) return { scope: 'concept', projectId: null, entityId: subjectId };
  if (subjectId.startsWith('project:')) {
    if (projectId && subjectId.startsWith(`project:${projectId}:`)) {
      return { scope: 'project', projectId, entityId: subjectId.slice(`project:${projectId}:`.length) };
    }
    const rest = subjectId.slice('project:'.length);
    const i = rest.indexOf(':');
    if (i > 0) return { scope: 'project', projectId: rest.slice(0, i), entityId: rest.slice(i + 1) };
  }
  return { scope: 'other', projectId: null, entityId: subjectId };
}

export function masteryFor(records: MasteryRecord[], subjectId: string): MasteryRecord | null {
  return records.find((r) => r.subjectId === subjectId) ?? null;
}

/** Display name and navigation target for a mastery subject in the given bundle. */
export function resolveSubject(
  bundle: AnalysisBundle,
  projectId: string,
  subjectId: string,
): { name: string; target: NavTarget | null; kind: 'concept' | 'flow' | 'node' | 'entry-point' | 'unknown' } {
  const parsed = parseSubjectId(subjectId, projectId);
  if (parsed.scope === 'concept') {
    return { name: conceptName(subjectId), target: { type: 'concept', conceptId: subjectId }, kind: 'concept' };
  }
  const lk = lookups(bundle);
  const id = parsed.entityId;
  const flow = lk.flowById.get(id);
  if (flow) return { name: flow.name, target: { type: 'flow', flowId: flow.id }, kind: 'flow' };
  const node = lk.nodeById.get(id);
  if (node) return { name: node.name, target: { type: 'node', nodeId: node.id }, kind: 'node' };
  const ep = lk.epById.get(id);
  if (ep) {
    return {
      name: ep.name,
      target: ep.flowId ? { type: 'flow', flowId: ep.flowId } : codeTarget(ep.ref),
      kind: 'entry-point',
    };
  }
  return { name: id, target: null, kind: 'unknown' };
}

// ---------------------------------------------------------------------------
// Source excerpts (redacted content only; never from excluded files)
// ---------------------------------------------------------------------------

export function sourceExcerpt(
  bundle: AnalysisBundle,
  getFileContent: (path: string) => string | null,
  ref: SourceRef | null | undefined,
  maxLines = 15,
): { text: string; startLine: number; endLine: number; language: string | null } | null {
  if (!ref?.path || !ref.startLine) return null;
  const inv = lookups(bundle).invByPath.get(ref.path);
  // unknown or excluded files never contribute content
  if (!inv || inv.status === 'excluded') return null;
  let content: string | null = null;
  try {
    content = getFileContent(ref.path);
  } catch {
    content = null;
  }
  if (!content) return null;
  const lines = content.split(/\r?\n/);
  const start = Math.min(Math.max(1, ref.startLine), lines.length);
  const end = Math.min(lines.length, Math.max(start, ref.endLine ?? start), start + Math.max(1, maxLines) - 1);
  const text = lines.slice(start - 1, end).join('\n');
  if (!text.trim()) return null;
  return { text, startLine: start, endLine: end, language: inv.language };
}
