/**
 * Where the code behind an entry point starts: a function, or the lines of a larger one that serve it (a branch of a
 * request handler, the body of `if st.button("Ask"):`, the branch of one command in a function shared by all commands).
 */
import type { EntryPoint, ParsedCliCommand, ParsedFile, ParsedJob, ParsedMessaging, ParsedRoute, ParsedUiHandler } from '@codeatlas/shared';
import type { ParsedFactProvider } from './facts-parsed.js';
import { readAirflow, topoOrder, type AirflowDag } from './pipelines.js';
import type { LineWindow } from './structure.js';
import { code, isIdentifierName, preview } from './text.js';
import type { CallEvent, Scope } from './types.js';

export interface HandlerStart {
  scope: Scope;
  window?: LineWindow;
  /** the function was matched by its name or extent, not by a written reference */
  inferred: boolean;
  rationale?: string;
}

/** tests and the like: there is nothing to follow from the outside */
export const NO_STEPS = 'There are no steps to show for this.';

const isStart = (x: HandlerStart | string): x is HandlerStart => typeof x !== 'string';

export class Handlers {
  constructor(private readonly p: ParsedFactProvider) {}

  // ------------------------------------------------------------------------------------------------------------
  // The fact an entry point was made from
  // ------------------------------------------------------------------------------------------------------------

  route(ep: EntryPoint): ParsedRoute | undefined {
    const list = this.p.file(ep.ref.path)?.routes ?? [];
    const sameMethod = (r: ParsedRoute) => !ep.method || r.method.toUpperCase() === ep.method.toUpperCase();
    return (
      this.byIndex(list, ep) ??
      list.find((r) => r.line === ep.ref.startLine && sameMethod(r)) ??
      list.find((r) => r.line === ep.ref.startLine) ??
      list.find((r) => sameMethod(r) && !!ep.route && (r.path === ep.route || ep.route.endsWith(r.path)))
    );
  }

  control(ep: EntryPoint): ParsedUiHandler | undefined {
    const list = this.p.file(ep.ref.path)?.uiHandlers ?? [];
    return this.byIndex(list, ep) ?? list.find((u) => u.line === ep.ref.startLine) ?? (list.length === 1 ? list[0] : undefined);
  }

  /** the control stands inside the element that listens: the handler looks for it above the click, so it always finds it */
  isDelegated(ep: EntryPoint): boolean {
    const line = ep.kind === 'ui-event' ? this.control(ep)?.line : undefined;
    return line !== undefined && ((this.p.file(ep.ref.path)?.extra?.delegatedControls as number[] | undefined) ?? []).includes(line);
  }

  command(ep: EntryPoint): ParsedCliCommand | undefined {
    const list = this.p.file(ep.ref.path)?.cliCommands ?? [];
    return this.byIndex(list, ep) ?? list.find((c) => c.line === ep.ref.startLine) ?? list.find((c) => c.name === ep.name);
  }

  job(ep: EntryPoint): ParsedJob | undefined {
    const list = this.p.file(ep.ref.path)?.jobs ?? [];
    return this.byIndex(list, ep) ?? list.find((j) => j.line === ep.ref.startLine) ?? list.find((j) => j.name === ep.name);
  }

  consumer(ep: EntryPoint): ParsedMessaging | undefined {
    const list = (this.p.file(ep.ref.path)?.messaging ?? []).filter((m) => m.kind === 'consume');
    return list.find((m) => m.line === ep.ref.startLine) ?? list[0];
  }

  /** the Airflow DAG a job stands for */
  dag(ep: EntryPoint): AirflowDag | undefined {
    const file = this.p.file(ep.ref.path);
    const job = this.job(ep);
    if (!file || ep.kind !== 'job' || (job && job.framework !== 'airflow')) return undefined;
    const dags = readAirflow(file);
    return dags.find((d) => d.dagId === (job?.name ?? ep.name)) ?? dags.find((d) => ep.name.includes(d.dagId)) ?? dags.find((d) => d.line !== null && d.line === ep.ref.startLine) ?? (dags.length === 1 ? dags[0] : undefined);
  }

