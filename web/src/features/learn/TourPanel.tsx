/**
 * The guided tour: a few stops, the same for every project, filled with this project's facts. One stop is open; the list
 * shows where the reader is. `?stop=` names the open one, otherwise it is the first that is not ticked off.
 */
import { useSearchParams } from 'react-router-dom';
import { Check } from 'lucide-react';
import type { TourResponse, TourStop } from '@codeatlas/shared';
import { Button, EmptyState, ErrorState, List, Row, Skeleton } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { NotReadAgain } from '../../layout/NotReadAgain';
import { useProjectParams } from '../../lib/hooks';
import { count } from '../../lib/words';
import { useTour, useTickStops } from './tourData';
import { TourCard } from './TourCard';

export function TourPanel() {
  const { projectId } = useProjectParams();
  const tour = useTour(projectId);
  if (tour.isPending) return <Skeleton lines={8} label="Preparing the tour" />;
  if (!tour.data) return <ErrorState title="The tour could not be loaded" {...errorMessage(tour.error)} onRetry={() => void tour.refetch()} />;
  if (!tour.data.stops.length) {
    if (tour.data.state === 'needs-update') return <NotReadAgain projectId={projectId} what="tour" />;
    return <EmptyState title="There is no tour for this project">The tour is made from facts in the files, and none were found in this project.</EmptyState>;
  }
  return <Tour projectId={projectId} stops={tour.data.stops} />;
}

function Tour({ projectId, stops }: { projectId: string; stops: TourResponse['stops'] }) {
  const [sp, setSp] = useSearchParams();
  const tick = useTickStops(projectId);
  const done = stops.filter((s) => s.done).length;
  const open = stops.find((s) => s.id === sp.get('stop')) ?? stops.find((s) => !s.done) ?? null;

  const show = (id: TourStop['id'] | null) => {
    const next = new URLSearchParams(sp);
    if (id) next.set('stop', id);
    else next.delete('stop');
    setSp(next);
  };
  /** the next stop that is still open, also when the reader started in the middle */
  const goOn = (from: TourStop) => {
    tick.mutate({ stopIds: [from.id], done: true });
    const at = stops.indexOf(from);
    show([...stops.slice(at + 1), ...stops.slice(0, at)].find((s) => !s.done)?.id ?? null);
  };

  return (
    <div className="tour">
      <div className="tour-side">
        <p className="learn-lede">
          {count(stops.length, 'short stop')} through this project. Every project gets the same route, filled with facts from its own files. {seenText(done, stops.length)}
        </p>
        <ol className="tour-stops">
          {stops.map((s, i) => (
            <li key={s.id} className={s.done ? 'done' : undefined}>
              <button type="button" className="tour-stop" aria-current={s === open ? 'step' : undefined} onClick={() => show(s.id)}>
                <span className="tour-number" aria-hidden>
                  {s.done ? <Check size={14} /> : i + 1}
                </span>
                <span className="tour-stop-title">{s.title}</span>
                {s.done ? <span className="sr-only">, seen</span> : null}
              </button>
            </li>
          ))}
        </ol>
      </div>
      {open ? (
        <TourCard
          key={open.id}
          projectId={projectId}
          stop={open}
          position={`Stop ${stops.indexOf(open) + 1} of ${stops.length}`}
          last={stops.every((s) => s.done || s === open)}
          error={tick.error}
          onTick={(isDone) => tick.mutate({ stopIds: [open.id], done: isDone })}
          onNext={() => goOn(open)}
        />
      ) : (
        <TourFinished stops={stops} onRestart={() => tick.mutate({ stopIds: stops.map((s) => s.id), done: false })} />
      )}
    </div>
  );
}

function seenText(done: number, total: number): string {
  if (!done) return 'Take them in any order.';
  return done === total ? 'You have seen all of them.' : `You have seen ${done}.`;
}

function TourFinished({ stops, onRestart }: { stops: TourStop[]; onRestart: () => void }) {
  const [sp] = useSearchParams();
  const here = (param: string, value: string) => {
    const next = new URLSearchParams(sp);
    next.delete('stop');
    next.set(param, value);
    return { search: `?${next.toString()}` };
  };
  return (
    <section className="ui-card tour-card" aria-labelledby="tour-finished">
      <h2 id="tour-finished">You have seen all {stops.length} stops</h2>
      <p>You have seen what this project is, what it is made of and where to look things up. Any stop can be opened again from the list.</p>
      <List label="What you can do now">
        <Row title="Learn the ideas behind it" note="What comes up in the code, explained in plain words" to={here('tab', 'ideas')} />
        <Row title="Ask a question of your own" note="About the whole project or one part of it" to={here('ask', '1')} />
      </List>
      <div className="tour-actions">
        <Button variant="ghost" onClick={onRestart}>
          Start the tour again
        </Button>
      </div>
    </section>
  );
}
