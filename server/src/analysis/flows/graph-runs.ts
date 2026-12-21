/**
 * Agent graphs at the place where they are run. `TURN_GRAPH.ainvoke(...)` is a call into a library, but the functions
 * that then run are written in the project: they were registered as nodes of the graph. The link is followed only when
 * the file shows where the receiver comes from (`TURN_GRAPH = build_turn_graph()`, `graph = g.compile()`).
 *
 * The edges say which node can follow which. From them follows the order of the nodes, which of them run every time and
 * what has to be true for the others.
 */
import type { ParsedFile } from '@codeatlas/shared';
import { END_NAMES, START_NAMES, readLangGraph, type LangGraphGraph, type LangGraphNode } from './pipelines.js';

const RUNS = new Set(['invoke', 'ainvoke', 'stream', 'astream', 'batch', 'abatch', 'stream_events', 'astream_events']);

/** Function around a line, by name: what tells whether a builder function contains the graph. */
type FunctionRange = (name: string) => { startLine: number; endLine: number } | null;

/** The graph a call runs, or null. `receiver` is the name before the method: `self.graph.invoke` -> "graph". */
export function graphRunBy(file: ParsedFile, text: string, segs: string[], functionRange: FunctionRange): LangGraphGraph | null {
  if (segs.length < 2 || !RUNS.has(segs[segs.length - 1])) return null;
  const graphs = readLangGraph(file);
  if (!graphs.length) return null;
  const receiver = segs[segs.length - 2].replace(/\$/g, '\\$');
  const made = new RegExp(`(?<![\\w$])${receiver}\\s*(?::[^=\\n]+)?=\\s*(?:await\\s+)?(?:self\\.|this\\.)?([A-Za-z_$][\\w$]*)(\\.compile)?\\s*\\(`).exec(text);
  if (!made) return null;
  if (made[2]) return graphs.find((g) => g.name === made[1]) ?? null;
  const builder = functionRange(made[1]);
  return builder ? (graphs.find((g) => g.line !== null && g.line >= builder.startLine && g.line <= builder.endLine) ?? null) : null;
}

/** One node in the order in which the graph reaches it. */
export interface GraphVisit {
  run: GraphRun;
  node: LangGraphNode;
  /** what can follow it; a name of null is the end of the graph */
  next: { name: string | null; back?: true }[];
  /** what picks one of them, as written; null when all of them follow */
  pickedBy: string | null;
  /** the code does not say which nodes can follow */
  open?: true;
  /** what has to be true to come here; null when every way through the graph comes here */
  when: string | null;
}

/** What the code of a node or a router says about the way on. */
export interface WayOn {
  /** node names a router returns, when each of its answers is written down */
  answersOf: (router: string, routerSymbolId: string | null) => string[] | null;
  /** the node picks the next one itself (`Command(goto=...)`) */
  picksItself: (node: LangGraphNode) => boolean;
}

interface Exit {
  to: (string | null)[];
  /** router that picks one of them */
  by: string | null;
  open: boolean;
}

const START = '';

export class GraphRun {
  readonly visits: GraphVisit[];
  private readonly exits = new Map<string, Exit[]>();

