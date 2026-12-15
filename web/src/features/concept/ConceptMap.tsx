/**
 * Knowledge atlas concept map (BRD FR-11): project concepts and their prerequisites laid
 * out top-to-bottom by ELK (prerequisite above -> concept that builds on it below). Nodes carry the
 * mastery state as icon + text, and whether the concept is used in this project.
 */
import { memo, useEffect, useMemo, useState } from 'react';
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
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { FileCode2, Signpost } from 'lucide-react';
import type { MasteryState } from '@codeatlas/shared';
import { Spinner } from '../../components/ui';
import { gridLayout, layeredLayout, polylineMidpoint, roundedPath, type LayoutResult, type Point } from '../flow/elkLayout';
import { MasteryBadge, MasteryLegend } from '../learn/mastery';
import { categoryLabel } from './ConceptDrawer';
import '../flow/flow.css';

export interface MapConcept {
  id: string;
  name: string;
  category: string;
  inProject: boolean;
  mastery: MasteryState;
  basis?: string;
}
export interface MapEdge {
  from: string;
  to: string;
  kind: 'prerequisite' | 'related' | 'alternative';
}

const W = 220;
const H = 72;

type CNodeData = { c: MapConcept; selected: boolean; onOpen: (id: string) => void };
type CNode = Node<CNodeData, 'concept'>;
type CEdgeData = { kind: MapEdge['kind']; points?: Point[]; labelPos?: Point };
type CEdge = Edge<CEdgeData, 'cedge'>;

const ConceptNodeView = memo(function ConceptNodeView({ data }: NodeProps<CNode>) {
  const { c } = data;
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} className="fstep-handle" />
      <button
        type="button"
        className={`cmap-node nodrag nopan${c.inProject ? '' : ' prereq-only'}${data.selected ? ' selected' : ''}`}
        onClick={() => data.onOpen(c.id)}
        aria-label={`${c.name}. ${categoryLabel(c.category)}. ${c.inProject ? 'Used in this project' : 'Prerequisite, not detected in this project'}. Open concept.`}
        aria-current={data.selected ? 'true' : undefined}
      >
        <span className="cmap-name" title={c.name}>
          {c.name}
        </span>
        <span className="cmap-meta">
          {c.inProject ? <FileCode2 size={11} aria-hidden /> : <Signpost size={11} aria-hidden />}
          <span>{c.inProject ? 'Used here' : 'Prerequisite'}</span>
          <MasteryBadge state={c.mastery} basis={c.basis} compact />
        </span>
      </button>
      <Handle type="source" position={Position.Bottom} isConnectable={false} className="fstep-handle" />
    </>
  );
});

const STROKE: Record<MapEdge['kind'], { color: string; dash?: string }> = {
  prerequisite: { color: 'var(--text-3)' },
  related: { color: 'var(--border-strong)', dash: '5 4' },
  alternative: { color: 'var(--warn)', dash: '2 4' },
};

