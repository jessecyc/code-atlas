/** My progress: how far the tour is, which ideas were opened, tried and shown, and which ones come back now. */
import { useSearchParams } from 'react-router-dom';
import { BellOff, BellRing, CalendarClock, Ellipsis, Eraser, RotateCcw, UserCheck, type LucideIcon } from 'lucide-react';
import type { MasteryRecord } from '@codeatlas/shared';
import { EmptyState, ErrorState, List, ListSkeleton, Row, Section } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useProjectParams } from '../../lib/hooks';
import { useConceptHref, useConceptNames } from '../concept/links';
import { Popover } from '../project/Popover';
import { isProven } from '../concept/ideaModel';
import { ProgressSummary } from './ProgressSummary';
import { comesBack, earlierProgressText, groupProgress, isIdea, isKnown, progressNote } from './progressModel';
import { useProgress, useProjectIdeas, useReviewChoice, useUpdateProgress } from './progressData';
import { useTour } from './tourData';

const LATER_DAYS = 7;

export function ProgressPanel() {
  const { projectId, rev } = useProjectParams();
  const progress = useProgress(projectId);
  const ideas = useProjectIdeas(projectId, rev);
  const tour = useTour(projectId);
  const nameOf = useConceptNames();
  if (progress.isPending) return <ListSkeleton rows={4} label="Loading your progress" />;
  if (!progress.data) return <ErrorState title="Your progress could not be loaded" {...errorMessage(progress.error)} onRetry={() => void progress.refetch()} />;

  const { mastery, dueForReview } = progress.data;
  const groups = groupProgress(mastery, dueForReview);
  const here = (ideas.data?.concepts ?? []).filter((c) => isProven(c.instance)).map((c) => c.concept.id);
  const opened = new Set(mastery.filter(isIdea).map((r) => r.subjectId));
  return (
    <div className="learn-progress">
      <ProgressSummary
        stops={tour.data ? { done: tour.data.stops.filter((s) => s.done).length, total: tour.data.stops.length } : null}
        ideas={ideas.data ? { done: here.filter((id) => opened.has(id)).length, total: here.length } : null}
      />
      <Records title="Look again" note="A short look now helps you keep what you know." records={groups.due} />
      {groups.next ? (
        <p className="learn-lede">
          Nothing to look at again right now. {nameOf(groups.next.subjectId)} comes back {comesBack(groups.next.nextReviewAt!)}.
        </p>
      ) : null}
      <Records title="What you know" records={groups.known} />
      <Records title="Tried" records={groups.tried} />
      <Records title="Opened" records={groups.opened} />
      {opened.size ? (
        <p className="learn-lede">This is kept on this computer only. What you know about an idea counts in all your projects.</p>
      ) : (
        <NothingYet />
      )}
      {progress.data.earlier ? <p className="learn-lede">{earlierProgressText(progress.data.earlier)}</p> : null}
    </div>
  );
}

function NothingYet() {
  return (
    <EmptyState title="You have not opened an idea yet">
      Open one from the tour or from the ideas in this project, and it is kept here, on this computer only. Once you have thought through its questions, it comes back now and then so that you do not forget it.
    </EmptyState>
  );
}

function Records({ title, note, records }: { title: string; note?: string; records: MasteryRecord[] }) {
  const nameOf = useConceptNames();
  const href = useConceptHref();
  const [sp] = useSearchParams();
  if (!records.length) return null;
  return (
    <Section title={title} note={note}>
      <List label={title}>
        {records.map((r) => (
          <Row
            key={r.subjectId}
            title={nameOf(r.subjectId)}
            note={progressNote(r)}
            to={href(r.subjectId)}
            current={sp.get('concept') === r.subjectId}
            end={<RecordMenu record={r} name={nameOf(r.subjectId)} />}
          />
        ))}
      </List>
    </Section>
  );
}

/** Everything one can change about an entry: what the reader knows, and when it comes back. */
function RecordMenu({ record, name }: { record: MasteryRecord; name: string }) {
  const { projectId } = useProjectParams();
  const update = useUpdateProgress(projectId);
  const review = useReviewChoice(projectId);
  const ideaId = record.subjectId;
  const error = update.error ?? review.error;
  const comesAgain = Boolean(record.nextReviewAt);
  const wasTried = ['practiced', 'demonstrated', 'needs-review'].includes(record.state);
  return (
    <Popover triggerClassName="btn ghost sm icon" trigger={<Ellipsis size={16} aria-hidden />} triggerLabel={`Change your progress for ${name}`} align="end" width={250} hasPopup="menu">
      {(close) => (
        <>
          <ul className="menu-list">
            {isKnown(record.state) ? null : <MenuItem Icon={UserCheck} label="I know this already" onClick={() => update.mutate({ ideaId, action: 'correct', state: 'self-reported' }, { onSuccess: close })} />}
            {comesAgain ? <MenuItem Icon={CalendarClock} label="Show it again in a week" onClick={() => review.mutate({ ideaId, action: 'snooze', days: LATER_DAYS }, { onSuccess: close })} /> : null}
            {comesAgain ? <MenuItem Icon={BellOff} label="Do not bring it back" onClick={() => review.mutate({ ideaId, action: 'off' }, { onSuccess: close })} /> : null}
            {wasTried && !comesAgain ? <MenuItem Icon={BellRing} label="Bring it back now" onClick={() => review.mutate({ ideaId, action: 'on' }, { onSuccess: close })} /> : null}
            {record.state === 'explored' ? null : <MenuItem Icon={RotateCcw} label="I only opened it" onClick={() => update.mutate({ ideaId, action: 'correct', state: 'explored' }, { onSuccess: close })} />}
            <MenuItem Icon={Eraser} label="Forget this entry" onClick={() => update.mutate({ ideaId, action: 'reset' }, { onSuccess: close })} />
          </ul>
          {error ? (
            <p className="learn-error" role="alert">
              That was not saved. {errorMessage(error).message}
            </p>
          ) : null}
        </>
      )}
    </Popover>
  );
}

function MenuItem({ Icon, label, onClick }: { Icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" className="menu-item" onClick={onClick}>
        <Icon size={15} aria-hidden /> {label}
      </button>
    </li>
  );
}