  constructor(graph: LangGraphGraph, wayOn: WayOn) {
    const nodes = new Map(graph.nodes.filter((n) => !START_NAMES.has(n.name) && !END_NAMES.has(n.name)).map((n) => [n.name, n]));
    const end = (name: string) => END_NAMES.has(name) && !nodes.has(name);
    const exitsOf = (isFrom: (name: string) => boolean): Exit[] => {
      const own = graph.edges.filter((e) => isFrom(e.from));
      return [...new Set(own.map((e) => e.router))].map((by): Exit => {
        const edges = own.filter((e) => e.router === by);
        const answers = by && edges.every((e) => e.to === '') ? wayOn.answersOf(by, edges[0].routerSymbolId) : null;
        const names = answers?.every((a) => nodes.has(a) || end(a)) ? answers : edges.map((e) => e.to);
        const known = names.filter((n) => nodes.has(n) || end(n));
        return { to: [...new Set(known.map((n) => (end(n) ? null : n)))], by: by && by.replace(/^lambda[^:]*:\s*/, ''), open: known.length < names.length };
      });
    };
    const first = exitsOf((name) => START_NAMES.has(name) && !nodes.has(name));
    this.exits.set(START, first.length || !graph.entry ? first : [{ to: [graph.entry], by: null, open: false }]);
    for (const [name, node] of nodes) {
      const exits = exitsOf((n) => n === name);
      this.exits.set(name, exits.length ? exits : [{ to: wayOn.picksItself(node) ? [] : [null], by: null, open: wayOn.picksItself(node) }]);
    }
    const order = this.inOrder();
    // nobody but a pick that cannot be followed leads to the others
    const hidden = [START, ...order].some((n) => this.exits.get(n)!.some((x) => x.open)) ? [...nodes.keys()].filter((n) => !order.includes(n)) : [];
    const place = new Map([...order, ...hidden].map((n, i) => [n, i]));
    const when = new Map<string, string | null>();
    for (const n of place.keys()) when.set(n, hidden.includes(n) ? this.openPicks(order) : this.conditionOf(n, place, when));
    this.visits = [...place].map(([name, at]): GraphVisit => {
      const exits = this.exits.get(name)!;
      const next = [...new Set(exits.flatMap((x) => x.to))].map((to) => (to !== null && place.get(to)! <= at ? { name: to, back: true as const } : { name: to }));
      return { run: this, node: nodes.get(name)!, next, pickedBy: exits.find((x) => x.by)?.by ?? null, ...(exits.some((x) => x.open) ? { open: true as const } : {}), when: when.get(name)! };
    });
  }

  /**
   * True when every way from the start of the graph to its end goes through a node that passes the test: what such nodes
   * do happens every time. Of the nodes a router names one runs, of several plain edges all are followed.
   */
  everyWay(passes: (name: string) => boolean): boolean {
    // a graph that never ends has no such way: only what comes first is certain
    if (!this.ends()) return this.exits.get(START)!.some((x) => !x.by && x.to.some((n) => n !== null && passes(n)));
    // a loop ends at some time, so what it leads to is taken to be reached until a way around it is found
    const sure = new Set(this.exits.keys());
    const reaches = (n: string | null) => n !== null && sure.has(n);
    const isSure = (name: string) => passes(name) || this.exits.get(name)!.some((x) => !x.open && x.to.length > 0 && (x.by ? x.to.every(reaches) : x.to.some(reaches)));
    for (let left = -1; left !== sure.size; ) {
      left = sure.size;
      for (const name of [...sure]) if (!isSure(name)) sure.delete(name);
    }
    return sure.has(START);
  }

  private ends(): boolean {
    const seen = new Set([START]);
    for (const at of seen) {
      for (const { to, open } of this.exits.get(at)!) {
        if (open || to.includes(null)) return true;
        for (const n of to) seen.add(n!);
      }
    }
    return false;
  }

  /** every node behind all nodes that lead to it, apart from ways back */
  private inOrder(): string[] {
    const seen = new Set<string>();
    const done: string[] = [];
    const visit = (name: string) => {
      if (seen.has(name)) return;
      seen.add(name);
      for (const n of this.exits.get(name)!.flatMap((x) => x.to).reverse()) if (n !== null) visit(n);
      done.push(name);
    };
    visit(START);
    return done.reverse().slice(1);
  }

  /** "route() picks plan"; a node that only follows such a one needs the same */
  private conditionOf(name: string, place: Map<string, number>, known: Map<string, string | null>): string | null {
    if (this.everyWay((n) => n === name)) return null;
    const ways = new Set<string>();
    for (const [from, exits] of this.exits) {
      if (from !== START && (place.get(from) ?? Infinity) >= place.get(name)!) continue;
      for (const x of exits.filter((e) => e.to.includes(name))) ways.add(x.by && x.to.length > 1 ? `${x.by} picks ${name}` : (known.get(from) ?? `${from} ran before`));
    }
    return [...ways].join(' or ');
  }

  private openPicks(order: string[]): string {
    const by = [START, ...order].flatMap((n) => this.exits.get(n)!.flatMap((x) => (x.open ? [x.by ?? n] : [])));
    return `${[...new Set(by)].join(' or ')} picks it`;
  }
}
