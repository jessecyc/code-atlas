/**
 * Cross-file post-pass. Runs after every file has been parsed and:
 *  1. composes route prefixes through mounts (app.use('/api/tasks', tasksRouter),
 *     include_router(prefix=...), register_blueprint(url_prefix=...), Django include()),
 *  2. renames synthetic inline-handler symbols to their final "METHOD /full/path handler" names,
 *  3. resolves pending handler references (route / job / CLI / UI / consumer callbacks),
 *  4. resolves calls to symbol ids (same file, imports, module-qualified calls,
 *     this./self. methods incl. base classes, typed fields / instances),
 *  5. substitutes imported string constants (topics), infers SQL drivers for data access
 *     through imported db handles, marks redis lists used as queues,
 *  6. follows values across functions and files for the steps in their own modules: web
 *     addresses (requests.ts), answers (answers.ts), started programs (programs.ts),
 *     AI calls (aiCalls.ts), controls (controls.ts), served imports (servedImports.ts).
 *
 * Everything here is static inference over parsed syntax; nothing is executed.
 */
import type { ManifestInfo, ParsedDataAccess, ParsedFile, ParsedMessaging, ParsedRoute, SymbolInfo } from '@codeatlas/shared';
import { settleAiCalls } from './aiCalls.js';
import { settleAnswers } from './answers.js';
import type { CallSite, PackageOrigin, Project } from './callers.js';
import { joinRoutePath, pushUnique, returnTypeOf, symId, uniqueQName } from './common.js';
import { USER_EVENTS } from './controlTypes.js';
import { settleControls } from './controls.js';
import { CONTEXT, type FileLink, type ImportBinding, type MountMeta, type MutationTarget, type ParseUnit, type RouteMeta } from './linkTypes.js';
import { PackageTracer } from './packages.js';
import { settleTemplates } from './templates.js';
import { settleStarts } from './programs.js';
import { settleRequests } from './requests.js';
import { PY_STDLIB, isNodeBuiltin, type ResolverContext } from './resolve.js';
import { servedImports } from './servedImports.js';
import { settleServices, settleStores } from './stores.js';
import { ValueReader, openPlace, textVal, type NameResolver, type Place, type Val } from './values.js';

export interface Unit {
  pf: ParsedFile;
  link: FileLink;
  byQName: Map<string, SymbolInfo>;
  byId: Map<string, SymbolInfo>;
}

export type Ref =
  | { kind: 'symbol'; unit: Unit; sym: SymbolInfo }
  | { kind: 'module'; unit: Unit }
  | { kind: 'instance'; unit: Unit; cls: SymbolInfo }
  | { kind: 'var'; unit: Unit; name: string }
  /** the object a project function returns: `const actions = useActions()` */
  | { kind: 'result'; unit: Unit; of: SymbolInfo }
  | { kind: 'defaultObject'; unit: Unit };

const MAX_DEPTH = 12;

// ---------------------------------------------------------------------------
// builtin / library call filters for SymbolInfo.unresolvedCalls
// ---------------------------------------------------------------------------

const JS_ROOTS = new Set(['console', 'JSON', 'Math', 'Object', 'Array', 'Promise', 'Number', 'String', 'Boolean', 'Date', 'Reflect', 'Symbol', 'Intl', 'Buffer', 'process', 'window', 'document', 'globalThis', 'navigator', 'location', 'history', 'performance', 'Atomics', 'BigInt', 'URL', 'URLSearchParams', 'crypto', 'super', 'module', 'exports', 'require', 'import']);
const JS_FUNCS = new Set(['parseInt', 'parseFloat', 'isNaN', 'isFinite', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'structuredClone', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'require', 'fetch', 'alert', 'confirm', 'prompt', 'atob', 'btoa', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'RegExp', 'URL', 'URLSearchParams', 'Promise', 'Array', 'Object', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'FormData', 'Headers', 'Request', 'Response', 'AbortController', 'TextEncoder', 'TextDecoder', 'Event', 'CustomEvent', 'Blob', 'File', 'FileReader', 'Image', 'WebSocket', 'Proxy', 'Uint8Array', 'Int32Array', 'Float32Array', 'Float64Array', 'ArrayBuffer', 'DataView', 'eval', 'Function', 'XMLHttpRequest', 'MutationObserver', 'IntersectionObserver', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'Intl.NumberFormat', 'Intl.DateTimeFormat']);
const JS_METHODS = new Set(['push', 'pop', 'shift', 'unshift', 'map', 'filter', 'reduce', 'reduceRight', 'forEach', 'find', 'findIndex', 'findLast', 'findLastIndex', 'some', 'every', 'includes', 'indexOf', 'lastIndexOf', 'join', 'split', 'slice', 'splice', 'concat', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'replace', 'replaceAll', 'startsWith', 'endsWith', 'match', 'matchAll', 'charAt', 'charCodeAt', 'substring', 'substr', 'padStart', 'padEnd', 'repeat', 'at', 'flat', 'flatMap', 'fill', 'sort', 'toSorted', 'reverse', 'keys', 'values', 'entries', 'then', 'catch', 'finally', 'toString', 'toFixed', 'toISOString', 'toJSON', 'toLocaleString', 'toLocaleDateString', 'toLocaleTimeString', 'getTime', 'getFullYear', 'getMonth', 'getDate', 'getDay', 'getHours', 'getMinutes', 'getSeconds', 'valueOf', 'hasOwnProperty', 'bind', 'call', 'apply', 'preventDefault', 'stopPropagation', 'querySelector', 'querySelectorAll', 'getElementById', 'getElementsByClassName', 'createElement', 'createTextNode', 'appendChild', 'append', 'prepend', 'removeChild', 'remove', 'replaceChildren', 'insertBefore', 'insertAdjacentHTML', 'setAttribute', 'getAttribute', 'removeAttribute', 'addEventListener', 'removeEventListener', 'toggle', 'contains', 'closest', 'focus', 'blur', 'reset', 'json', 'text', 'blob', 'arrayBuffer', 'formData', 'clone', 'test', 'localeCompare', 'normalize', 'codePointAt', 'isArray', 'from', 'of', 'assign', 'freeze', 'stringify', 'parse', 'log', 'warn', 'error', 'info', 'debug', 'trace', 'dir', 'table', 'time', 'timeEnd', 'has', 'size', 'clear', 'delete', 'add', 'set', 'get', 'next', 'resolve', 'reject', 'all', 'allSettled', 'race', 'any', 'emit', 'on', 'once', 'off', 'status', 'send', 'sendStatus', 'end', 'header', 'setHeader', 'type', 'redirect', 'render', 'cookie', 'clearCookie', 'code', 'write', 'writeHead', 'pipe', 'abort', 'dispatchEvent', 'scrollIntoView', 'click', 'select', 'requestSubmit', 'checkValidity', 'reportValidity', 'item']);
const PY_BUILTINS = new Set(['print', 'len', 'range', 'str', 'int', 'float', 'bool', 'list', 'dict', 'set', 'tuple', 'frozenset', 'bytes', 'bytearray', 'isinstance', 'issubclass', 'enumerate', 'zip', 'sorted', 'reversed', 'min', 'max', 'sum', 'any', 'all', 'abs', 'round', 'map', 'filter', 'iter', 'next', 'super', 'getattr', 'setattr', 'hasattr', 'delattr', 'type', 'repr', 'format', 'vars', 'id', 'hash', 'open', 'input', 'callable', 'divmod', 'pow', 'chr', 'ord', 'hex', 'oct', 'bin', 'object', 'property', 'staticmethod', 'classmethod', 'globals', 'locals', 'dir', 'help', 'exec', 'eval', 'compile', 'memoryview', 'slice', 'complex', 'ValueError', 'TypeError', 'KeyError', 'IndexError', 'RuntimeError', 'Exception', 'NotImplementedError', 'AttributeError', 'StopIteration', 'FileNotFoundError', 'OSError', 'IOError', 'AssertionError', 'PermissionError', 'TimeoutError', 'ConnectionError', 'ZeroDivisionError', 'ImportError', 'LookupError', 'ArithmeticError', 'UnicodeDecodeError', 'SystemExit', 'KeyboardInterrupt', 'breakpoint', 'aiter', 'anext', '__import__']);
const PY_METHODS = new Set(['append', 'extend', 'insert', 'pop', 'remove', 'clear', 'copy', 'count', 'index', 'sort', 'reverse', 'items', 'keys', 'values', 'get', 'setdefault', 'update', 'popitem', 'join', 'split', 'rsplit', 'splitlines', 'strip', 'lstrip', 'rstrip', 'lower', 'upper', 'title', 'capitalize', 'replace', 'format', 'startswith', 'endswith', 'encode', 'decode', 'find', 'rfind', 'isdigit', 'isalpha', 'isalnum', 'isspace', 'zfill', 'ljust', 'rjust', 'center', 'partition', 'rpartition', 'add', 'discard', 'union', 'intersection', 'difference', 'issubset', 'issuperset', 'debug', 'info', 'warning', 'warn', 'error', 'exception', 'critical', 'log', 'hexdigest', 'digest', 'isoformat', 'strftime', 'strptime', 'timestamp', 'total_seconds', 'group', 'groups', 'groupdict', 'tolist', 'item', 'astype', 'reshape', 'mean', 'std', 'shape', 'head', 'tail', 'fillna', 'dropna', 'reset_index', 'set_index', 'apply', 'copy_', 'close', 'flush', 'readline', 'readlines', 'read', 'write', 'writelines', 'seek', 'tell', '__init__', 'casefold', 'expandtabs', 'translate', 'maketrans']);

