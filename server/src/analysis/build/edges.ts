/**
 * Code relationships:
 *  - A3 file `imports` edges (internal, resolved imports only)
 *  - A4 symbol `calls` edges (resolved calls; builder-resolved ones are 'inferred')
 *  - A2 component edges aggregated from the above ('calls' when call evidence exists,
 *    otherwise 'imports'; test suites get 'tests'), weight = underlying count
 *  - A1 unit edges aggregated the same way
 * plus the folders many others use, and the final labels and descriptions. Connections without an import
 * (requests, started programs) are in connections.ts.
 */
import type { ArchEdge, ArchNode, EvidenceStatus, SourceRef } from '@codeatlas/shared';
import type { BuildContext } from './context.js';
import { CONFIG_NOTE } from './deployment.js';
import { listText, plural, pushUnique } from './util.js';

interface PairAcc {
  calls: number;
  imports: number;
  /** all call contributions were resolved heuristically */
  heuristicOnly: boolean;
  /** call sites (kept separately so a 'calls' edge lists only calls and an 'imports' edge only imports) */
  callRefs: SourceRef[];
  importRefs: SourceRef[];
  underlying: number;
  testFiles: Set<string>;
  /** what crosses: callee name -> count and kind */
  callees: Map<string, { count: number; kind: CalleeKind }>;
  /** imported names */
  importNames: Set<string>;
}

/** what a resolved call targets: a function/method, a class (instantiation) or an error class */
type CalleeKind = 'function' | 'class' | 'error-class';

interface RelationDetail {
  /** callee symbol name (calls) */
  callee?: string;
  calleeKind?: CalleeKind;
  /** imported names (imports) */
  names?: string[];
}

function calleeKind(sym: { kind: string; name: string; signature?: string }): CalleeKind {
  if (sym.kind !== 'class') return 'function';
  return /(Error|Exception)$/.test(sym.name) || /\bextends\s+[\w.]*(Error|Exception)\b|\(\s*[\w.]*(Error|Exception)\s*\)/.test(sym.signature ?? '') ? 'error-class' : 'class';
}

function isTestPath(ctx: BuildContext, path: string): boolean {
  const f = ctx.files.get(path);
  if (f?.inv.fileClass === 'test') return true;
  const comp = f?.inv.mappedNodeId ? ctx.nodes.get(f.inv.mappedNodeId) : undefined;
  return comp?.kind === 'test-suite';
}

