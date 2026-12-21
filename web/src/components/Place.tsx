/** A place in the project (file and line), and words copied from it. */
import type { ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { FactRef, Quote as QuoteData, SourceRef } from '@codeatlas/shared';
import { placeUrl } from '../lib/nav';
import { Breakable } from '../features/flow/Breakable';
import { Popover } from '../features/project/Popover';

/** "server/index.js:203", "analysis.ipynb, cell 4, line 2" */
export function placeText(ref: FactRef | SourceRef): string {
  if ('cell' in ref && ref.cell) return `${ref.path}, cell ${ref.cell}${ref.cellLine ? `, line ${ref.cellLine}` : ''}`;
  const line = 'line' in ref ? ref.line : ref.startLine;
  return line ? `${ref.path}:${line}` : ref.path;
}

/**
 * Link to the file and line. A reference that no longer points anywhere is shown as text. A long place breaks after a
 * folder ("/"), never inside a name or the line number.
 */
export function Place({ place, label, projectId }: { place: FactRef | SourceRef; label?: ReactNode; projectId?: string }) {
  const params = useParams();
  const [sp] = useSearchParams();
  const text = label ?? <Breakable text={placeText(place)} path />;
  if ('status' in place && (place.status === 'unavailable' || place.status === 'stale')) {
    return <span className="ui-place">{text} (not in this version)</span>;
  }
  return (
    <Link className="ui-place" to={placeUrl(projectId ?? params.projectId ?? '', place, sp.get('rev'))}>
      {text}
    </Link>
  );
}

/** The first place, and a button that lists the others. */
export function Places({ refs, projectId }: { refs: (FactRef | SourceRef)[]; projectId?: string }) {
  const [first, ...rest] = [...new Map(refs.map((r) => [placeText(r), r])).values()];
  if (!first) return null;
  if (!rest.length) return <Place place={first} projectId={projectId} />;
  return (
    <span className="ui-places">
      <Place place={first} projectId={projectId} />
      <Popover trigger={`+${rest.length}`} triggerLabel={`${rest.length} more ${rest.length === 1 ? 'place' : 'places'}`} triggerClassName="ui-link" align="end" title="Also here">
        <ul className="ui-places-list">
          {rest.map((r) => (
            <li key={placeText(r)}>
              <Place place={r} projectId={projectId} />
            </li>
          ))}
        </ul>
      </Popover>
    </span>
  );
}

/** Words copied from the project, unchanged and in their own language. `from` says whose words: "In the author's words". */
export function Quote({ quote, from, small, code, projectId }: { quote: QuoteData; from?: ReactNode; small?: boolean; code?: boolean; projectId?: string }) {
  return (
    <figure className={['ui-quote', small ? 'small' : '', code ? 'code' : ''].filter(Boolean).join(' ')}>
      {/* the language is the author's: "und" keeps the browser from treating it as English */}
      <blockquote lang="und" dir="auto">
        {quote.text}
      </blockquote>
      <figcaption>
        {from}
        <Place place={quote.ref} projectId={projectId} />
      </figcaption>
    </figure>
  );
}