/** Builtin (non-project) constructors / literal kinds a receiver can be initialised with (JS and Python). */
const BUILTIN_TYPES = new Set([
  // JavaScript
  'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'Array', 'Object', 'Date', 'URL', 'URLSearchParams', 'Promise', 'AbortController',
  'Headers', 'FormData', 'Request', 'Response', 'RegExp', 'Error', 'EventTarget', 'MessageChannel', 'BroadcastChannel', 'WebSocket',
  'EventSource', 'Worker', 'SharedWorker', 'XMLHttpRequest', 'TextEncoder', 'TextDecoder', 'Uint8Array', 'Int8Array', 'Uint16Array',
  'Int16Array', 'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'ArrayBuffer',
  'SharedArrayBuffer', 'DataView', 'Blob', 'File', 'FileReader', 'Image', 'Proxy', 'MutationObserver', 'IntersectionObserver',
  'ResizeObserver', 'PerformanceObserver', 'Intl.NumberFormat', 'Intl.DateTimeFormat', 'Intl.Collator', 'Intl.PluralRules',
  // Python
  'dict', 'list', 'set', 'tuple', 'frozenset', 'str', 'bytes', 'bytearray', 'OrderedDict', 'defaultdict', 'deque', 'Counter', 'ChainMap',
]);
const PY_BUILTIN_MODULES = new Set(['collections', 'builtins', 'typing']);

/** A member call on a receiver that is not project code (see Linker.classifyReceivers). */
export interface NonProjectReceiverCall {
  line: number;
  /** ParsedCall.callee of the call */
  callee: string;
  /** receiver expression, e.g. "this.entries", "client" */
  receiver: string;
  /** what the receiver was initialised with: "Map", "dict", "redis: createClient" */
  receiverType: string;
  kind: 'builtin' | 'external';
}

function isClassLike(u: Unit, s: SymbolInfo): boolean {
  return s.kind === 'class' || (s.kind === 'component' && (u.link.classBases.has(s.qualifiedName) || u.link.classFields.has(s.qualifiedName) && [...u.byQName.keys()].some((q) => q.startsWith(`${s.qualifiedName}.`) && u.byQName.get(q)?.kind === 'method')));
}

/** every router of the project: the file it is made in, and the routes written on it anywhere */
type RouterNodes = Map<string, { unit: Unit; routes: { meta: RouteMeta; pf: ParsedFile }[] }>;

export class Linker implements Project, NameResolver {
  private readonly units = new Map<string, Unit>();
  private readonly packages = new PackageTracer(this);
  private callers: Map<string, CallSite[]> | null = null;
  readonly values = new ValueReader(this);
  readonly quotes = this.values.withGap('…');

  constructor(
    list: ParseUnit[],
    readonly context: ResolverContext,
  ) {
    for (const pu of list) {
      const u: Unit = { pf: pu.parsed, link: pu.link, byQName: new Map(), byId: new Map() };
      this.index(u);
      this.units.set(pu.parsed.path, u);
    }
  }

  private index(u: Unit): void {
    u.byQName.clear();
    u.byId.clear();
    for (const s of u.pf.symbols) {
      u.byQName.set(s.qualifiedName, s);
      u.byId.set(s.id, s);
    }
  }

  run(): void {
    this.settleForms();
    this.confirmModels(); // before renaming: pending facts carry pre-rename symbol ids
    this.composeRoutes();
    this.renameSynthetic();
    this.resolvePendingRefs();
    servedImports(this);
    settleAiCalls(this); // before the calls: a recognised call is not "unresolved"
    settleStores(this);
    this.resolveCalls();
    settleServices(this); // after the calls: a function of the project is not a service
    this.classifyReceivers();
    this.resolveMainCalls();
    settleTemplates([...this.units.values()], this.context.paths);
    this.substituteConsts();
    this.fixVia();
    this.confirmTransactions();
    this.redisQueues();
    settleRequests(this);
    settleAnswers(this);
    settleStarts(this);
    settleControls(this);
    this.groupCommands();
    for (const u of this.units.values()) markDeletions(u.pf.dataAccess);
  }

  // -------------------------------------------------------------------------
  // reference resolution core
  // -------------------------------------------------------------------------

  private parentOf(u: Unit, s: SymbolInfo): SymbolInfo | null {
    return s.parentId ? u.byId.get(s.parentId) ?? null : null;
  }

  private resolveLocal(u: Unit, name: string, scope: SymbolInfo | null, depth: number): Ref | null {
    if (depth > MAX_DEPTH) return null;
    for (let s = scope; s; s = this.parentOf(u, s)) {
      if (!isClassLike(u, s)) {
        const sym = u.byQName.get(`${s.qualifiedName}.${name}`);
        if (sym) return { kind: 'symbol', unit: u, sym };
      }
      const inst = u.link.instances.get(s)?.get(name);
      const r = inst ? this.classRef(u, inst, s, depth + 1) ?? this.resultRef(u, inst, s, depth + 1) : null;
      if (r) return r;
      const taken = u.link.takenOut.get(s)?.get(name);
      const from = taken ? this.resultRef(u, taken.callee, s, depth + 1) : null;
      if (taken && from) return this.member(from, taken.key, depth + 1);
    }
    const top = u.byQName.get(name);
    if (top) return { kind: 'symbol', unit: u, sym: top };
    const inst = u.link.instances.get(null)?.get(name);
    if (inst && inst !== name) {
      const r = this.classRef(u, inst, null, depth + 1);
      if (r) return r;
    }
    const b = u.link.bindings.get(name);
    if (b) return this.resolveBinding(b, depth + 1);
    for (const sp of u.link.starImports) {
      const t = sp ? this.units.get(sp) : undefined;
      if (!t) continue;
      const r = this.resolveExport(t, name, depth + 1);
      if (r) return r;
    }
    if (u.link.moduleVars.has(name)) return { kind: 'var', unit: u, name };
    return null;
  }

