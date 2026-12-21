/** View state of the detailed diagram. What was read from the project comes from @codeatlas/shared. */
import type { ArchEdge, ArchNode, EdgeKind } from '@codeatlas/shared';

/** How much is drawn: big parts, the folders in them, or files. The codes are only used in addresses. */
export type ViewLevel = 'A1' | 'A2' | 'A3';
/** Which connections are drawn. */
export type LineChoice = 'all' | 'data' | 'code';
export type LayoutDirection = 'RIGHT' | 'DOWN';

export interface Drawn {
  lines: LineChoice;
  /** tests and settings files, left out at first */
  helpers: boolean;
}

/** Everything known so far: the first answer plus what was fetched when a box was opened. */
export interface GraphData {
  nodes: Map<string, ArchNode>;
  edges: Map<string, ArchEdge>;
  /** box -> what is in it, in order (only boxes present in `nodes`) */
  children: Map<string, string[]>;
  roots: string[];
  /** boxes whose contents were fetched */
  loadedParents: Set<string>;
}

export interface VisibleNode {
  id: string;
  node: ArchNode;
  /** the open box it is drawn in; null outside every box */
  parentId: string | null;
  /** drawn as a frame with its contents inside */
  open: boolean;
  /** how many open boxes it stands in */
  depth: number;
  /** open, but its contents are still being fetched */
  pending: boolean;
  /** some of the contents are drawn and the rest is being fetched (large projects send a limited first answer) */
  incomplete?: boolean;
  /** open, but nothing in it is drawn because of `Drawn.helpers` */
  allChildrenHidden: number;
  /**
   * The only thing inside, with the same name (a program whose one folder is called the same): not drawn as a box in a
   * box. This box stands for it, opens like it and shows what is inside it.
   */
  twin?: ArchNode;
  expandable: boolean;
}

/** One line: everything that connects two boxes in one direction. */
export interface VisibleEdge {
  id: string;
  source: string;
  target: string;
  /** the single connections behind the line */
  underlying: ArchEdge[];
  /** what they do, the most telling first: "asks for data", "uses code from" */
  verbs: string[];
}

export interface VisibleGraph {
  /** a box always comes before its contents */
  nodes: VisibleNode[];
  edges: VisibleEdge[];
  byId: Map<string, VisibleNode>;
  edgeById: Map<string, VisibleEdge>;
  /** tests and settings that are not drawn */
  hiddenNodes: number;
  /** boxes kept closed so that the diagram stays readable */
  autoCollapsed: string[];
  /** lines left out because there are too many */
  truncatedEdges: number;
  /** open boxes whose contents must be fetched */
  pendingParents: string[];
  /** any part -> what stands for it in the drawing (itself, or the closed box around it) */
  nodeToVisible: Map<string, string>;
  /** any connection -> the line that shows it */
  edgeToVisible: Map<string, string>;
}

/** The kinds of connections behind each choice; `configures` is left out because it is not proven by a line of code. */
export const LINE_KINDS: Record<LineChoice, ReadonlySet<EdgeKind>> = {
  all: new Set<EdgeKind>(['calls', 'imports', 'http', 'invokes-ai', 'interacts', 'renders', 'schedules', 'reads', 'writes', 'publishes', 'consumes', 'depends-on', 'uses', 'tests', 'deploys']),
  data: new Set<EdgeKind>(['http', 'invokes-ai', 'interacts', 'schedules', 'reads', 'writes', 'publishes', 'consumes']),
  code: new Set<EdgeKind>(['calls', 'imports', 'renders', 'depends-on', 'tests']),
};

export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface LayoutResult {
  key: string;
  vg: VisibleGraph;
  direction: LayoutDirection;
  /** places inside the box around it, as React Flow wants them */
  boxes: Map<string, LayoutBox>;
  /** places on the whole drawing */
  absolute: Map<string, Point>;
  /** the corners of every line, around the boxes; missing when the simple layout had to be used */
  ways: Map<string, Point[]>;
}
