/**
 * Everything that leaves CodeAtlas as a file (FR-18): the brief for an AI tool, the full report, the map as a
 * Mermaid diagram, and the facts as JSON. All of them are built from facts, quotes and the ways into the program.
 * Text was already cleaned of secrets when it was read; a last pass runs over the finished file, and the content
 * of files that were left closed is never part of it.
 */
import { createHash } from 'node:crypto';
import type { AnalysisBundle, ExportRequest, ExportResponse, MasteryRecord, NodeAlias, Note } from '@codeatlas/shared';
import type { StoredText } from '../ai/stored.js';
import type { KnowledgeContext } from '../explain/types.js';
import { shortHash, slugify, sourceExcerpt } from '../learning/util.js';
import { ApiHttpError } from '../routes/errors.js';
import { buildBrief } from './brief.js';
import { aliasIndex, ALL_SECTIONS, buildMarkdown, limitsText, NEEDS_UPDATE, ownProgress, SNIPPET_LINES, type AliasIndex, type ExportSection, type RevisionInfo } from './markdown.js';
import { mapMermaid } from './mermaid.js';
import { deepSafety, finalSafetyPass } from './safety.js';

export type { RevisionInfo } from './markdown.js';
export { finalSafetyPass } from './safety.js';

export interface ExportExtras {
  notes: Note[];
  mastery: MasteryRecord[];
  /** names the user gave to parts of this project */
  aliases?: NodeAlias[];
  /** number and commit of the version, for the header and the file name */
  revision?: RevisionInfo | null;
  /** what AI wrote about the project, when there is any */
  ai?: StoredText<'project'> | null;
  /** override the time of creation (tests) */
  generatedAt?: string;
}

const MAX_JSON_SNIPPETS = 40;

/** Changes only when the content of a file changes, so the same code always gives the same brief. */
export function codeFingerprint(bundle: AnalysisBundle): string {
  const lines = bundle.inventory.filter((f) => f.status !== 'excluded').map((f) => `${f.path}:${f.sha}`);
  return createHash('sha256').update(lines.sort().join('\n')).digest('hex').slice(0, 12);
}

export function buildExport(ctx: KnowledgeContext, req: ExportRequest, extras: ExportExtras): ExportResponse {
  const revision = extras.revision ?? null;
  const base = `codeatlas-${slugify(ctx.projectName)}-${revision?.number ? `v${revision.number}` : `v-${shortHash(ctx.revisionId, 8)}`}`;
  const aliases = aliasIndex(extras.aliases, ctx.projectId);
  const file = (fileName: string, mimeType: string, text: string, includesSnippets = false): ExportResponse => ({
    fileName,
    mimeType: `${mimeType}; charset=utf-8`,
    content: finalSafetyPass(text, fileName).text,
    includesSnippets,
    revisionId: ctx.revisionId,
  });

  if (req.format === 'brief') {
    const { about, facts, doors, twins, reading, map } = readyInsight(ctx);
    const { text } = buildBrief({ projectName: ctx.projectName, fingerprint: codeFingerprint(ctx.bundle), about, facts, map, doors, twins, reading, getFileContent: ctx.getFileContent, maxTokens: req.maxTokens });
    return file(`${base}-brief.md`, 'text/markdown', text);
  }
  if (req.format === 'mermaid') return file(`${base}.mmd`, 'text/plain', `${mapMermaid(readyInsight(ctx).map, aliases)}\n`);

  const requested = ALL_SECTIONS.filter((s) => req.sections?.includes(s));
  const input = {
    ctx,
    sections: requested.length ? requested : ALL_SECTIONS,
    includeSnippets: req.includeSnippets,
    notes: extras.notes.filter((n) => n.projectId === ctx.projectId || !n.projectId),
    mastery: extras.mastery,
    revision,
    generatedAt: extras.generatedAt ?? new Date().toISOString(),
    aliases,
    ai: extras.ai ?? null,
  };
  if (req.format === 'markdown') return file(`${base}.md`, 'text/markdown', buildMarkdown(input), req.includeSnippets);
  const data = deepSafety(jsonExport(input), `${base}.json`, { redactions: 0, primary: true });
  return { fileName: `${base}.json`, mimeType: 'application/json; charset=utf-8', content: `${JSON.stringify(data, null, 2)}\n`, includesSnippets: req.includeSnippets, revisionId: ctx.revisionId };
}

