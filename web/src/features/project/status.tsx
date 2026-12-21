/**
 * How the reading of a project is going: a pill for lists, and the panel with its four steps (true counts only, no
 * invented percentages), stop and try again.
 */
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle2, Circle, Clock, History, Loader2, RefreshCw, Square, XCircle, type LucideIcon } from 'lucide-react';
import type { AnalysisJob, AnalysisStatus, ImportResponse } from '@codeatlas/shared';
import { api, errorMessage, getJson, postJson } from '../../lib/api';
import { agoText, count, READING_STEPS, readingTimeText, STATUS_WORDS } from '../../lib/words';
import { Button } from '../../components/Button';
import { ErrorState, Notice, Status } from '../../components/feedback';
import { Breakable } from '../flow/Breakable';
import { isRunning } from './format';
import './project.css';

const STATUS_LOOK: Partial<Record<AnalysisStatus, { tone?: 'ok' | 'danger' | 'info'; Icon: LucideIcon }>> = {
  queued: { tone: 'info', Icon: Clock },
  ready: { tone: 'ok', Icon: CheckCircle2 },
  partial: { tone: 'ok', Icon: CheckCircle2 },
  failed: { tone: 'danger', Icon: XCircle },
  canceled: { Icon: Ban },
  stale: { Icon: History },
};
const READING_LOOK = { tone: 'info', Icon: Loader2 } as const;

export function StatusChip({ status, label }: { status: AnalysisStatus; label?: string }) {
  const { tone, Icon } = STATUS_LOOK[status] ?? READING_LOOK;
  return (
    <Status tone={tone} icon={<Icon size={13} aria-hidden className={Icon === Loader2 ? 'spin-icon' : undefined} />}>
      {label ?? STATUS_WORDS[status]}
    </Status>
  );
}

/** Follow a job while it is running. */
export function useJob(projectId: string, jobId: string | null | undefined, initial?: AnalysisJob | null) {
  return useQuery({
    queryKey: ['job', projectId, jobId],
    queryFn: ({ signal }) => getJson<AnalysisJob>(api.job(projectId, jobId!), signal),
    enabled: Boolean(projectId && jobId),
    initialData: initial && initial.id === jobId ? initial : undefined,
    refetchInterval: (q) => (isRunning(q.state.data?.status) || !q.state.data ? 1000 : false),
    staleTime: 0,
  });
}

/** Stop a job, or run it once more. */
export function useJobActions(projectId: string, onRetried?: (r: ImportResponse) => void) {
  const qc = useQueryClient();
  const changed = (job: AnalysisJob) => {
    qc.setQueryData(['job', projectId, job.id], job);
    void qc.invalidateQueries({ queryKey: ['project', projectId] });
    void qc.invalidateQueries({ queryKey: ['projects'] });
  };
  const cancel = useMutation({
    mutationFn: (jobId: string) => postJson<AnalysisJob>(api.cancelJob(projectId, jobId)),
    onSuccess: changed,
  });
  const retry = useMutation({
    mutationFn: (jobId: string) => postJson<ImportResponse>(api.retryJob(projectId, jobId)),
    onSuccess: (r) => {
      changed(r.job);
      onRetried?.(r);
    },
  });
  return { cancel, retry };
}

type StepState = 'done' | 'current' | 'stopped' | 'waiting';
const STEP_LOOK: Record<StepState, { Icon: LucideIcon; words: string }> = {
  done: { Icon: CheckCircle2, words: 'done' },
  current: { Icon: Loader2, words: 'working on it' },
  stopped: { Icon: XCircle, words: 'stopped here' },
  waiting: { Icon: Circle, words: 'not started' },
};

/** The state of each of the four steps. Exported for its test. */
export function readingSteps(job: Pick<AnalysisJob, 'status' | 'stage'>): { label: string; state: StepState }[] {
  const at = READING_STEPS.findIndex((s) => s.stages.includes(job.stage));
  const finished = job.status === 'ready' || job.status === 'partial';
  return READING_STEPS.map((step, i) => ({
    label: step.label,
    state: finished || i < at ? 'done' : i > at ? 'waiting' : isRunning(job.status) ? 'current' : 'stopped',
  }));
}

/** "45 of 97 files" while something can be counted; what it waits for before it starts; else nothing. */
export function progressText(job: Pick<AnalysisJob, 'status' | 'progress' | 'message'>): string {
  const p = job.progress;
  if (p && p.total > 0) return `${p.done.toLocaleString('en-US')} of ${p.total.toLocaleString('en-US')} ${p.unit}`;
  return job.status === 'queued' ? job.message : '';
}

