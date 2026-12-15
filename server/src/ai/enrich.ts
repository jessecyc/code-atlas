/**
 * Optional, bounded AI enrichment of an analysis bundle (component summaries).
 * Only used when AI is enabled + configured + disclosure accepted + project consented.
 *
 * Guarantees:
 * - at most `maxCalls` provider requests per analysis (BRD section 16 cost bounds);
 * - the model sees deterministic facts plus short, already-redacted snippets wrapped as untrusted data;
 * - output may only reference node ids from the batch it was given and file paths/lines that exist
 *   in the snapshot; anything else is dropped;
 * - results go to `node.aiSummary` only: `node.summary` and `node.evidence` are never modified.
 * Errors are thrown; the pipeline records an issue and continues (already written summaries are kept).
 */
import { z } from 'zod';
import type { AnalysisBundle, ArchNode, InventoryFile, SourceRef, SourceRefKind } from '@codeatlas/shared';
import type { AiClient } from './index.js';
import { defangLinks, numberLines, scrubSecrets, wrapUntrusted } from './prompts.js';

export interface EnrichOptions {
  projectId: string;
  maxCalls: number;
  signal?: AbortSignal;
}

/** nodes summarised per provider call */
const BATCH_SIZE = 5;
/** snippet lines per file and per call */
const SNIPPET_LINES_PER_FILE = 30;
const SNIPPET_LINES_PER_CALL = 180;
const MAX_SUMMARY_CHARS = 600;

const enrichSchema = z.object({
  summaries: z.array(
    z.object({
      nodeId: z.string(),
      summary: z.string(),
      refs: z.array(z.object({ path: z.string(), startLine: z.number().int(), endLine: z.number().int() })),
    }),
  ),
});
export type EnrichOutput = z.infer<typeof enrichSchema>;

const ENRICH_SYSTEM = [
  'Task: write a short, plain-language summary (1-3 sentences, at most 400 characters) of the role of each listed architecture component.',
  'Use ONLY the analysis facts and source excerpts provided. Describe what the component does in this project and how it relates to the others.',
  'Do not speculate about intent, production behaviour, performance or quality. Do not repeat the component name as the first word.',
  'For each summary cite 1-3 supporting source ranges as {path, startLine, endLine}, using only paths and line numbers shown in the excerpts.',
  'Return {"summaries":[{"nodeId","summary","refs"}]} with one entry per component id you were given; never invent ids.',
].join('\n');

function refKind(file: InventoryFile | undefined): SourceRefKind {
  switch (file?.fileClass) {
    case 'test':
      return 'test';
    case 'config':
      return 'config';
    case 'manifest':
    case 'lockfile':
      return 'manifest';
    case 'doc':
      return 'doc';
    case 'schema':
      return 'schema';
    case 'ci':
      return 'ci';
    case 'infra':
      return 'infra';
    default:
      return 'code';
  }
}

