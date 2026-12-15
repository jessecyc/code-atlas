/**
 * FlowFactory: builds one flow per significant entry point (memoized, so UI flows can
 * splice the backend route flows they call), plus standalone flows for Airflow DAGs and
 * LangGraph graphs that no entry point covers.
 */
import type {
  AnalysisIssue,
  ArchEdge,
  ArchNode,
  EntryPoint,
  EntryPointKind,
  Flow,
  ParsedCliCommand,
  ParsedFile,
  ParsedJob,
  ParsedMessaging,
  ParsedRoute,
  ParsedUiHandler,
  SourceRef,
  SymbolInfo,
} from '@codeatlas/shared';
import { resourceForMessaging } from '../resources.js';
import { assembleFlow, primaryPath, type BuiltFlow } from './assemble.js';
import { cleanConcepts, isBuiltinRoot } from './classify.js';
import { ParsedFactProvider } from './facts-parsed.js';
import { GraphContext } from './graph-context.js';
import { matchRouteScore } from './match-route.js';
import { END_NAMES, START_NAMES, readAirflow, readLangGraph, topoOrder, type AirflowDag, type LangGraphGraph } from './pipelines.js';
import { StepGraph, type StepInit } from './step-graph.js';
import {
  capitalize,
  code,
  elementWords,
  flowSlug,
  humanize,
  isGenericName,
  isIdentifierName,
  preview,
  routeFlowName,
  sentenceFromIdentifier,
  splitWords,
  startsWithVerb,
  uiFlowName,
  uiTriggerSentence,
} from './text.js';
import { MAX_DEPTH, MAX_STEPS, type SpliceGraph } from './types.js';
import { FlowWalker, type ConsumerInfo, type HttpMatch } from './walker.js';

export interface FactoryInput {
  revisionId: string;
  parsed: ParsedFile[];
  symbols: Map<string, SymbolInfo>;
  nodes: ArchNode[];
  edges: ArchEdge[];
  entryPoints: EntryPoint[];
  componentOfFile: Map<string, string>;
}

type Outcome = { ok: true; built: BuiltFlow; spliceLabel: string } | { ok: false; reason: string };

/** Entry point kinds for which flows are built. */
export const FLOW_KINDS = new Set<EntryPointKind>(['http-route', 'ui-event', 'cli', 'main', 'script', 'job', 'event-consumer', 'notebook']);

const ROUTE_MATCH_THRESHOLD = 0.6;

interface HandlerResolution {
  scopeId: string;
  inferred: boolean;
  rationale?: string;
}

export class FlowFactory {
  readonly provider: ParsedFactProvider;
  readonly graph: GraphContext;
  readonly issues: AnalysisIssue[] = [];
  private readonly memo = new Map<string, Outcome>();
  private readonly building = new Set<string>();
  private readonly flowIds = new Map<string, string>();
  private readonly usedIds = new Set<string>();
  private readonly routes: EntryPoint[];
  private readonly consumerEps: { ep: EntryPoint; fact: ParsedMessaging }[] = [];
  private readonly usedDags = new Set<string>();
  private readonly coveredGraphs = new Set<string>();
  /** flow id -> qualifiers that tell flows of the same name apart (component, file, line) */
  private readonly qualifiers = new Map<string, string[]>();
  private issueSeq = 0;

