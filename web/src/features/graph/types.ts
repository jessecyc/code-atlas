/**
 * Internal types of the architecture explorer (web/src/features/graph).
 * Contract types (ArchNode, ArchEdge, ...) come from @codeatlas/shared; everything here is
 * derived client-side view state.
 */
import type { ArchEdge, ArchNode, EdgeKind, EvidenceStatus, Layer, NodeKind } from '@codeatlas/shared';

/** Architecture level control: what is visible (semantic zoom). Not explanation depth. */
export type ViewLevel = 'A1' | 'A2' | 'A3';
export type FocusMode = 'neighbors' | 'upstream' | 'downstream';
export type LayoutDirection = 'RIGHT' | 'DOWN';
export type ViewMode = 'graph' | 'table';

export interface GraphFilters {
  hiddenNodeKinds: NodeKind[];
  hiddenLayers: Layer[];
  hiddenEdgeKinds: EdgeKind[];
  hiddenEvidence: EvidenceStatus[];
  /** cross-cutting relationships (auth, logging, config, tests) */
  showCrossCutting: boolean;
  showExternals: boolean;
  showStores: boolean;
  hideTests: boolean;
  hideConfig: boolean;
}

export const DEFAULT_FILTERS: GraphFilters = {
  hiddenNodeKinds: [],
  hiddenLayers: [],
  hiddenEdgeKinds: [],
  hiddenEvidence: [],
  showCrossCutting: false,
  showExternals: true,
  showStores: true,
  hideTests: false,
  hideConfig: false,
};

/** Merged, indexed graph data (architecture/lens response + lazily loaded children). */
export interface GraphData {
  nodes: Map<string, ArchNode>;
  edges: Map<string, ArchEdge>;
  /** containment parent id -> ordered child ids (only parents present in `nodes`) */
  children: Map<string, string[]>;
  roots: string[];
  crossCutting: Set<string>;
  /** parents whose children were fetched explicitly (children endpoint) */
  loadedParents: Set<string>;
}

export interface VisibleNode {
  id: string;
  node: ArchNode;
  /** visible container (null = top level) */
  parentId: string | null;
  /** rendered as an open group with its children inside */
  open: boolean;
  /** nesting depth among visible nodes (0 = top level) */
  depth: number;
  /** open, but children are still being fetched */
  pending: boolean;
  /** open with some children drawn, but more are known to exist and are being fetched (bounded first map) */
  incomplete?: boolean;
  /** open, children known, but every child is hidden by filters */
  allChildrenHidden: number;
  /** can be expanded ("Show inside") */
  expandable: boolean;
}

export interface VisibleEdge {
  /** real edge id when a direct edge exists between the visible endpoints, else synthetic "agg|kind|src|tgt" */
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  /** direct edge between the two visible nodes, if any */
  primary: ArchEdge | null;
  /** every underlying edge folded into this visual edge (including primary) */
  underlying: ArchEdge[];
  evidence: EvidenceStatus;
  async: boolean;
  crossCutting: boolean;
  weight: number;
  flows: string[];
  label: string;
}

export interface VisibleGraph {
  /** parents always before children (depth-first order) */
  nodes: VisibleNode[];
  edges: VisibleEdge[];
  byId: Map<string, VisibleNode>;
  edgeById: Map<string, VisibleEdge>;
  hiddenByFilter: { nodes: number; edges: number; crossCuttingEdges: number };
  /** groups force-collapsed to keep the canvas readable */
  autoCollapsed: string[];
  /** relationships dropped by the edge bound (lowest weight first) */
  truncatedEdges: number;
  /** open nodes whose children must be fetched */
  pendingParents: string[];
  /** any known node id -> its visible representative (self or nearest visible ancestor) */
  nodeToVisible: Map<string, string>;
  /** any underlying edge id -> visible edge id */
  edgeToVisible: Map<string, string>;
  /** number of visible edges per visible node */
  degree: Map<string, number>;
}

export interface Emphasis {
  nodes: Set<string>;
  edges: Set<string>;
  /** why the rest is dimmed (shown in the status line) */
  reason: 'selection' | 'focus' | 'path' | 'flow' | 'concept';
}

export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutResult {
  key: string;
  vg: VisibleGraph;
  direction: LayoutDirection;
  /** position relative to the visible parent (React Flow sub-flow convention) */
  boxes: Map<string, LayoutBox>;
  /** absolute top-left per node */
  absolute: Map<string, { x: number; y: number }>;
  /** 'elk' normally; 'grid' when ELK failed and a simple fallback was used */
  engine: 'elk' | 'grid';
  error?: string;
}
