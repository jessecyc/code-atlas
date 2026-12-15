/**
 * Analysis job lifecycle (BRD FR-02, FR-17, section 16):
 *   create revision (number = max+1, status importing) -> import snapshot -> analyzeSnapshot (ctx.report
 *   drives job/revision/project status) -> optional AI enrichment -> persist files + gzip bundle + status
 *   in one transaction -> previous active revision becomes stale -> review flags for project mastery.
 * Failure: job 'failed' with message + recovery; the project keeps its previous active revision.
 * Cancel: job 'canceled'; the in-progress revision is removed. Server shutdown: job 'failed' (retryable).
 * Reanalyze: re-runs the pipeline over the revision's stored (redacted) snapshot, replacing its analysis.
 * Uploads: the raw (unredacted) ZIP / folder payload is deleted as soon as a new revision built from it
 * succeeds; after a failure or cancel it is kept so Retry works (see jobs/uploads.ts).
 * Import options carry the project's ignore patterns so ignored / build-output folders are pruned while
 * importing (import/filter.ts) instead of spending the import limits.
 * GitHub: the read-only token in effect (Settings -> GitHub access, else CODEATLAS_GITHUB_TOKEN) is passed to
 * the importer, which sends it to api.github.com only; the repository's visibility is recorded on the project
 * source (ProjectSource.private). GitHub and local-path sources scoped to a sub-folder (ProjectSource.subdir)
 * are imported with that folder as the snapshot root; refresh and retry keep the scope.
 */
import path from 'node:path';
import type {
  AnalysisBundle,
  AnalysisIssue,
  AnalysisStatus,
  JobProgress,
  JobStage,
  Project,
  ProjectSource,
} from '@codeatlas/shared';
import { ANALYSIS_VERSION, APP_VERSION } from '@codeatlas/shared';
import { createEnricher } from '../ai/enrich.js';
import { analyzeSnapshot } from '../analysis/pipeline.js';
import { diffBundles } from '../analysis/query.js';
import { ImportError, importGitHub, importLocalPath, importUploadedFiles, importZip } from '../import/index.js';
import type { ImportOptions, RawFile, RawSnapshot } from '../import/types.js';
import { nextMastery, reviewFlagsForDiff } from '../learning/index.js';
import type { JobParams, JobRow, RevisionRow } from '../db/index.js';
import { ACTIVE_STATUSES, nowIso } from '../db/index.js';
import { errorCode, track } from '../services/telemetry.js';
import type { AppContext } from '../services/types.js';
import { readDemoManifest, resolveDemoVersion } from './demos.js';
import { SHUTDOWN_REASON } from './runner.js';
import { ZIP_FILE, pruneProjectUploads, readFolderUpload, resolveUploadDir, uploadExists, type StoredFolderFile } from './uploads.js';

/** Issue codes recorded on the job right after the import; the same codes from the bundle are not copied again. */
const IMPORT_ISSUE_CODES: ReadonlySet<string> = new Set(['import-warning', 'import-truncated', 'import-warnings-truncated']);

export class JobCanceledError extends Error {
  constructor() {
    super('Canceled');
    this.name = 'JobCanceledError';
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new JobCanceledError();
}

const ABORT_GRACE_MS = 3000;

/** rejects `graceMs` after the signal aborts (never resolves otherwise) */
function abortGrace(signal: AbortSignal, graceMs: number): Promise<never> {
  return new Promise<never>((_, reject) => {
    const fire = () => {
      const t = setTimeout(() => reject(new JobCanceledError()), graceMs);
      t.unref?.();
    };
    if (signal.aborted) fire();
    else signal.addEventListener('abort', fire, { once: true });
  });
}

const STAGE_STATUS: Partial<Record<JobStage, AnalysisStatus>> = {
  queued: 'queued',
  importing: 'importing',
  inventorying: 'inventorying',
  mapping: 'mapping',
  enriching: 'enriching',
};

const MAX_JOB_ISSUES = 200;
const WRITE_INTERVAL_MS = 250;

/** Keeps job state in memory and persists it (stage changes immediately, progress throttled). */
export class JobTracker {
  status: AnalysisStatus;
  stage: JobStage;
  stagesDone: JobStage[];
  progress: JobProgress | null;
  message: string;
  issues: AnalysisIssue[];
  provenance: Record<string, string>;
  revisionId: string | null;
  private stageStartedAt = Date.now();
  private lastWrite = 0;
  private timer: NodeJS.Timeout | null = null;
  /** once the job reached a final state, late reports from a non-cooperative module are ignored */
  private closed = false;
  readonly startedAt = Date.now();