function ConceptEdgeView({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd }: EdgeProps<CEdge>) {
  const kind = data?.kind ?? 'prerequisite';
  let path: string;
  let lp: Point;
  if (data?.points && data.points.length >= 2) {
    path = roundedPath(data.points);
    lp = data.labelPos ?? polylineMidpoint(data.points);
  } else {
    const [p, x, y] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 8 });
    path = p;
    lp = { x, y };
  }
  const s = STROKE[kind];
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={{ stroke: s.color, strokeWidth: 1.5, strokeDasharray: s.dash }} />
      {kind === 'alternative' ? (
        <EdgeLabelRenderer>
          <div className="fedge-label nodrag nopan" style={{ transform: `translate(-50%, -50%) translate(${lp.x}px, ${lp.y}px)` }}>
            <span>alternative</span>
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

const nodeTypes = { concept: ConceptNodeView };
const edgeTypes = { cedge: ConceptEdgeView };

const FIT = { padding: 0.08, maxZoom: 1, minZoom: 0.6 };

export function ConceptMap(props: { concepts: MapConcept[]; edges: MapEdge[]; selectedId: string | null; onOpen: (id: string) => void }) {
  return <ConceptMapInner {...props} />;
}

function ConceptMapInner({
  concepts,
  edges,
  selectedId,
  onOpen,
}: {
  concepts: MapConcept[];
  edges: MapEdge[];
  selectedId: string | null;
  onOpen: (id: string) => void;
}) {
  const ids = useMemo(() => new Set(concepts.map((c) => c.id)), [concepts]);
  const usable = useMemo(
    () => edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to).map((e, i) => ({ ...e, id: `${e.kind}|${e.from}|${e.to}|${i}` })),
    [edges, ids],
  );
  const key = useMemo(() => `${concepts.map((c) => c.id).join(',')}|${usable.map((e) => e.id).join(',')}`, [concepts, usable]);
  const [layout, setLayout] = useState<{ key: string; result: LayoutResult } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const nodesIn = concepts.map((c) => ({ id: c.id, width: W, height: H }));
    // related/alternative links do not define order; only prerequisites drive the layering
    const layoutEdges = usable.filter((e) => e.kind === 'prerequisite').map((e) => ({ id: e.id, source: e.from, target: e.to }));
    layeredLayout(nodesIn, layoutEdges, { direction: 'DOWN', nodeSpacing: 20, layerSpacing: 64 })
      .then((result) => !cancelled && setLayout({ key, result }))
      .catch(() => !cancelled && setLayout({ key, result: gridLayout(nodesIn, 'DOWN', 6) }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const ready = layout && layout.key === key ? layout.result : null;

  const nodes: CNode[] = useMemo(
    () =>
      ready
        ? concepts.map((c) => ({
            id: c.id,
            type: 'concept',
            position: ready.positions[c.id] ?? { x: 0, y: 0 },
            width: W,
            height: H,
            draggable: false,
            selectable: false,
            data: { c, selected: c.id === selectedId, onOpen },
          }))
        : [],
    [ready, concepts, selectedId, onOpen],
  );
  const rfEdges: CEdge[] = useMemo(
    () =>
      ready
        ? usable.map((e) => {
            const route = e.kind === 'prerequisite' ? ready.edges[e.id] : undefined;
            return {
              id: e.id,
              source: e.from,
              target: e.to,
              type: 'cedge',
              data: { kind: e.kind, points: route?.points, labelPos: route?.label },
              markerEnd: e.kind === 'prerequisite' ? { type: MarkerType.ArrowClosed, color: 'var(--text-3)', width: 14, height: 14 } : undefined,
            };
          })
        : [],
    [ready, usable],
  );

  return (
    <div className="knowledge-canvas flow-canvas" role="region" aria-label="Concept map. The list view shows the same concepts as a table.">
      {!ready ? (
        <div className="flow-canvas-loading">
          <Spinner label="Laying out concepts" />
        </div>
      ) : null}
      {ready ? (
        <ReactFlowProvider key={key}>
          <ReactFlow
            nodes={nodes}
            edges={rfEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            fitViewOptions={FIT}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            minZoom={0.15}
            maxZoom={1.6}
            attributionPosition="bottom-right"
          >
            <Background gap={22} size={1.2} color="var(--canvas-dot)" />
            <Controls showInteractive={false} position="top-right" />
          </ReactFlow>
        </ReactFlowProvider>
      ) : null}
      <div className="knowledge-legend" aria-label="Legend">
        <div className="row wrap" style={{ gap: 12 }}>
          <span className="edge-key">
            <svg className="edge-sample" aria-hidden viewBox="0 0 28 8">
              <line x1="0" y1="4" x2="24" y2="4" stroke="var(--text-3)" strokeWidth="1.5" />
              <path d="M22,1 L28,4 L22,7 z" fill="var(--text-3)" />
            </svg>
            Prerequisite → builds on it
          </span>
          <span className="edge-key">
            <svg className="edge-sample" aria-hidden viewBox="0 0 28 8">
              <line x1="0" y1="4" x2="28" y2="4" stroke="var(--border-strong)" strokeWidth="1.5" strokeDasharray="5 4" />
            </svg>
            Related
          </span>
          <span className="edge-key">
            <svg className="edge-sample" aria-hidden viewBox="0 0 28 8">
              <line x1="0" y1="4" x2="28" y2="4" stroke="var(--warn)" strokeWidth="1.5" strokeDasharray="2 4" />
            </svg>
            Alternative
          </span>
          <span className="edge-key">
            <FileCode2 size={11} aria-hidden /> Used here
          </span>
          <span className="edge-key">
            <Signpost size={11} aria-hidden /> Prerequisite only (dashed card)
          </span>
        </div>
        <MasteryLegend />
      </div>
    </div>
  );
}
