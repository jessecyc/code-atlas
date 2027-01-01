/**
 * One job from start to finish (BRD FR-02, FR-17, section 16).
 *
 *   New version: create the version (number = max + 1) -> read the files in a thread of its own, storing text and result
 *   as they arrive -> one short transaction makes it the version in use and the one before it "stale".
 *   Same files as before: the new version is dropped and the job ends with "No changes since ...".
 *   Read again: the stored (redacted) text of a version is read once more; its result is replaced in that one short
 *   transaction, so the earlier result stays whole until a new one that is at least as good is complete.
 *
 * Failure: the job is 'failed' with a message and advice, and the project keeps the version it had. Cancel: 'canceled',
 * the unfinished version is removed. Server shutdown: 'failed', can be retried.
 * Uploads: the raw (unredacted) ZIP / folder payload is deleted as soon as a version built from it succeeds; after a
 * failure or cancel it is kept so Retry works (see uploads.ts).
 */
import type { AnalysisStatus, Project, ProjectSource } from '@codeatlas/shared';
import { ANALYSIS_VERSION, APP_VERSION } from '@codeatlas/shared';
import { DISK_FULL, isDiskFull } from '../disk-full.js';
import { ImportError } from '../import/index.js';
import type { JobParams, JobRow, RevisionRow } from '../db/index.js';
import { ACTIVE_STATUSES, newId, nowIso } from '../db/index.js';
import { errorCode, track } from '../services/telemetry.js';
import type { AppContext } from '../services/types.js';
import type { AnalysisHost, AnalysisTask, FileText, PreviousVersion, ReadResult } from './analysis-task.js';
import type { RunTask } from './analysis-thread.js';
import { provisionalLabel, type SourceInfo, type SourceRequest } from './read-source.js';
import { SHUTDOWN_REASON } from './runner.js';
import { JobTracker } from './tracker.js';
import { pruneProjectUploads, resolveUploadDir, uploadExists } from './uploads.js';

type SourceParams = Extract<JobParams, { type: 'source' }>;

/** Everything one job needs. */
interface Run {
  app: AppContext;
  project: Project;
  tracker: JobTracker;
  signal: AbortSignal;
  runTask: RunTask;
}

/** Executor registered with the JobRunner. Never throws. */
export function createJobExecutor(app: AppContext, runTask: RunTask) {
  return async (jobId: string, signal: AbortSignal): Promise<void> => {
    const job = app.repos.jobs.getById(jobId);
    const project = job?.status === 'queued' ? app.repos.projects.get(job.projectId) : null;
    if (!job || !project) return;
    await runJob({ app, project, tracker: new JobTracker(app, job), signal, runTask }, job.params);
  };
}

async function runJob(run: Run, params: JobParams): Promise<void> {
  const { app, project, tracker, signal } = run;
  try {
    // the time it waited for another project is not part of reading it
    app.repos.jobs.update(tracker.job.id, { startedAt: nowIso() });
    signal.throwIfAborted();
    tracker.setProvenance({ analysisVersion: ANALYSIS_VERSION, appVersion: APP_VERSION, mode: params.type === 'source' ? 'new-version' : 'read-again' });
    if (params.type === 'source') await readNewVersion(run, params);
    else await readAgain(run, params.revisionId);
    track(app, { name: 'job.completed', projectId: project.id, durationMs: Date.now() - tracker.startedAt, code: tracker.status });
  } catch (err) {
    tracker.close();
    if (signal.reason === SHUTDOWN_REASON) {
      await finishFailed(run, { code: 'interrupted', message: 'CodeAtlas was closed while this project was being read.', recovery: 'Choose "Try again" to read it.' });
    } else if (signal.aborted || !app.repos.projects.exists(project.id)) {
      await finishCanceled(run);
    } else {
      await finishFailed(run, describeFailure(err));
      const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : undefined;
      app.log.warn({ jobId: tracker.job.id, code: errorCode(err), cause }, 'analysis job failed');
    }
  }
}

// ---------------------------------------------------------------------------------------------
// A new version from the source

