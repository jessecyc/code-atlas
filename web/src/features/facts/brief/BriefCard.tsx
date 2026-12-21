/** On top of the Facts page: what the brief is, and one press to take it along. */
import { useState } from 'react';
import type { ReadingResponse } from '@codeatlas/shared';
import { Button } from '../../../components/ui';
import { useUi } from '../../../state/ui';
import { formatBytes } from '../../project/format';
import { CopyButton } from '../CopyButton';
import { bytesOf, bytesRead, timesSmaller, useBrief } from './useBrief';
import './brief.css';

export function BriefCard({ projectId, rev, reading }: { projectId: string; rev: string; reading: ReadingResponse | undefined }) {
  const brief = useBrief(projectId, rev);
  const openDialog = useUi((s) => s.setProjectDialog);
  const [copied, setCopied] = useState(false);
  const files = bytesRead(reading);
  const size = brief.data ? bytesOf(brief.data.content) : 0;
  // a version without facts has no brief; the page itself says why
  if (brief.isError) return null;
  return (
    <aside className="ui-card brief-card" aria-label="A brief for your AI">
      <h2>A brief for your AI</h2>
      <p className={copied ? 'brief-next' : undefined}>
        {copied
          ? 'Copied. Now paste it into your AI tool and write your question at the end.'
          : 'The facts of this project in one short text. Paste it into any AI tool with your question, so it does not have to guess.'}
      </p>
      <div className="ui-actions">
        <CopyButton variant="primary" disabled={!brief.data} text={() => brief.data?.content ?? ''} onCopied={() => setCopied(true)}>
          Copy the brief
        </CopyButton>
        <Button onClick={() => openDialog('download')}>Look at it first</Button>
        {size && timesSmaller(size, files) ? (
          <span className="brief-size">
            {formatBytes(size)} from {formatBytes(files)} of files
          </span>
        ) : null}
      </div>
    </aside>
  );
}
