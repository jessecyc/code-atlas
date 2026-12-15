/**
 * Analysis status presentation: status chips, live job progress (truthful counts only,
 * no fabricated percentages), cancel / retry with recovery guidance.
 */
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Circle,
  CircleDashed,
  Clock,
  History,
  Loader2,
  RefreshCw,
  Square,
  XCircle,
} from 'lucide-react';
import type { AnalysisJob, AnalysisStatus, ImportResponse } from '@codeatlas/shared';
import { api, errorMessage, getJson, postJson } from '../../lib/api';
import { Button } from '../../components/ui';
import { STAGES, formatRelative, isRunning, stageLabel } from './format';
import './project.css';

const STATUS_META: Record<AnalysisStatus, { label: string; tone: 'ok' | 'warn' | 'danger' | 'info' | 'accent' | ''; Icon: typeof CheckCircle2; help: string }> = {
  queued: { label: 'Queued', tone: 'info', Icon: Clock, help: 'Waiting for the analysis worker to start.' },
  importing: { label: 'Importing', tone: 'accent', Icon: Loader2, help: 'Reading the source files (read-only).' },
  inventorying: { label: 'Inventorying', tone: 'accent', Icon: Loader2, help: 'Classifying files, applying exclusions and redacting secrets.' },
  mapping: { label: 'Mapping', tone: 'accent', Icon: Loader2, help: 'Building components, entry points and flows.' },
  enriching: { label: 'Enriching', tone: 'accent', Icon: Loader2, help: 'Optional AI enrichment is running.' },
  ready: { label: 'Ready', tone: 'ok', Icon: CheckCircle2, help: 'Analysis finished for the supported scope. See Coverage for exact counts and gaps.' },
  partial: { label: 'Partial', tone: 'warn', Icon: CircleDashed, help: 'Some parts could not be analyzed. Ready sections can be explored; Coverage lists what is missing.' },
  failed: { label: 'Failed', tone: 'danger', Icon: XCircle, help: 'The analysis stopped with an error.' },
  canceled: { label: 'Canceled', tone: '', Icon: Ban, help: 'The analysis was canceled.' },
  stale: { label: 'Older snapshot', tone: 'warn', Icon: History, help: 'A newer revision of this project has been analyzed.' },
};

export function statusMeta(status: AnalysisStatus) {
  return STATUS_META[status] ?? STATUS_META.queued;
}

export function StatusChip({ status, label, title }: { status: AnalysisStatus; label?: string; title?: string }) {
  const m = statusMeta(status);
  const spinning = isRunning(status) && status !== 'queued';
  return (
    <span className={`badge ${m.tone}`} title={title ?? m.help}>
      <m.Icon size={12} aria-hidden className={spinning ? 'spin-icon' : undefined} />
      {label ?? m.label}
    </span>
  );
}

/** Poll a job while it is running. */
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

/** Cancel + retry mutations with cache invalidation. */
export function useJobActions(projectId: string, onRetried?: (r: ImportResponse) => void) {
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: (jobId: string) => postJson<AnalysisJob>(api.cancelJob(projectId, jobId)),
    onSuccess: (job) => {
      qc.setQueryData(['job', projectId, job.id], job);
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
  });
  const retry = useMutation({
    mutationFn: (jobId: string) => postJson<ImportResponse>(api.retryJob(projectId, jobId)),
    onSuccess: (r) => {
      if (r?.job) qc.setQueryData(['job', projectId, r.job.id], r.job);
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      onRetried?.(r);
    },
  });
  return { cancel, retry };
}

/** Find the most actionable recovery text on a failed job. */
export function jobRecovery(job: AnalysisJob): string | undefined {
  const err = job.issues.find((i) => i.severity === 'error' && i.recovery) ?? job.issues.find((i) => i.recovery);
  return err?.recovery;
}

/**
 * Full job progress panel: ordered stage list, the current stage with truthful counts,
 * warnings collected so far, cancel while running, and failure with recovery + retry.
 */
