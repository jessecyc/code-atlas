/**
 * The interactive architecture canvas (React Flow + ELK layout computed upstream).
 *  - positions come only from the memoized layout; selection/highlight/flow/path decorate nodes and
 *    edges without re-layout and without moving the viewport;
 *  - expand/collapse keeps the anchor node at the same screen position (spatial continuity) and keeps
 *    keyboard focus on the toggled part (the node is re-rendered as a group or a card, so focus is
 *    moved to its Collapse / Show inside button or the node itself once the new layout is drawn);
 *  - automatic views (first load, lens/level/direction change, "Whole system") wait until the layout of
 *    the new view is drawn, restore the per-lens viewport when one is remembered, and otherwise use a
 *    readable zoom (viewport.ts) instead of shrinking the whole map into an illegible thumbnail;
 *  - keyboard: Tab through nodes/edges, Enter select, Escape clear, +/- zoom, F fit, 0 reset,
 *    E show inside/collapse, Shift+arrows pan, ? shortcuts.
 */
import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type Viewport,
} from '@xyflow/react';
import { aliasLabel, type AliasMap } from './aliasModel';
import { CanvasContext, useCanvasHover, type CanvasContextValue, type ToggleOrigin } from './canvasContext';
import { EdgeMarkers, edgeTypes, type ArchEdgeData, type ArchFlowEdge, type EdgeVisualState } from './EdgeView';
import { nodeTypes, type ArchFlowNode, type ArchNodeData, type NodeVisualState } from './NodeViews';
import { edgeMeta, EVIDENCE_LABEL, kindMeta, layerColor } from './meta';
import { containersOf, contentsLabel } from './model';
import { loadViewport, saveViewport } from './useExplorerState';
import { contentBounds, decideAutoView, partsOutsideView, readableViewport, renderedAs, toggleFocusTarget } from './viewport';
import type { Emphasis, GraphData, LayoutDirection, LayoutResult } from './types';

export interface CanvasRequests {
  /**
   * Automatic view, applied once the layout of the new view is drawn (`layoutCurrent`).
   * 'restore' = the viewport remembered for this lens if any, else a readable view; 'readable' = always
   * a readable view. `seq` increments per request.
   */
  view: { seq: number; mode: 'readable' | 'restore' };
  /** center on a node (any id; mapped to its visible representative) */
  center: { id: string; seq: number } | null;
}

export interface ViewInfo {
  /** drawn parts whose centre is outside the visible area */
  outside: number;
  total: number;
}

export interface GraphCanvasProps {
  projectId: string;
  lens: string;
  layout: LayoutResult | null;
  /** false while `layout` still belongs to the previous view (a new layout is being computed) */
  layoutCurrent: boolean;
  data: GraphData;
  /** user aliases (display names only; generated names stay visible on the cards) */
  aliases: AliasMap;
  childErrors: ReadonlySet<string>;
  selectedNode: string | null;
  selectedEdge: string | null;
  emphasis: Emphasis | null;
  flowSteps: Map<string, number[]> | null;
  pathEnds: { from: string | null; to: string | null };
  direction: LayoutDirection;
  showMinimap: boolean;
  reducedMotion: boolean;
  requests: CanvasRequests;
  pickMode: 'from' | 'to' | null;
  onPick: (id: string) => void;
  onSelectNode: (id: string) => void;
  onSelectEdge: (id: string) => void;
  onClear: () => void;
  onExpand: (id: string) => void;
  onCollapse: (id: string) => void;
  onRetryChildren: (id: string) => void;
  onOpenHelp: () => void;
  /** reports how much of the map is outside the view after every viewport change */
  onViewInfo?: (info: ViewInfo) => void;
}

const PAN_STEP = 80;

/** React Flow's defaults mention moving/deleting nodes, which this read-only map does not allow. */
const ARIA_LABELS = {
  'node.a11yDescription.default': 'Press Enter or Space to inspect this part. Press E to show inside or collapse a group, Escape to clear the selection.',
  'node.a11yDescription.keyboardDisabled': 'Press Enter or Space to inspect this part. Escape clears the selection.',
  'edge.a11yDescription.default': 'Press Enter or Space to inspect this relationship. Escape clears the selection.',
  'minimap.ariaLabel': 'Overview of the whole map',
};

