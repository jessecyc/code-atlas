/**
 * Lens graphs (BRD FR-07): different views of the same evidence-linked model.
 * Each lens explains honestly when it is not applicable or limited.
 */
import type { ArchEdge, ArchNode, LensId, LensResponse, SourceRef, TechnologyInstance } from '@codeatlas/shared';
import type { BundleIndex } from '../query.js';
import { boundEdges, boundNodes, DEFAULT_MAX_EDGES, DEFAULT_MAX_NODES, mapEdge, mapNode } from './architecture.js';
import { isResourceNode, liftEdges, liftInto } from './ext-index.js';

function evidenceOf(refs: SourceRef[], rationale?: string): ArchNode['evidence'] {
  return { status: refs.length ? 'source-confirmed' : 'inferred', method: 'deterministic', refs: refs.slice(0, 10), ...(rationale ? { rationale } : {}) };
}

/** Synthesize a node for lens-only entities (technologies, deployment units, entities, flow steps). */
function synthNode(p: Pick<ArchNode, 'id' | 'kind' | 'level' | 'name' | 'layer' | 'summary'> & Partial<ArchNode>): ArchNode {
  return {
    parentId: null,
    alsoIn: [],
    tags: [],
    technologies: [],
    concepts: [],
    files: [],
    symbols: [],
    evidence: { status: 'source-confirmed', method: 'deterministic', refs: [] },
    confidence: 0.9,
    childCount: 0,
    fileCount: 0,
    external: false,
    flows: [],
    entryPoints: [],
    tests: [],
    ...p,
  };
}

function synthEdge(kind: ArchEdge['kind'], source: string, target: string, label: string, p: Partial<ArchEdge> = {}): ArchEdge {
  return {
    id: `${kind}|${source}|${target}`,
    source,
    target,
    kind,
    label,
    description: p.description ?? label,
    async: false,
    crossCutting: false,
    weight: 1,
    evidence: { status: 'source-confirmed', method: 'deterministic', refs: [] },
    confidence: 0.9,
    flows: [],
    ...p,
  };
}

function bundleReason(ix: BundleIndex, lens: LensId): string | undefined {
  const l = ix.bundle.lenses.find((x) => x.lens === lens);
  return l && !l.applicable ? l.reason : undefined;
}

function notApplicable(ix: BundleIndex, lens: LensId, reason: string, notes: string[] = []): LensResponse {
  return { lens, applicable: false, reason: bundleReason(ix, lens) ?? reason, nodes: [], edges: [], notes };
}

const TECH_GRAPH_CATEGORIES = new Set<TechnologyInstance['category']>(['framework', 'library', 'database', 'ai', 'testing', 'build', 'infrastructure', 'tool']);

export function techNodeId(t: TechnologyInstance): string {
  return t.id.startsWith('tech:') ? t.id : `tech:${t.id}`;
}

function techNode(ix: BundleIndex, t: TechnologyInstance): ArchNode {
  const existing = ix.nodeById.get(techNodeId(t));
  if (existing) return existing;
  const notes = [t.declared ? 'declared in a manifest' : 'not declared in a manifest', t.used ? 'referenced from analyzed source' : 'not referenced from analyzed source'];
  return synthNode({
    id: techNodeId(t),
    kind: 'library',
    level: 'A1',
    name: t.name,
    layer: t.category === 'database' ? 'data' : t.category === 'ai' ? 'ai' : 'external',
    summary: `${t.name}${t.version ? ` ${t.version}` : ''} (${t.category}; ${notes.join(', ')})`,
    tags: ['technology', t.category, t.scope],
    external: true,
    technologies: [t.id],
    concepts: t.conceptIds,
    evidence: evidenceOf([...t.declaredIn, ...t.usageSites]),
  });
}

/** limit a node set to A2 (and above) when A3 would exceed the node budget */
function withinBudget(nodes: ArchNode[], max = DEFAULT_MAX_NODES): { nodes: ArchNode[]; trimmed: boolean } {
  if (nodes.length <= max) return { nodes, trimmed: false };
  return { nodes: nodes.filter((n) => n.level !== 'A3' && n.level !== 'A4'), trimmed: true };
}

// ---------------------------------------------------------------------------
// Lenses
// ---------------------------------------------------------------------------

