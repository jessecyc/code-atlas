import { versionWords, type LibraryFact } from '@codeatlas/shared';
import { Place } from '../../../components/ui';
import { count } from '../../../lib/words';
import { FactSentence } from '../FactSentence';
import { FileLink } from '../FileLink';
import type { LibraryGroup } from '../model/code';
import { FactTable } from './FactTable';

/** Ready-made code the project installs: the version it asks for, the one it gets, and where it is used. */
export function LibrariesSection({ groups }: { groups: LibraryGroup[] }) {
  const all = groups.flatMap((g) => g.libraries);
  const exact = all.some((l) => l.installed);
  const unused = all.some((l) => l.usedInFiles === 0 && l.ecosystem !== 'other');
  return (
    <>
      <FactTable
        className={exact ? 'libraries exact' : 'libraries'}
        caption="Libraries"
        columns={['Library', 'Version', ...(exact ? ['Exact version'] : []), 'Used in', 'Listed in']}
        groups={groups.map((g) => ({
          id: g.id,
          title: g.title,
          rows: g.libraries.map((l) => ({
            id: `${l.ecosystem}:${l.name}:${l.listedAt?.path ?? ''}`,
            cells: [
              <FactSentence key="name" text={[{ strong: l.name }]} />,
              l.version ? <span key="version">{versionWords(l.version)}</span> : <span key="version" className="muted">any</span>,
              ...(exact ? [l.installed ? <span key="exact">{l.installed}</span> : null] : []),
              <UsedIn key="used" library={l} />,
              l.listedAt ? <Place key="listed" place={l.listedAt} /> : null,
            ],
          })),
        }))}
      />
      {unused ? <p className="fact-about">“Not imported” means that no file asks for the library by name at its top. It can still be used, for example by a command or by another library.</p> : null}
    </>
  );
}

function UsedIn({ library: l }: { library: LibraryFact }) {
  if (l.ecosystem === 'other') return null; // uses are only read for JavaScript and Python
  if (!l.firstUse || !l.usedInFiles) return <span className="muted">Not imported</span>;
  return (
    <span className="library-use">
      {count(l.usedInFiles, 'file')}
      <FileLink place={l.firstUse}>{l.usedInFiles > 1 ? 'See the first' : 'See it'}</FileLink>
    </span>
  );
}
