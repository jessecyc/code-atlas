/**
 * Flow graph mode: steps laid out top-to-bottom by ELK (layered), rendered with React Flow.
 * Branch edges carry their condition, error transitions are dashed with a warning icon,
 * async transitions are dotted with a timer icon. The current step is highlighted and
 * visited steps are marked; steps off the chosen path stay visible but quiet.
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getSmoothStepPath,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { Check, ChevronDown, ChevronUp, LocateFixed } from 'lucide-react';
import type { ArchNode, Flow, FlowStep, FlowTransition } from '@codeatlas/shared';
import { EvidenceBadge } from '../../components/Evidence';
import { Spinner } from '../../components/ui';
import { gridLayout, layeredLayout, polylineMidpoint, roundedPath, type LayoutResult, type Point } from './elkLayout';
import { stepIndex, stepNumbering, transitionLabel, type Walk } from './flowModel';
import { STEP_KIND, TRANSITION_KIND } from './stepKinds';

const NODE_W = 248;
const NODE_H = 104;

type StepStatus = 'current' | 'visited' | 'path' | 'off';
type StepNodeData = {
  step: FlowStep;
  status: StepStatus;
  /** step number by the numbering rule ("3", or "↳" for a branch step); null when not on the chosen path */
  position: string | null;
  /** "Step 3" / "Error branch of step 4" */
  numberLabel: string;
  componentName: string | null;
  onSelect: (id: string) => void;
  substepCount: number;
  expanded: boolean;
  onToggle: (id: string) => void;
};
type StepNodeT = Node<StepNodeData, 'step'>;
type EdgeKind = FlowTransition['kind'] | 'internal';
type FlowEdgeData = { kind: EdgeKind; label: string; points?: Point[]; labelPos?: Point; onPath: boolean };
type FlowEdgeT = Edge<FlowEdgeData, 'flow'>;

const STATUS_TEXT: Record<StepStatus, string> = {
  current: 'Current step',
  visited: 'Visited',
  path: 'Ahead on this path',
  off: 'Not on the chosen path',
};

const StepNodeView = memo(function StepNodeView({ data }: NodeProps<StepNodeT>) {
  const { step, status } = data;
  const K = STEP_KIND[step.kind];
  return (
    <div className={`fstep ${status} kind-${step.kind}${step.isSubstep ? ' substep' : ''}`}>
      <Handle type="target" position={Position.Top} isConnectable={false} className="fstep-handle" />
      <button
        type="button"
        className="fstep-main nodrag nopan"
        onClick={() => data.onSelect(step.id)}
        aria-current={status === 'current' ? 'step' : undefined}
        aria-label={`${data.numberLabel}: ${step.title}. ${K.label}. ${STATUS_TEXT[status]}.`}
        disabled={step.isSubstep}
      >
        <span className="fstep-top">
          <span className="fstep-num" aria-hidden>
            {status === 'visited' ? <Check size={12} /> : (data.position ?? '·')}
          </span>
          <K.Icon size={13} aria-hidden />
          <span className="fstep-kind">{step.isSubstep ? `Internal · ${K.label}` : K.label}</span>
          {step.evidence.status !== 'source-confirmed' ? <EvidenceBadge status={step.evidence.status} compact /> : null}
          {status === 'current' ? <span className="fstep-now">Now</span> : null}
        </span>
        <span className="fstep-title">{step.title}</span>
        {data.componentName ? <span className="fstep-comp">{data.componentName}</span> : null}
      </button>
      {data.substepCount > 0 ? (
        <button
          type="button"
          className="fstep-expand nodrag nopan"
          aria-expanded={data.expanded}
          onClick={() => data.onToggle(step.id)}
          title={data.expanded ? 'Collapse internal calls' : 'Expand internal calls'}
        >
          {data.expanded ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
          {data.substepCount} internal
        </button>
      ) : null}
      <Handle type="source" position={Position.Bottom} isConnectable={false} className="fstep-handle" />
    </div>
  );
});

const EDGE_COLOR: Record<EdgeKind, string> = {
  normal: 'var(--border-strong)',
  branch: 'var(--text-3)',
  error: 'var(--danger)',
  async: 'var(--info)',
  loop: 'var(--text-3)',
  internal: 'var(--border-strong)',
};
const EDGE_DASH: Partial<Record<EdgeKind, string>> = { error: '7 5', async: '2 5', loop: '10 4', internal: '3 3' };

function FlowEdgeView({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd }: EdgeProps<FlowEdgeT>) {
  const kind = data?.kind ?? 'normal';
  const onPath = Boolean(data?.onPath);
  let path: string;
  let lp: Point;
  if (data?.points && data.points.length >= 2) {
    path = roundedPath(data.points);
    lp = data.labelPos ?? polylineMidpoint(data.points);
  } else {
    const [p, lx, ly] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 8 });
    path = p;
    lp = { x: lx, y: ly };
  }
  const color = onPath && (kind === 'normal' || kind === 'branch') ? 'var(--accent)' : EDGE_COLOR[kind];
  const TK = kind === 'internal' ? null : TRANSITION_KIND[kind];
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{ stroke: color, strokeWidth: onPath ? 2.4 : 1.4, strokeDasharray: EDGE_DASH[kind], opacity: onPath || kind !== 'normal' ? 1 : 0.8 }}
      />
      {data?.label ? (
        <EdgeLabelRenderer>
          <div
            className={`fedge-label k-${kind}${onPath ? ' on' : ''} nodrag nopan`}
            style={{ transform: `translate(-50%, -50%) translate(${lp.x}px, ${lp.y}px)` }}
          >
            {TK?.Icon ? <TK.Icon size={11} aria-hidden /> : null}
            <span>{data.label}</span>
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

const nodeTypes = { step: StepNodeView };
const edgeTypes = { flow: FlowEdgeView };

export interface FlowGraphProps {
  flow: Flow;
  walk: Walk;
  currentId: string;
  nodesById: Map<string, ArchNode>;
  onSelect: (stepId: string) => void;
  expanded: Set<string>;
  onToggleExpand: (stepId: string) => void;
  reducedMotion: boolean;
}

export function FlowGraph(props: FlowGraphProps) {
  return <FlowGraphInner {...props} />;
}

/** One React Flow instance per layout: fits the steps around the current one on mount, then follows the current step. */
function FlowCanvas({
  nodes,
  edges,
  frameIds,
  center,
  follow,
  reducedMotion,
}: {
  nodes: StepNodeT[];
  edges: FlowEdgeT[];
  frameIds: string[];
  center: Point | null;
  follow: boolean;
  reducedMotion: boolean;
}) {
  const rf = useReactFlow();
  const [fitOptions] = useState(() => ({ nodes: frameIds.map((id) => ({ id })), padding: 0.2, maxZoom: 1, minZoom: 0.35 }));
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!follow || !center) return;
    void rf.setCenter(center.x, center.y, { zoom: rf.getZoom(), duration: reducedMotion ? 0 : 320 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center?.x, center?.y, follow]);
  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      fitViewOptions={fitOptions}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      minZoom={0.15}
      maxZoom={1.8}
      attributionPosition="bottom-right"
    >
      <Background gap={22} size={1.2} color="var(--canvas-dot)" />
      <Controls showInteractive={false} position="top-right" />
    </ReactFlow>
  );
}