function systemLens(ix: BundleIndex): LensResponse {
  const nodes = ix.bundle.nodes.filter((n) => n.level === 'A0' || n.level === 'A1' || n.level === 'A2' || isResourceNode(n));
  if (!nodes.length) return notApplicable(ix, 'system', 'No components were mapped.');
  const keep = new Set(nodes.map((n) => n.id));
  const edges = liftEdges(ix.bundle.edges, (id) => liftInto(ix, id, keep));
  return {
    lens: 'system',
    applicable: true,
    nodes,
    edges,
    notes: ['Edges between components aggregate the underlying file and symbol relationships; open an edge to see the individual call sites and imports.'],
  };
}

function dependencyLens(ix: BundleIndex): LensResponse {
  const base = ix.bundle.nodes.filter((n) => (n.level === 'A2' || n.level === 'A3') && !isResourceNode(n));
  const { nodes, trimmed } = withinBudget(base);
  const keep = new Set(nodes.map((n) => n.id));
  const internal = liftEdges(
    ix.bundle.edges.filter((e) => e.kind === 'imports' || e.kind === 'calls' || e.kind === 'depends-on'),
    (id) => liftInto(ix, id, keep),
  );
  const techs = ix.bundle.technologies.filter((t) => TECH_GRAPH_CATEGORIES.has(t.category));
  const techNodes = techs.map((t) => techNode(ix, t));
  const techEdges: ArchEdge[] = [];
  for (const t of techs) {
    const users = new Set<string>();
    for (const id of t.nodeIds) {
      const l = liftInto(ix, id, keep);
      if (l) users.add(l);
    }
    for (const u of users) {
      techEdges.push(
        synthEdge('depends-on', u, techNodeId(t), t.used ? 'imports package' : 'declares package', {
          description: `${ix.nodeById.get(u)?.name ?? u} uses the external package ${t.name}.`,
          evidence: evidenceOf(t.usageSites.length ? t.usageSites : t.declaredIn),
        }),
      );
    }
  }
  const notes = [
    'Internal relationships: "imports" (module imports) and "calls" (resolved function calls) are shown separately; external packages appear as library nodes.',
    'Packages declared in a manifest but never imported have no incoming edge.',
  ];
  if (trimmed) notes.push(`Files are hidden because there are more than ${DEFAULT_MAX_NODES} nodes; open a component to see its files.`);
  if (!nodes.length && !techNodes.length) return notApplicable(ix, 'dependency', 'No modules or packages were found.');
  return { lens: 'dependency', applicable: true, nodes: [...nodes, ...techNodes], edges: [...internal, ...techEdges], notes };
}

function dataLens(ix: BundleIndex): LensResponse {
  const DATA_KINDS = new Set<ArchEdge['kind']>(['reads', 'writes', 'publishes', 'consumes']);
  const dataEdges = ix.bundle.edges.filter((e) => DATA_KINDS.has(e.kind));
  const stores = ix.bundle.nodes.filter((n) => n.kind === 'datastore' || n.kind === 'cache' || n.kind === 'queue');
  const pipelineFlows = ix.bundle.flows.filter((f) => f.category === 'pipeline' || f.category === 'job' || f.category === 'event');
  if (!dataEdges.length && !stores.length && !pipelineFlows.length) {
    return notApplicable(ix, 'data', 'No datastores, data access, messaging or data pipelines were detected in the analyzed source.');
  }
  const ids = new Set<string>(stores.map((n) => n.id));
  for (const e of dataEdges) {
    ids.add(e.source);
    ids.add(e.target);
  }
  for (const f of pipelineFlows) for (const p of f.participants) ids.add(p);
  const nodes = [...ids].map((id) => ix.nodeById.get(id)).filter((n): n is ArchNode => !!n);
  const keep = new Set(nodes.map((n) => n.id));
  const edges = [...dataEdges.filter((e) => keep.has(e.source) && keep.has(e.target))];
  // pipeline order between participants (from flow transitions), so data lineage is visible
  const seen = new Set(edges.map((e) => e.id));
  for (const f of pipelineFlows) {
    const byId = new Map(f.steps.map((s) => [s.id, s]));
    for (const s of f.steps) {
      if (s.isSubstep) continue;
      for (const t of s.next) {
        const to = byId.get(t.stepId);
        if (!to || to.isSubstep || to.nodeId === s.nodeId || !keep.has(s.nodeId) || !keep.has(to.nodeId)) continue;
        const e = synthEdge('interacts', s.nodeId, to.nodeId, t.kind === 'async' ? 'hands off (async)' : 'then', {
          description: `In the flow "${f.name}", ${s.title.toLowerCase()} is followed by ${to.title.toLowerCase()}.`,
          async: t.kind === 'async',
          flows: [f.id],
          evidence: { status: s.evidence.status, method: s.evidence.method, refs: s.ref ? [s.ref] : [] },
        });
        if (!seen.has(e.id)) {
          seen.add(e.id);
          edges.push(e);
        }
      }
    }
  }
  const notes = ['Shows data access found in code (reads, writes, publish, consume). Data volumes, schemas in use at runtime and sensitive-data boundaries are not observed.'];
  if (!stores.length) notes.push('No datastore nodes were mapped; data access targets may be external or unknown.');
  const unknownVia = dataEdges.filter((e) => !ix.nodeById.has(e.target)).length;
  if (unknownVia) notes.push(`${unknownVia} data relationships point at nodes that are not on the map.`);
  return { lens: 'data', applicable: true, nodes, edges, notes };
}

