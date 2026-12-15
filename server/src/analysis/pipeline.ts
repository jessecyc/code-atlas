/**
 * Analysis pipeline orchestration: inventory -> parse -> build -> concepts -> (optional AI enrichment) -> validate.
 *
 * Lifecycle (BRD §16): reports truthful stages and counts only (no invented percentages);
 * checks the abort signal between stages and during parsing; a failing optional stage
 * (concept detection, AI enrichment) becomes an issue and never fails the analysis.
 */
import { createHash } from 'node:crypto';
import type { AnalysisBundle, AnalysisIssue, FileClass, InventoryFile, JobProgress, JobStage } from '@codeatlas/shared';
import type { RawSnapshot } from '../import/types.js';
import { detectConceptInstances, getConcept } from '../knowledge/index.js';
import { buildAnalysis, validateBundle } from './build.js';
import { addConceptRecommendation } from './build/overview.js';
import { pushUnique } from './build/util.js';
import { buildInventory } from './inventory.js';
import { parseAll, type ParseInput, type ParseOutput } from './parsers/index.js';

export interface PipelineContext {
  revisionId: string;
  projectName: string;
  ignorePatterns: string[];
  signal: AbortSignal;
  /** truthful progress reporting */
  report: (stage: JobStage, message: string, progress?: JobProgress | null) => void;
  /**
   * Optional AI enrichment hook (only provided when AI is enabled, configured and the project consented).
   * Must be bounded; failures must not fail the analysis (record an issue instead).
   */
  enrich?: (bundle: AnalysisBundle, contents: Map<string, string>) => Promise<void>;
}

export interface PipelineResult {
  bundle: AnalysisBundle;
  /** redacted file contents to persist (path -> text) */
  contents: Map<string, string>;
  /** sha256 fingerprint of the eligible snapshot */
  fingerprint: string;
}

/** File classes handed to the parsers (docs, lockfiles, assets, data, examples, generated and vendored code are not parsed). */
const PARSEABLE: ReadonlySet<FileClass> = new Set<FileClass>(['source', 'test', 'config', 'manifest', 'schema', 'ci', 'infra', 'notebook', 'other']);
/** minimum interval between parse progress reports */
const PROGRESS_INTERVAL_MS = 250;

export function abortError(message = 'Analysis canceled'): Error {
  const e = new Error(message);
  e.name = 'AbortError';
  return e;
}

function isAbort(err: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (err instanceof Error && err.name === 'AbortError');
}