export function JobProgressPanel({
  projectId,
  job,
  onRetried,
  compact,
  extraActions,
}: {
  projectId: string;
  job: AnalysisJob;
  onRetried?: (r: ImportResponse) => void;
  compact?: boolean;
  extraActions?: ReactNode;
}) {
  const { cancel, retry } = useJobActions(projectId, onRetried);
  const running = isRunning(job.status);
  const failed = job.status === 'failed';
  const canceled = job.status === 'canceled';
  const currentIdx = STAGES.findIndex((s) => s.id === job.stage);
  const warnings = job.issues.filter((i) => i.severity !== 'info');
  const recovery = jobRecovery(job);
  const actionError = cancel.error ?? retry.error;

  return (
    <div className={`job-panel ${compact ? 'compact' : ''}`}>
      <ol className="job-stages" aria-label="Analysis stages">
        {STAGES.map((s, i) => {
          const done =
            job.stagesDone.includes(s.id) || job.status === 'ready' || job.status === 'partial' || (currentIdx >= 0 && i < currentIdx);
          const current = running && s.id === job.stage;
          const stopped = (failed || canceled) && s.id === job.stage && !job.stagesDone.includes(s.id);
          const state = current ? 'current' : stopped ? 'stopped' : done ? 'done' : 'pending';
          return (
            <li key={s.id} className={`job-stage ${state}`} aria-current={current ? 'step' : undefined}>
              <span className="job-stage-icon" aria-hidden>
                {state === 'done' ? (
                  <CheckCircle2 size={16} />
                ) : state === 'current' ? (
                  <Loader2 size={16} className="spin-icon" />
                ) : state === 'stopped' ? (
                  failed ? <XCircle size={16} /> : <Ban size={16} />
                ) : (
                  <Circle size={16} />
                )}
              </span>
              <div className="grow">
                <div className="job-stage-label">
                  {s.label}
                  <span className="sr-only">
                    {' '}
                    — {state === 'done' ? 'done' : state === 'current' ? 'in progress' : state === 'stopped' ? (failed ? 'failed here' : 'canceled here') : 'not started'}
                  </span>
                </div>
                {!compact || current ? <div className="xs subtle">{s.description}</div> : null}
                {current && job.progress && job.progress.total > 0 ? (
                  <div className="job-count">
                    <div
                      className="meter"
                      role="progressbar"
                      aria-label={`${s.label}: ${job.progress.done} of ${job.progress.total} ${job.progress.unit}`}
                      aria-valuemin={0}
                      aria-valuemax={job.progress.total}
                      aria-valuenow={job.progress.done}
                    >
                      <span style={{ width: `${Math.min(100, (job.progress.done / job.progress.total) * 100)}%` }} />
                    </div>
                    <span className="xs muted">
                      {job.progress.done.toLocaleString()} of {job.progress.total.toLocaleString()} {job.progress.unit}
                    </span>
                  </div>
                ) : null}
                {current && job.message ? <div className="xs muted" style={{ marginTop: 2 }}>{job.message}</div> : null}
              </div>
            </li>
          );
        })}
      </ol>

      {running ? (
        <p className="xs subtle" style={{ margin: 'var(--s-2) 0 0' }}>
          Started {formatRelative(job.startedAt)}. Counts are real totals from the analyzer; stages without a countable unit show no number.
          {job.cancelRequested ? ' Cancellation requested — stopping at the next safe point.' : ''}
        </p>
      ) : null}

      {failed ? (
        <div className="callout danger" role="alert" style={{ marginTop: 'var(--s-3)' }}>
          <div className="row" style={{ fontWeight: 600 }}>
            <AlertTriangle size={16} aria-hidden /> Analysis failed during “{stageLabel(job.stage)}”
          </div>
          <div style={{ marginTop: 4 }}>{job.error ?? job.message ?? 'Unknown error.'}</div>
          <div className="small" style={{ marginTop: 4 }}>
            <strong>What you can do:</strong>{' '}
            {recovery ?? 'Check the source (URL, ref, archive) and retry. If it keeps failing, adjust ignore patterns to skip problematic files.'}
          </div>
        </div>
      ) : null}
      {canceled ? (
        <div className="callout" style={{ marginTop: 'var(--s-3)' }}>
          The analysis was canceled{job.finishedAt ? ` ${formatRelative(job.finishedAt)}` : ''}. You can retry at any time.
        </div>
      ) : null}

      {warnings.length ? (
        <details className="job-issues" open={!compact && warnings.length <= 3}>
          <summary className="small">
            {warnings.length} {warnings.length === 1 ? 'notice' : 'notices'} from the analyzer
          </summary>
          <ul>
            {warnings.slice(0, 20).map((w) => (
              <li key={w.id} className="small">
                <span className={`badge ${w.severity === 'error' ? 'danger' : 'warn'}`}>{w.severity}</span>{' '}
                {w.message}
                {w.path ? <span className="mono xs subtle"> — {w.path}</span> : null}
                {w.recovery ? <div className="xs muted">What you can do: {w.recovery}</div> : null}
              </li>
            ))}
          </ul>
          {warnings.length > 20 ? <div className="xs subtle">…and {warnings.length - 20} more (see Coverage after the analysis).</div> : null}
        </details>
      ) : null}

      {actionError ? (
        <div className="callout danger small" role="alert" style={{ marginTop: 'var(--s-2)' }}>
          {errorMessage(actionError).message}
          {errorMessage(actionError).recovery ? <div>{errorMessage(actionError).recovery}</div> : null}
        </div>
      ) : null}

      <div className="row wrap" style={{ marginTop: 'var(--s-3)', gap: 'var(--s-2)' }}>
        {running ? (
          <Button size="sm" variant="danger" loading={cancel.isPending} disabled={job.cancelRequested} onClick={() => cancel.mutate(job.id)}>
            <Square size={12} aria-hidden /> {job.cancelRequested ? 'Canceling…' : 'Cancel analysis'}
          </Button>
        ) : null}
        {failed || canceled ? (
          <Button size="sm" variant="primary" loading={retry.isPending} onClick={() => retry.mutate(job.id)}>
            <RefreshCw size={13} aria-hidden /> Retry analysis
          </Button>
        ) : null}
        {extraActions}
      </div>
    </div>
  );
}
