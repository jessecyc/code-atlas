/**
 * Detailed diagram (Map > Detailed diagram, ?view=diagram): the big parts, folders and files that were read, and
 * the connections a line of code shows. One row of controls; choosing a part or a line opens its details in the
 * right-hand slot. Everything is kept in the address (features/graph/address.ts), so a link opens the same view.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ReactFlowProvider } from '@xyflow/react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import type { ArchNode, NodeDetailResponse } from '@codeatlas/shared';
import { EmptyState, ErrorState, Segmented, Skeleton } from '../components/ui';
import { api, errorMessage, getJson } from '../lib/api';
import { useProjectParams, useReducedMotion } from '../lib/hooks';
import { targetUrl } from '../lib/nav';
import { count } from '../lib/words';
import { useUi } from '../state/ui';
import { betterPlace, diagramSearch, readDiagram, type DiagramPlace } from '../features/graph/address';
import { useArchitecture, useChildren } from '../features/graph/data';
import { DiagramCanvas } from '../features/graph/DiagramCanvas';
import { LinePanel, PartPanel } from '../features/graph/DiagramPanel';
import { FindPart } from '../features/graph/FindPart';
import { bestLayout, computeLayout } from '../features/graph/layout';
import { ancestorsOf, buildGraphData, computeVisibleGraph, defaultLevel, describeToggle, isBoxOpenByRule, isHelper, isolateGraph, neighborhood, revealOverrides } from '../features/graph/model';
import { useOwnNames } from '../features/graph/OwnName';
import type { LayoutResult, LineChoice, VisibleGraph } from '../features/graph/types';
import { LINES, SIZES } from '../features/graph/words';
import '../features/map/map.css';
import '../features/graph/diagram.css';

export function ExplorerPage() {
  const { projectId, rev } = useProjectParams();
  return (
    <ReactFlowProvider>
      <Diagram key={`${projectId}:${rev}`} />
    </ReactFlowProvider>
  );
}

/** A layout together with the drawing it belongs to, so that the canvas never mixes the two. */
interface Drawing {
  layout: LayoutResult;
  /** what is drawn, apart from opening and closing boxes: a new one shows its beginning */
  key: string;
}