  constructor(
    private readonly app: AppContext,
    readonly job: JobRow,
  ) {
    this.status = job.status;
    this.stage = job.stage;
    this.stagesDone = [...job.stagesDone];
    this.progress = job.progress;
    this.message = job.message;
    this.issues = [...job.issues];
    this.provenance = { ...job.provenance };
    this.revisionId = job.revisionId;
  }

  get projectId(): string {
    return this.job.projectId;
  }

  report(stage: JobStage, message: string, progress?: JobProgress | null): void {
    if (this.closed) return;
    if (stage !== this.stage) {
      const prev = this.stage;
      track(this.app, { name: 'job.stage', projectId: this.projectId, durationMs: Date.now() - this.stageStartedAt, code: prev });
      if (!this.stagesDone.includes(prev)) this.stagesDone.push(prev);
      this.stage = stage;
      this.stageStartedAt = Date.now();
      this.status = STAGE_STATUS[stage] ?? this.status;
      this.message = message;
      this.progress = progress ?? null;
      this.flush();
      this.syncProjectStatus();
      return;
    }
    this.message = message || this.message;
    if (progress !== undefined) this.progress = progress;
    this.scheduleWrite();
  }

  issue(i: Omit<AnalysisIssue, 'id'> & { id?: string }): void {
    if (this.issues.length >= MAX_JOB_ISSUES) return;
    this.issues.push({ id: i.id ?? `job-issue-${this.issues.length + 1}`, ...i } as AnalysisIssue);
  }

  setProvenance(p: Record<string, string>): void {
    Object.assign(this.provenance, p);
  }

  private scheduleWrite(): void {
    const since = Date.now() - this.lastWrite;
    if (since >= WRITE_INTERVAL_MS) {
      this.flush();
      return;
    }
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, WRITE_INTERVAL_MS - since);
    this.timer.unref?.();
  }

  flush(): void {
    if (this.closed) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.lastWrite = Date.now();
    try {
      this.app.repos.jobs.update(this.job.id, {
        status: this.status,
        stage: this.stage,
        stagesDone: this.stagesDone,
        progress: this.progress,
        message: this.message,
        issues: this.issues,
        provenance: this.provenance,
        revisionId: this.revisionId,
      });
    } catch {
      /* project may have been deleted mid-run */
    }
  }

  private syncProjectStatus(): void {
    try {
      this.app.repos.projects.update(this.projectId, { status: this.status }, { touch: false });
      if (this.revisionId && this.job.params.type === 'source') {
        this.app.repos.projects.updateRevision(this.projectId, this.revisionId, { status: this.status });
      }
    } catch {
      /* ignore */
    }
  }

  /** record the duration of the current (last) stage */
  closeStage(): void {
    track(this.app, { name: 'job.stage', projectId: this.projectId, durationMs: Date.now() - this.stageStartedAt, code: this.stage });
  }

  /** final state reached: stop timers and ignore any later progress reports */
  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.closed = true;
  }
}

// ---------------------------------------------------------------------------------------------

/** Executor registered with the JobRunner. Never throws. */
export function createJobExecutor(app: AppContext) {
  return (jobId: string, signal: AbortSignal) => runJob(app, jobId, signal);
}