export function GraphCanvas(props: GraphCanvasProps) {
  const {
    projectId,
    lens,
    layout,
    layoutCurrent,
    data,
    aliases,
    childErrors,
    selectedNode,
    selectedEdge,
    emphasis,
    flowSteps,
    pathEnds,
    direction,
    showMinimap,
    reducedMotion,
    requests,
    pickMode,
  } = props;
  const rf = useReactFlow<ArchFlowNode, ArchFlowEdge>();
  const setHoverNode = useCanvasHover((s) => s.setNode);
  const setHoverEdge = useCanvasHover((s) => s.setEdge);
  const hoverTimer = useRef<number | undefined>(undefined);
  const anchorRef = useRef<{ id: string; abs: { x: number; y: number }; at: number } | null>(null);
  const focusRef = useRef<{ id: string; origin: ToggleOrigin; at: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<LayoutResult | null>(layout);
  layoutRef.current = layout;
  const propsRef = useRef(props);
  propsRef.current = props;
  const duration = reducedMotion ? 0 : 220;

  // ---- base nodes/edges: depend on layout only (positions never change on highlight)
  const baseNodes = useMemo<ArchFlowNode[]>(() => {
    if (!layout) return [];
    const { vg, boxes } = layout;
    return vg.nodes.map((v) => {
      const b = boxes.get(v.id) ?? { x: 0, y: 0, width: 200, height: 60 };
      const degree = vg.degree.get(v.id) ?? 0;
      const { label } = kindMeta(v.node.kind);
      const groupState = v.open ? ', expanded group' : v.expandable ? ', collapsed group' : '';
      const ev = v.node.evidence.status === 'source-confirmed' ? '' : `, ${EVIDENCE_LABEL[v.node.evidence.status].toLowerCase()}`;
      const nodeData: ArchNodeData = {
        v,
        state: 'none',
        degree,
        steps: null,
        pathRole: null,
        contents: contentsLabel(v.node, data),
        crossCutting: data.crossCutting.has(v.id),
        alias: aliases.get(v.id)?.alias ?? null,
      };
      return {
        id: v.id,
        type: v.open ? 'archGroup' : 'arch',
        position: { x: b.x, y: b.y },
        width: b.width,
        height: b.height,
        style: { width: b.width, height: b.height },
        parentId: v.parentId ?? undefined,
        data: nodeData,
        draggable: false,
        connectable: false,
        deletable: false,
        focusable: true,
        ariaLabel: `${label} ${aliasLabel(v.node, aliases)}, ${degree} connection${degree === 1 ? '' : 's'}${groupState}${ev}`,
        zIndex: v.open ? v.depth : undefined,
      } satisfies ArchFlowNode;
    });
  }, [layout, data, aliases]);

  const baseEdges = useMemo<ArchFlowEdge[]>(() => {
    if (!layout) return [];
    const { vg } = layout;
    return vg.edges.map((e) => {
      const sn = vg.byId.get(e.source)?.node;
      const tn = vg.byId.get(e.target)?.node;
      const s = sn ? aliasLabel(sn, aliases) : e.source;
      const t = tn ? aliasLabel(tn, aliases) : e.target;
      const edgeData: ArchEdgeData = { e, state: 'none' };
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: 'arch',
        data: edgeData,
        focusable: true,
        deletable: false,
        reconnectable: false,
        ariaLabel: `${s} ${edgeMeta(e.kind).verb} ${t}${e.evidence === 'source-confirmed' ? '' : ` (${EVIDENCE_LABEL[e.evidence].toLowerCase()})`}`,
      } satisfies ArchFlowEdge;
    });
  }, [layout, aliases]);

  // ---- decoration (cheap, no layout)
  const contextGroups = useMemo(() => {
    if (!layout || !emphasis) return new Set<string>();
    const ids = new Set(emphasis.nodes);
    if (selectedNode) ids.add(selectedNode);
    const out = containersOf(layout.vg, ids);
    // parts drawn inside an emphasized/selected open group stay readable
    for (const v of layout.vg.nodes) {
      let cur = v.parentId;
      let g = 0;
      while (cur && g++ < 64) {
        if (ids.has(cur)) {
          out.add(v.id);
          break;
        }
        cur = layout.vg.byId.get(cur)?.parentId ?? null;
      }
    }
    return out;
  }, [layout, emphasis, selectedNode]);

  const nodes = useMemo<ArchFlowNode[]>(() => {
    return baseNodes.map((n) => {
      let state: NodeVisualState = 'none';
      if (n.id === selectedNode) state = 'selected';
      else if (emphasis) state = emphasis.nodes.has(n.id) ? 'emph' : contextGroups.has(n.id) ? 'context' : 'dim';
      const steps = flowSteps?.get(n.id) ?? null;
      const pathRole = pathEnds.from === n.id ? 'from' : pathEnds.to === n.id ? 'to' : null;
      if (state === 'none' && !steps && !pathRole) return n.selected ? { ...n, selected: false } : n;
      return { ...n, selected: n.id === selectedNode, data: { ...n.data, state, steps, pathRole } };
    });
  }, [baseNodes, selectedNode, emphasis, contextGroups, flowSteps, pathEnds.from, pathEnds.to]);

  const edges = useMemo<ArchFlowEdge[]>(() => {
    return baseEdges.map((e) => {
      let state: EdgeVisualState = 'none';
      if (e.id === selectedEdge) state = 'selected';
      else if (emphasis) state = emphasis.edges.has(e.id) ? 'emph' : 'dim';
      if (state === 'none') return e;
      return { ...e, selected: state === 'selected', zIndex: state === 'dim' ? undefined : 5, data: { ...e.data!, state } };
    });
  }, [baseEdges, selectedEdge, emphasis]);

  // ---- viewport management
  const initialised = useRef(false);
  const handledView = useRef(requests.view.seq);
  const handledCenter = useRef<number>(0);
  const centerAttempts = useRef<{ seq: number; n: number }>({ seq: 0, n: 0 });

  const fit = useCallback(() => {
    requestAnimationFrame(() => {
      void rf.fitView({ padding: 0.12, duration, maxZoom: 1.25 });
    });
  }, [rf, duration]);

  const canvasSize = useCallback(() => {
    const el = canvasRef.current;
    return el ? { width: el.clientWidth, height: el.clientHeight } : { width: 0, height: 0 };
  }, []);

  const reportView = useCallback(
    (vp: Viewport) => {
      const p = propsRef.current;
      const l = layoutRef.current;
      const size = canvasSize();
      if (!p.onViewInfo || !l || !size.width || !size.height) return;
      p.onViewInfo(partsOutsideView(l, vp, size));
    },
    [canvasSize],
  );

  /**
   * Readable automatic view of the current layout (or the remembered one for this lens). Applied without
   * animation: the new view has a new layout, so animating from the previous view's viewport means nothing
   * (and a d3 transition would stall in a background tab).
   */
  const applyAutoView = useCallback(
    (l: LayoutResult, mode: 'readable' | 'restore') => {
      const saved = mode === 'restore' ? loadViewport(propsRef.current.projectId, propsRef.current.lens) : null;
      const size = canvasSize();
      const bounds = contentBounds(l);
      let vp: Viewport | null = saved;
      if (!vp && bounds && size.width > 0 && size.height > 0) vp = readableViewport(bounds, size, l.direction).viewport;
      if (!vp) {
        fit();
        return;
      }
      void rf.setViewport(vp, { duration: 0 });
      reportView(vp);
    },
    [rf, fit, canvasSize, reportView],
  );

  useEffect(() => {
    // wait for the layout of the current view: a request applied to the previous view's layout would be lost
    const decision = decideAutoView({
      layoutCurrent,
      hasNodes: Boolean(layout?.vg.nodes.length),
      initialised: initialised.current,
      requestSeq: requests.view.seq,
      handledSeq: handledView.current,
    });
    if (decision === 'wait' || !layout) return;
    // spatial continuity after expand/collapse
    const anchor = anchorRef.current;
    if (anchor) {
      anchorRef.current = null;
      const now = layout.absolute.get(anchor.id);
      if (now && Date.now() - anchor.at < 10_000) {
        const vp = rf.getViewport();
        void rf.setViewport({ x: vp.x + (anchor.abs.x - now.x) * vp.zoom, y: vp.y + (anchor.abs.y - now.y) * vp.zoom, zoom: vp.zoom });
      }
    }
    const c = requests.center && requests.center.seq !== handledCenter.current ? requests.center : null;
    const rep = c ? (layout.vg.nodeToVisible.get(c.id) ?? (layout.vg.byId.has(c.id) ? c.id : undefined)) : undefined;
    if (decision === 'initial') {
      initialised.current = true;
      handledView.current = requests.view.seq;
      if (!rep) applyAutoView(layout, 'restore');
    } else if (decision === 'request') {
      handledView.current = requests.view.seq;
      if (!rep) applyAutoView(layout, requests.view.mode);
    } else {
      reportView(rf.getViewport());
    }
    if (c && rep) {
      const abs = layout.absolute.get(rep);
      const box = layout.boxes.get(rep);
      if (abs && box) {
        // a node hidden in a collapsed group is revealed by the page; center on its group first and
        // refine once it is drawn itself (bounded number of attempts)
        centerAttempts.current = centerAttempts.current.seq === c.seq ? { seq: c.seq, n: centerAttempts.current.n + 1 } : { seq: c.seq, n: 1 };
        if (rep === c.id || centerAttempts.current.n >= 3) handledCenter.current = c.seq;
        const zoom = Math.max(rf.getViewport().zoom, 0.85);
        requestAnimationFrame(() => {
          void rf.setCenter(abs.x + box.width / 2, abs.y + Math.min(box.height, 160) / 2, { zoom, duration });
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, layoutCurrent, requests.view.seq, requests.center?.seq]);

  // keep keyboard focus on the part that was just expanded or collapsed (its node re-renders as another type)
  useEffect(() => {
    const f = focusRef.current;
    if (!f || !layout || !layoutCurrent) return;
    const v = layout.vg.byId.get(f.id);
    if (!v || Date.now() - f.at > 10_000) {
      focusRef.current = null;
      return;
    }
    let tries = 0;
    let timer: number | undefined;
    const attempt = () => {
      const root = canvasRef.current;
      const nodeEl = root?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(f.id)}"]`) ?? null;
      if (nodeEl && renderedAs(nodeEl, v.open)) {
        focusRef.current = null;
        const active = document.activeElement as HTMLElement | null;
        // never steal focus the user has moved elsewhere in the meantime
        const lost = !active || active === document.body || !active.isConnected || Boolean(root?.contains(active));
        if (lost) toggleFocusTarget<HTMLElement>(nodeEl, v.open, f.origin).focus({ preventScroll: true });
        return;
      }
      if (++tries < 40) timer = window.setTimeout(attempt, 40);
      else focusRef.current = null;
    };
    timer = window.setTimeout(attempt, 0);
    return () => window.clearTimeout(timer);
  }, [layout, layoutCurrent]);

  const onMoveEnd = useCallback(
    (_: unknown, vp: Viewport) => {
      // never remember a viewport of the previous view under the new lens
      if (propsRef.current.layoutCurrent) saveViewport(projectId, lens, vp);
      reportView(vp);
    },
    [projectId, lens, reportView],
  );

  // ---- actions (stable)
  const recordAnchor = useCallback((id: string, origin: ToggleOrigin) => {
    const abs = layoutRef.current?.absolute.get(id);
    anchorRef.current = abs ? { id, abs, at: Date.now() } : null;
    focusRef.current = { id, origin, at: Date.now() };
  }, []);

  const ctx = useMemo<CanvasContextValue>(
    () => ({
      direction,
      data,
      childErrors,
      actions: {
        expand: (id, origin = 'node') => {
          recordAnchor(id, origin);
          propsRef.current.onExpand(id);
        },
        collapse: (id, origin = 'node') => {
          recordAnchor(id, origin);
          propsRef.current.onCollapse(id);
        },
        select: (id) => propsRef.current.onSelectNode(id),
        retryChildren: (id) => propsRef.current.onRetryChildren(id),
      },
    }),
    [direction, data, childErrors, recordAnchor],
  );

  const activateNode = useCallback((id: string) => {
    const p = propsRef.current;
    if (p.pickMode) p.onPick(id);
    else p.onSelectNode(id);
  }, []);

  const toggleNode = useCallback(
    (id: string) => {
      const v = layoutRef.current?.vg.byId.get(id);
      if (!v) return;
      if (v.open) ctx.actions.collapse(id);
      else if (v.expandable) ctx.actions.expand(id);
    },
    [ctx],
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const nodeEl = t.closest('.react-flow__node') as HTMLElement | null;
      const edgeEl = t.closest('.react-flow__edge');
      const focusedNode = nodeEl?.getAttribute('data-id') ?? null;
      const focusedEdge = edgeEl?.getAttribute('data-id') ?? null;
      const key = e.key;
      if ((key === 'Enter' || key === ' ') && t.tagName !== 'BUTTON' && t.tagName !== 'A') {
        if (focusedNode) {
          e.preventDefault();
          activateNode(focusedNode);
        } else if (focusedEdge) {
          e.preventDefault();
          propsRef.current.onSelectEdge(focusedEdge);
        }
        return;
      }
      if (key === 'Escape') {
        propsRef.current.onClear();
        return;
      }
      if (e.shiftKey && key.startsWith('Arrow')) {
        e.preventDefault();
        const vp = rf.getViewport();
        const dx = key === 'ArrowLeft' ? PAN_STEP : key === 'ArrowRight' ? -PAN_STEP : 0;
        const dy = key === 'ArrowUp' ? PAN_STEP : key === 'ArrowDown' ? -PAN_STEP : 0;
        void rf.setViewport({ x: vp.x + dx, y: vp.y + dy, zoom: vp.zoom }, { duration: reducedMotion ? 0 : 80 });
        return;
      }
      switch (key) {
        case '+':
        case '=':
          e.preventDefault();
          void rf.zoomIn({ duration });
          break;
        case '-':
        case '_':
          e.preventDefault();
          void rf.zoomOut({ duration });
          break;
        case 'f':
        case 'F':
          e.preventDefault();
          fit();
          break;
        case '0':
          e.preventDefault();
          void rf.zoomTo(1, { duration });
          break;
        case 'e':
        case 'E': {
          const id = focusedNode ?? propsRef.current.selectedNode;
          if (id) {
            e.preventDefault();
            toggleNode(id);
          }
          break;
        }
        case '?':
          e.preventDefault();
          propsRef.current.onOpenHelp();
          break;
        default:
          break;
      }
    },
    [rf, duration, fit, activateNode, toggleNode, reducedMotion],
  );

  const onNodeMouseEnter = useCallback(
    (_: unknown, n: ArchFlowNode) => {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = window.setTimeout(() => setHoverNode(n.id), 320);
    },
    [setHoverNode],
  );
  const onNodeMouseLeave = useCallback(() => {
    window.clearTimeout(hoverTimer.current);
    setHoverNode(null);
  }, [setHoverNode]);

  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  return (
    <CanvasContext.Provider value={ctx}>
      <div
        ref={canvasRef}
        className={`ax-canvas ${pickMode ? 'is-picking' : ''}`}
        onKeyDown={onKeyDown}
        tabIndex={0}
        role="region"
        aria-label="Architecture map. Tab moves between components and relationships; Enter selects; press ? for shortcuts."
      >
        <EdgeMarkers />
        <ReactFlow<ArchFlowNode, ArchFlowEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodeClick={(_, n) => activateNode(n.id)}
          onNodeDoubleClick={(_, n) => toggleNode(n.id)}
          onEdgeClick={(_, e) => props.onSelectEdge(e.id)}
          onPaneClick={() => props.onClear()}
          onNodeMouseEnter={onNodeMouseEnter}
          onNodeMouseLeave={onNodeMouseLeave}
          onEdgeMouseEnter={(_, e) => setHoverEdge(e.id)}
          onEdgeMouseLeave={() => setHoverEdge(null)}
          onMoveEnd={onMoveEnd}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesReconnectable={false}
          elementsSelectable
          nodesFocusable
          edgesFocusable
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          minZoom={0.06}
          maxZoom={2.5}
          zIndexMode="auto"
          onlyRenderVisibleElements={nodes.length > 160}
          attributionPosition="bottom-left"
          ariaLabelConfig={ARIA_LABELS}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} />
          {showMinimap ? (
            <MiniMap<ArchFlowNode>
              pannable
              zoomable
              ariaLabel="Overview of the whole map (drag to pan)"
              nodeColor={(n) => (n.data.v.open ? 'transparent' : layerColor(n.data.v.node.layer))}
              nodeStrokeColor={(n) => (n.data.v.open ? 'var(--border-strong)' : 'transparent')}
              nodeStrokeWidth={2}
              nodeBorderRadius={4}
              width={176}
              height={118}
              position="bottom-right"
            />
          ) : null}
        </ReactFlow>
      </div>
    </CanvasContext.Provider>
  );
}