export function buildCodeEdges(ctx: BuildContext): void {
  const compPairs = new Map<string, PairAcc>();
  const unitPairs = new Map<string, PairAcc>();
  const bump = (map: Map<string, PairAcc>, a: string, b: string, kind: 'calls' | 'imports', ref: SourceRef, heuristic: boolean, fromPath: string, detail: RelationDetail) => {
    if (a === b) return;
    const key = `${a}|${b}`;
    const acc: PairAcc = map.get(key) ?? {
      calls: 0, imports: 0, heuristicOnly: true, callRefs: [], importRefs: [], underlying: 0, testFiles: new Set<string>(), callees: new Map(), importNames: new Set<string>(),
    };
    if (kind === 'calls') {
      acc.calls++;
      if (!heuristic) acc.heuristicOnly = false;
      if (acc.callRefs.length < 12) acc.callRefs.push(ref);
      if (detail.callee) {
        const c = acc.callees.get(detail.callee) ?? { count: 0, kind: detail.calleeKind ?? 'function' };
        c.count++;
        acc.callees.set(detail.callee, c);
      }
    } else {
      acc.imports++;
      if (acc.importRefs.length < 12) acc.importRefs.push(ref);
      for (const n of detail.names ?? []) if (acc.importNames.size < 40) acc.importNames.add(n);
    }
    acc.underlying++;
    if (isTestPath(ctx, fromPath)) acc.testFiles.add(fromPath);
    map.set(key, acc);
  };
  const record = (fromPath: string, toPath: string, kind: 'calls' | 'imports', ref: SourceRef, heuristic: boolean, detail: RelationDetail = {}) => {
    const ca = ctx.componentOfFile.get(fromPath);
    const cb = ctx.componentOfFile.get(toPath);
    if (ca && cb) {
      bump(compPairs, ca, cb, kind, ref, heuristic, fromPath, detail);
      const ta = ctx.topComponentOf(ca);
      const tb = ctx.topComponentOf(cb);
      if (ta && tb && ta !== tb && (ta !== ca || tb !== cb)) bump(compPairs, ta, tb, kind, ref, heuristic, fromPath, detail);
    }
    const ua = ctx.unitOfFile.get(fromPath);
    const ub = ctx.unitOfFile.get(toPath);
    if (ua && ub && ua !== ub && !isTestPath(ctx, fromPath) && ctx.nodes.has(ua) && ctx.nodes.has(ub)) bump(unitPairs, ua, ub, kind, ref, heuristic, fromPath, detail);
  };

  // A3 imports
  for (const p of ctx.parsedFiles()) {
    const fromId = `file:${p.path}`;
    if (!ctx.nodes.has(fromId)) continue;
    const fromTest = isTestPath(ctx, p.path);
    for (const imp of p.imports) {
      if (imp.isExternal || !imp.resolvedPath) continue;
      const toId = `file:${imp.resolvedPath}`;
      const target = ctx.nodes.get(toId);
      if (!target || toId === fromId) continue;
      const ref = ctx.ref(p.path, imp.line);
      const names = imp.names.filter((n) => n !== '*' && n !== 'default');
      ctx.addEdge({
        kind: 'imports',
        source: fromId,
        target: toId,
        label: imp.typeOnly ? 'imports types' : 'imports',
        data: names.length ? names.slice(0, 6).join(', ') : undefined,
        protocol: imp.kind === 'require' ? 'require()' : imp.kind === 'dynamic' ? 'dynamic import()' : 'module import',
        async: imp.kind === 'dynamic',
        refs: [ref],
      });
      record(p.path, imp.resolvedPath, 'imports', ref, false, { names });
      if (fromTest) {
        pushUnique(target.tests, p.path);
        const comp = ctx.componentOfFile.get(imp.resolvedPath);
        if (comp) pushUnique(ctx.nodes.get(comp)!.tests, p.path);
        const unit = ctx.unitOfFile.get(imp.resolvedPath);
        if (unit && ctx.nodes.has(unit)) pushUnique(ctx.nodes.get(unit)!.tests, p.path);
      }
    }
  }

  // A4 calls
  const seen = new Set<string>();
  const addCall = (fromSymbolId: string | null, fromPath: string, toId: string, ref: SourceRef, heuristic: boolean) => {
    const to = ctx.symbolById.get(toId);
    if (!to) return;
    if (fromSymbolId && ctx.nodes.has(fromSymbolId) && ctx.nodes.has(toId) && fromSymbolId !== toId) {
      ctx.addEdge({
        kind: 'calls',
        source: fromSymbolId,
        target: toId,
        label: 'calls',
        data: to.name,
        protocol: 'function call',
        refs: [ref],
        status: heuristic ? 'inferred' : 'source-confirmed',
        method: heuristic ? 'heuristic' : 'deterministic',
        rationale: heuristic ? 'Found by its name through the imports of the file.' : undefined,
      });
    }
    record(fromPath, to.path, 'calls', ref, heuristic, { callee: to.qualifiedName || to.name, calleeKind: calleeKind(to) });
    if (isTestPath(ctx, fromPath) && ctx.nodes.has(toId)) pushUnique(ctx.nodes.get(toId)!.tests, fromPath);
  };
  for (const p of ctx.parsedFiles()) {
    if (!ctx.files.get(p.path)?.inv.mappedNodeId) continue;
    for (const c of p.calls) {
      if (!c.resolvedSymbolId) continue;
      const fromKey = c.fromSymbolId ?? `file:${p.path}`;
      const key = `${fromKey}->${c.resolvedSymbolId}`;
      seen.add(key);
      addCall(c.fromSymbolId, p.path, c.resolvedSymbolId, ctx.ref(p.path, c.line), ctx.heuristicCalls.has(key));
    }
  }
  for (const s of ctx.symbolById.values()) {
    if (!ctx.files.get(s.path)?.inv.mappedNodeId) continue;
    for (const t of s.calls) {
      const key = `${s.id}->${t}`;
      if (seen.has(key)) continue;
      seen.add(key);
      addCall(s.id, s.path, t, ctx.symbolRef(s), ctx.heuristicCalls.has(key));
    }
  }

  // A2 aggregated
  emitAggregated(ctx, compPairs, true);
  // A1 aggregated
  emitAggregated(ctx, unitPairs, false);
}

