/** Details of what was chosen in the diagram, in the right-hand slot: a part, or everything one line stands for. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Code2, Folder, FolderOpen, X } from 'lucide-react';
import type { ArchEdge, ArchNode, NodeDetailResponse, SourceRef } from '@codeatlas/shared';
import { Button, ErrorState, Place, Quote, Skeleton } from '../../components/ui';
import { errorMessage, isNotFound } from '../../lib/api';
import { targetUrl } from '../../lib/nav';
import { count } from '../../lib/words';
import { ExplainPanel } from '../ask/ExplainPanel';
import { Part } from '../map/BoxPanel';
import { aroundName, capital } from '../map/arrowWords';
import { PartIcon } from './DiagramBoxes';
import { useNodeDetail } from './data';
import { connectionOf, contentsLabel } from './model';
import { OwnName } from './OwnName';
import type { VisibleEdge, VisibleNode } from './types';
import { kindWord, verbsOf } from './words';

function Panel({ title, icon, onClose, children }: { title: ReactNode; icon?: ReactNode; onClose: () => void; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <aside className="drawer map-panel" aria-labelledby="diagram-panel-title" onKeyDown={(e) => e.key === 'Escape' && !e.defaultPrevented && onClose()}>
      <div className="drawer-header">
        {icon}
        <h2 id="diagram-panel-title" ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <Button variant="ghost" icon aria-label="Close the details" onClick={onClose}>
          <X size={17} aria-hidden />
        </Button>
      </div>
      <div className="drawer-body">{children}</div>
    </aside>
  );
}

interface PartPanelProps {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  nodeId: string;
  /** how it is drawn now; undefined when it stands inside a closed box */
  drawn: VisibleNode | undefined;
  nameOf: (n: ArchNode) => string;
  near: boolean;
  onNear: (near: boolean) => void;
  onToggle: () => void;
  onOpen: (nodeId: string) => void;
  onClose: () => void;
}

export function PartPanel({ projectId, rev, pinnedRev, nodeId, drawn, nameOf, near, onNear, onToggle, onOpen, onClose }: PartPanelProps) {
  const detail = useNodeDetail(projectId, rev, nodeId);
  const node = detail.data?.node ?? drawn?.node;
  return (
    <Panel title={node ? nameOf(node) : 'Details'} icon={node ? <PartIcon kind={node.kind} size={19} /> : null} onClose={onClose}>
      {node ? (
        <div className="map-about">
          <p>{[kindWord(node.kind), contentsLabel(drawn?.twin ?? node)].filter(Boolean).join(' · ')}</p>
          <Around breadcrumb={detail.data?.breadcrumb ?? []} onOpen={onOpen} />
          {node.documented ? <Quote quote={{ text: node.documented.text, ref: { path: node.documented.ref.path, line: node.documented.ref.startLine ?? null } }} from="In the author’s words" small /> : null}
        </div>
      ) : null}
      {node ? (
        <div className="ui-actions">
          {drawn?.expandable ? (
            <Button variant="primary" onClick={onToggle}>
              {drawn.open ? <Folder size={15} aria-hidden /> : <FolderOpen size={15} aria-hidden />} {drawn.open ? 'Close it' : 'Show what is inside'}
            </Button>
          ) : null}
          {node.files[0] ? (
            <Link className="btn" to={targetUrl(projectId, { type: 'code', path: node.files[0] }, pinnedRev)}>
              <Code2 size={15} aria-hidden /> Open in code
            </Link>
          ) : null}
          <Button aria-pressed={near} onClick={() => onNear(!near)}>
            {near ? 'Show everything again' : 'Only what is connected'}
          </Button>
        </div>
      ) : null}
      {node ? <ExplainPanel projectId={projectId} rev={rev} subject={{ type: 'node', nodeId }} title="Explain this part" /> : null}
      {detail.data ? (
        <>
          <Connections title="What it uses" node={detail.data.node} connections={detail.data.outgoing} nameOf={nameOf} onOpen={onOpen} />
          <Connections title="What uses it" node={detail.data.node} connections={detail.data.incoming} incoming nameOf={nameOf} onOpen={onOpen} />
          <OwnName key={nodeId} projectId={projectId} rev={rev} nodeId={nodeId} name={detail.data.node.name} />
        </>
      ) : detail.isPending ? (
        <Skeleton lines={6} label="Opening the details" />
      ) : isNotFound(detail.error) ? (
        <p>This part is not in this version of the project.</p>
      ) : (
        <ErrorState title="The details could not be opened" {...errorMessage(detail.error)} onRetry={() => void detail.refetch()} />
      )}
    </Panel>
  );
}

