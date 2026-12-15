/**
 * Orchestrated pipelines and agent graphs described declaratively in source:
 *   - Airflow DAGs  (ParsedFile.extra.airflow):   one step per task, in dependency order,
 *                                                 fan-out shown as branches (parallel tasks)
 *   - LangGraph     (ParsedFile.extra.langgraph): one step per graph node, conditional
 *                                                 transitions labelled by the router
 *
 * The exact shape of `extra` is produced by the parsers; the readers below accept the
 * documented shape (see AirflowDag / LangGraphGraph) plus common variants, defensively.
 */
import type { ParsedFile } from '@codeatlas/shared';

// ---------------------------------------------------------------------------
// Normalized shapes
// ---------------------------------------------------------------------------

export interface AirflowTask {
  id: string;
  /** variable name the task is bound to in the DAG file (dependencies may use it) */
  variable: string | null;
  operator: string | null;
  /** python_callable expression */
  callable: string | null;
  callableSymbolId: string | null;
  line: number | null;
}

export interface AirflowDag {
  dagId: string;
  /** TaskFlow-style @dag function, when the DAG is defined by one */
  handlerSymbolId: string | null;
  line: number | null;
  schedule: string | null;
  tasks: AirflowTask[];
  /** upstream -> downstream by task id */
  deps: { from: string; to: string; line: number | null }[];
}

export interface LangGraphNode {
  name: string;
  handler: string | null;
  handlerSymbolId: string | null;
  line: number | null;
}

export interface LangGraphEdge {
  from: string;
  to: string;
  line: number | null;
  /** router function for conditional edges */
  router: string | null;
  routerSymbolId: string | null;
  /** router return value that selects this target */
  label: string | null;
}

export interface LangGraphGraph {
  name: string;
  line: number | null;
  nodes: LangGraphNode[];
  edges: LangGraphEdge[];
  entry: string | null;
}

export const START_NAMES = new Set(['__start__', 'START', 'start', 'Start']);
export const END_NAMES = new Set(['__end__', 'END', 'end', 'End']);

// ---------------------------------------------------------------------------
// Defensive readers
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function str(...vals: unknown[]): string | null {
  for (const v of vals) if (typeof v === 'string' && v.trim()) return v.trim();
  return null;
}

function num(...vals: unknown[]): number | null {
  for (const v of vals) if (typeof v === 'number' && Number.isFinite(v)) return v;
  return null;
}

function list(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (isObj(v)) return Object.entries(v).map(([k, val]) => (isObj(val) ? { name: k, ...val } : { name: k, handler: val }));
  return [];
}

function strList(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  return [];
}

function rawEntries(extra: Record<string, unknown> | undefined, key: string, plural: string, listKey: string): Obj[] {
  // the parser stores the first item under `key` and all of them under `listKey` when there are several
  const all = extra?.[listKey];
  if (Array.isArray(all) && all.length) return all.filter(isObj);
  const raw = extra?.[key];
  if (Array.isArray(raw)) return raw.filter(isObj);
  if (isObj(raw)) {
    const inner = raw[plural];
    if (Array.isArray(inner)) return inner.filter(isObj);
    return [raw];
  }
  return [];
}

export function readAirflow(file: ParsedFile): AirflowDag[] {
  const out: AirflowDag[] = [];
  for (const d of rawEntries(file.extra, 'airflow', 'dags', 'airflowDags')) {
    const tasks: AirflowTask[] = [];
    const deps: AirflowDag['deps'] = [];
    for (const t of list(d.tasks)) {
      if (!isObj(t)) continue;
      const id = str(t.taskId, t.task_id, t.id, t.name, t.variable);
      if (!id) continue;
      tasks.push({
        id,
        variable: str(t.variable, t.var),
        operator: str(t.operator, t.type, t.kind),
        callable: str(t.callable, t.python_callable, t.pythonCallable, t.handler),
        callableSymbolId: str(t.callableSymbolId, t.handlerSymbolId, t.symbolId),
        line: num(t.line),
      });
      for (const down of strList(t.downstream)) deps.push({ from: id, to: down, line: num(t.line) });
      for (const up of strList(t.upstream)) deps.push({ from: up, to: id, line: num(t.line) });
    }
    for (const e of list(d.dependencies ?? d.edges ?? d.deps)) {
      if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string') deps.push({ from: e[0], to: e[1], line: null });
      else if (isObj(e)) {
        const from = str(e.from, e.upstream, e.source);
        const to = str(e.to, e.downstream, e.target);
        if (from && to) deps.push({ from, to, line: num(e.line) });
        else if (from) for (const t2 of strList(e.to ?? e.downstream ?? e.targets)) deps.push({ from, to: t2, line: num(e.line) });
      }
    }
    // dependencies written with variable names -> task ids
    const byVar = new Map(tasks.filter((t) => t.variable).map((t) => [t.variable!, t.id]));
    const known = new Set(tasks.map((t) => t.id));
    const norm = (x: string) => (known.has(x) ? x : (byVar.get(x) ?? x));
    const seen = new Set<string>();
    const cleanDeps = deps
      .map((x) => ({ ...x, from: norm(x.from), to: norm(x.to) }))
      .filter((x) => {
        const k = `${x.from}->${x.to}`;
        if (seen.has(k) || x.from === x.to) return false;
        seen.add(k);
        return true;
      });
    out.push({
      dagId: str(d.dagId, d.dag_id, d.id, d.name) ?? 'dag',
      handlerSymbolId: str(d.handlerSymbolId),
      line: num(d.line),
      schedule: str(d.schedule, d.schedule_interval, d.scheduleInterval),
      tasks,
      deps: cleanDeps,
    });
  }
  return out;
}

