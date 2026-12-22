/**
 * Classification of calls the resolver could not tie to a project symbol.
 *
 * Unresolved calls are never silently dropped: they either become steps (response,
 * validation, transaction, render, unresolved dispatch, ...) or are summarized in the
 * description of the step that contains them (library / built-in calls).
 */
import { extractStatusCode } from './text.js';

export type Side = 'server' | 'client' | 'other';

export type CallClass =
  | { kind: 'noise' }
  | { kind: 'response'; status?: number; render?: boolean; redirect?: boolean }
  | { kind: 'error-forward' }
  | { kind: 'validate' }
  | { kind: 'transaction' }
  | { kind: 'commit' }
  | { kind: 'render' }
  | { kind: 'listen' }
  | { kind: 'library'; pkg: string }
  /** what runs is handed in by the caller: not missing, only not decided here */
  | { kind: 'handed-in'; what: string }
  | { kind: 'unresolved'; reason: string }
  | { kind: 'other-member' };

/** Global objects / functions whose calls are never project logic. */
const BUILTIN_ROOTS = new Set([
  // JavaScript
  'console', 'JSON', 'Math', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Date', 'Promise', 'Symbol', 'Reflect',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent',
  'decodeURIComponent', 'encodeURI', 'decodeURI', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'setImmediate', 'queueMicrotask', 'require', 'structuredClone', 'Buffer', 'URL', 'URLSearchParams', 'Error',
  'TypeError', 'RangeError', 'document', 'window', 'navigator', 'globalThis', 'Intl', 'RegExp', 'BigInt', 'atob',
  'btoa', 'FormData', 'Headers', 'Response', 'Request', 'AbortController', 'TextEncoder', 'TextDecoder', 'crypto',
  'performance', 'process', 'module', 'exports', 'super', 'alert', 'confirm', 'prompt', 'history', 'location',
  'requestAnimationFrame', 'cancelAnimationFrame', 'clearImmediate', 'Event', 'CustomEvent', 'import', 'fetch', 'eval', 'Function',
  'SyntaxError', 'Blob', 'File', 'FileReader', 'Image', 'Audio', 'Option', 'WebSocket', 'EventSource', 'Worker', 'Proxy', 'ArrayBuffer',
  'DataView', 'Uint8Array', 'Uint8ClampedArray', 'Int32Array', 'Float32Array', 'Float64Array', 'XMLHttpRequest', 'MutationObserver',
  'IntersectionObserver', 'ResizeObserver', 'matchMedia', 'getComputedStyle', 'getSelection', 'scrollTo', 'scrollBy', 'print',
  'speechSynthesis', 'SpeechSynthesisUtterance', 'reportError',
  // Python built-ins
  'print', 'len', 'str', 'int', 'float', 'bool', 'dict', 'list', 'set', 'tuple', 'frozenset', 'range', 'enumerate',
  'zip', 'sorted', 'reversed', 'isinstance', 'issubclass', 'hasattr', 'setattr', 'delattr', 'min', 'max', 'sum', 'any',
  'all', 'abs', 'round', 'format', 'repr', 'type', 'id', 'iter', 'next', 'map', 'filter', 'open', 'input', 'vars',
  'callable', 'hash', 'divmod', 'pow', 'chr', 'ord', 'bytes', 'bytearray', 'object', 'property', 'staticmethod',
  'classmethod', 'Exception', 'ValueError', 'KeyError', 'RuntimeError', 'logging', 'json', 'os', 'sys', 're', 'time',
  'datetime', 'math', 'random', 'pathlib', 'Path', 'itertools', 'functools', 'collections', 'copy', 'uuid', 'typing',
  'asyncio', 'dataclasses', 'field', 'logger', 'log', 'warnings', 'traceback', 'shutil', 'glob', 'csv', 'hashlib', 'getattr', 'super',
  'slice', 'complex', 'memoryview', 'hex', 'oct', 'bin', 'ascii', 'globals', 'locals', 'dir', 'exec', 'compile', 'breakpoint', 'aiter',
  'anext', '__import__', 'SystemExit', 'KeyboardInterrupt', 'StopIteration', 'StopAsyncIteration', 'GeneratorExit', 'quit', 'exit',
]);

