/** The facts about one entry: what is said on the left, what was found in the middle, its place on the right. */
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Fact, Index } from '../../components/ui';
import { useProjectParams } from '../../lib/hooks';
import { Breakable } from '../flow/Breakable';
import { targetUrl } from '../../lib/nav';
import { doorSearch } from './address';
import type { FactItem, FactRow } from './doorFacts';

const ITEMS_SHOWN = 3;

export function DoorFactsList({ rows }: { rows: FactRow[] }) {
  return (
    <div className="door-facts">
      {rows.map((row) => (
        <DoorFactRow key={row.label} row={row} />
      ))}
    </div>
  );
}

function DoorFactRow({ row: { label, items } }: { row: FactRow }) {
  const [all, setAll] = useState(false);
  const left = items.length - ITEMS_SHOWN;
  // a single further line takes no more room than the button
  const shown = all || left <= 1 ? items : items.slice(0, ITEMS_SHOWN);
  return (
    <div className="door-fact-row">
      <h3>{label}</h3>
      <div>
        <Index label={label}>
          {shown.map((item) => (
            <Fact key={`${item.text} ${item.refs[0]?.path} ${item.refs[0]?.line}`} what={<What item={item} />} note={item.note || item.more ? <Note item={item} /> : undefined} refs={item.refs} />
          ))}
        </Index>
        {shown.length < items.length ? (
          <button type="button" className="ui-link" onClick={() => setAll(true)}>
            Show {left} more
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Note({ item: { note, more } }: { item: FactItem }) {
  return (
    <>
      {note}
      {more ? <More more={more} /> : null}
    </>
  );
}

function What({ item: { text, code, doorId, boxId } }: { item: FactItem }) {
  const { projectId, rev, pinned } = useProjectParams();
  const [sp] = useSearchParams();
  const name = { className: code ? 'door-literal' : undefined, lang: 'und', dir: 'auto' };
  const shown = code ? <Breakable text={text} /> : text;
  return (
    <>
      {doorId ? (
        <Link {...name} to={{ search: doorSearch(sp, doorId) }}>
          {shown}
        </Link>
      ) : (
        <span {...name}>{shown}</span>
      )}
      {boxId ? (
        <Link className="ui-link" to={targetUrl(projectId, { type: 'map', boxId }, pinned ? rev : null)}>
          Show on the map
        </Link>
      ) : null}
    </>
  );
}

function More({ more: { summary, lines } }: { more: NonNullable<FactItem['more']> }) {
  return (
    <details>
      <summary>{summary}</summary>
      <ul className="door-more" lang="und" dir="auto">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </details>
  );
}
