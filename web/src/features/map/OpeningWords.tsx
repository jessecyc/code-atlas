/** The author's opening sentence of a file. A folder has none of its own: it shows the one of a file in it, by its name. */
import type { MapBoxRow } from '@codeatlas/shared';

export function OpeningWords({ row: { kind, quote } }: { row: Pick<MapBoxRow, 'kind' | 'quote'> }) {
  if (!quote) return null;
  return (
    <span className="map-opening" title={quote.text}>
      {kind === 'folder' ? `${quote.ref.path.split('/').pop()}: ` : ''}
      <span lang="und" dir="auto">
        “{quote.text}”
      </span>
    </span>
  );
}
