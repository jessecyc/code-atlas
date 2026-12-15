/**
 * Portable exports (FR-18): Markdown project overview, architecture summary, flow walkthroughs,
 * concept notes, notes, progress, coverage; Mermaid diagram; JSON analysis.
 * Exports include revision, coverage/limitations; content is already redacted; snippets opt-in.
 * A final safety pass runs the secret redactor over the finished output, and the content of
 * excluded files is never included.
 */
import type { ExportRequest, ExportResponse, MasteryRecord, NodeAlias, Note } from '@codeatlas/shared';
import type { KnowledgeContext } from '../explain/types.js';
import { parseSubjectId, primaryPath, rankFlows, shortHash, slugify, sourceExcerpt } from '../learning/util.js';
import { aliasIndex, ALL_SECTIONS, buildMarkdown, EVIDENCE_LEGEND, limitationsText, revisionLabel, type AliasIndex, type ExportSection, type RevisionInfo } from './markdown.js';
import { architectureMermaid } from './mermaid.js';
import { deepSafety, finalSafetyPass } from './safety.js';

export type { RevisionInfo } from './markdown.js';
export { architectureMermaid } from './mermaid.js';
export { finalSafetyPass } from './safety.js';

export interface ExportExtras {
  notes: Note[];
  mastery: MasteryRecord[];
  /** user aliases of this project's nodes (user annotations, shown next to the generated names) */
  aliases?: NodeAlias[];
  /** revision metadata for the header and file name (number, commit); optional */
  revision?: RevisionInfo | null;
  /** override the generated timestamp (tests) */
  generatedAt?: string;
}

export function buildExport(ctx: KnowledgeContext, req: ExportRequest, extras: ExportExtras): ExportResponse {
  const requested = (req.sections ?? []).filter((s): s is ExportSection => ALL_SECTIONS.includes(s));
  const sections = requested.length ? ALL_SECTIONS.filter((s) => requested.includes(s)) : ALL_SECTIONS.slice();
  const revision = extras.revision ?? null;
  const generatedAt = extras.generatedAt ?? new Date().toISOString();
  const revPart = revision?.number ? `r${revision.number}` : `r-${shortHash(ctx.revisionId, 8)}`;
  const base = `codeatlas-${slugify(ctx.projectName)}-${revPart}`;
  const notes = extras.notes.filter((n) => n.projectId === ctx.projectId || !n.projectId);
  const mastery = extras.mastery;
  const aliases = aliasIndex(extras.aliases, ctx.projectId);

  if (req.format === 'mermaid') {
    const fileName = `${base}.mmd`;
    const safe = finalSafetyPass(architectureMermaid(ctx.bundle, aliases) + '\n', fileName);
    return { fileName, mimeType: 'text/plain; charset=utf-8', content: safe.text, includesSnippets: false, revisionId: ctx.revisionId };
  }

  if (req.format === 'json') {
    const fileName = `${base}.json`;
    const data = jsonExport(ctx, sections, req.includeSnippets, notes, mastery, revision, generatedAt, aliases);
    const acc = { redactions: 0, primary: true };
    const safeData = deepSafety(data, fileName, acc);
    return {
      fileName,
      mimeType: 'application/json; charset=utf-8',
      content: JSON.stringify(safeData, null, 2) + '\n',
      includesSnippets: req.includeSnippets,
      revisionId: ctx.revisionId,
    };
  }

  const fileName = `${base}.md`;
  const markdown = buildMarkdown({ ctx, sections, includeSnippets: req.includeSnippets, notes, mastery, revision, generatedAt, aliases });
  const safe = finalSafetyPass(markdown, fileName);
  return { fileName, mimeType: 'text/markdown; charset=utf-8', content: safe.text, includesSnippets: req.includeSnippets, revisionId: ctx.revisionId };
}

function jsonExport(
  ctx: KnowledgeContext,
  sections: ExportSection[],
  includeSnippets: boolean,
  notes: Note[],
  mastery: MasteryRecord[],
  revision: RevisionInfo | null,
  generatedAt: string,
  aliases: AliasIndex,
): Record<string, unknown> {
  const b = ctx.bundle;
  const out: Record<string, unknown> = {
    format: 'codeatlas-export',
    formatVersion: 1,
    project: ctx.projectName,
    revision: { id: ctx.revisionId, number: revision?.number ?? null, commitSha: revision?.commitSha ?? null, ref: revision?.ref ?? null, label: revision?.label ?? null },
    generatedAt,
    analysisVersion: b.analysisVersion,
    evidenceLegend: EVIDENCE_LEGEND,
    limitations: limitationsText(b, revisionLabel(ctx.revisionId, revision)),
    includesSnippets: includeSnippets,
    sections,
  };
  const relevantMastery = mastery.filter((m) => {
    const p = parseSubjectId(m.subjectId, ctx.projectId);
    return p.scope === 'concept' || (p.scope === 'project' && p.projectId === ctx.projectId);
  });
  for (const s of sections) {
    switch (s) {
      case 'overview':
        out.overview = b.overview;
        break;
      case 'architecture': {
        const nodes = b.nodes.filter((n) => n.level !== 'A4');
        const ids = new Set(nodes.map((n) => n.id));
        out.architecture = { nodes, edges: b.edges.filter((e) => ids.has(e.source) && ids.has(e.target)), note: 'Symbols (A4) omitted; relationships are static, not runtime-observed.' };
        // user aliases are kept apart from the generated nodes (which keep their generated names)
        out.userAliases = [...aliases.values()].map((a) => ({
          ...a,
          generatedName: b.nodes.find((n) => n.id === a.nodeId)?.name ?? null,
          label: 'User alias (your own display name, not generated analysis)',
        }));
        break;
      }
      case 'flows':
        out.flows = b.flows;
        out.entryPoints = b.entryPoints;
        break;
      case 'concepts':
        out.concepts = b.conceptInstances.map((i) => ({
          instance: i,
          mastery: relevantMastery.find((m) => m.subjectId === i.conceptId) ?? null,
        }));
        out.technologies = b.technologies;
        break;
      case 'notes':
        out.notes = notes.map((n) => ({ ...n, author: 'user', label: 'User note (not generated analysis)' }));
        break;
      case 'progress':
        out.progress = relevantMastery;
        break;
      case 'coverage': {
        const groups = new Map<string, string[]>();
        for (const f of b.inventory.filter((x) => x.status === 'excluded')) {
          const r = f.reason || 'no reason recorded';
          groups.set(r, [...(groups.get(r) ?? []), f.path]);
        }
        out.coverage = {
          ledger: b.coverage,
          exclusions: [...groups.entries()].map(([reason, paths]) => ({ reason, paths: paths.sort() })),
          issues: b.issues,
          note: 'Excluded file contents are never included; only paths and reasons.',
        };
        break;
      }
    }
  }
  if (includeSnippets) {
    const snippets: { path: string; startLine: number; endLine: number; revisionId: string; label: string; text: string }[] = [];
    for (const f of rankFlows(b).slice(0, 20)) {
      for (const st of primaryPath(f).slice(0, 4)) {
        if (snippets.length >= 40) break;
        const ex = sourceExcerpt(b, ctx.getFileContent, st.ref, 15);
        if (ex && st.ref) snippets.push({ path: st.ref.path, startLine: ex.startLine, endLine: ex.endLine, revisionId: ctx.revisionId, label: `${f.name}: ${st.title}`, text: ex.text });
      }
    }
    out.snippets = snippets;
  }
  return out;
}