  /** the tasks of a DAG as calls, in the order in which they can run */
  tasksOf(dag: AirflowDag, path: string): CallEvent[] {
    const file = this.p.file(path);
    const { order } = topoOrder(dag.tasks.map((t) => t.id), dag.deps);
    return order.flatMap((id): CallEvent[] => {
      const task = dag.tasks.find((t) => t.id === id);
      const target = task?.callableSymbolId ?? (file && task?.callable ? this.p.resolveCall(`mod:${path}`, file, task.callable, null).target : null);
      return task && target ? [{ type: 'call', line: task.line, callee: task.callable ?? id, target, resolution: 'static' }] : [];
    });
  }

  private byIndex<T>(list: T[], ep: EntryPoint): T | undefined {
    return ep.factIndex === undefined ? undefined : list[ep.factIndex];
  }

  // ------------------------------------------------------------------------------------------------------------
  // Where its code starts
  // ------------------------------------------------------------------------------------------------------------

  /** the start of the code, or the reason why it is not known */
  startOf(ep: EntryPoint): HandlerStart | string {
    switch (ep.kind) {
      case 'http-route': {
        const r = this.route(ep);
        const start = this.resolve(ep, r?.handlerSymbolId, r?.handlerText, r?.line);
        // node:http style: one function serves several addresses, and the branch of this one is known
        return r?.bodyRange ? this.narrow(ep, start, { ...r.bodyRange, dispatchLine: r.line }) : start;
      }
      case 'ui-event': {
        const u = this.control(ep);
        const start = this.resolve(ep, u?.handlerSymbolId, u?.handlerText, u?.line);
        return u?.bodyRange && !u.handlerSymbolId ? this.narrow(ep, start, u.bodyRange) : start;
      }
      case 'cli': {
        const c = this.command(ep);
        // the branch of a command also holds what is prepared and printed around the function it calls
        if (c?.bodyRange) return this.narrow(ep, '', c.bodyRange);
        const start = this.resolve(ep, c?.handlerSymbolId, null, c?.line);
        return isStart(start) || !this.runsAsProgram(ep, c) ? start : this.moduleStart(ep.ref.path);
      }
      case 'job': {
        const j = this.job(ep);
        return this.resolve(ep, j?.handlerSymbolId, null, j?.line);
      }
      case 'event-consumer': {
        const m = this.consumer(ep);
        const scope = m ? this.p.scope(this.p.ownerOf(ep.ref.path, m.line, m.fromSymbolId)) : null;
        return scope ? { scope, inferred: false } : this.resolve(ep, null, null, undefined);
      }
      case 'main':
      case 'script': {
        const own = ep.nodeId.startsWith('sym:') ? this.p.scope(ep.nodeId) : null;
        return own ? { scope: own, inferred: false } : this.moduleStart(ep.nodeId.startsWith('file:') ? ep.nodeId.slice('file:'.length) : ep.ref.path);
      }
      case 'notebook':
        return this.moduleStart(ep.ref.path);
      default:
        return NO_STEPS;
    }
  }

  /** What runs before the handler of an address: `shared` entries apply to every address of the server. */
  middleware(ep: EntryPoint): { expr: string; shared: boolean; scope: Scope | null }[] {
    const r = this.route(ep);
    return (r?.middleware ?? []).map((expr, i) => ({ expr, shared: i < (r?.sharedMiddleware ?? 0), scope: this.middlewareScope(ep, expr) }));
  }

