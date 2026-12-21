/**
 * Bundle validation (BRD FR-04, §13.3): every SourceRef is checked against the snapshot it
 * names (path present with content, line range inside the file, same revision) and marked
 * 'valid' / 'unavailable' / 'stale' with a note; graph integrity is enforced (duplicate
 * ids removed, dangling edges dropped, missing parents / alsoIn / flow references cleaned,
 * flow steps referencing missing nodes flagged). Returns the problems found as issues.
 * Mutates the bundle in place; never throws on malformed content.
 *
 * The proof rule: a relationship is kept only when a line that shows it lies in one of its two ends, or in a settings
 * file that names them. checkStartMap applies the same rule to the first map.
 */
import type { AnalysisBundle, AnalysisIssue, ArchEdge, ArchNode, Evidence, FactRef, SourceRef, StartMap } from '@codeatlas/shared';
import { countLines } from './util.js';

const MAX_DETAILED_ISSUES = 25;

/** settings may connect two parts without a line in either of them */
const SETTINGS_REFS: ReadonlySet<SourceRef['kind']> = new Set(['config', 'manifest', 'ci', 'infra', 'schema']);

/** files of a node with everything inside it */
function filesByNode(nodes: ArchNode[]): Map<string, Set<string>> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map(nodes.map((n) => [n.id, new Set(n.files)]));
  for (const n of nodes) {
    for (let up = n.parentId ? byId.get(n.parentId) : undefined, steps = 0; up && steps < 10; up = up.parentId ? byId.get(up.parentId) : undefined, steps++) for (const f of n.files) out.get(up.id)!.add(f);
  }
  return out;
}

function hasProof(e: ArchEdge, files: Map<string, Set<string>>): boolean {
  return e.evidence.refs.some((r) => SETTINGS_REFS.has(r.kind) || files.get(e.source)?.has(r.path) || files.get(e.target)?.has(r.path));
}

/** Keep only boxes with a line that shows them, and arrows with a line in one of their ends or in a settings file. */
export function checkStartMap(map: StartMap, files: { contents: Map<string, string>; filesOf: (boxId: string) => string[]; isSettings: (path: string) => boolean }): StartMap {
  const exists = (r: FactRef): boolean => {
    const text = files.contents.get(r.path);
    return text !== undefined && (r.line === null || (r.line >= 1 && r.line <= Math.max(1, countLines(text))));
  };
  const boxes = map.boxes.map((b) => ({ ...b, proof: b.proof.filter(exists), quote: b.quote && exists(b.quote.ref) ? b.quote : null })).filter((b) => b.proof.length > 0);
  const ids = new Set(boxes.map((b) => b.id));
  const arrows = map.arrows
    .map((a) => ({ ...a, proof: a.proof.filter(exists) }))
    .filter((a) => ids.has(a.from) && ids.has(a.to) && a.proof.some((r) => files.isSettings(r.path) || files.filesOf(a.from).includes(r.path) || files.filesOf(a.to).includes(r.path)));
  return { ...map, boxes, arrows };
}

const NOT_FOLLOWED = 'What happens after this could not be followed.';

