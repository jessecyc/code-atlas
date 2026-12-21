/**
 * FlowFactory: builds one flow per significant entry point (memoized, so UI flows can splice the backend route
 * flows they call), plus standalone flows for Airflow DAGs and LangGraph graphs that no entry point covers.
 *
 * A flow holds the same code twice: `steps` is the drawing, limited in size, and `outline` is the plain list of
 * "What it can do", read from a trace without a limit (trace.ts).
 */
import type {
  AnalysisIssue,
  ArchEdge,
  ArchNode,
  EntryPoint,
  EntryPointKind,
  FactRef,
  Flow,
  ParsedFile,
  ParsedMessaging,
  ParsedRoute,
  SourceRef,
  SymbolInfo,
} from '@codeatlas/shared';
import { isPageOpening } from '../build/entrypoints.js';
import { resourceForMessaging } from '../resources.js';
import { AddressNames } from './address-names.js';
import { assembleFlow, type BuiltFlow } from './assemble.js';
import { cleanConcepts, isBuiltinRoot } from './classify.js';
import { effectSentence, reachOf, type Reach } from './effects.js';
import { ParsedFactProvider } from './facts-parsed.js';
import { GraphContext } from './graph-context.js';
import { Handlers, NO_STEPS, type HandlerStart } from './handlers.js';
import { NotebookRefs } from './notebook-refs.js';
import { outlineOf } from './outline.js';
import { END_NAMES, START_NAMES, readAirflow, readLangGraph, topoOrder, type AirflowDag, type LangGraphGraph } from './pipelines.js';
import { RouteTable, addressOf } from './route-table.js';
import { StepGraph, type StepInit } from './step-graph.js';
import { capitalize, code, flowSlug, isIdentifierName, sentenceFromIdentifier, splitWords, uiTriggerSentence } from './text.js';
import { Tracer, type TraceNode } from './trace.js';
import { MAX_DEPTH, MAX_STEPS, type CallEvent, type HttpEvent, type SpliceGraph } from './types.js';
import { FlowWalker, type ConsumerInfo, type HttpMatch } from './walker.js';
import { wayOf, type Way } from './way.js';

export interface FactoryInput {
  revisionId: string;
  parsed: ParsedFile[];
  symbols: Map<string, SymbolInfo>;
  nodes: ArchNode[];
  edges: ArchEdge[];
  entryPoints: EntryPoint[];
  componentOfFile: Map<string, string>;
  /** the part of the project (A1) a file belongs to */
  unitOfFile?: ReadonlyMap<string, string>;
  /** text of the files that were read */
  texts?: ReadonlyMap<string, string>;
}

type Outcome = { ok: true; built: BuiltFlow; spliceLabel: string } | { ok: false; reason: string };

/** Entry point kinds for which flows are built. */
export const FLOW_KINDS = new Set<EntryPointKind>(['http-route', 'ui-event', 'cli', 'main', 'script', 'job', 'event-consumer', 'notebook']);

/** the drawing of what runs before a handler stays small: it is not what the address is for */
const MIDDLEWARE_STEPS = 8;
/** frameworks that send what the handler returns */
const RETURNS_ANSWER = new Set(['fastapi', 'flask', 'fastify', 'django', 'aiohttp', 'starlette', 'nest', 'hono']);
const ONLY_ON_SCREEN = 'It only changes what is on screen.';

export class FlowFactory {
  readonly provider: ParsedFactProvider;
  readonly graph: GraphContext;
  readonly issues: AnalysisIssue[] = [];
  private readonly memo = new Map<string, Outcome>();
  private readonly building = new Set<string>();
  private readonly flowIds = new Map<string, string>();
  private readonly usedIds = new Set<string>();
  private readonly handlers: Handlers;
  private readonly names: AddressNames;
  private readonly tracer: Tracer;
  private readonly routes: RouteTable;
  private readonly notebooks: NotebookRefs;
  private readonly consumerEps: { ep: EntryPoint; fact: ParsedMessaging }[] = [];
  private readonly usedDags = new Set<string>();
  private readonly coveredGraphs = new Set<string>();
  private issueSeq = 0;