async function readNewVersion(run: Run, params: SourceParams): Promise<void> {
  const { app, project, tracker, signal } = run;
  const { projects } = app.repos;
  tracker.report('importing', 'Listing files');
  const version = projects.createRevision({ projectId: project.id, label: provisionalLabel(params.source), ref: params.source.ref ?? null, status: 'importing' });
  tracker.revisionId = version.id;
  tracker.flush();

  const found: { info?: SourceInfo } = {};
  const result = newResultWriter(run, version.id);
  const host: AnalysisHost = {
    ...result.host,
    onSource: (info) => {
      found.info = info;
      projects.updateRevision(project.id, version.id, versionIdentity(info));
    },
    saveFiles: (files) => app.repos.db.tx(() => projects.saveFiles(project.id, version.id, files)),
  };
  const previous = versionInUse(run);
  const outcome = await run.runTask(task(run, version.id, sourceRequest(app, params), previous && comparison(run, previous)), host, signal);
  if (outcome.status === 'unchanged' && previous && found.info) return await finishUnchanged(run, version.id, previous, found.info);
  if (outcome.status !== 'read') throw new Error(`unexpected outcome "${outcome.status}"`);
  save(run, { version, isNew: true, result: outcome.result, pieces: result.set, texts: [], source: found.info?.source });
  removeAnalyzedUploads(app, project.id, tracker.job.id);
}

function sourceRequest(app: AppContext, params: SourceParams): SourceRequest {
  const { opts } = app;
  return {
    source: params.source,
    uploadDir: params.uploadDir ? resolveUploadDir(opts.dataDir, params.uploadDir) : null,
    demoDir: opts.demoDir,
    limits: opts.limits,
    githubToken: params.source.kind === 'github' ? app.settings.githubCredential().token : null,
    localPathRefusal: opts.allowLocalPathImport ? null : (opts.localPathDisabledReason ?? 'Upload the folder or a ZIP file instead.'),
  };
}

function versionIdentity(info: SourceInfo) {
  return { label: info.label, commitSha: info.commitSha, ref: info.ref, sourceLinkBase: info.sourceLinkBase };
}

function versionInUse({ app, project }: Run): RevisionRow | null {
  const version = project.activeRevisionId ? app.repos.projects.getRevision(project.id, project.activeRevisionId) : null;
  return version?.outcome ? version : null;
}

function comparison({ app, project }: Run, version: RevisionRow): PreviousVersion {
  // when files were missing, or an older CodeAtlas read them, reading the same files again can give a better result
  const isBest = version.outcome === 'ready' && version.analysisVersion === ANALYSIS_VERSION;
  return {
    revisionId: version.id,
    sourceKey: isBest ? (app.repos.projects.storedResult(project.id, version.id)?.sourceKey ?? null) : null,
  };
}

/** The source has the same files as the version in use: that one stays, and only says where the files are now. */
async function finishUnchanged(run: Run, unfinishedId: string, version: RevisionRow, info: SourceInfo): Promise<void> {
  const { app, project, tracker } = run;
  const { db, projects, jobs } = app.repos;
  const message = `No changes since ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(version.importedAt))}.`;
  const status = version.outcome ?? version.status;
  tracker.issue({ severity: 'info', stage: 'inventorying', code: 'source-unchanged', message });
  await projects.deleteRevision(project.id, unfinishedId);
  db.tx(() => {
    projects.updateRevision(project.id, version.id, versionIdentity(info));
    projects.update(project.id, { status, source: info.source });
    jobs.update(tracker.job.id, { ...finalState(tracker, status, message), revisionId: version.id });
  });
  finishTracker(tracker, status);
  removeAnalyzedUploads(app, project.id, tracker.job.id);
}

// ---------------------------------------------------------------------------------------------
// The stored text of a version once more

async function readAgain(run: Run, versionId: string): Promise<void> {
  const { app, project, tracker, signal } = run;
  const version = app.repos.projects.getRevision(project.id, versionId);
  if (!version || !app.repos.projects.hasAnalysis(project.id, versionId)) {
    throw new ImportError('revision_not_found', 'This version no longer exists.', 'Choose another version, or update the project.', 404);
  }
  tracker.revisionId = version.id;
  const texts: FileText[] = [];
  const result = newResultWriter(run, version.id);
  const host: AnalysisHost = { ...result.host, onSource: () => {}, saveFiles: (files) => void texts.push(...files) };
  const outcome = await run.runTask(task(run, version.id, null, null), host, signal);
  if (outcome.status === 'worse') {
    for (const issue of outcome.issues) tracker.issue(issue);
    const advice = outcome.issues.find((i) => i.recovery)?.recovery ?? 'Try again later.';
    throw new ImportError('reading_was_worse', 'This time some files could not be read, so the earlier result was kept.', advice);
  }
  if (outcome.status !== 'read') throw new Error(`unexpected outcome "${outcome.status}"`);
  save(run, { version, isNew: false, result: outcome.result, pieces: result.set, texts });
  // the job is done: if this fails, the next start of CodeAtlas removes them
  await app.repos.projects.dropUnusedPieces().catch((err: unknown) => app.log.warn({ projectId: project.id, code: errorCode(err) }, 'could not remove the result that was replaced'));
}

