/**
 * Search across nodes, files, symbols, technologies, flows, entry points and concept
 * instances. Scoring: exact > prefix > whole token > token prefix > substring, case-insensitive;
 * secondary fields (paths, qualified names, ids) count slightly less than the label.
 */
import type { NavTarget, SearchResult } from '@codeatlas/shared';
import type { BundleIndex } from '../query.js';
import { techNodeId } from './lens.js';

interface Candidate {
  type: SearchResult['type'];
  id: string;
  label: string;
  detail: string;
  target: NavTarget;
  alts: string[];
}

const TYPE_BOOST: Record<SearchResult['type'], number> = {
  node: 5,
  flow: 4,
  'entry-point': 3,
  symbol: 2,
  technology: 2,
  concept: 1,
  file: 1,
};

function tokens(s: string): string[] {
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Score one text against the query (0 = no match). */
export function scoreText(q: string, text: string): number {
  const ql = q.toLowerCase().trim();
  const s = text.toLowerCase();
  if (!ql || !s) return 0;
  if (s === ql) return 100;
  if (s.startsWith(ql)) return 80;
  const toks = tokens(text);
  const qtoks = tokens(q);
  if (qtoks.length === 1) {
    if (toks.includes(qtoks[0])) return 65;
    if (toks.some((t) => t.startsWith(qtoks[0]))) return 55;
  } else if (qtoks.length > 1 && qtoks.every((qt) => toks.includes(qt))) return 60;
  if (s.includes(ql)) return 40;
  if (qtoks.length > 1 && qtoks.every((qt) => s.includes(qt))) return 30;
  return 0;
}

const candidateCache = new WeakMap<BundleIndex, Candidate[]>();

function candidates(ix: BundleIndex): Candidate[] {
  const cached = candidateCache.get(ix);
  if (cached) return cached;
  const built = buildCandidates(ix);
  candidateCache.set(ix, built);
  return built;
}

function buildCandidates(ix: BundleIndex): Candidate[] {
  const b = ix.bundle;
  const out: Candidate[] = [];
  for (const n of b.nodes) {
    if (n.id.startsWith('file:') || n.id.startsWith('sym:')) continue;
    const parent = n.parentId ? ix.nodeById.get(n.parentId)?.name : null;
    out.push({
      type: 'node',
      id: n.id,
      label: n.name,
      detail: `${n.kind} (${n.level})${parent ? ` in ${parent}` : ''}`,
      target: { type: 'node', nodeId: n.id },
      alts: [n.id, ...n.tags],
    });
  }
  for (const f of b.inventory) {
    out.push({
      type: 'file',
      id: f.path,
      label: f.path.split('/').pop() ?? f.path,
      detail: `${f.path}${f.language ? ` (${f.language})` : ''}${f.status !== 'analyzed' ? `, ${f.status}` : ''}`,
      target: { type: 'code', path: f.path },
      alts: [f.path],
    });
  }
  for (const s of b.symbols) {
    out.push({
      type: 'symbol',
      id: s.id,
      label: s.name,
      detail: `${s.kind} in ${s.path}:${s.startLine}`,
      target: { type: 'code', path: s.path, startLine: s.startLine, endLine: s.endLine },
      alts: [s.qualifiedName],
    });
  }
  for (const t of b.technologies) {
    let target: NavTarget;
    if (ix.nodeById.has(techNodeId(t))) target = { type: 'node', nodeId: techNodeId(t) };
    else if (t.nodeIds.find((id) => ix.nodeById.has(id))) target = { type: 'node', nodeId: t.nodeIds.find((id) => ix.nodeById.has(id))! };
    else if (t.usageSites[0]) target = { type: 'code', path: t.usageSites[0].path, startLine: t.usageSites[0].startLine, endLine: t.usageSites[0].endLine };
    else if (t.declaredIn[0]) target = { type: 'code', path: t.declaredIn[0].path, startLine: t.declaredIn[0].startLine, endLine: t.declaredIn[0].endLine };
    else target = { type: 'node', nodeId: techNodeId(t) };
    out.push({
      type: 'technology',
      id: t.id,
      label: t.name,
      detail: `${t.category}${t.version ? ` ${t.version}` : ''}${t.used ? `, used in ${t.usageSites.length} place${t.usageSites.length === 1 ? '' : 's'}` : ', not referenced from source'}`,
      target,
      alts: [t.id],
    });
  }
  for (const f of b.flows) {
    out.push({
      type: 'flow',
      id: f.id,
      label: f.name,
      detail: `${f.category} flow: ${f.technicalName}${f.status === 'partial' ? ' (partial)' : ''}`,
      target: { type: 'flow', flowId: f.id },
      alts: [f.technicalName],
    });
  }
  for (const e of b.entryPoints) {
    out.push({
      type: 'entry-point',
      id: e.id,
      label: e.name,
      detail: `${e.kind} at ${e.ref.path}${e.ref.startLine ? `:${e.ref.startLine}` : ''}${e.flowId ? '' : ' (no flow)'}`,
      target: e.flowId ? { type: 'flow', flowId: e.flowId } : { type: 'code', path: e.ref.path, startLine: e.ref.startLine, endLine: e.ref.endLine },
      alts: [e.route ?? '', e.method && e.route ? `${e.method} ${e.route}` : ''].filter(Boolean),
    });
  }
  const seenConcepts = new Set<string>();
  for (const c of b.conceptInstances) {
    if (seenConcepts.has(c.conceptId)) continue;
    seenConcepts.add(c.conceptId);
    const slug = c.conceptId.replace(/^concept:/, '');
    out.push({
      type: 'concept',
      id: c.conceptId,
      label: slug.replace(/-/g, ' '),
      detail: c.role,
      target: { type: 'concept', conceptId: c.conceptId },
      alts: [slug],
    });
  }
  return out;
}

export function searchBundle(ix: BundleIndex, q: string, types?: string[], limit = 30): SearchResult[] {
  const query = q.trim();
  if (!query) return [];
  const allowed = types && types.length ? new Set(types) : null;
  const scored: SearchResult[] = [];
  for (const c of candidates(ix)) {
    if (allowed && !allowed.has(c.type)) continue;
    let s = scoreText(query, c.label);
    for (const alt of c.alts) s = Math.max(s, Math.round(scoreText(query, alt) * 0.8));
    if (!s) continue;
    scored.push({ type: c.type, id: c.id, label: c.label, detail: c.detail, target: c.target, score: s + TYPE_BOOST[c.type] / 10 });
  }
  scored.sort((a, b) => b.score - a.score || a.label.length - b.label.length || a.label.localeCompare(b.label));
  return scored.slice(0, Math.max(1, limit));
}
