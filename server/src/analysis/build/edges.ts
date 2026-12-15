/**
 * Code relationships:
 *  - A3 file `imports` edges (internal, resolved imports only)
 *  - A4 symbol `calls` edges (resolved calls; builder-resolved ones are 'inferred')
 *  - A2 component edges aggregated from the above ('calls' when call evidence exists,
 *    otherwise 'imports'; test suites get 'tests'), weight = underlying count
 *  - A1 unit edges aggregated the same way
 *  - client -> service `http` edges where a client URL matches a backend route
 * plus cross-cutting flags / alsoIn membership and final label/description composition.
 */
import type { ArchEdge, ArchNode, EvidenceStatus, SourceRef } from '@codeatlas/shared';
import type { BuildContext } from './context.js';
import { CONFIG_NOTE } from './deployment.js';
import { safeMatchRoute } from './routes.js';
import { listText, plural, pushUnique, truncate } from './util.js';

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
        rationale: heuristic ? 'Callee resolved by name through the file\'s imports (not type-checked).' : undefined,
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
          ? 'Aggregated from calls resolved by name matching (not type-checked).'
          : kind === 'calls'
            ? `Aggregated from ${plural(acc.calls, 'call site')}${also}.`
            : kind === 'imports'
              ? `Aggregated from ${plural(acc.imports, 'import statement')}.`
              : `Aggregated from ${plural(acc.underlying, 'lower-level relation')}.`,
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
      description: `${src} imports ${names.length ? `${listText(names, 4)} from ${tgt}` : `modules of ${tgt}`} (${plural(acc.imports, 'import statement')}); no call into ${tgt} was resolved, so only the module dependency is shown.`,
    };
  }
  const callees = [...acc.callees.entries()].sort((x, y) => y[1].count - x[1].count || x[0].localeCompare(y[0]));
  const names = callees.map(([n]) => n);
  const data = names.length ? names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : '') : undefined;
  const sites = plural(acc.calls, 'call site');
  const errors = callees.filter(([, c]) => c.kind === 'error-class').map(([n]) => n);
  const classes = callees.filter(([, c]) => c.kind === 'class').map(([n]) => n);
  const fns = callees.filter(([, c]) => c.kind === 'function').map(([n]) => n);
  if (names.length && errors.length === names.length) {
    return {
      label: 'uses error types',
      data,
      description: `${src} creates the error type${errors.length > 1 ? 's' : ''} ${listText(errors, 4)} defined in ${tgt} (${sites}, typically to throw them); no other function of ${tgt} is called from ${src}.`,
    };
  }
  if (names.length && fns.length === 0) {
    return {
      label: 'instantiates',
      data,
      description: `${src} creates instances of ${listText([...classes, ...errors], 4)} defined in ${tgt} (${sites}); no other function of ${tgt} is called from ${src}.`,
    };
  }
  const extra = [...classes, ...errors].length ? `; it also creates ${listText([...classes, ...errors], 3)}` : '';
  return {
    label: 'calls',
    data,
    description: `${src} calls ${fns.length ? listText(fns, 4) : 'functions'} in ${tgt} (${sites})${extra}; control passes as an in-process function call.`,
  };
}

