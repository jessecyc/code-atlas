/**
 * Reads one project from start to finish: gets the files, analyses them and hands the result over in small pieces.
 *
 * It runs in a thread of its own (analysis-worker.ts), so it knows neither the app nor its settings: what it needs is
 * in the task, what it finds out goes through the host, and the stored projects can only be read.
 */
import { createHash } from 'node:crypto';
import type { AnalysisBundle, AnalysisIssue, InventoryFile, JobProgress, JobStage, MasteryRecord, NavTarget } from '@codeatlas/shared';
import { ANALYSIS_VERSION } from '@codeatlas/shared';
import { incompleteReasons } from '../analysis/build/completeness.js';
import { SECRET_REASONS } from '../analysis/inventory.js';
import { analyzeSnapshot, type FirstReading } from '../analysis/pipeline.js';
import { diffBundles } from '../analysis/query.js';
import { movedTargets, type MovedTarget } from '../analysis/query/moved.js';
import { encodeAnalysis, type AnalysisPiece } from '../db/analysis-parts.js';
import type { AsideFile, ProjectRepo } from '../db/index.js';
import type { RawFile, RawSnapshot } from '../import/types.js';
import { tooLarge } from './messages.js';
import { readSource, type SourceInfo, type SourceRequest } from './read-source.js';

export interface AnalysisTask {
  projectId: string;
  projectName: string;
  revisionId: string;
  ignorePatterns: string[];
  /** where to get the files; null reads the stored text of the version again */
  source: SourceRequest | null;
  /** the version in use now, when a new one is being made from the source */
  previous: PreviousVersion | null;
  /** parts that the user saved, named or wrote a note about */
  saved: NavTarget[];
  /** longest result the server can keep in memory, in characters */
  maxResultChars: number;
}

export interface PreviousVersion {
  revisionId: string;
  /** finish early when the files are still these; null always reads them all */
  sourceKey: string | null;
  /** what the user learned about this project, to find out which of it has changed */
  learned: MasteryRecord[];
}

export type StoredProjects = Pick<ProjectRepo, 'loadAnalysis' | 'storedFiles' | 'storedResult'>;
export type FileText = readonly [path: string, text: string];

export interface AnalysisHost {
  report(stage: JobStage, message: string, progress?: JobProgress | null): void;
  /** the files are here and the slow part begins */
  onSource(info: SourceInfo): void;
  /** text to store: every file of a new version, only what changed when stored text is read again */
  saveFiles(files: FileText[]): void | Promise<void>;
  savePiece(piece: AnalysisPiece): void | Promise<void>;
}

export interface ReadResult {
  outcome: 'ready' | 'partial';
  fingerprint: string;
  sourceKey: string;
  /** name of the folder or repository the files came from */
  rootName: string;
  /** length of the result in characters */
  chars: number;
  /** real files, without the folders that were left closed */
  fileCount: number;
  /** "CodeAtlas read all 155 files." */
  sentence: string;
  conceptIds: string[];
  stack: string[];
  parsers: Record<string, string>;
  /** warnings and errors only */
  issues: AnalysisIssue[];
  /** learned things whose code changed */
  toReview: { subjectId: string; reason: string }[];
  /** saved parts that have another id now */
  moved: MovedTarget[];
  /** what happens to files whose text was stored already */
  stored: { setAside: AsideFile[]; back: string[]; remove: string[] };
}

export type AnalysisOutcome =
  /** the files are the same as in the version in use now */
  | { status: 'unchanged' }
  /** reading stored text again found less than before, for example because Python is gone; nothing was handed over */
  | { status: 'worse'; issues: AnalysisIssue[] }
  | { status: 'read'; result: ReadResult };

/** Thrown to leave the pipeline when the files are the same as before. */
class Unchanged extends Error {}

/** characters of file text handed over at once */
const BATCH_CHARS = 500_000;
/** the large lists that reading stored text again does not need */
const WITHOUT_MAP: ReadonlySet<string> = new Set(['symbols', 'nodes', 'edges', 'flows', 'insight.doors', 'insight.files']);

/** A project is complete unless something of it is missing that the user can do something about. */
export function computeOutcome(bundle: AnalysisBundle): 'ready' | 'partial' {
  return incompleteReasons(bundle).length ? 'partial' : 'ready';
}

