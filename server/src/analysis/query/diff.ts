/**
 * Revision comparison (BRD FR-17, P1) by stable ids. Renames are reported as uncertain
 * candidates only; review flags are filled by the caller from mastery records.
 */
import type { AnalysisBundle, ArchNode, Flow, RevisionDiff, SymbolInfo } from '@codeatlas/shared';

function setDiff<T>(from: Map<string, T>, to: Map<string, T>, changed?: (a: T, b: T) => boolean) {
  const added: string[] = [];
  const removed: string[] = [];
  const changedIds: string[] = [];
  for (const id of to.keys()) if (!from.has(id)) added.push(id);
  for (const id of from.keys()) if (!to.has(id)) removed.push(id);
  if (changed) for (const [id, a] of from) if (to.has(id) && changed(a, to.get(id)!)) changedIds.push(id);
  return { added: added.sort(), removed: removed.sort(), changed: changedIds.sort() };
}

const sameList = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);

/**
 * Structural signature of a flow: every step - substeps included (an added internal call such
 * as a cache invalidation appears only as a substep) - with its transitions and nested substeps,
 * expressed through step content rather than positional step ids (which shift when steps are
 * inserted).
 */
export function flowSignature(f: Flow): string {
  const byId = new Map(f.steps.map((s) => [s.id, s]));
  const key = (id: string) => {
    const s = byId.get(id);
    return s ? `${s.kind}:${s.nodeId}:${s.title}` : `?${id}`;
  };
  return [...f.steps]
    .sort((a, b) => Number(a.isSubstep) - Number(b.isSubstep) || a.index - b.index || key(a.id).localeCompare(key(b.id)))
    .map((s) => {
      const next = s.next.map((t) => `${t.kind}${t.condition ? `(${t.condition})` : ''}>${key(t.stepId)}`).sort();
      const subs = s.substeps.map(key).sort();
      return `${s.isSubstep ? '  ' : ''}${key(s.id)}${next.length ? ` -> ${next.join(' | ')}` : ''}${subs.length ? ` [${subs.join(' | ')}]` : ''}`;
    })
    .join('\n');
}

function basename(p: string): string {
  return p.split('/').pop() ?? p;
}

function dirSimilarity(a: string, b: string): number {
  const da = a.split('/').slice(0, -1);
  const db = b.split('/').slice(0, -1);
  if (!da.length && !db.length) return 1;
  let common = 0;
  for (const x of da) if (db.includes(x)) common++;
  return common / Math.max(da.length, db.length, 1);
}

