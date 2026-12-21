/**
 * Code explorer support (BRD FR-15): what architecture nodes, routes, data access, HTTP/AI
 * calls, flow steps, entry points and concepts point at line ranges of a file, and the
 * caller/callee/import context of a symbol.
 */
import type { CodeAnnotation, SourceRef, SymbolDetailResponse } from '@codeatlas/shared';
import { stepNumbering } from '../flows/assemble.js';
import { plainRoute } from '../flows/route-table.js';
import { conceptName } from '../../learning/util.js';
import type { BundleIndex } from '../query.js';
import { ext, flowSummary, isResourceNode } from './ext-index.js';

const KIND_ORDER: CodeAnnotation['kind'][] = ['entry-point', 'route', 'node', 'flow-step', 'data-access', 'http-call', 'ai-call', 'concept'];

/** what a line does, in front of the name of what it does it with */
const EDGE_WORDS: Partial<Record<string, string>> = { reads: 'reads', writes: 'saves to', publishes: 'sends messages to', consumes: 'gets messages from', http: 'sends a request to', 'invokes-ai': 'asks' };

const EDGE_KIND_TO_ANNOTATION: Partial<Record<string, CodeAnnotation['kind']>> = {
  reads: 'data-access',
  writes: 'data-access',
  publishes: 'data-access',
  consumes: 'data-access',
  http: 'http-call',
  'invokes-ai': 'ai-call',
};

function lines(r: SourceRef): { startLine: number; endLine: number } | null {
  if (!r.startLine) return null;
  return { startLine: r.startLine, endLine: r.endLine && r.endLine >= r.startLine ? r.endLine : r.startLine };
}

export function annotations(ix: BundleIndex, path: string): CodeAnnotation[] {
  const x = ext(ix);
  const b = ix.bundle;
  const out: CodeAnnotation[] = [];
  const seen = new Set<string>();
  const add = (a: CodeAnnotation) => {
    const k = `${a.kind}|${a.startLine}|${a.endLine}|${a.label}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(a);
  };

  for (const s of x.symbolsByPath.get(path) ?? []) {
    add({
      startLine: s.startLine,
      endLine: s.endLine,
      kind: 'node',
      label: `${s.kind} ${s.qualifiedName}`,
      target: ix.nodeById.has(s.id) ? { type: 'node', nodeId: s.id } : { type: 'code', path, startLine: s.startLine, endLine: s.endLine },
    });
  }
  const fileLines = x.fileByPath.get(path)?.lines ?? 0;
  for (const n of b.nodes) {
    // functions and files are annotated above; stores and services through the lines that use them below
    if (n.id.startsWith('sym:') || n.id.startsWith('file:') || isResourceNode(n)) continue;
    let count = 0;
    for (const r of n.evidence.refs) {
      const l = r.path === path ? lines(r) : null;
      if (!l || count >= 3) continue;
      // a component's whole-file reference says nothing about specific lines
      if (fileLines > 0 && l.endLine - l.startLine + 1 >= fileLines * 0.9) continue;
      count++;
      add({ ...l, kind: 'node', label: n.name, target: { type: 'node', nodeId: n.id } });
    }
  }
  for (const ep of b.entryPoints) {
    const l = ep.ref.path === path ? lines(ep.ref) : null;
    if (!l) continue;
    add({
      ...l,
      kind: ep.kind === 'http-route' ? 'route' : 'entry-point',
      label: ep.kind === 'http-route' ? `${ep.method ?? ''} ${ep.route ? plainRoute(ep.route) : ep.name}`.trim() : `${ep.kind}: ${ep.name}`,
      target: ep.flowId ? { type: 'flow', flowId: ep.flowId } : { type: 'node', nodeId: ep.nodeId },
    });
  }
  for (const e of b.edges) {
    const kind = EDGE_KIND_TO_ANNOTATION[e.kind];
    if (!kind) continue;
    const other = ix.nodeById.get(e.target)?.name ?? e.target;
    for (const r of e.evidence.refs) {
      const l = r.path === path ? lines(r) : null;
      if (!l) continue;
      add({ ...l, kind, label: `${EDGE_WORDS[e.kind]} ${other}${e.data ? ` (${e.data})` : ''}`, target: { type: 'edge', edgeId: e.id } });
    }
  }
  for (const f of b.flows) {
    // same numbering as the Flow lab stepper (UX-7): "step N" on the main path, else "error branch of step N" ...
    let numbers: ReturnType<typeof stepNumbering> | null = null;
    for (const s of f.steps) {
      const l = s.ref && s.ref.path === path ? lines(s.ref) : null;
      if (!l) continue;
      numbers ??= stepNumbering(f);
      const n = numbers.get(s.id)?.label ?? 'branch step';
      add({ ...l, kind: 'flow-step', label: `${f.name}: ${n} - ${s.title}`, target: { type: 'flow', flowId: f.id, stepId: s.id } });
    }
  }
  for (const c of b.conceptInstances) {
    for (const r of c.refs) {
      const l = r.path === path ? lines(r) : null;
      if (!l) continue;
      add({ ...l, kind: 'concept', label: conceptName(c.conceptId), target: { type: 'concept', conceptId: c.conceptId } });
    }
  }
  return out.sort((a, b) => a.startLine - b.startLine || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.endLine - b.endLine);
}

export function symbolInfo(ix: BundleIndex, symbolId: string): SymbolDetailResponse | null {
  const x = ext(ix);
  const s = x.symbolById.get(symbolId);
  if (!s) return null;
  const callers = (x.callersOf.get(s.id) ?? []).map((id) => x.symbolById.get(id)).filter((v) => !!v).map((v) => v!);
  const callees = s.calls.map((id) => x.symbolById.get(id)).filter((v) => !!v).map((v) => v!);
  const fileId = `file:${s.path}`;
  const nodeId = ix.nodeById.has(s.id) ? s.id : ix.nodeById.has(fileId) ? fileId : null;
  const flowIds = new Set<string>(x.flowsByNode.get(s.id) ?? []);
  for (const f of ix.bundle.flows) {
    if (f.steps.some((st) => st.ref?.path === s.path && st.ref.startLine !== undefined && st.ref.startLine >= s.startLine && st.ref.startLine <= s.endLine)) flowIds.add(f.id);
  }
  const imports: { specifier: string; resolvedPath: string | null }[] = [];
  const seen = new Set<string>();
  for (const e of x.outEdges.get(fileId) ?? []) {
    if (e.kind !== 'imports' && e.kind !== 'depends-on') continue;
    const t = ix.nodeById.get(e.target);
    const resolvedPath = e.target.startsWith('file:') ? e.target.slice(5) : (t?.files.length === 1 && !t.external ? t.files[0] : null);
    const specifier = resolvedPath ?? t?.name ?? e.target;
    if (seen.has(specifier)) continue;
    seen.add(specifier);
    imports.push({ specifier, resolvedPath });
  }
  for (const t of ix.bundle.technologies) {
    if (!t.usageSites.some((r) => r.path === s.path) || seen.has(t.name)) continue;
    seen.add(t.name);
    imports.push({ specifier: t.name, resolvedPath: null });
  }
  return {
    symbol: s,
    callers,
    callees,
    unresolvedCalls: s.unresolvedCalls,
    nodeId,
    flows: [...flowIds].map((id) => ix.flowById.get(id)).filter((f) => !!f).map((f) => flowSummary(f!)),
    imports,
  };
}