/** Identifies what was read: every file with its content, and every file or folder that was left closed. */
export function sourceKeyOf(files: InventoryFile[]): string {
  const lines = files.map((f) => `${f.path}\0${f.sha || `${f.size} ${f.reason ?? ''}`}`).sort();
  return createHash('sha256').update(`${ANALYSIS_VERSION}\n${lines.join('\n')}`).digest('hex');
}

export async function runAnalysisTask(task: AnalysisTask, store: StoredProjects, host: AnalysisHost, signal: AbortSignal): Promise<AnalysisOutcome> {
  const input = task.source ? await fromSource(task, task.source, host, signal) : fromStore(task, store, host);
  let sourceKey = '';
  try {
    const { bundle, contents, fingerprint } = await analyzeSnapshot(input.snapshot, {
      revisionId: task.revisionId,
      projectName: task.projectName,
      ignorePatterns: task.ignorePatterns,
      signal,
      report: (stage, message, progress) => host.report(stage, message, progress),
      firstReading: input.firstReading,
      onInventory: (files) => {
        sourceKey = sourceKeyOf(files);
        if (task.previous?.sourceKey === sourceKey) throw new Unchanged();
        // the original bytes are not needed any more, and what follows needs the memory
        for (const f of input.snapshot.files) f.content = null;
      },
    });
    if (input.before && quality(bundle) < input.before) return { status: 'worse', issues: notable(bundle.issues) };
    host.report('finalizing', 'Saving', null);
    const toReview = await changedLearning(task, store, bundle);
    const moved = movedPlaces(task, store, bundle);
    const stored = await handOverFiles(bundle, contents, input, host);
    const chars = await handOverResult(bundle, host, task.maxResultChars);
    return { status: 'read', result: { ...describeResult(bundle), fingerprint, sourceKey, rootName: input.snapshot.rootName, chars, toReview, moved, stored } };
  } catch (err) {
    if (err instanceof Unchanged) return { status: 'unchanged' };
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------- the files

interface TaskInput {
  snapshot: RawSnapshot;
  firstReading?: FirstReading;
  /** text that is stored for this version already */
  stored: Map<string, { text: string; setAside: boolean }>;
  /** how good the result is that a new one would replace; not set when an older CodeAtlas made it */
  before?: Quality;
}

/** 0: the plain facts are missing, 1: some files are missing, 2: complete */
type Quality = 0 | 1 | 2;

function quality(bundle: AnalysisBundle): Quality {
  if (!bundle.insight) return 0;
  return computeOutcome(bundle) === 'ready' ? 2 : 1;
}

async function fromSource(task: AnalysisTask, source: SourceRequest, host: AnalysisHost, signal: AbortSignal): Promise<TaskInput> {
  const { snapshot, info } = await readSource(source, { signal, ignorePatterns: task.ignorePatterns }, (message) => host.report('importing', message));
  host.onSource(info);
  return { snapshot, stored: new Map() };
}

/**
 * The same files again from their stored text. Text that was set aside takes part, so a file comes back when nothing
 * skips it any more; a file without stored text stays closed for the reason it had.
 */
function fromStore(task: AnalysisTask, store: StoredProjects, host: AnalysisHost): TaskInput {
  host.report('importing', 'Getting the stored files');
  const old = store.loadAnalysis(task.projectId, task.revisionId, WITHOUT_MAP);
  if (!old) throw new Error('the stored result of this version is missing');
  const first = store.storedResult(task.projectId, task.revisionId);
  const stored = new Map(store.storedFiles(task.projectId, task.revisionId).map((f) => [f.path, { text: f.text, setAside: f.setAside }]));
  const files: RawFile[] = old.inventory.map((f) => {
    const text = stored.get(f.path)?.text;
    return text === undefined
      ? { path: f.path, size: f.size, content: null, skipReason: f.reason || 'not-read' }
      : { path: f.path, size: f.size, content: Buffer.from(text, 'utf8') };
  });
  return {
    stored,
    before: old.analysisVersion === ANALYSIS_VERSION ? quality(old) : undefined,
    firstReading: {
      files: new Map([...old.inventory, ...(first?.aside ?? [])].map((f) => [f.path, f])),
      issues: old.issues,
    },
    snapshot: {
      files,
      rootName: first?.rootName ?? task.projectName,
      commitSha: null,
      resolvedRef: null,
      sourceLinkBase: null,
      warnings: old.issues.filter((i) => i.code === 'import-warning').map((i) => i.message),
      truncated: Boolean(old.coverage?.limits?.truncated),
    },
  };
}

// ---------------------------------------------------------------------------------------------- the result

function describeResult(bundle: AnalysisBundle) {
  const real = bundle.inventory.filter((f) => !f.path.endsWith('/'));
  const read = real.filter((f) => f.status !== 'excluded').length;
  return {
    outcome: computeOutcome(bundle),
    fileCount: real.length,
    sentence: bundle.insight?.reading.sentence || `CodeAtlas read ${read} of ${real.length} files.`,
    conceptIds: [...new Set(bundle.conceptInstances.map((c) => c.conceptId))],
    stack: bundle.overview.stack.slice(0, 10),
    parsers: bundle.coverage.parsers,
    issues: notable(bundle.issues),
  };
}

function notable(issues: AnalysisIssue[]): AnalysisIssue[] {
  return issues.filter((i) => i.severity !== 'info');
}

/** Learned things about this project whose code is not the same any more. */
async function changedLearning(task: AnalysisTask, store: StoredProjects, bundle: AnalysisBundle): Promise<ReadResult['toReview']> {
  const { previous } = task;
  if (!previous?.learned.length) return [];
  const before = store.loadAnalysis(task.projectId, previous.revisionId);
  // read by another CodeAtlas: what looks changed may only have been read differently
  if (!before || before.analysisVersion !== bundle.analysisVersion) return [];
  // loaded only when there is something to compare: it would make the start of every job half a second longer
  const { reviewFlagsForDiff } = await import('../learning/index.js');
  return reviewFlagsForDiff(diffBundles(before, bundle, task.projectId), previous.learned, { from: before, to: bundle });
}

/** Saved parts that this reading gave another id; the old result is only needed when one of them is not there any more. */
function movedPlaces(task: AnalysisTask, store: StoredProjects, bundle: AnalysisBundle): MovedTarget[] {
  const ids = new Set([...bundle.nodes, ...bundle.edges].map((x) => x.id));
  const isThere = (t: NavTarget) => (t.type === 'node' ? ids.has(t.nodeId) : t.type === 'edge' && ids.has(t.edgeId));
  const unsure = task.saved.filter((t) => !isThere(t));
  const before = unsure.length ? store.loadAnalysis(task.projectId, task.previous?.revisionId ?? task.revisionId) : null;
  return before ? movedTargets(before, bundle, unsure) : [];
}

async function handOverFiles(bundle: AnalysisBundle, contents: Map<string, string>, { stored, firstReading }: TaskInput, host: AnalysisHost): Promise<ReadResult['stored']> {
  let batch: FileText[] = [];
  let chars = 0;
  for (const [path, text] of contents) {
    if (stored.get(path)?.text === text) continue;
    batch.push([path, text]);
    chars += text.length;
    if (chars < BATCH_CHARS) continue;
    await host.saveFiles(batch);
    batch = [];
    chars = 0;
  }
  if (batch.length) await host.saveFiles(batch);

  const secret = new Set(bundle.inventory.filter((f) => SECRET_REASONS.has(f.reason ?? '')).map((f) => f.path));
  const skipped = [...stored.keys()].filter((path) => !contents.has(path));
  return {
    // text that turned out to be secret must not be kept; everything else may be needed again
    remove: skipped.filter((path) => secret.has(path)),
    setAside: skipped
      .filter((path) => !secret.has(path))
      .map((path) => ({ path, sha: firstReading?.files.get(path)?.sha ?? '', redactions: firstReading?.files.get(path)?.redactions ?? 0 })),
    back: [...stored].flatMap(([path, f]) => (f.setAside && contents.has(path) ? [path] : [])),
  };
}

async function handOverResult(bundle: AnalysisBundle, host: AnalysisHost, maxChars: number): Promise<number> {
  let chars = 0;
  for (const piece of encodeAnalysis(bundle)) {
    chars += piece.chars;
    if (chars > maxChars) throw tooLarge();
    await host.savePiece(piece);
  }
  return chars;
}
