/**
 * FactProvider over parser facts (analysis time).
 *
 * Attributes every per-file fact (calls, data access, HTTP, AI, messaging, started programs, answers, branches,
 * throws, dynamic constructs) to the innermost enclosing scope. Which function a call runs is decided in
 * call-targets.ts; runs of agent graphs (graph-runs.ts) and facts that only stand in the text (source-text.ts) are
 * added here, so everything that walks the code sees the same events.
 */
import { OWN_FOLDER_FILES, type ParsedCall, type ParsedConditional, type ParsedFile, type ParsedTryRegion, type SymbolInfo } from '@codeatlas/shared';
import { CallTargets, languageFamily, type CallTarget, type SymbolTable } from './call-targets.js';
import { resourceForAiProvider, resourceForServicePackage } from '../resources.js';
import { calleeName, calleeSegments } from './classify.js';
import { ClientAddresses } from './client-address.js';
import { GraphRun, graphRunBy, type WayOn } from './graph-runs.js';
import { ObjectUses } from './object-uses.js';
import { Picks } from './picks.js';
import type { LangGraphGraph } from './pipelines.js';
import { ServerStarts } from './server-start.js';
import { assignedPages, innerFunctions, isDeclaredIn, namesFromComputedImports, openedPage, storedFunctions, type InnerFunction, type StoredFunction } from './source-text.js';
import { paramsFromSignature } from './text.js';
import { isPlainExit } from './titles.js';
import { compareEvents, type CallEvent, type CatchRecord, type Choice, type ErrorHandlerInfo, type FactEvent, type FactProvider, type KnownPick, type Scope } from './types.js';

export class ParsedFactProvider implements FactProvider, SymbolTable {
  private readonly fileByPath = new Map<string, ParsedFile>();
  private readonly symById = new Map<string, SymbolInfo>();
  private readonly symsByFile = new Map<string, SymbolInfo[]>();
  private readonly symsByName = new Map<string, SymbolInfo[]>();
  private readonly eventsByScope = new Map<string, FactEvent[]>();
  private readonly catchesByScope = new Map<string, CatchRecord[]>();
  private readonly condsByScope = new Map<string, ParsedConditional[]>();
  private readonly triesByScope = new Map<string, ParsedTryRegion[]>();
  private readonly indexed = new Set<string>();
  private readonly moduleEnd = new Map<string, number>();
  private readonly lines = new Map<string, string[]>();
  private readonly functions = new Map<string, InnerFunction[]>();
  private readonly storedByScope = new Map<string, { name: string; scopeId: string }[]>();
  /** stored function -> the function it is written in */
  private readonly storedOwner = new Map<string, string>();
  private readonly handlers: ErrorHandlerInfo[] = [];
  private readonly targets = new CallTargets(this);
  private readonly picks = new Picks(this);
  private readonly objects = new ObjectUses(this);
  private readonly servers = new ServerStarts(this);
  private readonly clients = new ClientAddresses(this);

  /** @param texts  text of the files, when it is known: some facts stand in no list of the parsers */
  constructor(
    readonly revisionId: string,
    parsed: ParsedFile[],
    symbols: Map<string, SymbolInfo>,
    private readonly texts: ReadonlyMap<string, string> = new Map(),
  ) {
    for (const f of parsed) this.fileByPath.set(f.path, f);
    const add = (s: SymbolInfo) => {
      if (this.symById.has(s.id)) return;
      this.symById.set(s.id, s);
      if (!this.symsByFile.has(s.path)) this.symsByFile.set(s.path, []);
      this.symsByFile.get(s.path)!.push(s);
      if (!this.symsByName.has(s.name)) this.symsByName.set(s.name, []);
      this.symsByName.get(s.name)!.push(s);
    };
    for (const s of symbols.values()) add(s);
    for (const f of parsed) for (const s of f.symbols) add(s);
    for (const f of parsed) {
      for (const e of f.errorHandling) {
        if (e.kind === 'error-middleware') this.handlers.push({ symbolId: e.symbolId, path: f.path, line: e.line, text: e.text });
      }
    }
  }

  file(path: string): ParsedFile | undefined {
    return this.fileByPath.get(path);
  }

  allFiles(): ParsedFile[] {
    return [...this.fileByPath.values()];
  }

  symbol(id: string): SymbolInfo | undefined {
    return this.symById.get(id);
  }

  /**
   * "inline:<path>:<start>-<end>" = an inline (anonymous) handler whose extent was inferred;
   * "stored:<path>:<start>-<end>:<name>" = a function that is stored or returned where it is written
   */
  private inline(scopeId: string): { path: string; start: number; end: number; name?: string } | null {
    const m = /^(inline|stored):(.+):(\d+)-(\d+)(?::(.*))?$/.exec(scopeId);
    return m ? { path: m[2], start: Number(m[3]), end: Number(m[4]), ...(m[1] === 'stored' ? { name: m[5] } : {}) } : null;
  }

  private ownerName(storedId: string): string {
    const owner = this.symById.get(this.storedOwner.get(storedId) ?? '');
    return owner && /^[\w$]+$/.test(owner.name) ? `${owner.name}()` : 'the code';
  }

  /** scope whose conditionals and try statements cover the lines of an inline function */
  private around(scopeId: string, path: string): string {
    return this.storedOwner.get(scopeId) ?? `mod:${path}`;
  }

