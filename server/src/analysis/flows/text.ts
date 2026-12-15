/**
 * Plain-language text helpers for flow names, step titles and descriptions.
 *
 * Everything here is pure string manipulation over identifiers and literals
 * taken from the analyzed source (treated as data, never executed).
 */

/** Verbs that commonly start function names; used to turn identifiers into sentences. */
const VERBS = new Set([
  'add', 'aggregate', 'answer', 'apply', 'ask', 'assign', 'authenticate', 'authorize', 'build', 'cache', 'calculate',
  'cancel', 'check', 'chunk', 'clean', 'clear', 'close', 'collect', 'commit', 'compare', 'compute', 'connect', 'consume',
  'convert', 'count', 'create', 'decode', 'delete', 'deserialize', 'display', 'dispatch', 'download', 'draw', 'edit',
  'embed', 'emit', 'encode', 'enqueue', 'ensure', 'enrich', 'evaluate', 'execute', 'export', 'extract', 'fetch',
  'filter', 'find', 'finish', 'fit', 'format', 'fuse', 'generate', 'get', 'handle', 'hash', 'hide', 'import', 'index',
  'ingest', 'init', 'initialize', 'insert', 'invalidate', 'invoke', 'list', 'load', 'log', 'login', 'logout', 'lookup',
  'make', 'map', 'mark', 'merge', 'move', 'normalize', 'notify', 'open', 'parse', 'patch', 'persist', 'plan', 'post',
  'predict', 'prepare', 'process', 'publish', 'push', 'put', 'query', 'rank', 'read', 'record', 'refresh', 'register',
  'reload', 'remove', 'render', 'reply', 'request', 'rerank', 'reset', 'resolve', 'respond', 'restore', 'retrieve',
  'retry', 'return', 'run', 'sanitize', 'save', 'schedule', 'score', 'search', 'select', 'send', 'serialize', 'set',
  'setup', 'show', 'sign', 'sort', 'split', 'start', 'stop', 'store', 'stream', 'submit', 'subscribe', 'summarize',
  'sync', 'toggle', 'tokenize', 'track', 'train', 'transform', 'translate', 'update', 'upload', 'upsert', 'validate',
  'verify', 'write', 'describe', 'derive', 'detect', 'group', 'wrap', 'attach', 'mount', 'bind', 'disconnect', 'migrate',
  'seed', 'measure', 'broadcast', 'pick', 'choose', 'decide', 'route', 'classify', 'label', 'answer', 'cite', 'check',
]);

/** Verbs after which a singular object takes the indefinite article ("Create a task"). */
const CREATE_VERBS = new Set(['add', 'create', 'insert', 'make', 'build', 'generate', 'register', 'submit', 'post', 'enqueue', 'record']);

/** Words that never take an article. */
const NO_ARTICLE = new Set(['all', 'by', 'from', 'to', 'with', 'for', 'in', 'on', 'of', 'and', 'or', 'into', 'if', 'data', 'info', 'metadata', 'state', 'config', 'settings', 'input', 'output', 'feedback', 'evidence', 'information', 'progress']);

/** Generic handler names that carry no business meaning. */
const GENERIC_NAMES = new Set(['handler', 'handle', 'index', 'default', 'anonymous', 'callback', 'cb', 'fn', 'func', 'main', 'route', 'controller', 'run', 'execute', 'action', 'listener', 'wrapper', 'inner', 'lambda']);