  /** What `useActions()` hands back, when that function returns an object of things made inside it. */
  private resultRef(u: Unit, callee: string, scope: SymbolInfo | null, depth: number): Ref | null {
    if (callee.startsWith(CONTEXT)) return this.contextRef(u, callee.slice(CONTEXT.length));
    const r = this.resolveExpr(u, callee, scope, depth + 1);
    if (r?.kind !== 'symbol') return null;
    const context = r.unit.link.contextHooks.get(r.sym);
    if (context) return this.contextRef(r.unit, context);
    return r.unit.link.returnedMembers.has(r.sym) ? { kind: 'result', unit: r.unit, of: r.sym } : null;
  }

  /** What a React context holds: the object its provider was given, in whichever file that is. */
  private contextRef(u: Unit, name: string): Ref | null {
    const key = this.homeOf(u, name);
    if (!this.contexts) {
      this.contexts = new Map();
      for (const t of this.units.values()) for (const [local, of] of t.link.contexts) this.contexts.set(this.homeOf(t, local), { kind: 'result', unit: t, of });
    }
    return this.contexts.get(key) ?? null;
  }
  private contexts: Map<string, Ref> | null = null;

  /** the file a module-level name is made in, with its name there */
  private homeOf(u: Unit, name: string): string {
    const r = u.link.bindings.has(name) ? this.resolveExpr(u, name, null, 0) : null;
    return r?.kind === 'var' ? `${r.unit.pf.path}::${r.name}` : r?.kind === 'symbol' ? `${r.unit.pf.path}::${r.sym.qualifiedName}` : `${u.pf.path}::${name}`;
  }

  /**
   * Instance of a class expression. Also accepts a factory callee: when it resolves to a
   * function/method with a return annotation (`-> "HybridRetriever"`, `): TaskRepo`), the
   * annotated type is used.
   */
  private classRef(u: Unit, classExpr: string, scope: SymbolInfo | null, depth: number): Ref | null {
    if (depth > MAX_DEPTH) return null;
    const r = this.resolveExpr(u, classExpr.replace(/^new /, ''), scope, depth + 1);
    if (r?.kind === 'symbol' && isClassLike(r.unit, r.sym)) return { kind: 'instance', unit: r.unit, cls: r.sym };
    if (r?.kind === 'symbol' && (r.sym.kind === 'function' || r.sym.kind === 'method') && r.sym.signature) {
      const ret = returnTypeOf(r.sym.signature);
      if (ret && ret !== classExpr) {
        const t = this.resolveExpr(r.unit, ret, this.parentOf(r.unit, r.sym), depth + 1);
        if (t?.kind === 'symbol' && isClassLike(t.unit, t.sym)) return { kind: 'instance', unit: t.unit, cls: t.sym };
      }
    }
    return null;
  }

  private resolveBinding(b: ImportBinding, depth: number): Ref | null {
    if (!b.resolvedPath || depth > MAX_DEPTH) return null;
    const t = this.units.get(b.resolvedPath);
    if (!t) return null;
    if (b.imported === '=' || b.imported === '*') return { kind: 'module', unit: t };
    if (b.imported === 'default') return this.resolveDefault(t, depth + 1);
    const parts = b.imported.split('.');
    let r = this.resolveExport(t, parts[0], depth + 1);
    for (const p of parts.slice(1)) r = r ? this.member(r, p, depth + 1) : null;
    return r;
  }

  private resolveDefault(t: Unit, depth: number): Ref | null {
    if (depth > MAX_DEPTH) return null;
    if (t.link.lang !== 'js') return { kind: 'module', unit: t };
    if (t.link.defaultLocal) {
      const r = this.resolveExpr(t, t.link.defaultLocal, null, depth + 1);
      if (r) return r;
    }
    if (t.link.defaultInstance) {
      const r = this.classRef(t, t.link.defaultInstance, null, depth + 1);
      if (r) return r;
    }
    if (t.link.defaultMembers.size) return { kind: 'defaultObject', unit: t };
    return { kind: 'module', unit: t };
  }

  private resolveExport(t: Unit, name: string, depth: number): Ref | null {
    if (depth > MAX_DEPTH) return null;
    if (t.link.lang !== 'js') {
      // Python: every top-level name (symbol, import binding, variable) is importable
      return this.resolveLocal(t, name, null, depth + 1);
    }
    const e = t.link.exports.get(name);
    if (e?.local) return this.resolveExpr(t, e.local, null, depth + 1);
    if (e?.reexport) {
      const tt = e.reexport.resolvedPath ? this.units.get(e.reexport.resolvedPath) : undefined;
      if (!tt) return null;
      if (e.reexport.imported === '*') return { kind: 'module', unit: tt };
      if (e.reexport.imported === 'default') return this.resolveDefault(tt, depth + 1);
      return this.resolveExport(tt, e.reexport.imported, depth + 1);
    }
    if (name === 'default') return this.resolveDefault(t, depth + 1);
    const dm = t.link.defaultMembers.get(name);
    if (dm) return this.resolveExpr(t, dm, null, depth + 1);
    for (const sp of t.link.starExports) {
      const tt = sp ? this.units.get(sp) : undefined;
      if (!tt) continue;
      const r = this.resolveExport(tt, name, depth + 1);
      if (r) return r;
    }
    if (t.link.defaultLocal || t.link.defaultInstance) {
      const d = this.resolveDefault(t, depth + 1);
      if (d && d.kind !== 'module') {
        const r = this.member(d, name, depth + 1);
        if (r) return r;
      }
    }
    // classic scripts (no module syntax): top-level declarations are globals
    if (!t.link.exports.size && !t.link.defaultLocal && !t.link.defaultMembers.size && !t.link.defaultInstance) {
      const sym = t.byQName.get(name);
      if (sym && !sym.parentId) return { kind: 'symbol', unit: t, sym };
    }
    return null;
  }

  private member(r: Ref, name: string, depth: number): Ref | null {
    if (depth > MAX_DEPTH) return null;
    switch (r.kind) {
      case 'module':
        return this.resolveExport(r.unit, name, depth + 1);
      case 'defaultObject': {
        const dm = r.unit.link.defaultMembers.get(name);
        return dm ? this.resolveExpr(r.unit, dm, null, depth + 1) : null;
      }
      case 'symbol': {
        const s = r.sym;
        const q = r.unit.byQName.get(`${s.qualifiedName}.${name}`);
        if (q) return { kind: 'symbol', unit: r.unit, sym: q };
        if (isClassLike(r.unit, s)) return this.lookupMethod(r.unit, s, name, depth + 1);
        const inst = r.unit.link.instances.get(null)?.get(s.qualifiedName);
        if (inst) {
          const c = this.classRef(r.unit, inst, null, depth + 1);
          if (c) return this.member(c, name, depth + 1);
        }
        return null;
      }
      case 'instance':
        return this.lookupMethod(r.unit, r.cls, name, depth + 1);
      case 'result': {
        const made = r.unit.link.returnedMembers.get(r.of)?.get(name);
        return made ? this.resolveExpr(r.unit, made, r.of, depth + 1) : null;
      }
      case 'var': {
        const inst = r.unit.link.instances.get(null)?.get(r.name);
        if (inst) {
          const c = this.classRef(r.unit, inst, null, depth + 1);
          if (c) return this.member(c, name, depth + 1);
        }
        return null;
      }
    }
  }

