/**
 * What a page says when the version on screen has nothing for it yet: an older CodeAtlas read it and it is being read
 * again, or that was stopped and the reader starts it, or the facts of this version could not be collected.
 */
import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, EmptyState, ErrorState, Notice } from '../components/ui';
import { errorMessage } from '../lib/api';
import { useReadingAgain } from './useProjectUpdates';

const WHAT = {
  facts: { these: 'its facts', none: 'are no facts', appear: 'Its facts appear here' },
  overview: { these: 'its overview', none: 'is no overview', appear: 'Its overview appears here' },
  map: { these: 'its map', none: 'is no map', appear: 'Its map appears here' },
  tour: { these: 'the tour', none: 'is no tour', appear: 'The tour appears here' },
} as const;

export function NotReadAgain({ projectId, what, children }: { projectId: string; what: keyof typeof WHAT; children?: ReactNode }) {
  const { state, job, readAgain, busy, error } = useReadingAgain(projectId);
  const { these, none, appear } = WHAT[what];
  if (state === 'reading' || state === 'starting' || state === 'waiting') {
    const when = state === 'waiting' && job?.message ? `${job.message}, then it is read again.` : 'It is being read again now.';
    return (
      <>
        <Notice title="This version was read by an older CodeAtlas">
          {when} {appear} when that is done.
        </Notice>
        {children}
      </>
    );
  }
  const button = (
    <Button loading={busy} onClick={readAgain}>
      <RefreshCw size={14} aria-hidden /> Read again
    </Button>
  );
  // for the version in use, the line under the bar already says that reading it again was stopped or did not work
  const why =
    state === 'current'
      ? 'Something went wrong when CodeAtlas read it. Reading it again tries once more.'
      : state === 'by-hand'
        ? `It was read by an older CodeAtlas. Read it again to see ${these}.`
        : `Read it again to see ${these}.`;
  return (
    <>
      <EmptyState title={state === 'current' ? `${capital(these)} could not be collected` : `There ${none} for this version yet`} action={button}>
        {why}
      </EmptyState>
      {error ? <ErrorState title="It could not be started" {...errorMessage(error)} /> : null}
    </>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