export function readLangGraph(file: ParsedFile): LangGraphGraph[] {
  const out: LangGraphGraph[] = [];
  for (const g of rawEntries(file.extra, 'langgraph', 'graphs', 'langgraphs')) {
    const nodes: LangGraphNode[] = [];
    for (const n of list(g.nodes)) {
      if (typeof n === 'string') {
        nodes.push({ name: n, handler: null, handlerSymbolId: null, line: null });
        continue;
      }
      if (!isObj(n)) continue;
      const name = str(n.name, n.id, n.node);
      if (!name) continue;
      nodes.push({
        name,
        handler: str(n.handler, n.function, n.action, n.callable, n.fn),
        handlerSymbolId: str(n.handlerSymbolId, n.symbolId),
        line: num(n.line),
      });
    }
    const edges: LangGraphEdge[] = [];
    for (const e of list(g.edges)) {
      if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string') {
        edges.push({ from: e[0], to: e[1], line: null, router: null, routerSymbolId: null, label: null });
        continue;
      }
      if (!isObj(e)) continue;
      const from = str(e.from, e.source, e.start);
      const to = str(e.to, e.target, e.end);
      const router = str(e.router, e.condition, e.path, e.function);
      if (from && to) {
        edges.push({ from, to, line: num(e.line), router, routerSymbolId: str(e.routerSymbolId), label: str(e.label) });
      }
    }
    for (const ce of list(g.conditionalEdges ?? g.conditional_edges ?? g.conditional)) {
      if (!isObj(ce)) continue;
      const from = str(ce.from, ce.source, ce.start);
      if (!from) continue;
      const router = str(ce.router, ce.condition, ce.path, ce.function);
      const routerSymbolId = str(ce.routerSymbolId, ce.symbolId);
      const line = num(ce.line);
      const mapping = ce.mapping ?? ce.pathMap ?? ce.path_map ?? ce.targets ?? ce.destinations;
      if (isObj(mapping)) {
        for (const [label, target] of Object.entries(mapping)) {
          if (typeof target === 'string') edges.push({ from, to: target, line, router, routerSymbolId, label });
        }
      } else {
        const targets = strList(mapping);
        for (const target of targets) edges.push({ from, to: target, line, router, routerSymbolId, label: target });
        // router without a path map: its possible targets are only known at runtime
        if (!targets.length) edges.push({ from, to: '', line, router, routerSymbolId, label: null });
      }
    }
    let entry = str(g.entry, g.entryPoint, g.entry_point);
    if (!entry) entry = edges.find((e) => START_NAMES.has(e.from) && !e.router)?.to ?? (edges.some((e) => START_NAMES.has(e.from)) ? null : (nodes[0]?.name ?? null));
    out.push({ name: str(g.name, g.variable, g.var, g.id) ?? 'graph', line: num(g.line), nodes, edges, entry });
  }
  return out;
}

/** Topological order (Kahn); nodes in cycles are appended in declaration order. */
export function topoOrder(ids: string[], deps: { from: string; to: string }[]): { order: string[]; cyclic: string[] } {
  const indeg = new Map(ids.map((i) => [i, 0]));
  const out = new Map<string, string[]>(ids.map((i) => [i, []]));
  for (const d of deps) {
    if (!indeg.has(d.from) || !indeg.has(d.to)) continue;
    indeg.set(d.to, (indeg.get(d.to) ?? 0) + 1);
    out.get(d.from)!.push(d.to);
  }
  const queue = ids.filter((i) => indeg.get(i) === 0);
  const order: string[] = [];
  while (queue.length) {
    const n = queue.shift()!;
    order.push(n);
    for (const m of out.get(n) ?? []) {
      indeg.set(m, (indeg.get(m) ?? 0) - 1);
      if (indeg.get(m) === 0) queue.push(m);
    }
  }
  const cyclic = ids.filter((i) => !order.includes(i));
  return { order: [...order, ...cyclic], cyclic };
}
