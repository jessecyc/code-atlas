/**
 * The brief for an AI tool first, the full report beside it (project menu). Both are made on this computer from what
 * was read; nothing is sent anywhere.
 */
import { useState } from 'react';
import { Segmented, type SegmentOption } from '../../components/ui';
import { useProjectParams } from '../../lib/hooks';
import { BriefPanel } from '../facts/brief/BriefPanel';
import { ReportForm } from '../facts/report/ReportForm';
import { Dialog } from './Dialog';

type Kind = 'brief' | 'report';
const KINDS: SegmentOption<Kind>[] = [
  { value: 'brief', label: 'Brief for your AI' },
  { value: 'report', label: 'Full report' },
];

/** `revision` only when an older version is on the screen */
export function ExportDialog({ open, onClose, projectId, projectName, revision }: { open: boolean; onClose: () => void; projectId: string; projectName: string; revision?: string }) {
  const { rev } = useProjectParams();
  const [kind, setKind] = useState<Kind>('brief');
  return (
    <Dialog open={open} onClose={onClose} title={`Brief and report for ${projectName}`} description="A short text for an AI tool, or a report to read, send or keep." size="lg">
      <Segmented label="What to take with you" options={KINDS} value={kind} onChange={setKind} />
      {kind === 'brief' ? <BriefPanel projectId={projectId} rev={revision ?? rev} /> : <ReportForm projectId={projectId} rev={revision ?? rev} />}
    </Dialog>
  );
}
