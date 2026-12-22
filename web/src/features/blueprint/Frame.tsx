/** What the four pages share: loading, "read by an older version", the choice between two servers, copying for an AI. */
import { useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import type { BlueprintResponse } from '@codeatlas/shared';
import { Button, ErrorState, LoadingState, Segmented } from '../../components/ui';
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
  const [done, setDone] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(text).then(() => {
      setDone(true);
      setTimeout(() => setDone(false), 2000);
    });
  return (
    <Button onClick={copy} title={`Copies ${what} with everything connected to it, to paste into Claude Code, Cursor or another AI`}>
      {done ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />} {done ? 'Copied' : 'Copy for your coding AI'}
    </Button>
  );
}
