/**
 * Plain names for the ids that saved places and notes point to: never show "sym:server/cache/taskCache.js#TtlCache.clear"
 * or "flow:ui-change-on-task-list" as a label.
 *
 * A NameIndex is built from data the pages already fetch (the parts of the project, the list of paths step by step).
 * Ids that are not in the index fall back to what the id itself says reliably: a file id carries its path, a symbol id
 * its path and name. Nothing is invented; a path without a known name is called "A path step by step".
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ArchNode, FlowDetailResponse, FlowListResponse, FlowSummary, LensResponse, NavTarget, NodeDetailResponse, NodeKind } from '@codeatlas/shared';
import { api, getJson } from '../../lib/api';

type IndexedNode = Pick<ArchNode, 'id' | 'name' | 'kind'>;

export interface NameIndex {
  nodes: Map<string, IndexedNode>;
  flows: Map<string, string>;
  /** flow id -> step id -> step title (only for flows whose detail is loaded) */
  steps: Map<string, Map<string, string>>;
}

export interface NameSources {
  nodes?: IndexedNode[];
  flows?: FlowSummary[];
  flowDetails?: FlowDetailResponse['flow'][];
}

export function buildNameIndex(src: NameSources): NameIndex {
  const nodes = new Map((src.nodes ?? []).map((n) => [n.id, { id: n.id, name: n.name, kind: n.kind }] as const));
  const flows = new Map((src.flows ?? []).map((f) => [f.id, f.name] as const));
  const steps = new Map<string, Map<string, string>>();
  for (const f of src.flowDetails ?? []) {
    flows.set(f.id, f.name);
    steps.set(f.id, new Map(f.steps.map((s) => [s.id, s.title] as const)));
  }
  return { nodes, flows, steps };
}

// ---------------------------------------------------------------------------
// What an id says by itself
// ---------------------------------------------------------------------------

