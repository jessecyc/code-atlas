/** What you can do with the project: the author's own list, else the buttons, addresses and commands found in the code. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { HomeResponse } from '@codeatlas/shared';
import { Button, List, Place, Row, Section } from '../../components/ui';
import { targetUrl } from '../../lib/nav';
import { doorCountText, offerList, type OfferRow } from './model';

/** one row more than this would not fit beside the map on a laptop screen */
const SHOWN = 8;

export function Offers({ home, pinnedRev, summaryHasList }: { home: HomeResponse; pinnedRev: string | null; summaryHasList: boolean }) {
  const [all, setAll] = useState(false);
  const offers = offerList(home);
  const rows = offers?.rows ?? [];
  const found = Object.values(home.doorCounts).reduce((sum, n) => sum + n, 0);
  if (!offers && !found) return null;
  const shown = all || rows.length <= SHOWN + 1 ? rows : rows.slice(0, SHOWN);
  return (
    <Section
      title={summaryHasList && offers ? offers.shortTitle : 'What you can do with it'}
      note={
        offers ? (
          <>
            {offers.from}
            {offers.place ? (
              <>
                {' '}
                <Place place={offers.place} />
              </>
            ) : null}
          </>
        ) : null
      }
    >
      {shown.length ? (
        <div className="ov-offers">
          <List columns={2}>
            {shown.map((row) => (
              <OfferItem key={row.key} row={row} projectId={home.project.id} pinnedRev={pinnedRev} />
            ))}
          </List>
        </div>
      ) : null}
      <div className="ov-after-list">
        {shown.length < rows.length ? (
          <Button size="sm" onClick={() => setAll(true)}>
            Show all {rows.length}
          </Button>
        ) : null}
        {found ? (
          <p>
            {found > rows.length || offers?.place ? `In the code: ${doorCountText(home.doorCounts)}. ` : null}
            <Link className="ui-link" to={targetUrl(home.project.id, { type: 'doors' }, pinnedRev)}>
              See everything it can do
            </Link>
          </p>
        ) : null}
      </div>
    </Section>
  );
}

function OfferItem({ row, projectId, pinnedRev }: { row: OfferRow; projectId: string; pinnedRev: string | null }) {
  return (
    <Row
      title={
        <span lang="und" dir="auto" className={row.literal ? 'ov-literal' : undefined}>
          {row.title}
        </span>
      }
      note={
        row.note ? (
          <span lang="und" dir="auto">
            {row.note}
          </span>
        ) : undefined
      }
      to={row.target ? targetUrl(projectId, row.target, pinnedRev) : undefined}
    />
  );
}
