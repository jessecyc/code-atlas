/**
 * FactProvider over parser facts (analysis time).
 *
 * Attributes every per-file fact (calls, data access, HTTP, AI, messaging, branches,
 * throws, dynamic constructs) to the innermost enclosing scope, and resolves call
 * targets in a fixed order of confidence:
 *   1. parser/builder resolution (ParsedCall.resolvedSymbolId, SymbolInfo.calls)   -> static
 *   2. same-class method (this./self.), same-file function, imported name          -> static
 *   3. method name defined once in the project / receiver name matches its class   -> inferred (with rationale)
 */
import type { ParsedConditional, ParsedFile, ParsedImport, ParsedTryRegion, SymbolInfo } from '@codeatlas/shared';
import { calleeSegments, isBuiltinRoot, isNoiseMember } from './classify.js';
import { paramsFromSignature } from './text.js';
import { compareEvents, type CallEvent, type CatchRecord, type ErrorHandlerInfo, type FactEvent, type FactProvider, type Scope } from './types.js';

const CALLABLE_KINDS = new Set(['function', 'method', 'class', 'route-handler', 'component', 'variable', 'constant']);

function baseNameNoExt(p: string): string {
  const b = p.split('/').pop() ?? p;
  return b.replace(/\.[^.]+$/, '').toLowerCase();
}

export class ParsedFactProvider implements FactProvider {
  readonly origin = 'parsed' as const;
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
  private readonly handlers: ErrorHandlerInfo[] = [];

  constructor(
    readonly revisionId: string,
    parsed: ParsedFile[],
    symbols: Map<string, SymbolInfo>,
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

  /** "inline:<path>:<start>-<end>" = an inline (anonymous) handler whose extent was inferred */
  private inline(scopeId: string): { path: string; start: number; end: number } | null {
    const m = /^inline:(.+):(\d+)-(\d+)$/.exec(scopeId);
    return m ? { path: m[1], start: Number(m[2]), end: Number(m[3]) } : null;
  }

  scope(scopeId: string): Scope | null {
    const inl = this.inline(scopeId);
    if (inl) {
      if (!this.fileByPath.has(inl.path)) return null;
      return {
        id: scopeId,
        path: inl.path,
        name: 'inline handler',
        qualifiedName: `<inline handler at line ${inl.start}>`,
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
        endLine: this.moduleEnd.get(path) ?? 1,
        isModule: true,
      };
    }
    const s = this.symById.get(scopeId);
    if (!s) return null;
    return { id: s.id, path: s.path, name: s.name, qualifiedName: s.qualifiedName, startLine: s.startLine, endLine: s.endLine, symbol: s, isModule: false };
  }

  events(scopeId: string): FactEvent[] {
    const inl = this.inline(scopeId);
    if (inl) return this.events(`mod:${inl.path}`).filter((e) => e.line !== null && e.line >= inl.start && e.line <= inl.end);
    const path = scopeId.startsWith('mod:') ? scopeId.slice(4) : this.symById.get(scopeId)?.path;
    if (path) this.indexFile(path);
    return this.eventsByScope.get(scopeId) ?? [];
  }

  catches(scopeId: string): CatchRecord[] {
    const inl = this.inline(scopeId);
    if (inl) return this.catches(`mod:${inl.path}`).filter((c) => c.line >= inl.start && c.line <= inl.end);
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
    if (inl) return (this.conditionals(`mod:${inl.path}`) ?? []).filter((c) => c.line >= inl.start && c.line <= inl.end);
    this.indexFile(f.path);
    return this.condsByScope.get(scopeId) ?? [];
  }

  tryRegions(scopeId: string): ParsedTryRegion[] | null {
    const path = this.pathOfScope(scopeId);
    const f = path ? this.fileByPath.get(path) : undefined;
    if (!f || !f.tryRegions) return null;
    const inl = this.inline(scopeId);
    if (inl) return (this.tryRegions(`mod:${inl.path}`) ?? []).filter((t) => t.tryStart >= inl.start && t.tryStart <= inl.end);
    this.indexFile(f.path);
    return this.triesByScope.get(scopeId) ?? [];
  }

  params(scopeId: string): string[] {
    return paramsFromSignature(this.symById.get(scopeId)?.signature);
  }

  errorHandlers(): ErrorHandlerInfo[] {
    return this.handlers;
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
      const pkg = (imp.packageName ?? imp.specifier).toLowerCase();
      const last = pkg.split('/').pop() ?? pkg;
      const compact = last.replace(/[^a-z0-9]/g, '');
      return pkg === id || last === id || compact === id.replace(/[^a-z0-9]/g, '') || imp.specifier.toLowerCase() === id;
    });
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