  private lookupMethod(u: Unit, cls: SymbolInfo, name: string, depth: number): Ref | null {
    if (depth > MAX_DEPTH) return null;
    const m = u.byQName.get(`${cls.qualifiedName}.${name}`);
    if (m) return { kind: 'symbol', unit: u, sym: m };
    for (const base of u.link.classBases.get(cls.qualifiedName) ?? []) {
      const b = this.resolveExpr(u, base, this.parentOf(u, cls), depth + 1);
      if (b?.kind === 'symbol' && isClassLike(b.unit, b.sym) && b.sym !== cls) {
        const r = this.lookupMethod(b.unit, b.sym, name, depth + 1);
        if (r) return r;
      }
    }
    return null;
  }

  private resolveExpr(u: Unit, text: string, scope: SymbolInfo | null, depth: number): Ref | null {
    if (depth > MAX_DEPTH || !text || /[()[\]\s]/.test(text)) return null;
    const parts = text.split('.');
    // dotted import bindings (Python `import a.b.c`): longest prefix first
    for (let k = parts.length; k >= 2; k--) {
      const b = u.link.bindings.get(parts.slice(0, k).join('.'));
      if (!b) continue;
      let r = this.resolveBinding(b, depth + 1);
      for (const p of parts.slice(k)) r = r ? this.member(r, p, depth + 1) : null;
      if (r) return r;
    }
    // a dotted symbol qualified name in this file (object members, Class.method)
    if (parts.length > 1) {
      const direct = u.byQName.get(text);
      if (direct) return { kind: 'symbol', unit: u, sym: direct };
    }
    let r = this.resolveLocal(u, parts[0], scope, depth + 1);
    for (const p of parts.slice(1)) r = r ? this.member(r, p, depth + 1) : null;
    return r;
  }

  enclosingClass(u: Unit, scope: SymbolInfo | null): SymbolInfo | null {
    for (let s = scope; s; s = this.parentOf(u, s)) if (isClassLike(u, s)) return s;
    return null;
  }

  /** Resolve a callee text (as recorded in ParsedCall.callee) to a reference. */
  private resolveCallee(u: Unit, callee: string, scope: SymbolInfo | null): Ref | null {
    const c = callee.replace(/^new /, '').replace(/^await /, '');
    const mutation = this.mutationOf(u, c, scope);
    if (mutation) return mutation;
    if (c === 'cls' || c === 'self.__class__' || c === 'this.constructor') {
      const cls = this.enclosingClass(u, scope);
      return cls ? { kind: 'symbol', unit: u, sym: cls } : null;
    }
    const m = /^(this|self|cls)\.(.+)$/.exec(c);
    if (m) {
      const cls = this.enclosingClass(u, scope);
      if (!cls) return null;
      const rest = m[2].split('.');
      if (rest.some((p) => /[()[\]]/.test(p))) return null;
      if (rest.length === 1) return this.lookupMethod(u, cls, rest[0], 0);
      const ft = this.fieldType(u, cls, rest[0], 0);
      if (!ft) return null;
      let r: Ref | null = ft;
      for (const p of rest.slice(1)) r = r ? this.member(r, p, 1) : null;
      return r;
    }
    const sm = /^super(?:\(\.\.\.\))?\.([\w$]+)$/.exec(c);
    if (sm) {
      const cls = this.enclosingClass(u, scope);
      if (!cls) return null;
      for (const base of u.link.classBases.get(cls.qualifiedName) ?? []) {
        const b = this.resolveExpr(u, base, this.parentOf(u, cls), 1);
        if (b?.kind === 'symbol' && isClassLike(b.unit, b.sym)) {
          const r = this.lookupMethod(b.unit, b.sym, sm[1], 1);
          if (r) return r;
        }
      }
      return null;
    }
    if (/[()[\]]/.test(c)) return null;
    return this.resolveExpr(u, c, scope, 0);
  }

  /** `save.mutate()`: the request function given to the mutation hook, also through a hook of the project. */
  private mutationOf(u: Unit, callee: string, scope: SymbolInfo | null): Ref | null {
    const [, base, key, run] = /^([\w$]+)(?:\.([\w$]+))?\.(mutate|mutateAsync|trigger)$/.exec(callee) ?? [];
    for (let s = scope; ; s = s && this.parentOf(u, s)) {
      const target = u.link.mutations.get(s)?.get(callee);
      if (target) return this.mutationTarget(u, target, s);
      const made = base ? u.link.instances.get(s)?.get(base) : undefined;
      const taken = base && !key ? u.link.takenOut.get(s)?.get(base) : undefined;
      if (made && !key) return this.mutationTarget(u, { hook: made }, s);
      // const { cancel } = useJobActions(): useJobActions returns { cancel } and keeps the mutation under that name
      const member = made && key ? { callee: made, key } : taken;
      const from = member ? this.resultRef(u, member.callee, s, 1) : null;
      const name = member && from?.kind === 'result' ? from.unit.link.returnedMembers.get(from.of)?.get(member.key) : undefined;
      if (name && from?.kind === 'result') return this.mutationOf(from.unit, `${name}.${run}`, from.of);
      if (!s) return null;
    }
  }

  private mutationTarget(u: Unit, target: MutationTarget, scope: SymbolInfo | null): Ref | null {
    if ('symbol' in target) return { kind: 'symbol', unit: u, sym: target.symbol };
    if ('expr' in target) return this.resolveExpr(u, target.expr, scope, 1);
    const hook = this.resolveExpr(u, target.hook, scope, 1);
    const inner = hook?.kind === 'symbol' ? hook.unit.link.mutationHooks.get(hook.sym) : undefined;
    return hook?.kind === 'symbol' && inner && !('hook' in inner) ? this.mutationTarget(hook.unit, inner, hook.sym) : null;
  }

  private fieldType(u: Unit, cls: SymbolInfo, field: string, depth: number): Ref | null {
    if (depth > 4) return null;
    const t = u.link.classFields.get(cls.qualifiedName)?.get(field);
    if (t) return this.classRef(u, t, this.parentOf(u, cls), depth + 1);
    for (const base of u.link.classBases.get(cls.qualifiedName) ?? []) {
      const b = this.resolveExpr(u, base, null, depth + 1);
      if (b?.kind === 'symbol' && isClassLike(b.unit, b.sym) && b.sym !== cls) {
        const r = this.fieldType(b.unit, b.sym, field, depth + 1);
        if (r) return r;
      }
    }
    return null;
  }

  private callableId(r: Ref | null): string | null {
    if (!r || r.kind !== 'symbol') return null;
    const k = r.sym.kind;
    if (k === 'interface' || k === 'type' || k === 'module') return null;
    if ((k === 'variable' || k === 'constant') && !r.unit.byQName.has(`${r.sym.qualifiedName}.__call__`)) return null;
    return r.sym.id;
  }

  // -------------------------------------------------------------------------
  // 1. route prefix composition
  // -------------------------------------------------------------------------