/** Member names that are standard library / built-in container or DOM operations. */
const NOISE_MEMBERS = new Set([
  'push', 'pop', 'shift', 'unshift', 'map', 'filter', 'reduce', 'forEach', 'find', 'findIndex', 'some', 'every',
  'includes', 'indexOf', 'join', 'split', 'trim', 'trimStart', 'trimEnd', 'slice', 'splice', 'concat', 'sort', 'reverse',
  'keys', 'values', 'entries', 'toString', 'toFixed', 'toLowerCase', 'toUpperCase', 'replace', 'replaceAll', 'match',
  'matchAll', 'test', 'exec', 'startsWith', 'endsWith', 'padStart', 'padEnd', 'then', 'catch', 'finally', 'has', 'add',
  'append', 'appendChild', 'removeChild', 'prepend', 'querySelector', 'querySelectorAll', 'getElementById',
  'getElementsByClassName', 'addEventListener', 'removeEventListener', 'preventDefault', 'stopPropagation',
  'createElement', 'setAttribute', 'getAttribute', 'removeAttribute', 'toggle', 'contains', 'focus', 'blur', 'reset',
  'log', 'info', 'warn', 'error', 'debug', 'trace', 'bind', 'call', 'apply', 'flat', 'flatMap', 'fill', 'at', 'charAt',
  'charCodeAt', 'substring', 'substr', 'toISOString', 'getTime', 'now', 'valueOf', 'stringify', 'assign', 'freeze',
  'isArray', 'from', 'of', 'resolve', 'reject', 'race', 'allSettled', 'clone', 'cloneNode', 'closest', 'insertBefore',
  'insertAdjacentHTML', 'scrollIntoView', 'getItem', 'setItem', 'removeItem', 'open', 'close', 'read_text', 'write_text',
  'read_bytes', 'mkdir', 'iterdir', 'readlines', 'is_file', 'is_dir', 'unlink', 'with_suffix', 'relative_to', 'discard',
  'intersection', 'union', 'difference', 'most_common', 'tolist', 'astype',
  // Python
  'append', 'extend', 'items', 'get', 'strip', 'lstrip', 'rstrip', 'lower', 'upper', 'startswith', 'endswith', 'update',
  'copy', 'setdefault', 'popitem', 'format', 'encode', 'decode', 'sleep', 'getenv', 'exists', 'join', 'dumps', 'loads',
  'isoformat', 'strftime', 'strptime', 'debug', 'exception', 'critical', 'warning', 'getLogger', 'basicConfig',
  // more container / string methods (JS Map/Set and Python str/list/dict); `set`/`get`/`has`/`delete` are also
  // what Map, Set and key-value clients (redis) expose, so a lone project method with one of these names is
  // never assumed to be the target of a call on an object of unknown type
  'set', 'delete', 'clear', 'partition', 'rpartition', 'splitlines', 'rsplit', 'casefold', 'title', 'capitalize', 'zfill',
  'isdigit', 'isalpha', 'isalnum', 'isspace', 'remove', 'insert', 'count', 'center', 'ljust', 'rjust', 'expandtabs',
  'removeprefix', 'removesuffix', 'translate', 'maketrans', 'fromkeys', 'issubset', 'issuperset', 'symmetric_difference',
  'localeCompare', 'normalize', 'codePointAt', 'search', 'lastIndexOf', 'findLast', 'findLastIndex', 'toSorted',
  'toReversed', 'with', 'groupBy',
]);

export function isBuiltinRoot(id: string): boolean {
  return BUILTIN_ROOTS.has(id);
}

export function isNoiseMember(name: string): boolean {
  return NOISE_MEMBERS.has(name);
}

/** Callee shapes that send an HTTP response on the server side. */
const RESPONSE_MEMBER = /^(res|response|reply|ctx|c|h|resp)\.(?:.*\.)?(json|send|status|sendStatus|end|redirect|render|code|sendFile|download|type|header|set|cookie|clearCookie|jsonp|html|text|body)$/;
const PY_RESPONSE = /^(jsonify|make_response|JSONResponse|HTMLResponse|PlainTextResponse|RedirectResponse|Response|render_template|redirect|HttpResponse|JsonResponse|render|abort|send_file|StreamingResponse|FileResponse)$/;