    // The parser marks member calls whose receiver is a builtin (new Map(), {}, []) or an instance of an
    // external package (redis client, ...). Those must never be bound to a project function by name.
    const nonProject = new Set(
      ((f.extra?.nonProjectReceiverCalls as { line: number; callee: string }[] | undefined) ?? []).map((x) => `${x.line}:${x.callee}`),
    );
    for (const c of f.calls) {
      const owner = this.ownerOf(path, c.line, c.fromSymbolId);
      const r =
        !c.resolvedSymbolId && nonProject.has(`${c.line}:${c.callee}`)
          ? { target: null, resolution: 'none' as const }
          : this.resolveCall(owner, f, c.callee, c.resolvedSymbolId);
      const ev: CallEvent = { type: 'call', line: c.line, callee: c.callee, target: r.target, resolution: r.resolution };
      if (r.candidates) ev.candidates = r.candidates;
      if (r.rationale) ev.rationale = r.rationale;
      if (c.argsPreview) ev.args = c.argsPreview;
      if (c.isAwait) ev.isAwait = true;
      this.push(owner, ev);
      touched.add(owner);
      seen(c.line);
    }
    for (const h of f.httpCalls) {
      const owner = this.ownerOf(path, h.line, h.fromSymbolId);
      this.push(owner, { type: 'http', line: h.line, method: h.method, url: h.url, via: h.via });
      touched.add(owner);
      seen(h.line);
    }
    for (const d of f.dataAccess) {
      const owner = this.ownerOf(path, d.line, d.fromSymbolId);
      this.push(owner, { type: 'data', line: d.line, access: d.kind, target: d.target, statement: d.statement, via: d.via });
      touched.add(owner);
      seen(d.line);
    }
    for (const a of f.aiCalls) {
      const owner = this.ownerOf(path, a.line, a.fromSymbolId);
      this.push(owner, { type: 'ai', line: a.line, provider: a.provider, operation: a.operation });
      touched.add(owner);
      seen(a.line);
    }
    for (const m of f.messaging) {
      const owner = this.ownerOf(path, m.line, m.fromSymbolId);
      this.push(owner, { type: 'messaging', line: m.line, kind: m.kind, channel: m.channel, via: m.via });
      touched.add(owner);
      seen(m.line);
    }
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
      const owner = this.ownerOf(path, d.line, null);
      this.push(owner, { type: 'dynamic', line: d.line, description: d.description });
      touched.add(owner);
      seen(d.line);
    }
    for (const s of this.symsByFile.get(path) ?? []) seen(s.endLine);
    this.moduleEnd.set(path, maxLine);

    // Resolved calls known only at symbol level (no call-site record): keep them, line unknown.
    for (const s of this.symsByFile.get(path) ?? []) {
      if (!s.calls.length) continue;
      const evs = this.eventsByScope.get(s.id) ?? [];
      const have = new Set(evs.filter((e): e is CallEvent => e.type === 'call' && !!e.target).map((e) => e.target!));
      for (const t of s.calls) {
        if (have.has(t) || !this.symById.has(t)) continue;
        have.add(t);
        this.push(s.id, { type: 'call', line: null, callee: this.symById.get(t)!.name, target: t, resolution: 'static' });
        touched.add(s.id);
      }
    }

    for (const scopeId of touched) {
      const evs = this.eventsByScope.get(scopeId) ?? [];
      // An unresolved call on the same line as a data/HTTP/AI/messaging fact is that fact.
      const factLines = new Set(evs.filter((e) => e.type === 'data' || e.type === 'http' || e.type === 'ai' || e.type === 'messaging').map((e) => e.line));
      // an HTTP call to a model provider's URL is also recorded as an AI call: keep the AI fact only
      const aiLines = new Set(evs.filter((e) => e.type === 'ai').map((e) => e.line));
      const kept = evs.filter(
        (e) => !(e.type === 'call' && e.resolution === 'none' && e.line !== null && factLines.has(e.line)) && !(e.type === 'http' && aiLines.has(e.line)),
      );
      kept.sort(compareEvents);
      this.eventsByScope.set(scopeId, kept);
    }
  }

  // -------------------------------------------------------------------------
  // Call resolution
  // -------------------------------------------------------------------------

  private findIn(path: string, name: string, parentId?: string): SymbolInfo | undefined {
    const list = (this.symsByFile.get(path) ?? []).filter((s) => s.name === name && CALLABLE_KINDS.has(s.kind));
    if (parentId !== undefined) return list.find((s) => s.parentId === parentId);
    return list.find((s) => !s.parentId || !this.symById.get(s.parentId) || this.symById.get(s.parentId)!.kind === 'module') ?? list[0];
  }

  private importFor(f: ParsedFile, root: string): ParsedImport | undefined {
    return f.imports.find((imp) => {
      if (!imp.resolvedPath || imp.isExternal) return false;
      if (imp.names.includes(root)) return true;
      const spec = imp.specifier.split(/[/.]/).filter(Boolean).pop()?.toLowerCase();
      return baseNameNoExt(imp.resolvedPath) === root.toLowerCase() || spec === root.toLowerCase();
    });
  }

  resolveCall(
    ownerId: string,
    f: ParsedFile,
    callee: string,
    resolvedSymbolId: string | null,
  ): { target: string | null; resolution: CallEvent['resolution']; candidates?: string[]; rationale?: string } {
    if (resolvedSymbolId && this.symById.has(resolvedSymbolId)) return { target: resolvedSymbolId, resolution: 'static' };
    const segs = calleeSegments(callee);
    if (!segs.length) return { target: null, resolution: 'none' };
    const name = segs[segs.length - 1];
    const root = segs[0];
    const owner = this.symById.get(ownerId);

    // 1. symbol-level resolved calls with a matching name
    if (owner) {
      for (const t of owner.calls) {
        const ts = this.symById.get(t);
        if (ts && ts.name === name) return { target: t, resolution: 'static' };
      }
    }
    // 2a'. cls(...) inside a classmethod constructs the enclosing class
    if (root === 'cls' && segs.length === 1 && owner?.parentId && this.symById.get(owner.parentId)?.kind === 'class') {
      return { target: owner.parentId, resolution: 'static' };
    }
    // 2a. this.method() / self.method()
    if ((root === 'this' || root === 'self') && segs.length === 2 && owner) {
      const classId = owner.kind === 'class' ? owner.id : owner.parentId;
      if (classId) {
        const m = this.findIn(owner.path, name, classId);
        if (m) return { target: m.id, resolution: 'static' };
      }
    }
    // 2b. bare identifier: same file, then imported by name
    if (segs.length === 1) {
      const local = this.findIn(f.path, name);
      if (local && local.id !== ownerId) return { target: local.id, resolution: 'static' };
      for (const imp of f.imports) {
        if (!imp.resolvedPath || imp.isExternal || !imp.names.includes(name)) continue;
        const t = this.findIn(imp.resolvedPath, name);
        if (t) return { target: t.id, resolution: 'static' };
        // default import bound to this name: the file's single exported function
        const exported = (this.symsByFile.get(imp.resolvedPath) ?? []).filter((s) => s.exported && CALLABLE_KINDS.has(s.kind) && !s.parentId);
        if (exported.length === 1) return { target: exported[0].id, resolution: 'static' };
      }
      if (local && local.id === ownerId) return { target: local.id, resolution: 'static' }; // direct recursion
    }
    // 2c. module.member() / Class.member() on an imported or local module/class
    if (segs.length >= 2 && root !== 'this' && root !== 'self') {
      const imp = this.importFor(f, root);
      if (imp?.resolvedPath) {
        const t = this.findIn(imp.resolvedPath, name);
        if (t) return { target: t.id, resolution: 'static' };
        const cls = this.findIn(imp.resolvedPath, root);
        if (cls) {
          const m = this.findIn(imp.resolvedPath, name, cls.id);
          if (m) return { target: m.id, resolution: 'static' };
        }
      }
      const localClass = (this.symsByFile.get(f.path) ?? []).find((s) => s.name === root && s.kind === 'class');
      if (localClass) {
        const m = this.findIn(f.path, name, localClass.id);
        if (m) return { target: m.id, resolution: 'static' };
      }
    }
    // 3. receiver type unknown: infer from the project's method names (labelled inferred)
    if (segs.length >= 2 && !isBuiltinRoot(root) && !this.isExternalRoot(f.path, root)) {
      const candidates = (this.symsByName.get(name) ?? []).filter((s) => s.kind === 'method' || s.kind === 'function');
      if (candidates.length) {
        const receiver = segs[segs.length - 2].replace(/^_+/, '').toLowerCase();
        const byReceiver = candidates.filter((c) => {
          const parent = c.parentId ? this.symById.get(c.parentId) : undefined;
          const owners = [parent?.name ?? '', baseNameNoExt(c.path)].map((x) => x.toLowerCase().replace(/[^a-z0-9]/g, ''));
          const r = receiver.replace(/[^a-z0-9]/g, '');
          return r.length >= 2 && owners.some((o) => o && (o.includes(r) || r.includes(o)));
        });
        // a name-only match to the calling function itself through another receiver (`this.entries.set`
        // inside `set`) would fabricate a recursion: such calls stay unresolved
        if (byReceiver.length === 1 && byReceiver[0].id !== ownerId) {
          return {
            target: byReceiver[0].id,
            resolution: 'inferred',
            rationale: `Receiver \`${segs.slice(0, -1).join('.')}\` has no static type; matched \`${byReceiver[0].qualifiedName}\` because its class/module name matches the receiver name.`,
          };
        }
        if (candidates.length === 1 && candidates[0].id !== ownerId && !isNoiseMember(name)) {
          return {
            target: candidates[0].id,
            resolution: 'inferred',
            rationale: `Receiver \`${segs.slice(0, -1).join('.')}\` has no static type; \`${name}\` is defined only once in the project (${candidates[0].qualifiedName}).`,
          };
        }
        if (candidates.length > 1 && !isNoiseMember(name)) {
          return { target: null, resolution: 'none', candidates: candidates.slice(0, 5).map((c) => c.id) };
        }
      }
    }
    return { target: null, resolution: 'none' };
  }
}
