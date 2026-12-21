/** Keeps the state of one running job in memory and writes it down: stage changes at once, progress a few times a second. */
import type { AnalysisIssue, AnalysisStatus, JobProgress, JobStage } from '@codeatlas/shared';
import type { JobRow } from '../db/index.js';
import { track } from '../services/telemetry.js';
import type { AppContext } from '../services/types.js';

const STAGE_STATUS: Partial<Record<JobStage, AnalysisStatus>> = {
  queued: 'queued',
  importing: 'importing',
  inventorying: 'inventorying',
  mapping: 'mapping',
  enriching: 'enriching',
};

const MAX_JOB_ISSUES = 200;
const WRITE_INTERVAL_MS = 250;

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
  /** once the job reached a final state, late reports are ignored */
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