function deploymentLens(ix: BundleIndex): LensResponse {
  const units = ix.bundle.deployment.units;
  const reason = bundleReason(ix, 'deployment');
  if (!units.length || reason) {
    return notApplicable(ix, 'deployment', 'No Dockerfile, compose file, CI workflow or process configuration was found.', ['Deployment is shown only from configuration in the repository.']);
  }
  const nodes: ArchNode[] = [];
  const edges: ArchEdge[] = [];
  const idOf = (uid: string) => (ix.nodeById.has(uid) ? uid : uid.startsWith('deploy:') ? uid : `deploy:${uid}`);
  for (const u of units) {
    const id = idOf(u.id);
    nodes.push(
      ix.nodeById.get(id) ??
        synthNode({
          id,
          kind: 'deployment',
          level: 'A1',
          name: u.name,
          layer: 'infrastructure',
          summary: `${u.kind}${u.image ? ` (image ${u.image})` : ''}${u.ports.length ? `, ports ${u.ports.join(', ')}` : ''}. ${u.note}`,
          tags: ['deployment', u.kind],
          evidence: evidenceOf([u.ref], 'Configuration only - not observed deployment.'),
        }),
    );
  }
  const unitNodes = ix.bundle.nodes.filter((n) => n.level === 'A1' && !isResourceNode(n) && n.kind !== 'system');
  for (const u of units) {
    const id = idOf(u.id);
    for (const dep of u.dependsOn) {
      const target = units.find((x) => x.id === dep || x.name === dep);
      if (target) edges.push(synthEdge('depends-on', id, idOf(target.id), 'depends on', { evidence: evidenceOf([u.ref]) }));
    }
    // which system unit does this configuration deploy? match by directory of the config file
    const dir = u.ref.path.includes('/') ? u.ref.path.slice(0, u.ref.path.lastIndexOf('/') + 1) : '';
    const deployed = unitNodes.filter((n) => n.files.some((f) => (dir ? f.startsWith(dir) : false)));
    for (const n of deployed) edges.push(synthEdge('deploys', id, n.id, 'runs', { evidence: evidenceOf([u.ref], 'Matched by directory of the configuration file.'), confidence: 0.6 }));
    if (!dir && unitNodes.length === 1) edges.push(synthEdge('deploys', id, unitNodes[0].id, 'runs', { evidence: evidenceOf([u.ref], 'Single application unit; configuration at repository root.'), confidence: 0.5 }));
  }
  for (const n of new Set(edges.filter((e) => e.kind === 'deploys').map((e) => e.target))) {
    const node = ix.nodeById.get(n);
    if (node) nodes.push(node);
  }
  return {
    lens: 'deployment',
    applicable: true,
    nodes,
    edges,
    deployment: ix.bundle.deployment,
    notes: ['Configuration only: this shows what the repository configures (containers, services, CI jobs, ports), not what is actually deployed or running.'],
  };
}