function emitAggregated(ctx: BuildContext, pairs: Map<string, PairAcc>, components: boolean): void {
  for (const [key, acc] of pairs) {
    const [a, b] = key.split('|');
    const na = ctx.nodes.get(a);
    const nb = ctx.nodes.get(b);
    if (!na || !nb) continue;
    const isTest = components && na.kind === 'test-suite';
    const kind = isTest ? 'tests' : acc.calls > 0 ? 'calls' : 'imports';
    const weight = isTest ? acc.calls + acc.imports : acc.calls > 0 ? acc.calls : acc.imports;
    const status: EvidenceStatus = kind === 'calls' && acc.heuristicOnly ? 'inferred' : 'source-confirmed';
    // the edge lists exactly the references it counts: call sites for 'calls', import statements for 'imports'
    const refs = kind === 'calls' ? acc.callRefs : kind === 'imports' ? acc.importRefs : [...acc.callRefs, ...acc.importRefs].slice(0, 12);
    const crossing = kind === 'tests' ? null : describeCrossing(na.name, nb.name, kind, acc);
    const also = kind === 'calls' && acc.imports ? ` (the same files also have ${plural(acc.imports, 'import statement')})` : '';
    const edge = ctx.addEdge({
      kind,
      source: a,
      target: b,
      label: crossing?.label ?? kind,
      data: crossing?.data,
      protocol: kind === 'calls' ? 'function call' : kind === 'tests' ? 'test code' : 'module import',
      weight,
      refs,
      crossCutting: na.kind === 'crosscutting' || nb.kind === 'crosscutting',
      status,
      method: status === 'inferred' ? 'heuristic' : 'deterministic',
      rationale:
        status === 'inferred'
          ? 'Calls found by their names between the files inside.'
          : kind === 'calls'
            ? `${plural(acc.calls, 'call')} between the files inside${also}.`
            : kind === 'imports'
              ? `${plural(acc.imports, 'import')} between the files inside.`
              : `${plural(acc.underlying, 'connection')} between the files inside.`,
      description: crossing?.description,
    });
    if (edge) edge.aggregatedFrom = kind === 'tests' ? acc.underlying : weight;
    if (isTest) for (const t of acc.testFiles) pushUnique(nb.tests, t);
  }
}

/**
 * What actually crosses an aggregated code relationship: the functions called, the classes
 * instantiated (error types named as such) or the names imported - stated from the resolved
 * facts, never as a generic "asks for work".
 */
function describeCrossing(src: string, tgt: string, kind: 'calls' | 'imports', acc: PairAcc): { label: string; data?: string; description: string } {
  if (kind === 'imports') {
    const names = [...acc.importNames];
    return {
      label: 'imports',
      data: names.length ? names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : '') : undefined,
      description: `${src} imports ${names.length ? `${listText(names, 4)} from ${tgt}` : `modules of ${tgt}`} (${plural(acc.imports, 'import')}). No call of it was found.`,
    };
  }
  const callees = [...acc.callees.entries()].sort((x, y) => y[1].count - x[1].count || x[0].localeCompare(y[0]));
  const names = callees.map(([n]) => n);
  const data = names.length ? names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : '') : undefined;
  const sites = plural(acc.calls, 'place');
  const errors = callees.filter(([, c]) => c.kind === 'error-class').map(([n]) => n);
  const classes = callees.filter(([, c]) => c.kind === 'class').map(([n]) => n);
  const fns = callees.filter(([, c]) => c.kind === 'function').map(([n]) => n);
  if (names.length && errors.length === names.length) {
    return {
      label: 'uses error types',
      data,
      description: `${src} creates the error type${errors.length > 1 ? 's' : ''} ${listText(errors, 4)} defined in ${tgt} (${sites}). It calls nothing else there.`,
    };
  }
  if (names.length && fns.length === 0) {
    return {
      label: 'instantiates',
      data,
      description: `${src} creates ${listText([...classes, ...errors], 4)} from ${tgt} (${sites}). It calls nothing else there.`,
    };
  }
  const extra = [...classes, ...errors].length ? `; it also creates ${listText([...classes, ...errors], 3)}` : '';
  return {
    label: 'calls',
    data,
    description: `${src} calls ${fns.length ? listText(fns, 4) : 'functions'} in ${tgt} (${sites})${extra}.`,
  };
}

