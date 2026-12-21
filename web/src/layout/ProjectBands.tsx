/**
 * Lines under the bar that concern the whole project. At most one at a time, most important first, and only for things
 * that are true right now: an older version is shown, the project is being updated or that was stopped, or files could
 * not be read.
 */
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FileWarning, History, RefreshCw, X } from 'lucide-react';
import type { ProjectDetailResponse, Revision } from '@codeatlas/shared';
import { Button } from '../components/Button';
import { useHome } from '../lib/hooks';
import { targetUrl, withoutParam } from '../lib/nav';
import { whenText } from '../lib/words';
import { readingAgain, useReadAgain } from './useProjectUpdates';

export function ProjectBands({ projectId, viewed, data }: { projectId: string; viewed: Revision; data: ProjectDetailResponse }) {
  if (!viewed.isActive) return <OlderVersion viewed={viewed} />;
  const state = readingAgain(data, viewed);
  if (state === 'reading' || state === 'waiting') return <Updating waitingFor={state === 'waiting' ? (data.latestJob?.message ?? null) : null} />;
  if (state === 'stopped' || state === 'failed') return <NotUpdated projectId={projectId} versionId={viewed.id} failed={state === 'failed'} />;
  if (state !== 'current') return null;
  return <Incomplete key={viewed.id} projectId={projectId} revisionId={viewed.id} />;
}

function OlderVersion({ viewed }: { viewed: Revision }) {
  const { pathname, search, hash } = useLocation();
  return (
    <div className="ui-band" role="status">
      <History size={16} aria-hidden />
      <span>You are looking at the version read {whenText(viewed.importedAt)}.</span>
      <Link className="ui-link" to={`${pathname}${withoutParam(search, 'rev')}${hash}`}>
        Go to the newest
      </Link>
    </div>
  );
}

/** `waitingFor`: what the reading waits for ("Waiting for "Notes App" to finish"), while it waits */
function Updating({ waitingFor }: { waitingFor: string | null }) {
  return (
    <div className="ui-band" role="status">
      <RefreshCw size={16} className="spin-icon" aria-hidden />
      <span>
        CodeAtlas got better at reading projects. {waitingFor ? `${waitingFor}, then this one is updated.` : 'Updating this one now.'} You can keep browsing.
      </span>
    </div>
  );
}

/** Reading the version again was stopped or did not work: it is not tried again by itself. */
function NotUpdated({ projectId, versionId, failed }: { projectId: string; versionId: string; failed: boolean }) {
  const readAgain = useReadAgain(projectId);
  return (
    <div className="ui-band warn" role="status">
      <History size={16} aria-hidden />
      <span>
        This version was read by an older CodeAtlas. {failed ? 'Reading it again did not work.' : 'Reading it again was stopped.'}
        {readAgain.error ? ' It could not be started. Try once more.' : ''}
      </span>
      <Button size="sm" loading={readAgain.isPending} onClick={() => readAgain.mutate(versionId)}>
        <RefreshCw size={13} aria-hidden /> Read again
      </Button>
    </div>
  );
}

const hiddenKey = (revisionId: string) => `codeatlas.incomplete-hidden.${revisionId}`;
function wasHidden(revisionId: string): boolean {
  try {
    return localStorage.getItem(hiddenKey(revisionId)) === '1';
  } catch {
    return false;
  }
}

/** Only the reasons of IncompleteReason reach this line. Once closed it stays closed for this version; Facts keeps it. */
function Incomplete({ projectId, revisionId }: { projectId: string; revisionId: string }) {
  const home = useHome(projectId, revisionId);
  const [hidden, setHidden] = useState(() => wasHidden(revisionId));
  const reasons = home.data?.reading?.incomplete ?? [];
  if (hidden || !reasons.length) return null;
  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem(hiddenKey(revisionId), '1');
    } catch {
      /* storage unavailable: it comes back on the next visit */
    }
  };
  return (
    <div className="ui-band warn" role="status">
      <FileWarning size={16} aria-hidden />
      <span>{reasons.map((r) => r.text).join(' ')}</span>
      <Link className="ui-link" to={targetUrl(projectId, { type: 'facts', section: 'read' })}>
        See which files
      </Link>
      <span className="grow" />
      <Button variant="ghost" size="sm" icon aria-label="Hide this message" onClick={hide}>
        <X size={15} aria-hidden />
      </Button>
    </div>
  );
}