function schemaLens(ix: BundleIndex): LensResponse {
  const dm = ix.bundle.dataModel;
  if (!dm.entities.length) return notApplicable(ix, 'schema', 'No SQL tables, ORM models or document schemas were found.');
  const idOf = (id: string) => (id.startsWith('entity:') ? id : `entity:${id}`);
  const nodes = dm.entities.map((e) =>
    synthNode({
      id: idOf(e.id),
      kind: e.kind === 'table' ? 'datastore' : 'class',
      level: 'A3',
      name: e.name,
      layer: 'data',
      summary: `${e.kind} with ${e.fields.length} field${e.fields.length === 1 ? '' : 's'}${e.fields.some((f) => f.key === 'primary') ? `; primary key ${e.fields.filter((f) => f.key === 'primary').map((f) => f.name).join(', ')}` : ''}`,
      tags: ['entity', e.kind],
      files: [e.ref.path],
      evidence: evidenceOf([e.ref]),
    }),
  );
  const byName = new Map(dm.entities.map((e) => [e.name, e.id]));
  const edges: ArchEdge[] = [];
  for (const r of dm.relations) {
    const from = dm.entities.find((e) => e.id === r.from)?.id ?? byName.get(r.from);
    const to = dm.entities.find((e) => e.id === r.to)?.id ?? byName.get(r.to);
    if (!from || !to) continue;
    edges.push(synthEdge('depends-on', idOf(from), idOf(to), r.label, { evidence: evidenceOf(r.ref ? [r.ref] : []) }));
  }
  return {
    lens: 'schema',
    applicable: true,
    nodes,
    edges,
    dataModel: dm,
    notes: ['Entities come from schema files and model definitions in the source; the live database may differ (migrations, manual changes).'],
  };
}

function stateLens(ix: BundleIndex): LensResponse {
  const flows = ix.bundle.flows.filter((f) => f.steps.some((s) => s.kind === 'decision' && !s.isSubstep) || /^LangGraph /.test(f.technicalName));
  if (!flows.length) return notApplicable(ix, 'state', 'No branching logic, state machines or agent graphs were detected in the mapped flows.');
  const nodes: ArchNode[] = [];
  const edges: ArchEdge[] = [];
  let shown = 0;
  for (const f of flows) {
    const primarySteps = f.steps.filter((s) => !s.isSubstep).length;
    if (shown > 0 && nodes.length + primarySteps > DEFAULT_MAX_NODES) break;
    shown++;
    const sid = (stepId: string) => `step:${f.id}:${stepId}`;
    for (const s of f.steps) {
      if (s.isSubstep) continue;
      nodes.push(
        synthNode({
          id: sid(s.id),
          kind: s.kind === 'trigger' ? 'endpoint' : 'function',
          level: 'A4',
          name: s.title,
          parentId: null,
          layer: s.kind === 'error' ? 'crosscutting' : 'application',
          summary: s.description,
          tags: ['flow-step', `step:${s.kind}`, f.id],
          flows: [f.id],
          evidence: s.evidence,
        }),
      );
      for (const t of s.next) {
        const target = f.steps.find((x) => x.id === t.stepId);
        if (!target || target.isSubstep) continue;
        edges.push(
          synthEdge('interacts', sid(s.id), sid(t.stepId), t.condition ? `${t.kind}: ${t.condition}` : t.kind, {
            async: t.kind === 'async',
            flows: [f.id],
            description: `${t.kind} transition in "${f.name}"${t.condition ? ` when ${t.condition}` : ''}.`,
            evidence: s.evidence,
          }),
        );
      }
    }
  }
  return {
    lens: 'state',
    applicable: true,
    nodes,
    edges,
    notes: [
      'Built from the decisions, error paths, loops and asynchronous hand-offs of the mapped flows; each node is a flow step.',
      'Branches inside functions that do not leave the function are summarized in their step, not shown as separate states.',
      ...(shown < flows.length ? [`Showing ${shown} of ${flows.length} flows with branching to keep the graph readable; open a flow in the Flow Lab for its full state graph.`] : []),
    ],
  };
}

function flowLens(ix: BundleIndex): LensResponse {
  const flows = ix.bundle.flows;
  if (!flows.length) return notApplicable(ix, 'flow', 'No flows were mapped from the entry points of this project.');
  const ids = new Set<string>();
  const edgeIds = new Set<string>();
  for (const f of flows) {
    for (const p of f.participants) ids.add(p);
    for (const s of f.steps) if (s.edgeId) edgeIds.add(s.edgeId);
  }
  const nodes = [...ids].map((id) => ix.nodeById.get(id)).filter((n): n is ArchNode => !!n);
  const keep = new Set(nodes.map((n) => n.id));
  const edges = ix.bundle.edges.filter((e) => keep.has(e.source) && keep.has(e.target) && (edgeIds.has(e.id) || e.flows.length > 0));
  return {
    lens: 'flow',
    applicable: true,
    nodes,
    edges,
    notes: ['Participants of all mapped flows. Pick a flow to highlight its path and step through it.'],
  };
}

