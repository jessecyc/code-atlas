/**
 * Comparison of two versions (BRD FR-17): files, the parts of the map by stable ids, and the facts a person cares
 * about (fact-changes.ts). Renames are only candidates; review flags are filled by the caller.
 */
import type { AnalysisBundle, ArchNode, Flow, RevisionDiff, SymbolInfo } from '@codeatlas/shared';
import { count } from '@codeatlas/shared';
import { factChanges } from './fact-changes.js';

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

  // --- what changed for a person, then the files --------------------------------------------
  const facts = from.insight && to.insight ? factChanges(from.insight, to.insight) : undefined;
  const moved = possibleRenames.filter((r) => r.similarity === 1);
  const summary = [
    files.added.length || files.removed.length || files.changed.length
      ? `${count(files.added.length, 'file is', 'files are')} new, ${count(files.removed.length, 'is', 'are')} gone, ${count(files.changed.length, 'has', 'have')} changed.`
      : 'No differences were found between these versions.',
    ...(facts ?? []).map((f) => `${f.text}.`.replace(/\.\.$/, '.')),
    ...(moved.length ? [`The same content under another name: ${moved.map((r) => `${r.from} is now ${r.to}`).join(', ')}.`] : []),
  ];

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
    ...(facts ? { facts } : {}),
  };
}
