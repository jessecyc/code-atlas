/** What the four pages share: loading, "read by an older version", the choice between two servers, copying for an AI. */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import type { BlueprintResponse } from '@codeatlas/shared';
import { Button, EmptyState, ErrorState, LoadingState, Segmented } from '../../components/ui';
import { NotReadAgain } from '../../layout/NotReadAgain';
import { errorMessage } from '../../lib/api';
import { useProjectParams } from '../../lib/hooks';
import { useBlueprint, useShown, useUrls, useVersion, type Shown, type Urls } from './data';
import './blueprint.css';

export interface PageData {
  projectId: string;
  rev: string;
  data: BlueprintResponse;
  shown: Shown;
  version: number;
  urls: Urls;
}

export function WithBlueprint({ label, children }: { label: string; children: (page: PageData) => ReactNode }) {
  const { projectId, rev } = useProjectParams();
  const blueprint = useBlueprint(projectId, rev);
  const [wanted] = useVersion();
  const version = blueprint.data && wanted < blueprint.data.versions.length ? wanted : 0;
  const shown = useShown(blueprint.data, version);
  const urls = useUrls(projectId);
  if (blueprint.isPending) return <LoadingState label={label} />;
  if (!blueprint.data) {
    return (
      <div className="ui-page">
        <ErrorState title="This page could not be opened" {...errorMessage(blueprint.error)} onRetry={() => void blueprint.refetch()} />
      </div>
    );
  }
  if (blueprint.data.state === 'needs-update') {
    return (
      <div className="ui-page">
        <NotReadAgain projectId={projectId} what="drawing" />
      </div>
    );
  }
  return <>{children({ projectId, rev, data: blueprint.data, shown, version, urls })}</>;
}

/** A project without code of its own. An empty folder is most often the wrong folder, so that is said. */
export function NothingToDraw({ data, urls }: { data: BlueprintResponse; urls: Urls }) {
  if (!data.others.length) {
    return (
      <EmptyState title="There are no files in this project" action={<Link className="btn" to="/import">Add another project</Link>}>
        The folder was empty when CodeAtlas read it. Check that it is the right one.
      </EmptyState>
    );
  }
  return (
    <EmptyState title="There is no code to draw" action={<Link className="btn" to={urls.files()}>See what is in it</Link>}>
      CodeAtlas looked for JavaScript, TypeScript, Python and other code, and found none in this project.
    </EmptyState>
  );
}

/** The project holds the same server twice: one is shown at a time, or everything would stand there double. */
export function VersionSwitch({ data }: { data: BlueprintResponse }) {
  const [version, setVersion] = useVersion();
  if (data.versions.length < 2) return null;
  return (
    <div className="bp-version">
      <span>Your project has the same server twice. Show the one in</span>
      <Segmented
        label="Server version"
        size="sm"
        options={data.versions.map((v, i) => ({ value: String(i), label: v.title, hint: v.folder }))}
        value={String(version)}
        onChange={(v) => setVersion(Number(v))}
      />
    </div>
  );
}

export function CopyForAgent({ text, what }: { text: string; what: string }) {
  const [done, setDone] = useState<'copied' | 'failed' | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone('copied');
    } catch {
      setDone('failed'); // the browser does not allow it, for example when CodeAtlas is opened from another computer
    }
    setTimeout(() => setDone(null), 2500);
  };
  return (
    <Button onClick={() => void copy()} title={`Copies ${what} with everything connected to it, to paste into Claude Code, Cursor or another AI`}>
      {done === 'copied' ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}{' '}
      <span aria-live="polite">{done === 'copied' ? 'Copied' : done === 'failed' ? 'The browser did not allow copying' : 'Copy for your coding AI'}</span>
    </Button>
  );
}