  scope(scopeId: string): Scope | null {
    const inl = this.inline(scopeId);
    if (inl) {
      if (!this.fileByPath.has(inl.path)) return null;
      return {
        id: scopeId,
        path: inl.path,
        name: inl.name === undefined ? 'inline handler' : inl.name || `what ${this.ownerName(scopeId)} returns`,
        qualifiedName: inl.name === undefined ? `<inline handler at line ${inl.start}>` : inl.name || `what ${this.ownerName(scopeId)} returns`,
        startLine: inl.start,
        endLine: inl.end,
        isModule: false,
      };
    }
    if (scopeId.startsWith('mod:')) {
      const path = scopeId.slice(4);
      if (!this.fileByPath.has(path)) return null;
      this.indexFile(path);
      return {
        id: scopeId,
        path,
        name: path.split('/').pop() ?? path,
        qualifiedName: '<module>',
        startLine: 1,
        endLine: this.moduleEnd.get(path) ?? this.text(path).split('\n').length,
        isModule: true,
      };
    }
    const s = this.symById.get(scopeId);
    if (!s) return null;
    return { id: s.id, path: s.path, name: s.name, qualifiedName: s.qualifiedName, startLine: s.startLine, endLine: s.endLine, symbol: s, isModule: false };
  }

  events(scopeId: string): FactEvent[] {
    const inl = this.inline(scopeId);
    if (inl && inl.name === undefined) return this.events(`mod:${inl.path}`).filter((e) => e.line !== null && e.line >= inl.start && e.line <= inl.end);
    const path = inl?.path ?? (scopeId.startsWith('mod:') ? scopeId.slice(4) : this.symById.get(scopeId)?.path);
    if (path) this.indexFile(path);
    return this.eventsByScope.get(scopeId) ?? [];
  }

  catches(scopeId: string): CatchRecord[] {
    const inl = this.inline(scopeId);
    if (inl) return this.catches(this.around(scopeId, inl.path)).filter((c) => c.line >= inl.start && c.line <= inl.end);
    const path = scopeId.startsWith('mod:') ? scopeId.slice(4) : this.symById.get(scopeId)?.path;
    if (path) this.indexFile(path);
    return this.catchesByScope.get(scopeId) ?? [];
  }

  /** path of the file a scope id belongs to */
  private pathOfScope(scopeId: string): string | undefined {
    const inl = this.inline(scopeId);
    if (inl) return inl.path;
    return scopeId.startsWith('mod:') ? scopeId.slice(4) : this.symById.get(scopeId)?.path;
  }

  conditionals(scopeId: string): ParsedConditional[] | null {
    const path = this.pathOfScope(scopeId);
    const f = path ? this.fileByPath.get(path) : undefined;
    if (!f || !f.conditionals) return null;
    const inl = this.inline(scopeId);
    if (inl) return (this.conditionals(this.around(scopeId, inl.path)) ?? []).filter((c) => c.line >= inl.start && c.line <= inl.end);
    this.indexFile(f.path);
    return this.condsByScope.get(scopeId) ?? [];
  }

  tryRegions(scopeId: string): ParsedTryRegion[] | null {
    const path = this.pathOfScope(scopeId);
    const f = path ? this.fileByPath.get(path) : undefined;
    if (!f || !f.tryRegions) return null;
    const inl = this.inline(scopeId);
    if (inl) return (this.tryRegions(this.around(scopeId, inl.path)) ?? []).filter((t) => t.tryStart >= inl.start && t.tryStart <= inl.end);
    this.indexFile(f.path);
    return this.triesByScope.get(scopeId) ?? [];
  }

  params(scopeId: string): string[] {
    return paramsFromSignature(this.symById.get(scopeId)?.signature);
  }

  errorHandlers(): ErrorHandlerInfo[] {
    return this.handlers;
  }

  isLocalName(path: string, name: string): boolean {
    const text = this.texts.get(path);
    return (text !== undefined && isDeclaredIn(text, name)) || !!this.fileByPath.get(path)?.imports.some((i) => i.names.includes(name));
  }

  lineText(path: string, line: number): string | undefined {
    let lines = this.lines.get(path);
    if (!lines) this.lines.set(path, (lines = (this.texts.get(path) ?? '').split(/\r?\n/)));
    return lines[line - 1];
  }

  text(path: string): string {
    return this.texts.get(path) ?? '';
  }

  readTexts(): ReadonlyMap<string, string> {
    return this.texts;
  }

  innerFunctions(scopeId: string, line: number): InnerFunction[] {
    const scope = this.scope(scopeId);
    if (!scope) return [];
    let all = this.functions.get(scope.path);
    if (!all) this.functions.set(scope.path, (all = innerFunctions(scope.path, this.text(scope.path))));
    return all.filter((f) => line >= f.startLine && line <= f.endLine && f.startLine >= scope.startLine && (scope.isModule || f.endLine <= scope.endLine) && !(f.startLine === scope.startLine && f.endLine === scope.endLine));
  }

  pickOf(scopeId: string, receiver: string, line: number): KnownPick | null {
    return this.picks.of(scopeId, receiver, line);
  }

  methodOf(scopeId: string, callee: string, line: number): string | null {
    return this.picks.methodOf(scopeId, callee, line);
  }

  elementClass(scopeId: string, name: string, line: number): SymbolInfo | null {
    return this.picks.elementClass(scopeId, name, line);
  }

