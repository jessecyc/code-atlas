/**
 * Custom relationship edge: arrowhead for direction, stroke pattern per semantics
 * (solid = confirmed call/request, dashed = inferred/unknown, dotted = async/messaging,
 * double = data write) and a label on hover/selection. Colors only reinforce the pattern.
 */
import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react';
import { useCanvasHover } from './canvasContext';
import { edgeMeta, edgePattern, type EdgeTone } from './meta';
import type { VisibleEdge } from './types';

export type EdgeVisualState = 'selected' | 'emph' | 'dim' | 'none';

export interface ArchEdgeData extends Record<string, unknown> {
  e: VisibleEdge;
  state: EdgeVisualState;
}

export type ArchFlowEdge = Edge<ArchEdgeData, 'arch'>;

type MarkerKind = EdgeTone | 'active' | 'dim';
const MARKERS: MarkerKind[] = ['flow', 'data', 'async', 'dep', 'active', 'dim'];

export function markerId(kind: MarkerKind): string {
  return `ax-arrow-${kind}`;
}

/** Arrowhead definitions (styled through CSS tokens so they follow the theme). */
export function EdgeMarkers() {
  return (
    <svg className="ax-markers" width="0" height="0" aria-hidden focusable="false">
      <defs>
        {MARKERS.map((m) => (
          <marker
            key={m}
            id={markerId(m)}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            markerUnits="userSpaceOnUse"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" className={`ax-marker ax-marker--${m}`} />
          </marker>
        ))}
      </defs>
    </svg>
  );
}

export function edgeLabelText(e: VisibleEdge): string {
  const parts = [edgeMeta(e.kind).label];
  const protocol = e.primary?.protocol;
  if (protocol) parts.push(protocol);
  if (e.underlying.length > 1) parts.push(`${e.underlying.length} references`);
  if (e.async) parts.push('async');
  return parts.join(' · ');
}

export const ArchEdgeView = memo(function ArchEdgeView({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps<ArchFlowEdge>) {
  const hovered = useCanvasHover((s) => s.edge === id);
  if (!data) return null;
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, curvature: 0.28 });
  const { pattern, double } = edgePattern(data.e);
  const tone = edgeMeta(data.e.kind).tone;
  const active = data.state === 'selected' || data.state === 'emph';
  const marker: MarkerKind = data.state === 'dim' ? 'dim' : active ? 'active' : tone;
  const showLabel = data.state === 'selected' || hovered;
  const className = ['ax-edge', `ax-edge--${tone}`, `ax-edge--${pattern}`, `is-${data.state}`, double ? 'is-double' : ''].filter(Boolean).join(' ');
  return (
    <>
      <BaseEdge id={id} path={path} className={className} markerEnd={`url(#${markerId(marker)})`} interactionWidth={18} />
      {double ? <path d={path} className={`ax-edge-inner is-${data.state}`} fill="none" /> : null}
      {showLabel ? (
        <EdgeLabelRenderer>
          <div
            className={`ax-edge-label nodrag nopan ${data.state === 'selected' ? 'is-selected' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
          >
            {edgeLabelText(data.e)}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});

export const edgeTypes = { arch: ArchEdgeView };