  constructor(private readonly input: FactoryInput) {
    this.provider = new ParsedFactProvider(input.revisionId, input.parsed, input.symbols, input.texts);
    this.graph = new GraphContext(input.nodes, input.edges, input.componentOfFile, (id) => this.provider.symbol(id)?.path);
    const serverOf = (path: string) => input.unitOfFile?.get(path) ?? path.split('/')[0];
    this.handlers = new Handlers(this.provider);
    this.tracer = new Tracer(this.provider);
    this.notebooks = new NotebookRefs(input.texts ?? new Map());
    this.routes = new RouteTable(input.entryPoints, serverOf);
    this.names = new AddressNames(this.provider, this.handlers, input.entryPoints, serverOf);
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

  private triggerNode(ep: EntryPoint): string {
    if (this.graph.has(ep.nodeId) && !ep.nodeId.startsWith('sym:')) return ep.nodeId;
    return this.graph.nodeFor(null, ep.ref.path);
  }

  private walker(sg: StepGraph, side: 'server' | 'client' | 'other', selfEpId?: string, maxSteps = MAX_STEPS): FlowWalker {
    return new FlowWalker(this.provider, this.graph, sg, {
      side,
      maxSteps,
      hooks: {
        matchHttp: (ev, scope) => this.matchHttp(ev, scope.path, selfEpId),
        consumersOf: (channel, via) => this.consumersOf(channel, via),
      },
    });
  }

  // -------------------------------------------------------------------------
  // Stitching and async hand-off hooks
  // -------------------------------------------------------------------------

  private matchHttp(ev: HttpEvent, fromPath: string, selfEpId?: string): HttpMatch | null {
    const [best] = this.routes.answering(ev, fromPath);
    if (!best) return null;
    const label = addressOf(best.ep);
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
      gaps: out.built.flow.gapDetails ?? [],
      routeLabel: out.spliceLabel,
      flowName: out.built.flow.name,
    };
    return { graph: splice, label, score: best.score };
  }

  // -------------------------------------------------------------------------
  // The plain list and the facts beside the drawing
  // -------------------------------------------------------------------------

  private traceOf(start: HandlerStart, fromLine?: number): TraceNode[] {
    const root = this.tracer.trace({ scopeId: start.scope.id, window: start.window, fromLine });
    return root ? [root] : [];
  }

  private reach(roots: TraceNode[], way: Way): Reach {
    return reachOf(roots, { answering: (ev, path) => this.routes.answering(ev, path), way });
  }

