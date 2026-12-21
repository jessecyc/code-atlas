/** Files that use a part directly, for "what would I have to look at if I changed this?" */
import { useState } from 'react';
import type { MapBoxResponse } from '@codeatlas/shared';
import { Place } from '../../components/ui';
import { count } from '../../lib/words';

const SHOWN = 5;

export function UsedDirectly({ users: { direct, indirectFiles } }: { users: MapBoxResponse['ifYouChange'] }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="map-places">
        {(all ? direct : direct.slice(0, SHOWN)).map((r) => (
          <li key={r.path}>
            <Place place={r} />
          </li>
        ))}
      </ul>
      {direct.length > SHOWN ? (
        <button type="button" className="ui-link" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${direct.length}`}
        </button>
      ) : null}
      {indirectFiles ? (
        <p className="map-note">
          {count(indirectFiles, 'more file uses', 'more files use')} it through {direct.length === 1 ? 'this one' : 'these'}.
        </p>
      ) : null}
    </>
  );
}