/** Rank A1/A2 nodes by connectivity (edges + flows + entry points). */
export function selectEnrichmentCandidates(bundle: AnalysisBundle): ArchNode[] {
  const degree = new Map<string, number>();
  for (const e of bundle.edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  return bundle.nodes
    .filter((n) => (n.level === 'A1' || n.level === 'A2') && !n.external && n.kind !== 'actor' && n.kind !== 'system')
    .filter((n) => n.files.length > 0)
    .map((n) => ({ n, score: (degree.get(n.id) ?? 0) + n.flows.length * 2 + n.entryPoints.length }))
    .sort((a, b) => b.score - a.score || a.n.id.localeCompare(b.n.id))
    .map((x) => x.n);
}

export function createEnricher(ai: AiClient, opts: EnrichOptions): (bundle: AnalysisBundle, contents: Map<string, string>) => Promise<void> {
  return async (bundle, contents) => {
    const maxCalls = Math.max(0, Math.floor(opts.maxCalls));
    if (maxCalls === 0) return;

    const inventory = new Map(bundle.inventory.map((f) => [f.path, f]));
    const nodeById = new Map(bundle.nodes.map((n) => [n.id, n]));
    const candidates = selectEnrichmentCandidates(bundle).slice(0, maxCalls * BATCH_SIZE);
    if (!candidates.length) return;

    const batches: ArchNode[][] = [];
    for (let i = 0; i < candidates.length && batches.length < maxCalls; i += BATCH_SIZE) {
      batches.push(candidates.slice(i, i + BATCH_SIZE));
    }

    for (const batch of batches) {
      if (opts.signal?.aborted) return;
      const user = buildBatchPrompt(bundle, batch, nodeById, contents, inventory);
      const result = await ai.complete({
        purpose: 'enrich',
        projectId: opts.projectId,
        system: ENRICH_SYSTEM,
        user,
        schema: enrichSchema,
        // adaptive thinking counts toward this ceiling; a batch answer itself is ~1-2k tokens
        maxTokens: 8000,
        signal: opts.signal,
      });
      applyEnrichment(bundle, batch, result.data, contents, inventory, result.usage.model || ai.model);
    }
  };
}

function buildBatchPrompt(
  bundle: AnalysisBundle,
  batch: ArchNode[],
  nodeById: Map<string, ArchNode>,
  contents: Map<string, string>,
  inventory: Map<string, InventoryFile>,
): string {
  const facts = batch.map((n) => {
    const outgoing = bundle.edges
      .filter((e) => e.source === n.id)
      .slice(0, 8)
      .map((e) => `${e.kind} -> ${nodeById.get(e.target)?.name ?? e.target}${e.label ? ` (${e.label})` : ''}`);
    const incoming = bundle.edges
      .filter((e) => e.target === n.id)
      .slice(0, 8)
      .map((e) => `${nodeById.get(e.source)?.name ?? e.source} -> ${e.kind}${e.label ? ` (${e.label})` : ''}`);
    const flows = n.flows
      .map((fid) => bundle.flows.find((f) => f.id === fid))
      .filter((f): f is NonNullable<typeof f> => Boolean(f))
      .slice(0, 5)
      .map((f) => `${f.name} [${f.technicalName}]`);
    const entryPoints = bundle.entryPoints
      .filter((ep) => n.entryPoints.includes(ep.id))
      .slice(0, 6)
      .map((ep) => ep.name);
    return {
      id: n.id,
      name: n.name,
      kind: n.kind,
      level: n.level,
      layer: n.layer,
      deterministicSummary: n.summary,
      documentedPurpose: n.documented?.text ?? null,
      files: n.files.slice(0, 12),
      technologies: n.technologies.slice(0, 10),
      incoming,
      outgoing,
      flows,
      entryPoints,
    };
  });

  const snippets: string[] = [];
  let budget = SNIPPET_LINES_PER_CALL;
  for (const n of batch) {
    const files = pickSnippetFiles(n, inventory, contents);
    for (const path of files) {
      if (budget <= 0) break;
      const text = contents.get(path);
      if (text == null) continue;
      const lines = text.split(/\r?\n/);
      const take = Math.min(SNIPPET_LINES_PER_FILE, budget, lines.length);
      if (take <= 0) continue;
      budget -= take;
      snippets.push(wrapUntrusted(`${path} lines 1-${take} (component ${n.id})`, scrubSecrets(numberLines(lines.slice(0, take), 1))));
    }
  }

  return [
    `Components to summarise (ids): ${batch.map((n) => n.id).join(', ')}`,
    '',
    'Analysis facts (derived from the repository by CodeAtlas static analysis; strings inside are repository data):',
    wrapUntrusted('analysis-facts', JSON.stringify(facts, null, 1)),
    '',
    'Source excerpts (redacted; line-numbered):',
    snippets.length ? snippets.join('\n\n') : '(no excerpts available)',
  ].join('\n');
}

/** Prefer files with entry points / most symbols; analyzed files with stored content only. */
function pickSnippetFiles(n: ArchNode, inventory: Map<string, InventoryFile>, contents: Map<string, string>): string[] {
  return n.files
    .filter((p) => contents.has(p) && inventory.get(p)?.status === 'analyzed')
    .map((p) => ({ p, score: inventory.get(p)?.symbolCount ?? 0 }))
    .sort((a, b) => b.score - a.score || a.p.localeCompare(b.p))
    .slice(0, 2)
    .map((x) => x.p);
}

/** Validate model output and write node.aiSummary. Exported for tests. */
export function applyEnrichment(
  bundle: AnalysisBundle,
  batch: ArchNode[],
  output: EnrichOutput,
  contents: Map<string, string>,
  inventory: Map<string, InventoryFile>,
  model: string,
): { written: number; droppedNodes: number; droppedRefs: number } {
  const allowed = new Set(batch.map((n) => n.id));
  const nodeById = new Map(bundle.nodes.map((n) => [n.id, n]));
  let written = 0;
  let droppedNodes = 0;
  let droppedRefs = 0;
  const generatedAt = new Date().toISOString();

  for (const item of output.summaries) {
    const node = allowed.has(item.nodeId) ? nodeById.get(item.nodeId) : undefined;
    if (!node) {
      droppedNodes++;
      continue;
    }
    const text = defangLinks(scrubSecrets(item.summary.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim())).slice(0, MAX_SUMMARY_CHARS);
    if (!text) {
      droppedNodes++;
      continue;
    }
    const refs: SourceRef[] = [];
    for (const r of item.refs) {
      const file = inventory.get(r.path);
      const content = contents.get(r.path);
      if (!file || file.status === 'excluded' || content == null) {
        droppedRefs++;
        continue;
      }
      const lineCount = content.split(/\r?\n/).length;
      if (r.startLine < 1 || r.endLine < r.startLine || r.endLine > lineCount) {
        droppedRefs++;
        continue;
      }
      if (refs.some((x) => x.path === r.path && x.startLine === r.startLine && x.endLine === r.endLine)) continue;
      refs.push({
        revisionId: bundle.revisionId,
        path: r.path,
        startLine: r.startLine,
        endLine: r.endLine,
        kind: refKind(file),
        status: 'valid',
        note: 'AI-cited; validated against the snapshot',
      });
    }
    // Only aiSummary is written; summary/evidence/confidence are never touched.
    node.aiSummary = { text, model, generatedAt, refs: refs.slice(0, 5) };
    written++;
  }
  return { written, droppedNodes, droppedRefs };
}