  /** the project function behind a middleware expression; inline functions carry a name made by the parser */
  private middlewareScope(ep: EntryPoint, expr: string): Scope | null {
    const { path } = ep.ref;
    const file = this.p.file(path);
    const inline = isIdentifierName(expr) ? undefined : this.p.symbolsInFile(path).find((s) => s.name === expr);
    const name = expr.replace(/\(.*$/s, '').trim();
    const target = inline?.id ?? (file && name ? this.p.resolveCall(this.p.ownerOf(path, ep.ref.startLine ?? 0, null), file, name, null).target : null);
    return target ? this.p.scope(target) : null;
  }

  private runsAsProgram(ep: EntryPoint, c: ParsedCliCommand | undefined): boolean {
    return !!this.p.file(ep.ref.path)?.isMainModule || ['__main__', 'process.argv', 'bin', 'argparse', 'sys.argv'].includes(c?.framework ?? '');
  }

  private moduleStart(path: string): HandlerStart | string {
    const scope = this.p.scope(`mod:${path}`);
    return scope ? { scope, inferred: false } : `No parsed facts are available for ${path}`;
  }

  /** Only some lines of a function belong to this entry point. */
  private narrow(ep: EntryPoint, start: HandlerStart | string, body: LineWindow): HandlerStart | string {
    if (body.endLine < body.startLine) return start;
    const around = isStart(start) && !start.scope.isModule && start.scope.path === ep.ref.path && start.scope.startLine <= body.startLine && start.scope.endLine >= body.endLine;
    const scope = around ? (start as HandlerStart).scope : this.p.scope(this.p.ownerOf(ep.ref.path, body.startLine, null));
    return scope ? { scope, window: body, inferred: isStart(start) && start.inferred } : start;
  }

  /** The function a registration names, by symbol, by its text, or written inline on the spot. */
  private resolve(ep: EntryPoint, symbolId: string | null | undefined, text: string | null | undefined, at: number | undefined): HandlerStart | string {
    const { path } = ep.ref;
    const line = at ?? ep.ref.startLine ?? 0;
    const direct = (symbolId && this.p.scope(symbolId)) || (ep.nodeId.startsWith('sym:') && this.p.scope(ep.nodeId));
    if (direct) return { scope: direct, inferred: false };
    const file = this.p.file(path);
    const t = (text ?? '').trim();
    if (file && t) {
      const found = /=>|^\s*(async\s+)?function\b|^\s*lambda\b|^\s*def\b/.test(t) ? this.inlineFunction(file, line) : this.namedFunction(file, t, line);
      if (found) return found;
    }
    const dynamic = file?.dynamic.find((d) => Math.abs(d.line - line) <= 1);
    if (dynamic) return `What runs here is decided while the program runs: ${preview(dynamic.description, 80)} (${path}:${dynamic.line}).`;
    if (!t) return `The code behind this could not be found (${path}:${line}).`;
    return `The code behind ${code(t)} could not be found (${path}:${line}).`;
  }

  private namedFunction(file: ParsedFile, text: string, line: number): HandlerStart | null {
    const owner = this.p.ownerOf(file.path, line, null);
    // wrappers such as asyncHandler(createTask) / login_required(view)
    const inner = /\(\s*([A-Za-z_$][\w$.]*)\s*\)\s*$/.exec(text)?.[1];
    for (const expr of inner ? [text, inner] : [text]) {
      const r = this.p.resolveCall(owner, file, expr, null);
      const scope = r.target ? this.p.scope(r.target) : null;
      if (scope) return { scope, inferred: r.resolution === 'inferred', rationale: r.rationale };
    }
    return null;
  }

  private inlineFunction(file: ParsedFile, line: number): HandlerStart | null {
    const symbols = this.p.symbolsInFile(file.path);
    const size = (s: { startLine: number; endLine: number }) => s.endLine - s.startLine;
    const here = symbols
      .filter((s) => s.startLine >= line && s.startLine <= line + 2 && ['function', 'method', 'route-handler', 'variable', 'constant'].includes(s.kind))
      .sort((a, b) => a.startLine - b.startLine || size(a) - size(b))[0];
    const around = symbols.filter((s) => s.startLine <= line && s.endLine >= line && s.kind === 'route-handler').sort((a, b) => size(a) - size(b))[0];
    const sym = here ?? around;
    return sym ? { scope: this.p.scope(sym.id)!, inferred: false } : this.inlineLines(file, line);
  }

  /**
   * Inline (anonymous) handler without a symbol record: take the module-level facts from the
   * registration line up to the next registration / top-level definition. Labelled inferred.
   */
  private inlineLines(file: ParsedFile, line: number): HandlerStart | null {
    const mod = this.p.scope(`mod:${file.path}`);
    if (!mod || line <= 0) return null;
    const starts = [...file.routes, ...file.uiHandlers, ...file.cliCommands, ...file.jobs].map((x) => x.line);
    const definitions = this.p.symbolsInFile(file.path).filter((s) => !s.parentId).map((s) => s.startLine);
    const next = Math.min(...[...starts, ...definitions].filter((l) => l > line));
    const end = Number.isFinite(next) ? next - 1 : mod.endLine;
    const scopeId = `inline:${file.path}:${line}-${end}`;
    if (!this.p.events(scopeId).length) return null;
    return {
      scope: this.p.scope(scopeId)!,
      inferred: true,
      rationale: `the handler is an inline function without a symbol record; its extent was taken as lines ${line}-${end} (up to the next registration or definition in the file)`,
    };
  }
}
