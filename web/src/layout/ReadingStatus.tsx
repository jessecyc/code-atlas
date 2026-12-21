/**
 * In the bar only while a project is being read (live count, steps on press) or when the last reading failed. A stopped
 * reading is a message, not a state (layout/useProjectUpdates.ts).
 */
import { AlertTriangle, Loader2 } from 'lucide-react';
import type { AnalysisJob } from '@codeatlas/shared';
import { JobProgressPanel, progressText } from '../features/project/status';
import { isRunning } from '../features/project/format';
import { Popover } from '../features/project/Popover';
import { LARGE_PROJECTS, readingTimeText } from '../lib/words';

export function ReadingStatus({ projectId, job, hasPages }: { projectId: string; job: AnalysisJob | null; hasPages: boolean }) {
  // the first reading has a page of its own
  if (!job || !hasPages) return null;
  if (isRunning(job.status)) {
    const progress = progressText(job);
    return (
      <Popover
        triggerClassName="btn ghost bar-reading"
        triggerLabel={`Reading the project${progress ? `, ${progress}` : ''}. Show the steps`}
        trigger={
          <>
            <Loader2 size={15} className="spin-icon" aria-hidden />
            <span className="bar-reading-text">{job.progress?.total ? `Reading ${job.progress.done} of ${job.progress.total}` : 'Reading'}</span>
          </>
        }
        title="Reading the project"
        align="end"
        width={360}
      >
        <p>
          You can keep browsing. The pages are updated when it is done. {LARGE_PROJECTS} {readingTimeText(job)}
        </p>
        <JobProgressPanel projectId={projectId} job={job} />
      </Popover>
    );
  }
  if (job.status !== 'failed') return null;
  return (
    <Popover
      triggerClassName="btn ghost bar-reading failed"
      triggerLabel="The project could not be read again. Show why"
      trigger={
        <>
          <AlertTriangle size={15} aria-hidden />
          <span className="bar-reading-text">Could not read</span>
        </>
      }
      title="The last reading did not finish"
      align="end"
      width={360}
    >
      <p>The pages still show the version that was read before.</p>
      <JobProgressPanel projectId={projectId} job={job} />
    </Popover>
  );
}
