/** What was found but is not in the list above, with the reason and the true count. */
import type { Door, DoorsResponse } from '@codeatlas/shared';
import { Section } from '../../components/ui';
import { count } from '../../lib/words';
import { byArea } from './entries';
import { DoorRows } from './DoorRows';

interface Props {
  groups: DoorsResponse['hiddenGroups'];
  /** the entries to show: all of them, or those that match a search */
  doors: Door[];
  searching: boolean;
}

export function LeftOut({ groups, doors, searching }: Props) {
  const shown = groups.map((g) => ({ ...g, doors: doors.filter((d) => d.hidden === g.reason) })).filter((g) => g.doors.length);
  if (!shown.length) return null;
  return (
    <Section
      title={searching ? 'Found among what is left out' : 'Left out of the list'}
      note="Also found in the code, but not something the project does for a person or another program."
    >
      <div className="doors-left-out">
        {shown.map((g) => (
          <details key={`${g.reason} ${searching}`} open={searching && shown.length === 1}>
            <summary>{searching ? `${g.text} ${count(g.doors.length, 'of them matches', 'of them match')}.` : g.text}</summary>
            <DoorRows groups={byArea(g.doors)} />
          </details>
        ))}
      </div>
    </Section>
  );
}
