/** After "Read the project": files being copied, then the four steps of the reading. The Overview opens by itself. */
import { Button, ErrorState, Spinner } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { LARGE_PROJECTS } from '../../lib/words';
import { formatBytes } from '../project/format';
import { JobProgressPanel } from '../project/status';
import type { ImportState } from './useImport';

export function ReadingProgress({ reading }: { reading: ImportState }) {
  const { name, sent, project, job, jobError } = reading;
  const ended = job?.status === 'failed' || job?.status === 'canceled';
  return (
    <section className="ui-card pad add-progress" aria-label="Reading the project">
      <h2>{ended ? name : `Reading ${name || 'the project'}`}</h2>
      {ended ? null : <p>The architecture opens by itself when it is ready. {LARGE_PROJECTS}</p>}
      {project && job ? (
        <JobProgressPanel
          projectId={project.id}
          job={job}
          onRetried={reading.retried}
          extraActions={
            ended ? (
              <Button size="sm" loading={reading.discarding} onClick={reading.discard}>
                Change something first
              </Button>
            ) : null
          }
        />
      ) : sent ? (
        <Sending loaded={sent.loaded} total={sent.total} />
      ) : (
        <Spinner label="Starting" />
      )}
      {reading.discardError ? <ErrorState title="This attempt could not be removed" {...errorMessage(reading.discardError)} onRetry={reading.discard} /> : null}
      {jobError && !job ? <ErrorState title="The progress could not be loaded" {...errorMessage(jobError)} onRetry={reading.refetchJob} /> : null}
    </section>
  );
}

function Sending({ loaded, total }: { loaded: number; total: number }) {
  return (
    <div className="add-sending" role="status">
      <span>
        Copying the files, {formatBytes(loaded)} of {formatBytes(total)}
      </span>
      <div className="meter" role="progressbar" aria-label="Copying the files" aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={loaded}>
        <span style={{ width: `${total ? Math.min(100, (loaded / total) * 100) : 0}%` }} />
      </div>
    </div>
  );
}
