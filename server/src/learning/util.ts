/**
 * Small helpers that the learning module and the report share: hashing, Markdown safety, bundle lookups, the subjects of
 * progress records and source excerpts. Nothing here reads the clock except nowIso().
 */
import { createHash } from 'node:crypto';
import type { AnalysisBundle, ArchEdge, ArchNode, Concept, EntryPoint, Flow, InventoryFile, NavTarget, SourceRef } from '@codeatlas/shared';
import { getConcept } from '../knowledge/index.js';

export function shortHash(input: string, len = 12): string {
  return createHash('sha256').update(input).digest('hex').slice(0, len);
}

export function nowIso(): string {
  return new Date().toISOString();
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

export function rangeLabel(path: string, start: number, end: number): string {
  return `${path}:${start}${end !== start ? `-${end}` : ''}`;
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

// ---------------------------------------------------------------------------
// Concepts and the subjects of progress records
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

function humanizeSlug(id: string): string {
  const slug = id.replace(/^[a-z]+:/, '').replace(/[-_]+/g, ' ').trim();
  return slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : id;
}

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
      target: ep.flowId ? { type: 'flow', flowId: ep.flowId } : { type: 'code', path: ep.ref.path, startLine: ep.ref.startLine, endLine: ep.ref.endLine },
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