/** used by this many other folders, and by at least half of them */
const USED_BY_MANY = 3;

/**
 * Folders that many others of the same part use while they use none of those themselves (shared helpers) are marked
 * as cross-cutting, so the detailed diagram can fade their many edges. Counted from the imports and calls, not
 * taken from names such as "utils".
 */
export function applyCrossCutting(ctx: BuildContext): void {
  const folders = [...ctx.nodes.values()].filter((n) => n.level === 'A2' && n.kind === 'component');
  const users = new Map<string, Set<string>>();
  for (const e of ctx.edges.values()) {
    if (e.kind !== 'imports' && e.kind !== 'calls') continue;
    if (ctx.nodes.get(e.source)?.level === 'A2' && ctx.nodes.get(e.target)?.level === 'A2' && ctx.unitOf(e.source) === ctx.unitOf(e.target)) users.set(e.target, (users.get(e.target) ?? new Set()).add(e.source));
  }
  for (const n of folders) {
    const by = users.get(n.id) ?? new Set();
    const siblings = folders.filter((o) => o !== n && ctx.unitOf(o.id) === ctx.unitOf(n.id)).length;
    const usesThem = [...by].some((u) => users.get(u)?.has(n.id));
    if (by.size >= USED_BY_MANY && by.size * 2 >= siblings && !usesThem) {
      n.kind = 'crosscutting';
      n.tags.push('cross-cutting');
    }
  }
  const isCross = (id: string): boolean => ctx.nodes.get(ctx.liftTo(id, 'A2') ?? id)?.kind === 'crosscutting';
  for (const e of ctx.edges.values()) {
    if (['imports', 'calls', 'tests'].includes(e.kind) && (isCross(e.source) || isCross(e.target))) e.crossCutting = true;
  }
}

// ---------------------------------------------------------------------------
// Labels and descriptions
// ---------------------------------------------------------------------------

function countSuffix(e: ArchEdge, src: ArchNode | undefined): string {
  return src && (src.level === 'A1' || src.level === 'A2') && e.weight > 1 ? ` (${e.weight})` : '';
}

function composeLabel(e: ArchEdge, src: ArchNode | undefined, labels: string[], data: string[]): string {
  const dataText = listText(data, 3);
  switch (e.kind) {
    case 'imports':
      return (labels.includes('imports') || labels.length === 0 ? 'imports' : labels[0]) + countSuffix(e, src);
    case 'calls':
      // 'uses error types' / 'instantiates' when only classes are constructed
      return (labels.find((l) => l !== 'calls') ?? 'calls') + countSuffix(e, src);
    case 'tests':
      return e.kind + countSuffix(e, src);
    case 'http':
      return labels.length <= 2 ? labels.join(', ') : `${labels[0]} +${labels.length - 1} more`;
    case 'reads':
      return dataText ? `reads ${dataText}` : 'reads';
    case 'writes':
      return dataText ? `writes ${dataText}` : 'writes';
    case 'uses':
      return labels.includes('starts') ? 'starts' : labels.length === 1 ? labels[0] : dataText ? `accesses ${dataText}` : 'uses';
    case 'publishes':
      return dataText ? `publishes to ${dataText}` : 'publishes';
    case 'consumes':
      return dataText ? `consumes ${dataText}` : 'consumes';
    case 'invokes-ai': {
      // labels are the SDK operations called (e.g. messages.create); data is what is sent, when known
      const ops = labels.filter((l) => l && l !== 'model call');
      return ops.length ? `invokes ${listText(ops, 3)}` : 'invokes model';
    }
    case 'configures':
      return labels.some((l) => l.startsWith('defines')) ? (dataText ? `defines ${dataText}` : 'defines schema') : (labels[0] ?? 'configures');
    default:
      return labels[0] ?? e.kind;
  }
}

