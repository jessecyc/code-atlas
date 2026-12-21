/** One stop of the tour: what was found in the files, one thing to open, and the way to the next stop. */
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import type { Statement, TourStop } from '@codeatlas/shared';
import { Button, Fact, Index, Quote } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useConceptHref, useTargetHref } from '../concept/links';

interface TourCardProps {
  projectId: string;
  stop: TourStop;
  /** "Stop 2 of 7" */
  position: string;
  /** no other stop is left */
  last: boolean;
  error: unknown;
  onTick: (done: boolean) => void;
  onNext: () => void;
}

export function TourCard({ projectId, stop, position, last, error, onTick, onNext }: TourCardProps) {
  const targetHref = useTargetHref(projectId);
  const title = useRef<HTMLHeadingElement>(null);
  // "Next stop" replaces the card: keyboard and screen reader users continue at its title. On arrival the focus stays put.
  useEffect(() => {
    if (document.activeElement === document.body) title.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section className="ui-card tour-card" aria-labelledby="tour-title">
      <p className="tour-position">{position}</p>
      <h2 id="tour-title" ref={title} tabIndex={-1}>
        {stop.title}
      </h2>
      <Statements items={stop.statements} />
      <HelpfulIdeas ideas={stop.ideas} />
      <div className="tour-actions">
        <Link className="btn primary" to={targetHref(stop.action.target)} onClick={() => onTick(true)}>
          {stop.action.label} <ArrowRight size={15} aria-hidden />
        </Link>
        {stop.done ? (
          <Button onClick={onNext}>{last ? 'Finish the tour' : 'Next stop'}</Button>
        ) : (
          <Button onClick={onNext}>
            <Check size={15} aria-hidden /> {last ? 'Done, finish the tour' : 'Done, next stop'}
          </Button>
        )}
        {stop.done ? (
          <button type="button" className="ui-link" onClick={() => onTick(false)}>
            Mark as not seen
          </button>
        ) : null}
      </div>
      {error ? (
        <p className="learn-error" role="alert">
          Your place in the tour was not saved. {errorMessage(error).message}
        </p>
      ) : null}
    </section>
  );
}

/**
 * In the order the server gives: what the stop is about (true for any project), the author's words as quotes (the first
 * one large), and facts as lines that end in their place.
 */
function Statements({ items }: { items: Statement[] }) {
  const firstQuote = items.find((s) => s.basis === 'quote' && s.refs.length);
  return (
    <div className="tour-statements">
      {runs(items).map((run) =>
        run[0].basis === 'code' ? (
          <Index key={run[0].text} label="Found in the files">
            {run.map((s) => (
              <Fact key={s.text} what={s.text} refs={s.refs} />
            ))}
          </Index>
        ) : (
          run.map((s) =>
            s.basis === 'quote' && s.refs.length ? (
              <Quote key={s.text} small={s !== firstQuote} quote={{ text: s.text, ref: s.refs[0] }} />
            ) : (
              <p key={s.text} className="tour-about">
                {s.text}
              </p>
            ),
          )
        ),
      )}
    </div>
  );
}

/** Facts that follow each other form one list; everything else stands alone. */
function runs(items: Statement[]): Statement[][] {
  const out: Statement[][] = [];
  for (const s of items) {
    const last = out[out.length - 1];
    if (s.basis === 'code' && last?.[0].basis === 'code') last.push(s);
    else out.push([s]);
  }
  return out;
}

function HelpfulIdeas({ ideas }: { ideas: TourStop['ideas'] }) {
  const href = useConceptHref();
  if (!ideas.length) return null;
  return (
    <div className="tour-ideas">
      <span>Ideas that help here:</span>
      <ul className="ui-tags">
        {ideas.map((i) => (
          <li key={i.id}>
            <Link className="ui-link" to={href(i.id)}>
              {i.name}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