/** Steps of the reading, with stop while it runs and try again when it did not finish. */
export function JobProgressPanel({
  projectId,
  job,
  onRetried,
  extraActions,
}: {
  projectId: string;
  job: AnalysisJob;
  onRetried?: (r: ImportResponse) => void;
  extraActions?: ReactNode;
}) {
  const { cancel, retry } = useJobActions(projectId, onRetried);
  const running = isRunning(job.status);
  const ended = job.status === 'failed' || job.status === 'canceled';
  const actionError = cancel.error ?? retry.error;

  return (
    <div className="job-panel">
      <ol className="job-stages" aria-label="Steps of reading the project">
        {readingSteps(job).map(({ label, state }) => {
          const { Icon, words } = STEP_LOOK[state];
          return (
            <li key={label} className={`job-stage ${state}`} aria-current={state === 'current' ? 'step' : undefined}>
              <span className="job-stage-icon" aria-hidden>
                <Icon size={16} className={state === 'current' ? 'spin-icon' : undefined} />
              </span>
              <div className="grow">
                <div className="job-stage-label">
                  {label}
                  <span className="sr-only">, {words}</span>
                </div>
                {state === 'current' ? <StepProgress label={label} job={job} /> : null}
              </div>
            </li>
          );
        })}
      </ol>

      {job.status === 'failed' ? <JobFailure job={job} /> : null}
      {job.status === 'canceled' ? <Notice>Reading was stopped{job.finishedAt ? ` ${agoText(job.finishedAt)}` : ''}. You can start it again at any time.</Notice> : null}
      <JobWarnings job={job} />
      {actionError ? <ErrorState title="That did not work" {...errorMessage(actionError)} /> : null}

      <div className="ui-actions">
        {running ? (
          <Button size="sm" loading={cancel.isPending} disabled={job.cancelRequested} onClick={() => cancel.mutate(job.id)}>
            <Square size={12} aria-hidden /> {job.cancelRequested ? 'Stopping…' : 'Stop'}
          </Button>
        ) : null}
        {ended ? (
          <Button size="sm" variant="primary" loading={retry.isPending} onClick={() => retry.mutate(job.id)}>
            <RefreshCw size={13} aria-hidden /> Try again
          </Button>
        ) : null}
        {extraActions}
      </div>
    </div>
  );
}

function StepProgress({ label, job }: { label: string; job: AnalysisJob }) {
  const p = job.progress;
  return (
    <div className="job-count">
      {p && p.total > 0 ? (
        <div className="meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done} aria-valuetext={progressText(job)}>
          <span style={{ width: `${Math.min(100, (p.done / p.total) * 100)}%` }} />
        </div>
      ) : null}
      <span className="xs muted">{progressText(job) || readingTimeText(job)}</span>
    </div>
  );
}

/** what helps after a failure: the advice that came with the error, else any advice */
function failureHint(job: AnalysisJob) {
  if (job.status !== 'failed') return undefined;
  return job.issues.find((i) => i.severity === 'error' && i.recovery) ?? job.issues.find((i) => i.recovery);
}

function JobFailure({ job }: { job: AnalysisJob }) {
  const hint = failureHint(job);
  return (
    <Notice tone="danger" title="The project could not be read">
      {job.error ?? job.message}
      <div>{hint?.recovery ?? 'Check that the folder, link or ZIP file is still there, then try again.'}</div>
    </Notice>
  );
}

const MAX_WARNINGS = 20;

function JobWarnings({ job }: { job: AnalysisJob }) {
  const shownAbove = failureHint(job);
  const warnings = job.issues.filter((i) => i.severity !== 'info' && i !== shownAbove);
  if (!warnings.length) return null;
  return (
    <details className="job-issues">
      <summary className="small">{count(warnings.length, 'message')} while reading</summary>
      <ul>
        {warnings.slice(0, MAX_WARNINGS).map((w) => (
          <li key={w.id} className="small">
            {w.message}
            {w.path ? (
              <span className="ui-place">
                {' '}
                <Breakable text={w.path} path />
              </span>
            ) : null}
            {w.recovery ? <div className="muted">{w.recovery}</div> : null}
          </li>
        ))}
      </ul>
      {warnings.length > MAX_WARNINGS ? <p className="small muted">The other {warnings.length - MAX_WARNINGS} are listed under Facts, What was read.</p> : null}
    </details>
  );
}
