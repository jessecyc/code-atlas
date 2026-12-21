/** Below the map: what is in the project but not part of the running app, each with the reason. */
import { useLocation } from 'react-router-dom';
import type { StartMap } from '@codeatlas/shared';
import { List, Row, Section } from '../../components/ui';
import { count } from '../../lib/words';
import { placeSearch } from './address';

export function AlsoInProject({ asides }: { asides: StartMap['asides'] }) {
  const { search } = useLocation();
  if (!asides.length) return null;
  return (
    <Section title="Also in this project" note="These are not on the map. Each one says why.">
      <List columns={asides.length > 1 ? 2 : 1}>
        {asides.map((a) => (
          <Row
            key={a.id}
            title={a.title}
            note={
              <>
                {a.why}
                {a.folder !== `${a.title}/` ? <span className="map-aside-folder">{a.folder}</span> : null}
              </>
            }
            end={count(a.files, 'file')}
            to={{ search: placeSearch(search, { boxId: a.id, inside: true }) }}
          />
        ))}
      </List>
    </Section>
  );
}