/** "In backend/ > notes/": the boxes around a part, each one a way there */
function Around({ breadcrumb, onOpen }: { breadcrumb: NodeDetailResponse['breadcrumb']; onOpen: (nodeId: string) => void }) {
  const around = breadcrumb.slice(1, -1);
  if (!around.length) return null;
  return (
    <p>
      In{' '}
      {around.map((b, i) => (
        <span key={b.id}>
          {i ? ' / ' : null}
          <button type="button" className="ui-link" onClick={() => onOpen(b.id)}>
            {b.name}
          </button>
        </span>
      ))}
    </p>
  );
}

const SHOWN = 8;
const isProven = (e: ArchEdge): boolean => e.kind !== 'configures' && (e.evidence.status === 'source-confirmed' || e.evidence.status === 'runtime-observed');

function Connections({ title, node, connections, incoming, nameOf, onOpen }: { title: string; node: ArchNode; connections: NodeDetailResponse['incoming']; incoming?: boolean; nameOf: (n: ArchNode) => string; onOpen: (nodeId: string) => void }) {
  const [all, setAll] = useState(false);
  const byOther = new Map<string, { other: ArchNode; edges: ArchEdge[] }>();
  for (const { edge, node: other } of connections) {
    if (!isProven(edge)) continue;
    const known = byOther.get(other.id);
    if (known) known.edges.push(edge);
    else byOther.set(other.id, { other, edges: [edge] });
  }
  const list = [...byOther.values()];
  if (!list.length) return null;
  return (
    <Part title={title} note={list.length > SHOWN ? String(list.length) : undefined}>
      <ul className="map-connections">
        {(all ? list : list.slice(0, SHOWN)).map(({ other, edges }) => {
          const verbs = verbsOf(edges, incoming ? node : other);
          const [before, after] = aroundName(verbs[0]);
          const ref = edges.flatMap((e) => e.evidence.refs)[0];
          const name = (
            <button type="button" className="ui-link" onClick={() => onOpen(other.id)}>
              {nameOf(other)}
            </button>
          );
          return (
            <li key={other.id}>
              <span>
                {incoming ? (
                  <>
                    {name} {before} it {after}
                  </>
                ) : (
                  <>
                    {capital(before)} {name} {after}
                  </>
                )}
                {verbs.length > 1 ? <span className="map-detail"> (also: {verbs.slice(1).join(', ')})</span> : null}
              </span>
              {ref ? <Place place={ref} /> : null}
            </li>
          );
        })}
      </ul>
      {list.length > SHOWN ? (
        <button type="button" className="ui-link" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${list.length}`}
        </button>
      ) : null}
    </Part>
  );
}

const SHOWN_PLACES = 12;

interface LinePanelProps {
  projectId: string;
  rev: string;
  line: VisibleEdge;
  from: string;
  to: string;
  onOpen: (nodeId: string) => void;
  onClose: () => void;
}

/** Every place in the code behind one line. */
export function LinePanel({ projectId, rev, line, from, to, onOpen, onClose }: LinePanelProps) {
  const [all, setAll] = useState(false);
  const places = placesOf(line.underlying);
  const connection = connectionOf(line);
  return (
    <Panel
      title={
        <>
          {from} <ArrowRight size={16} aria-label="to" /> {to}
        </>
      }
      onClose={onClose}
    >
      <ul className="map-connections">
        {line.verbs.map((verb) => {
          const [before, after] = aroundName(verb);
          return (
            <li key={verb}>
              <button type="button" className="ui-link" onClick={() => onOpen(line.source)}>
                {from}
              </button>{' '}
              {before}{' '}
              <button type="button" className="ui-link" onClick={() => onOpen(line.target)}>
                {to}
              </button>{' '}
              {after}
            </li>
          );
        })}
      </ul>
      {connection ? <ExplainPanel projectId={projectId} rev={rev} subject={{ type: 'edge', edgeId: connection }} title="Explain this connection" /> : null}
      <Part title="Where this is in the code" note={count(places.length, 'place')}>
        <ul className="map-places">
          {(all ? places : places.slice(0, SHOWN_PLACES)).map((r) => (
            <li key={`${r.path}:${r.startLine}`}>
              <Place place={r} />
            </li>
          ))}
        </ul>
        {places.length > SHOWN_PLACES ? (
          <button type="button" className="ui-link" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show all ${places.length}`}
          </button>
        ) : null}
      </Part>
    </Panel>
  );
}


function placesOf(edges: ArchEdge[]): SourceRef[] {
  const places = new Map(edges.flatMap((e) => e.evidence.refs).map((r) => [`${r.path}:${r.startLine}`, r] as const));
  return [...places.values()].sort((a, b) => a.path.localeCompare(b.path) || (a.startLine ?? 0) - (b.startLine ?? 0));
}
