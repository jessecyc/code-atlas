/** Everything the project can do: search, then what is on screen, what the server answers and what is typed. */
import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import type { DoorsResponse } from '@codeatlas/shared';
import { Button, EmptyState, PageHead, Section, Segmented } from '../../components/ui';
import { useProjectParams } from '../../lib/hooks';
import { targetUrl } from '../../lib/nav';
import { patched } from './address';
import { byArea, findDoors, firstRows, listLede, sectionsOf, type DoorSection } from './entries';
import { DoorRows } from './DoorRows';
import { LeftOut } from './LeftOut';
import { TwinServersFact } from './TwinServersFact';

/** rows per section while everything is shown */
const FIRST_ROWS = 10;
const EVERYTHING = 'all';

export function DoorList({ data, lastOpened }: { data: DoorsResponse; lastOpened: string | null }) {
  const [sp, setSp] = useSearchParams();
  const query = sp.get('q') ?? '';
  const searching = query.trim() !== '';
  const sections = sectionsOf(data.doors);
  const show = sections.find((s) => s.id === sp.get('show'))?.id ?? null;
  const setParam = (key: 'q' | 'show', value: string | null) => setSp((now) => patched(now, { [key]: value }).slice(1), { replace: true });

  const found = findDoors(data.doors, query);
  const foundSections = sectionsOf(found);
  const inView = foundSections.filter((s) => !show || s.id === show);
  const hidden = found.filter((d) => d.hidden);
  const page = useReturnTo(lastOpened);

  if (!sections.length && !data.hiddenGroups.length) return <NothingFound />;
  return (
    <div className="ui-page doors-list" ref={page}>
      <PageHead title="What it can do" lede={listLede(data.doors)} />
      <div className="doors-tools">
        <label className="doors-search">
          <Search size={16} aria-hidden />
          <input
            className="input"
            type="search"
            value={query}
            placeholder="Find a button, address, command or file"
            aria-label="Find a button, address, command or file"
            onChange={(e) => setParam('q', e.target.value)}
          />
        </label>
        {sections.length > 1 ? (
          <Segmented
            label="What to show"
            options={[{ value: EVERYTHING, label: 'Everything' }, ...sections.map((s) => ({ value: s.id, label: <SectionChoice section={s} found={foundSections.find((f) => f.id === s.id)} /> }))]}
            value={show ?? EVERYTHING}
            onChange={(value) => setParam('show', value === EVERYTHING ? null : value)}
          />
        ) : null}
      </div>
      {inView.map((section) => (
        <DoorsSection
          key={section.id}
          section={section}
          // a search and a chosen section show everything they have
          limit={searching || show || sections.length === 1 ? null : FIRST_ROWS}
          twins={section.id === 'address' && !searching ? data.twins : []}
          onShowAll={() => setParam('show', section.id)}
        />
      ))}
      {searching && !inView.length ? <NoMatch query={query} elsewhere={foundSections.length > 0 || hidden.length > 0} onClear={() => setSp((now) => patched(now, { q: null, show: null }).slice(1), { replace: true })} /> : null}
      {show && !searching ? null : <LeftOut groups={data.hiddenGroups} doors={hidden} searching={searching} />}
    </div>
  );
}

function SectionChoice({ section, found }: { section: DoorSection; found: DoorSection | undefined }) {
  return (
    <>
      {section.title} <span className="doors-count">{found?.doors.length ?? 0}</span>
    </>
  );
}

function DoorsSection({ section, limit, twins, onShowAll }: { section: DoorSection; limit: number | null; twins: DoorsResponse['twins']; onShowAll: () => void }) {
  const all = byArea(section.doors);
  const { groups, left } = limit ? firstRows(all, limit) : { groups: all, left: 0 };
  return (
    <Section title={section.title} note={section.note}>
      {twins.map((t) => (
        <TwinServersFact key={t.a.title} twins={t} />
      ))}
      <DoorRows groups={groups} />
      {left ? (
        <Button className="doors-more" onClick={onShowAll}>
          Show all {section.doors.length}
        </Button>
      ) : null}
    </Section>
  );
}

function NoMatch({ query, elsewhere, onClear }: { query: string; elsewhere: boolean; onClear: () => void }) {
  return (
    <EmptyState title={`Nothing here is called “${query.trim()}”`} action={<Button onClick={onClear}>Show everything</Button>}>
      {elsewhere ? 'There are matches in another part of this page.' : 'Try part of a button text, an address, a command or a file name.'}
    </EmptyState>
  );
}

function NothingFound() {
  const { projectId, rev, pinned } = useProjectParams();
  return (
    <div className="ui-page">
      <PageHead title="What it can do" />
      <EmptyState
        title="No buttons, addresses or commands were found"
        action={
          <Link className="btn" to={targetUrl(projectId, { type: 'map' }, pinned ? rev : null)}>
            Open the map
          </Link>
        }
      >
        This project may be a library that other programs use, or only data. The map shows its parts.
      </EmptyState>
    </div>
  );
}

/** Coming back from an entry: the list stands where it was left, at that entry. */
function useReturnTo(doorId: string | null) {
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!doorId) return;
    const links = [...(page.current?.querySelectorAll<HTMLAnchorElement>('a.ui-row-title') ?? [])];
    const link = links.find((a) => new URL(a.href).searchParams.get('door') === doorId);
    link?.scrollIntoView({ block: 'center' });
    link?.focus({ preventScroll: true });
    // only when the list appears again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return page;
}