export function validateBundle(bundle: AnalysisBundle, contents: Map<string, string>): AnalysisIssue[] {
  const issues: AnalysisIssue[] = [];
  let seq = 0;
  const counters = new Map<string, number>();
  const issue = (severity: AnalysisIssue['severity'], code: string, message: string, path?: string) => {
    const n = (counters.get(code) ?? 0) + 1;
    counters.set(code, n);
    if (n > MAX_DETAILED_ISSUES) return;
    const i: AnalysisIssue = { id: `validate:${code}:${++seq}`, severity, stage: 'finalizing', code, message };
    if (path) i.path = path;
    issues.push(i);
  };

  // ---- references -------------------------------------------------------
  const inventory = new Map((bundle.inventory ?? []).map((f) => [f.path, f]));
  const lineCache = new Map<string, number>();
  const linesOf = (path: string): number | null => {
    if (lineCache.has(path)) return lineCache.get(path)!;
    const text = contents.get(path);
    if (text === undefined) return null;
    const n = Math.max(countLines(text), inventory.get(path)?.lines ?? 0);
    lineCache.set(path, n);
    return n;
  };
  let refCount = 0;
  let unavailable = 0;
  const checkRef = (ref: SourceRef | undefined | null) => {
    if (!ref || typeof ref !== 'object' || typeof ref.path !== 'string') return;
    refCount++;
    delete ref.note;
    if (ref.revisionId && ref.revisionId !== bundle.revisionId) {
      ref.status = 'stale';
      ref.note = 'This line is from another version of the project.';
      unavailable++;
      return;
    }
    const lines = linesOf(ref.path);
    if (lines === null) {
      const inv = inventory.get(ref.path);
      ref.status = 'unavailable';
      ref.note = inv
        ? inv.status === 'excluded'
          ? `This file was not opened${inv.reason ? ` (${inv.reason})` : ''}.`
          : 'The text of this file is not stored.'
        : 'This file is not in this version of the project.';
      unavailable++;
      if (unavailable <= MAX_DETAILED_ISSUES) issue('warning', 'ref-unavailable', `Reference to ${ref.path} cannot be resolved: ${ref.note}`, ref.path);
      return;
    }
    if (ref.startLine !== undefined) {
      const start = ref.startLine;
      const end = ref.endLine ?? start;
      if (!Number.isInteger(start) || start < 1 || end < start || start > lines || end > lines) {
        ref.status = 'unavailable';
        ref.note = `The file has ${lines} lines, so line ${start} is not in it.`;
        unavailable++;
        issue('warning', 'ref-out-of-range', `Reference ${ref.path}:${start}-${end} is outside the file (${lines} lines).`, ref.path);
        return;
      }
    }
    ref.status = 'valid';
  };
  const checkEvidence = (e: Evidence | undefined | null) => {
    if (!e || !Array.isArray(e.refs)) return;
    for (const r of e.refs) checkRef(r);
  };

  // ---- nodes: duplicates and parents ------------------------------------
  const seenNodes = new Set<string>();
  bundle.nodes = (bundle.nodes ?? []).filter((n) => {
    if (!n || typeof n.id !== 'string') return false;
    if (seenNodes.has(n.id)) {
      issue('warning', 'duplicate-node', `Duplicate node id ${n.id} removed.`);
      return false;
    }
    seenNodes.add(n.id);
    return true;
  });
  const nodeIds = seenNodes;
  for (const n of bundle.nodes) {
    if (n.parentId && !nodeIds.has(n.parentId)) {
      issue('warning', 'missing-parent', `Node ${n.id} referenced missing parent ${n.parentId}; it was re-attached to the top level.`);
      n.parentId = null;
    }
    n.alsoIn = (n.alsoIn ?? []).filter((id) => nodeIds.has(id) && id !== n.id);
    checkEvidence(n.evidence);
    if (n.documented) checkRef(n.documented.ref);
  }

  // ---- edges: duplicates and dangling endpoints -------------------------
  const seenEdges = new Set<string>();
  const files = filesByNode(bundle.nodes);
  let dropped = 0;
  bundle.edges = (bundle.edges ?? []).filter((e) => {
    if (!e || typeof e.id !== 'string') return false;
    if (seenEdges.has(e.id)) {
      issue('warning', 'duplicate-edge', `Duplicate edge id ${e.id} removed.`);
      return false;
    }
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target)) {
      dropped++;
      issue('warning', 'dangling-edge', `Edge ${e.id} dropped: ${!nodeIds.has(e.source) ? `source ${e.source}` : `target ${e.target}`} does not exist.`);
      return false;
    }
    if (!hasProof(e, files)) {
      issue('warning', 'unproven-edge', `Relationship ${e.id} dropped: none of its lines lies in one of its two ends.`);
      return false;
    }
    seenEdges.add(e.id);
    return true;
  });
  for (const e of bundle.edges) checkEvidence(e.evidence);
  const edgeIds = seenEdges;

  // ---- flows ------------------------------------------------------------
  const flowIds = new Set<string>();
  for (const f of bundle.flows ?? []) {
    flowIds.add(f.id);
    checkEvidence(f.evidence);
    checkRef(f.trigger?.ref);
    const missing = new Set<string>();
    for (const s of f.steps ?? []) {
      checkRef(s.ref);
      checkEvidence(s.evidence);
      if (s.nodeId && !nodeIds.has(s.nodeId)) missing.add(s.nodeId);
      if (s.fromNodeId && !nodeIds.has(s.fromNodeId)) missing.add(s.fromNodeId);
      if (s.componentId && !nodeIds.has(s.componentId)) s.componentId = null;
      if (s.edgeId && !edgeIds.has(s.edgeId)) {
        issue('info', 'flow-step-missing-edge', `Flow ${f.id} step ${s.id} referenced unknown edge ${s.edgeId}; the link was removed.`);
        delete s.edgeId;
      }
    }
    f.participants = (f.participants ?? []).filter((id) => nodeIds.has(id));
    f.componentIds = (f.componentIds ?? []).filter((id) => nodeIds.has(id));
    if (missing.size > 0) {
      issue('warning', 'flow-step-missing-node', `Flow ${f.id} has steps referencing nodes not in the map: ${[...missing].slice(0, 5).join(', ')}.`);
      const gap = `${missing.size} step node(s) are not part of the architecture map (${[...missing].slice(0, 3).join(', ')}).`;
      if (!f.gaps.includes(gap)) f.gaps.push(gap);
      f.status = 'partial';
    }
  }
  for (const n of bundle.nodes) n.flows = (n.flows ?? []).filter((id) => flowIds.has(id));
  for (const e of bundle.edges) e.flows = (e.flows ?? []).filter((id) => flowIds.has(id));

  // ---- entry points -----------------------------------------------------
  for (const ep of bundle.entryPoints ?? []) {
    checkRef(ep.ref);
    if (!nodeIds.has(ep.nodeId)) {
      const fallback = `file:${ep.ref?.path}`;
      if (nodeIds.has(fallback)) ep.nodeId = fallback;
      else issue('warning', 'entry-point-missing-node', `Entry point ${ep.id} is hosted by missing node ${ep.nodeId}.`);
    }
    if (ep.flowId && !flowIds.has(ep.flowId)) {
      ep.flowId = null;
      ep.unmappedReason = ep.unmappedReason ?? NOT_FOLLOWED;
      issue('warning', 'entry-point-missing-flow', `Entry point ${ep.id} referenced a missing flow.`);
    }
    if (ep.significant && !ep.flowId && !ep.unmappedReason) ep.unmappedReason = NOT_FOLLOWED;
  }
  const epIds = new Set((bundle.entryPoints ?? []).map((e) => e.id));
  for (const n of bundle.nodes) n.entryPoints = (n.entryPoints ?? []).filter((id) => epIds.has(id));
  for (const f of bundle.flows ?? []) if (f.entryPointId && !epIds.has(f.entryPointId)) f.entryPointId = null;

  // ---- everything else that carries refs ---------------------------------
  for (const t of bundle.technologies ?? []) {
    for (const r of t.declaredIn ?? []) checkRef(r);
    for (const r of t.usageSites ?? []) checkRef(r);
    t.nodeIds = (t.nodeIds ?? []).filter((id) => nodeIds.has(id));
  }
  for (const ci of bundle.conceptInstances ?? []) {
    for (const r of ci.refs ?? []) checkRef(r);
    checkEvidence(ci.evidence);
    ci.nodeIds = (ci.nodeIds ?? []).filter((id) => nodeIds.has(id));
  }
  for (const u of bundle.deployment?.units ?? []) checkRef(u.ref);
  for (const e of bundle.dataModel?.entities ?? []) checkRef(e.ref);
  for (const r of bundle.dataModel?.relations ?? []) checkRef(r.ref);

  // ---- summary issues ---------------------------------------------------
  for (const [code, n] of counters) {
    if (n > MAX_DETAILED_ISSUES) issues.push({ id: `validate:${code}:more`, severity: 'info', stage: 'finalizing', code, message: `${n - MAX_DETAILED_ISSUES} more '${code}' problems were found (not listed individually).` });
  }
  if (dropped > 0) issues.push({ id: `validate:dangling-summary`, severity: 'warning', stage: 'finalizing', code: 'dangling-edges-dropped', message: `${dropped} edge(s) with missing endpoints were removed.` });
  if (unavailable > 0) issues.push({ id: `validate:refs-summary`, severity: 'info', stage: 'finalizing', code: 'refs-unavailable', message: `${unavailable} of ${refCount} source references could not be resolved and are flagged unavailable.` });
  return issues;
}
