/** The two looks of a part in the detailed diagram: a closed box, and an open frame with its contents inside. */
import { createContext, memo, useContext } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { AppWindow, Cloud, Database, FileText, Folder, FolderOpen, NotebookText, Server, SquareTerminal, User, type LucideIcon } from 'lucide-react';
import type { NodeKind } from '@codeatlas/shared';
import { contentsLabel } from './model';
import type { VisibleNode } from './types';
import { kindWord } from './words';

/** picked: chosen or connected to the chosen one; apart: everything else while something is chosen */
export type Look = 'plain' | 'open' | 'picked' | 'apart';

export interface PartData extends Record<string, unknown> {
  v: VisibleNode;
  look: Look;
}
export type PartNode = Node<PartData, 'closed' | 'frame'>;

export interface BoxActions {
  toggle: (id: string) => void;
  retry: (id: string) => void;
  /** boxes whose contents could not be fetched */
  errors: ReadonlySet<string>;
}
export const BoxActionsContext = createContext<BoxActions>({ toggle: () => {}, retry: () => {}, errors: new Set() });

const ICONS: Partial<Record<NodeKind, [LucideIcon, color: string]>> = {
  actor: [User, 'people'],
  client: [AppWindow, 'see'],
  notebook: [NotebookText, 'see'],
  service: [Server, 'work'],
  worker: [Server, 'work'],
  cli: [SquareTerminal, 'work'],
  pipeline: [SquareTerminal, 'work'],
  job: [SquareTerminal, 'work'],
  datastore: [Database, 'store'],
  cache: [Database, 'store'],
  queue: [Database, 'store'],
  external: [Cloud, 'outside'],
  'ai-service': [Cloud, 'outside'],
  file: [FileText, ''],
};

export function PartIcon({ kind, size = 16 }: { kind: NodeKind; size?: number }) {
  const [Icon, color] = ICONS[kind] ?? [Folder, ''];
  return <Icon size={size} className={`box-icon ${color}`} aria-hidden />;
}

/** Lines are drawn along the corners worked out with the layout; React Flow only needs to know that they can be attached. */
function Ends() {
  return (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </>
  );
}

const ClosedPart = memo(function ClosedPart({ id, data: { v, look } }: NodeProps<PartNode>) {
  const { toggle } = useContext(BoxActionsContext);
  const { name, kind } = v.node;
  const isFile = kind === 'file';
  return (
    <div className={['dg-box', look, isFile ? 'file' : ''].filter(Boolean).join(' ')}>
      <Ends />
      <PartIcon kind={kind} />
      <span className="dg-box-text">
        <span className="dg-box-name">{name}</span>
        {isFile ? null : <span className="dg-box-note">{contentsLabel(v.twin ?? v.node) || kindWord(kind)}</span>}
      </span>
      {v.expandable ? (
        <button
          type="button"
          className="dg-toggle nodrag nopan"
          aria-label={`Show what is inside ${name}`}
          title="Show what is inside"
          onClick={(e) => {
            e.stopPropagation();
            toggle(id);
          }}
        >
          <FolderOpen size={15} aria-hidden />
        </button>
      ) : null}
    </div>
  );
});

const OpenPart = memo(function OpenPart({ id, data: { v, look } }: NodeProps<PartNode>) {
  const { toggle, retry, errors } = useContext(BoxActionsContext);
  const { name, kind } = v.node;
  const failed = errors.has(id);
  return (
    <div className={`dg-frame ${look}`}>
      <Ends />
      <div className="dg-frame-head">
        <PartIcon kind={kind} />
        <span className="dg-box-name">{name}</span>
        <span className="dg-box-note">{[kindWord(kind), contentsLabel(v.twin ?? v.node)].filter(Boolean).join(' · ')}</span>
        <button
          type="button"
          className="dg-toggle nodrag nopan"
          aria-label={`Close ${name}`}
          title="Close"
          onClick={(e) => {
            e.stopPropagation();
            toggle(id);
          }}
        >
          <Folder size={15} aria-hidden />
        </button>
      </div>
      {failed ? (
        <p className="dg-frame-note" role="alert">
          What is inside could not be loaded.{' '}
          <button type="button" className="ui-link nodrag nopan" onClick={() => retry(id)}>
            Try again
          </button>
        </p>
      ) : v.pending ? (
        <p className="dg-frame-note" role="status">
          Loading what is inside…
        </p>
      ) : v.allChildrenHidden ? (
        <p className="dg-frame-note">Only tests and settings are inside. They are not drawn.</p>
      ) : null}
    </div>
  );
});

export const partTypes = { closed: ClosedPart, frame: OpenPart };