// ---------------------------------------------------------------------------------------------
// Both

function task({ app, project }: Run, revisionId: string, source: SourceRequest | null, previous: PreviousVersion | null): AnalysisTask {
  const { id: projectId, name: projectName, ignorePatterns } = project;
  return { projectId, projectName, revisionId, ignorePatterns, source, previous, saved: app.repos.workspace.savedTargets(projectId), maxResultChars: app.bundles.capacity };
}

/** Stores the pieces of a result as they arrive. They count only once save() names their set. */
function newResultWriter({ app, project, tracker }: Run, revisionId: string): { set: string; host: Pick<AnalysisHost, 'report' | 'savePiece'> } {
  const set = newId('set');
  return {
    set,
    host: {
      report: (stage, message, progress) => tracker.report(stage, message, progress),
      savePiece: (piece) => app.repos.projects.addPiece(project.id, revisionId, set, piece),
    },
  };
}

interface Finished {
  version: RevisionRow;
  isNew: boolean;
  result: ReadResult;
  /** set of pieces that holds the result */
  pieces: string;
  /** text that changed although the files did not: more of it is hidden now */
  texts: FileText[];
  source?: ProjectSource;
}

/** The one moment in which a result becomes visible. */
function save(run: Run, { version, isNew, result, pieces, texts, source }: Finished): void {
  const { app, tracker } = run;
  const { db, projects, jobs, workspace } = app.repos;
  const projectId = run.project.id;
  const inUse = isNew || version.isActive;
  const { outcome } = result;
  for (const [language, parser] of Object.entries(result.parsers)) tracker.setProvenance({ [`parser.${language}`]: parser });
  for (const issue of result.issues) tracker.issue(issue);

  db.tx(() => {
    projects.saveFiles(projectId, version.id, texts);
    projects.setAside(projectId, version.id, result.stored.setAside.map((f) => f.path), true);
    projects.setAside(projectId, version.id, result.stored.back, false);
    projects.deleteFiles(projectId, version.id, result.stored.remove);
    projects.useResult(projectId, version.id, {
      set: pieces,
      chars: result.chars,
      sourceKey: result.sourceKey,
      rootName: result.rootName,
      aside: result.stored.setAside,
    });
    projects.updateRevision(projectId, version.id, {
      status: inUse ? outcome : 'stale',
      outcome,
      fingerprint: result.fingerprint,
      fileCount: result.fileCount,
      analysisVersion: ANALYSIS_VERSION,
    });
    if (inUse) {
      projects.setActiveRevision(projectId, version.id);
      projects.update(projectId, { activeRevisionId: version.id, status: outcome, stackSummary: result.stack, source });
      workspace.followMoved(projectId, result.moved);
    }
    jobs.update(tracker.job.id, { ...finalState(tracker, outcome, result.sentence), revisionId: version.id });
  });
  finishTracker(tracker, outcome);
  if (!inUse) restoreProjectStatus(app, projectId);
  app.bundles.invalidate(projectId, version.id);
}

function finalState(tracker: JobTracker, status: AnalysisStatus, message: string) {
  return { status, message, stage: tracker.stage, stagesDone: [...new Set([...tracker.stagesDone, tracker.stage])], progress: null, finishedAt: nowIso(), error: null, issues: tracker.issues, provenance: tracker.provenance };
}

function finishTracker(tracker: JobTracker, status: AnalysisStatus): void {
  tracker.status = status;
  tracker.close();
  tracker.closeStage();
}

// ---------------------------------------------------------------------------------------------
// When it does not work out

interface Failure {
  code: string;
  message: string;
  recovery: string;
}

function describeFailure(err: unknown): Failure {
  if (err instanceof ImportError) {
    return { code: err.code || 'import_failed', message: err.message, recovery: err.recovery || 'Check where the project comes from and try again.' };
  }
  if (isDiskFull(err)) return DISK_FULL;
  const detail = err instanceof Error ? err.message : String(err);
  return {
    code: 'analysis_failed',
    message: `Something went wrong while reading this project: ${detail}`.slice(0, 500),
    recovery: 'Try again. If it happens again, leave out unusual or generated files with the list of files to skip, or report the problem. What was read before is still here.',
  };
}

async function finishFailed(run: Run, f: Failure): Promise<void> {
  const { tracker } = run;
  tracker.issue({ severity: 'error', stage: tracker.stage, ...f });
  await finishWithoutResult(run, 'job.failed', f.code, { status: 'failed', error: f.message, message: f.message });
}