  constructor(private readonly input: FactoryInput) {
    this.provider = new ParsedFactProvider(input.revisionId, input.parsed, input.symbols);
    this.graph = new GraphContext(input.nodes, input.edges, input.componentOfFile, (id) => this.provider.symbol(id)?.path);
    this.routes = input.entryPoints.filter((e) => e.kind === 'http-route' && (e.route || this.findRoute(e)));
    for (const ep of [...input.entryPoints].sort((a, b) => a.id.localeCompare(b.id))) {
      if (ep.significant && FLOW_KINDS.has(ep.kind)) this.flowIds.set(ep.id, this.reserveId(this.baseFlowId(ep), ep.ref.path));
      if (ep.kind === 'event-consumer') {
        const fact = this.provider.file(ep.ref.path)?.messaging.find((m) => m.kind === 'consume' && m.line === ep.ref.startLine);
        if (fact) this.consumerEps.push({ ep, fact });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Ids and lookups
  // -------------------------------------------------------------------------

  private baseFlowId(ep: EntryPoint): string {
    switch (ep.kind) {
      case 'http-route':
        return `flow:${flowSlug(`${ep.method ?? 'any'} ${ep.route ?? ep.name}`)}`;
      case 'ui-event':
        return `flow:ui-${flowSlug(ep.name)}`;
      case 'event-consumer':
        return `flow:event-${flowSlug(ep.name)}`;
      default:
        return `flow:${ep.kind}-${flowSlug(ep.name)}`;
    }
  }

  private reserveId(base: string, path: string): string {
    let id = base;
    if (this.usedIds.has(id)) id = `${base}-${flowSlug(path, 40)}`;
    let n = 2;
    while (this.usedIds.has(id)) id = `${base}-${n++}`;
    this.usedIds.add(id);
    return id;
  }

  private ref(path: string, start?: number | null, end?: number | null, symbol?: string): SourceRef {
    const r: SourceRef = { revisionId: this.input.revisionId, path, kind: 'code' };
    if (start && start > 0) {
      r.startLine = start;
      r.endLine = end && end >= start ? end : start;
    }
    if (symbol) r.symbol = symbol;
    return r;
  }

  private issue(severity: AnalysisIssue['severity'], code: string, message: string, path?: string): void {
    const i: AnalysisIssue = { id: `flows:${code}:${++this.issueSeq}`, severity, stage: 'analysis', code, message };
    if (path) i.path = path;
    this.issues.push(i);
  }

  private findRoute(ep: EntryPoint): ParsedRoute | undefined {
    const rs = this.provider.file(ep.ref.path)?.routes ?? [];
    const sameMethod = (r: ParsedRoute) => !ep.method || r.method.toUpperCase() === ep.method.toUpperCase();
    return (
      rs.find((r) => r.line === ep.ref.startLine && sameMethod(r)) ??
      rs.find((r) => r.line === ep.ref.startLine) ??
      rs.find((r) => sameMethod(r) && !!ep.route && (r.path === ep.route || ep.route.endsWith(r.path)))
    );
  }

  private triggerNode(ep: EntryPoint): string {
    if (this.graph.has(ep.nodeId) && !ep.nodeId.startsWith('sym:')) return ep.nodeId;
    return this.graph.nodeFor(null, ep.ref.path);
  }

  /**
   * Resolve a handler from a symbol id or handler expression text registered at `line`.
   * Returns a reason string when no static resolution is possible.
   */
  private resolveHandler(path: string, symbolId: string | null | undefined, text: string | null | undefined, line: number, ep?: EntryPoint): HandlerResolution | string {
    if (symbolId && this.provider.scope(symbolId)) return { scopeId: symbolId, inferred: false };
    if (ep && ep.nodeId.startsWith('sym:') && this.provider.scope(ep.nodeId)) return { scopeId: ep.nodeId, inferred: false };
    const file = this.provider.file(path);
    const t = (text ?? '').trim();
    if (file && t) {
      const inline = /=>|^\s*(async\s+)?function\b|^\s*lambda\b|^\s*def\b/.test(t);
      if (inline) {
        const candidates = this.provider
          .symbolsInFile(path)
          .filter((s) => s.startLine >= line && s.startLine <= line + 2 && ['function', 'method', 'route-handler', 'variable', 'constant'].includes(s.kind))
          .sort((a, b) => a.startLine - b.startLine || a.endLine - a.startLine - (b.endLine - b.startLine));
        if (candidates.length) return { scopeId: candidates[0].id, inferred: false };
        const containing = this.provider
          .symbolsInFile(path)
          .filter((s) => s.startLine <= line && s.endLine >= line && s.kind === 'route-handler')
          .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));
        if (containing.length) return { scopeId: containing[0].id, inferred: false };
        const inline = this.inlineScope(file, line);
        if (inline) return inline;
      } else {
        const owner = this.provider.ownerOf(path, line, null);
        const tries = [t];
        // wrappers such as asyncHandler(createTask) / login_required(view)
        const inner = /\(\s*([A-Za-z_$][\w$.]*)\s*\)\s*$/.exec(t);
        if (inner) tries.push(inner[1]);
        for (const expr of tries) {
          const r = this.provider.resolveCall(owner, file, expr, null);
          if (r.target) return { scopeId: r.target, inferred: r.resolution === 'inferred', rationale: r.rationale };
        }
      }
    }
    const dynamic = file?.dynamic.find((d) => Math.abs(d.line - line) <= 1);
    if (dynamic) return `Handler could not be resolved statically: dynamic dispatch at ${path}:${dynamic.line} (${preview(dynamic.description, 80)})`;
    if (!t) return `Handler could not be resolved statically: no handler symbol was recorded for the registration at ${path}:${line}`;
    return `Handler could not be resolved statically: ${code(t)} at ${path}:${line}`;
  }

  /**
   * Inline (anonymous) handler without a symbol record: take the module-level facts from the
   * registration line up to the next registration / top-level definition. Labelled inferred.
   */
  private inlineScope(file: ParsedFile, line: number): HandlerResolution | null {
    const mod = this.provider.scope(`mod:${file.path}`);
    if (!mod || line <= 0) return null;
    const next = [
      ...file.routes.map((r) => r.line),
      ...file.uiHandlers.map((u) => u.line),
      ...file.cliCommands.map((c) => c.line),
      ...file.jobs.map((j) => j.line),
      ...this.provider.symbolsInFile(file.path).filter((s) => !s.parentId).map((s) => s.startLine),
    ]
      .filter((l) => l > line)
      .sort((a, b) => a - b)[0];
    const end = next ? next - 1 : mod.endLine;
    const scopeId = `inline:${file.path}:${line}-${end}`;
    if (!this.provider.events(scopeId).length) return null;
    return {
      scopeId,
      inferred: true,
      rationale: `the handler is an inline function without a symbol record; its extent was taken as lines ${line}-${end} (up to the next registration or definition in the file)`,
    };
  }

  private walker(sg: StepGraph, side: 'server' | 'client' | 'other', selfEpId?: string): FlowWalker {
    return new FlowWalker(this.provider, this.graph, sg, {
      side,
      hooks: {
        matchHttp: (ev) => this.matchHttp(ev.url, ev.method, selfEpId),
        consumersOf: (channel, via) => this.consumersOf(channel, via),
      },
    });
  }

  // -------------------------------------------------------------------------
  // Stitching and async hand-off hooks
  // -------------------------------------------------------------------------

  private matchHttp(url: string | null, method: string | null, selfEpId?: string): HttpMatch | null {
    if (!url) return null;
    let best: { ep: EntryPoint; score: number; route: string } | null = null;
    for (const ep of this.routes) {
      const route = ep.route ?? this.findRoute(ep)?.path;
      if (!route) continue;
      const score = matchRouteScore(url, method, route, ep.method ?? 'ALL');
      if (score >= ROUTE_MATCH_THRESHOLD && (!best || score > best.score)) best = { ep, score, route };
    }
    if (!best) return null;
    const label = `${(best.ep.method ?? 'ANY').toUpperCase()} ${best.route}`;
    if (best.ep.id === selfEpId || this.building.has(best.ep.id)) {
      return { graph: null, label, score: best.score, reason: 'that route is already being expanded in this flow (call cycle)' };
    }
    const out = this.outcome(best.ep);
    if (!out.ok) return { graph: null, label, score: best.score, reason: out.reason.charAt(0).toLowerCase() + out.reason.slice(1) };
    const splice: SpliceGraph = {
      steps: out.built.flow.steps,
      startStepId: out.built.flow.startStepId,
      endIds: out.built.endIds,
      errorEndIds: out.built.errorEndIds,
      gaps: out.built.flow.gaps,
      routeLabel: out.spliceLabel,
      flowName: out.built.flow.name,
    };
    return { graph: splice, label, score: best.score };
  }

  private consumersOf(channel: string | null, via: string): ConsumerInfo[] {
    if (!channel) return [];
    const res = resourceForMessaging(via).id;
    const out: ConsumerInfo[] = [];
    for (const { ep, fact } of this.consumerEps) {
      if (fact.channel !== channel) continue;
      if (resourceForMessaging(fact.via).id !== res && fact.via !== via) continue;
      const owner = this.provider.ownerOf(ep.ref.path, fact.line, fact.fromSymbolId);
      const ownerSym = this.provider.symbol(owner);
      let flowId: string | null = null;
      let flowName: string | null = null;
      if (this.building.has(ep.id)) flowId = this.flowIds.get(ep.id) ?? null;
      else if (ep.significant) {
        const o = this.outcome(ep);
        if (o.ok) {
          flowId = o.built.flow.id;
          flowName = o.built.flow.name;
        }
      }
      out.push({
        name: ownerSym ? sentenceFromIdentifier(ownerSym.name) : `Consumer in ${ep.ref.path}`,
        nodeId: this.graph.nodeFor(ownerSym?.id ?? null, ep.ref.path),
        componentId: this.graph.componentOf(ep.ref.path),
        flowId,
        flowName,
        ref: this.ref(ep.ref.path, fact.line, fact.line),
      });
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Per entry point
  // -------------------------------------------------------------------------

  outcome(ep: EntryPoint): Outcome {
    const memo = this.memo.get(ep.id);
    if (memo) return memo;
    if (this.building.has(ep.id)) return { ok: false, reason: 'Flow is being built (cycle)' };
    this.building.add(ep.id);
    let out: Outcome;
    try {
      out = this.buildFor(ep);
    } catch (err) {
      out = { ok: false, reason: `Flow construction failed: ${(err as Error).message}` };
      this.issue('warning', 'flow-build-error', `Could not build a flow for ${ep.name}: ${(err as Error).message}`, ep.ref.path);
    }
    this.building.delete(ep.id);
    this.memo.set(ep.id, out);
    return out;
  }

  private buildFor(ep: EntryPoint): Outcome {
    switch (ep.kind) {
      case 'http-route':
        return this.buildRoute(ep);
      case 'ui-event':
        return this.buildUi(ep);
      case 'cli':
        return this.buildCli(ep);
      case 'main':
      case 'script':
        return this.buildMain(ep);
      case 'job':
        return this.buildJob(ep);
      case 'event-consumer':
        return this.buildConsumer(ep);
      case 'notebook':
        return this.buildNotebook(ep);
      default:
        return { ok: false, reason: `Flows are not built for ${ep.kind} entry points` };
    }
  }

  private idFor(ep: EntryPoint): string {
    return this.flowIds.get(ep.id) ?? this.reserveId(this.baseFlowId(ep), ep.ref.path);
  }

  private triggerStep(sg: StepGraph, ep: EntryPoint, init: Omit<StepInit, 'kind' | 'nodeId' | 'componentId' | 'ref' | 'evidence'>): ReturnType<StepGraph['primary']> {
    const ref = this.ref(ep.ref.path, ep.ref.startLine, ep.ref.endLine ?? ep.ref.startLine);
    return sg.primary({
      ...init,
      kind: 'trigger',
      nodeId: this.triggerNode(ep),
      componentId: this.graph.componentOf(ep.ref.path),
      ref,
      evidence: { status: 'source-confirmed', method: 'deterministic', refs: [ref], rationale: 'Entry point registration found in source.' },
    });
  }

  private handlerName(scopeId: string): string | null {
    const s = this.provider.scope(scopeId);
    // synthetic names of inline functions ("POST /api/tasks handler") carry no business meaning
    return s && !s.isModule && isIdentifierName(s.name) ? s.name : null;
  }

  private rationaleFor(start: string, h?: HandlerResolution, walker?: FlowWalker): string {
    const files = walker ? [...walker.unstructured] : [];
    const structure = files.length
      ? ` Branch ranges (if/else, switch) were not recorded by the parser for ${files.slice(0, 3).map((f) => `\`${f}\``).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}: only early exits are shown as branches there, and steps inside other branches appear as if they always ran.`
      : '';
    return `Built by walking the statically resolved call graph from ${start} (bounded: depth <= ${MAX_DEPTH}, <= ${MAX_STEPS} steps).${h?.inferred ? ` The handler was matched heuristically: ${h.rationale ?? 'by name'}.` : ''}${structure}`;
  }

  // --- HTTP routes -------------------------------------------------------------

  private buildRoute(ep: EntryPoint): Outcome {
    const route = this.findRoute(ep);
    const method = (ep.method ?? route?.method ?? 'ANY').toUpperCase();
    const path = ep.route ?? route?.path ?? ep.name;
    const label = `${method} ${path}`;
    let h = this.resolveHandler(ep.ref.path, route?.handlerSymbolId, route?.handlerText, ep.ref.startLine ?? route?.line ?? 0, ep);
    if (typeof h === 'string') return { ok: false, reason: h };
    // node:http style dispatch inside one handler: walk only the branch that serves this route (CONF-1)
    const body = route?.bodyRange && route.bodyRange.endLine >= route.bodyRange.startLine ? route.bodyRange : null;
    if (body) {
      const s = this.provider.scope(h.scopeId);
      if (!s || s.path !== ep.ref.path || s.startLine > body.startLine || s.endLine < body.endLine) {
        h = { scopeId: this.provider.ownerOf(ep.ref.path, body.startLine, null), inferred: h.inferred, rationale: h.rationale };
      }
    }
    const scope = this.provider.scope(h.scopeId)!;
    const framework = route?.framework ?? 'http';
    const sg = new StepGraph();
    const walker = this.walker(sg, 'server', ep.id);
    const where = body ? `the branch at lines ${body.startLine}-${body.endLine} of \`${scope.qualifiedName}\`` : `\`${scope.qualifiedName}\``;
    const trigger = this.triggerStep(sg, ep, {
      title: `Receive ${label}`,
      description: `The ${framework === 'http' ? 'HTTP server' : capitalize(framework)} route registered at ${ep.ref.path}:${ep.ref.startLine ?? '?'} handles ${label} by running ${where}.`,
      concepts: cleanConcepts([
        'rest-api',
        'http',
        framework === 'express' ? 'express-framework' : null,
        ['flask', 'fastapi', 'django', 'aiohttp'].includes(framework) ? 'python-web-frameworks' : null,
      ]),
    });
    const preconditions: string[] = [];
    for (const mw of route?.middleware ?? []) {
      this.emitMiddleware(sg, walker, ep, mw);
      preconditions.push(`Request passes the ${code(mw)} middleware`);
    }
    if (!body && route && this.sharesHandler(route, ep.ref.path)) {
      sg.gap(
        `${label} is dispatched inside a request handler that serves several routes, and no branch range was recorded for it: the flow shows the whole handler (${scope.path}:${scope.startLine}-${scope.endLine}), including work done for other routes.`,
      );
    }
    walker.walk({
      scopeId: h.scopeId,
      frameStepId: trigger.id,
      inferred: h.inferred,
      window: body ? { startLine: body.startLine, endLine: body.endLine, dispatchLine: route?.line } : undefined,
    });
    if (!sg.steps.some((s) => !s.isSubstep && (s.kind === 'return' || s.kind === 'render'))) {
      const endLine = body ? body.endLine : scope.endLine;
      const endRef = this.ref(scope.path, endLine, endLine, scope.qualifiedName);
      sg.primary({
        title: 'Return the response',
        description: `No explicit response call was detected in \`${scope.qualifiedName}\`. The framework sends what the handler returns (or ends the request); the exact status and body were not determined statically.`,
        kind: 'return',
        nodeId: this.graph.nodeFor(scope.symbol?.id ?? null, scope.path),
        componentId: this.graph.componentOf(scope.path),
        ref: endRef,
        concepts: cleanConcepts(['http']),
        evidence: { status: 'inferred', method: 'heuristic', refs: [endRef], rationale: 'Assumed end of the request handler; no response call found.' },
      });
    }
    const handlerName = this.handlerName(h.scopeId);
    const built = assembleFlow(
      {
        id: this.idFor(ep),
        name: routeFlowName(method, path, handlerName),
        technicalName: label,
        category: 'api',
        trigger: { kind: 'http-route', description: `A client sends ${label}`, ref: this.ref(ep.ref.path, ep.ref.startLine, ep.ref.endLine) },
        entryPointId: ep.id,
        actors: ['API client'],
        preconditions,
        refs: [this.ref(scope.path, body ? body.startLine : scope.startLine, body ? body.endLine : scope.endLine, scope.qualifiedName)],
        rationale: this.rationaleFor(body ? `${where}, the part of the request handler that serves ${label}` : `the route handler \`${scope.qualifiedName}\``, h, walker),
        inferred: h.inferred || walker.usedInference,
      },
      sg,
      this.graph,
    );
    this.noteTruncation(walker, built.flow);
    return { ok: true, built, spliceLabel: label };
  }

  /** true when other routes of the file are dispatched by the same handler (node:http style) */
  private sharesHandler(route: ParsedRoute, path: string): boolean {
    if (route.framework !== 'http') return false;
    const same = (this.provider.file(path)?.routes ?? []).filter(
      (r) => r !== route && r.framework === 'http' && (route.handlerSymbolId ? r.handlerSymbolId === route.handlerSymbolId : r.handlerText === route.handlerText),
    );
    return same.length > 0;
  }

  private emitMiddleware(sg: StepGraph, walker: FlowWalker, ep: EntryPoint, expr: string): void {
    const file = this.provider.file(ep.ref.path);
    const line = ep.ref.startLine ?? 0;
    const synthetic = this.provider.symbolsInFile(ep.ref.path).find((s) => s.name === expr && !isIdentifierName(expr));
    const name = synthetic ? expr : expr.replace(/\(.*$/s, '').trim();
    const words = synthetic ? [] : splitWords(name);
    // authentication is claimed from the middleware's name only when the name says so (ROB-1):
    // "requireAuth", "authenticate", "passport.authenticate", "verifyToken" - not "requireJson" or "session()"
    const isAuth =
      words.some((w) => /^(auth|authenticate|authenticated|authentication|login|jwt|passport)$/.test(w)) ||
      (/^(require|ensure|verify|check)$/.test(words[0] ?? '') && /^(user|login|logged|token|auth|session)$/.test(words[1] ?? ''));
    const isValid = /valid|schema|sanitiz/i.test(name);
    const title = synthetic
      ? 'Run the route middleware (inline function)'
      : isValid
        ? `Validate the request (${name} middleware)`
        : isAuth
          ? `Check authentication (${name} middleware)`
          : `Run the ${name} middleware`;
    const concepts = cleanConcepts(['middleware', isValid ? 'input-validation' : null, isAuth ? 'authentication' : null]);
    const site = this.ref(ep.ref.path, line, line);
    const owner = this.provider.ownerOf(ep.ref.path, line, null);
    const r = synthetic
      ? { target: synthetic.id, resolution: 'static' as const, rationale: undefined }
      : file && name
        ? this.provider.resolveCall(owner, file, name, null)
        : { target: null, resolution: 'none' as const, rationale: undefined };
    const scope = r.target ? this.provider.scope(r.target) : null;
    if (scope) {
      const step = sg.primary({
        title,
        description: `Middleware ${code(expr)} runs before the handler (registered at ${ep.ref.path}:${line}); defined in \`${scope.qualifiedName}\` (${scope.path}:${scope.startLine}).`,
        kind: isValid ? 'validate' : 'call',
        nodeId: this.graph.nodeFor(scope.symbol?.id ?? null, scope.path),
        componentId: this.graph.componentOf(scope.path),
        ref: this.ref(scope.path, scope.startLine, scope.endLine, scope.qualifiedName),
        concepts,
        evidence:
          r.resolution === 'inferred'
            ? { status: 'inferred', method: 'heuristic', refs: [site], rationale: r.rationale }
            : { status: 'source-confirmed', method: 'deterministic', refs: [site, this.ref(scope.path, scope.startLine, scope.endLine)] },
      });
      walker.walk({ scopeId: scope.id, frameStepId: step.id, inferred: r.resolution === 'inferred' });
      return;
    }
    const root = name.split('.')[0];
    const library = !!root && (this.provider.isExternalRoot(ep.ref.path, root) || isBuiltinRoot(root));
    sg.primary({
      title,
      description: library
        ? `Middleware ${code(expr)} from an external package runs before the handler; its implementation is not in the snapshot.`
        : `Middleware ${code(expr)} runs before the handler, but its definition could not be resolved statically.`,
      kind: library ? (isValid ? 'validate' : 'call') : 'unresolved',
      nodeId: this.triggerNode(ep),
      componentId: this.graph.componentOf(ep.ref.path),
      ref: site,
      concepts,
      evidence: library
        ? { status: 'source-confirmed', method: 'deterministic', refs: [site], rationale: 'Middleware registration found; implementation is external.' }
        : { status: 'unknown', method: 'deterministic', refs: [site], rationale: 'Middleware definition not resolved.' },
    });
    if (!library) sg.gap(`Middleware ${code(expr)} on ${ep.name} (${ep.ref.path}:${line}) could not be resolved.`);
  }

  // --- UI events -----------------------------------------------------------------

  private buildUi(ep: EntryPoint): Outcome {
    const file = this.provider.file(ep.ref.path);
    const uh: ParsedUiHandler | undefined =
      file?.uiHandlers.find((u) => u.line === ep.ref.startLine) ?? (file?.uiHandlers.length === 1 ? file.uiHandlers[0] : undefined);
    const h = this.resolveHandler(ep.ref.path, uh?.handlerSymbolId, uh?.handlerText ?? null, ep.ref.startLine ?? uh?.line ?? 0, ep);
    if (typeof h === 'string') return { ok: false, reason: h };
    const scope = this.provider.scope(h.scopeId)!;
    const event = uh?.event ?? ep.name.split(/\s+/)[0] ?? 'event';
    const element = uh?.element ?? null;
    const sg = new StepGraph();
    const walker = this.walker(sg, 'client', ep.id);
    const jsx = /\.(jsx|tsx)$/.test(ep.ref.path);
    const label = uh?.label?.trim() ? preview(uh.label.trim(), 40) : null;
    const componentName = uh?.componentName?.trim() || null;
    const triggerText = label ? labelTrigger(event, label) : uiTriggerSentence(event, element);
    const trigger = this.triggerStep(sg, ep, {
      title: triggerText,
      description: `A "${event}" listener${element ? ` on \`${element}\`` : ''} registered at ${ep.ref.path}:${ep.ref.startLine ?? '?'} runs \`${scope.qualifiedName}\`.`,
      concepts: cleanConcepts(['dom-and-events', jsx ? 'react-components' : null]),
    });
    walker.walk({ scopeId: h.scopeId, frameStepId: trigger.id, inferred: h.inferred });
    const handlerName = this.handlerName(h.scopeId);
    const stitched = sg.steps.some((s) => s.kind === 'request') && sg.steps.some((s) => s.title.startsWith('Server receives'));
    const id = this.idFor(ep);
    const fileBase = ep.ref.path.split('/').pop() ?? ep.ref.path;
    const where = elementWords(element);
    const isSelector = !!element && /^[#.[]|^[a-z][\w-]*$/.test(element.trim()) && !/^<?[A-Z]/.test(element.trim());
    this.qualifiers.set(id, [componentName ?? '', isSelector && where.length ? where.join(' ') : '', fileBase, `line ${ep.ref.startLine ?? uh?.line ?? '?'}`].filter(Boolean));
    const built = assembleFlow(
      {
        id,
        name: uiFlowName(event, element, handlerName),
        technicalName: `${event} on ${element ?? uh?.handlerText ?? ep.name}${componentName ? ` in ${componentName}` : ` in ${fileBase}`}`,
        category: 'user-action',
        trigger: { kind: 'ui-event', description: triggerText, ref: this.ref(ep.ref.path, ep.ref.startLine, ep.ref.endLine) },
        entryPointId: ep.id,
        actors: ['User (browser)'],
        preconditions: ['The page with this control is loaded in the browser'],
        refs: [this.ref(scope.path, scope.startLine, scope.endLine, scope.qualifiedName)],
        rationale:
          this.rationaleFor(`the UI handler \`${scope.qualifiedName}\``, h) +
          (stitched ? ' Client requests were matched to backend routes by URL pattern and method, and the backend steps are included.' : ''),
        inferred: h.inferred || walker.usedInference,
      },
      sg,
      this.graph,
    );
    built.flow.name = this.uiName(built.flow, { event, element, handlerName, label, componentName, isSelector });
    this.noteTruncation(walker, built.flow);
    return { ok: true, built, spliceLabel: built.flow.technicalName };
  }

  /**
   * Stable, descriptive name of a UI flow (CONF-10, ROB-5, ROB-6, UX-8). Submit/load events read best
   * by form/page. Otherwise the business name of the primary backend action the handler reaches on
   * its main path (the first mutating route; a single read route also counts), so that a follow-up read
   * such as a stats refresh does not rename the flow between revisions; then the control's visible
   * label; then the handler's name. Never a bare verb.
   */
  private uiName(
    flow: Flow,
    o: { event: string; element: string | null; handlerName: string | null; label: string | null; componentName: string | null; isSelector: boolean },
  ): string {
    const ev = o.event.replace(/^on/i, '').toLowerCase();
    if (['submit', 'load', 'domcontentloaded'].includes(ev)) {
      const formName = uiFlowName(o.event, o.element, o.handlerName);
      // a JSX <form> says nothing by its tag: name it by its label or component
      if (ev === 'submit' && !o.isSelector && (o.label || o.componentName)) return o.label ? `Submit "${o.label}"${o.componentName ? ` in ${o.componentName}` : ''}` : `${formName} in ${o.componentName}`;
      return formName;
    }
    const main = new Set(primaryPath(flow).map((s) => s.id));
    const ordered = [...flow.steps].filter((s) => !s.isSubstep).sort((a, b) => Number(!main.has(a.id)) - Number(!main.has(b.id)) || a.index - b.index);
    const backend: { method: string; name: string }[] = [];
    for (const s of ordered) {
      const m = /^Server receives (\S+) /.exec(s.title);
      const n = /“(.+)”/.exec(s.description)?.[1];
      if (m && n && !backend.some((b) => b.name === n)) backend.push({ method: m[1].toUpperCase(), name: n });
    }
    const primary = backend.find((b) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(b.method)) ?? (backend.length === 1 ? backend[0] : undefined);
    const whereWords = o.isSelector ? elementWords(o.element) : [];
    const where = whereWords.length ? `the ${whereWords.join(' ')}` : o.componentName ? `the ${humanize(o.componentName)}` : 'the page';
    // distinguish the user action from the API flow of the same name
    if (primary) return `${primary.name} from ${where}`;
    if (o.label) return `${labelAction(ev, o.label)}${o.componentName ? ` in ${o.componentName}` : ''}`;
    const base = uiFlowName(o.event, o.element, o.handlerName);
    // a name made only from the tag ("Click the button", "Change the select") says where it is
    const generic = base === uiFlowName(o.event, o.element, null) && !o.isSelector;
    return generic && o.componentName && !base.includes(o.componentName) ? `${base} in ${o.componentName}` : base;
  }

  // --- CLI / main / notebook -------------------------------------------------------

  private buildCli(ep: EntryPoint): Outcome {
    const file = this.provider.file(ep.ref.path);
    const cmd: ParsedCliCommand | undefined = file?.cliCommands.find((c) => c.line === ep.ref.startLine) ?? file?.cliCommands.find((c) => c.name === ep.name);
    let h = this.resolveHandler(ep.ref.path, cmd?.handlerSymbolId, null, ep.ref.startLine ?? cmd?.line ?? 0, ep);
    if (typeof h === 'string' && file && (file.isMainModule || ['__main__', 'process.argv', 'bin', 'argparse', 'sys.argv'].includes(cmd?.framework ?? ''))) {
      h = { scopeId: `mod:${ep.ref.path}`, inferred: false };
    }
    if (typeof h === 'string') return { ok: false, reason: h };
    const name = cmd?.name ?? ep.name;
    return this.simpleFlow(ep, h, {
      side: 'other',
      triggerTitle: `Operator runs the \`${name}\` command`,
      triggerDescription: `Command \`${name}\` (${cmd?.framework ?? 'command line'}) is registered at ${ep.ref.path}:${ep.ref.startLine ?? '?'}.`,
      concepts: ['cli-applications'],
      name: `Run the ${name} command`,
      technicalName: `cli: ${name}`,
      category: 'cli',
      actors: ['Operator (command line)'],
      preconditions: [],
    });
  }

  private buildMain(ep: EntryPoint): Outcome {
    const scopeId = ep.nodeId.startsWith('sym:') && this.provider.scope(ep.nodeId) ? ep.nodeId : `mod:${ep.ref.path}`;
    if (!this.provider.scope(scopeId)) return { ok: false, reason: `No parsed facts are available for ${ep.ref.path}` };
    const base = ep.ref.path.split('/').pop() ?? ep.ref.path;
    const out = this.simpleFlow(ep, { scopeId, inferred: false }, {
      side: 'server',
      triggerTitle: `Start ${base}`,
      triggerDescription: `\`${ep.ref.path}\` is run as a program (${ep.kind === 'script' ? 'script' : 'main module'}).`,
      concepts: [],
      name: `Run ${base}`,
      technicalName: `${ep.kind}: ${ep.ref.path}`,
      category: 'startup',
      actors: ['Operator / process manager'],
      preconditions: [],
    });
    if (out.ok && out.built.flow.steps.some((s) => s.title.startsWith('Start the HTTP server'))) out.built.flow.name = 'Start the server';
    return out;
  }

  private buildNotebook(ep: EntryPoint): Outcome {
    const scopeId = `mod:${ep.ref.path}`;
    if (!this.provider.scope(scopeId)) return { ok: false, reason: `No parsed facts are available for notebook ${ep.ref.path}` };
    const base = ep.ref.path.split('/').pop() ?? ep.ref.path;
    return this.simpleFlow(ep, { scopeId, inferred: false }, {
      side: 'other',
      triggerTitle: `Run the notebook ${base} top to bottom`,
      triggerDescription: `Notebook \`${ep.ref.path}\`; cells are assumed to run in order (execution order is not recorded in source).`,
      concepts: [],
      name: `Run the ${base.replace(/\.ipynb$/, '')} notebook`,
      technicalName: `notebook: ${ep.ref.path}`,
      category: 'pipeline',
      actors: ['Analyst (notebook user)'],
      preconditions: ['A Python kernel with the notebook dependencies'],
    });
  }

  // --- jobs ------------------------------------------------------------------------

  private buildJob(ep: EntryPoint): Outcome {
    const file = this.provider.file(ep.ref.path);
    const job: ParsedJob | undefined = file?.jobs.find((j) => j.line === ep.ref.startLine) ?? file?.jobs.find((j) => j.name === ep.name);
    if (file && (job?.framework === 'airflow' || !job)) {
      const dags = readAirflow(file);
      const dag =
        dags.find((d) => d.dagId === (job?.name ?? ep.name)) ??
        dags.find((d) => ep.name.includes(d.dagId)) ??
        dags.find((d) => d.line !== null && d.line === ep.ref.startLine) ??
        (dags.length === 1 ? dags[0] : undefined);
      if (dag) {
        this.usedDags.add(`${file.path}#${dag.dagId}`);
        return { ok: true, built: this.buildDag(dag, file, ep), spliceLabel: dag.dagId };
      }
    }
    const h = this.resolveHandler(ep.ref.path, job?.handlerSymbolId, null, ep.ref.startLine ?? job?.line ?? 0, ep);
    if (typeof h === 'string') return { ok: false, reason: h };
    const name = job?.name ?? ep.name;
    return this.simpleFlow(ep, h, {
      side: 'other',
      triggerTitle: `Scheduler runs ${code(name)}${job?.schedule ? ` (${job.schedule})` : ''}`,
      triggerDescription: `Job \`${name}\` (${job?.framework ?? 'scheduler'})${job?.schedule ? ` scheduled as \`${job.schedule}\`` : ''} is registered at ${ep.ref.path}:${ep.ref.startLine ?? '?'}.`,
      concepts: ['workflow-orchestration'],
      name: `Run the ${humanize(name)} job`,
      technicalName: `job: ${name}${job?.schedule ? ` (${job.schedule})` : ''}`,
      category: 'job',
      actors: ['Scheduler'],
      preconditions: job?.schedule ? [`Schedule: ${job.schedule}`] : [],
    });
  }

  private buildConsumer(ep: EntryPoint): Outcome {
    const file = this.provider.file(ep.ref.path);
    const fact = file?.messaging.find((m) => m.kind === 'consume' && m.line === ep.ref.startLine) ?? file?.messaging.find((m) => m.kind === 'consume');
    if (!file || !fact) {
      const h = this.resolveHandler(ep.ref.path, null, null, ep.ref.startLine ?? 0, ep);
      if (typeof h === 'string') return { ok: false, reason: h.replace('no handler symbol was recorded for the registration', 'no consume call was recorded') };
      return this.consumerFlow(ep, h, null, null);
    }
    const owner = this.provider.ownerOf(file.path, fact.line, fact.fromSymbolId);
    return this.consumerFlow(ep, { scopeId: owner, inferred: false }, fact, fact.line);
  }

  private consumerFlow(ep: EntryPoint, h: HandlerResolution, fact: ParsedMessaging | null, line: number | null): Outcome {
    const res = fact ? resourceForMessaging(fact.via) : null;
    const channel = fact?.channel ? `"${fact.channel}"` : 'a channel';
    const scope = this.provider.scope(h.scopeId);
    const handlerWords = scope && !scope.isModule && startsWithVerb(scope.name) && !isGenericName(scope.name) ? sentenceFromIdentifier(scope.name) : null;
    return this.simpleFlow(
      ep,
      h,
      {
        side: 'other',
        triggerTitle: `Message arrives on ${channel}`,
        triggerDescription: `A ${res?.name ?? 'message broker'} consumer for ${channel} is set up at ${ep.ref.path}:${line ?? ep.ref.startLine ?? '?'}; it runs whenever a message is delivered, independently of the producer.`,
        concepts: ['message-brokers', 'event-driven-architecture', 'asynchronous-programming'],
        name: handlerWords ?? `Handle ${fact?.channel ? `"${fact.channel}"` : 'incoming'} messages`,
        technicalName: `consume: ${fact?.channel ?? '?'} (${fact?.via ?? 'messaging'})`,
        category: 'event',
        actors: ['Message producer'],
        preconditions: [`A message is published to ${channel}`],
      },
      line ?? undefined,
    );
  }

  private simpleFlow(
    ep: EntryPoint,
    h: HandlerResolution,
    o: {
      side: 'server' | 'client' | 'other';
      triggerTitle: string;
      triggerDescription: string;
      concepts: string[];
      name: string;
      technicalName: string;
      category: Flow['category'];
      actors: string[];
      preconditions: string[];
    },
    fromLine?: number,
  ): Outcome {
    const scope = this.provider.scope(h.scopeId);
    if (!scope) return { ok: false, reason: `Handler ${h.scopeId} has no parsed facts` };
    const sg = new StepGraph();
    const walker = this.walker(sg, o.side, ep.id);
    const trigger = this.triggerStep(sg, ep, { title: o.triggerTitle, description: o.triggerDescription, concepts: cleanConcepts(o.concepts) });
    walker.walk({ scopeId: h.scopeId, frameStepId: trigger.id, inferred: h.inferred, fromLine, skipLines: fromLine ? [fromLine] : undefined });
    const built = assembleFlow(
      {
        id: this.idFor(ep),
        name: o.name,
        technicalName: o.technicalName,
        category: o.category,
        trigger: { kind: ep.kind, description: o.triggerTitle.replace(/`/g, ''), ref: this.ref(ep.ref.path, ep.ref.startLine, ep.ref.endLine) },
        entryPointId: ep.id,
        actors: o.actors,
        preconditions: o.preconditions,
        refs: [this.ref(scope.path, scope.isModule ? undefined : scope.startLine, scope.isModule ? undefined : scope.endLine, scope.isModule ? undefined : scope.qualifiedName)],
        rationale: this.rationaleFor(scope.isModule ? `the module-level code of \`${scope.path}\`` : `\`${scope.qualifiedName}\``, h, walker),
        inferred: h.inferred || walker.usedInference,
      },
      sg,
      this.graph,
    );
    this.noteTruncation(walker, built.flow);
    return { ok: true, built, spliceLabel: o.technicalName };
  }

  private noteTruncation(walker: FlowWalker, flow: Flow): void {
    if (walker.truncated) this.issue('info', 'flow-truncated', `Flow "${flow.name}" was truncated at ${MAX_STEPS} steps; deeper calls are listed as gaps.`, flow.trigger.ref?.path);
  }

  // -------------------------------------------------------------------------
  // Airflow DAGs
  // -------------------------------------------------------------------------

  buildDag(dag: AirflowDag, file: ParsedFile, ep: EntryPoint | null): BuiltFlow {
    const sg = new StepGraph();
    const walker = new FlowWalker(this.provider, this.graph, sg, { side: 'other' });
    const fileNode = this.graph.nodeFor(null, file.path);
    const comp = this.graph.componentOf(file.path);
    const dagRef = this.ref(file.path, dag.line ?? ep?.ref.startLine, dag.line ?? ep?.ref.startLine);
    const etl = dag.tasks.some((t) => /extract|transform|load|ingest/i.test(t.id));
    const trigger = sg.primary({
      title: `Scheduler starts the ${dag.dagId} DAG${dag.schedule ? ` (${dag.schedule})` : ''}`,
      description: `Airflow DAG \`${dag.dagId}\` defined in ${file.path}${dag.line ? `:${dag.line}` : ''}. Airflow runs each task once its upstream tasks have succeeded; tasks without a dependency between them may run in parallel.`,
      kind: 'trigger',
      nodeId: ep ? this.triggerNode(ep) : fileNode,
      componentId: comp,
      ref: dagRef,
      concepts: cleanConcepts(['workflow-orchestration', etl ? 'etl-pipelines' : null]),
      evidence: { status: 'source-confirmed', method: 'deterministic', refs: [dagRef], rationale: 'DAG definition found in source.' },
    });
    const ids = dag.tasks.map((t) => t.id);
    for (const d of dag.deps) for (const x of [d.from, d.to]) if (!ids.includes(x)) ids.push(x);
    if (!ids.length && dag.handlerSymbolId && this.provider.scope(dag.handlerSymbolId)) {
      // TaskFlow DAG whose tasks were not extracted: walk the @dag function itself
      walker.walk({ scopeId: dag.handlerSymbolId, frameStepId: trigger.id });
    } else if (!ids.length) sg.gap(`DAG ${dag.dagId}: no tasks were extracted from the definition.`);
    const { order, cyclic } = topoOrder(ids, dag.deps);
    if (cyclic.length) sg.gap(`DAG ${dag.dagId}: dependency cycle or unresolved ordering among ${cyclic.join(', ')}.`);
    const stepOf = new Map<string, string>();
    const owner = `mod:${file.path}`;
    for (const id of order) {
      const task = dag.tasks.find((t) => t.id === id);
      const fanout = dag.deps.filter((d) => d.from === id).map((d) => d.to);
      const isBranch = /branch|shortcircuit/i.test(task?.operator ?? '');
      let scopeId: string | null = null;
      let inferred = false;
      if (task?.callableSymbolId && this.provider.scope(task.callableSymbolId)) scopeId = task.callableSymbolId;
      else if (task?.callable) {
        const r = this.provider.resolveCall(owner, file, task.callable, null);
        if (r.target) {
          scopeId = r.target;
          inferred = r.resolution === 'inferred';
        }
      }
      const scope = scopeId ? this.provider.scope(scopeId) : null;
      const taskRef = this.ref(file.path, task?.line ?? dag.line, task?.line ?? dag.line);
      let description = task
        ? `Airflow task \`${id}\`${task.operator ? ` (${task.operator})` : ''}${task.callable ? ` runs \`${task.callable}\`` : ''}.`
        : `Task \`${id}\` is referenced in the dependencies but its definition was not found.`;
      if (fanout.length > 1) description += ` Afterwards ${fanout.length} tasks can run in parallel: ${fanout.map((f) => `\`${f}\``).join(', ')}.`;
      if (isBranch) description += ' This is a branching operator: at run time it chooses which downstream task(s) run.';
      if (task?.callable && !scope) {
        description += ' The callable could not be resolved to project code.';
        sg.gap(`DAG ${dag.dagId}: callable ${code(task.callable)} of task \`${id}\` could not be resolved.`);
      }
      const step = sg.add({
        title: sentenceFromIdentifier(id),
        description,
        kind: isBranch ? 'decision' : 'call',
        nodeId: scope ? this.graph.nodeFor(scope.symbol?.id ?? null, scope.path) : fileNode,
        componentId: scope ? this.graph.componentOf(scope.path) : comp,
        ref: taskRef,
        concepts: cleanConcepts(['workflow-orchestration']),
        evidence: task
          ? { status: 'source-confirmed', method: 'deterministic', refs: [taskRef, ...(scope ? [this.ref(scope.path, scope.startLine, scope.endLine)] : [])] }
          : { status: 'unknown', method: 'deterministic', refs: [dagRef], rationale: 'Task referenced but not defined in the parsed facts.' },
      });
      stepOf.set(id, step.id);
      if (scope) walker.walk({ scopeId: scope.id, frameStepId: step.id, asSubsteps: true, inferred });
    }
    const roots = order.filter((id) => !dag.deps.some((d) => d.to === id));
    for (const r of roots) sg.link(trigger.id, stepOf.get(r)!, roots.length > 1 ? 'branch' : 'normal', roots.length > 1 ? 'runs in parallel' : undefined);
    for (const d of dag.deps) {
      const from = stepOf.get(d.from);
      const to = stepOf.get(d.to);
      if (!from || !to) continue;
      const fromTask = dag.tasks.find((t) => t.id === d.from);
      const isBranch = /branch|shortcircuit/i.test(fromTask?.operator ?? '');
      const fanout = dag.deps.filter((x) => x.from === d.from).length;
      if (isBranch) sg.link(from, to, 'branch', `${fromTask?.operator ?? 'branch'} selects \`${d.to}\``);
      else sg.link(from, to, fanout > 1 ? 'branch' : 'normal', fanout > 1 ? 'runs in parallel' : undefined);
    }
    const leaves = order.filter((id) => !dag.deps.some((d) => d.from === id)).map((id) => stepOf.get(id)!);
    if (leaves.length) sg.tails = leaves.map((id) => ({ id, kind: 'normal' as const }));
    const baseId = ep ? this.idFor(ep) : this.reserveId(`flow:dag-${flowSlug(dag.dagId)}`, file.path);
    return assembleFlow(
      {
        id: baseId,
        name: `Run the ${humanize(dag.dagId)} pipeline`,
        technicalName: `Airflow DAG ${dag.dagId}`,
        category: 'pipeline',
        trigger: { kind: 'job', description: `Airflow scheduler starts DAG ${dag.dagId}${dag.schedule ? ` (${dag.schedule})` : ''}`, ref: dagRef },
        entryPointId: ep?.id ?? null,
        actors: ['Scheduler (Airflow)'],
        preconditions: dag.schedule ? [`Schedule: ${dag.schedule}`] : [],
        refs: [],
        rationale: 'Built from the DAG definition: tasks in dependency order (topological sort); each task expands into the code of its callable as substeps.',
        inferred: walker.usedInference,
      },
      sg,
      this.graph,
      order.length ? [trigger.id, ...order.map((id) => stepOf.get(id)!)] : undefined,
    );
  }

  // -------------------------------------------------------------------------
  // LangGraph graphs
  // -------------------------------------------------------------------------

  buildGraph(graph: LangGraphGraph, file: ParsedFile): BuiltFlow {
    const sg = new StepGraph();
    const walker = new FlowWalker(this.provider, this.graph, sg, { side: 'other' });
    const fileNode = this.graph.nodeFor(null, file.path);
    const comp = this.graph.componentOf(file.path);
    const gRef = this.ref(file.path, graph.line, graph.line);
    const epHere = this.input.entryPoints.find((e) => e.ref.path === file.path && e.flowId === null);
    const trigger = sg.primary({
      title: `Invoke the ${humanize(graph.name)} graph`,
      description: `LangGraph state graph \`${graph.name}\` (${file.path}${graph.line ? `:${graph.line}` : ''}) runs node by node; each node reads the shared state and returns updates, and edges decide which node runs next.`,
      kind: 'trigger',
      nodeId: fileNode,
      componentId: comp,
      ref: gRef,
      concepts: cleanConcepts(['agent-orchestration-graphs', 'ai-agents', 'graphs-and-graph-theory']),
      evidence: { status: 'source-confirmed', method: 'deterministic', refs: [gRef], rationale: 'Graph definition found in source.' },
    });
    const owner = `mod:${file.path}`;
    const resolveName = (sym: string | null, text: string | null) => {
      if (sym && this.provider.scope(sym)) return { scope: this.provider.scope(sym)!, inferred: false };
      if (!text) return null;
      const r = this.provider.resolveCall(owner, file, text, null);
      return r.target ? { scope: this.provider.scope(r.target)!, inferred: r.resolution === 'inferred' } : null;
    };
    const stepOf = new Map<string, string>();
    let endStepId: string | null = null;
    const endStep = () => {
      if (!endStepId) {
        endStepId = sg.add({
          title: 'Finish and return the final state',
          description: `The graph reaches END and returns the accumulated state to the caller.`,
          kind: 'return',
          nodeId: fileNode,
          componentId: comp,
          ref: gRef,
          concepts: [],
          evidence: { status: 'source-confirmed', method: 'deterministic', refs: [gRef] },
        }).id;
      }
      return endStepId;
    };
    for (const n of graph.nodes) {
      if (START_NAMES.has(n.name) || END_NAMES.has(n.name)) continue;
      const res = resolveName(n.handlerSymbolId, n.handler ?? n.name);
      const nRef = this.ref(file.path, n.line ?? graph.line, n.line ?? graph.line);
      if (!res) sg.gap(`Graph ${graph.name}: the function behind node \`${n.name}\` could not be resolved.`);
      const step = sg.add({
        title: sentenceFromIdentifier(n.handler?.split('.').pop() ?? n.name),
        description: `Graph node \`${n.name}\`${n.handler ? ` runs \`${n.handler}\`` : ''}${res ? ` (${res.scope.path}:${res.scope.startLine})` : ''}.`,
        kind: 'call',
        nodeId: res ? this.graph.nodeFor(res.scope.symbol?.id ?? null, res.scope.path) : fileNode,
        componentId: res ? this.graph.componentOf(res.scope.path) : comp,
        ref: nRef,
        concepts: cleanConcepts(['agent-orchestration-graphs']),
        evidence: res?.inferred
          ? { status: 'inferred', method: 'heuristic', refs: [nRef], rationale: 'Node function matched by name.' }
          : { status: 'source-confirmed', method: 'deterministic', refs: [nRef] },
      });
      stepOf.set(n.name, step.id);
      if (res) walker.walk({ scopeId: res.scope.id, frameStepId: step.id, asSubsteps: true, inferred: res.inferred });
    }
    // BFS order from the entry node, used for display order and loop detection
    const order: string[] = [];
    const queue = graph.entry ? [graph.entry] : [];
    while (queue.length) {
      const n = queue.shift()!;
      if (order.includes(n) || !stepOf.has(n)) continue;
      order.push(n);
      for (const e of graph.edges) if (e.from === n) queue.push(e.to);
    }
    for (const n of stepOf.keys()) if (!order.includes(n)) order.push(n);
    const pos = (n: string) => order.indexOf(n);
    const targetOf = (name: string) => (END_NAMES.has(name) ? endStep() : (stepOf.get(name) ?? null));
    const conditionalEntry = graph.edges.some((e) => START_NAMES.has(e.from) && e.router);
    if (graph.entry && stepOf.has(graph.entry)) sg.link(trigger.id, stepOf.get(graph.entry)!, 'normal');
    else if (!conditionalEntry) sg.gap(`Graph ${graph.name}: entry node not found.`);

    const decisionOrder: string[] = [];
    const groups = new Map<string, typeof graph.edges>();
    for (const e of graph.edges) {
      if (e.router) {
        const k = `${e.from}\u0001${e.router}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k)!.push(e);
        continue;
      }
      if (START_NAMES.has(e.from)) continue;
      const from = stepOf.get(e.from);
      const to = targetOf(e.to);
      if (!from || !to) {
        sg.gap(`Graph ${graph.name}: edge ${e.from} -> ${e.to} refers to an unknown node.`);
        continue;
      }
      const backward = !END_NAMES.has(e.to) && pos(e.to) <= pos(e.from);
      sg.link(from, to, backward ? 'loop' : 'normal', backward ? `back to ${e.to}` : undefined);
    }
    for (const edges of groups.values()) {
      const first = edges[0];
      const from = START_NAMES.has(first.from) ? trigger.id : stepOf.get(first.from);
      if (!from) continue;
      const known = edges.filter((e) => e.to !== '');
      const router = resolveName(first.routerSymbolId, first.router);
      const rRef = this.ref(file.path, first.line ?? graph.line, first.line ?? graph.line);
      const decision = sg.add({
        title: `Route: \`${first.router}\` chooses the next step`,
        description: `${START_NAMES.has(first.from) ? 'At the start' : `After \`${first.from}\``}, the router \`${first.router}\` inspects the state and ${known.length ? `returns one of: ${known.map((e) => `"${e.label ?? e.to}" -> ${e.to}`).join(', ')}` : 'returns the next node name; the possible targets are not listed in the graph definition'}. Which path is taken depends on runtime state.`,
        kind: 'decision',
        nodeId: router ? this.graph.nodeFor(router.scope.symbol?.id ?? null, router.scope.path) : fileNode,
        componentId: router ? this.graph.componentOf(router.scope.path) : comp,
        ref: rRef,
        concepts: cleanConcepts(['agent-orchestration-graphs']),
        evidence: { status: 'source-confirmed', method: 'deterministic', refs: [rRef], rationale: 'Conditional edge declared in the graph definition.' },
      });
      decisionOrder.push(decision.id);
      sg.link(from, decision.id, 'normal');
      if (router) walker.walk({ scopeId: router.scope.id, frameStepId: decision.id, asSubsteps: true, inferred: router.inferred });
      if (!known.length) sg.gap(`Graph ${graph.name}: router \`${first.router}\` has no path map, so its targets are only known at runtime.`);
      for (const e of known) {
        const to = targetOf(e.to);
        if (!to) {
          sg.gap(`Graph ${graph.name}: router target ${e.to} is not a known node.`);
          continue;
        }
        const backward = !END_NAMES.has(e.to) && pos(e.to) <= pos(e.from);
        sg.link(decision.id, to, backward ? 'loop' : 'branch', `${first.router} -> "${e.label ?? e.to}"`);
      }
    }
    const primary = [trigger.id, ...order.map((n) => stepOf.get(n)!), ...decisionOrder, ...(endStepId ? [endStepId] : [])];
    sg.tails = endStepId ? [{ id: endStepId, kind: 'normal' }] : [];
    this.coveredGraphs.add(`${file.path}#${graph.name}`);
    return assembleFlow(
      {
        id: this.reserveId(`flow:graph-${flowSlug(graph.name)}`, file.path),
        name: `Run the ${humanize(graph.name)} agent graph`,
        technicalName: `LangGraph ${graph.name}`,
        category: 'pipeline',
        trigger: { kind: epHere?.kind ?? 'library-export', description: `Code invokes the compiled ${graph.name} graph`, ref: gRef },
        entryPointId: null,
        actors: [],
        preconditions: [],
        refs: [],
        rationale: 'Built from the LangGraph definition: one step per graph node, conditional edges shown as decisions labelled by the router; loops back to earlier nodes are marked as loops.',
        inferred: walker.usedInference,
      },
      sg,
      this.graph,
      primary,
    );
  }

  // -------------------------------------------------------------------------
  // Everything
  // -------------------------------------------------------------------------

  /**
   * Flows that share a name are told apart by where they live (CONF-10): UI flows by component,
   * element, file and finally line; other flows by their technical name. Qualifiers are stable
   * across revisions unless the code moves.
   */
  private disambiguate(flows: Flow[]): void {
    const groups = new Map<string, Flow[]>();
    for (const f of flows) {
      if (!groups.has(f.name)) groups.set(f.name, []);
      groups.get(f.name)!.push(f);
    }
    for (const [name, group] of groups) {
      if (group.length < 2) continue;
      const options = group.map((f) => (f.category === 'user-action' ? (this.qualifiers.get(f.id) ?? []) : [f.technicalName, f.trigger.ref?.path ?? '', f.id]).filter(Boolean));
      let level = 0;
      const maxLevel = Math.max(...options.map((o) => o.length));
      while (level < maxLevel) {
        const names = group.map((_, i) => options[i].slice(0, level + 1).join(', '));
        if (new Set(names).size === group.length) break;
        level++;
      }
      group.forEach((f, i) => {
        const q = options[i].slice(0, level + 1).join(', ');
        f.name = q ? `${name} (${q})` : name;
      });
    }
  }

  buildAll(): { flows: Flow[]; entryPoints: EntryPoint[] } {
    const order: EntryPointKind[] = ['http-route', 'event-consumer', 'job', 'cli', 'main', 'script', 'notebook', 'ui-event'];
    const eps = [...this.input.entryPoints].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.id.localeCompare(b.id));
    const flows: Flow[] = [];
    const flowByEp = new Map<string, string>();
    for (const ep of eps) {
      if (!ep.significant || !FLOW_KINDS.has(ep.kind)) continue;
      const o = this.outcome(ep);
      if (o.ok) {
        flows.push(o.built.flow);
        flowByEp.set(ep.id, o.built.flow.id);
      }
    }
    // pipelines/graphs not covered by an entry point
    for (const file of this.provider.allFiles()) {
      for (const dag of readAirflow(file)) {
        if (this.usedDags.has(`${file.path}#${dag.dagId}`)) continue;
        this.usedDags.add(`${file.path}#${dag.dagId}`);
        flows.push(this.buildDag(dag, file, null).flow);
      }
      for (const graph of readLangGraph(file)) {
        if (this.coveredGraphs.has(`${file.path}#${graph.name}`)) continue;
        flows.push(this.buildGraph(graph, file).flow);
      }
    }
    const entryPoints = this.input.entryPoints.map((ep) => {
      if (!ep.significant) return { ...ep };
      const flowId = flowByEp.get(ep.id) ?? null;
      if (flowId) return { ...ep, flowId, unmappedReason: null };
      const o = this.memo.get(ep.id);
      const reason = o && !o.ok ? o.reason : FLOW_KINDS.has(ep.kind) ? 'Flow could not be built' : `Flows are not built for ${ep.kind} entry points`;
      this.issue('info', 'flow-unmapped', `No flow for ${ep.name}: ${reason}`, ep.ref.path);
      return { ...ep, flowId: null, unmappedReason: reason };
    });
    this.disambiguate(flows);
    // keep output deterministic: flows sorted by category then name
    const catOrder: Flow['category'][] = ['user-action', 'api', 'event', 'job', 'pipeline', 'cli', 'startup', 'test', 'other'];
    flows.sort((a, b) => catOrder.indexOf(a.category) - catOrder.indexOf(b.category) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { flows, entryPoints };
  }
}

/** "User clicks \"Retry\"" - trigger sentence for a control with a visible label */
function labelTrigger(event: string, label: string): string {
  const ev = event.replace(/^on/i, '').toLowerCase();
  const verb: Record<string, string> = { click: 'clicks', dblclick: 'double-clicks', change: 'changes', input: 'types into', keydown: 'presses a key in', keyup: 'presses a key in', submit: 'submits' };
  return `User ${verb[ev] ?? `triggers "${ev}" on`} "${label}"`;
}

/** "Click \"Retry\"", "Change \"Search flows\"" - name of a labelled control's action */
function labelAction(ev: string, label: string): string {
  const verb: Record<string, string> = { click: 'Click', dblclick: 'Double-click', change: 'Change', input: 'Type into', keydown: 'Press a key in', keyup: 'Press a key in' };
  return `${verb[ev] ?? capitalize(ev || 'Use')} "${label}"`;
}
