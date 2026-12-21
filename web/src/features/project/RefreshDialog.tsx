/**
 * "Read again" in the project menu: takes the files once more from where the project came from, follows the reading, and
 * says what came out of it, also when nothing has changed.
 */
import { useState } from 'react';
import type { Project } from '@codeatlas/shared';
import { ErrorState } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useProject } from '../../lib/hooks';
import { CopyingFiles, FollowReading } from '../reading/again/ReadingResult';
import { SourceFields } from '../reading/again/SourceFields';
import { useReadAgain } from '../reading/again/useReadAgain';
import { Dialog } from './Dialog';
import { isRunning } from './format';
import './RefreshDialog.css';

export function RefreshDialog({ open, onClose, project }: { open: boolean; onClose: () => void; project: Project }) {
  const [dirty, setDirty] = useState(false);
  const close = () => {
    setDirty(false);
    onClose();
  };
  return (
    <Dialog open={open} onClose={close} dirty={dirty} title="Read again" description="For when the code has changed. CodeAtlas reads the files once more and shows you the differences.">
      <ReadAgain project={project} onDirty={setDirty} onClose={close} />
    </Dialog>
  );
}

function ReadAgain({ project, onDirty, onClose }: { project: Project; onDirty: (dirty: boolean) => void; onClose: () => void }) {
  const detail = useProject(project.id);
  const latest = detail.data?.latestJob;
  // a reading that is already going on is shown instead of starting another one
  const [jobId, setJobId] = useState(latest && isRunning(latest.status) ? latest.id : null);
  const [before] = useState(detail.data?.activeRevision ?? null);
  const { start, sent } = useReadAgain(project, (id) => {
    onDirty(false);
    setJobId(id);
  });
  if (jobId && detail.data) return <FollowReading project={detail.data} jobId={jobId} before={before} onJob={setJobId} onClose={onClose} />;
  return (
    <>
      <SourceFields project={project} busy={start.isPending} onStart={start.mutate} onDirty={onDirty} />
      {sent ? <CopyingFiles sent={sent} /> : null}
      {start.error ? <ErrorState title="The reading could not start" {...errorMessage(start.error)} /> : null}
    </>
  );
}
