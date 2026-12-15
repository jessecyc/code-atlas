/**
 * Progress (BRD FR-12/FR-14, AC-09): counts per mastery state, every record with its state,
 * assessment basis and next spaced-review date, user correction and reset, recommendations with
 * reasons (dismissible) and the "needs review" list. Spaced review itself lives in ReviewPanel.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, History, Lightbulb, Pencil, RotateCcw, X } from 'lucide-react';
import type { MasteryRecord, MasteryState, ProgressResponse, ProgressUpdateRequest } from '@codeatlas/shared';
import { api, errorMessage, getJson, postJson } from '../../lib/api';
import { Button, EmptyState, ErrorState, LoadingState } from '../../components/ui';
import { useTargetHref } from '../concept/links';
import { MASTERY, MasteryBadge } from './mastery';
import { correctionOptions, subjectTarget } from './learnModel';
import { isReviewable, reviewWhenText } from './reviewModel';
import { useSubjectLabel } from './useSubjectLabel';

export function ProgressPanel({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const targetHref = useTargetHref(projectId);
  const progress = useQuery({
    queryKey: ['project', projectId, 'progress'],
    queryFn: ({ signal }) => getJson<ProgressResponse>(api.progress(projectId), signal),
  });
  const label = useSubjectLabel(projectId);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['project', projectId, 'progress'] });
    qc.invalidateQueries({ queryKey: ['concept'] });
    qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'rev' && q.queryKey[1] === projectId && q.queryKey[3] === 'concepts' });
  };
  const update = useMutation({
    mutationFn: ({ subjectId, body }: { subjectId: string; body: ProgressUpdateRequest }) =>
      postJson<MasteryRecord>(api.progressSubject(projectId, subjectId), body),
    onSuccess: invalidate,
  });
  const dismiss = useMutation({
    mutationFn: (recId: string) => postJson<{ ok: true }>(api.dismissRecommendation(recId)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['project', projectId, 'progress'] }),
  });

  if (progress.isPending) return <LoadingState label="Loading your progress" />;
  if (progress.isError)
    return (
      <ErrorState
        title="Progress could not be loaded"
        message={errorMessage(progress.error).message}
        recovery={errorMessage(progress.error).recovery}
        onRetry={() => progress.refetch()}
      />
    );
  const { mastery, recommendations, summary } = progress.data;
  const needsReview = mastery.filter((m) => m.state === 'needs-review');
  const sorted = [...mastery].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <div className="progress-panel">
      <section aria-labelledby="pp-summary">
        <h2 id="pp-summary" className="learn-h2">
          Where you stand
        </h2>
        <ul className="progress-tiles">
          <Tile label="Tracked" value={summary.tracked} help="Subjects with any recorded progress" />
          <Tile label={MASTERY.explored.label} value={summary.explored} state="explored" />
          <Tile label={MASTERY.practiced.label} value={summary.practiced} state="practiced" />
          <Tile label={MASTERY.demonstrated.label} value={summary.demonstrated} state="demonstrated" />
          <Tile label={MASTERY['needs-review'].label} value={summary.needsReview} state="needs-review" />
        </ul>
        <p className="xs subtle">
          Opening a page records “Explored” only. “Practiced” and “Demonstrated” come from practice checks, and each record shows its basis:
          “Demonstrated” needs first-try correct answers on at least two different checks, so retrying the same check does not count twice. You
          can lower, flag or reset any record.
        </p>
      </section>

      {recommendations.length ? (
        <section aria-labelledby="pp-recs">
          <h2 id="pp-recs" className="learn-h2">
            <Lightbulb size={16} aria-hidden /> Suggested next
          </h2>
          <ul className="ca-list rec-list">
            {recommendations.map((r) => (
              <li key={r.id} className="rec-item">
                <div className="grow">
                  <Link to={targetHref(r.target)} className="rec-label">
                    {r.label} <ArrowRight size={13} aria-hidden />
                  </Link>
                  <div className="small muted">Why: {r.reason}</div>
                </div>
                {r.dismissible ? (
                  <button
                    type="button"
                    className="btn ghost sm icon"
                    aria-label={`Dismiss suggestion: ${r.label}`}
                    title="Dismiss"
                    onClick={() => dismiss.mutate(r.id)}
                    disabled={dismiss.isPending}
                  >
                    <X size={14} aria-hidden />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {dismiss.isError ? (
            <p className="xs" style={{ color: 'var(--danger)' }}>
              Could not dismiss: {errorMessage(dismiss.error).message}
            </p>
          ) : null}
        </section>
      ) : null}

      {needsReview.length ? (
        <section aria-labelledby="pp-review">
          <h2 id="pp-review" className="learn-h2">
            <History size={16} aria-hidden /> Needs review
          </h2>
          <p className="small muted">
            The project changed in a newer revision in ways that touch these, or you missed a check after demonstrating them. Revisit them to refresh
            your understanding.
          </p>
          <ul className="ca-list">
            {needsReview.map((m) => {
              const t = subjectTarget(m.subjectId, projectId);
              return (
                <li key={m.subjectId} className="row wrap" style={{ gap: 8 }}>
                  {t ? <Link to={targetHref(t)}>{label(m.subjectId)}</Link> : <span>{label(m.subjectId)}</span>}
                  <span className="xs subtle">{m.basis}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="pp-all">
        <h2 id="pp-all" className="learn-h2">
          All records
        </h2>
        {update.isError ? (
          <ErrorState title="That change was not saved" message={errorMessage(update.error).message} recovery={errorMessage(update.error).recovery} />
        ) : null}
        {sorted.length === 0 ? (
          <EmptyState title="Nothing recorded yet">
            Open concepts, walk through flows and try practice checks — your progress will appear here.
          </EmptyState>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <caption className="sr-only">Progress records with state and basis</caption>
              <thead>
                <tr>
                  <th scope="col">Subject</th>
                  <th scope="col">State</th>
                  <th scope="col">Basis</th>
                  <th scope="col">Answers</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((m) => (
                  <RecordRow
                    key={m.subjectId}
                    m={m}
                    label={label(m.subjectId)}
                    projectId={projectId}
                    busy={update.isPending}
                    onUpdate={(body) => update.mutate({ subjectId: m.subjectId, body })}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Tile({ label, value, state, help }: { label: string; value: number; state?: MasteryState; help?: string }) {
  const m = state ? MASTERY[state] : null;
  return (
    <li className="progress-tile" title={help ?? m?.help}>
      <span className="progress-tile-label" style={{ color: m?.tone }}>
        {m ? <m.Icon size={13} aria-hidden /> : null} {label}
      </span>
      <span className="progress-tile-value">{value}</span>
    </li>
  );
}

function RecordRow({
  m,
  label,
  projectId,
  busy,
  onUpdate,
}: {
  m: MasteryRecord;
  label: string;
  projectId: string;
  busy: boolean;
  onUpdate: (body: ProgressUpdateRequest) => void;
}) {
  const targetHref = useTargetHref(projectId);
  const [mode, setMode] = useState<'idle' | 'correct' | 'reset'>('idle');
  const [state, setState] = useState<MasteryState>(m.state);
  const [note, setNote] = useState('');
  const t = subjectTarget(m.subjectId, projectId);
  return (
    <tr>
      <td style={{ minWidth: 180 }}>
        {t ? <Link to={targetHref(t)}>{label}</Link> : label}
        <div className="xs subtle">Updated {new Date(m.updatedAt).toLocaleDateString()}</div>
        {isReviewable(m.state) ? <div className="xs subtle">Review: {reviewWhenText(m.nextReviewAt)}</div> : null}
      </td>
      <td>
        <MasteryBadge state={m.state} basis={m.basis} />
      </td>
      <td className="small" style={{ maxWidth: 320 }}>
        {m.basis}
      </td>
      <td className="small">{m.attempts ? `${m.correct} of ${m.attempts} answers correct` : '—'}</td>
      <td style={{ minWidth: 200 }}>
        {mode === 'idle' ? (
          <div className="row" style={{ gap: 4 }}>
            <Button size="sm" variant="ghost" onClick={() => setMode('correct')} aria-label={`Correct the state of ${label}`}>
              <Pencil size={12} aria-hidden /> Correct
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setMode('reset')} aria-label={`Reset progress for ${label}`}>
              <RotateCcw size={12} aria-hidden /> Reset
            </Button>
          </div>
        ) : mode === 'reset' ? (
          <div className="col" style={{ gap: 4 }}>
            <span className="xs">Reset “{label}” to not explored?</span>
            <div className="row" style={{ gap: 4 }}>
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() => {
                  onUpdate({ action: 'reset' });
                  setMode('idle');
                }}
              >
                Reset
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setMode('idle')}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="col"
            style={{ gap: 4 }}
            onSubmit={(e) => {
              e.preventDefault();
              onUpdate({ action: 'correct', state, note: note.trim() || undefined });
              setMode('idle');
            }}
          >
            <label className="sr-only" htmlFor={`st-${m.subjectId}`}>
              Correct state
            </label>
            <select
              id={`st-${m.subjectId}`}
              className="select"
              value={state}
              onChange={(e) => setState(e.target.value as MasteryState)}
              aria-describedby={`st-help-${m.subjectId}`}
            >
              {correctionOptions(m.state).map((o) => (
                <option key={o.state} value={o.state} disabled={o.disabled}>
                  {MASTERY[o.state].label}
                  {o.disabled ? ` (${o.reason})` : ''}
                </option>
              ))}
            </select>
            <span id={`st-help-${m.subjectId}`} className="xs subtle">
              You can lower a state, mark it self-reported or flag it for review. Practiced and demonstrated come from check results only.
            </span>
            <label className="sr-only" htmlFor={`note-${m.subjectId}`}>
              Reason (optional)
            </label>
            <input
              id={`note-${m.subjectId}`}
              className="input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Why? (optional)"
              maxLength={200}
            />
            <div className="row" style={{ gap: 4 }}>
              <Button size="sm" type="submit" variant="primary" disabled={busy}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setMode('idle')}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </td>
    </tr>
  );
}
