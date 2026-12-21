/** "Look inside": the folders and files of one part as they are on disk, each with its author's opening sentence. */
import { Fragment } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronRight, FileText, Folder } from 'lucide-react';
import type { Door, MapBox, MapBoxResponse, MapBoxRow } from '@codeatlas/shared';
import { EmptyState, ErrorState, List, ListSkeleton, PageHead, Quote, Row, Section } from '../../components/ui';
import { errorMessage, isNotFound } from '../../lib/api';
import { useMapBox, useProjectParams } from '../../lib/hooks';
import { targetUrl } from '../../lib/nav';
import { count } from '../../lib/words';
import { placeSearch } from './address';
import { OpeningWords } from './OpeningWords';
import { useTwinQuote } from './twins';
import { UsedDirectly } from './UsedDirectly';

export function InsideBox({ boxId, folder }: { boxId: string; folder: string | null }) {
  const { projectId, rev } = useProjectParams();
  const { search } = useLocation();
  const box = useMapBox(projectId, rev, boxId, folder);
  if (box.data) return <Inside data={box.data} folder={folder} />;
  return (
    <div className="ui-page">
      {box.isPending ? (
        <ListSkeleton rows={6} label="Looking inside" />
      ) : isNotFound(box.error) ? (
        <EmptyState
          title="This is not in this version of the project"
          action={
            <Link className="btn" to={{ search: placeSearch(search, {}) }}>
              Back to the map
            </Link>
          }
        >
          It may have been renamed or removed since the link was made.
        </EmptyState>
      ) : (
        <ErrorState title="The contents could not be opened" {...errorMessage(box.error)} onRetry={() => void box.refetch()} />
      )}
    </div>
  );
}

function Inside({ data, folder }: { data: MapBoxResponse; folder: string | null }) {
  const { projectId, rev, pinned } = useProjectParams();
  const { box, breadcrumb, contents, doors, fileCount, ifYouChange } = data;
  const pinnedRev = pinned ? rev : null;
  const version = box.versions.find((v) => v.folder === `${folder}/`);
  const lines = contents.reduce((n, c) => n + c.lines, 0);
  const about = [version?.title, folder ? null : box.sub, count(fileCount, 'file'), count(lines, 'line')].filter(Boolean).join(' · ');
  return (
    <div className="ui-page">
      <Breadcrumb crumbs={breadcrumb} />
      <PageHead title={breadcrumb[breadcrumb.length - 1].title} lede={about} />
      {!folder && box.versions.length ? <BothVersions box={box} /> : null}
      {contents.length ? (
        <Section title="What is inside" note={contents.some((c) => c.quote) ? 'Sentences in quotation marks are the author’s own, from the start of the file.' : undefined}>
          <List>
            {contents.map((row) => (
              <ContentsRow key={row.id} row={row} boxId={box.id} version={box.versions.find((v) => v.folder === `${row.path}/`)?.title} pinnedRev={pinnedRev} />
            ))}
          </List>
        </Section>
      ) : (
        <EmptyState title="No files of its own">It is used by other parts of the project and is not made of files.</EmptyState>
      )}
      {doors.total ? (
        <Section
          title="What it can do"
          actions={
            <Link className="ui-link" to={targetUrl(projectId, { type: 'doors' }, pinnedRev)}>
              See everything
            </Link>
          }
          note={doors.total > doors.sample.length ? `${doors.sample.length} of ${doors.total} things that start here.` : undefined}
        >
          <List columns={2}>
            {doors.sample.map((d) => (
              <Row key={d.id} title={d.label} note={<DoorNote door={d} />} to={targetUrl(projectId, { type: 'door', doorId: d.id }, pinnedRev)} />
            ))}
          </List>
        </Section>
      ) : null}
      {ifYouChange.direct.length ? (
        <Section title="What uses it directly" note="Look at these files first when something in here changes." actions={count(ifYouChange.direct.length, 'file')}>
          <UsedDirectly users={ifYouChange} />
        </Section>
      ) : null}
    </div>
  );
}

function DoorNote({ door }: { door: Door }) {
  return (
    <>
      {door.literal !== door.label ? <span className="map-literal">{door.literal}</span> : null}
      {door.rankReason}
    </>
  );
}

function Breadcrumb({ crumbs }: { crumbs: MapBoxResponse['breadcrumb'] }) {
  const { search } = useLocation();
  return (
    <nav className="map-crumbs" aria-label="Where you are">
      <ol>
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          const to = c.boxId ? placeSearch(search, { boxId: c.boxId, folder: c.folder, inside: true }) : placeSearch(search, { boxId: crumbs[1]?.boxId });
          return (
            <Fragment key={`${c.boxId} ${c.folder}`}>
              <li>{last ? <span aria-current="page">{c.title}</span> : <Link to={{ search: to }}>{c.boxId ? c.title : 'Map'}</Link>}</li>
              {last ? null : (
                <li aria-hidden>
                  <ChevronRight size={14} />
                </li>
              )}
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}

function ContentsRow({ row, boxId, version, pinnedRev }: { row: MapBoxRow; boxId: string; version?: string; pinnedRev: string | null }) {
  const { projectId } = useProjectParams();
  const { search } = useLocation();
  const isFolder = row.kind === 'folder';
  const Icon = isFolder ? Folder : FileText;
  return (
    <Row
      lead={<Icon size={17} aria-hidden />}
      title={version ? `${row.name} (${version})` : row.name}
      note={
        row.quote || row.badges.length ? (
          <>
            <OpeningWords row={row} />
            {row.badges.length ? <span className="map-badges">{row.badges.join(' · ')}</span> : null}
          </>
        ) : undefined
      }
      end={isFolder ? count(row.files, 'file') : count(row.lines, 'line')}
      to={isFolder ? { search: placeSearch(search, { boxId, folder: row.path }) } : targetUrl(projectId, { type: 'code', path: row.path }, pinnedRev)}
    />
  );
}

/** Two programs that answer the same addresses: what the code says about it. */
function BothVersions({ box }: { box: MapBox }) {
  const quote = useTwinQuote(box);
  return (
    <div className="map-twins">
      <p>Each folder holds its own version of this part. {box.facts[0]}.</p>
      {quote ? <Quote quote={quote} from="In the author’s words" small /> : null}
    </div>
  );
}
