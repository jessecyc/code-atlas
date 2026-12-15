/**
 * Custom React Flow nodes: a leaf card (collapsed unit/component/file/external...) and an open group
 * container (unit or component shown with its children inside).
 * Encodings: lucide icon per kind + kind/layer text, layer accent stripe, dashed border + "external"
 * label for black boxes, evidence marker icon + text for inferred/unknown, cross-cutting marker,
 * collapsed counts, and a user alias (alias + generated name + pencil "your alias" marker).
 * Color is never the only signal.
 */
import { memo, type CSSProperties } from 'react';
import { Handle, NodeToolbar, Position, type Node, type NodeProps } from '@xyflow/react';
import { AlertTriangle, CircleDashed, CircleHelp, Maximize2, Minimize2, RefreshCw, Shield } from 'lucide-react';
import type { EvidenceStatus } from '@codeatlas/shared';
import { AliasMarker } from './aliases';
import { useCanvasContext, useCanvasHover } from './canvasContext';
import { kindMeta, LAYER_LABEL, LEVEL_LABEL, layerColor, EVIDENCE_LABEL } from './meta';
import { isExternalNode } from './model';
import type { VisibleNode } from './types';

export type NodeVisualState = 'selected' | 'emph' | 'context' | 'dim' | 'none';

export interface ArchNodeData extends Record<string, unknown> {
  v: VisibleNode;
  state: NodeVisualState;
  degree: number;
  /** flow step order badges */
  steps: number[] | null;
  pathRole: 'from' | 'to' | null;
  contents: string | null;
  crossCutting: boolean;
  /** user alias (display only; the generated name stays visible next to it) */
  alias: string | null;
}

export type ArchFlowNode = Node<ArchNodeData, 'arch' | 'archGroup'>;

