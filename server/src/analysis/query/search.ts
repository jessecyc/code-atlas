/**
 * Search by name (parts, files, functions, settings, things the project can do, ideas) and in the text of every file.
 * Names are scored: exact > prefix > whole token > token prefix > substring, case-insensitive; secondary fields
 * (paths, qualified names, ids) count slightly less than the label. Text hits follow after the names.
 */
import type { ArchNode, Door, NavTarget, NodeKind, SearchResult, SettingFact, SymbolKind, TechCategory } from '@codeatlas/shared';
import { plainRoute } from '../flows/route-table.js';
import { isFolderEntry } from '../inventory.js';
import { conceptName } from '../../learning/util.js';
import type { BundleIndex } from '../query.js';
import { techNodeId } from './lens.js';
import { textSearch } from './text-search.js';

interface Candidate {
  type: SearchResult['type'];
  id: string;
  label: string;
  detail: string;
  target: NavTarget;
  alts: string[];
}

/** decides between results whose names match equally well */
const TYPE_BOOST: Record<SearchResult['type'], number> = {
  door: 9,
  node: 5,
  flow: 4,
  'entry-point': 3,
  symbol: 2,
  technology: 2,
  text: 1,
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

const NODE_WORD: Partial<Record<NodeKind, string>> = {
  system: 'The whole project', actor: 'Who or what uses it', external: 'Outside service', 'ai-service': 'Outside service', client: 'What people see',
  service: 'Server program', worker: 'Background program', cli: 'Command', datastore: 'Where data is kept', cache: 'Short-term memory', queue: 'Waiting list',
};

function nodeDetail(n: ArchNode, parent: ArchNode | undefined): string {
  return NODE_WORD[n.kind] ?? (parent && parent.level !== 'A0' ? `Part of ${parent.name}` : 'Part of the project');
}

const SYMBOL_WORD: Partial<Record<SymbolKind, string>> = {
  class: 'Class', variable: 'Value', constant: 'Value', interface: 'Type', type: 'Type', component: 'Piece of the screen', 'route-handler': 'Answers an address',
};
const TECH_WORD: Partial<Record<TechCategory, string>> = { language: 'Language', database: 'Database', infrastructure: 'Infrastructure', tool: 'Tool', protocol: 'Protocol', pattern: 'Pattern' };

const placeText = (path: string, line: number | null | undefined): string => (line ? `${path}, line ${line}` : path);
const codeTarget = (path: string, startLine?: number | null, endLine?: number): NavTarget => ({
  type: 'code',
  path,
  ...(startLine ? { startLine, endLine: endLine ?? startLine } : {}),
});

function buildCandidates(ix: BundleIndex): Candidate[] {
  const b = ix.bundle;
  return [
    ...b.nodes.filter((n) => !n.id.startsWith('file:') && !n.id.startsWith('sym:')).map((n) => nodeCandidate(ix, n)),
    ...b.inventory.filter((f) => !isFolderEntry(f)).map(
      (f): Candidate => ({
        type: 'file',
        id: f.path,
        label: f.path.split('/').pop() ?? f.path,
        detail: f.status === 'excluded' ? `${f.path}, left closed` : f.path,
        target: codeTarget(f.path),
        alts: [f.path],
      }),
    ),
    ...b.symbols.map(
      (s): Candidate => ({
        type: 'symbol',
        id: s.id,
        label: s.name,
        detail: `${SYMBOL_WORD[s.kind] ?? 'Function'} in ${placeText(s.path, s.startLine)}`,
        target: codeTarget(s.path, s.startLine, s.endLine),
        alts: [s.qualifiedName],
      }),
    ),
    ...technologyCandidates(ix),
    ...(b.insight?.doors ?? []).filter(isListed).map(doorCandidate),
    ...(b.insight?.facts.settings.items ?? []).flatMap((s) => settingCandidate(s) ?? []),
    ...b.flows.map((f): Candidate => ({ type: 'flow', id: f.id, label: f.name, detail: f.technicalName, target: { type: 'flow', flowId: f.id }, alts: [f.technicalName] })),
    ...b.entryPoints.map(
      (e): Candidate => ({
        type: 'entry-point',
        id: e.id,
        label: e.route ? e.name.replace(e.route, () => plainRoute(e.route!)) : e.name,
        detail: placeText(e.ref.path, e.ref.startLine),
        target: e.flowId ? { type: 'flow', flowId: e.flowId } : codeTarget(e.ref.path, e.ref.startLine, e.ref.endLine),
        alts: [e.route ?? '', e.method && e.route ? `${e.method} ${e.route}` : ''].filter(Boolean),
      }),
    ),
    ...[...new Set(b.conceptInstances.map((c) => c.conceptId))].map((conceptId): Candidate => {
      const slug = conceptId.replace(/^concept:/, '');
      return { type: 'concept', id: conceptId, label: conceptName(conceptId), detail: 'An idea this project uses', target: { type: 'concept', conceptId }, alts: [slug, slug.replace(/-/g, ' ')] };
    }),
  ];
}

function nodeCandidate(ix: BundleIndex, n: ArchNode): Candidate {
  const parent = n.parentId ? ix.nodeById.get(n.parentId) : undefined;
  return { type: 'node', id: n.id, label: n.name, detail: nodeDetail(n, parent), target: { type: 'node', nodeId: n.id }, alts: [n.id, ...n.tags] };
}

function technologyCandidates(ix: BundleIndex): Candidate[] {
  return ix.bundle.technologies.map((t): Candidate => {
    const nodeId = [techNodeId(t), ...t.nodeIds].find((id) => ix.nodeById.has(id));
    const ref = t.usageSites[0] ?? t.declaredIn[0];
    const target: NavTarget = nodeId || !ref ? { type: 'node', nodeId: nodeId ?? techNodeId(t) } : codeTarget(ref.path, ref.startLine, ref.endLine);
    return { type: 'technology', id: t.id, label: t.name, detail: `${TECH_WORD[t.category] ?? 'Library'}${t.version ? ` ${t.version}` : ''}`, target, alts: [t.id] };
  });
}

const isListed = (d: Door): boolean => d.hidden === null || d.hidden === 'tooling';

/** `id` is the door's id, which opens it under "What it can do"; the target leads to the code that answers it. */
function doorCandidate(d: Door): Candidate {
  const ref = d.answeredBy[0]?.ref ?? d.labelRef ?? d.usedBy[0]?.ref;
  return { type: 'door', id: d.id, label: d.label, detail: d.label === d.literal && ref ? placeText(ref.path, ref.line) : d.literal, target: ref ? codeTarget(ref.path, ref.line, ref.endLine) : { type: 'home' }, alts: [d.literal, d.area, ...(d.kind === 'action' ? d.usedBy.map((u) => u.label) : [])] };
}

/** Settings have no type of their own; their id starts with "setting:". */
function settingCandidate(s: SettingFact): Candidate | null {
  const ref = s.readAt[0] ?? s.documentedAt ?? s.setAt[0];
  if (!ref) return null;
  const where = s.readAt.length ? 'read in' : 'named in';
  return { type: 'text', id: `setting:${s.name}`, label: s.name, detail: `Setting, ${where} ${placeText(ref.path, ref.line)}`, target: codeTarget(ref.path, ref.line), alts: s.aliases };
}

/** Results by name only. */
export function searchBundle(ix: BundleIndex, q: string, types?: string[], limit = 30): SearchResult[] {
  const query = q.trim();
  if (!query) return [];
  const allowed = types && types.length ? new Set<string>(types) : null;
  // doors describe the same things as flows and entry points, in better words
  const replaced = new Set<string>(!allowed && ix.bundle.insight?.doors.length ? ['flow', 'entry-point'] : []);
  const scored: SearchResult[] = [];
  for (const c of candidates(ix)) {
    if (replaced.has(c.type) || (allowed && !allowed.has(c.type))) continue;
    let s = scoreText(query, c.label);
    for (const alt of c.alts) s = Math.max(s, Math.round(scoreText(query, alt) * 0.8));
    if (!s) continue;
    scored.push({ type: c.type, id: c.id, label: c.label, detail: c.detail, target: c.target, score: s + TYPE_BOOST[c.type] / 10 });
  }
  scored.sort((a, b) => b.score - a.score || a.label.length - b.label.length || a.label.localeCompare(b.label));
  return scored.slice(0, Math.max(1, limit));
}

/** text hits that keep a seat when the names alone would fill the list */
const TEXT_SEATS = 10;

/**
 * The results by name, followed by places in the text of the files. `contents` is asked for only when the text has
 * to be searched.
 */
export function withTextHits(names: SearchResult[], contents: () => ReadonlyMap<string, string>, q: string, types?: string[], limit = 30): SearchResult[] {
  if (types?.length && !types.includes('text')) return names;
  const inText = textResults(contents(), q, limit);
  const seats = Math.min(inText.length, Math.max(limit - names.length, Math.min(TEXT_SEATS, Math.ceil(limit / 3))));
  return [...names.slice(0, limit - seats), ...inText.slice(0, seats)];
}

function textResults(contents: ReadonlyMap<string, string>, q: string, limit: number): SearchResult[] {
  if (/^\w?$/.test(q.trim())) return []; // a single letter is everywhere
  return textSearch(contents, q, limit).hits.map((h, i) => ({
    type: 'text',
    id: `${h.path}:${h.line}`,
    label: h.snippet,
    detail: `${placeText(h.path, h.line)}${h.count > 1 ? `, and ${h.count - 1} more ${h.count === 2 ? 'place' : 'places'} in this file` : ''}`,
    target: codeTarget(h.path, h.line),
    // below every name, in the order of the text search
    score: 1 - i / 1000,
  }));
}