export function diff(from: AnalysisBundle, to: AnalysisBundle, projectId: string): RevisionDiff {
  // --- files by content hash -------------------------------------------------------------
  const fromFiles = new Map(from.inventory.map((f) => [f.path, f]));
  const toFiles = new Map(to.inventory.map((f) => [f.path, f]));
  const files = setDiff(fromFiles, toFiles, (a, b) => a.sha !== b.sha);
  const changedFiles = new Set(files.changed);

  // --- nodes: same id, different membership / summary / code --------------------------
  const fromSyms = new Map<string, SymbolInfo>(from.symbols.map((s) => [s.id, s]));
  const toSyms = new Map<string, SymbolInfo>(to.symbols.map((s) => [s.id, s]));
  const nodeChanged = (a: ArchNode, b: ArchNode): boolean => {
    if (a.level === 'A3' && a.id.startsWith('file:')) return changedFiles.has(a.id.slice(5));
    if (a.level === 'A4') {
      const sa = fromSyms.get(a.id);
      const sb = toSyms.get(b.id);
      if (sa && sb && changedFiles.has(sb.path)) {
        return sa.endLine - sa.startLine !== sb.endLine - sb.startLine || sa.signature !== sb.signature || !sameList(sa.calls, sb.calls);
      }
      return a.summary !== b.summary;
    }
    return !sameList(a.files, b.files) || a.summary !== b.summary || !sameList(a.technologies, b.technologies) || a.kind !== b.kind;
  };
  const nodes = setDiff(new Map(from.nodes.map((n) => [n.id, n])), new Map(to.nodes.map((n) => [n.id, n])), nodeChanged);
  const edges = setDiff(new Map(from.edges.map((e) => [e.id, e])), new Map(to.edges.map((e) => [e.id, e])));
  const flows = setDiff(new Map(from.flows.map((f) => [f.id, f])), new Map(to.flows.map((f) => [f.id, f])), (a, b) => flowSignature(a) !== flowSignature(b) || a.status !== b.status);
  const technologies = setDiff(new Map(from.technologies.map((t) => [t.id, t])), new Map(to.technologies.map((t) => [t.id, t])));
  const entryPoints = setDiff(new Map(from.entryPoints.map((e) => [e.id, e])), new Map(to.entryPoints.map((e) => [e.id, e])));

  // --- concepts newly relevant ------------------------------------------------------------
  const before = new Set(from.conceptInstances.map((c) => c.conceptId));
  const newConcepts = [...new Set(to.conceptInstances.map((c) => c.conceptId))].filter((c) => !before.has(c)).sort();

  // --- possible renames (uncertain): identical content, or same file name -----------------
  const candidates: { from: string; to: string; similarity: number }[] = [];
  for (const r of files.removed) {
    const a = fromFiles.get(r)!;
    for (const ad of files.added) {
      const b = toFiles.get(ad)!;
      let sim = 0;
      if (a.sha && a.sha === b.sha) sim = 1;
      else if (basename(r) === basename(ad)) {
        const sizeRatio = Math.min(a.size, b.size) / Math.max(a.size, b.size, 1);
        sim = Math.min(0.95, 0.5 + 0.3 * sizeRatio + 0.15 * dirSimilarity(r, ad));
      }
      if (sim > 0) candidates.push({ from: r, to: ad, similarity: Math.round(sim * 100) / 100 });
    }
  }
  candidates.sort((x, y) => y.similarity - x.similarity || x.from.localeCompare(y.from));
  const usedFrom = new Set<string>();
  const usedTo = new Set<string>();
  const possibleRenames = candidates.filter((c) => {
    if (usedFrom.has(c.from) || usedTo.has(c.to)) return false;
    usedFrom.add(c.from);
    usedTo.add(c.to);
    return true;
  });

  // --- summary -------------------------------------------------------------------------------
  const toNode = new Map(to.nodes.map((n) => [n.id, n]));
  const fromNode = new Map(from.nodes.map((n) => [n.id, n]));
  const nm = (id: string) => toNode.get(id)?.name ?? fromNode.get(id)?.name ?? id;
  const toFlow = new Map(to.flows.map((f) => [f.id, f]));
  const fromFlow = new Map(from.flows.map((f) => [f.id, f]));
  const fn = (id: string) => toFlow.get(id)?.name ?? fromFlow.get(id)?.name ?? id;
  const tn = (id: string) => to.technologies.find((t) => t.id === id)?.name ?? from.technologies.find((t) => t.id === id)?.name ?? id;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const summary: string[] = [];
  summary.push(`Files: ${files.added.length} added, ${files.removed.length} removed, ${files.changed.length} changed.`);
  const bigNodes = (ids: string[], map: Map<string, ArchNode>) => ids.filter((id) => ['A0', 'A1', 'A2'].includes(map.get(id)?.level ?? '') || /^(store|ext):/.test(id));
  const addedBig = bigNodes(nodes.added, toNode);
  const removedBig = bigNodes(nodes.removed, fromNode);
  const changedBig = bigNodes(nodes.changed, toNode);
  if (addedBig.length) summary.push(`New components/systems: ${addedBig.map(nm).join(', ')}.`);
  if (removedBig.length) summary.push(`Removed components/systems: ${removedBig.map(nm).join(', ')}.`);
  if (changedBig.length) summary.push(`Changed components: ${changedBig.map(nm).join(', ')}.`);
  if (flows.added.length) summary.push(`New flows: ${flows.added.map(fn).join(', ')}.`);
  if (flows.removed.length) summary.push(`Removed flows: ${flows.removed.map(fn).join(', ')}.`);
  if (flows.changed.length) summary.push(`Changed flows (steps differ): ${flows.changed.map(fn).join(', ')}.`);
  if (entryPoints.added.length || entryPoints.removed.length) summary.push(`Entry points: ${entryPoints.added.length} added, ${entryPoints.removed.length} removed.`);
  if (technologies.added.length) summary.push(`New technologies: ${technologies.added.map(tn).join(', ')}.`);
  if (technologies.removed.length) summary.push(`Technologies no longer detected: ${technologies.removed.map(tn).join(', ')}.`);
  if (edges.added.length || edges.removed.length) summary.push(`Relationships: ${edges.added.length} added, ${edges.removed.length} removed.`);
  if (newConcepts.length) summary.push(`Newly relevant concepts: ${plural(newConcepts.length, 'concept')} (${newConcepts.map((c) => c.replace(/^concept:/, '')).join(', ')}).`);
  if (possibleRenames.length) summary.push(`Possible renames (uncertain): ${possibleRenames.map((r) => `${r.from} -> ${r.to}`).join(', ')}.`);
  if (summary.length === 1 && !files.added.length && !files.removed.length && !files.changed.length) summary.push('No differences were found between these revisions.');

  return {
    projectId,
    fromRevisionId: from.revisionId,
    toRevisionId: to.revisionId,
    files,
    nodes,
    edges: { added: edges.added, removed: edges.removed },
    flows,
    technologies: { added: technologies.added, removed: technologies.removed },
    entryPoints: { added: entryPoints.added, removed: entryPoints.removed },
    newConcepts,
    reviewFlags: [],
    possibleRenames,
    summary,
  };
}
