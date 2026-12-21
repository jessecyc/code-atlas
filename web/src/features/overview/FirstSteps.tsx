/**
 * Three things to do first. A step ticks off when the page it names was opened; the guided tour on Learn uses the same record.
 * When all are done, one quiet line offers the place where the reader was last.
 */
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Circle, History } from 'lucide-react';
import type { HomeResponse } from '@codeatlas/shared';
import { List, Row, Section } from '../../components/ui';
import { defaultViewLabel } from '../project/viewTarget';
import { targetUrl } from '../../lib/nav';
import { firstSteps, stepAt, type FirstStep } from './model';
import { useTour } from './useTour';

export function FirstSteps({ home, lastView, pinnedRev }: { home: HomeResponse; lastView: string | null; pinnedRev: string | null }) {
  const projectId = home.project.id;
  const steps = firstSteps(home);
  const { isDone, markDone } = useTour(projectId);
  const here = stepAt(steps, lastView)?.stop;
  const visited = here && !isDone(here) ? here : undefined;
  // opened through the tabs instead of through this list
  useEffect(() => {
    if (visited) markDone(visited);
  }, [visited, markDone]);

  if (!steps.length) return null;
  if (lastView && steps.every((s) => isDone(s.stop))) return <ContinueHere lastView={lastView} />;
  return (
    <Section title="Your first steps">
      <List>
        {steps.map((step) => (
          <Step key={step.stop} step={step} done={isDone(step.stop)} to={targetUrl(projectId, step.target, pinnedRev)} />
        ))}
      </List>
    </Section>
  );
}

function Step({ step, done, to }: { step: FirstStep; done: boolean; to: string }) {
  return (
    <Row
      lead={done ? <CheckCircle2 size={20} className="ov-step-done" aria-label="Done" /> : <Circle size={20} aria-hidden />}
      title={step.title}
      note={step.note}
      to={to}
    />
  );
}

/** One quiet line once the first steps are done: a box with one row in it would look like more than it is. */
function ContinueHere({ lastView }: { lastView: string }) {
  const { pathname, search, hash } = new URL(lastView, 'http://local');
  return (
    <p className="ov-continue">
      <History size={16} aria-hidden />
      <span>
        Continue where you left off:{' '}
        <Link className="ui-link" to={lastView}>
          {defaultViewLabel(pathname, search, hash)}
          <ArrowRight size={14} aria-hidden />
        </Link>
      </span>
    </p>
  );
}
