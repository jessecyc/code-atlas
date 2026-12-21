/** Where the idea is in this project: one counted sentence, the lines of code themselves, and the other files. */
import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { ConceptInstance, FileContentResponse, SourceRef } from '@codeatlas/shared';
import { Place, Quote } from '../../components/ui';
import { api, getJson } from '../../lib/api';
import { factRef, isProven, quotedLine } from './ideaModel';

/** shown with their line of code */
const QUOTED = 3;
/** further places that one press adds */
const MORE = 20;

export function IdeaPlaces({ projectId, rev, instance }: { projectId: string; rev: string; instance: ConceptInstance | null }) {
  return (
    <section className="idea-part">
      <h3>In this project</h3>
      {instance && isProven(instance) ? (
        <Found projectId={projectId} rev={rev} instance={instance} />
      ) : (
        <p className="idea-note">CodeAtlas found no line of code that proves this idea is used here. What you read in this panel is general knowledge.</p>
      )}
    </section>
  );
}

function Found({ projectId, rev, instance: { role, refs } }: { projectId: string; rev: string; instance: ConceptInstance }) {
  const [more, setMore] = useState(0);
  const quoted = refs.slice(0, QUOTED);
  const others = refs.slice(QUOTED, QUOTED + more);
  const lineOf = useCodeLines(projectId, rev, quoted);
  return (
    <>
      <p>{role}</p>
      <ul className="idea-places">
        {quoted.map((ref) => {
          const line = lineOf(ref);
          return <li key={key(ref)}>{line ? <Quote small code quote={{ text: line, ref: factRef(ref) }} projectId={projectId} /> : <Place place={ref} projectId={projectId} />}</li>;
        })}
      </ul>
      {others.length ? (
        <ul className="idea-files">
          {others.map((ref) => (
            <li key={key(ref)}>
              <Place place={ref} projectId={projectId} />
            </li>
          ))}
        </ul>
      ) : null}
      {refs.length > QUOTED + more ? (
        <button type="button" className="ui-link" onClick={() => setMore(more + MORE)}>
          Show more places
        </button>
      ) : null}
    </>
  );
}

const key = (ref: SourceRef) => `${ref.path}:${ref.startLine}`;

/** The files are asked for once and shared with the Code page. */
function useCodeLines(projectId: string, rev: string, refs: SourceRef[]): (ref: SourceRef) => string | null {
  const paths = [...new Set(refs.filter((r) => r.status !== 'unavailable' && r.status !== 'stale').map((r) => r.path))];
  const files = useQueries({
    queries: paths.map((path) => ({
      queryKey: ['rev', projectId, rev, 'file', path],
      queryFn: ({ signal }: { signal: AbortSignal }) => getJson<FileContentResponse>(api.file(projectId, rev, path), signal),
      staleTime: 60_000,
    })),
  });
  return (ref) => quotedLine(ref.path, files[paths.indexOf(ref.path)]?.data?.content, ref.startLine);
}
