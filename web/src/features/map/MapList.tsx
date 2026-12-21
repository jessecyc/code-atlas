/** The same map as text: every part under the heading of its column, with what it does in sentences. */
import { MAP_COLUMNS, type MapArrow, type MapBox, type StartMap } from '@codeatlas/shared';
import { List, Row } from '../../components/ui';
import { aroundName, capital } from './arrowWords';
import { BoxIcon } from './boxIcons';

const groupsOf = (map: StartMap) => MAP_COLUMNS.map((c) => ({ ...c, boxes: map.boxes.filter((b) => b.column === c.id) })).filter((g) => g.boxes.length);

export function MapList({ map, selectedId, onSelect }: { map: StartMap; selectedId: string | null; onSelect?: (boxId: string | null) => void }) {
  return (
    <div className="map-list">
      {groupsOf(map).map((g) => (
        <section key={g.id} aria-label={g.label}>
          <h2>{g.label}</h2>
          <List>
            {g.boxes.map((b) => (
              <Row
                key={b.id}
                lead={<BoxIcon box={b} />}
                title={b.title}
                note={<ListNote map={map} box={b} />}
                onOpen={onSelect ? () => onSelect(b.id) : undefined}
                current={b.id === selectedId}
              />
            ))}
          </List>
        </section>
      ))}
    </div>
  );
}

function ListNote({ map, box }: { map: StartMap; box: MapBox }) {
  const about = [box.sub, ...box.facts].filter(Boolean).join(' · ');
  const arrows = map.arrows.filter((a) => a.from === box.id);
  return (
    <>
      {about ? <span className="map-list-about">{about}</span> : null}
      {arrows.map((a) => (
        <ArrowLine key={a.id} arrow={a} to={map.boxes.find((b) => b.id === a.to)?.title ?? ''} />
      ))}
    </>
  );
}

/** "Asks **Server** for data (32 addresses)" */
function ArrowLine({ arrow, to }: { arrow: Pick<MapArrow, 'verb' | 'detail'>; to: string }) {
  const [before, after] = aroundName(arrow.verb);
  return (
    <span className="map-list-arrow">
      {capital(before)} <strong>{to}</strong> {after}
      {arrow.detail ? ` (${arrow.detail})` : null}
    </span>
  );
}

/** For narrow places: only which parts there are. */
export function MapSummary({ map }: { map: StartMap }) {
  return (
    <dl className="map-summary">
      {groupsOf(map).map((g) => (
        <div key={g.id}>
          <dt>{g.label}</dt>
          {g.boxes.map((b) => (
            <dd key={b.id}>
              <BoxIcon box={b} size={16} />
              {b.title}
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}
