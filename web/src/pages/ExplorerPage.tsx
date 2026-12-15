/**
 * Architecture explorer - the central product surface (BRD FR-05..FR-08, section 11.2/11.3, AC-02..AC-04).
 * Layout: resizable/collapsible Navigator | Canvas (or accessible Table view) | Inspector, with a toolbar
 * (breadcrumb + "Whole system", lens, architecture level, filters, focus, path, view, zoom controls,
 * "Export map" as SVG/PNG). User aliases (display names, never generated facts) are shown everywhere a node
 * is named. All view state is in the URL (shareable, back/forward) plus per-project sessionStorage.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import {
  AlertTriangle,
  Eye,
  Highlighter,
  Loader2,
  MousePointerClick,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Route,
  SlidersHorizontal,
  Workflow,
  X,
} from 'lucide-react';
import type { LensId } from '@codeatlas/shared';
import { Button, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { errorMessage } from '../lib/api';
import { useOverview, useProject, useProjectParams } from '../lib/hooks';
import { projectBase, shortId, targetUrl, withoutParam } from '../lib/nav';
import { useUi } from '../state/ui';
import {
  isAggregateEdgeId,
  useArchitecture,
  useChildren,
  useEdgeDetail,
  useFlowDetail,
  useFlowList,
  useLensData,
  useNodeDetail,
  usePath,
} from '../features/graph/data';
import {
  activeFilterCount,
  ancestorsOf,
  buildGraphData,
  computeVisibleGraph,
  contentsLabel,
  defaultLevel,
  describeToggle,
  isolateGraph,
  isOpenByRule,
  liftSequence,
  neighborhood,
  presentFacets,
  reach,
  revealOverrides,
  MAX_VISIBLE_NODES,
} from '../features/graph/model';
import { cachedLayout, computeLayout, layoutKey } from '../features/graph/layout';
import { AliasProvider, displayName, useAliases } from '../features/graph/aliases';
import { ExportMapMenu, type MapExportSource } from '../features/graph/ExportMapMenu';
import { GraphCanvas, type CanvasRequests, type ViewInfo } from '../features/graph/GraphCanvas';
import { Navigator } from '../features/graph/Navigator';
import { AggregateEdgeInspector, EdgeInspector, IdleInspector, NodeInspector, type InspectorNav } from '../features/graph/Inspector';
import { TableView } from '../features/graph/TableView';
import { Legend } from '../features/graph/Legend';
import { FiltersPopover } from '../features/graph/FiltersPopover';
import { PathTool } from '../features/graph/PathTool';
import { SearchBox } from '../features/graph/SearchBox';
import { Breadcrumb, CanvasControls, FocusControl, LensSwitcher, LevelControl, ShortcutsHelp, ViewToggle } from '../features/graph/Toolbar';
import { PanelResizer } from '../features/graph/PanelResizer';
import { EXPLORER_LENSES, kindMeta, LENS_META, VIEW_LEVELS } from '../features/graph/meta';
import { loadViewport, useExplorerFilters, useExplorerPrefs, useExplorerUrl, usePanelWidths } from '../features/graph/useExplorerState';
import type { Emphasis, FocusMode, LayoutResult, ViewLevel } from '../features/graph/types';
import '../features/graph/explorer.css';

function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : false));
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

export function ExplorerPage() {
  const { projectId, rev } = useProjectParams();
  return (
    <ReactFlowProvider>
      <Explorer key={`${projectId}:${rev}`} />
    </ReactFlowProvider>
  );
}

const ACTIVE_JOB = ['queued', 'importing', 'inventorying', 'mapping', 'enriching'];

function Explorer() {
  const { projectId, rev, pinned } = useProjectParams();
  const pinnedRev = pinned ? rev : null;
  const project = useProject(projectId);
  const p = project.data;
  const hasRevision = pinned || Boolean(p?.activeRevision);
  const overview = useOverview(projectId, rev, hasRevision);

  const { state: url, update, search } = useExplorerUrl(projectId);
  const [filters, setFilters] = useExplorerFilters(projectId);
  const [prefs, setPrefs] = useExplorerPrefs(projectId);
  const [widths, setWidths] = usePanelWidths();
  const navCollapsed = useUi((s) => s.navigatorCollapsed);
  const inspCollapsed = useUi((s) => s.inspectorCollapsed);
  const toggleNavigator = useUi((s) => s.toggleNavigator);
  const toggleInspector = useUi((s) => s.toggleInspector);
  const uiReduced = useUi((s) => s.reducedMotion);
  const osReduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const reducedMotion = uiReduced || osReduced;
  const narrow = useMediaQuery('(max-width: 1100px)');
  // phones: the map options row collapses behind one button so the canvas keeps its height
  const phone = useMediaQuery('(max-width: 640px)');
  const [navOpenNarrow, setNavOpenNarrow] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const rf = useReactFlow();

  const lens: LensId = EXPLORER_LENSES.includes(url.lens) ? url.lens : 'system';

  // ------------------------------------------------------------------ data
  const arch = useArchitecture(projectId, rev, hasRevision);
  const lensQ = useLensData(projectId, rev, lens, hasRevision);
  const [requested, setRequested] = useState<string[]>([]);
  const requestChildren = useCallback((ids: string[]) => {
    setRequested((prev) => {
      const add = ids.filter((id) => !prev.includes(id));
      return add.length ? [...prev, ...add] : prev;
    });
  }, []);
  const children = useChildren(projectId, rev, requested, hasRevision && arch.isSuccess);
  const childErrorSet = useMemo(() => new Set(children.errors.keys()), [children.errors]);
  const flowList = useFlowList(projectId, rev, hasRevision);
  const flowDetail = useFlowDetail(projectId, rev, url.flow);
  const nodeDetail = useNodeDetail(projectId, rev, url.node);
  const edgeDetail = useEdgeDetail(projectId, rev, url.edge);
  const pathQ = usePath(projectId, rev, url.pathFrom, url.pathTo);
  const aliasesQ = useAliases(projectId, hasRevision);
  const aliases = aliasesQ.map;
  const aliasOf = useCallback((id: string) => aliases.get(id)?.alias ?? null, [aliases]);

  const archData = useMemo(() => (arch.data ? buildGraphData(arch.data, children.chunks) : null), [arch.data, children.chunks]);
  const lensData = useMemo(() => {
    if (lens === 'system') return archData;
    if (!lensQ.data || !lensQ.data.applicable) return null;
    const d = buildGraphData({ nodes: lensQ.data.nodes, edges: lensQ.data.edges, crossCutting: arch.data?.crossCutting });
    // a lens response is complete: groups only open when their parts are part of the lens
    for (const id of d.nodes.keys()) d.loadedParents.add(id);
    return d;
  }, [lens, archData, lensQ.data, arch.data?.crossCutting]);

  const level: ViewLevel = url.level ?? defaultLevel(arch.data?.nodes ?? []);
  const expandKey = url.expand.join(',');
  const collapseKey = url.collapse.join(',');
  const expandSet = useMemo(() => new Set(url.expand), [expandKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const collapseSet = useMemo(() => new Set(url.collapse), [collapseKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const vgFull = useMemo(
    () => (lensData ? computeVisibleGraph(lensData, { level, expand: expandSet, collapse: collapseSet, filters }) : null),
    [lensData, level, expandSet, collapseSet, filters],
  );

  // children of open groups are fetched lazily (system lens = architecture hierarchy)
  useEffect(() => {
    if (lens === 'system' && vgFull?.pendingParents.length) requestChildren(vgFull.pendingParents);
  }, [lens, vgFull, requestChildren]);

  const selRepFull = url.node && vgFull ? (vgFull.nodeToVisible.get(url.node) ?? null) : null;
  const focusSet = useMemo(() => {
    if (!url.focus || !selRepFull || !vgFull) return null;
    return url.focus === 'neighbors' ? neighborhood(vgFull, selRepFull) : reach(vgFull, selRepFull, url.focus === 'upstream' ? 'in' : 'out');
  }, [url.focus, selRepFull, vgFull]);
  const vg = useMemo(() => (vgFull && url.isolate && focusSet ? isolateGraph(vgFull, focusSet.nodes) : vgFull), [vgFull, url.isolate, focusSet]);

  // ------------------------------------------------------------------ layout (memoized per key, off main thread)
  const [layout, setLayout] = useState<LayoutResult | null>(null);
  const [layoutBusy, setLayoutBusy] = useState(false);
  // aliases change card sizes, so they are part of the layout key (wait for them so the first map is final)
  const currentLayoutKey = useMemo(() => (vg ? layoutKey(vg, prefs.direction, aliasOf) : null), [vg, prefs.direction, aliasOf]);
  const aliasesPending = aliasesQ.isPending && hasRevision;
  useEffect(() => {
    if (!vg || url.view === 'table' || !currentLayoutKey || aliasesPending) return;
    const key = currentLayoutKey;
    const hit = cachedLayout(key);
    if (hit) {
      setLayout({ ...hit, vg });
      setLayoutBusy(false);
      return;
    }
    let cancelled = false;
    setLayoutBusy(true);
    const contentsOf = (v: { node: Parameters<typeof contentsLabel>[0] }) => contentsLabel(v.node, lensData ?? undefined);
    void computeLayout(vg, prefs.direction, { key, contentsOf, aliasOf }).then((r) => {
      if (cancelled) return;
      setLayout(r);
      setLayoutBusy(false);
    });
    return () => {
      cancelled = true;
    };
  }, [vg, prefs.direction, url.view, currentLayoutKey, aliasesPending]); // eslint-disable-line react-hooks/exhaustive-deps
  // the layout state still holds the previous view's layout until the new one is computed
  const layoutCurrent = Boolean(layout && vg && layout.vg === vg && layout.direction === prefs.direction && layout.key === currentLayoutKey);

  // ------------------------------------------------------------------ selection + requests
  // a shared deep link (?node= without a remembered viewport) opens centered on that node
  const [requests, setRequests] = useState<CanvasRequests>(() => ({
    view: { seq: 0, mode: 'restore' },
    center: url.node && !loadViewport(projectId, lens) ? { id: url.node, seq: 1 } : null,
  }));
  /** automatic view once the new layout is drawn: 'restore' the lens's remembered viewport, or a 'readable' one */
  const requestView = useCallback(
    (mode: CanvasRequests['view']['mode']) => setRequests((r) => ({ ...r, view: { seq: r.view.seq + 1, mode } })),
    [],
  );
  const [viewInfo, setViewInfo] = useState<ViewInfo | null>(null);

  // Automatic views follow the URL state, not the click: the URL updates after the click's state updates,
  // so a request issued in the click handler was consumed by the previous lens's layout (UX-3). Deriving
  // it from the lens/level transition also covers back/forward navigation.
  const prevView = useRef({ lens, level: url.level });
  useEffect(() => {
    const prev = prevView.current;
    prevView.current = { lens, level: url.level };
    if (prev.lens !== lens) requestView('restore');
    else if (prev.level !== url.level) requestView('readable');
  }, [lens, url.level, requestView]);
  // "Whole system" resets several URL params: request the view once they are all applied
  const [wholeIntent, setWholeIntent] = useState(0);
  const wholePending = useRef(false);
  useEffect(() => {
    if (!wholePending.current) return;
    if (url.node || url.edge || url.expand.length || url.collapse.length || url.level || url.focus) return;
    wholePending.current = false;
    requestView('readable');
  }, [wholeIntent, url.node, url.edge, url.expand.length, url.collapse.length, url.level, url.focus, requestView]);
  const fitAll = useCallback(() => void rf.fitView({ padding: 0.12, duration: reducedMotion ? 0 : 220, maxZoom: 1.25 }), [rf, reducedMotion]);
  const requestCenter = useCallback((id: string) => setRequests((r) => ({ ...r, center: { id, seq: (r.center?.seq ?? 0) + 1 } })), []);
  const [pickMode, setPickMode] = useState<'from' | 'to' | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [highlightConcept, setHighlightConcept] = useState<string | null>(null);

  const selectFromCanvas = useCallback((id: string) => update({ node: id, edge: null }), [update]);
  const selectExternal = useCallback(
    (id: string) => {
      update({ node: id, edge: null, view: url.view });
      requestCenter(id);
      if (narrow) setNavOpenNarrow(false);
    },
    [update, requestCenter, url.view, narrow],
  );
  const selectEdge = useCallback((id: string) => update({ edge: id, node: null }), [update]);
  const clearSelection = useCallback(() => {
    if (pickMode) {
      setPickMode(null);
      return;
    }
    update({ node: null, edge: null, focus: null, isolate: false });
  }, [update, pickMode]);

  const onPick = useCallback(
    (id: string) => {
      if (pickMode === 'from') {
        update({ pathFrom: id });
        setPickMode(url.pathTo ? null : 'to');
      } else if (pickMode === 'to') {
        update({ pathTo: id });
        setPickMode(null);
      }
    },
    [pickMode, update, url.pathTo],
  );

  // screen-reader announcement of expand/collapse results, once the new view is drawn
  const [announcement, setAnnouncement] = useState('');
  const pendingToggle = useRef<{ id: string; action: 'expand' | 'collapse'; at: number } | null>(null);

  const expandNode = useCallback(
    (id: string) => {
      const n = lensData?.nodes.get(id);
      if (!n) return;
      pendingToggle.current = { id, action: 'expand', at: Date.now() };
      const expand = new Set(expandSet);
      const collapse = new Set(collapseSet);
      collapse.delete(id);
      if (!isOpenByRule(n, { level, expand, collapse })) expand.add(id);
      update({ expand: [...expand], collapse: [...collapse] });
    },
    [lensData, expandSet, collapseSet, level, update],
  );
  const collapseNode = useCallback(
    (id: string) => {
      const n = lensData?.nodes.get(id);
      if (!n) return;
      pendingToggle.current = { id, action: 'collapse', at: Date.now() };
      const expand = new Set(expandSet);
      const collapse = new Set(collapseSet);
      expand.delete(id);
      if (isOpenByRule(n, { level, expand, collapse })) collapse.add(id);
      update({ expand: [...expand], collapse: [...collapse] });
    },
    [lensData, expandSet, collapseSet, level, update],
  );

  useEffect(() => {
    const t = pendingToggle.current;
    if (!t || !vg) return;
    if (Date.now() - t.at > 15_000) {
      pendingToggle.current = null;
      return;
    }
    if (url.view !== 'table' && !layoutCurrent) return;
    const toggled = lensData?.nodes.get(t.id);
    const msg = describeToggle(vg, t.id, t.action, toggled ? displayName(toggled, aliases) : shortId(t.id));
    if (msg) {
      pendingToggle.current = null;
      setAnnouncement(msg);
    }
  }, [vg, layoutCurrent, url.view, lensData, aliases]);

  const changeLens = useCallback(
    (l: LensId) => {
      update({ lens: l }); // the automatic view follows the lens change (effect above)
      setHighlightConcept(null);
    },
    [update],
  );
  const changeLevel = useCallback(
    (l: ViewLevel) => {
      update({ level: l, expand: [], collapse: [] }); // the automatic view follows the level change
    },
    [update],
  );
  const wholeSystem = useCallback(() => {
    update({ node: null, edge: null, focus: null, isolate: false, expand: [], collapse: [], level: null, pathFrom: null, pathTo: null, flow: null });
    setPickMode(null);
    setHighlightConcept(null);
    wholePending.current = true;
    setWholeIntent((n) => n + 1);
  }, [update]);
  const toggleFlow = useCallback((id: string) => update({ flow: url.flow === id ? null : id }), [update, url.flow]);

  // reveal a node selected from outside the canvas (navigator, search, deep link) by expanding its ancestors
  const revealedRef = useRef<string | null>(null);
  useEffect(() => {
    const id = url.node;
    if (!id || !archData || lens !== 'system' || !vgFull) return;
    if (revealedRef.current === id) return;
    if (vgFull.byId.has(id)) {
      revealedRef.current = id;
      return;
    }
    let chain = archData.nodes.has(id) ? ancestorsOf(archData, id) : null;
    if (!chain) {
      const bc = nodeDetail.data?.breadcrumb;
      if (!bc) return;
      chain = bc.map((b) => b.id).filter((x) => x !== id);
    }
    revealedRef.current = id;
    const patch = revealOverrides(archData, chain, { level, expand: expandSet, collapse: collapseSet });
    if (patch) update(patch, { replace: true });
  }, [url.node, archData, lens, vgFull, nodeDetail.data, level, expandSet, collapseSet, update]);

  // Ask drawer scope follows the selection
  const selectedNodeData = nodeDetail.data?.node ?? (url.node ? archData?.nodes.get(url.node) : undefined);
  const selectedName = selectedNodeData ? displayName(selectedNodeData, aliases) : undefined;
  useEffect(() => {
    const ui = useUi.getState();
    if (url.node) ui.setAskScope({ type: 'node', nodeId: url.node }, selectedName ?? shortId(url.node));
    else if (url.edge && !isAggregateEdgeId(url.edge)) ui.setAskScope({ type: 'edge', edgeId: url.edge }, 'Selected relationship');
    else ui.setAskScope({ type: 'project' }, 'Whole project');
  }, [url.node, url.edge, selectedName]);
  useEffect(() => () => useUi.getState().setAskScope({ type: 'project' }, 'Whole project'), []);

  // ------------------------------------------------------------------ highlight (never re-layout)
  const selectedNodeRep = url.node && vg ? (vg.nodeToVisible.get(url.node) ?? null) : null;
  const selectedEdgeRep = url.edge && vg ? (vg.edgeById.has(url.edge) ? url.edge : (vg.edgeToVisible.get(url.edge) ?? null)) : null;

  const flowOverlay = useMemo(() => {
    const f = flowDetail.data?.flow;
    if (!vg) return null;
    if (!f) {
      // detail unavailable (loading or failed): fall back to the summary's component order
      const sum = url.flow ? flowList.data?.flows.find((x) => x.id === url.flow) : undefined;
      if (!sum) return null;
      const badges = new Map<string, number[]>();
      const seq: string[] = [];
      let missing = 0;
      sum.componentIds.forEach((cid, i) => {
        const rep = vg.nodeToVisible.get(cid);
        if (!rep) {
          missing++;
          return;
        }
        seq.push(rep);
        badges.set(rep, [...(badges.get(rep) ?? []), i + 1]);
      });
      const lifted = liftSequence(vg, seq);
      return {
        flow: { name: sum.name, status: sum.status },
        badges,
        missing,
        nodes: lifted.nodes,
        edges: lifted.edges,
      };
    }
    const steps = f.steps.filter((s) => !s.isSubstep).sort((a, b) => a.index - b.index);
    const base = steps.length && Math.min(...steps.map((s) => s.index)) === 0 ? 1 : 0;
    const badges = new Map<string, number[]>();
    let missing = 0;
    const seq: string[] = [];
    for (const s of steps) {
      const target = s.componentId ?? s.nodeId;
      const rep = vg.nodeToVisible.get(target) ?? vg.nodeToVisible.get(s.nodeId);
      if (!rep) {
        missing++;
        continue;
      }
      seq.push(rep);
      const arr = badges.get(rep) ?? [];
      const num = s.index + base;
      if (!arr.includes(num)) arr.push(num);
      badges.set(rep, arr);
    }
    const lifted = liftSequence(vg, seq, steps.map((s) => s.edgeId).filter((x): x is string => Boolean(x)));
    return { flow: { name: f.name, status: f.status }, badges, missing, nodes: lifted.nodes, edges: lifted.edges };
  }, [flowDetail.data, vg, url.flow, flowList.data]);

  const conceptOverlay = useMemo(() => {
    if (!highlightConcept || !vg || !lensQ.data?.concepts) return null;
    const c = lensQ.data.concepts.find((x) => x.concept.id === highlightConcept);
    if (!c) return null;
    const lifted = liftSequence(vg, c.nodeIds);
    return { name: c.concept.name, nodes: lifted.nodes, edges: new Set<string>(), missing: lifted.missing };
  }, [highlightConcept, vg, lensQ.data]);

  const pathOverlay = useMemo(() => {
    if (!pathQ.data?.found || !vg) return null;
    return liftSequence(vg, pathQ.data.nodeIds, pathQ.data.edgeIds);
  }, [pathQ.data, vg]);

  const emphasis = useMemo<Emphasis | null>(() => {
    if (!vg) return null;
    if (pathOverlay) return { nodes: pathOverlay.nodes, edges: pathOverlay.edges, reason: 'path' };
    if (focusSet && !url.isolate) return { nodes: focusSet.nodes, edges: focusSet.edges, reason: 'focus' };
    if (conceptOverlay) return { nodes: conceptOverlay.nodes, edges: conceptOverlay.edges, reason: 'concept' };
    if (flowOverlay) return { nodes: flowOverlay.nodes, edges: flowOverlay.edges, reason: 'flow' };
    if (selectedNodeRep) {
      const n = neighborhood(vg, selectedNodeRep);
      return { nodes: n.nodes, edges: n.edges, reason: 'selection' };
    }
    if (selectedEdgeRep) {
      const e = vg.edgeById.get(selectedEdgeRep);
      if (e) return { nodes: new Set([e.source, e.target]), edges: new Set([e.id]), reason: 'selection' };
    }
    return null;
  }, [vg, pathOverlay, focusSet, url.isolate, conceptOverlay, flowOverlay, selectedNodeRep, selectedEdgeRep]);

  const pathEnds = useMemo(
    () => ({
      from: url.pathFrom && vg ? (vg.nodeToVisible.get(url.pathFrom) ?? null) : null,
      to: url.pathTo && vg ? (vg.nodeToVisible.get(url.pathTo) ?? null) : null,
    }),
    [url.pathFrom, url.pathTo, vg],
  );

  const facets = useMemo(() => (lensData ? presentFacets(lensData) : null), [lensData]);
  const pathOptions = useMemo(
    () =>
      (vg?.nodes ?? [])
        .filter((v) => v.node.kind !== 'system')
        .map((v) => {
          const alias = aliases.get(v.id)?.alias;
          return { id: v.id, label: `${alias ? `${alias} [your alias for ${v.node.name}]` : v.node.name} (${kindMeta(v.node.kind).label})` };
        })
        .sort((a, b) => a.label.localeCompare(b.label)),
    [vg, aliases],
  );
  const isDrawn = useCallback((id: string) => Boolean(vg?.nodeToVisible.has(id)), [vg]);

  const breadcrumb = useMemo(() => {
    if (!url.node) return [];
    if (nodeDetail.data?.breadcrumb?.length) return nodeDetail.data.breadcrumb;
    if (!archData) return [];
    const chain = ancestorsOf(archData, url.node) ?? [];
    return [...chain, url.node]
      .map((id) => archData.nodes.get(id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n))
      .map((n) => ({ id: n.id, name: n.name, level: n.level }));
  }, [url.node, nodeDetail.data, archData]);
  const crumbs = breadcrumb.filter((b) => archData?.nodes.get(b.id)?.kind !== 'system').map((b) => ({ ...b, name: displayName(b, aliases) }));
  const nodeName = useCallback((id: string) => archData?.nodes.get(id)?.name, [archData]);

  // ------------------------------------------------------------------ map export (what is drawn now)
  const getExportSource = useCallback((): MapExportSource | null => {
    if (!layout || !layoutCurrent || !vg || !vg.nodes.length) return null;
    const rv = overview.data?.revision;
    const revision = rv ? [`r${rv.number}`, rv.label && rv.label !== `#${rv.number}` ? rv.label : '', rv.commitSha ? rv.commitSha.slice(0, 7) : ''].filter(Boolean).join(' · ') : (pinnedRev ?? 'active');
    const hidden = vg.hiddenByFilter;
    const notes = [
      hidden.nodes || hidden.edges ? `Hidden by filters: ${hidden.nodes} part${hidden.nodes === 1 ? '' : 's'}, ${hidden.edges} relationship${hidden.edges === 1 ? '' : 's'}.` : '',
      url.isolate && url.focus ? 'Only the focused part of the map is shown.' : '',
      vg.autoCollapsed.length || vg.truncatedEdges
        ? `Kept readable: ${vg.autoCollapsed.length} group${vg.autoCollapsed.length === 1 ? '' : 's'} collapsed, ${vg.truncatedEdges} lower-weight relationship${vg.truncatedEdges === 1 ? '' : 's'} not drawn.`
        : '',
    ].filter(Boolean);
    const levelLabel = VIEW_LEVELS.find((l) => l.level === level);
    return {
      input: {
        layout,
        data: lensData,
        aliases,
        meta: {
          project: p?.project.name ?? 'Project',
          revision,
          lens: LENS_META[lens].label,
          level: levelLabel ? `${levelLabel.level} ${levelLabel.label}` : level,
          generatedAt: new Date(),
          notes,
        },
      },
      fileParts: { project: p?.project.name ?? 'project', revision: rv ? `r${rv.number}` : (pinnedRev ?? 'active'), lens },
    };
  }, [layout, layoutCurrent, vg, overview.data, pinnedRev, url.isolate, url.focus, level, lensData, aliases, p, lens]);

  const nav: InspectorNav = {
    projectId,
    rev,
    pinnedRev,
    onSelectNode: selectExternal,
    onSelectEdge: selectEdge,
    activeFlow: url.flow,
    onToggleFlow: toggleFlow,
  };

  // ------------------------------------------------------------------ page-level states
  if (project.isPending) return <LoadingState label="Opening project" />;
  if (project.isError) {
    const e = errorMessage(project.error);
    return (
      <div className="page">
        <ErrorState title="Couldn’t open this project" message={e.message} recovery={e.recovery ?? 'Return to the project library and try again.'} onRetry={() => void project.refetch()} />
      </div>
    );
  }
  if (!hasRevision) {
    const job = p?.latestJob;
    const running = job && ACTIVE_JOB.includes(job.status);
    return (
      <div className="page">
        <EmptyState
          title={running ? 'The architecture map is being built' : job?.status === 'failed' ? 'Analysis failed' : 'This project has not been analyzed yet'}
          icon={running ? <Loader2 size={22} className="spin-icon" aria-hidden /> : <AlertTriangle size={22} aria-hidden />}
          action={
            <Link className="btn" to={projectBase(projectId)}>
              Go to project home
            </Link>
          }
        >
          {running
            ? `Current stage: ${job.stage}${job.progress ? ` (${job.progress.done}/${job.progress.total} ${job.progress.unit})` : ''}. The map appears as soon as mapping finishes.`
            : job?.error ?? 'Run an analysis from the project home to see the map.'}
        </EmptyState>
      </div>
    );
  }

  const style = {
    '--ax-nav-w': `${widths.nav}px`,
    '--ax-insp-w': `${widths.insp}px`,
  } as CSSProperties;
  const showNav = narrow ? navOpenNarrow : !navCollapsed;
  const hasSelection = Boolean(url.node || url.edge);
  const showInsp = narrow ? hasSelection && !inspCollapsed : !inspCollapsed;
  const lensUnavailable = lens !== 'system' && lensQ.data && !lensQ.data.applicable;
  const lensAvail = overview.data?.lenses;
  const coverage = overview.data?.coverage;
  const unmappedEntry = coverage ? Math.max(0, coverage.entryPoints - coverage.mappedEntryPoints) : 0;
  const graphLoading = lens === 'system' ? arch.isPending : lensQ.isPending;
  const graphError = lens === 'system' ? arch.error : lensQ.error;

  // ------------------------------------------------------------------ inspector content
  let inspector: ReactNode;
  if (url.node) {
    inspector = (
      <NodeInspector
        key={url.node}
        nav={nav}
        nodeId={url.node}
        detail={nodeDetail}
        fallback={lensData?.nodes.get(url.node) ?? archData?.nodes.get(url.node)}
        data={lensData}
        vg={vg}
        onExpandOnMap={(id) => {
          expandNode(id);
          requestCenter(id);
        }}
        onFocusNeighbors={() => update({ focus: 'neighbors' as FocusMode })}
      />
    );
  } else if (url.edge && isAggregateEdgeId(url.edge)) {
    const ve = vg?.edgeById.get(url.edge);
    inspector = ve ? (
      <AggregateEdgeInspector key={url.edge} nav={nav} edge={ve} data={lensData} />
    ) : (
      <div className="ax-insp__pad">
        <EmptyState title="This summarised relationship is not drawn at the current level">Change the architecture level or select a relationship on the map.</EmptyState>
      </div>
    );
  } else if (url.edge) {
    inspector = <EdgeInspector key={url.edge} nav={nav} edgeId={url.edge} detail={edgeDetail} fallback={lensData?.edges.get(url.edge) ?? archData?.edges.get(url.edge)} />;
  } else {
    inspector = (
      <IdleInspector
        vg={vg}
        lens={lens !== 'system' ? (lensQ.data ?? null) : null}
        projectId={projectId}
        highlightConcept={highlightConcept}
        onHighlightConcept={setHighlightConcept}
        lensLoading={lens !== 'system' && lensQ.isPending}
      />
    );
  }

  // ------------------------------------------------------------------ center content
  let center: ReactNode;
  if (graphLoading) center = <LoadingState label={lens === 'system' ? 'Building the architecture map' : `Loading the ${LENS_META[lens].label} lens`} />;
  else if (graphError) {
    const e = errorMessage(graphError);
    center = (
      <div className="ax-center__msg">
        <ErrorState title="Couldn’t load the map" message={e.message} recovery={e.recovery ?? 'Retry, or open the project home to check the analysis status.'} onRetry={() => void (lens === 'system' ? arch.refetch() : lensQ.refetch())} />
      </div>
    );
  } else if (lensUnavailable) {
    center = (
      <div className="ax-center__msg">
        <EmptyState
          title={`${LENS_META[lens].label} is not applicable to this repository`}
          action={
            <Button onClick={() => changeLens('system')} variant="primary">
              Back to the system map
            </Button>
          }
        >
          {lensQ.data?.reason ?? lensAvail?.find((l) => l.lens === lens)?.reason ?? 'No supporting evidence was found in this snapshot.'}
        </EmptyState>
      </div>
    );
  } else if (!vg || !vg.nodes.length) {
    const hidden = vgFull?.hiddenByFilter.nodes ?? 0;
    center = (
      <div className="ax-center__msg">
        <EmptyState
          title={hidden ? 'Everything is hidden by filters' : 'Nothing to draw for this view'}
          action={
            hidden ? (
              <Button onClick={() => setFilters({ ...filters, hiddenNodeKinds: [], hiddenLayers: [], hiddenEvidence: [], showExternals: true, showStores: true, hideTests: false, hideConfig: false })}>
                Reset filters
              </Button>
            ) : lens !== 'system' ? (
              <Button onClick={() => changeLens('system')}>Back to the system map</Button>
            ) : (
              <Link className="btn" to={targetUrl(projectId, { type: 'coverage' }, pinnedRev)}>
                Open coverage
              </Link>
            )
          }
        >
          {hidden
            ? `${hidden} part${hidden === 1 ? ' is' : 's are'} hidden by the current filters.`
            : lens === 'system'
              ? 'The analysis did not map any architecture components for this revision. The coverage page explains what was analyzed and what was not.'
              : (lensQ.data?.notes?.[0] ?? 'This lens has no elements for this repository.')}
        </EmptyState>
      </div>
    );
  } else if (url.view === 'table') {
    center = (
      <TableView
        vg={vg}
        data={lensData!}
        selectedNode={selectedNodeRep}
        selectedEdge={selectedEdgeRep}
        emphasis={emphasis}
        flows={flowList.data?.flows}
        childErrors={childErrorSet}
        onSelectNode={selectFromCanvas}
        onSelectEdge={selectEdge}
        onExpand={expandNode}
        onCollapse={collapseNode}
        onRetryChildren={children.refetch}
        onToggleFlow={toggleFlow}
      />
    );
  } else {
    center = layout ? (
      <GraphCanvas
        projectId={projectId}
        lens={lens}
        layout={layout}
        layoutCurrent={layoutCurrent}
        data={lensData!}
        aliases={aliases}
        childErrors={childErrorSet}
        selectedNode={selectedNodeRep}
        selectedEdge={selectedEdgeRep}
        emphasis={emphasis}
        flowSteps={flowOverlay?.badges ?? null}
        pathEnds={pathEnds}
        direction={layout.direction}
        showMinimap={prefs.minimap && !narrow}
        reducedMotion={reducedMotion}
        requests={requests}
        pickMode={pickMode}
        onPick={onPick}
        onSelectNode={selectFromCanvas}
        onSelectEdge={selectEdge}
        onClear={clearSelection}
        onExpand={expandNode}
        onCollapse={collapseNode}
        onRetryChildren={children.refetch}
        onOpenHelp={() => {
          setOptionsOpen(true); // on phones the shortcuts help lives in the collapsed options row
          setHelpOpen(true);
        }}
        onViewInfo={setViewInfo}
      />
    ) : (
      <LoadingState label="Arranging the map" />
    );
  }

  const hb = vg?.hiddenByFilter;

  return (
    <AliasProvider value={aliases}>
    <div className="ax-explorer" style={style}>
      {/* ---------------- toolbar ---------------- */}
      <div className="ax-topbar">
        <h1 className="sr-only">Architecture explorer{p?.project.name ? ` — ${p.project.name}` : ''}</h1>
        <div className="ax-topbar__row">
          <button
            type="button"
            className="btn sm icon"
            aria-label={showNav ? 'Hide navigator' : 'Show navigator'}
            aria-pressed={showNav}
            title={showNav ? 'Hide navigator' : 'Show navigator'}
            onClick={() => (narrow ? setNavOpenNarrow(!navOpenNarrow) : toggleNavigator())}
          >
            {showNav ? <PanelLeftClose size={15} aria-hidden /> : <PanelLeftOpen size={15} aria-hidden />}
          </button>
          <Breadcrumb items={crumbs} onWholeSystem={wholeSystem} onSelect={selectExternal} wholeSystemActive={!url.node && !url.edge} />
          <span className="grow" />
          <SearchBox
            projectId={projectId}
            rev={rev}
            pinnedRev={pinnedRev}
            onPickNode={selectExternal}
            onPickEdge={selectEdge}
            onPickFlow={(id) => update({ flow: id })}
            nodeName={nodeName}
          />
          {phone ? (
            <button
              type="button"
              className="btn sm"
              aria-expanded={optionsOpen}
              aria-controls="ax-map-options"
              onClick={() => setOptionsOpen((o) => !o)}
              title="Lens, level, filters, focus, path and view options"
            >
              <SlidersHorizontal size={15} aria-hidden /> Options
              {lens !== 'system' ? <span className="ax-options-hint">· {LENS_META[lens].label}</span> : null}
              {activeFilterCount(filters) ? <span className="ax-options-hint">· {activeFilterCount(filters)} filter{activeFilterCount(filters) === 1 ? '' : 's'}</span> : null}
            </button>
          ) : null}
          <ViewToggle view={url.view} onChange={(v) => update({ view: v })} />
          {!narrow ? (
            <button
              type="button"
              className="btn sm icon"
              aria-label={inspCollapsed ? 'Show inspector' : 'Hide inspector'}
              aria-pressed={!inspCollapsed}
              title={inspCollapsed ? 'Show inspector' : 'Hide inspector'}
              onClick={toggleInspector}
            >
              {inspCollapsed ? <PanelRightOpen size={15} aria-hidden /> : <PanelRightClose size={15} aria-hidden />}
            </button>
          ) : null}
        </div>
        {!phone || optionsOpen ? (
          <div className="ax-topbar__row ax-topbar__row--controls" role="toolbar" aria-label="Map options" id="ax-map-options">
            <LensSwitcher lens={lens} lenses={lensAvail} onChange={changeLens} />
            <LevelControl level={level} onChange={changeLevel} />
            <FiltersPopover filters={filters} facets={facets} onChange={setFilters} />
            <FocusControl
              focus={url.focus}
              isolate={url.isolate}
              enabled={Boolean(selRepFull)}
              onChange={(f) => update({ focus: f, isolate: f ? url.isolate : false })}
              onIsolate={(v) => update({ isolate: v })}
            />
            <PathTool
              options={pathOptions}
              from={url.pathFrom}
              to={url.pathTo}
              selectedNode={url.node}
              onChange={(from, to) => update({ pathFrom: from, pathTo: to })}
              onPickMode={(m) => setPickMode(m)}
            />
            <span className="grow" />
            {url.view === 'graph' ? (
              <CanvasControls
                reducedMotion={reducedMotion}
                minimap={prefs.minimap}
                legend={prefs.legend}
                direction={prefs.direction}
                onMinimap={(v) => setPrefs({ minimap: v })}
                onLegend={(v) => setPrefs({ legend: v })}
                onDirection={(d) => {
                  setPrefs({ direction: d });
                  requestView('readable');
                }}
              />
            ) : null}
            {url.view === 'graph' ? (
              <ExportMapMenu getSource={getExportSource} disabledReason={!vg?.nodes.length ? 'nothing is drawn' : !layoutCurrent ? 'the map is being arranged' : null} />
            ) : null}
            <ShortcutsHelp open={helpOpen} onOpenChange={setHelpOpen} />
          </div>
        ) : null}
      </div>

      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>

      {/* ---------------- body ---------------- */}
      <div className={`ax-body ${narrow ? 'is-narrow' : ''}`}>
        {showNav ? (
          <>
            <aside className="ax-panel ax-panel--nav" aria-label="Navigator">
              {narrow ? (
                <div className="ax-panel__close">
                  <button type="button" className="btn sm ghost icon" aria-label="Close navigator" onClick={() => setNavOpenNarrow(false)}>
                    <X size={15} aria-hidden />
                  </button>
                </div>
              ) : null}
              <Navigator
                projectId={projectId}
                rev={rev}
                pinnedRev={pinnedRev}
                data={archData}
                loading={arch.isPending}
                childLoading={children.loading}
                childErrors={children.errors}
                requestChildren={requestChildren}
                retryChildren={children.refetch}
                selectedId={url.node}
                isDrawn={isDrawn}
                onSelect={selectExternal}
                flows={flowList.data?.flows}
                flowsLoading={flowList.isPending}
                flowsError={flowList.error}
                activeFlow={url.flow}
                onToggleFlow={toggleFlow}
                lenses={lensAvail}
                lens={lens}
                onLens={changeLens}
              />
            </aside>
            {!narrow ? <PanelResizer label="Resize navigator" value={widths.nav} min={200} max={480} side="left" onChange={(v) => setWidths({ nav: v })} /> : null}
          </>
        ) : null}

        <div className="ax-center" role="region" aria-label={url.view === 'table' ? 'Architecture table view' : 'Architecture map'}>
          {/* banners */}
          <div className="ax-banners" aria-live="polite">
            {overview.data?.isStale ? (
              <div className="ax-banner is-warn">
                <AlertTriangle size={14} aria-hidden /> You are viewing an older revision ({overview.data.revision.label || `#${overview.data.revision.number}`}). Facts may be stale.
                <Link to={`${projectBase(projectId)}/explore${withoutParam(`?${search}`, 'rev')}`}>View the latest</Link>
              </div>
            ) : null}
            {/* partial analysis: the project layout already shows one banner for the viewed revision */}
            {pickMode ? (
              <div className="ax-banner is-info" role="status">
                <MousePointerClick size={14} aria-hidden /> Click a part on the map to set the path {pickMode === 'from' ? 'start' : 'end'} (Escape cancels).
                <button type="button" className="btn sm ghost" onClick={() => setPickMode(null)}>
                  Cancel
                </button>
              </div>
            ) : null}
            {url.pathFrom || url.pathTo ? (
              <div className={`ax-banner ${pathQ.data && !pathQ.data.found ? 'is-warn' : 'is-info'}`}>
                <Route size={14} aria-hidden />
                {!url.pathFrom || !url.pathTo ? (
                  <span>Choose {url.pathFrom ? 'an end' : 'a start'} for the path.</span>
                ) : url.pathFrom === url.pathTo ? (
                  <span>Start and end are the same part.</span>
                ) : pathQ.isPending ? (
                  <span>Tracing a path…</span>
                ) : pathQ.isError ? (
                  <span>Path search failed: {errorMessage(pathQ.error).message}</span>
                ) : pathQ.data?.found ? (
                  <span>
                    Known path: {pathQ.data.nodeIds.length} parts, {pathQ.data.edgeIds.length} relationship{pathQ.data.edgeIds.length === 1 ? '' : 's'}. {pathQ.data.message}
                  </span>
                ) : (
                  <span>{pathQ.data?.message || 'No known path between these parts in the analysis.'}</span>
                )}
                <button type="button" className="btn sm ghost" onClick={() => update({ pathFrom: null, pathTo: null })}>
                  Clear path
                </button>
              </div>
            ) : null}
            {url.flow ? (
              <div className="ax-banner is-info">
                <Workflow size={14} aria-hidden />
                {flowDetail.isPending && !flowOverlay ? (
                  <span>Loading flow…</span>
                ) : flowDetail.isError && !flowOverlay ? (
                  <span>Couldn’t load this flow: {errorMessage(flowDetail.error).message}</span>
                ) : flowOverlay ? (
                  <span>
                    Flow “{flowOverlay.flow.name}” — numbers show step order.
                    {flowOverlay.flow.status === 'partial' ? ' Partially mapped.' : ''}
                    {flowOverlay.missing ? ` ${flowOverlay.missing} step${flowOverlay.missing === 1 ? ' is' : 's are'} in parts not drawn here.` : ''}
                  </span>
                ) : null}
                <Link to={targetUrl(projectId, { type: 'flow', flowId: url.flow }, pinnedRev)}>Open in Flow lab</Link>
                <button type="button" className="btn sm ghost" onClick={() => update({ flow: null })}>
                  Clear
                </button>
              </div>
            ) : null}
            {conceptOverlay ? (
              <div className="ax-banner is-info">
                <Highlighter size={14} aria-hidden /> Highlighting where “{conceptOverlay.name}” is used.
                <button type="button" className="btn sm ghost" onClick={() => setHighlightConcept(null)}>
                  Clear
                </button>
              </div>
            ) : null}
            {url.focus && selRepFull ? (
              <div className="ax-banner is-info">
                <Eye size={14} aria-hidden /> Focus: {url.focus === 'neighbors' ? 'direct neighbors' : url.focus === 'upstream' ? 'upstream impact (what depends on it)' : 'downstream dependencies'} of “
                {vgFull?.byId.get(selRepFull) ? displayName(vgFull.byId.get(selRepFull)!.node, aliases) : ''}”{url.isolate ? ' — only the focused part is shown.' : '.'}
                <button type="button" className="btn sm ghost" onClick={() => update({ focus: null, isolate: false })}>
                  Clear
                </button>
              </div>
            ) : null}
          </div>

          <div className="ax-center__main">
            {center}
            {prefs.legend && url.view === 'graph' && vg?.nodes.length ? (
              <div className="ax-legend-wrap">
                <Legend onClose={() => setPrefs({ legend: false })} />
              </div>
            ) : null}
            {layoutBusy && url.view === 'graph' && layout ? (
              <div className="ax-busy" role="status">
                <span className="spinner" aria-hidden /> Arranging…
              </div>
            ) : null}
          </div>

          {/* status line: honest counters */}
          {vg && vg.nodes.length ? (
            <div className="ax-status" role="status" aria-live="polite">
              <span>
                {vg.nodes.length} part{vg.nodes.length === 1 ? '' : 's'} · {vg.edges.length} relationship{vg.edges.length === 1 ? '' : 's'}
              </span>
              {hb && (hb.nodes || hb.edges) ? (
                <span className="ax-status__item">
                  Hidden by filter: {hb.nodes ? `${hb.nodes} part${hb.nodes === 1 ? '' : 's'}` : ''}
                  {hb.nodes && hb.edges ? ', ' : ''}
                  {hb.edges ? `${hb.edges} relationship${hb.edges === 1 ? '' : 's'}` : ''}
                </span>
              ) : null}
              {hb?.crossCuttingEdges ? (
                <span className="ax-status__item">
                  {hb.crossCuttingEdges} cross-cutting relationship{hb.crossCuttingEdges === 1 ? '' : 's'} hidden{' '}
                  <button type="button" className="ax-linkbtn" onClick={() => setFilters({ ...filters, showCrossCutting: true })}>
                    Show
                  </button>
                </span>
              ) : filters.showCrossCutting ? (
                <span className="ax-status__item">
                  <button type="button" className="ax-linkbtn" onClick={() => setFilters({ ...filters, showCrossCutting: false })}>
                    Hide cross-cutting relationships
                  </button>
                </span>
              ) : null}
              {vg.autoCollapsed.length ? (
                <span className="ax-status__item" title={`To keep the map readable, at most about ${MAX_VISIBLE_NODES} parts are drawn at once.`}>
                  {vg.autoCollapsed.length} group{vg.autoCollapsed.length === 1 ? '' : 's'} kept collapsed to stay readable — open them one at a time or use the Table view
                </span>
              ) : null}
              {vg.truncatedEdges ? (
                <span className="ax-status__item">{vg.truncatedEdges} lower-weight relationships not drawn</span>
              ) : null}
              {arch.data?.filesOmitted && lens === 'system' ? (
                <span className="ax-status__item" title="Large repositories get a bounded first map; what is inside a group is fetched when you open it.">
                  Large repository: parts inside a group load when you open it
                </span>
              ) : null}
              {url.view === 'graph' && viewInfo && viewInfo.outside > 0 ? (
                // not announced on every pan: the counter changes with the viewport
                <span className="ax-status__item" aria-live="off">
                  {viewInfo.outside} of {viewInfo.total} parts outside the view{' '}
                  <button type="button" className="ax-linkbtn" onClick={fitAll} title="Fit the whole map to the view (F)">
                    Fit all
                  </button>
                </span>
              ) : null}
              {coverage && (coverage.unresolvedFiles || unmappedEntry) ? (
                <span className="ax-status__item">
                  Not on the map (analysis gaps): {coverage.unresolvedFiles ? `${coverage.unresolvedFiles} unmapped file${coverage.unresolvedFiles === 1 ? '' : 's'}` : ''}
                  {coverage.unresolvedFiles && unmappedEntry ? ', ' : ''}
                  {unmappedEntry ? `${unmappedEntry} unmapped entry point${unmappedEntry === 1 ? '' : 's'}` : ''}{' '}
                  <Link to={targetUrl(projectId, { type: 'coverage' }, pinnedRev)}>Coverage</Link>
                </span>
              ) : null}
              {layout?.engine === 'grid' && url.view === 'graph' ? (
                <span className="ax-status__item" title={layout.error}>
                  Automatic layout unavailable — showing a simple grid
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {showInsp ? (
          <>
            {!narrow ? <PanelResizer label="Resize inspector" value={widths.insp} min={300} max={640} side="right" onChange={(v) => setWidths({ insp: v })} /> : null}
            <aside className="ax-panel ax-panel--insp" aria-label="Inspector">
              {narrow ? (
                <div className="ax-panel__close">
                  <button type="button" className="btn sm ghost icon" aria-label="Close inspector" onClick={clearSelection}>
                    <X size={15} aria-hidden />
                  </button>
                </div>
              ) : null}
              {inspector}
            </aside>
          </>
        ) : null}
      </div>
    </div>
    </AliasProvider>
  );
}
