/** Job creation, cancel, retry and start-up recovery (used by routes and index.ts). */
import type { AnalysisIssue, AnalysisJob, Project, ProjectSource, ReanalyzeRequest } from '@codeatlas/shared';
import { ACTIVE_STATUSES, nowIso, publicJob, type JobRow } from '../db/index.js';
import { ApiHttpError } from '../routes/errors.js';
import { track } from '../services/telemetry.js';
import type { AppContext } from '../services/types.js';
import { restoreProjectStatus, uploadAvailable, uploadOf } from './analyze.js';
import { removeUnusedUploads } from './uploads.js';

const WAITING = 'Waiting to start';

/** The job as the pages see it. A job that waits for another project says so. */
export function jobView(app: AppContext, job: JobRow): AnalysisJob {
  const view = publicJob(job);
  if (job.status !== 'queued') return view;
  const runningId = app.runner.runningProjectId();
  const running = runningId && runningId !== job.projectId ? app.repos.projects.get(runningId) : null;
  return running ? { ...view, message: `Waiting for "${running.name}" to finish` } : view;
}

interface SourceJobOptions {
  refresh: boolean;
  uploadDir?: string | null;
  jobId?: string;
  retryOf?: string | null;
}

export function createSourceJob(app: AppContext, project: Project, source: ProjectSource, opts: SourceJobOptions): JobRow {
  const job = app.repos.db.tx(() => addSourceJob(app, project.id, source, opts));
  app.runner.enqueue(job.id, project.id);
  return job;
}

/** A new project together with the job that reads it: there is never one without the other. */
export function createProject(app: AppContext, input: Omit<Parameters<AppContext['repos']['projects']['create']>[0], 'status'>, opts: { jobId: string; uploadDir?: string }): { project: Project; job: JobRow } {
  const made = app.repos.db.tx(() => {
    const { id } = app.repos.projects.create({ ...input, status: 'queued' });
    const job = addSourceJob(app, id, input.source, { refresh: false, ...opts });
    return { project: app.repos.projects.get(id)!, job };
  });
  app.runner.enqueue(made.job.id, made.project.id);
  return made;
}

function addSourceJob(app: AppContext, projectId: string, source: ProjectSource, opts: SourceJobOptions): JobRow {
  const job = app.repos.jobs.create({
    id: opts.jobId,
    projectId,
    kind: opts.refresh ? 'refresh' : 'import',
    params: { type: 'source', source, uploadDir: opts.uploadDir ?? null, refresh: opts.refresh },
    message: WAITING,
    retryOf: opts.retryOf ?? null,
  });
  app.repos.projects.update(projectId, { latestJobId: job.id, status: 'queued' });
  return job;
}

export function createReanalyzeJob(app: AppContext, project: Project, revisionId: string, scope: ReanalyzeRequest['scope'], retryOf: string | null = null): JobRow {
  const job = app.repos.db.tx(() => {
    const j = app.repos.jobs.create({
      projectId: project.id,
      kind: 'reanalyze',
      params: { type: 'reanalyze', revisionId, scope },
      message: WAITING,
      revisionId,
      retryOf,
    });
    app.repos.projects.update(project.id, { latestJobId: j.id, status: 'queued' });
    return j;
  });
  app.runner.enqueue(job.id, project.id);
  return job;
}

/** Cancel a queued or running job. Finished jobs are returned unchanged (cancel is idempotent for canceled jobs). */
export function cancelJob(app: AppContext, project: Project, job: JobRow): JobRow {
  if (job.status === 'canceled') return job;
  if (!ACTIVE_STATUSES.includes(job.status)) {
    throw new ApiHttpError(409, 'job_finished', 'This is finished already, so there is nothing to cancel.');
  }
  const r = app.runner.cancel(job.id);
  if (r === 'signalled') {
    app.repos.jobs.update(job.id, { cancelRequested: true, message: 'Stopping' });
  } else {
    // dequeued, or orphaned (not known to the runner): record the final state directly
    app.repos.jobs.update(job.id, {
      status: 'canceled',
      cancelRequested: true,
      finishedAt: nowIso(),
      message: 'Canceled. Nothing was changed.',
      progress: null,
    });
    restoreProjectStatus(app, project.id);
  }
  return app.repos.jobs.get(project.id, job.id)!;
}

export function retryJob(app: AppContext, project: Project, job: JobRow): JobRow {
  if (job.status !== 'failed' && job.status !== 'canceled') {
    throw new ApiHttpError(409, 'job_not_retryable', 'Only something that failed or was canceled can be tried again.', 'Wait until it has finished, or update the project.');
  }
  if (!uploadAvailable(app, job)) {
    throw new ApiHttpError(409, 'upload_missing', 'The uploaded files are no longer there.', 'Choose "Update" and upload the ZIP file or folder again.');
  }
  track(app, { name: 'job.retry', projectId: project.id, code: job.issues.at(-1)?.code ?? job.status });
  if (job.params.type === 'reanalyze') {
    if (!app.repos.projects.getRevision(project.id, job.params.revisionId)) {
      throw new ApiHttpError(409, 'revision_missing', 'This version was deleted.', 'Choose another version to read again.');
    }
    return createReanalyzeJob(app, project, job.params.revisionId, job.params.scope, job.id);
  }
  return createSourceJob(app, project, job.params.source, {
    refresh: job.params.refresh,
    uploadDir: job.params.uploadDir,
    retryOf: job.id,
  });
}

/** On start-up: finish what an earlier run of CodeAtlas left open. Returns the number of interrupted jobs. */
export async function cleanUpAfterRestart(app: AppContext): Promise<number> {
  const interrupted = recoverInterruptedJobs(app);
  await app.repos.projects.dropUnusedPieces();
  // an upload that was cut off belongs to no job; the files of a failed or canceled job are needed to try again
  const retryable = app.repos.db.all<{ id: string }>("SELECT id FROM jobs WHERE status IN ('failed', 'canceled')");
  removeUnusedUploads(app.opts.dataDir, retryable.flatMap(({ id }) => uploadOf(app.repos.jobs.getById(id)!) ?? []));
  return interrupted;
}

/**
 * Jobs left queued/running by a previous process are marked failed with a retry hint, their unfinished versions are
 * removed, and project statuses are restored.
 */
function recoverInterruptedJobs(app: AppContext): number {
  const stale = app.repos.jobs.listActive();
  const projectIds = new Set<string>();
  for (const job of stale) {
    const message = `CodeAtlas was closed ${job.status === 'queued' ? 'before this project was read' : 'while this project was being read'}.`;
    const issue: AnalysisIssue = {
      id: `job-issue-${job.issues.length + 1}`,
      severity: 'error',
      stage: job.stage,
      code: 'interrupted',
      message,
      recovery: 'Choose "Try again" to read it.',
    };
    app.repos.jobs.update(job.id, {
      status: 'failed',
      finishedAt: nowIso(),
      error: message,
      message,
      issues: [...job.issues, issue],
      progress: null,
      revisionId: job.params.type === 'source' ? null : job.revisionId,
    });
    projectIds.add(job.projectId);
  }
  // versions that were never finished
  app.repos.db.run('DELETE FROM revisions WHERE outcome IS NULL');
  for (const pid of projectIds) restoreProjectStatus(app, pid);
  return stale.length;
}
