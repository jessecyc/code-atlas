/** Read again: what is going on after the press, and what came out of it. */
import { Link } from 'react-router-dom';
import { Check, GitCompare } from 'lucide-react';
import type { AnalysisJob, ProjectDetailResponse, Revision } from '@codeatlas/shared';
import { Button, Spinner } from '../../../components/ui';
import { useHome } from '../../../lib/hooks';
import { projectBase } from '../../../lib/nav';
import { count, listText, whenText } from '../../../lib/words';
import { formatBytes, isRunning } from '../../project/format';
import { readingOutcome } from '../../project/refreshRequest';
import { JobProgressPanel, useJob } from '../../project/status';
import type { Sent } from './useReadAgain';

export function CopyingFiles({ sent }: { sent: Sent }) {
  return (
    <div className="again-copying" role="status">
      <span>
        Copying the files, {formatBytes(sent.loaded)} of {formatBytes(sent.total)}
      </span>
      <div className="meter" role="progressbar" aria-label="Copying the files" aria-valuemin={0} aria-valuemax={sent.total || 1} aria-valuenow={sent.loaded}>
        <span style={{ width: `${sent.total ? Math.min(100, (sent.loaded / sent.total) * 100) : 0}%` }} />
      </div>
    </div>
  );
}

interface FollowProps {
  project: ProjectDetailResponse;
  jobId: string;
  /** the version on screen when the reading began */
  before: Revision | null;
  onJob: (jobId: string) => void;
  onClose: () => void;
}

export function FollowReading({ project, jobId, before, onJob, onClose }: FollowProps) {
  const projectId = project.project.id;
  const started = project.latestJob?.id === jobId ? project.latestJob : null;
  const { data: job } = useJob(projectId, jobId, started);
  if (!job) return <Spinner label="Starting" />;
  if (job.status === 'failed' || job.status === 'canceled') return <JobProgressPanel projectId={projectId} job={job} onRetried={(r) => onJob(r.job.id)} />;
  if (isRunning(job.status)) {
    return (
      <>
        <p>You can close this window and go on looking around. The bar at the top shows how far it is.</p>
        <JobProgressPanel projectId={projectId} job={job} />
      </>
    );
  }
  return <Finished job={job} project={project} before={before} onClose={onClose} />;
}

function Finished({ job, project, before, onClose }: { job: AnalysisJob; project: ProjectDetailResponse; before: Revision | null; onClose: () => void }) {
  const outcome = readingOutcome(job, before);
  const projectId = project.project.id;
  return (
    <div className="again-done" role="status">
      <Check size={20} aria-hidden />
      {outcome === 'new-version' && job.revisionId ? (
        <div>
          <strong>There is a new version</strong>
          <WhatIsNew projectId={projectId} versionId={job.revisionId} />
          <div className="ui-actions">
            <Link className="btn primary" to={`${projectBase(projectId)}/changes`} onClick={onClose}>
              <GitCompare size={14} aria-hidden /> See what changed
            </Link>
            <Button onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : (
        <div>
          <strong>{outcome === 'nothing-changed' ? 'Nothing has changed' : 'The project is up to date'}</strong>
          <p>
            {outcome === 'nothing-changed'
              ? `All files are the same as ${before ? whenText(before.importedAt) : 'before'}, so there is no new version.`
              : 'CodeAtlas read the files again. The pages show what was found.'}
          </p>
          <div className="ui-actions">
            <Button variant="primary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** "4 files and 8 facts are different." */
function WhatIsNew({ projectId, versionId }: { projectId: string; versionId: string }) {
  const { data } = useHome(projectId, versionId);
  if (!data?.changed) return <p>The pages show it now.</p>;
  const { files, facts } = data.changed;
  const different = [...(files ? [count(files, 'file')] : []), ...(facts ? [count(facts, 'fact')] : [])];
  return <p>{different.length ? `${listText(different)} ${files + facts === 1 ? 'is' : 'are'} different. The pages show the new version now.` : 'The pages show it now.'}</p>;
}