export async function runJob(app: AppContext, jobId: string, signal: AbortSignal): Promise<void> {
  const job = app.repos.jobs.getById(jobId);
  if (!job || job.status !== 'queued') return;
  const project = app.repos.projects.get(job.projectId);
  if (!project) return;
  const tracker = new JobTracker(app, job);
  try {
    throwIfAborted(signal);
    const work =
      job.params.type === 'reanalyze'
        ? runReanalyze(app, project, job.params, tracker, signal)
        : runSourceImport(app, project, job.params, tracker, signal);
    work.catch(() => {}); // a non-cooperative module may settle after we gave up waiting
    // after cancel/shutdown, wait briefly for the modules to honour the signal, then free the queue anyway
    // (results are never persisted once the signal is aborted: every persistence step checks it first)
    await Promise.race([work, abortGrace(signal, ABORT_GRACE_MS)]);
    track(app, { name: 'job.completed', projectId: project.id, durationMs: Date.now() - tracker.startedAt, code: tracker.status });
  } catch (err) {
    tracker.close();
    if (signal.aborted && signal.reason === SHUTDOWN_REASON) {
      finishFailed(app, tracker, {
        code: 'interrupted',
        message: 'Server stopped during analysis — retry.',
        recovery: 'Use Retry to run this analysis again.',
      });
    } else if (signal.aborted || err instanceof JobCanceledError) {
      finishCanceled(app, tracker);
    } else {
      finishFailed(app, tracker, describeFailure(err));
      app.log.warn({ jobId, code: errorCode(err) }, 'analysis job failed');
    }
  }
}

