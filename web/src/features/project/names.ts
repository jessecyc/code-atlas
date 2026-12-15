/**
 * Human names for analysis ids (UX: never show internal ids such as
 * "sym:server/cache/taskCache.js#TtlCache.clear" or "flow:ui-change-on-task-list" as labels).
 *
 * A NameIndex is built from data the pages already fetch (system lens / architecture nodes, the flow list
 * with its entry points, technologies). Ids that are not in the index fall back to what the id itself
 * says reliably: a file id carries its path, a symbol id its path and qualified name, an entry-point id
 * its kind, file and name. Nothing is invented; an unknown flow is called "Flow walkthrough", not a
 * guessed name.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  ArchNode,
  AskScope,
  EntryPoint,
  FlowDetailResponse,
  FlowListResponse,
  FlowSummary,
  LearningPathsResponse,
  LensResponse,
  NavTarget,
  NodeDetailResponse,
  NodeKind,
  TechnologiesResponse,
  TechnologyInstance,
} from '@codeatlas/shared';
import { api, getJson } from '../../lib/api';
import { kindMeta } from '../graph/meta';

export type IndexedNode = Pick<ArchNode, 'id' | 'name' | 'kind' | 'level' | 'parentId' | 'files'>;

export interface NameIndex {
  nodes: Map<string, IndexedNode>;
  flows: Map<string, string>;
  /** flow id -> step id -> step title (only for flows whose detail is loaded) */
  steps: Map<string, Map<string, string>>;
  entryPoints: Map<string, EntryPoint>;
  technologies: Map<string, string>;
  /** lesson id -> title (only when learning paths are loaded) */
  lessons: Map<string, string>;
}

export interface NameSources {
  nodes?: ArchNode[] | IndexedNode[];
  flows?: FlowSummary[];
  flowDetails?: FlowDetailResponse['flow'][];
  entryPoints?: EntryPoint[];
  technologies?: TechnologyInstance[];
  lessons?: { id: string; title: string }[];
}

export function buildNameIndex(src: NameSources): NameIndex {
  const nodes = new Map<string, IndexedNode>();
  for (const n of src.nodes ?? []) nodes.set(n.id, { id: n.id, name: n.name, kind: n.kind, level: n.level, parentId: n.parentId, files: n.files ?? [] });
  const flows = new Map<string, string>();
  for (const f of src.flows ?? []) flows.set(f.id, f.name);
  const steps = new Map<string, Map<string, string>>();
  for (const f of src.flowDetails ?? []) {
    flows.set(f.id, f.name);
    steps.set(f.id, new Map(f.steps.map((s) => [s.id, s.title] as const)));
  }
  const entryPoints = new Map<string, EntryPoint>();
  for (const e of src.entryPoints ?? []) entryPoints.set(e.id, e);
  const technologies = new Map<string, string>();
  for (const t of src.technologies ?? []) technologies.set(t.id, t.name);
  const lessons = new Map<string, string>();
  for (const l of src.lessons ?? []) lessons.set(l.id, l.title);
  return { nodes, flows, steps, entryPoints, technologies, lessons };
}

// ---------------------------------------------------------------------------
// id parsing
// ---------------------------------------------------------------------------

export function basename(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}

