/** The lines of a project file that a step is about, with a link to the whole file. */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { FactRef, FileContentResponse } from '@codeatlas/shared';
import { Place, Skeleton } from '../../components/ui';
import { api, errorMessage, getJson } from '../../lib/api';
import { useProjectParams } from '../../lib/hooks';
import { placeUrl } from '../../lib/nav';
import { count } from '../../lib/words';
import { excerptOf, type Excerpt } from './excerpt';
import { colourLines } from './highlight';

/** as many bars as most excerpts have lines, so the panel does not jump */
const WAITING_LINES = 7;

/** The same query as the Code page, so a file is loaded once. */
function useFile(projectId: string, rev: string, path: string, enabled: boolean) {
  return useQuery({
    queryKey: ['rev', projectId, rev, 'file', path],
    queryFn: ({ signal }) => getJson<FileContentResponse>(api.file(projectId, rev, path), signal),
    enabled,
    staleTime: Infinity,
  });
}

export function CodeLines({ place }: { place: FactRef }) {
  const { projectId, rev, pinned } = useProjectParams();
  const file = useFile(projectId, rev, place.path, place.line !== null);
  const content = file.data?.content;
  const excerpt = useMemo(() => (content ? excerptOf(content, place) : null), [content, place]);
  return (
    <figure className="flow-step-code">
      <figcaption>
        <Place place={place} projectId={projectId} />
      </figcaption>
      {place.line === null ? null : file.isPending ? (
        <div className="flow-step-code-wait">
          <Skeleton lines={WAITING_LINES} label="Loading the code" />
        </div>
      ) : file.isError ? (
        <p className="flow-step-code-note" role="alert">
          The code could not be loaded. {errorMessage(file.error).message}
        </p>
      ) : excerpt ? (
        <Lines excerpt={excerpt} path={place.path} />
      ) : (
        <p className="flow-step-code-note">{file.data.unavailableReason ?? 'These lines cannot be shown here.'}</p>
      )}
      {excerpt?.rest ? (
        <Link className="ui-link flow-step-code-more" to={placeUrl(projectId, place, pinned ? rev : null)}>
          {count(excerpt.rest, 'more line')}
        </Link>
      ) : null}
    </figure>
  );
}

function Lines({ excerpt, path }: { excerpt: Excerpt; path: string }) {
  const pieces = useMemo(() => colourLines(excerpt.lines.map((l) => l.text), path), [excerpt, path]);
  return (
    <pre className="flow-step-lines" tabIndex={0} aria-label="Lines of code">
      {excerpt.lines.map((line, i) => (
        <code key={line.n} className={line.marked ? 'flow-step-line marked' : 'flow-step-line'}>
          <span className="flow-step-line-n" aria-hidden>
            {line.n}
          </span>
          <span>
            {pieces[i]?.map((p, j) => (
              <span key={j} className={p.className || undefined}>
                {p.text}
              </span>
            ))}
            {'\n'}
          </span>
        </code>
      ))}
    </pre>
  );
}
