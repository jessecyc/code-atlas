/**
 * Analysis pipeline orchestration: inventory -> parse -> build -> concepts -> plain facts -> validate.
 *
 * Lifecycle (BRD §16): reports truthful stages and counts only (no invented percentages);
 * checks the abort signal between stages and during parsing; a failing optional stage
 * (concept detection) becomes an issue and never fails the analysis. The plain facts are what every page shows, so a
 * version without them is never kept: when they cannot be collected the reading fails with the reason, and the version
 * read before stays.
 */
import { createHash } from 'node:crypto';
import type { AnalysisBundle, AnalysisIssue, FileClass, InventoryFile, JobProgress, JobStage } from '@codeatlas/shared';
import { ImportError } from '../import/errors.js';
import type { RawSnapshot } from '../import/types.js';
import { detectConceptInstances } from '../knowledge/index.js';
import { buildAnalysisWithContext, validateBundle } from './build.js';
import { pushUnique } from './build/util.js';
import { buildInsight } from './insight/index.js';
import { buildInventory, type InventoryResult } from './inventory.js';
import { parseAll, type ParseInput, type ParseOutput } from './parsers/index.js';

export interface PipelineContext {
  revisionId: string;
  projectName: string;
  ignorePatterns: string[];
  signal: AbortSignal;
  /** truthful progress reporting */
  report: (stage: JobStage, message: string, progress?: JobProgress | null) => void;
  /** set when stored text is read again */
  firstReading?: FirstReading;
  /** called when every file is listed and hashed, before the slow part; may throw to stop early */
  onInventory?: (files: InventoryFile[]) => void;
}

/**
 * What only the first reading could see. Passwords were hidden in the text before it was stored, so reading that text
 * again finds none of them, and its hash is not the hash of the original file.
 */
export interface FirstReading {
  files: ReadonlyMap<string, Pick<InventoryFile, 'sha' | 'redactions'>>;
  issues: AnalysisIssue[];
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

function restoreFirstReading(inv: InventoryResult, first: FirstReading): void {
  for (const f of inv.files) {
    const before = first.files.get(f.path);
    if (!before?.sha || f.status === 'excluded') continue;
    f.sha = before.sha;
    f.redactions += before.redactions;
  }
  inv.redactedValues = inv.files.reduce((sum, f) => sum + f.redactions, 0);
  const hidden = (i: AnalysisIssue) => i.code === 'secrets-redacted';
  if (inv.redactedValues > 0 && !inv.issues.some(hidden)) inv.issues.push(...first.issues.filter(hidden));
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
  ctx.report('inventorying', 'Listing files', null);
  const inv = buildInventory(snapshot, { revisionId: ctx.revisionId, ignorePatterns: ctx.ignorePatterns });
  if (ctx.firstReading) restoreFirstReading(inv, ctx.firstReading);
  ctx.onInventory?.(inv.files);
  issues.push(...inv.issues);
  for (const w of snapshot.warnings ?? []) issues.push(issue('warning', 'importing', 'import-warning', w));
  if (snapshot.truncated) {
    issues.push(
      issue(
        'warning',
        'importing',
        'import-truncated',
        'This project is larger than the import limit, so some of its files were not opened.',
        'Leave out large folders you do not need (the list of files to skip in the project settings, or .gitignore), or raise CODEATLAS_MAX_FILES, ' +
          'CODEATLAS_MAX_TOTAL_BYTES or CODEATLAS_MAX_ARCHIVE_ENTRIES in the .env file and start CodeAtlas again. Then update the project.',
      ),
    );
  }
  const eligible = inv.files.filter((f) => f.status !== 'excluded');
  check();

  // ---- parse ----------------------------------------------------------------
  const inputs: ParseInput[] = eligible
    .filter((f) => PARSEABLE.has(f.fileClass) && inv.contents.has(f.path))
    .map((f) => ({ path: f.path, content: inv.contents.get(f.path)!, language: f.language ?? '' }));
  // the text of every file was read for the list; the files without a parser are finished with that
  const finished = eligible.length - inputs.length;
  const reading = (parsedFiles: number) => {
    const done = finished + parsedFiles;
    ctx.report('mapping', `Reading files (${done} of ${eligible.length})`, { done, total: eligible.length, unit: 'files' });
  };
  reading(0);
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
          reading(done);
        }
      },
    });
  } catch (err) {
    if (isAbort(err, ctx.signal)) throw abortError();
    issues.push(issue('error', 'mapping', 'parse-failed', `The code could not be read line by line: ${(err as Error).message}. Files are only listed by folder.`, 'Read the project again. If it happens again, please report it.'));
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
  ctx.report('mapping', 'Drawing the map', null);
  const { bundle, ctx: build } = buildAnalysisWithContext({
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
  ctx.report('enriching', 'Finding the ideas behind the code', null);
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
    bundle.issues.push(issue('warning', 'enriching', 'concept-detection-failed', `The ideas behind the code could not be collected: ${(err as Error).message}`, 'The map is not affected. Read the project again to try once more.'));
  }
  linkConcepts(bundle);
  check();

  // ---- plain facts: overview, map, doors, facts, what was read ----------------------
  ctx.report('enriching', 'Collecting the facts', null);
  try {
    bundle.insight = await buildInsight({ ctx: build, bundle, contents: inv.contents, parsed: parsed.parsed, manifests: parsed.manifests, parsers: parsed.parsers, snapshot, signal: ctx.signal });
  } catch (err) {
    if (isAbort(err, ctx.signal)) throw abortError();
    throw new ImportError(
      'facts-failed',
      `The facts of this project could not be collected: ${(err as Error).message}`.slice(0, 500),
      'Read the project again. If it happens again, leave out unusual or generated files with the list of files to skip, or report the problem. What was read before is still here.',
      500,
    );
  }
  check();

  // ---- validation -----------------------------------------------------------------
  ctx.report('finalizing', 'Checking', null);
  bundle.issues.push(...validateBundle(bundle, inv.contents));
  return { bundle, contents: inv.contents, fingerprint: snapshotFingerprint(bundle.inventory) };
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
  }
}
