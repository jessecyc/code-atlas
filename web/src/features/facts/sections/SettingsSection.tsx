/** Settings as a table for somebody who fills them in: the name, the author's explanation, and what happens without it. */
import { KeyRound } from 'lucide-react';
import type { SettingFact } from '@codeatlas/shared';
import { Place, Places } from '../../../components/ui';
import { listText } from '../../../lib/words';
import { FactGaps } from '../FactGroups';
import { FactSentence } from '../FactSentence';
import { withoutSetting, type SettingGroup } from '../model/settings';
import { FactTable } from './FactTable';

const COLUMNS = ['Setting', 'If you leave it out', 'Read here'];

export function SettingsSection({ groups, gaps }: { groups: SettingGroup[]; gaps: Parameters<typeof FactGaps>[0]['gaps'] }) {
  return (
    <>
      <p className="fact-intro">
        Write down only the settings you want to change, usually in a file named <code>.env</code> in the project folder, one per line: <code>NAME=value</code>.
      </p>
      <FactTable
        className="settings"
        caption="Settings"
        columns={COLUMNS}
        groups={groups.map((g) => ({
          id: g.id,
          title: g.title,
          rows: g.settings.map((s) => ({
            id: s.name,
            cells: [<SettingName key="name" setting={s} inTitle={g.file} />, <FactSentence key="without" text={withoutSetting(s)} />, <Places key="place" refs={s.readAt} />],
          })),
        }))}
      />
      <FactGaps gaps={gaps} />
    </>
  );
}

/** `inTitle`: the file that the heading of the group already names */
function SettingName({ setting: s, inTitle }: { setting: SettingFact; inTitle: string | null }) {
  return (
    <>
      <span className="setting-name">
        <FactSentence text={[{ code: s.name }]} />
        {s.looksSecret ? (
          <span className="setting-secret">
            <KeyRound size={13} aria-hidden /> keep secret
          </span>
        ) : null}
        {s.documentedAt ? <Place place={s.documentedAt} label={s.documentedAt.path === inTitle && s.documentedAt.line ? `line ${s.documentedAt.line}` : undefined} /> : null}
      </span>
      {s.authorNote ? (
        <span className="setting-more">
          <FactSentence text={[{ quote: s.authorNote }]} />
        </span>
      ) : null}
      {s.aliases.length ? <span className="setting-more">Also called {listText(s.aliases)}</span> : null}
      {s.whenMissing.kind === 'stops' ? (
        <span className="setting-more">
          Stops with an error in <Place place={s.whenMissing.ref} />
        </span>
      ) : null}
      {s.setAt.length ? (
        <span className="setting-more">
          Given a value in <Places refs={s.setAt} />
        </span>
      ) : null}
    </>
  );
}
