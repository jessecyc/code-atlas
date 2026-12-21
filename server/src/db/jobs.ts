/** Analysis jobs (persisted status/stage/progress so the UI and restarts see truthful state). */
import type { AnalysisIssue, AnalysisJob, AnalysisStatus, JobProgress, JobStage, ProjectSource, ReanalyzeRequest } from '@codeatlas/shared';
import type { Db, Row } from './database.js';
import { WORKSPACE_ID } from './schema.js';
import { bool, newId, nowIso, parseJson, str, strOrNull } from './util.js';

export type JobParams =
  | {
      type: 'source';
      source: ProjectSource;
      /** relative to dataDir: uploads/<projectId>/<jobId> (zip/folder uploads only) */
      uploadDir: string | null;
      refresh: boolean;
    }
  | { type: 'reanalyze'; revisionId: string; scope: ReanalyzeRequest['scope'] };

export interface JobRow extends AnalysisJob {
  kind: 'import' | 'refresh' | 'reanalyze';
  params: JobParams;
  retryOf: string | null;
}

export const ACTIVE_STATUSES: AnalysisStatus[] = ['queued', 'importing', 'inventorying', 'mapping', 'enriching'];
export const TERMINAL_STATUSES: AnalysisStatus[] = ['ready', 'partial', 'failed', 'canceled'];

export interface JobPatch {
  status?: AnalysisStatus;
  stage?: JobStage;
  stagesDone?: JobStage[];
  progress?: JobProgress | null;
  message?: string;
  /** when the reading began; until then, when it was asked for */
  startedAt?: string;
  finishedAt?: string | null;
  error?: string | null;
  issues?: AnalysisIssue[];
  cancelRequested?: boolean;
  provenance?: Record<string, string>;
  revisionId?: string | null;
}

const COLUMNS: Record<keyof JobPatch, string> = {
  status: 'status',
  stage: 'stage',
  stagesDone: 'stages_done_json',
  progress: 'progress_json',
  message: 'message',
  startedAt: 'started_at',
  finishedAt: 'finished_at',
  error: 'error',
  issues: 'issues_json',
  cancelRequested: 'cancel_requested',
  provenance: 'provenance_json',
  revisionId: 'revision_id',
};

function toJob(r: Row): JobRow {
  return {
    id: str(r.id),
    projectId: str(r.project_id),
    revisionId: strOrNull(r.revision_id),
    status: str(r.status) as AnalysisStatus,
    stage: str(r.stage) as JobStage,
    stagesDone: parseJson<JobStage[]>(r.stages_done_json, []),
    progress: parseJson<JobProgress | null>(r.progress_json, null),
    message: str(r.message),
    startedAt: str(r.started_at),
    finishedAt: strOrNull(r.finished_at),
    error: strOrNull(r.error),
    issues: parseJson<AnalysisIssue[]>(r.issues_json, []),
    cancelRequested: bool(r.cancel_requested),
    provenance: parseJson<Record<string, string>>(r.provenance_json, {}),
    kind: str(r.kind) as JobRow['kind'],
    params: parseJson<JobParams>(r.params_json, { type: 'reanalyze', revisionId: '', scope: { type: 'all' } }),
    retryOf: strOrNull(r.retry_of),
  };
}

export function publicJob(j: JobRow | AnalysisJob): AnalysisJob {
  const { kind: _k, params: _p, retryOf: _r, ...rest } = j as JobRow;
  return rest;
}

function sqlValue(v: unknown): string | number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string' || typeof v === 'number') return v;
  return JSON.stringify(v);
}

export class JobRepo {
  constructor(
    private readonly db: Db,
    private readonly ws: string = WORKSPACE_ID,
  ) {}

  create(input: {
    id?: string;
    projectId: string;
    kind: JobRow['kind'];
    params: JobParams;
    message: string;
    revisionId?: string | null;
    retryOf?: string | null;
  }): JobRow {
    const id = input.id ?? newId('job');
    this.db.run(
      `INSERT INTO jobs (id, project_id, revision_id, kind, params_json, status, stage, stages_done_json, message, started_at, issues_json, cancel_requested, provenance_json, retry_of)
       VALUES (?, ?, ?, ?, ?, 'queued', 'queued', '[]', ?, ?, '[]', 0, '{}', ?)`,
      id,
      input.projectId,
      input.revisionId ?? null,
      input.kind,
      JSON.stringify(input.params),
      input.message,
      nowIso(),
      input.retryOf ?? null,
    );
    return this.getById(id)!;
  }

  /** workspace + project scoped lookup (for routes) */
  get(projectId: string, jobId: string): JobRow | null {
    const r = this.db.get(
      `SELECT j.* FROM jobs j JOIN projects p ON p.id = j.project_id
       WHERE j.id = ? AND j.project_id = ? AND p.workspace_id = ?`,
      jobId,
      projectId,
      this.ws,
    );
    return r ? toJob(r) : null;
  }

  /** internal lookup for the job runner */
  getById(jobId: string): JobRow | null {
    const r = this.db.get('SELECT * FROM jobs WHERE id = ?', jobId);
    return r ? toJob(r) : null;
  }

  latestForProject(projectId: string): JobRow | null {
    const r = this.db.get('SELECT * FROM jobs WHERE project_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1', projectId);
    return r ? toJob(r) : null;
  }

  listForProject(projectId: string): JobRow[] {
    return this.db.all('SELECT * FROM jobs WHERE project_id = ? ORDER BY started_at DESC, rowid DESC', projectId).map(toJob);
  }

  listActive(): JobRow[] {
    const ph = ACTIVE_STATUSES.map(() => '?').join(', ');
    return this.db.all(`SELECT * FROM jobs WHERE status IN (${ph}) ORDER BY started_at ASC, rowid ASC`, ...ACTIVE_STATUSES).map(toJob);
  }

  update(jobId: string, patch: JobPatch): void {
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    for (const [k, col] of Object.entries(COLUMNS) as [keyof JobPatch, string][]) {
      if (patch[k] === undefined) continue;
      sets.push(`${col} = ?`);
      vals.push(sqlValue(patch[k]));
    }
    if (!sets.length) return;
    this.db.run(`UPDATE jobs SET ${sets.join(', ')} WHERE id = ?`, ...vals, jobId);
  }

  /** detach jobs from a deleted revision */
  clearRevision(projectId: string, revisionId: string): void {
    this.db.run('UPDATE jobs SET revision_id = NULL WHERE project_id = ? AND revision_id = ?', projectId, revisionId);
  }
}
