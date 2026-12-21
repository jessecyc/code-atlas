/**
 * The details of one part, in the right-hand slot: what it is, what the author says about it, what it works with, what
 * it answers, what is inside and what uses it. Everything is read from the code; the AI text is one clearly marked piece.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Code2, FolderOpen, X } from 'lucide-react';
import type { MapBox, MapBoxResponse, StartMap } from '@codeatlas/shared';
import { Button, ErrorState, Place, Quote, Skeleton } from '../../components/ui';
import { errorMessage, isNotFound } from '../../lib/api';
import { useMapBox, useProjectParams } from '../../lib/hooks';
import { placeUrl, targetUrl } from '../../lib/nav';
import { count } from '../../lib/words';
import { useUi } from '../../state/ui';
import { Breakable } from '../flow/Breakable';
import { placeSearch } from './address';
import { aroundName, capital } from './arrowWords';
import { BoxIcon } from './boxIcons';
import { OpeningWords } from './OpeningWords';
import { PartAiText } from './PartAiText';
import { useTwinQuote } from './twins';
import { UsedDirectly } from './UsedDirectly';

interface Props {
  boxId: string;
  map: StartMap;
  onOpen: (boxId: string) => void;
  onClose: () => void;
}

export function BoxPanel({ boxId, map, onOpen, onClose }: Props) {
  const { projectId, rev } = useProjectParams();
  const { search } = useLocation();
  const details = useMapBox(projectId, rev, boxId);
  const asking = useUi((s) => s.askOpen);
  const heading = useRef<HTMLHeadingElement>(null);
  const box = map.boxes.find((b) => b.id === boxId) ?? details.data?.box;

  // the details may stand far from the box that was pressed
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  // one panel at a time: a question or an idea takes the place of the details, and gives it back
  if (asking || new URLSearchParams(search).has('concept')) return null;
  return (
    <aside className="drawer map-panel" aria-labelledby="map-panel-title" onKeyDown={(e) => e.key === 'Escape' && !e.defaultPrevented && onClose()}>
      <div className="drawer-header">
        {box ? <BoxIcon box={box} size={20} /> : null}
        <h2 id="map-panel-title" ref={heading} tabIndex={-1}>
          {box?.title ?? 'Details'}
        </h2>
        <Button variant="ghost" icon aria-label="Close the details" onClick={onClose}>
          <X size={17} aria-hidden />
        </Button>
      </div>
      <div className="drawer-body">
        {box ? <AboutBox box={box} /> : null}
        {details.data ? (
          <Details data={details.data} onOpen={onOpen} />
        ) : details.isPending ? (
          <Skeleton lines={6} label="Opening the details" />
        ) : isNotFound(details.error) ? (
          <p>This part is not in this version of the project.</p>
        ) : (
          <ErrorState title="The details could not be opened" {...errorMessage(details.error)} onRetry={() => void details.refetch()} />
        )}
      </div>
    </aside>
  );
}

function AboutBox({ box }: { box: MapBox }) {
  // the files themselves are listed further down, together with the tests
  const facts = box.facts.filter((f) => !f.startsWith('used in '));
  return (
    <div className="map-about">
      {box.sub ? <p>{box.sub}</p> : null}
      {facts.length ? <p>{facts.join(' · ')}</p> : null}
      {box.quote ? <Quote quote={box.quote} from="In the author’s words" small /> : null}
    </div>
  );
}

function Details({ data, onOpen }: { data: MapBoxResponse; onOpen: (boxId: string) => void }) {
  const { projectId, rev, pinned } = useProjectParams();
  const { search } = useLocation();
  const { box, contents, fileCount, ifYouChange } = data;
  const inside = placeSearch(search, { boxId: box.id, inside: true });
  return (
    <>
      <div className="ui-actions">
        {contents.length ? (
          <Link className="btn primary" to={{ search: inside }}>
            <FolderOpen size={15} aria-hidden /> Look inside
          </Link>
        ) : null}
        {box.proof.length ? (
          <Link className="btn" to={placeUrl(projectId, box.proof[0], pinned ? rev : null)}>
            <Code2 size={15} aria-hidden /> Open in code
          </Link>
        ) : null}
      </div>
      <PartAiText box={box} />
      {box.versions.length ? <Versions box={box} /> : null}
      <WorksWith box={box} connections={data.connections} onOpen={onOpen} />
      <Answers doors={data.doors} pinnedRev={pinned ? rev : null} />
      {contents.length && !box.versions.length ? (
        <Part title="What is inside" note={count(fileCount, 'file')}>
          <ul className="map-names">
            {contents.slice(0, 12).map((c) => (
              <li key={c.id} className={c.kind === 'folder' && c.quote ? 'told' : undefined}>
                <Link className="ui-place" to={c.kind === 'folder' ? { search: placeSearch(search, { boxId: box.id, folder: c.path }) } : targetUrl(projectId, { type: 'code', path: c.path }, pinned ? rev : null)}>
                  {c.name}
                </Link>
                {c.kind === 'folder' ? <OpeningWords row={c} /> : null}
              </li>
            ))}
            {contents.length > 12 ? (
              <li>
                <Link className="ui-link" to={{ search: inside }}>
                  {contents.length - 12} more
                </Link>
              </li>
            ) : null}
          </ul>
        </Part>
      ) : null}
      {ifYouChange.direct.length ? (
        <Part title={fileCount ? 'What uses it directly' : 'Where it is used'} note={count(ifYouChange.direct.length, 'file')}>
          {fileCount ? <p className="map-note">Look at these first when this part changes.</p> : null}
          <UsedDirectly users={ifYouChange} />
        </Part>
      ) : null}
    </>
  );
}

/** A small section of the panel. */
export function Part({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="map-part">
      <h3>
        {title}
        {note ? <span>{note}</span> : null}
      </h3>
      {children}
    </section>
  );
}

