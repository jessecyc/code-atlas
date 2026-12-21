/**
 * The drawing area of the detailed diagram: moving around, choosing a part or a line, opening boxes. Choosing never moves
 * anything; opening a box (on the box or in its details) shows the box with what came out of it, closing one keeps it
 * where it is on the screen. Keyboard users stay on the button they pressed.
 */
import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent, type RefObject } from 'react';
import { ReactFlow, useReactFlow } from '@xyflow/react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { BoxActionsContext, partTypes, type BoxActions, type Look, type PartNode } from './DiagramBoxes';
import { lineTypes, wordPlace, type LineEdge } from './DiagramLine';
import { containersOf, contentsLabel } from './model';
import type { LayoutResult, Point } from './types';
import { boundsOf, contentBounds, firstBox, fitViewport, MIN_ZOOM, openedSince, readableViewport, READABLE_ZOOM, type Size } from './viewport';
import { kindWord } from './words';

interface Props {
  layout: LayoutResult;
  /** changes when another drawing is shown (size, kind of lines): its beginning is shown then */
  drawing: string;
  selectedNode: string | null;
  selectedEdge: string | null;
  /** what belongs to the selection; null when nothing is chosen */
  near: { nodes: Set<string>; edges: Set<string> } | null;
  /** bring this part into the window; a new object for every request */
  show: { id: string } | null;
  errors: ReadonlySet<string>;
  still: boolean;
  /** element the size is taken from */
  frame: RefObject<HTMLDivElement | null>;
  onSelectNode: (id: string) => void;
  onSelectEdge: (id: string) => void;
  onClear: () => void;
  onToggle: (id: string) => void;
  onRetry: (id: string) => void;
}

/** boxes behind lines, lines behind closed boxes: a line never crosses a name */
const LAYER = { line: 20, lineOn: 21, closed: 30 };

export function DiagramCanvas({ layout, drawing, selectedNode, selectedEdge, near, show, errors, still, frame, onSelectNode, onSelectEdge, onClear, onToggle, onRetry }: Props) {
  const rf = useReactFlow<PartNode, LineEdge>();
  const duration = still ? 0 : 200;
  const size = useCallback((): Size => ({ width: frame.current?.clientWidth ?? 0, height: frame.current?.clientHeight ?? 0 }), [frame]);

  const nodes = useMemo(() => partNodes(layout, selectedNode, near), [layout, selectedNode, near]);
  const edges = useMemo(() => lineEdges(layout, selectedEdge, near), [layout, selectedEdge, near]);

  const opened = useRef<{ id: string; at: Point } | null>(null);
  const shown = useRef<{ drawing: string; show: Props['show']; layout: LayoutResult } | null>(null);
  /** boxes just opened whose contents are still being fetched: shown again once they are there */
  const filling = useRef<string[]>([]);
  useEffect(() => {
    const before = shown.current;
    shown.current = { drawing, show, layout };
    const id = show && show !== before?.show ? layout.vg.nodeToVisible.get(show.id) : undefined;
    const at = id ? layout.absolute.get(id) : undefined;
    const box = id ? layout.boxes.get(id) : undefined;
    const toggled = opened.current;
    opened.current = null;
    const same = before && before.drawing === drawing && before.layout !== layout ? before.layout : null;
    const newly = same ? openedSince(same, layout) : [];
    const fit = newly.length ? newly : same ? filling.current : [];
    filling.current = fit.filter((x) => layout.vg.pendingParents.includes(x));
    const opening = fit.length ? boundsOf(layout, fit) : null;
    if (at && box) {
      void rf.setCenter(at.x + box.width / 2, at.y + Math.min(box.height, 200) / 2, { zoom: Math.max(READABLE_ZOOM, before ? rf.getZoom() : 0), duration: before ? duration : 0 });
    } else if (before?.drawing !== drawing) {
      const bounds = contentBounds(layout);
      if (bounds) void rf.setViewport(readableViewport(bounds, size(), layout.direction, firstBox(layout)));
    } else if (opening) {
      void rf.setViewport(readableViewport(opening, size(), layout.direction), { duration });
    } else if (toggled) {
      const now = layout.absolute.get(toggled.id);
      const view = rf.getViewport();
      if (now) void rf.setViewport({ ...view, x: view.x + (toggled.at.x - now.x) * view.zoom, y: view.y + (toggled.at.y - now.y) * view.zoom });
    }
    if (toggled) return keepFocus(frame.current, toggled.id);
  }, [layout, drawing, show, rf, duration, size, frame]);

  const actions = useMemo<BoxActions>(
    () => ({
      errors,
      retry: onRetry,
      toggle: (id) => {
        const at = layout.absolute.get(id);
        opened.current = at ? { id, at } : null;
        onToggle(id);
      },
    }),
    [errors, onRetry, onToggle, layout],
  );

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const id = target.closest('.react-flow__node')?.getAttribute('data-id');
    if (e.key === 'Escape') onClear();
    else if (id && target.tagName !== 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelectNode(id);
    }
  };
  const showAll = () => {
    const bounds = contentBounds(layout);
    if (bounds) void rf.setViewport(fitViewport(bounds, size()), { duration });
  };

  return (
    <BoxActionsContext.Provider value={actions}>
      <div className="dg-canvas" role="region" aria-label="Diagram. Tab goes from part to part, Enter opens the details of a part." onKeyDown={onKeyDown}>
        <ReactFlow<PartNode, LineEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={partTypes}
          edgeTypes={lineTypes}
          onNodeClick={(_, n) => onSelectNode(n.id)}
          onNodeDoubleClick={(_, n) => n.data.v.expandable && actions.toggle(n.id)}
          onEdgeClick={(_, e) => onSelectEdge(e.id)}
          onPaneClick={onClear}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesReconnectable={false}
          edgesFocusable={false}
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          minZoom={MIN_ZOOM}
          maxZoom={2}
          zIndexMode="manual"
          onlyRenderVisibleElements={nodes.length > 160}
          attributionPosition="top-right"
          ariaLabelConfig={{ 'node.a11yDescription.default': 'Enter opens the details. Escape closes them.' }}
        />
        <div className="dg-zoom">
          <button type="button" className="btn icon" aria-label="Larger" title="Larger" onClick={() => void rf.zoomIn({ duration })}>
            <Plus size={16} aria-hidden />
          </button>
          <button type="button" className="btn icon" aria-label="Smaller" title="Smaller" onClick={() => void rf.zoomOut({ duration })}>
            <Minus size={16} aria-hidden />
          </button>
          <button type="button" className="btn" onClick={showAll}>
            <Maximize size={15} aria-hidden /> Show all
          </button>
        </div>
      </div>
    </BoxActionsContext.Provider>
  );
}

