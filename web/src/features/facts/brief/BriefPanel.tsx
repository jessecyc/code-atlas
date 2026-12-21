/** The brief in full: what it is for, how small it is, the exact text, and copying or saving it. */
import { Download } from 'lucide-react';
import { Button, ErrorState, Skeleton } from '../../../components/ui';
import { errorMessage } from '../../../lib/api';
import { useReading } from '../../../lib/hooks';
import { downloadText, formatBytes } from '../../project/format';
import { toast } from '../../project/toast';
import { CopyButton } from '../CopyButton';
import { bytesOf, bytesRead, timesSmaller, tokensOf, useBrief } from './useBrief';
import '../../project/ExportDialog.css';
import './brief.css';

export function BriefPanel({ projectId, rev }: { projectId: string; rev: string }) {
  const brief = useBrief(projectId, rev);
  const reading = useReading(projectId, rev);

  if (brief.error) return <ErrorState title="The brief could not be made" {...errorMessage(brief.error)} onRetry={() => void brief.refetch()} />;
  if (!brief.data) return <Skeleton lines={8} label="Making the brief" />;
  const { content, fileName, mimeType } = brief.data;
  return (
    <div className="brief-panel">
      <p>
        One short text with the checked facts: how to start the project, its settings, addresses, data, outside services and libraries, and what is worth checking. Paste it into any AI tool and write
        your question at the end.
      </p>
      <p className="muted">It holds no source code, no passwords, no text from the documents and nothing you wrote in CodeAtlas. It is made on this computer, without AI.</p>
      <BriefSize briefBytes={bytesOf(content)} filesBytes={bytesRead(reading.data)} tokens={tokensOf(content)} />
      <h3>This exact text is copied</h3>
      <pre className="brief-text" tabIndex={0} aria-label="The brief">
        {content}
      </pre>
      <div className="take-end">
        <span className="muted">{fileName}</span>
        <div className="ui-actions">
          <Button
            onClick={() => {
              downloadText(fileName, content, mimeType);
              toast('The brief was saved with your downloads.');
            }}
          >
            <Download size={14} aria-hidden /> Save as a file
          </Button>
          <CopyButton variant="primary" text={() => content}>
            Copy the brief
          </CopyButton>
        </div>
      </div>
    </div>
  );
}

function BriefSize({ briefBytes, filesBytes, tokens }: { briefBytes: number; filesBytes: number; tokens: number }) {
  const times = timesSmaller(briefBytes, filesBytes);
  const rows = [
    { label: 'This brief', bytes: briefBytes },
    { label: 'All files that were read', bytes: filesBytes },
  ];
  return (
    <div className="brief-compare">
      {times ? (
        <dl>
          {rows.map((r) => (
            <div key={r.label}>
              <dt>{r.label}</dt>
              <dd className="brief-bar" aria-hidden>
                <span style={{ width: `${Math.max(0.6, (r.bytes / filesBytes) * 100)}%` }} />
              </dd>
              <dd>{formatBytes(r.bytes)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <p>
        {times ? `About ${times.toLocaleString('en-US')} times smaller. ` : ''}AI tools count text in tokens: this is about {(Math.round(tokens / 100) * 100).toLocaleString('en-US')} of them.
      </p>
    </div>
  );
}