  classesNamed(name: string): SymbolInfo[] {
    return this.symbolsNamed(name).filter((s) => s.kind === 'class');
  }

  argumentsAt(path: string, line: number, callee: string): string | null {
    return this.picks.argumentsAt(path, line, callee);
  }

  targetOf(scopeId: string, callee: string): string | null {
    const file = this.fileByPath.get(this.pathOfScope(scopeId) ?? '');
    return file ? this.resolveCall(scopeId, file, callee, null).target : null;
  }

  canExist(cls: SymbolInfo): boolean {
    return this.texts.size === 0 || this.objects.canExist(cls);
  }

  isMadeOnLoad(classId: string): boolean {
    return this.objects.isMadeOnLoad(classId);
  }

  filledAtStart(path: string, condition: string): boolean | null {
    return this.servers.outcomeOf(path, condition);
  }

  functionsKeptAs(field: string): string[] {
    return this.objects.functionsKeptAs(field);
  }

  classes(): SymbolInfo[] {
    return [...this.symById.values()].filter((s) => s.kind === 'class');
  }

  classHeader(cls: SymbolInfo): string {
    const header = [0, 1, 2].map((i) => this.lineText(cls.path, cls.startLine + i) ?? '').join(' ');
    return /\bclass\s+[\w$]+[^{]*?\bextends\s+([\w$.]+)/.exec(header)?.[1] ?? '';
  }

  symbolsNamed(name: string): SymbolInfo[] {
    return this.symsByName.get(name) ?? [];
  }

  symbolsInFile(path: string): SymbolInfo[] {
    return this.symsByFile.get(path) ?? [];
  }

  isExternalRoot(path: string, identifier: string): boolean {
    const f = this.fileByPath.get(path);
    if (!f) return false;
    const id = identifier.toLowerCase();
    return f.imports.some((imp) => {
      if (!imp.isExternal) return false;
      if (imp.names.includes(identifier)) return true;
      // `import Client from 'pkg'`: the parsers keep "default", the name of the file's own choice stands in the line
      if (imp.names.some((n) => n === 'default' || n.startsWith('*')) && this.hasWord(path, imp.line, identifier)) return true;
      const pkg = (imp.packageName ?? imp.specifier).toLowerCase();
      const last = pkg.split('/').pop() ?? pkg;
      const compact = last.replace(/[^a-z0-9]/g, '');
      return pkg === id || last === id || compact === id.replace(/[^a-z0-9]/g, '') || imp.specifier.toLowerCase() === id;
    });
  }

  /**
   * `conn.execute(q)` says nothing; `q = select(db.notes)` a few lines above does. The first assignment counts, later
   * ones (`q = q.where(...)`) only add to it. A table can have a short name of its own as well (`t = db.notes`).
   */
  private writtenOut(path: string, d: ParsedFile['dataAccess'][number]): string | null {
    const { statement, fromSymbolId, line } = d;
    if (!statement) return statement;
    const from = (fromSymbolId && this.symById.get(fromSymbolId)?.startLine) || Math.max(1, line - MAX_STATEMENT_LINES);
    const assigned = (name: string) => this.assignedIn(path, name, from, line, 3)?.replace(/^[\s("'`]+/, '');
    const written = /^[A-Za-z_]\w*$/.test(statement) ? (assigned(statement) ?? statement) : statement;
    const short = /^(?:select|insert|update|delete)\(\s*([A-Za-z_]\w*)(?=\s*[),]|\.c\.)/.exec(written);
    const table = short && /^\w+\.\w+(?=\s|$)/.exec(assigned(short[1]) ?? '')?.[0];
    // the name in the brackets: `t` stands in the word "select" as well
    return table ? written.replace(/\(\s*\w+/, `(${table}`) : written;
  }

  /**
   * `fs.unlinkSync(path.join(ROOT, name))` with `ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")`:
   * a file of the app itself, whose name is decided while it runs. One variable in between is followed.
   */
  private inOwnFolder(path: string, line: number, fromSymbolId: string | null): boolean {
    const from = (fromSymbolId && this.symById.get(fromSymbolId)?.startLine) || 1;
    const rootOf = (text: string): string | undefined =>
      /\b(?:join|resolve)\(\s*([A-Za-z_$][\w$]*)\s*,/.exec(text)?.[1] ?? /\$\{([A-Za-z_$][\w$]*)\}\//.exec(text)?.[1] ?? /\(\s*([A-Za-z_]\w*)\s*\/\s*[\w(]/.exec(text)?.[1];
    // the folder itself or one above it, not a folder for data inside it
    const isAppFolder = (name: string): boolean => {
      const value = name === '__dirname' ? name : (this.assignedIn(path, name, 1, line) ?? '');
      return OWN_PLACE.test(value) && [...value.matchAll(/(["'`])((?:(?!\1).)*)\1/g)].every((m) => /^\.{1,2}\/?$/.test(m[2]));
    };
    const text = this.lineText(path, line) ?? '';
    const root = rootOf(text);
    if (root) return isAppFolder(root);
    // `fs.writeFileSync(abs, data)` with `const abs = path.join(ROOT, rel)` a few lines before
    const passed = /\(\s*([A-Za-z_$][\w$]*)\s*[,)]/.exec(text.slice(text.search(/\b(unlink|unlinkSync|rm|rmSync|writeFile|writeFileSync|remove|rmtree)\b/) + 1))?.[1];
    const value = passed ? this.assignedIn(path, passed, from, line) : undefined;
    const inner = value ? rootOf(value) : undefined;
    return !!inner && isAppFolder(inner);
  }

  /** what a variable is given first between two lines, with `more` lines behind it */
  private assignedIn(path: string, name: string, from: number, to: number, more = 0): string | undefined {
    const assignment = new RegExp(`(?:^|\\s)${name.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=(?![=>])\\s*(.*)$`);
    for (let n = from; n <= to; n++) {
      const value = assignment.exec(this.lineText(path, n) ?? '')?.[1];
      if (value !== undefined) return [value, ...Array.from({ length: more }, (_, i) => this.lineText(path, n + 1 + i) ?? '')].join(' ').trim();
    }
    return undefined;
  }

  /** last line of a statement that opens a bracket on its first line */
  private endOfStatement(path: string, line: number): number {
    let open = 0;
    for (let n = line; n <= line + MAX_CALL_LINES; n++) {
      const text = (this.lineText(path, n) ?? '').replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '');
      for (const ch of text) open += '([{'.includes(ch) ? 1 : ')]}'.includes(ch) ? -1 : 0;
      if (open <= 0) return n;
    }
    return line;
  }

  private hasWord(path: string, line: number, word: string): boolean {
    return (this.lineText(path, line) ?? '').split(/[^\w$]+/).includes(word);
  }

  /** innermost scope that owns a line of a file */
  ownerOf(path: string, line: number, fromSymbolId: string | null | undefined): string {
    if (fromSymbolId && this.symById.has(fromSymbolId)) return fromSymbolId;
    let best: SymbolInfo | null = null;
    for (const s of this.symsByFile.get(path) ?? []) {
      if (s.kind === 'interface' || s.kind === 'type' || s.kind === 'module') continue;
      if ((s.kind === 'variable' || s.kind === 'constant') && s.endLine <= s.startLine) continue;
      if (line < s.startLine || line > s.endLine) continue;
      if (!best || s.endLine - s.startLine < best.endLine - best.startLine) best = s;
    }
    return best ? best.id : `mod:${path}`;
  }

  // -------------------------------------------------------------------------
  // Indexing
  // -------------------------------------------------------------------------

  private push(scopeId: string, ev: FactEvent): void {
    if (!this.eventsByScope.has(scopeId)) this.eventsByScope.set(scopeId, []);
    this.eventsByScope.get(scopeId)!.push(ev);
  }

  private indexFile(path: string): void {
    if (this.indexed.has(path)) return;
    this.indexed.add(path);
    const f = this.fileByPath.get(path);
    if (!f) return;
    let maxLine = 1;
    const seen = (l: number | null | undefined) => {
      if (l && l > maxLine) maxLine = l;
    };
    const touched = new Set<string>();

    const calls = this.callEvents(f);
    const stored = handedToProject(calls, storedFunctions(f, this.texts.get(path) ?? ''), path, (name) => f.imports.some((i) => i.resolvedPath !== null && i.names.includes(name)));
    const add = (line: number, fromSymbolId: string | null, ev: FactEvent) => {
      const around = this.ownerOf(path, line, fromSymbolId);
      const owner = this.storedScope(path, stored, around, ev) ?? around;
      this.push(owner, ev);
      touched.add(owner);
      seen(line);
    };
    for (const c of calls) add(c.line, c.from, c.ev);
    for (const ev of assignedPages(f, this.texts.get(path) ?? '')) add(ev.line, null, ev);
    for (const h of f.httpCalls) {
      // inside a request helper the address comes from its callers, and each of them has its own entry
      if (h.addressFromCaller) add(h.line, h.fromSymbolId, { type: 'sent', line: h.line });
      else add(h.line, h.fromSymbolId, { type: 'http', line: h.line, method: h.method, url: h.url, via: h.via, ...(h.wrapperSymbolId ? { wrapper: h.wrapperSymbolId } : {}), ...(h.service ? { service: h.service } : {}) });
    }
    // `insert(table)`: the name is a parameter, not a table
    const isParam = (from: string | null, name: string | null) => from !== null && name !== null && this.params(from).includes(name);
    for (const d of f.dataAccess) {
      const target = isParam(d.fromSymbolId, d.target) ? null : d.target;
      const own = target === null && (d.via === 'fs' || d.via === 'open') && d.kind === 'write' && this.inOwnFolder(path, d.line, d.fromSymbolId);
      add(d.line, d.fromSymbolId, { type: 'data', line: d.line, access: d.kind, target: own ? OWN_FOLDER_FILES : target, statement: this.writtenOut(path, d), via: d.via, ...(d.deletes ? { deletes: true } : {}) });
    }
    for (const a of f.aiCalls) add(a.line, a.fromSymbolId, { type: 'ai', line: a.line, provider: a.provider, operation: a.operation, model: a.model, runsLocally: a.runsLocally });
    for (const m of f.messaging) add(m.line, m.fromSymbolId, { type: 'messaging', line: m.line, kind: m.kind, channel: m.channel, via: m.via });
    for (const s of f.processStarts ?? []) add(s.line, s.fromSymbolId, { type: 'process', line: s.line, program: s.program, command: s.command, script: s.script, via: s.via });
    for (const r of f.responses ?? []) add(r.line, r.fromSymbolId, { type: 'response', line: r.line, status: r.status, message: r.message });
    for (const b of f.branches) {
      if (/__name__\s*==/.test(b.condition)) continue; // `if __name__ == "__main__"` is the entry guard, not a decision
      const owner = this.symById.has(b.symbolId) ? b.symbolId : this.ownerOf(path, b.line, null);
      const ev: FactEvent = { type: 'branch', line: b.line, condition: b.condition, outcome: b.outcome };
      if (b.outcomeText) ev.outcomeText = b.outcomeText;
      if (b.statusCode) ev.statusCode = b.statusCode;
      this.push(owner, ev);
      touched.add(owner);
      seen(b.line);
    }
    for (const e of f.errorHandling) {
      const owner = this.symById.has(e.symbolId) ? e.symbolId : this.ownerOf(path, e.line, null);
      if (e.kind === 'throw' || e.kind === 'raise') {
        if (isPlainExit(e.text)) continue;
        this.push(owner, { type: 'throw', line: e.line, text: e.text });
        touched.add(owner);
      } else if (e.kind === 'try-catch' || e.kind === 'except') {
        if (!this.catchesByScope.has(owner)) this.catchesByScope.set(owner, []);
        this.catchesByScope.get(owner)!.push({ line: e.line, text: e.text, kind: e.kind === 'except' ? 'catch' : 'try' });
      }
      seen(e.line);
    }
    // conditionals and try regions belong to the same scope as the facts they contain
    const scopeOf = (symbolId: string, line: number) => (this.symById.has(symbolId) ? symbolId : this.ownerOf(path, line, null));
    for (const c of f.conditionals ?? []) {
      const owner = scopeOf(c.symbolId, c.line);
      if (!this.condsByScope.has(owner)) this.condsByScope.set(owner, []);
      this.condsByScope.get(owner)!.push(c);
      seen(Math.max(c.line, ...c.arms.map((a) => a.endLine)));
    }
    for (const t of f.tryRegions ?? []) {
      const owner = scopeOf(t.symbolId, t.tryStart);
      if (!this.triesByScope.has(owner)) this.triesByScope.set(owner, []);
      this.triesByScope.get(owner)!.push(t);
    }
    for (const d of f.dynamic) {
      if (!optionsOf(d.description)) add(d.line, null, { type: 'dynamic', line: d.line, description: d.description });
    }
    for (const s of this.symsByFile.get(path) ?? []) seen(s.endLine);
    this.moduleEnd.set(path, maxLine);

    // Resolved calls known only at symbol level (no call-site record): keep them, line unknown.
    for (const s of this.symsByFile.get(path) ?? []) {
      if (!s.calls.length) continue;
      const have = new Set(calls.flatMap(({ from, ev }) => (from === s.id && ev.type === 'call' && ev.target ? [ev.target] : [])));
      for (const t of s.calls) {
        if (have.has(t) || !this.symById.has(t)) continue;
        have.add(t);
        this.push(s.id, { type: 'call', line: null, callee: this.symById.get(t)!.name, target: t, resolution: 'static' });
        touched.add(s.id);
      }
    }

    for (const scopeId of touched) {
      const evs = this.eventsByScope.get(scopeId) ?? [];
      // An unresolved call on the same line as a data/HTTP/AI/messaging/program fact is that fact.
      const factLines = new Set(evs.filter((e) => ['data', 'http', 'ai', 'messaging', 'process'].includes(e.type)).map((e) => e.line));
      // an HTTP call to a model provider's URL is also recorded as an AI call: keep the AI fact only
      const aiLines = new Set(evs.filter((e) => e.type === 'ai').map((e) => e.line));
      const kept = evs.filter(
        (e) => !(e.type === 'call' && e.resolution === 'none' && e.line !== null && factLines.has(e.line)) && !(e.type === 'http' && aiLines.has(e.line)),
      );
      kept.sort(compareEvents);
      answersLast(kept, (line) => this.endOfStatement(path, line));
      this.eventsByScope.set(scopeId, kept);
    }
  }

  // -------------------------------------------------------------------------
  // Call resolution
  // -------------------------------------------------------------------------

  /**
   * The scope of a stored or returned function a fact stands in. It gets its facts from there only when somebody calls
   * it. A function with a symbol of its own is a scope anyway.
   */
  private storedScope(path: string, stored: StoredFunction[], owner: string, ev: FactEvent): string | null {
    if (ev.line === null) return null;
    const { line } = ev;
    const own = this.symById.get(owner);
    const inside = stored.filter((s) => {
      if (line < s.startLine || line > s.endLine || (own && own.startLine >= s.startLine && own.endLine <= s.endLine)) return false;
      const onEdge = line === s.startLine || line === s.endLine;
      if (!onEdge) return true;
      if (ev.type === 'call') return s.text.includes(`${calleeName(ev.callee)}(`);
      // `upload(path, form, (done) => show(done))`: the request is the call of the helper, beside the function it is given
      const wrapper = ev.type === 'http' && ev.wrapper ? this.symById.get(ev.wrapper)?.name : undefined;
      if (wrapper) return new RegExp(`(^|[^\\w$])${wrapper.replace(/\$/g, '\\$')}\\s*[(<]`).test(s.text);
      return s.startLine === s.endLine;
    });
    const s = inside.sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0];
    if (!s) return null;
    const id = storedId(path, s);
    const known = this.storedByScope.get(owner) ?? [];
    if (!s.argument && !known.some((k) => k.scopeId === id)) this.storedByScope.set(owner, [...known, { name: s.name, scopeId: id }]);
    this.storedOwner.set(id, owner);
    return id;
  }

  storedIn(scopeId: string): { name: string; scopeId: string }[] {
    this.events(scopeId);
    return this.storedByScope.get(scopeId) ?? [];
  }

  resolveCall(ownerId: string, f: ParsedFile, callee: string, resolvedSymbolId: string | null): CallTarget {
    return this.targets.resolve(ownerId, f, callee, resolvedSymbolId);
  }

  /** Call events of a file: what each call runs, and the functions behind an agent graph or a computed choice. */
  private callEvents(f: ParsedFile): { line: number; from: string | null; ev: FactEvent }[] {
    // The parser marks member calls whose receiver is a builtin (new Map(), {}, []) or an instance of an
    // external package (redis client, ...). Those must never be bound to a project function by name.
    const nonProject = new Set(((f.extra?.nonProjectReceiverCalls as { line: number; callee: string }[] | undefined) ?? []).map((x) => `${x.line}:${x.callee}`));
    const text = this.texts.get(f.path) ?? '';
    const loaded = text.includes('import(') ? namesFromComputedImports(text, [...this.fileByPath.keys()]) : new Map<string, string>();
    const browser = languageFamily(f.path) === 'javascript';
    const out: { line: number; from: string | null; ev: FactEvent }[] = [];
    for (const c of f.calls) {
      const from = c.fromSymbolId;
      const owner = this.ownerOf(f.path, c.line, from);
      const known = c.resolvedSymbolId ?? c.handedInSymbolId ?? null;
      const runsParam = c.calleeParam !== undefined && /^[\w$]+$/.test(c.callee);
      const r = !known && (runsParam || nonProject.has(`${c.line}:${c.callee}`)) ? { target: null, resolution: 'none' as const } : this.resolveCall(owner, f, c.callee, known);
      const target = r.target ?? this.loadedFunction(loaded.get(c.callee));
      const page = browser && !target ? openedPage(f, c.callee, c.argsPreview) : undefined;
      const checked = target ? null : serviceCheckedBy(f, c.callee);
      const service = target ? null : downloadedFrom(f, c.callee);
      if (page) out.push({ line: c.line, from, ev: { type: 'open', line: c.line, target: page.target } });
      else if (service) out.push({ line: c.line, from, ev: { type: 'http', line: c.line, method: 'GET', url: null, via: c.callee, service } });
      else if (checked) {
        const sites = this.clients.sitesOf(owner, c.callee, c.line);
        for (const site of sites) {
          const onlyWhen = sites.length > 1 ? { onlyWhen: `the client is made ${site === null ? 'without' : 'with'} an address of its own` } : {};
          out.push({ line: c.line, from, ev: { type: 'http', line: c.line, method: 'GET', url: null, via: c.callee, ...(site === undefined ? {} : { service: site ?? checked }), ...onlyWhen } });
        }
      }
      else out.push({ line: c.line, from, ev: callEvent(c, target ? { ...r, target, resolution: r.target ? r.resolution : 'static' } : r) });
      if (target) continue;
      for (const ev of [...this.servers.eventsOf(f, c), ...this.graphNodes(f, text, c, owner), ...this.methodsOfResult(f, c, owner), ...this.functionsInVariable(f, c, owner)]) out.push({ line: c.line, from, ev });
    }
    for (const d of f.dynamic) {
      const choice = optionsOf(d.description);
      if (!choice) continue;
      const owner = this.ownerOf(f.path, d.line, null);
      // which one runs depends on a position in a list: none of them can be said to run
      const candidates = choice.options.flatMap((name) => this.resolveCall(owner, f, name, null).target ?? []);
      out.push({ line: d.line, from: null, ev: { type: 'call', line: d.line, callee: `[${choice.options.join(', ')}][${choice.by}]`, target: null, resolution: 'none', candidates } });
    }
    return out;
  }

  private loadedFunction(place: string | undefined): string | null {
    const id = place ? `sym:${place}` : '';
    return this.symById.has(id) ? id : null;
  }

  /** `const send = options.send ?? defaultSend; send(x)`: the functions of the project the variable can hold */
  private functionsInVariable(f: ParsedFile, c: ParsedCall, owner: string): CallEvent[] {
    const scope = this.symById.get(owner);
    if (!scope || c.calleeParam || !/^[A-Za-z_$][\w$]*$/.test(c.callee) || this.params(owner).includes(c.callee)) return [];
    const value = this.assignedIn(f.path, c.callee, scope.startLine, c.line);
    if (!value || !/^[\w$.\s?|:]+;?\s*$/.test(value) || !/\?\?|\|\||\?/.test(value)) return [];
    const found = new Map(value.split(/[^\w$.]+/).flatMap((name): [string, string][] => {
      const target = /^[A-Za-z_$]/.test(name) ? this.functionNamed(f, owner, name) : null;
      return target ? [[target, name]] : [];
    }));
    const options = [...found.values()];
    return [...found].map(([target, option]) => ({
      type: 'call', line: c.line, callee: c.callee, args: c.argsPreview, target, resolution: 'inferred', ...(options.length > 1 ? { choice: { by: c.callee, receiver: c.callee, options, option, line: c.line } } : {}),
    }));
  }

  /** a function by its name, or the one a constant was given: `export const send = makeSender(false)` */
  private functionNamed(f: ParsedFile, owner: string, name: string): string | null {
    const id = this.resolveCall(owner, f, name, null).target;
    const symbol = id ? this.symById.get(id) : this.constantNamed(f, name);
    if (!symbol) return null;
    if (symbol.kind === 'function' || symbol.kind === 'method') return symbol.id;
    const maker = /=\s*([A-Za-z_$][\w$]*)\(/.exec(this.lineText(symbol.path, symbol.startLine) ?? '')?.[1];
    const home = this.fileByPath.get(symbol.path);
    const made = this.symById.get((maker && home && this.resolveCall(`mod:${symbol.path}`, home, maker, null).target) || '');
    if (!made) return null;
    const returned = storedFunctions(this.fileByPath.get(made.path)!, this.texts.get(made.path) ?? '').find((s) => s.name === '' && !s.argument && s.startLine >= made.startLine && s.endLine <= made.endLine);
    return returned ? storedId(made.path, returned) : null;
  }

  private constantNamed(f: ParsedFile, name: string): SymbolInfo | undefined {
    const from = [f.path, ...f.imports.flatMap((i) => (i.resolvedPath && i.names.includes(name) ? [i.resolvedPath] : []))];
    return from.flatMap((path) => this.symbolsInFile(path)).find((s) => s.name === name && (s.kind === 'constant' || s.kind === 'variable'));
  }

  /** `build_system(name).answer(q)`: the method of every class the function is seen to create and return */
  private methodsOfResult(f: ParsedFile, c: ParsedCall, owner: string): CallEvent[] {
    const [, maker, method] = /^([\w$.]+)\(\.\.\.\)\.([\w$]+)$/.exec(c.callee) ?? [];
    const made = maker ? this.resolveCall(owner, f, maker, null).target : null;
    const fn = made ? this.symById.get(made) : undefined;
    const home = fn && this.fileByPath.get(fn.path);
    if (!fn || !home || fn.kind === 'class') return [];
    const returned = new Set<string>();
    for (let line = fn.startLine; line <= fn.endLine; line++) {
      const name = /\breturn\s+(?:await\s+)?(?:new\s+)?([A-Z][\w$]*)\(/.exec(this.lineText(fn.path, line) ?? '')?.[1];
      if (name) returned.add(name);
    }
    const methods = [...returned].flatMap((name) => {
      const cls = this.symById.get(this.resolveCall(fn.id, home, name, null).target ?? '');
      const own = cls?.kind === 'class' ? this.symbolsInFile(cls.path).find((s) => s.parentId === cls.id && s.name === method) : undefined;
      return own ? [{ name, id: own.id }] : [];
    });
    const known = this.pickOf(owner, `${maker}()`, c.line) ?? undefined;
    const possible = known ? methods.filter((m) => known.when.has(m.name)) : methods;
    const choice: Omit<Choice, 'option'> = { by: `${maker}().${method}`, receiver: `${maker}()`, options: possible.map((m) => m.name), line: c.line, known };
    return possible.map((m): CallEvent => ({
      type: 'call', line: c.line, callee: `${m.name}.${method}`, args: `${maker}()`, target: m.id, resolution: 'static', ...(possible.length > 1 ? { choice: { ...choice, option: m.name } } : {}),
    }));
  }

  /** the project functions behind `GRAPH.invoke(...)`, in the order the graph reaches them */
  private graphNodes(f: ParsedFile, text: string, c: ParsedCall, owner: string): CallEvent[] {
    const segs = calleeSegments(c.callee);
    const imported = segs.length === 2 ? f.imports.find((i) => i.resolvedPath && i.names.includes(segs[0]))?.resolvedPath : undefined;
    const home = (imported && this.fileByPath.get(imported)) || f;
    const range = (name: string) => (this.symsByFile.get(home.path) ?? []).find((s) => s.name === name && s.endLine > s.startLine) ?? null;
    const graph = graphRunBy(home, home === f ? text : (this.texts.get(home.path) ?? ''), segs, range);
    return graph ? this.graphCalls(home, graph, c.line, owner) : [];
  }

  /** every node of a graph as a call, in the order the graph reaches them, each followed by the router behind it */
  graphCalls(home: ParsedFile, graph: LangGraphGraph, line: number, owner: string): CallEvent[] {
    const at = (l: number | null) => (l ? this.ownerOf(home.path, l, null) : owner);
    const wayOn: WayOn = {
      answersOf: (router, id) => this.writtenAnswers(id ?? this.resolveCall(at(graph.line), home, router, null).target),
      picksItself: (node) => {
        const fn = this.symById.get(node.handlerSymbolId ?? this.resolveCall(at(node.line), home, node.handler ?? node.name, null).target ?? '');
        return fn !== undefined && this.linesOf(fn).some((l) => /\bgoto\s*=/.test(l));
      },
    };
    const routers = new Map(graph.edges.flatMap((e) => (e.router ? [[e.router, e] as const] : [])));
    return new GraphRun(graph, wayOn).visits.flatMap((visit): CallEvent[] => {
      const { node, when } = visit;
      const r = this.resolveCall(at(node.line), home, node.handler ?? node.name, node.handlerSymbolId);
      const router = [...routers.values()].find((e) => e.from === node.name);
      const picks = router && this.resolveCall(at(router.line), home, router.router!, router.routerSymbolId).target;
      return [
        { type: 'call', line, callee: node.handler ?? node.name, target: r.target, resolution: r.resolution, visit, place: { path: home.path, line: node.line ?? graph.line ?? 1 } },
        ...(picks ? [{ type: 'call' as const, line, callee: router.router!, target: picks, resolution: 'static' as const, ...(when ? { onlyWhen: when } : {}) }] : []),
      ];
    });
  }

  private linesOf(fn: SymbolInfo): string[] {
    return Array.from({ length: fn.endLine - fn.startLine + 1 }, (_, i) => this.lineText(fn.path, fn.startLine + i) ?? '');
  }

  /** `return "tools" if calls else END`: the names a function answers with; null when one of its answers is not written down */
  private writtenAnswers(id: string | null): string[] | null {
    const fn = this.symById.get(id ?? '');
    const answers = fn ? this.linesOf(fn).flatMap((l) => /(?:^|[\s:])return\s+([^#]+)/.exec(l)?.[1].trim() ?? []) : [];
    const names = answers.map((a) => a.split(/\s+if\s.+?\selse\s+/).map((x) => /^(?:"([^"]*)"|'([^']*)'|(END))$/.exec(x.trim())?.slice(1).find(Boolean)));
    return names.length && names.every((n) => n.every((x) => x !== undefined)) ? [...new Set(names.flat() as string[])] : null;
  }
}

const storedId = (path: string, s: StoredFunction): string => `stored:${path}:${s.startLine}-${s.endLine}:${s.argument ? `what ${s.argument.call}() is given` : s.name}`;

/** how far above its use a statement is looked for outside of functions */
/** a folder named after the file of the program itself */
const OWN_PLACE = /import\.meta\.(url|dirname|filename)|__dirname|__filename|__file__/;
const MAX_STATEMENT_LINES = 30;
/** lines between the name of a call and one of its arguments */
const MAX_CALL_LINES = 40;

/**
 * An arrow function given to a function of the project runs when that function calls it: the call hands it over like
 * any named function. Given to a library, it is taken to run there, and its facts stay where they are written.
 */
function handedToProject(calls: { line: number; ev: FactEvent }[], stored: StoredFunction[], path: string, isProjectName: (call: string) => boolean): StoredFunction[] {
  return stored.filter((s) => {
    if (!s.argument) return true;
    const { call, index, line } = s.argument;
    const at = calls
      .map((c) => c.ev)
      .filter((ev): ev is CallEvent => ev.type === 'call' && ev.target !== null && !ev.choice && ev.line !== null && ev.line <= line && line - ev.line <= MAX_CALL_LINES && calleeName(ev.callee) === call)
      .sort((a, b) => b.line! - a.line!)[0];
    // a bare name that is neither built in nor imported from a library belongs to the project, even when it is not found
    if (!at) return isProjectName(call);
    at.passes = [...(at.passes ?? []), { index, name: null, symbolId: storedId(path, s) }];
    return true;
  });
}

/** `return Streamed(\n  work(),\n)`: what stands in the brackets of an answer runs before it is sent */
function answersLast(events: FactEvent[], endOf: (line: number) => number): void {
  for (let i = events.length - 1; i >= 0; i--) {
    const answer = events[i];
    if (answer.type !== 'response' || answer.line === null) continue;
    const end = endOf(answer.line);
    const last = end > answer.line ? events.findLastIndex((e) => e.type === 'call' && e.line !== null && e.line > answer.line! && e.line <= end) : -1;
    if (last > i) events.splice(last, 0, ...events.splice(i, 1));
  }
}

function callEvent(c: ParsedCall, r: CallTarget): CallEvent {
  return {
    type: 'call',
    line: c.line,
    callee: c.callee,
    target: r.target,
    resolution: r.resolution,
    ...(r.candidates ? { candidates: r.candidates } : {}),
    ...(r.rationale ? { rationale: r.rationale } : {}),
    ...(c.argsPreview ? { args: c.argsPreview } : {}),
    ...(c.isAwait ? { isAwait: true } : {}),
    ...(c.passes ? { passes: c.passes } : {}),
    ...(c.calleeParam ? { param: c.calleeParam } : {}),
  };
}

/** `client.models.retrieve(...)` asks the AI service whether a key works; nothing is sent to a model */
function serviceCheckedBy(f: ParsedFile, callee: string): string | null {
  if (!/\.models\.(retrieve|list)$/.test(callee)) return null;
  const services = new Set(f.imports.flatMap((i) => (i.packageName ? (resourceForServicePackage(i.packageName) ?? []) : [])).filter((s) => s.kind === 'ai-service').map((s) => s.name));
  return services.size === 1 ? [...services][0] : null;
}

/** `snapshot_download(model)`: a library function that only exists to fetch files from its service */
function downloadedFrom(f: ParsedFile, callee: string): string | null {
  const name = calleeName(callee);
  const isImported = f.imports.some((i) => i.packageName === 'huggingface_hub' || i.specifier === 'huggingface_hub');
  return isImported && /^(snapshot_download|hf_hub_download)$/.test(name) ? (resourceForAiProvider('huggingface')?.name ?? null) : null;
}

/** `[welcome, askKey][step](...)`: the functions are written down, only the pick happens while running */
function optionsOf(description: string): { by: string; options: string[] } | null {
  const m = /^computed member call: \[([\w$\s,]+)\]\[(.+)\]\(/.exec(description);
  return m ? { by: m[2], options: m[1].split(',').map((x) => x.trim()).filter(Boolean) } : null;
}