/** client -> service HTTP edges: client URLs matched against backend routes. */
export function buildHttpEdges(ctx: BuildContext): void {
  const routes: { route: import('@codeatlas/shared').ParsedRoute; path: string }[] = [];
  for (const p of ctx.parsedFiles()) {
    if (!ctx.files.get(p.path)?.inv.mappedNodeId || isTestPath(ctx, p.path)) continue;
    for (const r of p.routes) if (r.method.toUpperCase() !== 'USE') routes.push({ route: r, path: p.path });
  }
  if (routes.length === 0) return;
  let unmatched = 0;
  let inferred = 0;
  let ambiguous = 0;
  for (const p of ctx.parsedFiles()) {
    if (!ctx.files.get(p.path)?.inv.mappedNodeId || isTestPath(ctx, p.path)) continue;
    for (const h of p.httpCalls) {
      if (!h.url) continue;
      if (/^['"`]?https?:\/\//i.test(h.url) && !/^['"`]?https?:\/\/(localhost|127\.0\.0\.1)/i.test(h.url)) continue; // external host
      let best: { score: number; r: (typeof routes)[number] } | null = null;
      let ties = 0;
      for (const r of routes) {
        if (r.path === p.path) continue;
        const score = safeMatchRoute(ctx, h.url, h.method, r.route.path, r.route.method);
        if (!best || score > best.score) {
          best = { score, r };
          ties = 0;
        } else if (score === best.score && score > 0) ties++;
      }
      if (!best || best.score < 0.5) {
        unmatched++;
        continue;
      }
      if (ties > 0) ambiguous++;
      const { route, path: routeFile } = best.r;
      const confirmed = best.score >= 0.95 && h.method !== null && ties === 0;
      if (!confirmed) inferred++;
      const label = `${route.method.toUpperCase()} ${route.path}`;
      const body = documentedBody(ctx, routeFile, route.line);
      const refs = [ctx.ref(p.path, h.line), ctx.ref(routeFile, route.line)];
      const rationale = confirmed
        ? `Client call ${truncate(h.url, 60)} matches route ${label}.`
        : `Client URL ${truncate(h.url, 60)} matched route ${label} by pattern (score ${best.score.toFixed(2)}${ties ? `, ${ties + 1} equally good candidates` : ''}).`;
      const spec = {
        kind: 'http' as const,
        label,
        // payload as documented next to the route (e.g. "/** POST /api/tasks - create a task from { title, notes? } */")
        ...(body ? { data: `${label} body ${body} (documented)` } : {}),
        protocol: 'HTTP',
        refs,
        status: (confirmed ? 'source-confirmed' : 'inferred') as EvidenceStatus,
        method: (confirmed ? 'deterministic' : 'heuristic') as 'deterministic' | 'heuristic',
        rationale,
      };
      const pairs: [string | null | undefined, string | null | undefined][] = [
        [h.fromSymbolId, route.handlerSymbolId],
        [`file:${p.path}`, `file:${routeFile}`],
        [ctx.componentOfFile.get(p.path), ctx.componentOfFile.get(routeFile)],
        [ctx.unitOfFile.get(p.path), ctx.unitOfFile.get(routeFile)],
      ];
      const ca = ctx.componentOfFile.get(p.path);
      const cb = ctx.componentOfFile.get(routeFile);
      const ta = ca ? ctx.topComponentOf(ca) : null;
      const tb = cb ? ctx.topComponentOf(cb) : null;
      if (ta && tb && (ta !== ca || tb !== cb)) pairs.push([ta, tb]);
      for (const [s, t] of pairs) {
        if (!s || !t || s === t || !ctx.nodes.has(s) || !ctx.nodes.has(t)) continue;
        ctx.addEdge({ ...spec, source: s, target: t });
      }
    }
  }
  if (unmatched > 0) ctx.uncertain(`${plural(unmatched, 'client HTTP call')} did not match any detected backend route (the target may be external, computed or missing).`);
  if (inferred > 0) ctx.uncertain(`${plural(inferred, 'client-to-route HTTP link')} ${inferred === 1 ? 'was' : 'were'} matched by URL pattern and ${inferred === 1 ? 'is' : 'are'} labelled inferred.`);
  if (ambiguous > 0) ctx.uncertain(`${plural(ambiguous, 'client HTTP call')} matched several routes equally well; the first match is shown.`);
}

/**
 * Request body documented in the comment directly above a route registration, e.g.
 * "POST /api/tasks - create a task from { title, notes?, priority? }" -> "{title; notes?; priority?}"
 * (separators use ';' so the fragment survives list joining). Null when nothing is documented.
 */
function documentedBody(ctx: BuildContext, path: string, line: number): string | null {
  const text = ctx.files.get(path)?.content;
  if (!text || line < 2) return null;
  const lines = text.split(/\r?\n/);
  const block: string[] = [];
  for (let i = line - 2; i >= 0 && i >= line - 8; i--) {
    const t = lines[i].trim();
    if (!/^(\/\*\*?|\*|\/\/|#)/.test(t) && !t.endsWith('*/')) break;
    block.unshift(t.replace(/^(\/\*\*?|\*\/|\*|\/\/+|#+)\s?/, '').replace(/\*\/$/, ''));
    if (/^\/\*/.test(t)) break;
  }
  const doc = block.join(' ');
  const m = /\{\s*([\w?]+(?:\s*[,;]\s*[\w?]+){0,11})\s*\}/.exec(doc);
  return m ? `{${m[1].split(/\s*[,;]\s*/).join('; ')}}` : null;
}

/** Cross-cutting flags on code edges and alsoIn membership of cross-cutting components. */
export function applyCrossCutting(ctx: BuildContext): void {
  const isCross = (id: string): boolean => {
    const n = ctx.nodes.get(id);
    if (!n) return false;
    if (n.kind === 'crosscutting') return true;
    const comp = n.level === 'A3' || n.level === 'A4' ? ctx.liftTo(id, 'A2') : null;
    return comp ? ctx.nodes.get(comp)?.kind === 'crosscutting' : false;
  };
  for (const e of ctx.edges.values()) {
    if ((e.kind === 'imports' || e.kind === 'calls' || e.kind === 'tests') && (isCross(e.source) || isCross(e.target))) e.crossCutting = true;
    const tn = ctx.nodes.get(e.target);
    if (tn && tn.level === 'A2' && tn.kind === 'crosscutting') {
      const su = ctx.unitOf(e.source);
      const tu = ctx.unitOf(tn.id);
      if (su && su !== tu) pushUnique(tn.alsoIn, su);
    }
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
      return labels.length === 1 ? labels[0] : dataText ? `accesses ${dataText}` : 'uses';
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

function describe(e: ArchEdge, src: ArchNode | undefined, tgt: ArchNode | undefined, labels: string[], data: string[]): string {
  const s = src?.name ?? e.source;
  const t = tgt?.name ?? e.target;
  const dataText = listText(data, 4);
  const proto = e.protocol ? ` (${e.protocol})` : '';
  const many = src && (src.level === 'A1' || src.level === 'A2');
  switch (e.kind) {
    case 'imports':
      return `${s} imports ${t}${dataText ? ` (${dataText})` : ''}${many ? `; ${plural(e.weight, 'import statement')}` : ''}.`;
    case 'calls':
      return `${s} calls ${many ? `functions in ${t}` : t}${many ? ` (${plural(e.weight, 'call site')})` : ''}; control passes as an in-process function call.`;
    case 'tests':
      return `Test code in ${s} exercises ${t} (${plural(e.weight, 'import/call')}).`;
    case 'http':
      return `${s} sends HTTP requests to ${t}: ${listText(labels, 4)}. Request/response cross the client/server boundary${data.length ? `; ${listText(data, 3)}` : '; request/response payloads are not documented at the routes'}.`;
    case 'reads':
      return `${s} reads ${dataText || 'data'} from ${t}${proto}.`;
    case 'writes':
      return `${s} writes ${dataText || 'data'} to ${t}${proto}.`;
    case 'uses':
      return tgt?.external
        ? `${s} uses ${t} through its SDK; individual calls were not resolved.`
        : `${s} accesses ${t}${dataText ? ` (${dataText})` : ''}${proto}; read/write direction was not determined.`;
    case 'publishes':
      return `${s} publishes messages${dataText ? ` to '${dataText}'` : ''} on ${t}${proto}; delivery is asynchronous.`;
    case 'consumes':
      return `${s} consumes messages${dataText ? ` from '${dataText}'` : ''} on ${t}${proto}; processing is asynchronous.`;
    case 'invokes-ai': {
      const ops = labels.filter((l) => l && l !== 'model call');
      const sent = dataText ? ` The request is built from ${dataText}.` : ' What the request contains (prompt, messages, tools) was not determined statically.';
      return `${s} calls the model API of ${t}${ops.length ? ` via ${listText(ops, 3)}` : ''}${proto}.${sent} The model itself is a black box outside the snapshot.`;
    }
    case 'deploys':
      return `${s} packages or runs ${t} (${listText(labels, 3)}). ${CONFIG_NOTE}`;
    case 'configures':
      return labels.some((l) => l.startsWith('defines'))
        ? `${s} defines the schema of ${t}${dataText ? ` (${dataText})` : ''}.`
        : `${s} configures ${t} (manifests, scripts or CI settings).`;
    case 'interacts':
      return `${s} → ${t}: ${labels[0] ?? 'interacts'}${proto}.`;
    case 'schedules':
      return `${s} triggers ${t}${dataText ? ` on schedule ${dataText}` : ''} (configured, not observed).`;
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