/** "sym:<path>#<qualified name>" -> parts (null for other ids) */
function parseSymbolId(id: string): { path: string; name: string } | null {
  const m = /^sym:([^#]+)#(.+)$/.exec(id);
  return m ? { path: m[1], name: m[2] } : null;
}

/** "file:<path>" -> path (null for other ids) */
function filePathOf(id: string): string | null {
  return id.startsWith('file:') ? id.slice(5) : null;
}

/** What an id or a kind of the analysis is, in plain words; everything that is not listed is a part of the project. */
const KIND_WORDS: Partial<Record<NodeKind | 'sys' | 'ext' | 'store' | 'sym', string>> = {
  sys: 'Project',
  system: 'Project',
  actor: 'Who starts it',
  ext: 'Outside service',
  external: 'Outside service',
  store: 'Stored data',
  datastore: 'Stored data',
  cache: 'Stored data',
  'test-suite': 'Tests',
  file: 'File',
  sym: 'Code',
  class: 'Class',
  function: 'Function',
  endpoint: 'Address',
};
const kindWords = (kind: string): string => KIND_WORDS[kind as keyof typeof KIND_WORDS] ?? 'Part';

export interface NodeLabel {
  /** what to show: name of the part, file path, or name of the function with its class */
  name: string;
  /** "Part", "File", "Function", ... */
  kind: string;
  /** e.g. "in server/cache/taskCache.js" for a symbol */
  detail?: string;
  /** source file, when known from the id */
  path?: string;
  /** true when the name comes from the index (not derived from the id) */
  resolved: boolean;
}

export function nodeLabel(id: string, ix?: NameIndex | null): NodeLabel {
  const n = ix?.nodes.get(id);
  const sym = parseSymbolId(id);
  const file = filePathOf(id);
  if (n) {
    const kind = kindWords(n.kind);
    if (sym) return { name: n.name, kind, detail: `in ${sym.path}`, path: sym.path, resolved: true };
    if (file) return { name: file, kind, path: file, resolved: true };
    return { name: n.name, kind, resolved: true };
  }
  if (sym) return { name: sym.name, kind: kindWords('sym'), detail: `in ${sym.path}`, path: sym.path, resolved: false };
  if (file) return { name: file, kind: kindWords('file'), path: file, resolved: false };
  const prefix = /^([a-z-]+):/.exec(id)?.[1] ?? '';
  return { name: id.replace(/^[a-z-]+:/, ''), kind: kindWords(prefix), resolved: false };
}

/** "Part HTTP routes", "Code TtlCache.clear in server/cache/taskCache.js", "File public/api.js" */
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

/** "concept:react-hooks" -> "React hooks" (concept ids are curated slugs) */
export function conceptName(id: string): string {
  const s = id.replace(/^concept:/, '').replace(/[-_]+/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : id;
}

/** "calls|comp:a|comp:b": a connection from a to b */
function edgeText(id: string, ix?: NameIndex | null): string {
  const [, source, ...target] = id.split('|');
  return source && target.join('|') ? `Connection from ${nodeLabel(source, ix).name} to ${nodeLabel(target.join('|'), ix).name}` : 'A connection';
}

/** What a saved place or a note points to, in words. */
export function targetText(t: NavTarget, ix?: NameIndex | null): string {
  switch (t.type) {
    case 'home':
      return 'Overview';
    case 'node':
      return nodeText(t.nodeId, ix);
    case 'edge':
      return edgeText(t.edgeId, ix);
    case 'flow': {
      const name = flowName(t.flowId, ix);
      const step = t.stepId ? stepTitle(t.flowId, t.stepId, ix) : null;
      return `${name ? `“${name}” step by step` : 'A path step by step'}${step ? `, at “${step}”` : ''}`;
    }
    case 'code':
      return `${t.path}${t.startLine ? `:${t.startLine}` : ''}`;
    case 'concept':
      return `Idea: ${conceptName(t.conceptId)}`;
    case 'coverage':
      return 'What was read';
  }
}

// ---------------------------------------------------------------------------
// Hooks (the same query keys as the pages that show these things, so their data is reused)
// ---------------------------------------------------------------------------

const MINUTES_5 = 5 * 60_000;

/** The names of one version: its parts and its paths step by step. The index fills in as they arrive. */
export function useNameIndex(projectId: string, rev: string | null): NameIndex | null {
  const enabled = Boolean(projectId && rev);
  const lens = useQuery({
    queryKey: ['rev', projectId, rev, 'lens', 'system'],
    queryFn: ({ signal }) => getJson<LensResponse>(api.lens(projectId, rev!, 'system'), signal),
    enabled,
    staleTime: MINUTES_5,
  });
  const flows = useQuery({
    queryKey: ['rev', projectId, rev, 'flows'],
    queryFn: ({ signal }) => getJson<FlowListResponse>(api.flows(projectId, rev!), signal),
    enabled,
    staleTime: MINUTES_5,
  });
  return useMemo(
    () => (enabled ? buildNameIndex({ nodes: lens.data?.applicable ? lens.data.nodes : [], flows: flows.data?.flows }) : null),
    [enabled, lens.data, flows.data],
  );
}

/**
 * Names for one place (the dialog that saves it): the names of the version plus, for a part or a step, the detail that
 * the page showing it has usually loaded already.
 */
export function useTargetNames(projectId: string, rev: string, target: NavTarget): NameIndex | null {
  const base = useNameIndex(projectId, rev);
  const nodeId = target.type === 'node' ? target.nodeId : null;
  const flowId = target.type === 'flow' && target.stepId ? target.flowId : null;
  const node = useQuery({
    queryKey: ['rev', projectId, rev, 'node', nodeId],
    queryFn: ({ signal }) => getJson<NodeDetailResponse>(api.node(projectId, rev, nodeId!), signal),
    enabled: Boolean(projectId && nodeId),
    staleTime: 60_000,
  });
  const flow = useQuery({
    queryKey: ['rev', projectId, rev, 'flow', flowId],
    queryFn: ({ signal }) => getJson<FlowDetailResponse>(api.flow(projectId, rev, flowId!), signal),
    enabled: Boolean(projectId && flowId),
    staleTime: 60_000,
  });
  return useMemo(() => {
    if (!base) return null;
    const extra = buildNameIndex({ nodes: node.data ? [node.data.node] : [], flowDetails: flow.data ? [flow.data.flow] : [] });
    return {
      nodes: new Map([...base.nodes, ...extra.nodes]),
      flows: new Map([...base.flows, ...extra.flows]),
      steps: new Map([...base.steps, ...extra.steps]),
    };
  }, [base, node.data, flow.data]);
}