/** what stands behind "uses" edges: a package, a started program, a known address, or data access without a direction */
function describeUse(e: ArchEdge, s: string, t: string, labels: string[], dataText: string): string {
  if (labels.includes('starts')) return `${s} starts ${t}${dataText ? ` (${dataText})` : ''} as a program of its own.`;
  if (labels.includes('has the address of')) return `The address of ${t} is in the settings of the project, and ${s} reads that setting.`;
  const packages = labels.filter((l) => l.endsWith(' package'));
  if (packages.length) return `${s} ${listText(packages, 3)}.`;
  return `${s} works with ${t}${dataText ? ` (${dataText})` : ''}${e.protocol ? ` through ${e.protocol}` : ''}.`;
}

function describe(e: ArchEdge, src: ArchNode | undefined, tgt: ArchNode | undefined, labels: string[], data: string[]): string {
  const s = src?.name ?? e.source;
  const t = tgt?.name ?? e.target;
  const dataText = listText(data, 4);
  const many = src && (src.level === 'A1' || src.level === 'A2');
  switch (e.kind) {
    case 'imports':
      return `${s} imports ${t}${dataText ? ` (${dataText})` : ''}${many ? `, ${plural(e.weight, 'import line')}` : ''}.`;
    case 'calls':
      return `${s} calls ${many ? `functions in ${t}` : t}${many ? ` (${plural(e.weight, 'place')})` : ''}.`;
    case 'tests':
      return `${s} check ${t} (${plural(e.weight, 'import or call', 'imports and calls')}).`;
    case 'http':
      return tgt?.external ? `${s} sends requests to ${t} (${listText(labels, 4)}).` : `${s} asks ${t} for data: ${listText(labels, 4)}.${data.length ? ` ${listText(data, 3)}.` : ''}`;
    case 'reads':
      return `${s} reads ${dataText || 'data'} from ${t}.`;
    case 'writes':
      return `${s} saves ${dataText || 'data'} in ${t}.`;
    case 'uses':
      return describeUse(e, s, t, labels, dataText);
    case 'publishes':
      return `${s} sends messages${dataText ? ` (${dataText})` : ''} through ${t}.`;
    case 'consumes':
      return `${s} receives messages${dataText ? ` (${dataText})` : ''} from ${t}.`;
    case 'invokes-ai': {
      const ops = labels.filter((l) => l && l !== 'model call');
      return `${s} asks ${t}${ops.length ? ` (${listText(ops, 3)})` : ''}.${dataText ? ` The request is built from ${dataText}.` : ''}`;
    }
    case 'deploys':
      return `${s} pack or run ${t} (${listText(labels, 3)}). ${CONFIG_NOTE}`;
    case 'configures':
      return labels.some((l) => l.startsWith('defines')) ? `${s} defines the tables of ${t}${dataText ? ` (${dataText})` : ''}.` : `${s} hold settings of ${t}.`;
    case 'interacts':
      return `A person ${labels[0] ?? 'uses'} ${t}${dataText ? ` ${dataText}` : ''}.`;
    default:
      return `${s} ${e.kind} ${t}.`;
  }
}

/** Compose labels, data, descriptions and rationales once all contributions are merged. */
export function finalizeEdges(ctx: BuildContext): void {
  for (const e of ctx.edges.values()) {
    const aux = ctx.edgeAux.get(e.id);
    if (!aux) continue;
    const src = ctx.nodes.get(e.source);
    const tgt = ctx.nodes.get(e.target);
    const labels = [...aux.labels];
    const data = [...aux.data];
    if (data.length) e.data = data.length > 8 ? `${data.slice(0, 8).join(', ')} and ${data.length - 8} more` : data.join(', ');
    e.label = composeLabel(e, src, labels, data);
    e.description = aux.explicitDescription ?? describe(e, src, tgt, labels, data);
    if (aux.rationales.size) e.evidence.rationale = [...aux.rationales].slice(0, 3).join(' ');
    if (e.aggregatedFrom === undefined && src && (src.level === 'A1' || src.level === 'A2') && aux.contributions > 1) e.aggregatedFrom = aux.contributions;
  }
}
