/** Job creation, cancel, retry and start-up recovery (used by routes and index.ts). */
import type { AnalysisIssue, Project, ProjectSource, ReanalyzeRequest } from '@codeatlas/shared';
import { ACTIVE_STATUSES, nowIso, type JobRow } from '../db/index.js';
import { ApiHttpError } from '../routes/errors.js';
import { track } from '../services/telemetry.js';
import type { AppContext } from '../services/types.js';
import { restoreProjectStatus, uploadAvailable } from './analyze.js';

export function createSourceJob(
  app: AppContext,
  project: Project,
  source: ProjectSource,
  opts: { refresh: boolean; uploadDir?: string | null; jobId?: string; retryOf?: string | null },
): JobRow {
  const job = app.repos.db.tx(() => {
    const j = app.repos.jobs.create({
      id: opts.jobId,
      projectId: project.id,
      kind: opts.refresh ? 'refresh' : 'import',
      params: { type: 'source', source, uploadDir: opts.uploadDir ?? null, refresh: opts.refresh },
      message: 'Waiting to start…',
      retryOf: opts.retryOf ?? null,
    });
    app.repos.projects.update(project.id, { latestJobId: j.id, status: 'queued' });
    return j;
  });
  app.runner.enqueue(job.id, project.id);
  return job;
}

export function createReanalyzeJob(app: AppContext, project: Project, revisionId: string, scope: ReanalyzeRequest['scope'], retryOf: string | null = null): JobRow {
  const job = app.repos.db.tx(() => {
    const j = app.repos.jobs.create({
      projectId: project.id,
      kind: 'reanalyze',
      params: { type: 'reanalyze', revisionId, scope },
      message: 'Waiting to start…',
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
    throw new ApiHttpError(409, 'job_finished', `This job already finished with status "${job.status}".`, 'Nothing to cancel. Use Retry or Refresh to run a new analysis.');
  }
  const r = app.runner.cancel(job.id);
  if (r === 'signalled') {
    app.repos.jobs.update(job.id, { cancelRequested: true, message: 'Cancel requested — stopping…' });
  } else {
    // dequeued, or orphaned (not known to the runner): record the final state directly
    app.repos.jobs.update(job.id, {
      status: 'canceled',
      cancelRequested: true,
      finishedAt: nowIso(),
      message: 'Canceled before analysis started. Your previous analysis (if any) is unchanged.',
      progress: null,
    });
    restoreProjectStatus(app, project.id);
  }
  return app.repos.jobs.get(project.id, job.id)!;
}

export function retryJob(app: AppContext, project: Project, job: JobRow): JobRow {
  if (job.status !== 'failed' && job.status !== 'canceled') {
    throw new ApiHttpError(409, 'job_not_retryable', `Only failed or canceled jobs can be retried (this job is "${job.status}").`, 'Wait for the job to finish, or use Refresh to analyze again.');
  }
  if (!uploadAvailable(app, job)) {
    throw new ApiHttpError(409, 'upload_missing', 'The uploaded files for this job are no longer stored.', 'Use Refresh and upload the ZIP archive or folder again.');
  }
  track(app, { name: 'job.retry', projectId: project.id, code: job.issues.at(-1)?.code ?? job.status });
  if (job.params.type === 'reanalyze') {
    if (!app.repos.projects.getRevision(project.id, job.params.revisionId)) {
      throw new ApiHttpError(409, 'revision_missing', 'The revision this job reanalyzed was deleted.', 'Reanalyze another revision.');
    }
    return createReanalyzeJob(app, project, job.params.revisionId, job.params.scope, job.id);
  }
  return createSourceJob(app, project, job.params.source, {
    refresh: job.params.refresh,
    uploadDir: job.params.uploadDir,
    retryOf: job.id,
  });
}

/**
 * On start-up: jobs left queued/running by a previous process are marked failed with a retry hint,
 * their unfinished revisions are removed, and project statuses are restored.
 */
export function recoverInterruptedJobs(app: AppContext): number {
  const stale = app.repos.jobs.listActive();
  const projectIds = new Set<string>();
  for (const job of stale) {
    const message =
      job.status === 'queued' ? 'Server restarted before this analysis started — retry.' : 'Server restarted during analysis — retry.';
    const issue: AnalysisIssue = {
      id: `job-issue-${job.issues.length + 1}`,
      severity: 'error',
      stage: job.stage,
      code: 'interrupted',
      message,
      recovery: 'Use Retry to run this analysis again.',
    };
    app.repos.db.tx(() => {
      if (job.params.type === 'source' && job.revisionId) {
        const rev = app.repos.projects.getRevision(job.projectId, job.revisionId);
        if (rev && !rev.outcome) app.repos.projects.deleteRevisionRow(job.projectId, rev.id);
      }
      app.repos.jobs.update(job.id, {
        status: 'failed',
        finishedAt: nowIso(),
        error: message,
        message,
        issues: [...job.issues, issue],
        progress: null,
        revisionId: job.params.type === 'source' ? null : job.revisionId,
      });
    });
    projectIds.add(job.projectId);
  }
  // revisions that never finished and are not referenced by a live job
  app.repos.db.run(`DELETE FROM revisions WHERE outcome IS NULL`);
  for (const pid of projectIds) restoreProjectStatus(app, pid);
  return stale.length;
}