/** sha256 over sorted "path:sha" lines of eligible (non-excluded) files */
export function snapshotFingerprint(files: InventoryFile[]): string {
  const lines = files
    .filter((f) => f.status !== 'excluded')
    .map((f) => `${f.path}:${f.sha}`)
    .sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

export async function analyzeSnapshot(snapshot: RawSnapshot, ctx: PipelineContext): Promise<PipelineResult> {
  const issues: AnalysisIssue[] = [];
  let seq = 0;
  const issue = (severity: AnalysisIssue['severity'], stage: AnalysisIssue['stage'], code: string, message: string, recovery?: string) => {
    const i: AnalysisIssue = { id: `pipeline:${code}:${++seq}`, severity, stage, code, message };
    if (recovery) i.recovery = recovery;
    return i;
  };
  const check = () => {
    if (ctx.signal.aborted) throw abortError();
  };

  // ---- inventory ----------------------------------------------------------
  check();
  ctx.report('inventorying', `Classifying ${snapshot.files.length} files`, { done: 0, total: snapshot.files.length, unit: 'files' });
  const inv = buildInventory(snapshot, { revisionId: ctx.revisionId, ignorePatterns: ctx.ignorePatterns });
  issues.push(...inv.issues);
  for (const w of snapshot.warnings ?? []) issues.push(issue('warning', 'importing', 'import-warning', w));
  if (snapshot.truncated) {
    issues.push(issue('warning', 'importing', 'import-truncated', 'The import stopped at a configured limit; the snapshot is incomplete.', 'Add ignore patterns for large or irrelevant folders, or raise the CODEATLAS_MAX_* limits (environment variables, see docs/installation.md), then refresh.'));
  }
  const eligible = inv.files.filter((f) => f.status !== 'excluded');
  ctx.report('inventorying', `Inventoried ${inv.files.length} files (${eligible.length} eligible, ${inv.files.length - eligible.length} excluded)`, {
    done: inv.files.length,
    total: inv.files.length,
    unit: 'files',
  });
  check();

  // ---- parse ----------------------------------------------------------------
  const inputs: ParseInput[] = eligible
    .filter((f) => PARSEABLE.has(f.fileClass) && inv.contents.has(f.path))
    .map((f) => ({ path: f.path, content: inv.contents.get(f.path)!, language: f.language ?? '' }));
  ctx.report('mapping', `Parsing ${inputs.length} files`, { done: 0, total: inputs.length, unit: 'files' });
  let lastReport = 0;
  let parsed: ParseOutput;
  try {
    parsed = await parseAll(inputs, {
      allPaths: inv.files.map((f) => f.path),
      signal: ctx.signal,
      onProgress: (done, total) => {
        const now = Date.now();
        if (done === total || now - lastReport >= PROGRESS_INTERVAL_MS) {
          lastReport = now;
          ctx.report('mapping', `Parsing files (${done}/${total})`, { done, total, unit: 'files' });
        }
      },
    });
  } catch (err) {
    if (isAbort(err, ctx.signal)) throw abortError();
    issues.push(issue('error', 'mapping', 'parse-failed', `Parsing failed: ${(err as Error).message}. Files are inventoried and placed by directory only.`, 'Retry the analysis; if it persists, check the parser availability on the Settings / Help page.'));
    parsed = { parsed: [], manifests: [], parsers: {}, issues: [] };
  }
  check();
  issues.push(...parsed.issues);

  // file statuses from parse results
  const byPath = new Map(inv.files.map((f) => [f.path, f]));
  for (const p of parsed.parsed) {
    const f = byPath.get(p.path);
    if (!f || f.status === 'excluded') continue;
    if (p.parseError) {
      f.status = 'error';
      f.reason = p.parseError;
    } else {
      f.status = 'analyzed';
    }
    f.symbolCount = p.symbols.length;
  }

  // ---- architecture -----------------------------------------------------------
  ctx.report('mapping', `Building the architecture map from ${parsed.parsed.length} parsed files`, null);
  const bundle = buildAnalysis({
    revisionId: ctx.revisionId,
    projectName: ctx.projectName,
    inventory: inv.files,
    contents: inv.contents,
    parsed: parsed.parsed,
    manifests: parsed.manifests,
    parsers: parsed.parsers,
    issues,
    redactedValues: inv.redactedValues,
    truncated: snapshot.truncated,
    signal: ctx.signal,
  });
  check();

  // ---- concepts ---------------------------------------------------------------
  ctx.report('enriching', 'Detecting concepts used by the project', null);
  try {
    const found = detectConceptInstances({
      revisionId: ctx.revisionId,
      nodes: bundle.nodes,
      technologies: bundle.technologies,
      parsed: parsed.parsed,
      contents: inv.contents,
    });
    bundle.conceptInstances = Array.isArray(found) ? found : [];
  } catch (err) {
    if (isAbort(err, ctx.signal)) throw abortError();
    bundle.issues.push(issue('warning', 'enriching', 'concept-detection-failed', `Concept detection failed: ${(err as Error).message}`, 'The architecture map is unaffected; retry the analysis to restore concept links.'));
  }
  linkConcepts(bundle);
  check();

  // ---- optional AI enrichment -------------------------------------------------------
  if (ctx.enrich) {
    ctx.report('enriching', 'Enriching component summaries with AI (bounded)', null);
    try {
      await ctx.enrich(bundle, inv.contents);
    } catch (err) {
      if (isAbort(err, ctx.signal)) throw abortError();
      bundle.issues.push(issue('warning', 'enriching', 'ai-enrichment-failed', `AI enrichment failed: ${(err as Error).message}. Deterministic summaries are shown instead.`, 'Check the AI settings (credential, model, spending cap) and refresh the analysis.'));
    }
  }
  check();

  // ---- validation -----------------------------------------------------------------
  ctx.report('finalizing', 'Validating evidence references and graph integrity', null);
  bundle.issues.push(...validateBundle(bundle, inv.contents));
  const fingerprint = snapshotFingerprint(bundle.inventory);
  ctx.report('finalizing', `Analysis complete: ${bundle.nodes.length} nodes, ${bundle.edges.length} edges, ${bundle.flows.length} flows`, null);
  return { bundle, contents: inv.contents, fingerprint };
}

/** Put detected concept ids on nodes/technologies and refresh concept-dependent overview/lens facts. */
function linkConcepts(bundle: AnalysisBundle): void {
  const nodeById = new Map(bundle.nodes.map((n) => [n.id, n]));
  const techById = new Map(bundle.technologies.map((t) => [t.id, t]));
  for (const ci of bundle.conceptInstances) {
    if (!ci || typeof ci.conceptId !== 'string') continue;
    for (const id of ci.nodeIds ?? []) {
      const n = nodeById.get(id);
      if (n) pushUnique(n.concepts, ci.conceptId);
    }
    for (const id of ci.technologyIds ?? []) {
      const t = techById.get(id);
      if (t) pushUnique(t.conceptIds, ci.conceptId);
    }
  }
  if (bundle.conceptInstances.length > 0) {
    const knowledge = bundle.lenses.find((l) => l.lens === 'knowledge');
    if (knowledge && !knowledge.applicable) {
      knowledge.applicable = true;
      delete knowledge.reason;
    }
    addConceptRecommendation(bundle, (id) => {
      try {
        return getConcept(id)?.name ?? null;
      } catch {
        return null;
      }
    });
  }
}