function Diagram() {
  const { projectId, rev, pinned } = useProjectParams();
  const pinnedRev = pinned ? rev : null;
  const { search } = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const place = readDiagram(search);
  const still = useReducedMotion();
  const panelGivenAway = useUi((s) => s.askOpen) || new URLSearchParams(search).has('concept');

  const change = useCallback(
    (next: Partial<DiagramPlace>, step = false) => navigate({ search: diagramSearch(search, next) }, { replace: !step }),
    [navigate, search],
  );

  // ------------------------------------------------------------------ what is drawn
  const arch = useArchitecture(projectId, rev);
  const ownNames = useOwnNames(projectId).data?.aliases;
  const names = useMemo(() => new Map((ownNames ?? []).map((a) => [a.nodeId, a.alias] as const)), [ownNames]);
  const [requested, setRequested] = useState<string[]>([]);
  const children = useChildren(projectId, rev, requested);
  const data = useMemo(() => buildGraphData(arch.data ?? null, children.chunks, names), [arch.data, children.chunks, names]);
  const level = place.level ?? (arch.data ? defaultLevel(arch.data.nodes) : 'A1');
  const [expand, collapse] = [place.expand.join(','), place.collapse.join(',')];
  const vg = useMemo(
    () => computeVisibleGraph(data, { level, expand: new Set(place.expand), collapse: new Set(place.collapse), drawn: { lines: place.lines, helpers: place.helpers } }),
    // the lists are new on every render; their text says when they changed
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, level, expand, collapse, place.lines, place.helpers],
  );
  useEffect(() => {
    if (vg.pendingParents.some((id) => !requested.includes(id))) setRequested((before) => [...before, ...vg.pendingParents.filter((id) => !before.includes(id))]);
  }, [vg.pendingParents, requested]);

  // ------------------------------------------------------------------ what is chosen
  const chosenPart = place.node;
  const chosenBox = chosenPart ? (vg.nodeToVisible.get(chosenPart) ?? null) : null;
  const lineId = place.edge ? (vg.edgeById.has(place.edge) ? place.edge : (vg.edgeToVisible.get(place.edge) ?? null)) : null;
  const line = lineId ? vg.edgeById.get(lineId) : undefined;
  const nameOf = useCallback((n: ArchNode) => names.get(n.id) ?? n.name, [names]);

  const drawn = useMemo(() => (place.near && chosenBox ? isolateGraph(vg, neighborhood(vg, chosenBox).nodes) : vg), [vg, place.near, chosenBox]);
  const near = useMemo(
    () => (chosenBox ? neighborhood(drawn, chosenBox) : line ? { nodes: new Set([line.source, line.target]), edges: new Set([line.id]) } : null),
    [drawn, chosenBox, line],
  );
  const drawingKey = `${level}|${place.lines}|${place.helpers}|${place.near ? chosenBox : ''}`;

  // ------------------------------------------------------------------ where everything goes
  const frame = useRef<HTMLDivElement>(null);
  const hasRoom = useHasRoom(frame);
  const drawing = useDrawing(drawn, drawingKey, hasRoom && arch.isSuccess, frame);

  // a part that was looked for is brought into view once it is drawn, or once nothing more is coming
  const [looking, setLooking] = useState<string | null>(null);
  const [show, setShow] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (!looking || !drawing || drawing.layout.vg !== drawn) return;
    if (drawing.layout.vg.nodeToVisible.get(looking) === looking || !drawn.pendingParents.length) {
      setShow({ id: looking });
      setLooking(null);
    }
  }, [looking, drawing, drawn]);

  /** Choose a part anywhere in the project: open the boxes around it and bring it into view. */
  const goTo = useCallback(
    async (id: string) => {
      let chain = ancestorsOf(data, id);
      let node = data.nodes.get(id);
      if (!chain || !node) {
        try {
          const detail = await qc.fetchQuery({
            queryKey: ['rev', projectId, rev, 'node', id],
            queryFn: ({ signal }) => getJson<NodeDetailResponse>(api.node(projectId, rev, id), signal),
            staleTime: 60_000,
          });
          chain = detail.breadcrumb.map((b) => b.id).filter((b) => b !== id);
          node = detail.node;
        } catch {
          chain = [];
        }
      }
      const opened = revealOverrides(data, chain, { level, expand: new Set(place.expand), collapse: new Set(place.collapse) });
      change({ node: id, edge: null, near: false, level, helpers: place.helpers || (node ? isHelper(node) : false), ...opened }, true);
      setLooking(id);
    },
    [data, qc, projectId, rev, level, place.expand, place.collapse, place.helpers, change],
  );

  // ------------------------------------------------------------------ opening and closing boxes
  const said = useRef<{ id: string; action: 'expand' | 'collapse'; name: string } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    const toggled = said.current;
    const text = toggled && describeToggle(vg, toggled.id, toggled.action, toggled.name);
    if (!text) return;
    setAnnouncement(text);
    said.current = null;
  }, [vg]);

  const toggle = useCallback(
    (id: string) => {
      const v = vg.byId.get(id);
      if (!v) return;
      const opened = new Set(place.expand);
      const closed = new Set(place.collapse);
      const rule = () => isBoxOpenByRule(v.node, v.twin, { level, expand: opened, collapse: closed });
      // a box that stands for its twin too (model.ts) opens and closes for both
      const both = [id, ...(v.twin ? [v.twin.id] : [])];
      if (v.open) {
        for (const x of both) opened.delete(x);
        if (rule()) closed.add(id);
      } else {
        for (const x of both) closed.delete(x);
        if (!rule()) opened.add(id);
      }
      said.current = { id, action: v.open ? 'collapse' : 'expand', name: nameOf(v.node) };
      change({ expand: [...opened], collapse: [...closed], level });
    },
    [vg, place.expand, place.collapse, level, nameOf, change],
  );

  const clear = useCallback(() => {
    const was = chosenBox ?? line?.source;
    change({ node: null, edge: null, near: false });
    if (was) frame.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(was)}"]`)?.focus({ preventScroll: true });
  }, [change, chosenBox, line]);

  useAskAbout(chosenPart ? data.nodes.get(chosenPart) : undefined, nameOf);

  // ------------------------------------------------------------------ the page
  const mapUrl = targetUrl(projectId, { type: 'map' }, pinnedRev);
  const moved = betterPlace(search);
  return (
    <>
      <div className="dg-page">
        <div className="dg-bar">
          <div className="dg-where">
            <Link className="ui-link" to={mapUrl}>
              Map
            </Link>
            <ChevronRight size={15} aria-hidden />
            <h1>Detailed diagram</h1>
          </div>
          <Segmented size="sm" label="How much is drawn" options={SIZES} value={level} onChange={(v) => change({ level: v, expand: [], collapse: [] }, true)} />
          <label className="dg-choice">
            <span>Connections</span>
            <select className="select" value={place.lines} onChange={(e) => change({ lines: e.target.value as LineChoice }, true)}>
              {LINES.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="dg-choice">
            <input type="checkbox" checked={place.helpers} onChange={(e) => change({ helpers: e.target.checked })} />
            <span>Tests and settings</span>
          </label>
          <FindPart projectId={projectId} rev={rev} onPick={(id) => void goTo(id)} />
        </div>
        <Notes vg={vg} moved={moved} projectId={projectId} pinnedRev={pinnedRev} />
        <div className="dg-body" ref={frame}>
          {arch.isError ? (
            <ErrorState title="The diagram could not be opened" {...errorMessage(arch.error)} onRetry={() => void arch.refetch()} />
          ) : arch.data && !arch.data.nodes.length ? (
            <EmptyState
              title="There is nothing to draw"
              action={
                <Link className="btn" to={targetUrl(projectId, { type: 'facts', section: 'read' }, pinnedRev)}>
                  See what was read
                </Link>
              }
            >
              No parts were found in this project.
            </EmptyState>
          ) : drawing ? (
            <DiagramCanvas
              layout={drawing.layout}
              drawing={drawing.key}
              selectedNode={chosenBox}
              selectedEdge={lineId}
              near={near}
              show={show}
              errors={children.errors}
              still={still}
              frame={frame}
              onSelectNode={(id) => change({ node: id, edge: null }, true)}
              onSelectEdge={(id) => change({ edge: id, node: null, near: false }, true)}
              onClear={clear}
              onToggle={toggle}
              onRetry={children.retry}
            />
          ) : (
            <div className="dg-waiting">
              <Skeleton lines={4} label="Drawing the diagram" />
            </div>
          )}
        </div>
        <p className="sr-only" role="status">
          {announcement}
        </p>
      </div>
      {panelGivenAway ? null : chosenPart ? (
        <PartPanel
          key={chosenPart}
          projectId={projectId}
          rev={rev}
          pinnedRev={pinnedRev}
          nodeId={chosenPart}
          drawn={chosenBox === chosenPart ? vg.byId.get(chosenPart) : undefined}
          nameOf={nameOf}
          near={place.near}
          onNear={(on) => change({ near: on })}
          onToggle={() => toggle(chosenPart)}
          onOpen={(id) => void goTo(id)}
          onClose={clear}
        />
      ) : line ? (
        <LinePanel
          key={line.id}
          projectId={projectId}
          rev={rev}
          line={line}
          from={nameOf(vg.byId.get(line.source)!.node)}
          to={nameOf(vg.byId.get(line.target)!.node)}
          onOpen={(id) => void goTo(id)}
          onClose={clear}
        />
      ) : null}
    </>
  );
}