/** Strip argument lists from a callee chain: "res.status(201).json" -> "res.status.json". */
export function stripCallChain(callee: string): string {
  // most callees are plain names, and every one of them is asked for many times
  if (!/[([\s?]/.test(callee)) return callee;
  let out = '';
  let depth = 0;
  for (const ch of callee) {
    if (ch === '(' || ch === '[') {
      depth++;
      continue;
    }
    if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0) out += ch;
  }
  return out.replace(/\?\./g, '.').replace(/\s+/g, '').replace(/^await/, '').replace(/^new/, '');
}

export function calleeSegments(callee: string): string[] {
  return stripCallChain(callee).split('.').filter(Boolean);
}

/** Last identifier of a callee ("this.repo.save" -> "save"). */
export function calleeName(callee: string): string {
  const segs = calleeSegments(callee);
  return segs[segs.length - 1] ?? callee;
}

export interface ClassifyContext {
  side: Side;
  path: string;
  params: string[];
  isExternalRoot: (identifier: string) => boolean;
  /** the name is a variable of this file */
  isLocalName: (name: string) => boolean;
  /** the class around the call inherits from a class of a library, which may define the method */
  inheritsFromLibrary: boolean;
}

/** Classify a call that is not resolved to a project symbol. */
export function classifyUnresolvedCall(callee: string, args: string | undefined, cx: ClassifyContext): CallClass {
  const segs = calleeSegments(callee);
  if (!segs.length) return { kind: 'noise' };
  // "(...).strip", "`...`.trim" and "(async () => {...})": called on a value that is written right here
  if (/^([.'"`{]|(async)?(function|=>|\w*=>))/.test(stripCallChain(callee))) return { kind: 'noise' };
  const root = segs[0];
  const name = segs[segs.length - 1];
  const chain = segs.join('.');
  const lowerName = name.toLowerCase();
  const full = `${callee} ${args ?? ''}`;

  // --- server-side responses and error forwarding ---------------------------------------
  if (cx.side === 'server') {
    // `const data = await response.json()`: reading the body of a fetched response, not sending one
    if (/^(response|resp|r)\.(json|text|blob|arrayBuffer)$/.test(chain) && !(args ?? '').trim()) return { kind: 'noise' };
    if (RESPONSE_MEMBER.test(chain)) {
      if (/\.(status|header|set|type|cookie|clearCookie)$/.test(chain) && !/\.(json|send|end|sendStatus|render|redirect)/.test(chain)) {
        // "res.status(201)" alone (the chained .json is usually its own call record)
        return { kind: 'noise' };
      }
      return {
        kind: 'response',
        status: extractStatusCode(full) ?? (/\.redirect$/.test(chain) ? 302 : undefined),
        render: /\.render$/.test(chain),
        redirect: /\.redirect$/.test(chain),
      };
    }
    if (segs.length === 1 && PY_RESPONSE.test(name)) {
      return {
        kind: 'response',
        status: extractStatusCode(full),
        render: /render/.test(name),
        redirect: /redirect/i.test(name),
      };
    }
    if (segs.length === 1 && root === 'next' && args && args.trim() && args.trim() !== "'route'" && args.trim() !== "'router'") {
      return { kind: 'error-forward' };
    }
    if (segs.length === 1 && root === 'next') return { kind: 'noise' };
  }

  // --- startup ---------------------------------------------------------------------------
  if (/\.listen$/.test(chain) || /^(uvicorn\.run|app\.run|server\.serve_forever|serve|web\.run_app)$/.test(chain)) {
    return { kind: 'listen' };
  }

  // --- database transactions ---------------------------------------------------------------
  if (/^(transaction|begin|beginTransaction|atomic|startTransaction|\$transaction)$/i.test(name)) return { kind: 'transaction' };
  if (/^commit$/i.test(name) && segs.length > 1) return { kind: 'commit' };

  // --- validation ----------------------------------------------------------------------------
  if (
    (/valid|sanitiz|^assert[A-Z_]|^check[A-Z_]|^verify/i.test(name) && !/invalidat/i.test(name)) ||
    ((name === 'parse' || name === 'safeParse' || name === 'parseAsync' || name === 'model_validate') && segs.length > 1 && !BUILTIN_ROOTS.has(root))
  ) {
    return { kind: 'validate' };
  }

  // --- client rendering --------------------------------------------------------------------
  if (cx.side === 'client') {
    if (/^(render|draw|display|show|refresh|repaint|rerender)/i.test(name) && !NOISE_MEMBERS.has(name)) return { kind: 'render' };
    if (segs.length === 1 && /^set[A-Z]\w*/.test(name)) return { kind: 'render' }; // React state setter
    if (/^(ReactDOM\.render|root\.render|createRoot\.render)$/.test(chain)) return { kind: 'render' };
    if (/^(res|response|r)\.(json|text|blob|arrayBuffer|formData)$/.test(chain)) return { kind: 'noise' };
  }

  // --- built-ins / standard library ------------------------------------------------------------
  if (BUILTIN_ROOTS.has(root) && !cx.params.includes(root)) return { kind: 'noise' };
  // well-known container/string/DOM methods are library calls whatever the receiver is
  if (segs.length > 1 && NOISE_MEMBERS.has(name) && !(segs.length === 2 && (root === 'this' || root === 'self'))) return { kind: 'noise' };
  // constructing an exception object is part of the raise/throw that uses it
  if (/^[A-Z]\w*(Error|Exception)$/.test(name)) return { kind: 'noise' };

  // --- external package calls -------------------------------------------------------------------
  if (cx.isExternalRoot(root)) return { kind: 'library', pkg: root };

  // --- calls nobody in the project defines ------------------------------------------------------------
  if (segs.length === 1) {
    if (/^(next|done|cb|callback|resolve|reject)$/.test(lowerName) || cx.params.includes(root)) return { kind: 'handed-in', what: `\`${name}\`` };
    if (cx.isLocalName(name)) return { kind: 'other-member' };
    return { kind: 'unresolved', reason: `\`${name}\` is not defined in the files that were read` };
  }
  if ((root === 'this' || root === 'self') && segs.length === 2) {
    if (cx.inheritsFromLibrary) return { kind: 'other-member' };
    return { kind: 'unresolved', reason: `\`${chain}\` is set while the program runs` };
  }
  if (cx.params.includes(root) && !['req', 'request', 'res', 'response', 'ctx', 'event', 'e', 'evt', 'err', 'error'].includes(root)) {
    return { kind: 'handed-in', what: `\`${chain}\`` };
  }
  return { kind: 'other-member' };
}
