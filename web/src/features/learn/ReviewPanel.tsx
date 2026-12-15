/**
 * Spaced review (BRD FR-14 P1): items whose review date has passed, a "Start review" session that
 * runs one automatically graded check per due item (reusing CheckRunner) and shows the next review
 * date after each answer, plus upcoming and unscheduled items with snooze / turn off / schedule.
 * The schedule is computed on the server; this panel only reads it and sends the user's choices.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlarmClock, BellOff, BellRing, CalendarClock, CircleCheck, CircleX, History, Play, SkipForward, X } from 'lucide-react';
import type { ChecksResponse, MasteryRecord, ProgressResponse } from '@codeatlas/shared';
import { api, errorMessage, getJson, postJson } from '../../lib/api';
import { Badge, Button, Callout, EmptyState, ErrorState, LoadingState } from '../../components/ui';
import { useTargetHref } from '../concept/links';
import { CheckRunner } from './CheckRunner';
import { MasteryBadge } from './mastery';
import { subjectTarget } from './learnModel';
import {
  OUTCOME_LABEL,
  REVIEW_LADDER_DAYS,
  SNOOZE_CHOICES,
  groupReview,
  intervalText,
  outcomeOf,
  pickReviewCheck,
  reviewActionPath,
  reviewWhenText,
  sessionSummary,
  type ReviewActionBody,
  type ReviewOutcome,
} from './reviewModel';
import { useSubjectLabel } from './useSubjectLabel';

type Act = (subjectId: string, body: ReviewActionBody) => Promise<MasteryRecord>;

export function ReviewPanel({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const label = useSubjectLabel(projectId);
  const progress = useQuery({
    queryKey: ['project', projectId, 'progress'],
    queryFn: ({ signal }) => getJson<ProgressResponse>(api.progress(projectId), signal),
  });
  const action = useMutation({
    mutationFn: ({ subjectId, body }: { subjectId: string; body: ReviewActionBody }) =>
      postJson<MasteryRecord>(reviewActionPath(projectId, subjectId), body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['project', projectId, 'progress'] }),
  });
  const act: Act = (subjectId, body) => action.mutateAsync({ subjectId, body });
  // the session works on a snapshot of the due list taken when it starts
  const [session, setSession] = useState<MasteryRecord[] | null>(null);
  const [announce, setAnnounce] = useState('');

  if (progress.isPending) return <LoadingState label="Loading your review schedule" />;
  if (progress.isError)
    return (
      <ErrorState
        title="Your review schedule could not be loaded"
        message={errorMessage(progress.error).message}
        recovery={errorMessage(progress.error).recovery}
        onRetry={() => progress.refetch()}
      />
    );

  if (session) {
    return (
      <div className="progress-panel spaced-panel">
        {action.isError ? (
          <ErrorState title="That change was not saved" message={errorMessage(action.error).message} recovery={errorMessage(action.error).recovery} />
        ) : null}
        <ReviewSession projectId={projectId} items={session} label={label} act={act} busy={action.isPending} onExit={() => setSession(null)} />
      </div>
    );
  }

  const groups = groupReview(progress.data.mastery, progress.data.dueForReview);
  const n = groups.due.length;
  const run = (subjectId: string, body: ReviewActionBody, done: string) =>
    act(subjectId, body)
      .then(() => setAnnounce(done))
      .catch(() => undefined);

  return (
    <div className="progress-panel spaced-panel">
      <section aria-labelledby="rv-intro">
        <h2 id="rv-intro" className="learn-h2">
          <History size={16} aria-hidden /> Spaced review
        </h2>
        <p className="small muted" style={{ marginTop: 0 }}>
          Subjects you answered correctly come back for one short check after {REVIEW_LADDER_DAYS.slice(0, -1).join(', ')} and{' '}
          {REVIEW_LADDER_DAYS[REVIEW_LADDER_DAYS.length - 1]} days. A correct review moves the next one further out; a miss brings it back to
          tomorrow (and a demonstrated subject is flagged “needs review”). Answering before the review date does not change the schedule, and only
          automatically graded checks count as a review. Review is optional: snooze an item or turn review off for it.
        </p>
      </section>

      {action.isError ? (
        <ErrorState title="That change was not saved" message={errorMessage(action.error).message} recovery={errorMessage(action.error).recovery} />
      ) : null}
      <span className="sr-only" aria-live="polite">
        {announce}
      </span>

      <section aria-labelledby="rv-due">
        <div className="row wrap" style={{ gap: 8, marginBottom: 'var(--s-3)' }}>
          <h2 id="rv-due" className="learn-h2 grow" style={{ margin: 0 }}>
            <BellRing size={16} aria-hidden /> Due for review <Badge tone={n ? 'warn' : undefined}>{n}</Badge>
          </h2>
          {n ? (
            <Button variant="primary" onClick={() => setSession(groups.due)}>
              <Play size={14} aria-hidden /> Start review ({n} item{n === 1 ? '' : 's'})
            </Button>
          ) : null}
        </div>
        {n ? (
          <ReviewList projectId={projectId} items={groups.due} label={label} busy={action.isPending} onAction={run} />
        ) : (
          <EmptyState title="Nothing is due right now">
            {groups.upcoming.length
              ? `Next review: ${label(groups.upcoming[0].subjectId)}, ${reviewWhenText(groups.upcoming[0].nextReviewAt).replace(/^./, (c) => c.toLowerCase())}.`
              : 'Answer a practice check correctly and it will be scheduled for review.'}
          </EmptyState>
        )}
      </section>

      {groups.upcoming.length ? (
        <section aria-labelledby="rv-upcoming">
          <h2 id="rv-upcoming" className="learn-h2">
            <CalendarClock size={16} aria-hidden /> Coming up <Badge>{groups.upcoming.length}</Badge>
          </h2>
          <ReviewList projectId={projectId} items={groups.upcoming} label={label} busy={action.isPending} onAction={run} />
        </section>
      ) : null}

      {groups.unscheduled.length ? (
        <section aria-labelledby="rv-off">
          <h2 id="rv-off" className="learn-h2">
            <BellOff size={16} aria-hidden /> Not scheduled <Badge>{groups.unscheduled.length}</Badge>
          </h2>
          <p className="small muted" style={{ marginTop: 0 }}>
            Practiced subjects without a review date: review was turned off for them, they were practiced with a self-explanation only, or they
            were practiced before spaced review existed.
          </p>
          <ReviewList projectId={projectId} items={groups.unscheduled} label={label} busy={action.isPending} onAction={run} />
        </section>
      ) : null}
    </div>
  );
}

function ReviewList({
  projectId,
  items,
  label,
  busy,
  onAction,
}: {
  projectId: string;
  items: MasteryRecord[];
  label: (subjectId: string) => string;
  busy: boolean;
  onAction: (subjectId: string, body: ReviewActionBody, done: string) => void;
}) {
  const targetHref = useTargetHref(projectId);
  return (
    <ul className="spaced-list">
      {items.map((m) => {
        const name = label(m.subjectId);
        const t = subjectTarget(m.subjectId, projectId);
        const scheduled = Boolean(m.nextReviewAt);
        const interval = intervalText(m.reviewIntervalDays);
        return (
          <li key={m.subjectId} className="spaced-item">
            <div className="grow spaced-item-main">
              <div className="row wrap" style={{ gap: 6 }}>
                {t ? (
                  <Link to={targetHref(t)} className="spaced-item-name">
                    {name}
                  </Link>
                ) : (
                  <span className="spaced-item-name">{name}</span>
                )}
                <MasteryBadge state={m.state} basis={m.basis} compact />
              </div>
              <div className="xs subtle">
                <span className="spaced-when">{reviewWhenText(m.nextReviewAt)}</span>
                {interval ? ` · ${interval}` : ''}
              </div>
            </div>
            <div className="spaced-actions">
              {scheduled ? (
                <>
                  <SnoozeControl name={name} busy={busy} onSnooze={(days) => onAction(m.subjectId, { action: 'snooze', days }, `Snoozed ${name} for ${days} day${days === 1 ? '' : 's'}.`)} />
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAction(m.subjectId, { action: 'off' }, `Review turned off for ${name}.`)} aria-label={`Turn off review for ${name}`}>
                    <BellOff size={12} aria-hidden /> Turn off
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAction(m.subjectId, { action: 'on' }, `${name} is due for review now.`)} aria-label={`Schedule review for ${name}`}>
                  <BellRing size={12} aria-hidden /> Schedule review
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function SnoozeControl({ name, busy, onSnooze }: { name: string; busy: boolean; onSnooze: (days: number) => void }) {
  const id = useId();
  const [days, setDays] = useState<number>(SNOOZE_CHOICES[0]);
  return (
    <span className="spaced-snooze">
      <label className="sr-only" htmlFor={id}>
        Snooze {name} for
      </label>
      <select id={id} className="select" value={days} onChange={(e) => setDays(Number(e.target.value))}>
        {SNOOZE_CHOICES.map((d) => (
          <option key={d} value={d}>
            {d} day{d === 1 ? '' : 's'}
          </option>
        ))}
      </select>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => onSnooze(days)} aria-label={`Snooze ${name} for ${days} day${days === 1 ? '' : 's'}`}>
        <AlarmClock size={12} aria-hidden /> Snooze
      </Button>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Review session: one check per due item

interface ItemResult {
  outcome: ReviewOutcome;
  nextReviewAt: string | null;
}

function ReviewSession({
  projectId,
  items,
  label,
  act,
  busy,
  onExit,
}: {
  projectId: string;
  items: MasteryRecord[];
  label: (subjectId: string) => string;
  act: Act;
  busy: boolean;
  onExit: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<Record<string, ItemResult>>({});
  const headRef = useRef<HTMLHeadingElement>(null);
  const done = index >= items.length;
  const item = done ? null : items[index];
  const result = item ? results[item.subjectId] : undefined;

  // move keyboard / screen-reader focus to the new item (or the summary)
  useEffect(() => {
    headRef.current?.focus();
  }, [index]);

  const record = (subjectId: string, r: ItemResult) => setResults((prev) => ({ ...prev, [subjectId]: r }));
  const next = () => setIndex((i) => i + 1);
  const choose = async (subjectId: string, body: ReviewActionBody, outcome: ReviewOutcome) => {
    try {
      const rec = await act(subjectId, body);
      record(subjectId, { outcome, nextReviewAt: rec.nextReviewAt ?? null });
      next();
    } catch {
      /* the error is shown by the panel's mutation state; stay on this item */
    }
  };

  if (done) {
    const outcomes = items.map((m) => results[m.subjectId]?.outcome ?? 'skipped');
    return (
      <section className="spaced-session" aria-labelledby="rv-summary">
        <h2 id="rv-summary" className="learn-h2" tabIndex={-1} ref={headRef}>
          <CircleCheck size={16} aria-hidden /> Review finished
        </h2>
        <p className="small">{sessionSummary(outcomes)}.</p>
        <ul className="spaced-list">
          {items.map((m, i) => {
            const r = results[m.subjectId];
            const outcome = outcomes[i];
            return (
              <li key={m.subjectId} className="spaced-item">
                <span className="grow spaced-item-name">{label(m.subjectId)}</span>
                <span className={`spaced-outcome ${outcome}`}>
                  {outcome === 'correct' ? <CircleCheck size={13} aria-hidden /> : outcome === 'missed' ? <CircleX size={13} aria-hidden /> : null}
                  {OUTCOME_LABEL[outcome]}
                </span>
                <span className="xs subtle">Next: {reviewWhenText(r ? r.nextReviewAt : m.nextReviewAt)}</span>
              </li>
            );
          })}
        </ul>
        <Button variant="primary" onClick={onExit} style={{ marginTop: 'var(--s-3)' }}>
          Back to the review list
        </Button>
      </section>
    );
  }

  const name = label(item!.subjectId);
  return (
    <section className="spaced-session" aria-labelledby="rv-item">
      <div className="spaced-session-head">
        <div className="grow">
          <p className="xs subtle" style={{ margin: 0 }}>
            Item {index + 1} of {items.length}
          </p>
          <h2 id="rv-item" className="learn-h2" tabIndex={-1} ref={headRef} style={{ margin: 0 }}>
            Review: {name}
          </h2>
          <span className="spaced-progress" aria-hidden>
            <span style={{ width: `${Math.round((index / items.length) * 100)}%` }} />
          </span>
        </div>
        <Button variant="ghost" size="sm" onClick={onExit}>
          <X size={13} aria-hidden /> End review
        </Button>
      </div>
      <div className="row wrap xs subtle" style={{ gap: 6, margin: '6px 0 10px' }}>
        <MasteryBadge state={item!.state} basis={item!.basis} compact />
        <span>{reviewWhenText(item!.nextReviewAt)}</span>
        {intervalText(item!.reviewIntervalDays) ? <span>· {intervalText(item!.reviewIntervalDays)}</span> : null}
      </div>

      <ReviewItemCheck
        key={item!.subjectId}
        projectId={projectId}
        item={item!}
        onResult={(correct, nextReviewAt) => record(item!.subjectId, { outcome: outcomeOf(correct), nextReviewAt })}
      />

      <div className="spaced-session-foot">
        {result ? (
          <Button variant="primary" onClick={next}>
            {index + 1 < items.length ? (
              <>
                <SkipForward size={14} aria-hidden /> Next item
              </>
            ) : (
              'Finish review'
            )}
          </Button>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={() => {
              record(item!.subjectId, { outcome: 'skipped', nextReviewAt: item!.nextReviewAt ?? null });
              next();
            }}>
              <SkipForward size={13} aria-hidden /> Skip
            </Button>
            <SnoozeControl name={name} busy={busy} onSnooze={(days) => void choose(item!.subjectId, { action: 'snooze', days }, 'snoozed')} />
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void choose(item!.subjectId, { action: 'off' }, 'turned-off')} aria-label={`Turn off review for ${name}`}>
              <BellOff size={13} aria-hidden /> Turn off review for this item
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

function ReviewItemCheck({
  projectId,
  item,
  onResult,
}: {
  projectId: string;
  item: MasteryRecord;
  onResult: (correct: boolean | null, nextReviewAt: string | null) => void;
}) {
  const checks = useQuery({
    queryKey: ['project', projectId, 'checks', 'subject', item.subjectId],
    queryFn: ({ signal }) => getJson<ChecksResponse>(`${api.checks(projectId, item.subjectId)}&limit=100`, signal),
  });
  if (checks.isPending) return <LoadingState label="Loading a check" />;
  if (checks.isError)
    return (
      <ErrorState
        title="The check could not be loaded"
        message={errorMessage(checks.error).message}
        recovery={errorMessage(checks.error).recovery ?? 'Try again, or skip this item.'}
        onRetry={() => checks.refetch()}
      />
    );
  const check = pickReviewCheck(checks.data.checks, item);
  if (!check)
    return (
      <Callout tone="warn" title="No automatically graded check for this item">
        The current revision has no check for it that CodeAtlas can grade (it may have changed or been removed). Skip it, snooze it, or turn review
        off for it.
      </Callout>
    );
  return (
    <CheckRunner
      key={check.id}
      check={check}
      projectId={projectId}
      allowRetry={false}
      onResult={(r) => onResult(r.correct, r.mastery?.nextReviewAt ?? null)}
    />
  );
}