interface StructEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  label: string;
}

function FlowGraphInner({ flow, walk, currentId, nodesById, onSelect, expanded, onToggleExpand, reducedMotion }: FlowGraphProps) {
  const [follow, setFollow] = useState(true);
  const steps = useMemo(() => stepIndex(flow), [flow]);

  const visible = useMemo(() => {
    const shownSubs = new Set<string>();
    for (const pid of expanded) for (const sid of steps.get(pid)?.substeps ?? []) shownSubs.add(sid);
    return flow.steps.filter((s) => !s.isSubstep || shownSubs.has(s.id));
  }, [flow, steps, expanded]);

  const structEdges = useMemo(() => {
    const ids = new Set(visible.map((s) => s.id));
    const out: StructEdge[] = [];
    for (const s of visible) {
      s.next.forEach((t, i) => {
        if (!ids.has(t.stepId)) return;
        out.push({ id: `${s.id}->${t.stepId}#${i}`, source: s.id, target: t.stepId, kind: t.kind, label: transitionLabel(t) });
      });
      if (expanded.has(s.id)) {
        for (const sub of s.substeps) {
          if (ids.has(sub)) out.push({ id: `${s.id}=>${sub}`, source: s.id, target: sub, kind: 'internal', label: '' });
        }
      }
    }
    return out;
  }, [visible, expanded]);

  const structureKey = useMemo(
    () => `${flow.id}|${visible.map((s) => s.id).join(',')}|${structEdges.map((e) => e.id).join(',')}`,
    [flow.id, visible, structEdges],
  );
  const [layout, setLayout] = useState<{ key: string; result: LayoutResult; fallback: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const nodesIn = visible.map((s) => ({ id: s.id, width: NODE_W, height: NODE_H }));
    layeredLayout(nodesIn, structEdges, { direction: 'DOWN', nodeSpacing: 56, layerSpacing: 70 })
      .then((result) => {
        if (!cancelled) setLayout({ key: structureKey, result, fallback: false });
      })
      .catch(() => {
        if (!cancelled) setLayout({ key: structureKey, result: gridLayout(nodesIn, 'DOWN', 3), fallback: true });
      });
    return () => {
      cancelled = true;
    };
    // structureKey captures visible + structEdges
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureKey]);

  const walkPos = useMemo(() => new Map(walk.entries.map((e, i) => [e.stepId, i])), [walk]);
  const numbers = useMemo(() => stepNumbering(flow), [flow]);
  const onPathPairs = useMemo(() => new Set(walk.entries.filter((e) => e.from).map((e) => `${e.from}->${e.stepId}`)), [walk]);
  const currentPos = walkPos.get(currentId) ?? -1;

  const ready = layout && layout.key === structureKey ? layout : null;

  const nodes: StepNodeT[] = useMemo(() => {
    if (!ready) return [];
    return visible.map((s) => {
      const pos = walkPos.get(s.id);
      const status: StepStatus = s.id === currentId ? 'current' : pos === undefined ? 'off' : pos < currentPos ? 'visited' : 'path';
      const comp = s.componentId ? nodesById.get(s.componentId) : nodesById.get(s.nodeId);
      return {
        id: s.id,
        type: 'step',
        position: ready.result.positions[s.id] ?? { x: 0, y: 0 },
        width: NODE_W,
        height: NODE_H,
        draggable: false,
        selectable: false,
        data: {
          step: s,
          status,
          position: pos === undefined ? null : numbers.get(s.id)?.main ? String(numbers.get(s.id)!.n) : '↳',
          numberLabel: numbers.get(s.id)?.label ?? 'Branch step',
          componentName: comp?.name ?? null,
          onSelect,
          substepCount: s.substeps.filter((x) => steps.has(x)).length,
          expanded: expanded.has(s.id),
          onToggle: onToggleExpand,
        },
      };
    });
  }, [ready, visible, walkPos, numbers, currentId, currentPos, nodesById, onSelect, steps, expanded, onToggleExpand]);

  const edges: FlowEdgeT[] = useMemo(() => {
    if (!ready) return [];
    return structEdges.map((e) => {
      const onPath = onPathPairs.has(`${e.source}->${e.target}`);
      const route = ready.result.edges[e.id];
      const color = onPath && (e.kind === 'normal' || e.kind === 'branch') ? 'var(--accent)' : EDGE_COLOR[e.kind];
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: 'flow',
        data: { kind: e.kind, label: e.label, points: route?.points, labelPos: route?.label, onPath },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
        zIndex: onPath ? 2 : 1,
      };
    });
  }, [ready, structEdges, onPathPairs]);

  // steps around the current one frame the initial view; afterwards the view follows the current step
  const frameIds = useMemo(() => {
    if (!ready) return [];
    const ids = walk.entries.map((e) => e.stepId).filter((id) => ready.result.positions[id]);
    const at = Math.max(0, ids.indexOf(currentId));
    const around = ids.slice(Math.max(0, at - 1), at + 2);
    return around.length ? around : visible.map((v) => v.id);
    // only recomputed when a new layout is ready (initial framing)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  const currentPosXY = ready?.result.positions[currentId];
  const center = currentPosXY ? { x: currentPosXY.x + NODE_W / 2, y: currentPosXY.y + NODE_H / 2 } : null;

  return (
    <div className="flow-canvas" role="region" aria-label={`Flow graph for ${flow.name}. The text view lists the same steps as an accessible list.`}>
      {!ready ? (
        <div className="flow-canvas-loading">
          <Spinner label="Laying out steps" />
        </div>
      ) : null}
      {ready ? (
        <ReactFlowProvider key={ready.key}>
          <FlowCanvas nodes={nodes} edges={edges} frameIds={frameIds} center={center} follow={follow} reducedMotion={reducedMotion} />
        </ReactFlowProvider>
      ) : null}
      <div className="flow-legend" aria-label="Legend">
        <span className="legend-item">
          <svg className="edge-sample" aria-hidden viewBox="0 0 28 8">
            <line x1="0" y1="4" x2="28" y2="4" stroke="var(--accent)" strokeWidth="2.4" />
          </svg>
          Chosen path
        </span>
        <span className="legend-item">
          <svg className="edge-sample" aria-hidden viewBox="0 0 28 8">
            <line x1="0" y1="4" x2="28" y2="4" stroke="var(--danger)" strokeWidth="1.6" strokeDasharray="7 5" />
          </svg>
          Error path
        </span>
        <span className="legend-item">
          <svg className="edge-sample" aria-hidden viewBox="0 0 28 8">
            <line x1="0" y1="4" x2="28" y2="4" stroke="var(--info)" strokeWidth="1.6" strokeDasharray="2 5" />
          </svg>
          Async hand-off
        </span>
        <span className="legend-item">
          <span className="legend-num" aria-hidden>
            <Check size={10} />
          </span>
          Visited
        </span>
        <button type="button" className="btn ghost sm" aria-pressed={follow} onClick={() => setFollow(!follow)} title="Keep the current step centred">
          <LocateFixed size={13} aria-hidden /> Follow step
        </button>
      </div>
      {ready?.fallback ? <div className="flow-canvas-note xs">Automatic layout failed; steps are shown in a simple grid.</div> : null}
    </div>
  );
}