  private composeRoutes(): void {
    const nodes: RouterNodes = new Map();
    const nodeAt = (u: Unit, written: string) => {
      const { unit, key } = this.homeOfRouter(u, written);
      return nodes.get(key) ?? nodes.set(key, { unit, routes: [] }).get(key)!;
    };
    for (const u of this.units.values()) for (const meta of u.link.routes) nodeAt(u, meta.routerKey).routes.push({ meta, pf: u.pf });
    if (!nodes.size) return;
    // a router that only passes requests on to others has no address of its own, but its prefix counts for theirs
    for (const u of this.units.values()) for (const m of u.link.mounts) nodeAt(u, m.parentKey);
    const incoming = new Map<string, MountMeta[]>();
    for (const u of this.units.values()) {
      for (const m of u.link.mounts) {
        for (const key of this.mountTargets(u, m, nodes)) {
          const parentKey = this.homeOfRouter(u, m.parentKey).key;
          if (key === parentKey) continue;
          incoming.set(key, [...(incoming.get(key) ?? []), { ...m, parentKey }]);
        }
      }
    }
    type Pfx = { prefix: string; middleware: string[]; override: boolean };
    const memo = new Map<string, Pfx[]>();
    const prefixesOf = (key: string, stack: Set<string>): Pfx[] => {
      const cached = memo.get(key);
      if (cached) return cached;
      const inc = incoming.get(key);
      if (!inc?.length || stack.has(key) || stack.size > 10) return [{ prefix: '', middleware: [], override: false }];
      stack.add(key);
      const out: Pfx[] = [];
      for (const m of inc) {
        for (const pp of prefixesOf(m.parentKey, stack)) {
          const prefix = pp.prefix || m.prefix ? joinRoutePath(pp.prefix, m.prefix) : '';
          if (out.some((o) => o.prefix === prefix)) continue;
          out.push({ prefix: prefix === '/' ? '' : prefix, middleware: [...pp.middleware, ...m.middleware], override: !!m.overridesOwnPrefix });
        }
      }
      stack.delete(key);
      const res = out.slice(0, 4);
      memo.set(key, res);
      return res;
    };
    for (const [key, node] of nodes) {
      const made = node.unit.link.routerPrefixes.get(key.slice(node.unit.pf.path.length + 2));
      if (!incoming.has(key) && !made?.prefix) continue;
      const pfx = prefixesOf(key, new Set());
      for (const { meta, pf } of node.routes) {
        if (/^\^|^\/\^|[()]/.test(meta.rawPath)) continue; // regex paths are left as written
        const own = meta.route;
        const [ownMiddleware, ownShared] = [own.middleware, own.sharedMiddleware ?? 0];
        pfx.forEach((p, i) => {
          const shared = p.middleware.length + ownShared;
          const guarded = { middleware: [...p.middleware, ...ownMiddleware], ...(shared ? { sharedMiddleware: shared } : {}) };
          const own = p.override && (made?.overridable ?? meta.ownPrefixOverridable) ? '' : (made?.prefix ?? meta.ownPrefix);
          const path = p.prefix || own || meta.route.framework === 'django' ? joinRoutePath(p.prefix, own, meta.rawPath) : meta.rawPath;
          if (i === 0) {
            meta.route.path = path;
            Object.assign(meta.route, guarded);
          } else {
            const clone: ParsedRoute = { ...meta.route, path, ...guarded };
            pf.routes.push(clone);
          }
        });
      }
    }
  }

  /** `from app.auth import bp`: the routes written on it belong to the router of that file */
  private homeOfRouter(u: Unit, key: string): { unit: Unit; key: string } {
    const name = key.slice(u.pf.path.length + 2);
    if (name.includes('::') || !u.link.bindings.get(name)?.resolvedPath) return { unit: u, key };
    const r = this.resolveExpr(u, name, null, 0);
    return r?.kind === 'var' && r.unit !== u ? { unit: r.unit, key: `${r.unit.pf.path}::${r.name}` } : { unit: u, key };
  }

  private mountTargets(u: Unit, m: MountMeta, nodes: RouterNodes): string[] {
    const t = m.target;
    if (t.kind === 'router-key') return nodes.has(t.key) ? [t.key] : [];
    if (t.kind === 'module') {
      const tu = t.resolvedPath ? this.units.get(t.resolvedPath) : undefined;
      if (!tu) return [];
      if (t.member) return this.refRouterKeys(this.resolveExport(tu, t.member, 0), nodes);
      return this.moduleRouterKeys(tu, nodes);
    }
    const r = this.resolveExpr(u, t.expr, t.scope, 0);
    return this.refRouterKeys(r, nodes);
  }

  private refRouterKeys(r: Ref | null, nodes: RouterNodes): string[] {
    if (!r) return [];
    const path = r.unit.pf.path;
    if (r.kind === 'var') {
      const k = `${path}::${r.name}`;
      return nodes.has(k) ? [k] : [];
    }
    if (r.kind === 'module') return this.moduleRouterKeys(r.unit, nodes);
    if (r.kind === 'symbol') {
      const k = `${path}::${r.sym.qualifiedName}`;
      if (nodes.has(k)) return [k];
      const q = r.sym.qualifiedName;
      return [...nodes.keys()].filter((key) => key.startsWith(`${path}::${q}::`) || key.startsWith(`${path}::${q}.`));
    }
    return [];
  }

  private moduleRouterKeys(t: Unit, nodes: RouterNodes): string[] {
    if (t.link.lang === 'js') {
      const d = this.resolveDefault(t, 0);
      if (d && d.kind !== 'module') {
        const keys = this.refRouterKeys(d, nodes);
        if (keys.length) return keys;
      }
    }
    // routers mounted inside the same file are reached through their parent; skip them and root apps
    const mountedInside = new Set<string>();
    for (const m of t.link.mounts) for (const k of this.mountTargets(t, m, nodes)) mountedInside.add(k);
    return [...nodes.keys()].filter((k) => nodes.get(k)?.unit === t && !mountedInside.has(k) && !/::app$/.test(k));
  }

  // -------------------------------------------------------------------------
  // 2. synthetic handler renaming
  // -------------------------------------------------------------------------