/** Whether the drawing area has a size yet: the direction of the drawing is chosen by the room there is. */
function useHasRoom(frame: RefObject<HTMLDivElement | null>): boolean {
  const [room, setRoom] = useState(false);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const check = () => setRoom(el.clientWidth > 0 && el.clientHeight > 0);
    check();
    const seen = new ResizeObserver(check);
    seen.observe(el);
    return () => seen.disconnect();
  }, [frame]);
  return room;
}

/**
 * The places of everything drawn. A new drawing gets the direction in which it can be shown larger; opening or closing
 * a box keeps that direction, so nothing turns around under the reader's hand.
 */
function useDrawing(vg: VisibleGraph, key: string, ready: boolean, frame: RefObject<HTMLDivElement | null>): Drawing | null {
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const kept = useRef(drawing);
  kept.current = drawing;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const before = kept.current;
    const size = { width: frame.current?.clientWidth ?? 0, height: frame.current?.clientHeight ?? 0 };
    const next = before?.key === key ? computeLayout(vg, before.layout.direction) : bestLayout(vg, size);
    void next.then((layout) => live && setDrawing({ layout, key }));
    return () => {
      live = false;
    };
  }, [vg, key, ready, frame]);
  return drawing;
}

/** Quiet lines under the controls: what is not drawn, and where former views of this page went. */
function Notes({ vg, moved, projectId, pinnedRev }: { vg: VisibleGraph; moved: ReturnType<typeof betterPlace>; projectId: string; pinnedRev: string | null }) {
  const notes = [
    moved ? (
      <>
        {moved.what} is easier to read in Facts.{' '}
        <Link className="ui-link" to={targetUrl(projectId, { type: 'facts', section: moved.section }, pinnedRev)}>
          Open it
        </Link>
      </>
    ) : null,
    vg.autoCollapsed.length ? <>{count(vg.autoCollapsed.length, 'very full part stays', 'very full parts stay')} closed, so that the diagram stays readable. Open them one at a time.</> : null,
    vg.truncatedEdges ? (
      <>
        {vg.truncatedEdges === 1 ? 'The connection found in the fewest places in the code is' : `The ${vg.truncatedEdges.toLocaleString('en-US')} connections found in the fewest places in the code are`} not
        drawn, so that the diagram stays readable.
      </>
    ) : null,
  ].filter(Boolean);
  if (!notes.length) return null;
  return (
    <ul className="dg-notes">
      {notes.map((note, i) => (
        <li key={i}>{note}</li>
      ))}
    </ul>
  );
}

/** The Ask panel starts with the part that is chosen. */
function useAskAbout(node: ArchNode | undefined, nameOf: (n: ArchNode) => string) {
  const setScope = useUi((s) => s.setAskScope);
  const name = node ? nameOf(node) : '';
  useEffect(() => {
    if (!node) return;
    setScope({ type: 'node', nodeId: node.id }, name);
    return () => setScope({ type: 'project' }, 'Whole project');
  }, [node, name, setScope]);
}