function describeFailure(err: unknown): { code: string; message: string; recovery: string } {
  if (err instanceof ImportError) {
    return {
      code: err.code || 'import_failed',
      message: err.message,
      recovery: err.recovery || 'Check the source and try again.',
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  return {
    code: 'analysis_failed',
    message: `Analysis failed: ${msg}`.slice(0, 500),
    recovery:
      'Retry the job. If it fails again, add ignore patterns for unusual or generated files, or report the problem with the job id. Your previous analysis (if any) is still available.',
  };
}

function finishFailed(app: AppContext, tracker: JobTracker, f: { code: string; message: string; recovery: string }): void {
  try {
    tracker.issue({ severity: 'error', stage: tracker.stage, code: f.code, message: f.message, recovery: f.recovery });
    cleanupInProgressRevision(app, tracker);
    app.repos.jobs.update(tracker.job.id, {
      status: 'failed',
      finishedAt: nowIso(),
      error: f.message,
      message: f.message,
      issues: tracker.issues,
      provenance: tracker.provenance,
      progress: null,
      stagesDone: tracker.stagesDone,
      revisionId: tracker.job.params.type === 'reanalyze' ? tracker.revisionId : null,
    });
    restoreProjectStatus(app, tracker.projectId);
    track(app, { name: 'job.failed', projectId: tracker.projectId, durationMs: Date.now() - tracker.startedAt, code: f.code });
  } catch {
    /* project deleted while running */
  }
}

function finishCanceled(app: AppContext, tracker: JobTracker): void {
  try {
    cleanupInProgressRevision(app, tracker);
    app.repos.jobs.update(tracker.job.id, {
      status: 'canceled',
      finishedAt: nowIso(),
      message: 'Canceled. Your previous analysis (if any) is unchanged.',
      cancelRequested: true,
      issues: tracker.issues,
      progress: null,
      stagesDone: tracker.stagesDone,
      revisionId: tracker.job.params.type === 'reanalyze' ? tracker.revisionId : null,
    });
    restoreProjectStatus(app, tracker.projectId);
    track(app, { name: 'job.canceled', projectId: tracker.projectId, durationMs: Date.now() - tracker.startedAt, code: tracker.stage });
  } catch {
    /* project deleted while running */
  }
}

/** a source job's revision that never completed is removed so history and numbering stay clean */
function cleanupInProgressRevision(app: AppContext, tracker: JobTracker): void {
  if (tracker.job.params.type !== 'source' || !tracker.revisionId) return;
  const rev = app.repos.projects.getRevision(tracker.projectId, tracker.revisionId);
  if (rev && !rev.outcome) {
    app.repos.projects.deleteRevisionRow(tracker.projectId, rev.id);
    app.repos.jobs.clearRevision(tracker.projectId, rev.id);
  }
  tracker.revisionId = null;
}

/** project status mirrors its active revision once no job is running ('failed'/'canceled' when it has none) */
export function restoreProjectStatus(app: AppContext, projectId: string): void {
  const project = app.repos.projects.get(projectId);
  if (!project) return;
  let status: AnalysisStatus = 'failed';
  const active = project.activeRevisionId ? app.repos.projects.getRevision(projectId, project.activeRevisionId) : null;
  if (active) status = active.outcome ?? active.status;
  else {
    const latest = app.repos.jobs.latestForProject(projectId);
    if (latest && (latest.status === 'canceled' || latest.status === 'failed')) status = latest.status;
    else if (latest && (latest.status === 'queued' || latest.status === 'importing' || latest.status === 'inventorying' || latest.status === 'mapping' || latest.status === 'enriching'))
      status = latest.status;
  }
  app.repos.projects.update(projectId, { status }, { touch: false });
}

// ---------------------------------------------------------------------------------------------
// Source import (import / refresh / retry)

function provisionalLabel(source: ProjectSource): string {
  switch (source.kind) {
    case 'github':
      return source.ref ? `${source.ref}` : 'default branch';
    case 'zip':
      return source.fileName ? `Upload: ${source.fileName}` : 'ZIP upload';
    case 'folder':
      return 'Folder upload';
    case 'local-path':
      return 'Local folder snapshot';
    case 'demo':
      return source.ref ? `Demo ${source.ref}` : 'Demo';
  }
}

async function importSnapshot(
  app: AppContext,
  params: Extract<JobParams, { type: 'source' }>,
  tracker: JobTracker,
  signal: AbortSignal,
  ignorePatterns: string[],
): Promise<{ snapshot: RawSnapshot; label: string | null }> {
  const opts: ImportOptions = {
    limits: app.opts.limits,
    signal,
    // applied while importing (with .gitignore / .codeatlasignore and the build-output defaults), so
    // ignored folders are pruned before they are read or counted against the import limits
    ignorePatterns,
  };
  const src = params.source;
  switch (src.kind) {
    case 'github': {
      if (!src.url) throw new ImportError('invalid_source', 'The project has no GitHub URL recorded.', 'Import the repository again.');
      tracker.report('importing', `Downloading ${src.url}${src.ref ? ` @ ${src.ref}` : ''}${src.subdir ? ` (folder ${src.subdir})` : ''}…`);
      // the read-only token (Settings -> GitHub access, else CODEATLAS_GITHUB_TOKEN) goes to api.github.com only
      const githubToken = app.settings.githubCredential().token ?? undefined;
      return { snapshot: await importGitHub(src.url, src.ref, { ...opts, githubToken, subdir: src.subdir ?? null }), label: null };
    }
    case 'zip': {
      const dir = params.uploadDir ? resolveUploadDir(app.opts.dataDir, params.uploadDir) : null;
      if (!dir) throw uploadMissing();
      tracker.report('importing', 'Reading the uploaded ZIP archive…');
      try {
        return { snapshot: await importZip(path.join(dir, ZIP_FILE), opts), label: null };
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') throw uploadMissing();
        throw err;
      }
    }
    case 'folder': {
      const dir = params.uploadDir ? resolveUploadDir(app.opts.dataDir, params.uploadDir) : null;
      if (!dir) throw uploadMissing();
      tracker.report('importing', 'Reading the uploaded folder…');
      let files: StoredFolderFile[];
      try {
        files = await readFolderUpload(dir);
      } catch {
        throw uploadMissing();
      }
      return { snapshot: await importUploadedFiles(files, opts), label: null };
    }
    case 'local-path': {
      if (!app.opts.allowLocalPathImport) {
        throw new ImportError(
          'local_path_disabled',
          'Importing from a server-side folder path is disabled.',
          app.opts.localPathDisabledReason ?? 'Upload the folder or a ZIP archive instead.',
          403,
        );
      }
      if (!src.localPath) throw new ImportError('invalid_source', 'No folder path recorded for this project.', 'Import the folder again.');
      tracker.report('importing', `Reading the local folder${src.subdir ? ` (sub-folder ${src.subdir})` : ''} (read-only)…`);
      return { snapshot: await importLocalPath(src.localPath, { ...opts, subdir: src.subdir ?? null }), label: null };
    }
    case 'demo': {
      const manifest = src.demoId ? readDemoManifest(app.opts.demoDir, src.demoId) : null;
      if (!manifest) throw new ImportError('demo_not_found', `Demo "${src.demoId ?? ''}" is not available.`, 'Choose a demo from the library.', 404);
      const version = resolveDemoVersion(app.opts.demoDir, manifest, src.ref);
      if (!version) {
        throw new ImportError(
          'demo_version_not_found',
          `Demo "${manifest.id}" has no version "${src.ref ?? ''}".`,
          `Available versions: ${manifest.versions.map((v) => v.ref).join(', ')}.`,
          404,
        );
      }
      tracker.report('importing', `Loading demo "${manifest.name}" (${version.label})…`);
      const snapshot = await importLocalPath(version.dir, opts);
      return {
        snapshot: { ...snapshot, rootName: manifest.id, resolvedRef: version.ref, sourceLinkBase: null },
        label: !version.label || version.label === version.ref ? version.ref : version.label.startsWith(version.ref) ? version.label : `${version.ref} — ${version.label}`,
      };
    }
  }
}

function uploadMissing(): ImportError {
  return new ImportError(
    'upload_missing',
    'The uploaded files for this analysis are no longer available.',
    'Upload the ZIP archive or folder again (Refresh with a new upload).',
    409,
  );
}

function finalLabel(source: ProjectSource, snapshot: RawSnapshot, demoLabel: string | null): string {
  if (demoLabel) return demoLabel;
  const sha = snapshot.commitSha ? snapshot.commitSha.slice(0, 7) : null;
  if (source.kind === 'github') {
    const ref = snapshot.resolvedRef ?? source.ref ?? 'default branch';
    return sha ? `${ref} @ ${sha}` : ref;
  }
  return provisionalLabel(source);
}

async function runSourceImport(
  app: AppContext,
  project: Project,
  params: Extract<JobParams, { type: 'source' }>,
  tracker: JobTracker,
  signal: AbortSignal,
): Promise<void> {
  tracker.report('importing', 'Preparing import…');
  const revision = app.repos.projects.createRevision({
    projectId: project.id,
    label: provisionalLabel(params.source),
    ref: params.source.ref ?? null,
    status: 'importing',
  });
  tracker.revisionId = revision.id;
  tracker.flush();

  const ignorePatterns = app.repos.projects.get(project.id)?.ignorePatterns ?? project.ignorePatterns ?? [];
  const { snapshot, label } = await importSnapshot(app, params, tracker, signal, ignorePatterns);
  throwIfAborted(signal);
  // recorded once here (the bundle carries the same codes; they are not copied again below)
  for (const w of snapshot.warnings ?? []) {
    tracker.issue({ severity: 'warning', stage: 'importing', code: 'import-warning', message: String(w).slice(0, 500) });
  }
  if (snapshot.truncated) {
    const upload = params.source.kind === 'zip' || params.source.kind === 'folder';
    tracker.issue({
      severity: 'warning',
      stage: 'importing',
      code: 'import-truncated',
      message: 'The import stopped at a size, file-count or entry limit; the analysis covers only part of the repository.',
      recovery:
        'Ignore patterns (project settings, .gitignore or .codeatlasignore) and build-output folders are skipped before the limits apply: ' +
        'add patterns for large or irrelevant folders, or raise CODEATLAS_MAX_FILES / CODEATLAS_MAX_TOTAL_BYTES / CODEATLAS_MAX_ARCHIVE_ENTRIES ' +
        '(in .env; a number, a size such as 4GB, or "unlimited"; very large repositories need correspondingly more memory) and restart CodeAtlas, then ' +
        (upload ? 'refresh with a new upload (or upload only the relevant folder).' : 'refresh.'),
    });
  }
  const updated = app.repos.projects.updateRevision(project.id, revision.id, {
    commitSha: snapshot.commitSha ?? null,
    ref: snapshot.resolvedRef ?? params.source.ref ?? null,
    sourceLinkBase: snapshot.sourceLinkBase ?? null,
    label: finalLabel(params.source, snapshot, label),
  });
  if (!updated) throw new JobCanceledError();

  const source: ProjectSource = { ...params.source };
  if (source.kind === 'demo' && snapshot.resolvedRef) source.ref = snapshot.resolvedRef;
  if (source.kind === 'github') {
    // visibility as seen by this import (a token-less download proves the repository is public)
    if (typeof snapshot.private === 'boolean') source.private = snapshot.private;
    // a folder named by a /tree/ or /blob/ link that was resolved during the import
    if (!source.subdir && snapshot.subdir) source.subdir = snapshot.subdir;
  }
  await analyzeAndPersist(app, {
    project,
    revision: updated,
    snapshot,
    tracker,
    signal,
    mode: 'new-revision',
    source,
  });
}

// ---------------------------------------------------------------------------------------------
// Reanalysis of a stored revision

async function runReanalyze(
  app: AppContext,
  project: Project,
  params: Extract<JobParams, { type: 'reanalyze' }>,
  tracker: JobTracker,
  signal: AbortSignal,
): Promise<void> {
  const revision = app.repos.projects.getRevision(project.id, params.revisionId);
  const old = revision ? app.repos.projects.loadAnalysis(project.id, revision.id) : null;
  if (!revision || !old) {
    throw new ImportError('revision_not_found', 'The revision to reanalyze no longer exists.', 'Choose another revision or refresh the project.', 404);
  }
  tracker.revisionId = revision.id;
  tracker.report('importing', `Loading the stored snapshot of revision ${revision.number}…`);
  const contents = app.repos.projects.allFileContents(project.id, revision.id);
  const seen = new Set<string>();
  const files: RawFile[] = [];
  for (const f of old.inventory) {
    seen.add(f.path);
    const c = contents.get(f.path);
    if (c !== undefined) files.push({ path: f.path, size: Buffer.byteLength(c, 'utf8'), content: Buffer.from(c, 'utf8') });
    else files.push({ path: f.path, size: f.size, content: null, skipReason: f.reason || f.status || 'content-not-stored' });
  }
  for (const [p, c] of contents) {
    if (!seen.has(p)) files.push({ path: p, size: Buffer.byteLength(c, 'utf8'), content: Buffer.from(c, 'utf8') });
  }
  const snapshot: RawSnapshot = {
    files,
    rootName: project.name,
    commitSha: revision.commitSha,
    resolvedRef: revision.ref,
    sourceLinkBase: revision.sourceLinkBase,
    warnings: [],
    truncated: Boolean(old.coverage?.limits?.truncated),
  };
  tracker.issue({
    severity: 'info',
    stage: 'importing',
    code: 'reanalyze-stored-snapshot',
    message:
      params.scope.type === 'all'
        ? 'Reanalysis re-ran the full pipeline over the stored (redacted) snapshot of this revision.'
        : `Requested scope: ${params.scope.type}. The full revision was re-analyzed from its stored (redacted) snapshot so all views stay consistent.`,
  });
  await analyzeAndPersist(app, { project, revision, snapshot, tracker, signal, mode: 'reanalyze', oldBundle: old });
}

// ---------------------------------------------------------------------------------------------
// Shared: analyze + persist

interface PersistInput {
  project: Project;
  revision: RevisionRow;
  snapshot: RawSnapshot;
  tracker: JobTracker;
  signal: AbortSignal;
  mode: 'new-revision' | 'reanalyze';
  source?: ProjectSource;
  oldBundle?: AnalysisBundle;
}

/** 'partial' when coverage shows errors, truncation, partial flows or unmapped significant entry points */
export function computeOutcome(bundle: AnalysisBundle, snapshotTruncated: boolean): 'ready' | 'partial' {
  const c = bundle.coverage;
  const partial =
    snapshotTruncated ||
    (c?.errorFiles ?? 0) > 0 ||
    Boolean(c?.limits?.truncated) ||
    (c?.partialFlows ?? 0) > 0 ||
    (bundle.entryPoints ?? []).some((e) => e.significant && !e.flowId);
  return partial ? 'partial' : 'ready';
}

async function analyzeAndPersist(app: AppContext, input: PersistInput): Promise<void> {
  const { tracker, signal, revision } = input;
  const projectId = input.project.id;
  const fresh = app.repos.projects.get(projectId);
  if (!fresh) throw new JobCanceledError();

  const ai = app.settings.aiForProject(fresh);
  const stored = app.settings.stored();
  let enrich: ((b: AnalysisBundle, c: Map<string, string>) => Promise<void>) | undefined;
  if (ai.client) {
    try {
      enrich = createEnricher(ai.client, { projectId, maxCalls: stored.ai.maxCallsPerAnalysis, signal });
    } catch {
      enrich = undefined;
      tracker.issue({ severity: 'info', stage: 'enriching', code: 'ai-enrichment-unavailable', message: 'AI enrichment is not available in this build; the analysis is deterministic only.' });
    }
  }
  tracker.setProvenance({
    analysisVersion: ANALYSIS_VERSION,
    appVersion: APP_VERSION,
    ai: enrich ? `enrichment enabled (${ai.model}), max ${stored.ai.maxCallsPerAnalysis} calls` : `offline: ${ai.code ?? 'disabled'}`,
    aiModel: enrich ? ai.model : 'none',
    mode: input.mode,
  });

  const result = await analyzeSnapshot(input.snapshot, {
    revisionId: revision.id,
    projectName: fresh.name,
    ignorePatterns: fresh.ignorePatterns,
    signal,
    report: (stage, message, progress) => {
      tracker.report(stage, message, progress);
    },
    enrich,
  });
  throwIfAborted(signal);
  tracker.report('finalizing', 'Saving analysis results…', null);

  const bundle = result.bundle;
  bundle.revisionId = revision.id;
  const isNew = input.mode === 'new-revision';
  if (input.mode === 'reanalyze' && input.oldBundle) {
    // identity of unchanged files is the original snapshot hash (stored copies are redacted)
    const oldSha = new Map(input.oldBundle.inventory.map((f) => [f.path, f.sha]));
    for (const f of bundle.inventory) {
      const s = oldSha.get(f.path);
      if (s) f.sha = s;
    }
  }
  for (const [lang, parser] of Object.entries(bundle.coverage?.parsers ?? {})) {
    tracker.setProvenance({ [`parser.${lang}`]: String(parser) });
  }
  for (const issue of bundle.issues ?? []) {
    if (issue.severity === 'info') continue;
    // import warnings/truncation were recorded on the job when the import finished (source jobs);
    // reanalysis has no import step, so its bundle copies are kept
    if (isNew && IMPORT_ISSUE_CODES.has(issue.code)) continue;
    tracker.issue({ ...issue, id: issue.id || undefined });
  }

  const outcome = computeOutcome(bundle, input.snapshot.truncated);
  const conceptIds = [...new Set((bundle.conceptInstances ?? []).map((c) => c.conceptId))];
  const stack = (bundle.overview?.stack ?? []).slice(0, 10);
  const prevActiveId = fresh.activeRevisionId;
  const becomesActive = isNew || revision.isActive;

  // review flags for project-specific mastery (general concepts keep their state)
  let masteryUpdates: ReturnType<typeof nextMastery>[] = [];
  let unchangedNote = '';
  if (isNew && prevActiveId && prevActiveId !== revision.id) {
    const prevRev = app.repos.projects.getRevision(projectId, prevActiveId);
    if (prevRev && prevRev.fingerprint && prevRev.fingerprint === result.fingerprint) {
      unchangedNote = ` No source changes detected since revision ${prevRev.number}.`;
    }
    const prev = app.bundles.get(projectId, prevActiveId);
    if (prev) {
      try {
        const diff = diffBundles(prev.bundle, bundle, projectId);
        const mastery = app.repos.learning.masteryForProject(projectId);
        const flags = reviewFlagsForDiff(diff, mastery, { from: prev.bundle, to: bundle });
        for (const f of flags) {
          const rec = mastery.find((m) => m.subjectId === f.subjectId);
          if (!rec || rec.projectId === null) continue;
          masteryUpdates.push(nextMastery(rec, rec.subjectId, projectId, { type: 'revision-changed', reason: f.reason }, revision.id));
        }
      } catch {
        masteryUpdates = [];
        tracker.issue({
          severity: 'info',
          stage: 'finalizing',
          code: 'review-flags-unavailable',
          message: 'Could not compare with the previous revision to flag affected learning progress.',
        });
      }
    }
  }

  const cov = bundle.coverage;
  const summary =
    `${outcome === 'ready' ? 'Analysis complete' : 'Analysis complete with gaps (see Coverage)'}: ` +
    `${cov?.totalFiles ?? bundle.inventory.length} files inventoried, ${cov?.analyzedFiles ?? 0} analyzed, ` +
    `${bundle.flows?.length ?? 0} flows, ${bundle.entryPoints?.length ?? 0} entry points.` +
    unchangedNote +
    (masteryUpdates.length ? ` ${masteryUpdates.length} learning item(s) flagged for review.` : '');

  const finishedAt = nowIso();
  if (!tracker.stagesDone.includes('finalizing')) tracker.stagesDone.push('finalizing');
  app.repos.db.tx(() => {
    const { projects, jobs, learning, workspace } = app.repos;
    projects.saveFiles(projectId, revision.id, result.contents);
    projects.saveAnalysis(projectId, revision.id, bundle);
    projects.updateRevision(projectId, revision.id, {
      status: becomesActive ? outcome : 'stale',
      outcome,
      fingerprint: isNew ? result.fingerprint : undefined,
      fileCount: bundle.inventory.length,
      conceptIds,
      analysisVersion: bundle.analysisVersion || ANALYSIS_VERSION,
    });
    if (input.mode === 'reanalyze') workspace.clearCacheForRevision(projectId, revision.id);
    if (becomesActive) {
      projects.setActiveRevision(projectId, revision.id);
      projects.update(projectId, {
        activeRevisionId: revision.id,
        status: outcome,
        stackSummary: stack,
        source: input.source,
      });
    }
    for (const m of masteryUpdates) learning.saveMastery(m);
    jobs.update(tracker.job.id, {
      status: outcome,
      stage: 'finalizing',
      stagesDone: tracker.stagesDone,
      progress: null,
      message: summary,
      finishedAt,
      error: null,
      issues: tracker.issues,
      provenance: tracker.provenance,
      revisionId: revision.id,
    });
  });
  tracker.status = outcome;
  tracker.close();
  if (!becomesActive) restoreProjectStatus(app, projectId);
  app.bundles.invalidate(projectId, revision.id);
  app.bundles.put(projectId, revision.id, bundle);
  if (isNew) removeAnalyzedUploads(app, projectId, tracker.job.id);
  tracker.closeStage();
}

/**
 * After a new revision succeeded (ready or partial): delete the raw upload it was built from and any
 * older payloads of the project. The raw payload is unredacted and has no further use — reanalysis
 * reads the stored redacted snapshot and only failed/canceled jobs can be retried. Payloads of other
 * jobs that are still queued or running are kept.
 */
function removeAnalyzedUploads(app: AppContext, projectId: string, jobId: string): void {
  try {
    const keep = app.repos.jobs
      .listForProject(projectId)
      .filter((j) => j.id !== jobId && ACTIVE_STATUSES.includes(j.status) && j.params.type === 'source' && j.params.uploadDir)
      .map((j) => (j.params.type === 'source' ? j.params.uploadDir ?? '' : ''))
      .filter(Boolean);
    pruneProjectUploads(app.opts.dataDir, projectId, keep);
  } catch (err) {
    app.log.warn({ projectId, code: errorCode(err) }, 'could not remove the analyzed upload');
  }
}

/** job-level helper for routes: does this job's stored upload still exist? */
export function uploadAvailable(app: AppContext, job: JobRow): boolean {
  if (job.params.type !== 'source') return true;
  const kind = job.params.source.kind;
  if (kind !== 'zip' && kind !== 'folder') return true;
  return uploadExists(app.opts.dataDir, job.params.uploadDir, kind);
}