/** the brief and the diagram are nothing but facts, so they need a version that has them */
function readyInsight(ctx: KnowledgeContext): NonNullable<AnalysisBundle['insight']> {
  if (!ctx.bundle.insight) throw new ApiHttpError(409, 'needs_update', NEEDS_UPDATE, 'Open the project, wait until it has been read again, then try once more.');
  return ctx.bundle.insight;
}

// ---------------------------------------------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------------------------------------------

type JsonInput = Parameters<typeof buildMarkdown>[0];

function jsonExport(input: JsonInput): Record<string, unknown> {
  const { ctx, sections, includeSnippets, revision } = input;
  const insight = ctx.bundle.insight;
  const parts: Record<ExportSection, () => Record<string, unknown>> = {
    overview: () => ({ about: insight?.about ?? null, facts: insight?.facts ?? null, writtenByAi: input.ai?.content ?? null }),
    architecture: () => ({ map: insight?.map ?? null, ownNames: ownNames(ctx, input.aliases) }),
    flows: () => ({ doors: insight?.doors ?? null, twinServers: insight?.twins ?? null }),
    concepts: () => ({ ideas: ctx.bundle.conceptInstances.filter((i) => i.evidence.status === 'source-confirmed').map((i) => ({ conceptId: i.conceptId, refs: i.refs })) }),
    notes: () => ({ notes: input.notes.map((n) => ({ ...n, author: 'user' })) }),
    progress: () => ({ progress: ownProgress(input.mastery, ctx.projectId) }),
    coverage: () => ({ reading: insight?.reading ?? null }),
  };
  return {
    format: 'codeatlas-export',
    formatVersion: 2,
    project: ctx.projectName,
    version: { id: ctx.revisionId, number: revision?.number ?? null, commitSha: revision?.commitSha ?? null, ref: revision?.ref ?? null, label: revision?.label ?? null, fingerprint: codeFingerprint(ctx.bundle) },
    createdAt: input.generatedAt,
    analysisVersion: ctx.bundle.analysisVersion,
    notice: insight ? limitsText(ctx) : [NEEDS_UPDATE, ...limitsText(ctx)],
    sections,
    ...Object.assign({}, ...sections.map((s) => parts[s]())),
    ...(includeSnippets ? { snippets: jsonSnippets(ctx) } : {}),
  };
}

/** kept apart from the parts, which keep the names they have in the project */
function ownNames(ctx: KnowledgeContext, aliases: AliasIndex): Record<string, unknown>[] {
  return [...aliases.values()].map((a) => ({ nodeId: a.nodeId, ownName: a.alias, note: a.note, nameInProject: ctx.bundle.nodes.find((n) => n.id === a.nodeId)?.name ?? null }));
}

function jsonSnippets(ctx: KnowledgeContext): Record<string, unknown>[] {
  const places = (ctx.bundle.insight?.doors ?? []).filter((d) => d.hidden === null).flatMap((d) => d.answeredBy.slice(0, 1).map((a) => ({ label: d.literal, ref: a.ref })));
  return places
    .flatMap(({ label, ref }) => {
      if (ref.line === null) return [];
      const ex = sourceExcerpt(ctx.bundle, ctx.getFileContent, { revisionId: ctx.revisionId, path: ref.path, startLine: ref.line, endLine: ref.line + SNIPPET_LINES - 1, kind: 'code' }, SNIPPET_LINES);
      return ex ? [{ path: ref.path, startLine: ex.startLine, endLine: ex.endLine, label, text: ex.text }] : [];
    })
    .slice(0, MAX_JSON_SNIPPETS);
}