function knowledgeLens(ix: BundleIndex): LensResponse {
  const techs = ix.bundle.technologies.filter((t) => t.category !== 'pattern');
  if (!techs.length) return { lens: 'knowledge', applicable: true, nodes: [], edges: [], notes: ['No technologies were detected; concepts are attached by the server from the concept library.'] };
  const comps = new Set(ix.bundle.nodes.filter((n) => n.level === 'A0' || n.level === 'A1' || n.level === 'A2').map((n) => n.id));
  const nodes: ArchNode[] = techs.map((t) => techNode(ix, t));
  const used = new Set<string>();
  const edges: ArchEdge[] = [];
  for (const t of techs) {
    const users = new Set<string>();
    for (const id of t.nodeIds) {
      const l = liftInto(ix, id, comps) ?? (ix.nodeById.has(id) ? id : null);
      if (l) users.add(l);
    }
    for (const u of users) {
      used.add(u);
      edges.push(synthEdge('uses', u, techNodeId(t), 'uses', { evidence: evidenceOf(t.usageSites.length ? t.usageSites : t.declaredIn) }));
    }
  }
  for (const id of used) {
    const n = ix.nodeById.get(id);
    if (n) nodes.push(n);
  }
  return {
    lens: 'knowledge',
    applicable: true,
    nodes,
    edges,
    notes: ['Technologies and the components that use them. Concept cards and your learning status are added from the concept library.'],
  };
}

/** lenses whose nodes are bundle nodes of every level (bounded like the architecture map) */
const GRAPH_LENSES = new Set<LensId>(['system', 'dependency', 'data', 'flow', 'knowledge']);

/**
 * Bound a lens payload (BRD section 16): heavy per-node arrays are removed (node detail has them),
 * nodes beyond the budget are left out (files and nested components first; relationships of
 * left-out nodes are lifted onto their nearest shown ancestor) and only the most important
 * relationships are kept. What was left out is stated in the lens notes.
 */
export function boundLens(ix: BundleIndex, res: LensResponse, maxNodes = DEFAULT_MAX_NODES, maxEdges = DEFAULT_MAX_EDGES): LensResponse {
  if (!res.applicable) return res;
  let nodes = res.nodes;
  let edges = res.edges;
  const notes = [...res.notes];
  if (GRAPH_LENSES.has(res.lens)) {
    // lens-only nodes (technologies, deployment units, entities, flow steps) are never dropped
    const b = boundNodes(nodes, maxNodes, (n) => !ix.nodeById.has(n.id));
    if (b.omitted) {
      nodes = b.nodes;
      const keep = new Set(nodes.map((n) => n.id));
      edges = liftEdges(edges, (id) => (keep.has(id) ? id : liftInto(ix, id, keep)));
      notes.push(`${b.omitted} of ${res.nodes.length} parts are not included to keep this view bounded (files and nested components first); open a component in the explorer to see what is inside it.`);
    }
  }
  const levels = new Map(nodes.map((n) => [n.id, n.level] as const));
  const eb = boundEdges(edges, maxEdges, (id) => levels.get(id) ?? ix.nodeById.get(id)?.level);
  if (eb.omitted) notes.push(`Only the ${eb.edges.length} most important of ${edges.length} relationships are included (highest level and weight first); open a node or an edge for the rest.`);
  return { ...res, nodes: nodes.map(mapNode), edges: eb.edges.map(mapEdge), notes };
}

/** A lens payload, bounded to the map budget (CODEATLAS_MAP_MAX_NODES / _EDGES) unless `budget` says otherwise. */
export function lens(ix: BundleIndex, id: LensId, budget?: { maxNodes?: number; maxEdges?: number }): LensResponse {
  return boundLens(ix, lensGraph(ix, id), budget?.maxNodes ?? DEFAULT_MAX_NODES, budget?.maxEdges ?? DEFAULT_MAX_EDGES);
}

function lensGraph(ix: BundleIndex, id: LensId): LensResponse {
  switch (id) {
    case 'system':
      return systemLens(ix);
    case 'dependency':
      return dependencyLens(ix);
    case 'data':
      return dataLens(ix);
    case 'deployment':
      return deploymentLens(ix);
    case 'schema':
      return schemaLens(ix);
    case 'state':
      return stateLens(ix);
    case 'flow':
      return flowLens(ix);
    case 'knowledge':
      return knowledgeLens(ix);
    case 'change':
      return {
        lens: 'change',
        applicable: false,
        reason: 'The change lens compares two revisions. Refresh the project to create a new revision, then open Changes to compare them.',
        nodes: [],
        edges: [],
        notes: [],
      };
    default:
      return { lens: id, applicable: false, reason: 'Unknown lens.', nodes: [], edges: [], notes: [] };
  }
}