function partNodes({ vg, boxes }: LayoutResult, selected: string | null, near: Props['near']): PartNode[] {
  // frames around something that belongs to the selection stay clear, and so does what is inside the chosen part
  const around = near ? containersOf(vg, near.nodes) : new Set<string>();
  const lookOf = (id: string): Look => {
    if (id === selected) return 'open';
    if (!near) return 'plain';
    if (near.nodes.has(id)) return 'picked';
    return around.has(id) || (selected && containersOf(vg, [id]).has(selected)) ? 'plain' : 'apart';
  };
  return vg.nodes.map((v) => {
    const { x, y, width, height } = boxes.get(v.id)!;
    return {
      id: v.id,
      type: v.open ? 'frame' : 'closed',
      position: { x, y },
      width,
      height,
      parentId: v.parentId ?? undefined,
      data: { v, look: lookOf(v.id) },
      draggable: false,
      connectable: false,
      deletable: false,
      zIndex: v.open ? v.depth : LAYER.closed,
      ariaLabel: [v.node.name, kindWord(v.node.kind), contentsLabel(v.twin ?? v.node)].filter(Boolean).join(', '),
    } satisfies PartNode;
  });
}

/** a part with more lines than this has their words only when pointed at */
const WORDS_SHOWN = 6;
/** room one word needs, in the units of the drawing: words that would touch are not shown */
const WORD_ROOM = { x: 110, y: 24 };

function lineEdges({ vg, ways }: LayoutResult, selected: string | null, near: Props['near']): LineEdge[] {
  const sayAll = (near?.edges.size ?? 0) <= WORDS_SHOWN;
  const said: Point[] = [];
  const say = (way: Point[] | undefined): Point | null => {
    const at = way ? wordPlace(way) : null;
    if (!at || said.some((p) => Math.abs(p.x - at.x) < WORD_ROOM.x && Math.abs(p.y - at.y) < WORD_ROOM.y)) return null;
    said.push(at);
    return at;
  };
  return vg.edges.map((line) => {
    const on = line.id === selected || (near?.edges.has(line.id) ?? false);
    const way = ways.get(line.id);
    return {
      id: line.id,
      source: line.source,
      target: line.target,
      type: 'line',
      data: { line, way: way ?? null, look: on ? 'on' : near || selected ? 'off' : 'plain', wordAt: on && (line.id === selected || sayAll) ? say(way) : null },
      deletable: false,
      zIndex: on ? LAYER.lineOn : LAYER.line,
    } satisfies LineEdge;
  });
}

const FOCUS_TRIES = 20;

/** The button that was pressed is replaced by another one when its box opens or closes: go on from there. */
function keepFocus(root: HTMLElement | null, id: string): () => void {
  let timer = 0;
  let tries = 0;
  const attempt = () => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const button = root?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"] .dg-toggle`);
    if (button) button.focus({ preventScroll: true });
    else if (++tries < FOCUS_TRIES) timer = window.setTimeout(attempt, 40);
  };
  timer = window.setTimeout(attempt, 0);
  return () => window.clearTimeout(timer);
}
