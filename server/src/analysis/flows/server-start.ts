/**
 * What happens when a Python server of the project starts. `uvicorn.run("shop.app:app")` names the file with the server,
 * and the server is given the functions that run once before the first request: `FastAPI(lifespan=...)`,
 * `@app.on_event("startup")`. What they fill (`state["db"] = connect()`) is there when a request comes, so a check
 * whether it is still missing says nothing about the request.
 */
import type { ParsedCall, ParsedConditional, ParsedFile, SymbolInfo } from '@codeatlas/shared';
import type { CallTarget } from './call-targets.js';
import { splitArguments } from './trace.js';
import type { CallEvent, FactEvent } from './types.js';

/** What is needed to know about the project. */
export interface ServerSource {
  allFiles(): ParsedFile[];
  file(path: string): ParsedFile | undefined;
  symbol(id: string): SymbolInfo | undefined;
  symbolsInFile(path: string): SymbolInfo[];
  lineText(path: string, line: number): string | undefined;
  text(path: string): string;
  conditionals(scopeId: string): ParsedConditional[] | null;
  argumentsAt(path: string, line: number, callee: string): string | null;
  resolveCall(ownerId: string, f: ParsedFile, callee: string, resolvedSymbolId: string | null): CallTarget;
}

const RUNS_SERVER = /^(uvicorn|hypercorn)\.run$/;
const MAKES_SERVER = /(^|\.)(FastAPI|Starlette|Litestar)$/;
const ON_STARTUP = /^\s*@[\w.]+\.on_event\(\s*["']startup["']\s*\)/;
/** `db`, `app.state.db`, `state["db"]` */
const PLACE = String.raw`[A-Za-z_][\w.]*(?:\[["']\w+["']\])?`;
const IS_MISSING = new RegExp(`^(?:not\\s+(${PLACE})|(${PLACE})\\s+is\\s+None)$`);
const IS_THERE = new RegExp(`^(${PLACE})(?:\\s+is\\s+not\\s+None)?$`);

/** a function that runs before the first request, and its last line that does: behind `yield` it waits for the end */
interface Hook {
  symbol: SymbolInfo;
  endLine: number;
}

export class ServerStarts {
  private readonly hooks = new Map<string, Hook[]>();
  private readonly filled = new Map<string, ReadonlySet<string>>();

  constructor(private readonly p: ServerSource) {}

  /** what a call that starts a server runs, in order: the server itself, the function that makes it, its start functions */
  eventsOf(f: ParsedFile, c: ParsedCall): FactEvent[] {
    const { path, maker } = (RUNS_SERVER.test(c.callee) && this.serverIn(f, c)) || {};
    if (!path) return [];
    const call = (symbol: SymbolInfo, endLine = symbol.endLine): CallEvent => ({ type: 'call', line: c.line, callee: symbol.name, target: symbol.id, resolution: 'static', window: { startLine: symbol.startLine, endLine } });
    return [{ type: 'server', line: c.line, path }, ...(maker ? [call(maker)] : []), ...this.hooksOf(path).map((h) => call(h.symbol, h.endLine))];
  }

  /** the outcome of a check whether something is missing (or there) that the start of the server has filled; null for any other */
  outcomeOf(path: string, condition: string): boolean | null {
    const missing = IS_MISSING.exec(condition.trim());
    const place = missing ? (missing[1] ?? missing[2]) : IS_THERE.exec(condition.trim())?.[1];
    return place && this.filledIn(path).has(place) ? !missing : null;
  }

  private serverIn(f: ParsedFile, c: ParsedCall): { path: string; maker?: SymbolInfo } | null {
    const args = this.p.argumentsAt(f.path, c.line, c.callee) ?? c.argsPreview ?? '';
    const [first = ''] = splitArguments(args);
    const [, module, name] = /^["']([\w.]+):([\w.]+)["']$/.exec(first) ?? [];
    if (module) {
      const file = module.replace(/\./g, '/');
      const hits = this.p.allFiles().filter(({ path }) => [`${file}.py`, `${file}/__init__.py`].some((end) => path === end || path.endsWith(`/${end}`)));
      const maker = hits.length === 1 ? this.p.symbolsInFile(hits[0].path).find((s) => s.name === name && s.kind === 'function' && !s.parentId) : undefined;
      return hits.length === 1 ? { path: hits[0].path, maker } : null;
    }
    const app = /^[A-Za-z_]\w*/.exec(first)?.[0];
    const imported = app && f.imports.find((i) => i.resolvedPath && i.names.includes(app))?.resolvedPath;
    return app ? { path: imported || f.path } : null;
  }

  private hooksOf(path: string): Hook[] {
    let hooks = this.hooks.get(path);
    if (!hooks) this.hooks.set(path, (hooks = this.findHooks(path)));
    return hooks;
  }

  private findHooks(path: string): Hook[] {
    const file = this.p.file(path);
    const given = (file?.calls ?? []).flatMap((c) => {
      if (MAKES_SERVER.test(c.callee)) return c.passes?.find((x) => x.name === 'lifespan')?.symbolId ?? [];
      return /\.add_event_handler$/.test(c.callee) && /^\s*["']startup["']/.test(c.argsPreview ?? '') ? (c.passes?.map((x) => x.symbolId) ?? []) : [];
    });
    const lines = this.p.text(path).split('\n');
    const marked = lines.flatMap((l, i) => (ON_STARTUP.test(l) ? (this.p.symbolsInFile(path).find((s) => s.startLine > i && s.startLine <= i + 4 && s.kind === 'function')?.id ?? []) : []));
    return [...new Set([...given, ...marked])].flatMap((id): Hook[] => {
      const symbol = this.p.symbol(id);
      if (!symbol) return [];
      const waits = lines.slice(symbol.startLine, symbol.endLine).findIndex((l) => /^\s*yield\b/.test(l));
      return [{ symbol, endLine: waits < 0 ? symbol.endLine : symbol.startLine + waits }];
    });
  }

  /** the places a start function certainly fills and nothing empties again */
  private filledIn(path: string): ReadonlySet<string> {
    let filled = this.filled.get(path);
    if (filled) return filled;
    const lines = this.p.text(path).split('\n');
    filled = new Set(
      this.hooksOf(path).flatMap(({ symbol, endLine }) =>
        lines.slice(symbol.startLine, endLine).flatMap((text, i) => {
          const [, place, value] = new RegExp(`^\\s+(${PLACE})\\s*(?::[^=]+)?=(?!=)\\s*(.+)$`).exec(text) ?? [];
          const isShared = place && (/[.[]/.test(place) || new RegExp(`^\\s+(global|nonlocal)\\s[^#\\n]*\\b${place}\\b`, 'm').test(lines.slice(symbol.startLine, endLine).join('\n')));
          if (!isShared || !/^(await\s+)?[\w.]+\(/.test(value)) return [];
          const line = symbol.startLine + 1 + i;
          const checks = (this.p.conditionals(symbol.id) ?? []).filter((c) => c.line < line && c.arms.some((a) => line >= a.startLine && line <= a.endLine));
          const isCertain = checks.every((c) => {
            const [, notPlace, nonePlace] = IS_MISSING.exec(c.condition) ?? [];
            return (notPlace ?? nonePlace) === place && line <= c.arms[0].endLine;
          });
          const empties = new RegExp(`^\\s+${place.replace(/[.[\]]/g, '\\$&')}\\s*=\\s*None\\b`);
          const isEmptied = lines.some((l, n) => empties.test(l) && !(n + 1 > symbol.startLine && n < symbol.endLine));
          return isCertain && !isEmptied ? [place] : [];
        }),
      ),
    );
    this.filled.set(path, filled);
    return filled;
  }
}