export function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Split an identifier into lower-case words: "getTaskById" -> ["get","task","by","id"], "hybrid_search" -> ["hybrid","search"]. */
export function splitWords(id: string): string[] {
  return id
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

export function isPlural(word: string): boolean {
  const w = word.toLowerCase();
  return w.length > 3 && w.endsWith('s') && !/(ss|us|is|ics)$/.test(w);
}

export function singular(word: string): string {
  const w = word;
  if (/ies$/i.test(w) && w.length > 4) return w.slice(0, -3) + 'y';
  if (/(sses|xes|ches|shes|zes)$/i.test(w)) return w.slice(0, -2);
  if (isPlural(w)) return w.slice(0, -1);
  return w;
}

/**
 * Indefinite article by pronunciation, not spelling: "a user", "a unit", "a URL", "a one-off",
 * "an hour", "an API", "an SQL query", "an update".
 */
export function articleFor(word: string): string {
  const raw = word.trim();
  const w = raw.toLowerCase();
  if (!w) return 'a';
  if (/^(u[bcfhjkqrstn][aeiou]|uni|uti|ura|uri|uro|url|uuid|usu|eu|ewe|one\b|once\b)/.test(w)) return 'a';
  if (/^(hour|honest|honou?r|heir)/.test(w)) return 'an';
  // acronyms read letter by letter ("an API", "an HTTP request", "a REST API")
  if (/^[A-Z]{2,}\b/.test(raw)) return /^[AEFHILMNORSX]/.test(raw) ? 'an' : 'a';
  return /^[aeiou]/.test(w) ? 'an' : 'a';
}

/** True for a plain identifier ("createTask", "tasks.create"); false for synthetic labels ("POST /api/tasks handler"). */
export function isIdentifierName(name: string | null | undefined): name is string {
  return !!name && /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(name);
}

/** Step title for running a function: identifier -> sentence; synthetic label -> "Run the <label>". */
export function runTitle(name: string): string {
  return isIdentifierName(name) ? sentenceFromIdentifier(name.split('.').pop() ?? name) : `Run the ${name}`;
}

/** True when the identifier is a generic name such as "handler" or "index". */
export function isGenericName(name: string): boolean {
  const words = splitWords(name);
  if (!words.length) return true;
  return words.every((w) => GENERIC_NAMES.has(w) || w === 'on' || w === 'do');
}

/** Words of the identifier with a leading "handle"/"on"/"do" dropped ("handleSubmit" -> ["submit"]). */
export function meaningfulWords(name: string): string[] {
  let words = splitWords(name);
  // "handleSubmit" -> submit, "onCreateTask" -> create task; but "handleServiceError" keeps "handle"
  while (words.length > 1 && (words[0] === 'on' || words[0] === 'do' || (words[0] === 'handle' && VERBS.has(words[1])))) words = words.slice(1);
  return words;
}

/** True when the identifier starts with a known verb (after dropping handle/on prefixes). */
export function startsWithVerb(name: string): boolean {
  const w = meaningfulWords(name);
  return w.length > 0 && VERBS.has(w[0]);
}

/**
 * Turn an identifier into a short plain-language sentence:
 * "createTask" -> "Create a task", "validateTask" -> "Validate the task", "listTasks" -> "List tasks",
 * "hybrid_search" -> "Run hybrid search".
 */
export function sentenceFromIdentifier(name: string): string {
  const words = meaningfulWords(name);
  if (!words.length) return name || 'Run code';
  const [first, ...rest] = words;
  if (first === 'to' && rest.length) return `Convert to ${rest.join(' ')}`;
  if ((first === 'is' || first === 'has' || first === 'can' || first === 'should') && rest.length) return `Check whether ${first === 'is' ? 'it is' : first === 'has' ? 'it has' : first === 'can' ? 'it can' : 'it should'} ${rest.join(' ')}`;
  if (VERBS.has(first)) {
    if (!rest.length) return capitalize(first);
    const last = rest[rest.length - 1];
    let article = '';
    const opaque = rest.every((w) => w.length <= 2 || /^\d+$/.test(w));
    if (!opaque && !NO_ARTICLE.has(rest[0]) && !isPlural(last) && !NO_ARTICLE.has(last)) {
      article = CREATE_VERBS.has(first) ? articleFor(rest[0]) : 'the';
    }
    return capitalize(`${first} ${article ? article + ' ' : ''}${rest.join(' ')}`);
  }
  return `Run ${words.join(' ')}`;
}

/** Short HTTP reason phrase for common status codes. */
export function statusPhrase(code: number): string {
  const phrases: Record<number, string> = {
    200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found',
    303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 400: 'Bad Request', 401: 'Unauthorized',
    403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 409: 'Conflict', 410: 'Gone',
    413: 'Payload Too Large', 415: 'Unsupported Media Type', 422: 'Unprocessable Entity', 429: 'Too Many Requests',
    500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
  };
  return phrases[code] ?? '';
}

/** First HTTP-status-looking number in a text ("res.status(400).json(...)", "HTTPException(status_code=404)", "jsonify(e), 400"). */
export function extractStatusCode(text: string | undefined | null): number | undefined {
  if (!text) return undefined;
  const patterns = [
    /(?:status|sendStatus|code|status_code|statusCode)\s*[(=:]\s*(\d{3})\b/i,
    /abort\(\s*(\d{3})\b/i,
    /,\s*(\d{3})\s*\)?\s*$/,
    /\bHTTP_(\d{3})/,
  ];
  for (const p of patterns) {
    const m = p.exec(text);
    if (m) {
      const n = Number(m[1]);
      if (n >= 100 && n <= 599) return n;
    }
  }
  return undefined;
}

/** Trim a source preview to a readable single line. */
export function preview(text: string | null | undefined, max = 100): string {
  if (!text) return '';
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? one.slice(0, max - 1) + '…' : one;
}

/** Quote a code fragment for inline display. */
export function code(text: string): string {
  return '`' + preview(text, 80).replace(/`/g, "'") + '`';
}

/** Humanize a resource identifier such as a table or argument name ("task_items" -> "task items"). */
export function humanize(id: string): string {
  return splitWords(id).join(' ');
}

/** Best-effort description of a response payload expression ("task" -> "the new task" when created). */
export function payloadPhrase(args: string | undefined, status: number | undefined): string {
  const a = (args ?? '').trim();
  if (!a) return '';
  if (/^[A-Za-z_$][\w$]*$/.test(a)) {
    const words = humanize(a);
    if (['err', 'error', 'errors', 'e', 'ex'].includes(a)) return 'with the error details';
    return status === 201 ? `with the new ${words}` : `with the ${words}`;
  }
  const shorthand = /^\{\s*([A-Za-z_$][\w$]*)\s*\}$/.exec(a);
  if (shorthand) return status === 201 ? `with the new ${humanize(shorthand[1])}` : `with the ${humanize(shorthand[1])}`;
  if (/^\{\s*(error|message|detail|errors)\b/.test(a)) return 'with an error message';
  if (a.startsWith('{') || a.startsWith('[')) return 'with a JSON body';
  return '';
}

/** Nouns that look plural but name one thing (a stats summary is read, not listed). */
const PLURAL_ONLY = new Set(['stats', 'statistics', 'settings', 'metrics', 'analytics', 'news', 'status', 'health', 'details', 'info', 'preferences', 'totals', 'counts', 'summary']);

/** Business-facing name for an HTTP route ("POST /api/tasks" + createTask -> "Create a task"). */
export function routeFlowName(method: string, route: string, handlerName?: string | null): string {
  if (handlerName && !isGenericName(handlerName) && startsWithVerb(handlerName)) {
    const words = splitWords(handlerName);
    if (words.length > 1) return sentenceFromIdentifier(handlerName);
    // a bare-verb handler (`user.edit`, `post.list`) says what happens but not to what: take the
    // object from the route ("PUT /user/:id/edit" + update -> "Update a user", "GET /posts" + list -> "List posts")
    const fromPath = routeFlowName(method, route, null);
    if (!/^Handle /.test(fromPath) && fromPath.includes(' ')) {
      return `${capitalize(words[0])} ${fromPath.slice(fromPath.indexOf(' ') + 1)}`;
    }
    return `${sentenceFromIdentifier(handlerName)} (${method.toUpperCase()} ${route})`;
  }
  const segs = route.split('/').filter(Boolean);
  const isParam = (s: string) => /^[:{<[*]/.test(s);
  const literals = segs.filter((s) => !isParam(s) && !/^(api|v\d+)$/i.test(s));
  const endsWithParam = segs.length > 0 && isParam(segs[segs.length - 1]);
  const m = method.toUpperCase();
  if (!literals.length) return m === 'GET' ? 'Load the home page' : `${capitalize(m.toLowerCase())} the root endpoint`;
  const last = literals[literals.length - 1];
  const lastWords = splitWords(last);
  const resource = lastWords.join(' ');
  const one = singular(lastWords[lastWords.length - 1] ?? last);
  const oneFull = [...lastWords.slice(0, -1), one].join(' ');
  const prev = literals.length > 1 ? literals[literals.length - 2] : null;
  const prevOne = prev ? singular(humanize(prev).split(' ').pop() ?? prev) : null;
  if (lastWords.length && VERBS.has(lastWords[0]) && !isPlural(last)) {
    // e.g. POST /api/search, POST /login; never a bare verb ("Delete" for DELETE /delete)
    if (lastWords.length > 1) return capitalize(lastWords.join(' '));
    if (prevOne) return `${capitalize(lastWords[0])} ${articleFor(prevOne)} ${prevOne}`;
    return `Handle ${m} ${route}`;
  }
  if (m === 'GET' && !endsWithParam && PLURAL_ONLY.has(lastWords[lastWords.length - 1] ?? '')) {
    // GET /api/tasks/stats -> "Get the task stats" (not "List stats")
    return `Get the ${prevOne ? `${prevOne} ` : ''}${resource}`;
  }
  switch (m) {
    case 'GET':
      return endsWithParam ? `Get ${articleFor(oneFull)} ${oneFull}` : isPlural(last) ? `List ${resource}` : `Get ${resource}`;
    case 'POST':
      return isPlural(last) || endsWithParam ? `Create ${articleFor(oneFull)} ${oneFull}` : `Submit ${resource}`;
    case 'PUT':
    case 'PATCH':
      return `Update ${articleFor(oneFull)} ${oneFull}`;
    case 'DELETE':
      return `Delete ${articleFor(oneFull)} ${oneFull}`;
    default:
      return `${capitalize(m.toLowerCase())} ${resource}`;
  }
}

/** Business-facing name for a UI event ("submit" on "#new-task-form" -> "Submit the new task form"). */
export function uiFlowName(event: string, element: string | null | undefined, handlerName: string | null | undefined): string {
  const ev = event.replace(/^on/i, '').toLowerCase();
  const elWords = element
    ? splitWords(element.replace(/^[#.]/, '').replace(/\[.*?\]/g, ''))
        .map((w) => (w === 'btn' ? 'button' : w))
        .filter((w) => !['el', 'elem', 'element', 'id', 'js'].includes(w))
    : [];
  const handlerWords = handlerName ? meaningfulWords(handlerName).filter((w) => w !== ev) : [];
  switch (ev) {
    case 'submit': {
      const words = elWords.length ? elWords : handlerWords;
      if (!words.length) return 'Submit the form';
      return words.includes('form') ? `Submit the ${words.join(' ')}` : `Submit the ${words.join(' ')} form`;
    }
    case 'click':
    case 'dblclick': {
      if (handlerName && startsWithVerb(handlerName) && !isGenericName(handlerName)) return withObject(sentenceFromIdentifier(handlerName), elWords);
      if (!elWords.length) return 'Click a control';
      const hasNoun = elWords.some((w) => ['button', 'link', 'item', 'icon', 'tab', 'checkbox', 'toggle', 'menu'].includes(w));
      return `Click the ${elWords.join(' ')}${hasNoun ? '' : ' button'}`;
    }
    case 'change':
    case 'input':
      return elWords.length ? `Change the ${elWords.join(' ')}` : handlerName ? withObject(sentenceFromIdentifier(handlerName), elWords) : 'Change an input';
    case 'load':
    case 'domcontentloaded':
      return 'Load the page';
    case 'keydown':
    case 'keyup':
    case 'keypress':
      return elWords.length ? `Press a key in the ${elWords.join(' ')}` : 'Press a key';
    default:
      if (handlerName && startsWithVerb(handlerName) && !isGenericName(handlerName)) return withObject(sentenceFromIdentifier(handlerName), elWords);
      return `${capitalize(ev || 'interact')}${elWords.length ? ' on the ' + elWords.join(' ') : ''}`;
  }
}

/** A flow name is never a bare verb: "Delete" -> "Delete in the task list" (or "... on the page"). */
function withObject(sentence: string, elWords: string[]): string {
  if (/\s/.test(sentence.trim())) return sentence;
  return `${sentence} ${elWords.length ? `in the ${elWords.join(' ')}` : 'on the page'}`;
}

/** Readable words of a UI element selector ("#task-list" -> ["task", "list"]). */
export function elementWords(element: string | null | undefined): string[] {
  if (!element) return [];
  return splitWords(element.replace(/^[#.]/, '').replace(/\[.*?\]/g, ''))
    .map((w) => (w === 'btn' ? 'button' : w))
    .filter((w) => !['el', 'elem', 'element', 'id', 'js', 'document', 'window'].includes(w));
}

/** "User submits the new task form" style trigger description for UI events. */
export function uiTriggerSentence(event: string, element: string | null | undefined): string {
  const ev = event.replace(/^on/i, '').toLowerCase();
  const words = element
    ? splitWords(element.replace(/^[#.]/, '').replace(/\[.*?\]/g, ''))
        .map((w) => (w === 'btn' ? 'button' : w))
        .filter((w) => !['el', 'elem', 'element', 'id', 'js'].includes(w))
    : [];
  const what = words.length ? `the ${words.join(' ')}` : 'the page';
  switch (ev) {
    case 'submit':
      return `User submits ${words.length && !words.includes('form') ? what + ' form' : what}`;
    case 'click':
      return `User clicks ${what}`;
    case 'dblclick':
      return `User double-clicks ${what}`;
    case 'change':
    case 'input':
      return `User changes ${what}`;
    case 'load':
    case 'domcontentloaded':
      return 'The page finishes loading';
    case 'keydown':
    case 'keyup':
    case 'keypress':
      return `User presses a key in ${what}`;
    default:
      return `User triggers "${ev}" on ${what}`;
  }
}

/** Stable, readable slug for flow ids (longer than resources.slug, keeps words). */
export function flowSlug(s: string, max = 80): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, max)
      .replace(/-+$/g, '') || 'flow'
  );
}

/** Parameter names from a signature text such as "createTask(req, res)" or "def run(self, query: str)". */
export function paramsFromSignature(signature: string | undefined): string[] {
  if (!signature) return [];
  const open = signature.indexOf('(');
  const close = signature.lastIndexOf(')');
  if (open < 0 || close <= open) return [];
  const inner = signature.slice(open + 1, close);
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of inner) {
    if ('([{<'.includes(ch)) depth++;
    if (')]}>'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out
    .map((p) => p.trim().replace(/^\.\.\.|^\*+/, ''))
    .map((p) => /^[A-Za-z_$][\w$]*/.exec(p)?.[0] ?? '')
    .filter((p) => p && p !== 'self' && p !== 'cls');
}