/** Two programs that do the same job: both, and what the code says about why. */
function Versions({ box }: { box: MapBox }) {
  const { search } = useLocation();
  const quote = useTwinQuote(box);
  return (
    <Part title="Two versions of the same thing">
      <ul className="map-versions">
        {box.versions.map((v) => (
          <li key={v.id}>
            <Link className="ui-link" to={{ search: placeSearch(search, { boxId: box.id, folder: v.folder.replace(/\/$/, '') }) }}>{v.title}</Link>
            <span className="ui-place">
              <Breakable text={v.folder} path />
            </span>
          </li>
        ))}
      </ul>
      {quote ? <Quote quote={quote} from="In the author’s words" small /> : null}
    </Part>
  );
}

function WorksWith({ box, connections, onOpen }: { box: MapBox; connections: MapBoxResponse['connections']; onOpen: (boxId: string) => void }) {
  if (!connections.length) return null;
  const inOrder = [...connections].sort((a, b) => Number(a.direction === 'used-by') - Number(b.direction === 'used-by'));
  return (
    <Part title="What it works with">
      <ul className="map-connections">
        {inOrder.map((c) => {
          const [before, after] = aroundName(c.verb);
          const other = (
            <button type="button" className="ui-link" onClick={() => onOpen(c.boxId)}>
              {c.title}
            </button>
          );
          return (
            <li key={`${c.direction} ${c.boxId}`}>
              <span>
                {c.direction === 'uses' ? (
                  <>
                    {capital(before)} {other} {after}
                  </>
                ) : (
                  <>
                    {other} {before} {box.column === 'people' ? 'them' : 'it'} {after}
                  </>
                )}
                {c.detail ? <span className="map-detail"> ({c.detail})</span> : null}
              </span>
              {c.proof.length ? <Place place={c.proof[0]} /> : null}
            </li>
          );
        })}
      </ul>
    </Part>
  );
}

const SHOWN_DOORS = 4;

function Answers({ doors, pinnedRev }: { doors: MapBoxResponse['doors']; pinnedRev: string | null }) {
  const { projectId } = useProjectParams();
  if (!doors.total) return null;
  return (
    <Part
      title="What it can do"
      note={
        doors.total > SHOWN_DOORS ? (
          <Link className="ui-link" to={targetUrl(projectId, { type: 'doors' }, pinnedRev)}>
            All {count(doors.total, 'thing')} that start here
          </Link>
        ) : undefined
      }
    >
      <ul className="map-doors">
        {doors.sample.slice(0, SHOWN_DOORS).map((d) => (
          <li key={d.id}>
            <Link className="ui-link" to={targetUrl(projectId, { type: 'door', doorId: d.id }, pinnedRev)}>{d.label}</Link>
            {d.literal !== d.label ? <span>{d.literal}</span> : null}
          </li>
        ))}
      </ul>
    </Part>
  );
}