/** "sym:<path>#<qualified name>" -> parts (null for other ids) */
export function parseSymbolId(id: string): { path: string; name: string } | null {
  const m = /^sym:([^#]+)#(.+)$/.exec(id);
  return m ? { path: m[1], name: m[2] } : null;
}

/** "file:<path>" -> path (null for other ids) */
export function filePathOf(id: string): string | null {
  return id.startsWith('file:') ? id.slice(5) : null;
}

const PREFIX_KIND: Record<string, string> = {
  sys: 'System',
  actor: 'Actor',
  ext: 'External system',
  unit: 'System unit',
  comp: 'Component',
  store: 'Data store',
  file: 'File',
  sym: 'Symbol',
};

export type NodeGranularity = 'component' | 'file' | 'symbol' | 'other';

/** Whether an id is a component-level part (system, unit, component, store, actor, external), a file or a symbol. */
export function granularityOf(id: string, ix?: NameIndex | null): NodeGranularity {
  const n = ix?.nodes.get(id);
  if (n) return n.level === 'A4' ? 'symbol' : n.kind === 'file' || n.level === 'A3' ? 'file' : 'component';
  const prefix = /^([a-z-]+):/.exec(id)?.[1] ?? '';
  if (prefix === 'sym') return 'symbol';
  if (prefix === 'file') return 'file';
  if (['sys', 'actor', 'ext', 'unit', 'comp', 'store'].includes(prefix)) return 'component';
  return 'other';
}

export interface NodeLabel {
  /** what to show: component name, file path, or qualified symbol name */
  name: string;
  /** "Component", "File", "Symbol", ... */
  kind: string;
  /** e.g. "in server/cache/taskCache.js" for a symbol */
  detail?: string;
  /** source file, when known from the id */
  path?: string;
  /** true when the name comes from the analysis index (not derived from the id) */
  resolved: boolean;
}

export function nodeLabel(id: string, ix?: NameIndex | null): NodeLabel {
  const n = ix?.nodes.get(id);
  const sym = parseSymbolId(id);
  const file = filePathOf(id);
  if (n) {
    const kind = kindMeta(n.kind as NodeKind).label;
    if (sym) return { name: n.name, kind, detail: `in ${sym.path}`, path: sym.path, resolved: true };
    if (file) return { name: file, kind, path: file, resolved: true };
    return { name: n.name, kind, resolved: true };
  }
  if (sym) return { name: sym.name, kind: 'Symbol', detail: `in ${sym.path}`, path: sym.path, resolved: false };
  if (file) return { name: file, kind: 'File', path: file, resolved: false };
  const prefix = /^([a-z-]+):/.exec(id)?.[1] ?? '';
  return { name: id.replace(/^[a-z-]+:/, ''), kind: PREFIX_KIND[prefix] ?? 'Part', resolved: false };
}

/** "Component HTTP routes", "Symbol TtlCache.clear in server/cache/taskCache.js", "File public/api.js" */
export function nodeText(id: string, ix?: NameIndex | null): string {
  const l = nodeLabel(id, ix);
  return `${l.kind} ${l.name}${l.detail ? ` ${l.detail}` : ''}`;
}

export function flowName(id: string, ix?: NameIndex | null): string | null {
  return ix?.flows.get(id) ?? null;
}

export function stepTitle(flowId: string, stepId: string, ix?: NameIndex | null): string | null {
  return ix?.steps.get(flowId)?.get(stepId) ?? null;
}

const EP_KIND: Record<string, string> = {
  'http-route': 'HTTP route',
  'ui-event': 'UI event',
  cli: 'Command',
  main: 'Program entry',
  script: 'Script',
  job: 'Scheduled job',
  'event-consumer': 'Event consumer',
  notebook: 'Notebook',
  test: 'Test',
  'library-export': 'Library export',
};

export function entryPointLabel(id: string, ix?: NameIndex | null): NodeLabel {
  const ep = ix?.entryPoints.get(id);
  if (ep) {
    const name = ep.method && ep.route ? `${ep.method} ${ep.route}` : ep.route || ep.name;
    return { name, kind: EP_KIND[ep.kind] ?? 'Entry point', detail: `in ${ep.ref.path}`, path: ep.ref.path, resolved: true };
  }
  const m = /^ep:([^:]+):([^#]*)(?:#(.*))?$/.exec(id);
  if (m) {
    const [, kind, path, name] = m;
    return { name: name || basename(path), kind: EP_KIND[kind] ?? 'Entry point', detail: path ? `in ${path}` : undefined, path: path || undefined, resolved: false };
  }
  return { name: id.replace(/^[a-z-]+:/, ''), kind: 'Entry point', resolved: false };
}

export function technologyName(id: string, ix?: NameIndex | null): string {
  return ix?.technologies.get(id) ?? id.replace(/^[a-z-]+:/, '');
}

/** "concept:react-hooks" -> "React hooks" (concept ids are curated slugs) */
export function conceptName(id: string): string {
  const s = id.replace(/^concept:/, '').replace(/[-_]+/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : id;
}

/** "calls|comp:a|comp:b" -> names of both ends (null when the id is not in that form) */
export function edgeEnds(id: string): { kind: string; source: string; target: string } | null {
  const parts = id.split('|');
  if (parts.length < 3 || !parts[1] || !parts[2]) return null;
  return { kind: parts[0], source: parts[1], target: parts.slice(2).join('|') };
}

function edgeText(id: string, ix?: NameIndex | null): string {
  const e = edgeEnds(id);
  if (!e) return 'Relationship';
  return `Relationship ${nodeLabel(e.source, ix).name} → ${nodeLabel(e.target, ix).name} (${e.kind})`;
}

/** Human description of a navigation target (bookmarks, notes, reports). */
export function targetText(t: NavTarget, ix?: NameIndex | null): string {
  switch (t.type) {
    case 'home':
      return 'Project home';
    case 'node':
      return nodeText(t.nodeId, ix);
    case 'edge':
      return edgeText(t.edgeId, ix);
    case 'flow': {
      const name = flowName(t.flowId, ix);
      const step = t.stepId ? stepTitle(t.flowId, t.stepId, ix) : null;
      return `${name ? `Flow “${name}”` : 'Flow walkthrough'}${step ? `, step “${step}”` : ''}`;
    }
    case 'code':
      return `${t.path}${t.startLine ? `:${t.startLine}` : ''}`;
    case 'concept':
      return `Concept ${conceptName(t.conceptId)}`;
    case 'lesson': {
      const title = ix?.lessons.get(t.lessonId);
      return title ? `Lesson “${title}”` : 'Lesson';
    }
    case 'coverage':
      return 'Coverage';
  }
}

/** Human description of an Ask scope (conversations). */
export function scopeText(s: AskScope, ix?: NameIndex | null): string {
  switch (s.type) {
    case 'project':
      return 'Whole project';
    case 'node':
      return nodeText(s.nodeId, ix);
    case 'edge':
      return edgeText(s.edgeId, ix);
    case 'flow':
      return targetText({ type: 'flow', flowId: s.flowId, stepId: s.stepId }, ix);
    case 'code':
      return `${s.path}${s.startLine ? `:${s.startLine}` : ''}`;
    case 'concept':
      return `Concept ${conceptName(s.conceptId)}`;
    case 'lesson': {
      const title = ix?.lessons.get(s.lessonId);
      return title ? `Lesson “${title}”` : 'Lesson';
    }
  }
}

// ---------------------------------------------------------------------------
// Grouping changed parts under their component (Changes page)
// ---------------------------------------------------------------------------

export interface PartGroup {
  /** component id, or null for parts no mapped component contains */
  componentId: string | null;
  /** the component itself is in the list (e.g. a new component) */
  includesComponent: boolean;
  /** files and symbols inside the component, in input order */
  parts: string[];
}

/** Most specific indexed component (fewest files) that lists `path` among its files. */
function componentOfPath(path: string, ix: NameIndex | null | undefined, byPath: Map<string, string | null>): string | null {
  if (byPath.has(path)) return byPath.get(path)!;
  let best: IndexedNode | null = null;
  for (const n of ix?.nodes.values() ?? []) {
    if (n.level !== 'A2' && n.level !== 'A1') continue;
    if (!n.files.includes(path)) continue;
    if (!best || (n.level === 'A2' && best.level !== 'A2') || (n.level === best.level && n.files.length < best.files.length)) best = n;
  }
  byPath.set(path, best?.id ?? null);
  return best?.id ?? null;
}

/**
 * Group changed node ids: component-level ids head their own group; file and symbol ids are placed under
 * the component that contains their file (file node's parent when indexed, else the component listing
 * the path). Groups keep first-appearance order with component-only groups first.
 */
export function groupParts(ids: string[], ix?: NameIndex | null): PartGroup[] {
  const groups = new Map<string, PartGroup>();
  const byPath = new Map<string, string | null>();
  const key = (c: string | null) => c ?? '';
  const get = (c: string | null) => {
    let g = groups.get(key(c));
    if (!g) {
      g = { componentId: c, includesComponent: false, parts: [] };
      groups.set(key(c), g);
    }
    return g;
  };
  for (const id of ids) {
    const gran = granularityOf(id, ix);
    if (gran === 'component' || gran === 'other') {
      get(id).includesComponent = true;
      continue;
    }
    const path = gran === 'file' ? (filePathOf(id) ?? null) : (parseSymbolId(id)?.path ?? null);
    const fileNode = path ? ix?.nodes.get(`file:${path}`) : undefined;
    const parent = fileNode?.parentId && ix?.nodes.get(fileNode.parentId)?.kind !== 'file' ? fileNode.parentId : null;
    const comp = parent ?? (path ? componentOfPath(path, ix, byPath) : null);
    get(comp).parts.push(id);
  }
  const list = [...groups.values()];
  // unmapped parts last
  return [...list.filter((g) => g.componentId !== null), ...list.filter((g) => g.componentId === null)];
}

// ---------------------------------------------------------------------------
// Hooks (same query keys as the explorer / flow lab so cached data is reused)
// ---------------------------------------------------------------------------

/**
 * Name index for one revision: components (system lens), flows and entry points, technologies.
 * Each source is optional; the index fills in as they arrive and ids fall back to their own text.
 */
export function useNameIndex(projectId: string, rev: string | null, opts: { technologies?: boolean; lessons?: boolean } = {}): NameIndex | null {
  const enabled = Boolean(projectId && rev);
  const lens = useQuery({
    queryKey: ['rev', projectId, rev, 'lens', 'system'],
    queryFn: ({ signal }) => getJson<LensResponse>(api.lens(projectId, rev!, 'system'), signal),
    enabled,
    staleTime: 5 * 60_000,
  });
  const flows = useQuery({
    queryKey: ['rev', projectId, rev, 'flows'],
    queryFn: ({ signal }) => getJson<FlowListResponse>(api.flows(projectId, rev!), signal),
    enabled,
    staleTime: 5 * 60_000,
  });
  const tech = useQuery({
    queryKey: ['rev', projectId, rev, 'technologies'],
    queryFn: ({ signal }) => getJson<TechnologiesResponse>(api.technologies(projectId, rev!), signal),
    enabled: enabled && Boolean(opts.technologies),
    staleTime: 5 * 60_000,
  });
  const paths = useQuery({
    queryKey: ['project', projectId, 'learning-paths'],
    queryFn: ({ signal }) => getJson<LearningPathsResponse>(api.learningPaths(projectId), signal),
    enabled: enabled && Boolean(opts.lessons),
  });
  return useMemo(
    () =>
      enabled
        ? buildNameIndex({
            nodes: lens.data?.applicable ? lens.data.nodes : [],
            flows: flows.data?.flows,
            entryPoints: flows.data?.entryPoints,
            technologies: tech.data?.technologies,
            lessons: paths.data?.paths.flatMap((p) => p.lessons),
          })
        : null,
    [enabled, lens.data, flows.data, tech.data, paths.data],
  );
}

/**
 * Names for one navigation target (bookmark dialog): the revision's name index plus, when the target is a
 * node, flow step or lesson, the detail the page showing it has usually loaded already (same query keys).
 */
export function useTargetNames(projectId: string, rev: string, target: NavTarget): NameIndex | null {
  const base = useNameIndex(projectId, rev);
  const nodeId = target.type === 'node' ? target.nodeId : null;
  const flowId = target.type === 'flow' ? target.flowId : null;
  const node = useQuery({
    queryKey: ['rev', projectId, rev, 'node', nodeId],
    queryFn: ({ signal }) => getJson<NodeDetailResponse>(api.node(projectId, rev, nodeId!), signal),
    enabled: Boolean(projectId && nodeId),
    staleTime: 60_000,
  });
  const flow = useQuery({
    queryKey: ['rev', projectId, rev, 'flow', flowId],
    queryFn: ({ signal }) => getJson<FlowDetailResponse>(api.flow(projectId, rev, flowId!), signal),
    enabled: Boolean(projectId && flowId && target.type === 'flow' && target.stepId),
    staleTime: 60_000,
  });
  const paths = useQuery({
    queryKey: ['project', projectId, 'learning-paths'],
    queryFn: ({ signal }) => getJson<LearningPathsResponse>(api.learningPaths(projectId), signal),
    enabled: Boolean(projectId) && target.type === 'lesson',
  });
  return useMemo(() => {
    if (!base) return null;
    const extra = buildNameIndex({
      nodes: node.data ? [node.data.node] : [],
      flowDetails: flow.data ? [flow.data.flow] : [],
      lessons: paths.data?.paths.flatMap((p) => p.lessons) ?? [],
    });
    return {
      nodes: new Map([...base.nodes, ...extra.nodes]),
      flows: new Map([...base.flows, ...extra.flows]),
      steps: new Map([...base.steps, ...extra.steps]),
      entryPoints: base.entryPoints,
      technologies: base.technologies,
      lessons: extra.lessons,
    };
  }, [base, node.data, flow.data, paths.data]);
}