  /** Adds the plain list, and the sentence made from what the code was found to do. */
  private describe(built: BuiltFlow, at: SourceRef, startText: string, roots: TraceNode[], way: Way, returnsAnswer = false): void {
    const ref = { path: at.path, line: at.startLine ?? 1 };
    const outline = outlineOf(this.provider, { text: startText, ref }, roots, {
      answeredBy: (ev, path) => {
        const [match] = this.routes.answering(ev, path);
        return match ? addressOf(match.ep) : null;
      },
      returnsAnswer,
      way,
    });
    const place = (r: FactRef | null) => r && this.notebooks.place(r);
    built.flow.outline = { ...outline, steps: outline.steps.map((s) => ({ ...s, ref: place(s.ref), canGoWrong: s.canGoWrong.map((o) => ({ ...o, ref: place(o.ref) })) })) };
    built.flow.purpose = effectSentence(this.reach(roots, way).effects) ?? built.flow.purpose;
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
        return { ok: false, reason: NO_STEPS };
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

  private rationaleFor(start: string, h?: HandlerStart, walker?: FlowWalker): string {
    const files = walker ? [...walker.unstructured] : [];
    const structure = files.length
      ? ` In ${files.slice(0, 3).map((f) => `\`${f}\``).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''} only early exits are shown as branches; steps inside other branches appear as if they always ran.`
      : '';
    return `Found by following the calls in the code from ${start}, at most ${MAX_DEPTH} calls deep and ${MAX_STEPS} steps long.${h?.inferred ? ` The code behind it was matched by its name${h.rationale ? `: ${h.rationale}` : ''}.` : ''}${structure}`;
  }

  // --- HTTP routes -------------------------------------------------------------

  private buildRoute(ep: EntryPoint): Outcome {
    const route = this.handlers.route(ep);
    const label = `${(ep.method ?? route?.method ?? 'ANY').toUpperCase()} ${ep.route ?? route?.path ?? ep.name}`;
    const h = this.handlers.startOf(ep);
    if (typeof h === 'string') return { ok: false, reason: h };
    const { scope, window: body } = h;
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
    const preconditions = this.runMiddleware(sg, ep);
    if (!body && route && this.sharesHandler(route, ep.ref.path)) {
      sg.gap(
        'shared-handler',
        `${label} is answered by a function that answers several addresses, so the picture shows the whole function (${scope.path}:${scope.startLine}-${scope.endLine}), including what it does for the other addresses.`,
        this.ref(scope.path, scope.startLine, scope.endLine),
      );
    }
    walker.walk({ scopeId: scope.id, frameStepId: trigger.id, inferred: h.inferred, window: body });
    if (!sg.steps.some((s) => !s.isSubstep && (s.kind === 'return' || s.kind === 'render'))) {
      const endLine = body ? body.endLine : scope.endLine;
      const endRef = this.ref(scope.path, endLine, endLine, scope.qualifiedName);
      sg.primary({
        title: 'Return the response',
        description: `\`${scope.qualifiedName}\` does not say what it answers; the framework sends what it returns.`,
        kind: 'return',
        nodeId: this.graph.nodeFor(scope.symbol?.id ?? null, scope.path),
        componentId: this.graph.componentOf(scope.path),
        ref: endRef,
        concepts: cleanConcepts(['http']),
        evidence: { status: 'inferred', method: 'heuristic', refs: [endRef], rationale: 'Assumed end of the request handler; no response call found.' },
      });
    }
    const built = assembleFlow(
      {
        id: this.idFor(ep),
        name: this.names.nameOf(ep)?.label ?? label,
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
    const checks = this.handlers.middleware(ep).flatMap((m) => (m.scope && !m.shared ? this.traceOf({ scope: m.scope, inferred: false }) : []));
    const all = [...checks, ...this.traceOf(h)];
    this.describe(built, ep.ref, label, all, wayOf(this.provider, all, ep.kind), RETURNS_ANSWER.has(framework));
    this.noteTruncation(walker, built.flow);
    return { ok: true, built, spliceLabel: label };
  }

  /** true when other routes of the file are dispatched by the same handler (node:http style) */
  private sharesHandler(route: ParsedRoute, path: string): boolean {
    if (route.framework !== 'http') return false;
    return (this.provider.file(path)?.routes ?? []).some(
      (r) => r !== route && r.framework === 'http' && (route.handlerSymbolId ? r.handlerSymbolId === route.handlerSymbolId : r.handlerText === route.handlerText),
    );
  }

  /** What runs before the handler. A check every request passes is a fact about the server, not a step of this address. */
  private runMiddleware(sg: StepGraph, ep: EntryPoint): string[] {
    return this.handlers.middleware(ep).map((m) => {
      if (m.shared) return `Every request first passes ${code(m.expr)}`;
      this.emitMiddleware(sg, ep, m.expr, m.scope);
      return `Request passes the ${code(m.expr)} middleware`;
    });
  }

  private emitMiddleware(sg: StepGraph, ep: EntryPoint, expr: string, scope: HandlerStart['scope'] | null): void {
    const line = ep.ref.startLine ?? 0;
    const inline = scope !== null && !isIdentifierName(scope.name);
    const name = inline ? expr : middlewareName(expr);
    const words = inline ? [] : splitWords(name);
    // authentication is claimed from the middleware's name only when the name says so (ROB-1):
    // "requireAuth", "authenticate", "passport.authenticate", "verifyToken" - not "requireJson" or "session()"
    const isAuth =
      words.some((w) => /^(auth|authenticate|authenticated|authentication|login|jwt|passport)$/.test(w)) ||
      (/^(require|ensure|verify|check)$/.test(words[0] ?? '') && /^(user|login|logged|token|auth|session)$/.test(words[1] ?? ''));
    const isValid = /valid|schema|sanitiz/i.test(name);
    const title = inline
      ? 'Run the route middleware (inline function)'
      : isValid
        ? `Validate the request (${name} middleware)`
        : isAuth
          ? `Check authentication (${name} middleware)`
          : `Run the ${name} middleware`;
    const concepts = cleanConcepts(['middleware', isValid ? 'input-validation' : null, isAuth ? 'authentication' : null]);
    const site = this.ref(ep.ref.path, line, line);
    if (scope) {
      const step = sg.primary({
        title,
        description: `Middleware ${code(expr)} runs before the handler (registered at ${ep.ref.path}:${line}); defined in \`${scope.qualifiedName}\` (${scope.path}:${scope.startLine}).`,
        kind: isValid ? 'validate' : 'call',
        nodeId: this.graph.nodeFor(scope.symbol?.id ?? null, scope.path),
        componentId: this.graph.componentOf(scope.path),
        ref: this.ref(scope.path, scope.startLine, scope.endLine, scope.qualifiedName),
        concepts,
        evidence: { status: 'source-confirmed', method: 'deterministic', refs: [site, this.ref(scope.path, scope.startLine, scope.endLine)] },
      });
      this.walker(sg, 'server', ep.id, MIDDLEWARE_STEPS).walk({ scopeId: scope.id, frameStepId: step.id });
      return;
    }
    const root = name.split('.')[0];
    const library = !!root && (this.provider.isExternalRoot(ep.ref.path, root) || isBuiltinRoot(root));
    sg.primary({
      title,
      description: library
        ? `Middleware ${code(expr)} from a library runs first. The code of the library is not part of this project.`
        : `Middleware ${code(expr)} runs first. Its code could not be found in this project.`,
      kind: library ? (isValid ? 'validate' : 'call') : 'unresolved',
      nodeId: this.triggerNode(ep),
      componentId: this.graph.componentOf(ep.ref.path),
      ref: site,
      concepts,
      evidence: library
        ? { status: 'source-confirmed', method: 'deterministic', refs: [site], rationale: 'Middleware registration found; implementation is external.' }
        : { status: 'unknown', method: 'deterministic', refs: [site], rationale: 'Middleware definition not resolved.' },
    });
    if (!library) sg.gap('missing-definition', `Middleware ${code(expr)} on ${ep.name} (${ep.ref.path}:${line}) could not be resolved.`, site);
  }

  // --- UI events -----------------------------------------------------------------

  private buildUi(ep: EntryPoint): Outcome {
    const uh = this.handlers.control(ep);
    const h = this.handlers.startOf(ep);
    if (typeof h === 'string') return { ok: false, reason: h };
    const { scope } = h;
    const roots = this.traceOf(h);
    const way = wayOf(this.provider, roots, ep.kind, { isDelegated: this.handlers.isDelegated(ep) });
    const reach = this.reach(roots, way);
    if (!reach.effects.length && !reach.asks.length && !reach.notFollowed.length) return { ok: false, reason: ONLY_ON_SCREEN };
    const event = uh?.event ?? ep.name.split(/\s+/)[0] ?? 'event';
    const element = uh?.element ?? null;
    const sg = new StepGraph();
    const walker = this.walker(sg, 'client', ep.id);
    const jsx = /\.(jsx|tsx)$/.test(ep.ref.path);
    const triggerText = uh?.label ? labelTrigger(event, uh.label) : uiTriggerSentence(event, element);
    const trigger = this.triggerStep(sg, ep, {
      title: triggerText,
      description: `A "${event}" listener${element ? ` on \`${element}\`` : ''} registered at ${ep.ref.path}:${ep.ref.startLine ?? '?'} runs \`${scope.qualifiedName}\`.`,
      concepts: cleanConcepts(['dom-and-events', jsx ? 'react-components' : null]),
    });
    walker.walk({ scopeId: scope.id, frameStepId: trigger.id, inferred: h.inferred, window: h.window });
    const stitched = sg.steps.some((s) => s.kind === 'request') && sg.steps.some((s) => s.title.startsWith('Server receives'));
    const fileBase = ep.ref.path.split('/').pop() ?? ep.ref.path;
    const built = assembleFlow(
      {
        id: this.idFor(ep),
        name: uh && isPageOpening(uh) ? `When the page opens (${fileBase})` : controlName(uh, fileBase),
        technicalName: `${event} on ${element ?? uh?.handlerText ?? ep.name}${uh?.componentName ? ` in ${uh.componentName}` : ` in ${fileBase}`}`,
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
    this.describe(built, ep.ref, built.flow.name, roots, way);
    this.noteTruncation(walker, built.flow);
    return { ok: true, built, spliceLabel: built.flow.technicalName };
  }

  // --- CLI / main / notebook -------------------------------------------------------

  private buildCli(ep: EntryPoint): Outcome {
    const cmd = this.handlers.command(ep);
    const h = this.handlers.startOf(ep);
    if (typeof h === 'string') return { ok: false, reason: h };
    const name = cmd?.name ?? ep.name;
    return this.simpleFlow(ep, h, {
      side: 'other',
      triggerTitle: `Operator runs \`${ep.name}\``,
      triggerDescription: `Command \`${name}\` (${cmd?.framework ?? 'command line'}) is registered at ${ep.ref.path}:${ep.ref.startLine ?? '?'}.`,
      concepts: ['cli-applications'],
      name: ep.name,
      technicalName: `cli: ${name}`,
      category: 'cli',
      actors: ['Operator (command line)'],
      preconditions: [],
    });
  }

  private buildMain(ep: EntryPoint): Outcome {
    const h = this.handlers.startOf(ep);
    if (typeof h === 'string') return { ok: false, reason: h };
    const base = ep.ref.path.split('/').pop() ?? ep.ref.path;
    return this.simpleFlow(ep, h, {
      side: 'server',
      triggerTitle: `Start ${base}`,
      triggerDescription: `\`${ep.ref.path}\` is run as a program (${ep.kind === 'script' ? 'script' : 'main module'}).`,
      concepts: [],
      name: ep.name,
      technicalName: `${ep.kind}: ${ep.ref.path}`,
      category: 'startup',
      actors: ['Operator / process manager'],
      preconditions: [],
    });
  }

  private buildNotebook(ep: EntryPoint): Outcome {
    const h = this.handlers.startOf(ep);
    if (typeof h === 'string') return { ok: false, reason: h };
    const base = ep.ref.path.split('/').pop() ?? ep.ref.path;
    return this.simpleFlow(ep, h, {
      side: 'other',
      triggerTitle: `Run the notebook ${base} top to bottom`,
      triggerDescription: `Notebook \`${ep.ref.path}\`; cells are assumed to run in order (execution order is not recorded in source).`,
      concepts: [],
      name: base,
      technicalName: `notebook: ${ep.ref.path}`,
      category: 'pipeline',
      actors: ['Analyst (notebook user)'],
      preconditions: ['A Python kernel with the notebook dependencies'],
    });
  }

  // --- jobs ------------------------------------------------------------------------

  private buildJob(ep: EntryPoint): Outcome {
    const file = this.provider.file(ep.ref.path);
    const dag = this.handlers.dag(ep);
    if (file && dag) {
      this.usedDags.add(`${file.path}#${dag.dagId}`);
      const built = this.buildDag(dag, file, ep);
      const trace = this.tracer.traceCalls(`mod:${file.path}`, this.handlers.tasksOf(dag, file.path));
      const roots = trace ? [trace] : [];
      this.describe(built, ep.ref, ep.name, roots, wayOf(this.provider, roots, ep.kind));
      return { ok: true, built, spliceLabel: dag.dagId };
    }
    const job = this.handlers.job(ep);
    const h = this.handlers.startOf(ep);
    if (typeof h === 'string') return { ok: false, reason: h };
    const name = job?.name ?? ep.name;
    return this.simpleFlow(ep, h, {
      side: 'other',
      triggerTitle: `Scheduler runs ${code(name)}${job?.schedule ? ` (${job.schedule})` : ''}`,
      triggerDescription: `Job \`${name}\` (${job?.framework ?? 'scheduler'})${job?.schedule ? ` scheduled as \`${job.schedule}\`` : ''} is registered at ${ep.ref.path}:${ep.ref.startLine ?? '?'}.`,
      concepts: ['workflow-orchestration'],
      name: job?.schedule ? `${name} (${job.schedule})` : name,
      technicalName: `job: ${name}${job?.schedule ? ` (${job.schedule})` : ''}`,
      category: 'job',
      actors: ['Scheduler'],
      preconditions: job?.schedule ? [`Schedule: ${job.schedule}`] : [],
    });
  }

  private buildConsumer(ep: EntryPoint): Outcome {
    const h = this.handlers.startOf(ep);
    if (typeof h === 'string') return { ok: false, reason: h.replace('no handler symbol was recorded for the registration', 'no consume call was recorded') };
    const fact = this.handlers.consumer(ep);
    const res = fact ? resourceForMessaging(fact.via) : null;
    const channel = fact?.channel ? `"${fact.channel}"` : 'a channel';
    return this.simpleFlow(
      ep,
      h,
      {
        side: 'other',
        triggerTitle: `Message arrives on ${channel}`,
        triggerDescription: `A ${res?.name ?? 'message broker'} consumer for ${channel} is set up at ${ep.ref.path}:${fact?.line ?? ep.ref.startLine ?? '?'}; it runs whenever a message is delivered, independently of the producer.`,
        concepts: ['message-brokers', 'event-driven-architecture', 'asynchronous-programming'],
        name: fact?.channel ? `Messages on "${fact.channel}"` : 'Incoming messages',
        technicalName: `consume: ${fact?.channel ?? '?'} (${fact?.via ?? 'messaging'})`,
        category: 'event',
        actors: ['Message producer'],
        preconditions: [`A message is published to ${channel}`],
      },
      fact?.line,
    );
  }

  private simpleFlow(
    ep: EntryPoint,
    h: HandlerStart,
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
    const { scope } = h;
    const sg = new StepGraph();
    const walker = this.walker(sg, o.side, ep.id);
    const trigger = this.triggerStep(sg, ep, { title: o.triggerTitle, description: o.triggerDescription, concepts: cleanConcepts(o.concepts) });
    walker.walk({ scopeId: scope.id, frameStepId: trigger.id, inferred: h.inferred, window: h.window, fromLine, skipLines: fromLine ? [fromLine] : undefined });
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
    const roots = this.traceOf(h, fromLine);
    this.describe(built, ep.ref, ep.name, roots, wayOf(this.provider, roots, ep.kind));
    this.noteTruncation(walker, built.flow);
    return { ok: true, built, spliceLabel: o.technicalName };
  }

  private noteTruncation(walker: FlowWalker, flow: Flow): void {
    if (walker.truncated) this.issue('info', 'flow-truncated', `The picture of "${flow.name}" stops after ${MAX_STEPS} steps. The list of steps is complete.`, flow.trigger.ref?.path);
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
    } else if (!ids.length) sg.gap('missing-definition', `DAG ${dag.dagId}: no tasks were extracted from the definition.`, dagRef);
    const { order, cyclic } = topoOrder(ids, dag.deps);
    if (cyclic.length) sg.gap('ambiguous-call', `DAG ${dag.dagId}: dependency cycle or unresolved ordering among ${cyclic.join(', ')}.`, dagRef);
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
        sg.gap('missing-definition', `DAG ${dag.dagId}: callable ${code(task.callable)} of task \`${id}\` could not be resolved.`, taskRef);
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
        name: dag.dagId,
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
    const builder = this.provider.scope(this.provider.ownerOf(file.path, graph.line ?? 1, null));
    const graphName = `Agent graph in ${builder && !builder.isModule ? builder.qualifiedName : file.path.split('/').pop()}`;
    const trigger = sg.primary({
      title: graphName,
      description: `LangGraph state graph \`${graph.name}\` (${file.path}${graph.line ? `:${graph.line}` : ''}) runs node by node; each node reads the shared state and returns updates, and edges decide which node runs next.`,
      kind: 'trigger',
      nodeId: fileNode,
      componentId: comp,
      ref: gRef,
      concepts: cleanConcepts(['agent-orchestration-graphs', 'ai-agents', 'graphs-and-graph-theory']),
      evidence: { status: 'source-confirmed', method: 'deterministic', refs: [gRef], rationale: 'Graph definition found in source.' },
    });
    // `self.plan` is a method of the class the graph is put together in
    const owner = this.provider.ownerOf(file.path, graph.line ?? 1, null);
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
      if (!res) sg.gap('missing-definition', `Graph ${graph.name}: the function behind node \`${n.name}\` could not be resolved.`, nRef);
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
    else if (!conditionalEntry) sg.gap('missing-definition', `Graph ${graph.name}: entry node not found.`, gRef);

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
        sg.gap('missing-definition', `Graph ${graph.name}: edge ${e.from} -> ${e.to} refers to an unknown node.`, gRef);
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
      if (!known.length) sg.gap('dynamic-dispatch', `Graph ${graph.name}: router \`${first.router}\` has no path map, so its targets are only known at runtime.`, rRef);
      for (const e of known) {
        const to = targetOf(e.to);
        if (!to) {
          sg.gap('missing-definition', `Graph ${graph.name}: router target ${e.to} is not a known node.`, rRef);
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
        name: graphName,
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

  /** a pipeline or graph that no way in starts: its tasks or nodes are its steps */
  private withSteps(built: BuiltFlow, file: ParsedFile, start: string, calls: CallEvent[]): Flow {
    const trace = this.tracer.traceCalls(`mod:${file.path}`, calls);
    if (trace?.entries.length) this.describe(built, built.flow.trigger.ref!, start, [trace], wayOf(this.provider, [trace], 'library-export'));
    return built.flow;
  }

  /** Flows that share a name are told apart by the file they are written in, then by the line. */
  private disambiguate(flows: Flow[]): void {
    const namesakes = () => {
      const groups = new Map<string, Flow[]>();
      for (const f of flows) groups.set(f.name, [...(groups.get(f.name) ?? []), f]);
      return [...groups.values()].filter((g) => g.length > 1).flat();
    };
    const add = (f: Flow, what: string) => void (f.name = f.name.endsWith(')') ? `${f.name.slice(0, -1)}, ${what})` : `${f.name} (${what})`);
    const file = (f: Flow) => f.trigger.ref?.path.split('/').pop() ?? '';
    for (const f of namesakes()) if (file(f) && !f.name.includes(file(f))) add(f, file(f));
    for (const f of namesakes()) add(f, `line ${f.trigger.ref?.startLine ?? '?'}`);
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
        flows.push(this.withSteps(this.buildDag(dag, file, null), file, dag.dagId, this.handlers.tasksOf(dag, file.path)));
      }
      for (const graph of readLangGraph(file)) {
        if (this.coveredGraphs.has(`${file.path}#${graph.name}`)) continue;
        const builder = this.provider.scope(this.provider.ownerOf(file.path, graph.line ?? 1, null));
        const start = builder && !builder.isModule ? `${builder.qualifiedName}()` : graph.name;
        flows.push(this.withSteps(this.buildGraph(graph, file), file, start, this.provider.graphCalls(file, graph, graph.line ?? 1, `mod:${file.path}`)));
      }
    }
    const entryPoints = this.input.entryPoints.map((ep) => {
      if (!ep.significant) return { ...ep };
      const flowId = flowByEp.get(ep.id) ?? null;
      if (flowId) return { ...ep, flowId, unmappedReason: null };
      const o = this.memo.get(ep.id);
      // nothing to follow: the control is listed, but there is no path through the code to show
      if (o && !o.ok && o.reason === ONLY_ON_SCREEN) return { ...ep, significant: false, flowId: null, unmappedReason: null };
      const reason = o && !o.ok ? o.reason : FLOW_KINDS.has(ep.kind) ? 'What happens after this could not be followed.' : NO_STEPS;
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

const middlewareName = (expr: string): string => expr.replace(/\(.*$/s, '').trim();

/** `"Save" in editor.js`, `button in editor.js` */
function controlName(control: { label?: string | null; control?: string | null; element: string | null } | undefined, file: string): string {
  if (control?.label) return `"${control.label}" in ${file}`;
  return `${control?.control ?? control?.element?.replace(/[<>]/g, '') ?? 'control'} in ${file}`;
}

/** "User clicks \"Retry\"" - trigger sentence for a control with a visible label */
function labelTrigger(event: string, label: string): string {
  const ev = event.replace(/^on/i, '').toLowerCase();
  const verb: Record<string, string> = { click: 'clicks', dblclick: 'double-clicks', change: 'changes', input: 'types into', keydown: 'presses a key in', keyup: 'presses a key in', submit: 'submits' };
  return `User ${verb[ev] ?? `triggers "${ev}" on`} "${label}"`;
}