  private renameSynthetic(): void {
    for (const u of this.units.values()) {
      const idMap = new Map<string, string>();
      for (const meta of u.link.routes) {
        const syn = meta.synthetic;
        if (!syn) continue;
        const want = `${meta.route.method} ${meta.route.path} handler`.replace(/#/g, '');
        if (syn.qualifiedName === want) continue;
        const old = syn.qualifiedName;
        u.byQName.delete(old);
        const q = uniqueQName(u.byQName, want, syn.startLine);
        for (const s of u.pf.symbols) {
          if (s !== syn && !s.qualifiedName.startsWith(`${old}.`)) continue;
          const nq = s === syn ? q : q + s.qualifiedName.slice(old.length);
          const nid = symId(u.pf.path, nq);
          idMap.set(s.id, nid);
          u.byQName.delete(s.qualifiedName);
          s.qualifiedName = nq;
          if (s === syn) s.name = nq;
          s.id = nid;
          u.byQName.set(nq, s);
        }
      }
      if (!idMap.size) continue;
      remapIds(u.pf, idMap);
      this.index(u);
    }
  }

  // -------------------------------------------------------------------------
  // 3. pending handler references
  // -------------------------------------------------------------------------

  private resolvePendingRefs(): void {
    for (const u of this.units.values()) {
      for (const p of u.link.pendingRefs) {
        if (p.target[p.field] && p.field !== 'fromSymbolId') continue;
        const id = this.callableId(this.resolveCallee(u, p.expr, p.scope));
        if (id) p.target[p.field] = id;
      }
    }
  }

  // -------------------------------------------------------------------------
  // 4. calls
  // -------------------------------------------------------------------------

  private resolveCalls(): void {
    for (const u of this.units.values()) {
      for (const meta of u.link.calls) {
        const id = this.callableId(this.resolveCallee(u, meta.call.callee, meta.scope));
        if (id) meta.call.resolvedSymbolId = id;
        this.resolvePassed(u, meta);
        const owner = meta.scope ? u.byId.get(meta.scope.id) ?? meta.scope : null;
        if (!owner) continue;
        if (id) pushUnique(owner.calls, id, 200);
        else if (!meta.paramRoot && !meta.external && !this.isLibraryNoise(u, meta.call.callee)) {
          pushUnique(owner.unresolvedCalls, meta.call.callee, 60);
        }
      }
    }
  }

  /**
   * Project functions given as arguments: `sse(work)`, `pool.map(one, items)`, `run({ onDone: finish })`. A handler for
   * a click is left out: it runs when the person clicks, not when this call is made.
   */
  private resolvePassed(u: Unit, meta: FileLink['calls'][number]): void {
    if (/(^|\.)addEventListener$/.test(meta.call.callee)) return;
    const passes = (meta.references ?? []).flatMap(({ index, name, expr }) => {
      if (name && /^on/i.test(name) && USER_EVENTS.has(name.slice(2).toLowerCase())) return [];
      const r = this.resolveCallee(u, expr, meta.scope);
      return r?.kind === 'symbol' && /^(function|method|route-handler)$/.test(r.sym.kind) ? [{ index, name, symbolId: r.sym.id }] : [];
    });
    if (passes.length) meta.call.passes = passes;
  }

  /** Builtins / standard-library calls that would only add noise to unresolvedCalls. */
  private isLibraryNoise(u: Unit, callee: string): boolean {
    const c = callee.replace(/^new /, '');
    const parts = c.split('.');
    const root = parts[0].replace(/\(\.\.\.\)$/, '');
    const last = parts[parts.length - 1].replace(/\(\.\.\.\)$/, '');
    const b = u.link.bindings.get(root);
    if (u.link.lang === 'py') {
      if (parts.length === 1 && PY_BUILTINS.has(root)) return true;
      if (/^(logger|logging|log|LOGGER|self\.logger|self\.log)$/.test(root)) return true;
      if (b && PY_STDLIB.has(b.specifier.replace(/^\.+/, '').split('.')[0]) && !b.resolvedPath) return true;
      if (parts.length > 1 && PY_METHODS.has(last)) return true;
      return false;
    }
    if (parts.length === 1 && (JS_FUNCS.has(root) || JS_ROOTS.has(root))) return true;
    if (JS_ROOTS.has(root)) return true;
    if (b && !b.resolvedPath && isNodeBuiltin(b.specifier)) return true;
    if (parts.length > 1 && JS_METHODS.has(last)) return true;
    return false;
  }

  /**
   * Member calls whose receiver is known NOT to be project code: a builtin collection/object
   * (`this.entries = new Map()`, `cache = {}` in Python) or an instance of an external package
   * (`createClient()` from 'redis', `new Redis()`, `redis.Redis()`). Published as
   * ParsedFile.extra.nonProjectReceiverCalls so flow builders never bind `this.entries.set(...)`
   * to a same-named project method by name alone (that fabricated recursion loops).
   */
  private classifyReceivers(): void {
    for (const u of this.units.values()) {
      if (u.link.lang === 'other') continue;
      const out: NonProjectReceiverCall[] = [];
      for (const meta of u.link.calls) {
        if (meta.call.resolvedSymbolId || meta.paramRoot) continue;
        const r = this.receiverKind(u, meta.call.callee, meta.scope);
        if (r) out.push({ line: meta.call.line, callee: meta.call.callee, ...r });
      }
      if (out.length) u.pf.extra = { ...(u.pf.extra ?? {}), nonProjectReceiverCalls: out };
    }
  }

  private receiverKind(u: Unit, callee: string, scope: SymbolInfo | null): Omit<NonProjectReceiverCall, 'line' | 'callee'> | null {
    if (callee.startsWith('new ') || /[()[\]\s…]/.test(callee)) return null;
    const parts = callee.split('.');
    if (parts.length < 2) return null;
    const recv = parts.slice(0, -1);
    const receiver = recv.join('.');
    let unit = u;
    let type: string | null = null;
    if (recv[0] === 'this' || recv[0] === 'self' || recv[0] === 'cls') {
      if (recv.length !== 2) return null;
      const cls = this.enclosingClass(u, scope);
      const ft = cls ? this.fieldTypeText(u, cls, recv[1], 0) : null;
      if (!ft) return null;
      unit = ft.unit;
      type = ft.type;
    } else if (recv.length === 1) {
      const name = recv[0];
      type = this.instanceTypeText(u, name, scope);
      if (!type) {
        const b = u.link.bindings.get(name);
        if (b && !b.resolvedPath) return this.isExternalSpec(u, b.specifier) ? { receiver, receiverType: b.specifier, kind: 'external' } : null;
        if (b?.resolvedPath) {
          // an instance created in another project module: `export const client = createClient()`
          const r = this.resolveBinding(b, 0);
          const varName = r?.kind === 'var' ? r.name : r?.kind === 'symbol' && (r.sym.kind === 'variable' || r.sym.kind === 'constant') && !r.sym.parentId ? r.sym.qualifiedName : null;
          if (r && varName) {
            unit = r.unit;
            type = r.unit.link.instances.get(null)?.get(varName) ?? null;
          }
        }
      }
    } else return null;
    if (!type) return null;
    return this.classifyType(unit, type, receiver);
  }

  instanceTypeText(u: Unit, name: string, scope: SymbolInfo | null): string | null {
    for (let s = scope; s; s = this.parentOf(u, s)) {
      const t = u.link.instances.get(s)?.get(name);
      if (t) return t;
    }
    return u.link.instances.get(null)?.get(name) ?? null;
  }

  fieldTypeText(u: Unit, cls: SymbolInfo, field: string, depth: number): { unit: Unit; type: string } | null {
    if (depth > 4) return null;
    const t = u.link.classFields.get(cls.qualifiedName)?.get(field);
    if (t) return { unit: u, type: t };
    for (const base of u.link.classBases.get(cls.qualifiedName) ?? []) {
      const b = this.resolveExpr(u, base, null, depth + 1);
      if (b?.kind === 'symbol' && isClassLike(b.unit, b.sym) && b.sym !== cls) {
        const r = this.fieldTypeText(b.unit, b.sym, field, depth + 1);
        if (r) return r;
      }
    }
    return null;
  }

  isExternalSpec(u: Unit, spec: string): boolean {
    return u.pf.imports.some((i) => i.specifier === spec && i.isExternal && !i.resolvedPath);
  }

  private classifyType(unit: Unit, type: string, receiver: string): Omit<NonProjectReceiverCall, 'line' | 'callee'> | null {
    const t = type.replace(/^new /, '');
    if (/[()[\]\s]/.test(t)) return null;
    if (this.classRef(unit, t, null, 0)) return null; // a project class / annotated factory: resolvable code
    const segs = t.split('.');
    const last = segs[segs.length - 1];
    if (BUILTIN_TYPES.has(t) || (segs.length > 1 && BUILTIN_TYPES.has(last) && PY_BUILTIN_MODULES.has(segs[0]))) return { receiver, receiverType: t, kind: 'builtin' };
    const b = unit.link.bindings.get(segs[0]);
    if (b && !b.resolvedPath && this.isExternalSpec(unit, b.specifier)) {
      return { receiver, receiverType: `${b.specifier}${segs.length > 1 || b.imported !== '=' ? `: ${t}` : ''}`, kind: 'external' };
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // 0. mongoose models used through imported bindings
  // -------------------------------------------------------------------------

  /** Django: `form.save()` saves rows of the table that the form was made for, which is written in another file */
  private settleForms(): void {
    const models = new Map([...this.units.values()].flatMap((u) => [...u.link.formModels]));
    for (const u of this.units.values()) for (const d of u.pf.dataAccess) if (d.statement === 'form.save') d.target = (d.target && models.get(d.target)) ?? null;
  }

  private confirmModels(): void {
    for (const u of this.units.values()) {
      for (const p of u.link.pendingModelFacts) {
        const b = u.link.bindings.get(p.local);
        if (!b?.resolvedPath || !this.isModelExport(b.resolvedPath, b.imported, p.method, 0, p.onlyModels)) continue;
        const made = this.units.get(b.resolvedPath);
        if (made && !this.usesMongoose(made) && made.pf.imports.some((i) => i.packageName === 'sequelize')) p.fact.via = 'sequelize';
        const list = u.pf.dataAccess;
        let i = list.length;
        while (i > 0 && list[i - 1].line > p.fact.line) i--;
        list.splice(i, 0, p.fact);
        for (const meta of u.link.calls) if (meta.call.line === p.fact.line && meta.call.callee === p.callee) meta.external = true;
      }
    }
  }

  private usesMongoose(t: Unit): boolean {
    return t.pf.imports.some((i) => i.packageName === 'mongoose' || i.packageName === '@typegoose/typegoose');
  }

  /**
   * Is `imported` of module `path` a mongoose model? True when that module created it with
   * mongoose.model() / model(), or exports it while using mongoose itself; re-exports are followed.
   * A module that never touches mongoose (a constants file exporting an array) is never a model source.
   */
  private isModelExport(path: string, imported: string, method: string, depth: number, onlyModels = false): boolean {
    const t = this.units.get(path);
    if (!t || t.link.lang !== 'js' || depth > 6) return false;
    const models = t.link.mongooseModels;
    if (imported === '*') return false;
    if (imported === '=' || imported === 'default') {
      if (models.has('default') || (t.link.defaultLocal !== null && models.has(t.link.defaultLocal))) return true;
      if (t.link.defaultMembers.has(method)) return false; // an exported object with its own `find`
      return !onlyModels && (t.link.defaultLocal !== null || t.link.defaultInstance !== null) && this.usesMongoose(t);
    }
    const e = t.link.exports.get(imported);
    if (e?.local) return models.has(e.local) || (!onlyModels && this.usesMongoose(t));
    if (e?.reexport) return !!e.reexport.resolvedPath && this.isModelExport(e.reexport.resolvedPath, e.reexport.imported, method, depth + 1, onlyModels);
    const dm = t.link.defaultMembers.get(imported);
    if (dm) return models.has(dm) || (!onlyModels && this.usesMongoose(t));
    for (const sp of t.link.starExports) if (sp && this.isModelExport(sp, imported, method, depth + 1, onlyModels)) return true;
    return false;
  }

  /** `app.add_typer(ingest.app, name="ingest")`: the commands of that app are typed after "ingest". */
  private groupCommands(): void {
    for (const u of this.units.values()) {
      for (const { expr, name } of u.link.commandGroups) {
        const r = this.resolveCallee(u, expr, null);
        const owner = r?.unit ?? u;
        const app = r?.kind === 'var' ? r.name : r?.kind === 'symbol' ? r.sym.name : expr;
        for (const c of owner.link.commandApps) if (c.app === app) c.command.parent = name;
      }
    }
  }

  private resolveMainCalls(): void {
    for (const u of this.units.values()) {
      if (!u.link.mainCalls.length) continue;
      for (const cmd of u.pf.cliCommands) {
        if (cmd.handlerSymbolId || cmd.framework !== '__main__') continue;
        for (const name of u.link.mainCalls) {
          const id = this.callableId(this.resolveCallee(u, name, null));
          if (id) {
            cmd.handlerSymbolId = id;
            break;
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 5. constants, SQL drivers, redis queues, HTTP wrappers
  // -------------------------------------------------------------------------

  private constValue(u: Unit, ident: string, depth = 0): string | null {
    if (depth > 4) return null;
    const own = u.link.constants.get(ident);
    if (own !== undefined) return own;
    const parts = ident.split('.');
    // module.CONST / imported CONST
    for (let k = parts.length; k >= 1; k--) {
      const b = u.link.bindings.get(parts.slice(0, k).join('.'));
      if (!b?.resolvedPath) continue;
      const t = this.units.get(b.resolvedPath);
      if (!t) continue;
      const rest = parts.slice(k);
      if ((b.imported === '=' || b.imported === '*') && rest.length === 1) return this.exportedConst(t, rest[0], depth + 1);
      if (rest.length === 0 && b.imported !== 'default' && b.imported !== '=' && b.imported !== '*') return this.exportedConst(t, b.imported, depth + 1);
    }
    return null;
  }

  private exportedConst(t: Unit, name: string, depth: number): string | null {
    const local = t.link.exports.get(name)?.local ?? t.link.defaultMembers.get(name) ?? name;
    return t.link.constants.get(local) ?? this.constValue(t, local, depth + 1);
  }

  private substituteConsts(): void {
    for (const u of this.units.values()) {
      for (const p of u.link.pendingConsts) {
        if (p.target[p.field] !== null && p.target[p.field] !== undefined) continue;
        const v = this.constValue(u, p.ident);
        if (v !== null) p.target[p.field] = p.template ? p.template.split('\u0000').join(v) : v;
      }
    }
  }

  private fixVia(): void {
    const drivers = new Set<string>();
    for (const u of this.units.values()) if (u.link.sqlDriver && !/mongo/.test(u.link.sqlDriver)) drivers.add(u.link.sqlDriver);
    const only = drivers.size === 1 ? [...drivers][0] : null;
    for (const u of this.units.values()) {
      for (const p of u.link.pendingVia) {
        if (p.fact.via !== 'sql') continue;
        let via: string | null = null;
        const b = u.link.bindings.get(p.receiverRoot);
        if (b?.resolvedPath) via = this.units.get(b.resolvedPath)?.link.sqlDriver ?? null;
        p.fact.via = via ?? only ?? 'sql';
      }
    }
  }

  private redisQueues(): void {
    const pops = new Set<string>();
    const pushes = new Set<string>();
    for (const u of this.units.values()) {
      for (const r of u.link.redisLists) {
        if (r.key === null) continue;
        (r.op === 'pop' ? pops : pushes).add(r.key);
      }
    }
    for (const u of this.units.values()) {
      for (const r of u.link.redisLists) {
        if (r.key === null || !pops.has(r.key) || !pushes.has(r.key)) continue;
        const fact: ParsedMessaging = { kind: r.op === 'push' ? 'publish' : 'consume', channel: r.key, via: r.via, line: r.line, fromSymbolId: r.scope?.id ?? null };
        u.pf.messaging.push(fact);
      }
    }
  }

  /** `db.transaction(fn)` counts as a database write only when a database driver is known: here, or in an imported file. */
  private confirmTransactions(): void {
    for (const u of this.units.values()) {
      if (!u.link.pendingTransactions.length) continue;
      const driver = this.importedDriver(u, new Set(), 0);
      if (driver) for (const fact of u.link.pendingTransactions) fact.via = driver;
      else u.pf.dataAccess = u.pf.dataAccess.filter((d) => !u.link.pendingTransactions.includes(d));
    }
  }

  private importedDriver(u: Unit, seen: Set<Unit>, depth: number): string | null {
    if (u.link.sqlDriver && !/mongo/.test(u.link.sqlDriver)) return u.link.sqlDriver;
    if (seen.has(u) || depth > 3) return null;
    seen.add(u);
    for (const i of u.pf.imports) {
      const t = i.resolvedPath ? this.units.get(i.resolvedPath) : undefined;
      const driver = t ? this.importedDriver(t, seen, depth + 1) : null;
      if (driver) return driver;
    }
    return null;
  }

  /** "package.module:function" of a declared command: the function itself, also when the module only imports it. */
  resolveScripts(manifest: ManifestInfo): void {
    for (const s of manifest.scripts) {
      const fn = /^[\w.]+:([\w.]+)/.exec(s.command.trim())?.[1];
      const u = s.targetPath ? this.units.get(s.targetPath) : undefined;
      if (!fn || !u) continue;
      const target = this.resolveCallee(u, fn, null);
      s.targetSymbolId = this.callableId(target);
      if (target?.kind === 'symbol' && s.targetSymbolId) s.targetPath = target.unit.pf.path;
    }
  }

  // -------------------------------------------------------------------------
  // the project as seen by the steps that follow values across files
  // -------------------------------------------------------------------------

  get files(): Unit[] {
    return [...this.units.values()];
  }

  file(path: string): Unit | undefined {
    return this.units.get(path);
  }

  callersOf(symbolId: string): CallSite[] {
    if (!this.callers) {
      this.callers = new Map();
      for (const file of this.units.values()) {
        for (const meta of file.link.calls) {
          const id = meta.call.resolvedSymbolId;
          if (id) this.callers.set(id, [...(this.callers.get(id) ?? []), { meta, file }]);
        }
      }
    }
    return this.callers.get(symbolId) ?? [];
  }

  /** Project symbol, module or variable an expression names. */
  reference(u: Unit, expr: string, scope: SymbolInfo | null): Ref | null {
    return this.resolveCallee(u, expr, scope);
  }

  symbolOf(file: FileLink, expr: string, scope: SymbolInfo | null): { file: Unit; symbol: SymbolInfo } | null {
    const u = this.units.get(file.path);
    const r = u ? this.resolveCallee(u, expr, scope) : null;
    return r?.kind === 'symbol' ? { file: r.unit, symbol: r.sym } : null;
  }

  packageOf(file: FileLink, expr: string, scope: SymbolInfo | null): PackageOrigin | null {
    const u = this.units.get(file.path);
    return u ? this.packages.trace(u, expr, scope) : null;
  }

  creation(file: FileLink, expr: string, scope: SymbolInfo | null): { options: Val; at: Place } | null {
    const found = this.constant(openPlace(file, scope), expr.split('.'));
    if (found?.val.k !== 'call' || found.rest.length) return null;
    const { args, named } = found.val;
    const options = args.find((a) => a.k === 'object') ?? (named ? { k: 'object' as const, props: named, rest: [] } : null);
    return options ? { options, at: found.at } : null;
  }

  /** NameResolver: value of a constant, a class field or an imported name. */
  constant(at: Place, path: string[]): { val: Val; rest: string[]; at: Place } | null {
    const u = this.units.get(at.file.path);
    if (!u) return null;
    if (path[0] === 'this' || path[0] === 'self' || path[0] === 'cls') {
      const cls = this.enclosingClass(u, at.scope);
      const val = cls && path[1] ? u.link.values.get(`${cls.qualifiedName}.${path[1]}`) : undefined;
      return val ? { val, rest: path.slice(2), at: openPlace(u.link, cls) } : null;
    }
    return this.constantIn(u, path, 0);
  }

  private constantIn(u: Unit, path: string[], depth: number): { val: Val; rest: string[]; at: Place } | null {
    if (depth > MAX_DEPTH || !path.length) return null;
    const own = u.link.values.get(path[0]);
    if (own) return { val: own, rest: path.slice(1), at: openPlace(u.link, null) };
    const text = u.link.constants.get(path[0]);
    if (text !== undefined) return { val: textVal(text), rest: path.slice(1), at: openPlace(u.link, null) };
    for (let k = path.length; k > 0; k--) {
      const b = u.link.bindings.get(path.slice(0, k).join('.'));
      const t = b?.resolvedPath ? this.units.get(b.resolvedPath) : undefined;
      if (!b || !t) continue;
      const rest = path.slice(k);
      if (b.imported === '*' || b.imported === '=') return rest.length ? this.exportedConstant(t, rest[0], rest.slice(1), depth + 1) : null;
      return this.exportedConstant(t, b.imported, rest, depth + 1);
    }
    return null;
  }

  private exportedConstant(t: Unit, name: string, rest: string[], depth: number): { val: Val; rest: string[]; at: Place } | null {
    if (depth > MAX_DEPTH) return null;
    if (t.link.lang !== 'js') return this.constantIn(t, [name, ...rest], depth + 1);
    const e = t.link.exports.get(name);
    if (e?.reexport) {
      const tt = e.reexport.resolvedPath ? this.units.get(e.reexport.resolvedPath) : undefined;
      if (!tt) return null;
      return e.reexport.imported === '*' ? (rest.length ? this.exportedConstant(tt, rest[0], rest.slice(1), depth + 1) : null) : this.exportedConstant(tt, e.reexport.imported, rest, depth + 1);
    }
    const local = e?.local ?? (name === 'default' ? t.link.defaultLocal : null) ?? t.link.defaultMembers.get(name);
    if (local) return this.constantIn(t, [...local.split('.'), ...rest], depth + 1);
    for (const sp of t.link.starExports) {
      const tt = sp ? this.units.get(sp) : undefined;
      const found = tt ? this.exportedConstant(tt, name, rest, depth + 1) : null;
      if (found) return found;
    }
    return null;
  }

  /** NameResolver: what a project function returns. */
  result(at: Place, callee: string): { val: Val; file: FileLink; scope: SymbolInfo } | null {
    const u = this.units.get(at.file.path);
    const r = u ? this.resolveCallee(u, callee, at.scope) : null;
    const val = r?.kind === 'symbol' ? r.unit.link.results.get(r.sym) : undefined;
    return r?.kind === 'symbol' && val ? { val, file: r.unit.link, scope: r.sym } : null;
  }
}

/** Replace symbol ids in every id-carrying field of a ParsedFile. */
export function remapIds(pf: ParsedFile, map: Map<string, string>): void {
  const m = (id: string | null | undefined): string | null => (id ? map.get(id) ?? id : (id ?? null));
  for (const s of pf.symbols) {
    if (s.parentId) s.parentId = map.get(s.parentId) ?? s.parentId;
    s.calls = s.calls.map((c) => map.get(c) ?? c);
  }
  for (const c of pf.calls) {
    c.fromSymbolId = m(c.fromSymbolId);
    c.resolvedSymbolId = m(c.resolvedSymbolId);
  }
  for (const r of pf.routes) r.handlerSymbolId = m(r.handlerSymbolId);
  for (const f of [...pf.httpCalls, ...pf.dataAccess, ...pf.messaging, ...pf.aiCalls]) f.fromSymbolId = m(f.fromSymbolId);
  for (const f of [...pf.uiHandlers, ...pf.cliCommands, ...pf.jobs]) f.handlerSymbolId = m(f.handlerSymbolId);
  for (const b of pf.branches) b.symbolId = m(b.symbolId) ?? b.symbolId;
  for (const e of pf.errorHandling) e.symbolId = m(e.symbolId) ?? e.symbolId;
  for (const c of pf.conditionals ?? []) {
    const next = map.get(c.symbolId);
    if (!next) continue;
    // arm ids are `<symbolId>@<line>:<index>`: keep them in step with the owning symbol
    for (const a of c.arms) if (a.id.startsWith(`${c.symbolId}@`)) a.id = next + a.id.slice(c.symbolId.length);
    c.symbolId = next;
  }
  for (const t of pf.tryRegions ?? []) t.symbolId = m(t.symbolId) ?? t.symbolId;
}

const DELETING_CALL = /(?:^|\.)(unlink|unlinkSync|rm|rmSync|rmdir|rmdirSync|rmtree|remove|removedirs|delete|del|deleteMany|deleteOne|delete_one|delete_many|bulk_delete|findOneAndDelete|findByIdAndDelete|findByIdAndRemove|find_one_and_delete|removeItem|clear|hdel|flushall|flushdb|dropTable|dropTableIfExists|drop_all)(?:$|\()/i;
/** removing a view or an index loses no data; removing a table does */
const DELETING_SQL = /^(?:WITH\b.*\)\s*)?(?:DELETE|DROP\s+(?:TABLE|DATABASE|SCHEMA|COLLECTION)|TRUNCATE)\b/i;

/** Removing data is a write that a reader wants to know about by name. */
function markDeletions(facts: ParsedDataAccess[]): void {
  for (const d of facts) if (d.kind === 'write' && d.statement && (DELETING_SQL.test(d.statement) || DELETING_CALL.test(d.statement))) d.deletes = true;
}