async function finishCanceled(run: Run): Promise<void> {
  await finishWithoutResult(run, 'job.canceled', run.tracker.stage, { status: 'canceled', cancelRequested: true, message: 'Canceled. Nothing was changed.' });
}

/** time between tries to write down how a job ended, when the storage failed (a full disk, for example) */
const TRY_AGAIN_MS = 5000;

async function finishWithoutResult(
  { app, tracker }: Run,
  event: 'job.failed' | 'job.canceled',
  code: string,
  state: { status: 'failed' | 'canceled'; message: string; error?: string; cancelRequested?: true },
): Promise<void> {
  const write = async (): Promise<void> => {
    await dropUnfinished(app, tracker);
    app.repos.jobs.update(tracker.job.id, {
      ...state,
      finishedAt: nowIso(),
      issues: tracker.issues,
      provenance: tracker.provenance,
      progress: null,
      stagesDone: tracker.stagesDone,
      revisionId: tracker.revisionId,
    });
    restoreProjectStatus(app, tracker.projectId);
    track(app, { name: event, projectId: tracker.projectId, durationMs: Date.now() - tracker.startedAt, code });
  };
  /** The project was deleted, or somebody canceled the job in the meantime. */
  const settled = (): boolean => {
    if (!app.repos.db.isOpen) return true;
    const job = app.repos.jobs.get(tracker.projectId, tracker.job.id);
    return !job || job.finishedAt !== null;
  };
  try {
    await write();
  } catch (err) {
    if (attempt(settled) === true) return;
    // Without this the page would show the project as being read until CodeAtlas is started again.
    app.log.error({ jobId: tracker.job.id, code: errorCode(err) }, 'could not write down how a job ended; trying again until it works');
    const again = async (): Promise<void> => {
      if (attempt(settled) === true) return;
      await write().catch(() => later());
    };
    const later = () => void setTimeout(() => void again(), TRY_AGAIN_MS).unref();
    later();
  }
}

/** The answer, or null when the database cannot be read right now. */
function attempt<T>(ask: () => T): T | null {
  try {
    return ask();
  } catch {
    return null;
  }
}

/** A new version that was never completed is removed, so history and numbering stay clean; so are half-written results. */
async function dropUnfinished(app: AppContext, tracker: JobTracker): Promise<void> {
  if (tracker.job.params.type === 'source' && tracker.revisionId) {
    const version = app.repos.projects.getRevision(tracker.projectId, tracker.revisionId);
    if (version && !version.outcome) await app.repos.projects.deleteRevision(tracker.projectId, version.id);
    tracker.revisionId = null;
  }
  await app.repos.projects.dropUnusedPieces();
}

/** project status mirrors the version in use once no job is running ('failed'/'canceled' when it has none) */
export function restoreProjectStatus(app: AppContext, projectId: string): void {
  const project = app.repos.projects.get(projectId);
  if (!project) return;
  const active = project.activeRevisionId ? app.repos.projects.getRevision(projectId, project.activeRevisionId) : null;
  const latest = app.repos.jobs.latestForProject(projectId);
  const withoutVersion = latest && latest.status !== 'ready' && latest.status !== 'partial' ? latest.status : 'failed';
  app.repos.projects.update(projectId, { status: active ? (active.outcome ?? active.status) : withoutVersion }, { touch: false });
}

// ---------------------------------------------------------------------------------------------
// Uploads

/**
 * After a version succeeded: delete the raw upload it was built from and any older payloads of the project. The raw
 * payload is unredacted and has no further use, because reading again uses the stored redacted text and only
 * failed/canceled jobs can be retried. Payloads of other jobs that are still queued or running are kept.
 */
function removeAnalyzedUploads(app: AppContext, projectId: string, jobId: string): void {
  try {
    const keep = app.repos.jobs
      .listForProject(projectId)
      .filter((j) => j.id !== jobId && ACTIVE_STATUSES.includes(j.status))
      .flatMap((j) => uploadOf(j) ?? []);
    pruneProjectUploads(app.opts.dataDir, projectId, keep);
  } catch (err) {
    app.log.warn({ projectId, code: errorCode(err) }, 'could not remove the analyzed upload');
  }
}

/** folder of the upload a job reads (relative to the data folder), if it has one */
export function uploadOf(job: JobRow): string | null {
  return job.params.type === 'source' ? job.params.uploadDir : null;
}

/** does the stored upload this job needs still exist? */
export function uploadAvailable(app: AppContext, job: JobRow): boolean {
  if (job.params.type !== 'source') return true;
  const { kind } = job.params.source;
  if (kind !== 'zip' && kind !== 'folder') return true;
  return uploadExists(app.opts.dataDir, job.params.uploadDir, kind);
}