function cls(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

const EV_HELP: Record<EvidenceStatus, string> = {
  'source-confirmed': 'Directly supported by inspected source or configuration.',
  'runtime-observed': 'Backed by a user-supplied trace or log.',
  inferred: 'A plausible interpretation, not directly confirmed by source.',
  unknown: 'Insufficient evidence in this snapshot.',
};

export function EvidenceMarker({ status }: { status: EvidenceStatus }) {
  if (status === 'source-confirmed' || status === 'runtime-observed') return null;
  const Icon = status === 'inferred' ? CircleDashed : CircleHelp;
  return (
    <span className={`ax-ev ax-ev--${status}`} title={`${EVIDENCE_LABEL[status]}: ${EV_HELP[status]}`}>
      <Icon size={13} aria-hidden />
      <span className="sr-only">{EVIDENCE_LABEL[status]}</span>
    </span>
  );
}

function StepBadge({ steps }: { steps: number[] }) {
  const shown = steps.slice(0, 3).join(', ') + (steps.length > 3 ? '…' : '');
  return (
    <span className="ax-steps" title={`Flow step${steps.length > 1 ? 's' : ''} ${steps.join(', ')}`}>
      <span className="sr-only">Flow step{steps.length > 1 ? 's' : ''} </span>
      {shown}
    </span>
  );
}

function HoverCard({ data }: { data: ArchNodeData }) {
  const n = data.v.node;
  const { label, Icon } = kindMeta(n.kind);
  return (
    <div className="ax-hovercard" role="tooltip">
      <div className="ax-hovercard__title">
        <Icon size={14} aria-hidden /> <strong>{data.alias ?? n.name}</strong>
      </div>
      {data.alias ? (
        <div className="xs subtle ax-hovercard__alias">
          <AliasMarker compact /> Generated name: {n.name}
        </div>
      ) : null}
      <div className="xs subtle">
        {label} · {LEVEL_LABEL[n.level]} · {LAYER_LABEL[n.layer] ?? n.layer}
      </div>
      {n.summary ? <p className="ax-hovercard__summary">{n.summary}</p> : null}
      <div className="xs muted">
        {EVIDENCE_LABEL[n.evidence.status]}
        {data.contents ? ` · ${data.contents}` : ''} · {data.degree} connection{data.degree === 1 ? '' : 's'} on this view
      </div>
      <div className="xs subtle" style={{ marginTop: 4 }}>
        Click to inspect{data.v.expandable ? ' · double-click to show inside' : ''}
      </div>
    </div>
  );
}

function Handles({ position }: { position: 'source' | 'target' }) {
  const { direction } = useCanvasContext();
  const pos =
    position === 'target' ? (direction === 'RIGHT' ? Position.Left : Position.Top) : direction === 'RIGHT' ? Position.Right : Position.Bottom;
  return <Handle type={position} position={pos} isConnectable={false} className="ax-handle" />;
}

export const ArchNodeView = memo(function ArchNodeView({ id, data }: NodeProps<ArchFlowNode>) {
  const { actions } = useCanvasContext();
  const hovered = useCanvasHover((s) => s.node === id);
  const { v, state, steps, pathRole, contents, crossCutting, alias } = data;
  const n = v.node;
  const { label: kindLabel, Icon } = kindMeta(n.kind);
  const external = isExternalNode(n);
  const isFile = n.kind === 'file';
  return (
    <div
      className={cls('ax-node', `is-${state}`, external && 'is-external', isFile && 'is-file', alias && 'has-alias', pathRole && `is-path-${pathRole}`)}
      style={{ '--ax-layer': layerColor(n.layer) } as CSSProperties}
    >
      <Handles position="target" />
      <span className="ax-node__stripe" aria-hidden />
      <div className="ax-node__body">
        <div className="ax-node__title">
          <Icon size={isFile ? 13 : 15} aria-hidden className="ax-node__icon" />
          <span className="ax-node__name">{alias ?? n.name}</span>
          <EvidenceMarker status={n.evidence.status} />
        </div>
        {alias ? (
          <div className="ax-node__alias">
            <span className="ax-node__orig" title={`Generated name: ${n.name}`}>
              {n.name}
            </span>
            <AliasMarker compact />
          </div>
        ) : null}
        <div className="ax-node__meta">
          <span>{kindLabel}</span>
          {!isFile ? (
            <>
              <span aria-hidden>·</span>
              <span>{LAYER_LABEL[n.layer] ?? n.layer}</span>
            </>
          ) : null}
          {external ? <span className="ax-tag ax-tag--external">external</span> : null}
          {crossCutting && n.layer !== 'crosscutting' ? (
            <span className="ax-tag" title="Cross-cutting: used across many parts of the system">
              <Shield size={10} aria-hidden /> cross-cutting
            </span>
          ) : null}
        </div>
        {!isFile && (contents || v.expandable) ? (
          <div className="ax-node__foot">
            {contents ? <span className="ax-count">{contents}</span> : <span />}
            {v.expandable ? (
              <button
                type="button"
                className="ax-node__expand nodrag nopan"
                onClick={(e) => {
                  e.stopPropagation();
                  actions.expand(id, 'button');
                }}
                aria-label={`Show inside ${alias ?? n.name}`}
                title="Show inside (double-click)"
              >
                <Maximize2 size={11} aria-hidden /> Show inside
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {steps && steps.length ? <StepBadge steps={steps} /> : null}
      {pathRole ? <span className="ax-path-tag">{pathRole === 'from' ? 'Path start' : 'Path end'}</span> : null}
      <Handles position="source" />
      <NodeToolbar isVisible={hovered} position={Position.Top} offset={10}>
        <HoverCard data={data} />
      </NodeToolbar>
    </div>
  );
});

export const ArchGroupView = memo(function ArchGroupView({ id, data }: NodeProps<ArchFlowNode>) {
  const { actions, childErrors } = useCanvasContext();
  const { v, state, steps, pathRole, contents, crossCutting, alias } = data;
  const n = v.node;
  const { label: kindLabel, Icon } = kindMeta(n.kind);
  const external = isExternalNode(n);
  const failed = v.pending && childErrors.has(id);
  // bounded first map: some parts are drawn, the rest could not be fetched
  const restFailed = !v.pending && Boolean(v.incomplete) && childErrors.has(id);
  return (
    <div
      className={cls('ax-group', `is-${state}`, n.kind === 'system' && 'is-system', external && 'is-external', pathRole && `is-path-${pathRole}`)}
      style={{ '--ax-layer': layerColor(n.layer) } as CSSProperties}
    >
      <Handles position="target" />
      <div className="ax-group__header">
        <Icon size={15} aria-hidden className="ax-node__icon" />
        <span className="ax-group__name">{alias ?? n.name}</span>
        {alias ? (
          <>
            <span className="ax-group__orig" title={`Generated name: ${n.name}`}>
              {n.name}
            </span>
            <AliasMarker compact />
          </>
        ) : null}
        <span className="ax-group__kind">{n.kind === 'system' ? 'System boundary' : kindLabel}</span>
        <EvidenceMarker status={n.evidence.status} />
        {crossCutting ? (
          <span className="ax-tag" title="Cross-cutting">
            <Shield size={10} aria-hidden /> cross-cutting
          </span>
        ) : null}
        {contents ? <span className="ax-count ax-group__count">{contents}</span> : <span className="grow" />}
        {restFailed ? (
          <button
            type="button"
            className="btn sm nodrag nopan ax-group__retry"
            onClick={(e) => {
              e.stopPropagation();
              actions.retryChildren(id);
            }}
            title="Some parts inside could not be loaded. Retry"
          >
            <AlertTriangle size={12} aria-hidden /> Not all parts loaded · Retry
          </button>
        ) : null}
        <button
          type="button"
          className="ax-group__collapse nodrag nopan"
          onClick={(e) => {
            e.stopPropagation();
            actions.collapse(id, 'button');
          }}
          aria-label={`Collapse ${alias ?? n.name}`}
          title="Collapse group"
        >
          <Minimize2 size={12} aria-hidden />
        </button>
      </div>
      {v.pending ? (
        <div className="ax-group__note" role={failed ? 'alert' : 'status'}>
          {failed ? (
            <>
              <AlertTriangle size={13} aria-hidden /> Couldn’t load what is inside.
              <button
                type="button"
                className="btn sm nodrag nopan"
                onClick={(e) => {
                  e.stopPropagation();
                  actions.retryChildren(id);
                }}
              >
                <RefreshCw size={12} aria-hidden /> Retry
              </button>
            </>
          ) : (
            <>
              <span className="spinner" aria-hidden /> Loading what is inside…
            </>
          )}
        </div>
      ) : null}
      {v.allChildrenHidden > 0 ? (
        <div className="ax-group__note">
          All {v.allChildrenHidden} item{v.allChildrenHidden === 1 ? '' : 's'} inside are hidden by filters.
        </div>
      ) : null}
      {steps && steps.length ? <StepBadge steps={steps} /> : null}
      <Handles position="source" />
    </div>
  );
});

export const nodeTypes = { arch: ArchNodeView, archGroup: ArchGroupView };
