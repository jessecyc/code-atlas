/** Ideas that the parsers already proved: functions, classes, addresses, requests, settings, commands, calls of an AI model. */
import type { ParsedAiCall, ParsedFile, ParsedRoute, SymbolInfo } from '@codeatlas/shared';
import type { CanonicalConceptSlug } from '../validate.js';
import type { CodeFile } from './code.js';
import type { Proof, Use, Words } from './proof.js';
import { TRANSACTIONS } from './words.js';

/** one use for every fact that `keep` lets through, with the name it stands for when there is one */
function usesOf<T extends { line: number }>(files: CodeFile[], facts: (f: ParsedFile) => readonly T[] | undefined, name?: (fact: T, file: CodeFile) => string | undefined, keep: (fact: T, file: CodeFile) => boolean = () => true): Use[] {
  return files.flatMap((f) => (facts(f.facts) ?? []).filter((x) => keep(x, f)).map((x): Use => ({ path: f.path, line: x.line, name: name?.(x, f) })));
}

/** what stands in the code as a name; the parsers describe a nameless function in words */
const isName = (name: string): boolean => /^[\w$#]+$/.test(name);

function symbolUses(files: CodeFile[], keep: (s: SymbolInfo, f: CodeFile) => boolean): Use[] {
  return files.flatMap((f) => f.facts.symbols.filter((s) => keep(s, f)).map((s): Use => ({ path: f.path, line: s.startLine, name: isName(s.qualifiedName) ? s.qualifiedName : s.name })));
}

const FUNCTION_KINDS = new Set<SymbolInfo['kind']>(['function', 'method', 'component']);

/**
 * A function with a name of its own or a method of a class; not a function that is only a value in an object. In
 * JavaScript the name has to be written where the function starts: `function save(`, `save(` in a class, `const save =`.
 * A function handed to another one (`useMutation({ mutationFn: () => ... })`) has no name, whatever it is stored in.
 */
function isNamedFunction(s: SymbolInfo, f: CodeFile): boolean {
  if (!FUNCTION_KINDS.has(s.kind) || !isName(s.name)) return false;
  if (s.kind === 'method' && !f.facts.symbols.some((parent) => parent.kind === 'class' && s.qualifiedName === `${parent.qualifiedName}.${s.name}`)) return false;
  return f.family !== 'js' || declaredAt(s.name, f.bare[s.startLine - 1] ?? '');
}

const escape = (s: string): string => s.replace(/[$]/g, '\\$&');

/** what follows `name =` when a function is defined there, also through one call such as useCallback( or memo( */
const FUNCTION_VALUE = String.raw`([\w$.]+(<[^>]*>)?\(\s*)?(async\s+)?(<[^>]*>\s*)?(function\b|\(|[\w$]+\s*=>)`;

/** `function name(`, `async name(`, `name<T>(`, `get name(`, `const name = (`, `name: Handler = async (`, `const name = memo(function` */
function declaredAt(name: string, line: string): boolean {
  const n = escape(name);
  return new RegExp(String.raw`\bfunction\s*\*?\s*${n}\b|(^|[^\w$.])${n}\s*(<[^>]*>\s*)?\(|(^|[^\w$.])${n}\s*(:[^=]+)?=\s*${FUNCTION_VALUE}`).test(line);
}

/** "(name: str, n: int) -> dict", but not "(self)" */
const hasTypeHints = (s: SymbolInfo, f: CodeFile): boolean => f.family === 'py' && isNamedFunction(s, f) && /->|\w\s*:\s*\w/.test(s.signature ?? '');

/** a `finally` block catches nothing; what the parsers call an error middleware is only known by the shape of its parameters */
const ERROR_KINDS = new Set(['try-catch', 'except', 'throw', 'raise']);
/** `fetch(url).catch(() => null)`: a promise that failed is caught too */
const PROMISE_CATCH = /\.catch$/;

export function languageProofs(files: CodeFile[]): Proof[] {
  return [
    { idea: 'functions-and-call-stack', what: ['named function', 'named functions'], uses: symbolUses(files, isNamedFunction) },
    {
      idea: 'modules-and-imports',
      what: ['import of another file of this project', 'imports of other files of this project'],
      uses: usesOf(files, (f) => f.imports.filter((i) => i.resolvedPath)),
    },
    { idea: 'asynchronous-programming', what: ['named async function', 'named async functions'], uses: symbolUses(files, (s, f) => s.isAsync === true && isNamedFunction(s, f)) },
    {
      idea: 'error-handling',
      what: ['place that raises or catches an error', 'places that raise or catch an error'],
      uses: [...usesOf(files, (f) => f.errorHandling, undefined, (e) => ERROR_KINDS.has(e.kind)), ...usesOf(files, (f) => f.calls, undefined, (c, f) => f.family === 'js' && PROMISE_CATCH.test(c.callee))],
    },
    { idea: 'classes-and-objects', what: ['class', 'classes'], uses: symbolUses(files, (s) => s.kind === 'class') },
    { idea: 'type-systems', what: ['type described in the code', 'types described in the code'], uses: symbolUses(files, (s, f) => f.family === 'js' && (s.kind === 'interface' || s.kind === 'type')) },
    { idea: 'type-systems', what: ['function with type hints', 'functions with type hints'], uses: symbolUses(files, hasTypeHints) },
    { idea: 'react-components', what: ['React component', 'React components'], uses: files.some((f) => f.importsFrom(/^(react|next)$/)) ? symbolUses(files, (s) => s.kind === 'component') : [] },
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Web
// ---------------------------------------------------------------------------------------------------------------

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const PAGE_EVENTS = /^(on:?)?(click|dblclick|submit|change|input|key(down|up|press)|focus|blur|mouse\w+|pointer\w+|touch\w+|drag\w*|drop|scroll|wheel|paste|copy|DOMContentLoaded|load|beforeunload|popstate|hashchange|resize|visibilitychange)$/i;

/** the reaction is written in the code, not in a text such as an example in a tutorial */
const LISTENS = /addEventListener|\.on\(|\bon[a-z]/i;

const isAddress = (r: ParsedRoute): boolean => METHODS.includes(r.method.toUpperCase()) || r.method.toUpperCase() === 'ALL';
/** how a page asks a server; programs outside the browser use other ways for an address without a host */
const PAGE_REQUESTS = new Set(['fetch', 'axios', 'xhr', 'ky', 'jquery']);
const isRelative = (url: string | null): boolean => url !== null && /^\/(?!\/)/.test(url);

export function webProofs(files: CodeFile[]): Proof[] {
  const requests = usesOf(files, (f) => f.httpCalls, (h) => (h.url ? `${h.method ?? 'GET'} ${h.url}` : undefined));
  return [
    { idea: 'http', what: ['address that this project answers', 'addresses that this project answers'], uses: onceEach(files, (f) => f.facts.routes.filter(isAddress).map((r) => [`${r.method.toUpperCase()} ${addressKey(r.path)}`, addressKey(r.path) && { path: f.path, line: r.line, name: `${r.method.toUpperCase()} ${r.path}` }])) },
    { idea: 'http', what: ['request over the web', 'requests over the web'], uses: requests },
    { idea: 'rest-api', what: ['address that answers more than one kind of request', 'addresses that answer more than one kind of request'], uses: onceEach(files, (f) => addressesWithSeveralMethods(f).map((u) => [u.name!, u])) },
    {
      idea: 'dom-and-events',
      what: ['reaction to a click, a key or another event on the page', 'reactions to clicks, keys and other events on the page'],
      uses: usesOf(files, (f) => f.uiHandlers, (u) => u.event, (u, f) => (f.family === 'js' || f.family === 'html') && u.intrinsic !== false && PAGE_EVENTS.test(u.event) && LISTENS.test(f.bare[u.line - 1] ?? '')),
    },
    {
      idea: 'fetch-and-ajax',
      what: ['request from the page to its own server', 'requests from the page to its own server'],
      uses: usesOf(files, (f) => f.httpCalls, (h) => `${h.method ?? 'GET'} ${h.url}`, (h) => PAGE_REQUESTS.has(h.via) && isRelative(h.url)),
    },
    { idea: 'client-server-model', what: ['request that another part of this project answers', 'requests that another part of this project answers'], uses: requestsAnsweredHere(files) },
    ...answeredStatus(files, 'input-validation', [400, 422], ['place that refuses a request because something in it is wrong', 'places that refuse a request because something in it is wrong']),
    ...answeredStatus(files, 'authentication', [401], ['place that refuses a request because it is not clear who sent it', 'places that refuse a request because it is not clear who sent it']),
    ...answeredStatus(files, 'rate-limiting', [429], ['place that refuses a request because there were too many', 'places that refuse a request because there were too many']),
  ];
}

/** The same address in two servers of a project is one address; the one outside the tests is told. */
function onceEach(files: CodeFile[], of: (f: CodeFile) => [string, Use | null | ''][]): Use[] {
  const all = [...files].sort((a, b) => Number(a.isTest) - Number(b.isTest)).flatMap(of);
  const found = new Map<string, Use>();
  for (const [key, use] of all) if (use && !found.has(key)) found.set(key, use);
  return [...found.values()];
}

/** "GET and POST /api/tasks": the same address reads and changes the same thing */
function addressesWithSeveralMethods(f: CodeFile): Use[] {
  const byPath = new Map<string, ParsedRoute[]>();
  for (const r of f.facts.routes) if (METHODS.includes(r.method.toUpperCase()) && addressKey(r.path)) byPath.set(r.path, [...(byPath.get(r.path) ?? []), r]);
  return [...byPath].flatMap(([path, routes]): Use[] => {
    const methods = METHODS.filter((m) => routes.some((r) => r.method.toUpperCase() === m));
    return methods.length > 1 ? [{ path: f.path, line: routes[0].line, name: `${methods.slice(0, -1).join(', ')} and ${methods.at(-1)} ${path}` }] : [];
  });
}

/**
 * The numbers of HTTP have a fixed meaning, so an answer with 401 is proof. It counts only when the project answers
 * requests in one of these files: elsewhere the number describes what another service said.
 */
function answeredStatus(files: CodeFile[], idea: CanonicalConceptSlug, statuses: number[], what: Words): Proof[] {
  const answers = files.filter((f) => f.facts.responses?.some((r) => statuses.includes(r.status ?? 0)));
  if (!answers.some((f) => !f.isTest && f.facts.routes.length > 0)) return [];
  return [{ idea, what, uses: usesOf(answers, (f) => f.responses, undefined, (r) => statuses.includes(r.status ?? 0)) }];
}

const PARAMETER = /^(:\w+\??|\{[^}]+\}|<[^>]+>|\$\{[^}]*\}+)$/;

/** "/api/tasks/:id" and "/api/tasks/${task.id}" are the same address; null for the ones that answer everything */
function addressKey(address: string): string | null {
  const path = address.split(/[?#]/)[0].replace(/\/+$/, '');
  if (!path.startsWith('/') || path.includes('*') || path.includes(':path}') || /\(/.test(path.replace(/\$\{[^}]*\}/g, ''))) return null;
  return path.split('/').map((s) => (PARAMETER.test(s) ? ':' : s)).join('/');
}

/** A request is answered by an address with the same parts; a part that is a parameter of either one stands for any part. */
function requestsAnsweredHere(files: CodeFile[]): Use[] {
  const answered: { method: string; parts: string[]; path: string }[] = [];
  for (const f of files) {
    for (const r of f.facts.routes.filter(isAddress)) {
      const key = addressKey(r.path);
      const method = r.method.toUpperCase();
      if (key) for (const m of method === 'ALL' ? METHODS : [method]) answered.push({ method: m, parts: key.split('/'), path: f.path });
    }
  }
  const sameParts = (a: string[], b: string[]) => a.length === b.length && a.every((p, i) => p === b[i] || p === ':' || b[i] === ':');
  return usesOf(files, (f) => f.httpCalls, (h) => `${h.method ?? 'GET'} ${h.url}`, (h, f) => {
    const key = isRelative(h.url) ? addressKey(h.url!) : null;
    if (!key) return false;
    const method = (h.method ?? 'GET').toUpperCase();
    const parts = key.split('/');
    return answered.some((a) => a.method === method && a.path !== f.path && sameParts(a.parts, parts));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Settings, commands, data
// ---------------------------------------------------------------------------------------------------------------

/** a name such as MAX_OUTPUT_TOKENS counts tokens; it is not a secret */
const SECRET_NAME = /(^|_)(KEYS?|TOKEN|SECRETS?|PASSWORDS?|PASSWD|PASSPHRASE|CREDENTIALS?)$|SECRET|API_?KEY|PRIVATE_KEY/i;
const COUNTS = /(^|_)(MAX|MIN|NUM|COUNT|LENGTH|SIZE|TTL)(_|$)|PUBLIC_KEY$/i;
const isSecretName = (name: string): boolean => SECRET_NAME.test(name) && !COUNTS.test(name);

/** `process.env[name]`, `os.environ[key]`: a setting whose name the code works out; not `process.env[name] = value` */
const READ_BY_COMPUTED_NAME = { js: /(?<!\bdelete\s+)\b(process|import\.meta)\.env\s*\[(?![^\]]*\]\s*=(?!=))/, py: /(?<!\bdel\s+)\bos\.environ\s*\[(?![^\]]*\]\s*=(?!=))/ };

/**
 * Docker and workflow files give these values; only code reads them. Every field of a pydantic settings class is read
 * from outside, too. Each read is one use; `onePerLine` makes a place of a line.
 */
function settingsRead(f: CodeFile): Use[] {
  if (f.family !== 'js' && f.family !== 'py') return [];
  const named = f.facts.envVars.map((e): Use => ({ path: f.path, line: e.line, name: e.name }));
  const isNew = (line: number) => !named.some((u) => u.line === line);
  const byCall = f.facts.calls.filter((c) => /^os\.(getenv|environ\.get)$/.test(f.fullName(c.callee) ?? '') && isNew(c.line)).map((c): Use => ({ path: f.path, line: c.line }));
  const computed = READ_BY_COMPUTED_NAME[f.family];
  const byText = f.bare.flatMap((l, i): Use[] => (computed.test(l) && isNew(i + 1) && !byCall.some((u) => u.line === i + 1) ? [{ path: f.path, line: i + 1 }] : []));
  const unnamed = [...byCall, ...byText];
  const fields = f.importsFrom(/^pydantic_settings$/)
    ? f.facts.symbols
        .filter((s) => s.kind === 'class' && /\bBaseSettings\b/.test(f.bare[s.startLine - 1]))
        .flatMap((s) => f.bare.slice(s.startLine, s.endLine).flatMap((l, i): Use[] => {
          const name = /^ {4}([a-z]\w*)\s*:\s*\w/.exec(l)?.[1];
          return name ? [{ path: f.path, line: s.startLine + 1 + i, name }] : [];
        }))
    : [];
  return [...named, ...fields, ...unnamed];
}

/** a line that reads a setting twice, or two settings, is one place */
function onePerLine(uses: Use[]): Use[] {
  const seen = new Set<string>();
  return uses.filter((u) => !seen.has(`${u.path}:${u.line}`) && Boolean(seen.add(`${u.path}:${u.line}`)));
}

/** an argument parser in a file that is also started directly counts once, as the command it is */
const COMMAND_LIBRARIES = new Set(['argparse', 'click', 'typer', 'commander', 'yargs']);
const MESSAGE_SERVICES = new Set(['kafka', 'rabbitmq', 'amqp', 'sqs', 'pubsub', 'nats', 'kinesis', 'redis']);
const STREAM_SERVICES = new Set(['kafka', 'kinesis']);

export function dataProofs(files: CodeFile[]): Proof[] {
  const messages: Words = ['place that sends or takes a message', 'places that send or take messages'];
  const messagesOf = (services: Set<string>, kinds = ['publish', 'consume']) =>
    usesOf(files, (f) => f.messaging, undefined, (m) => services.has(m.via.toLowerCase()) && kinds.includes(m.kind));
  const settings = files.flatMap(settingsRead);
  return [
    { idea: 'configuration-and-environment', what: ['place that reads a setting from outside the code', 'places that read a setting from outside the code'], uses: onePerLine(settings) },
    { idea: 'secrets-management', what: ['place that takes a key or password from outside the code', 'places that take a key or password from outside the code'], uses: onePerLine(settings.filter((u) => u.name !== undefined && isSecretName(u.name))) },
    {
      idea: 'cli-applications',
      what: ['command to type', 'commands to type'],
      uses: usesOf(files, (f) => f.cliCommands, (c) => (c.parent ? `${c.parent} ${c.name}` : c.name), (c, f) => COMMAND_LIBRARIES.has(c.framework) && !f.facts.cliCommands.some((other) => other.parent === c.name)),
    },
    { idea: 'database-transactions', what: TRANSACTIONS, uses: usesOf(files, (f) => f.dataAccess, undefined, (a) => a.statement === 'transaction') },
    { idea: 'message-brokers', what: messages, uses: messagesOf(MESSAGE_SERVICES) },
    { idea: 'event-driven-architecture', what: messages, uses: messagesOf(new Set(['kafka', 'pubsub', 'nats', 'eventemitter'])) },
    { idea: 'batch-vs-streaming', what: ['place that reads messages as they arrive', 'places that read messages as they arrive'], uses: messagesOf(STREAM_SERVICES, ['consume']) },
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// AI models
// ---------------------------------------------------------------------------------------------------------------

const EMBEDS = /embed|featureExtraction|feature_extraction/i;
const RERANKS = /rerank|^CrossEncoder$|^rank$/i;
/** pictures, sound and checks of a text are not answered by a language model */
const OTHER_MODELS = /images|audio|moderations|generateImages|classification/i;

const isEmbedding = (a: ParsedAiCall): boolean => EMBEDS.test(a.operation ?? '') || (a.provider === 'sentence-transformers' && /^(SentenceTransformer|encode)/.test(a.operation ?? ''));
const isReranking = (a: ParsedAiCall): boolean => RERANKS.test(a.operation ?? '');
/** A model that runs on this computer is often a small one that sorts or scores, so only a service counts, and Ollama. */
export const asksLanguageModel = (a: ParsedAiCall): boolean => !isEmbedding(a) && !isReranking(a) && !OTHER_MODELS.test(a.operation ?? '') && (!a.runsLocally || a.provider === 'ollama');

export function aiProofs(files: CodeFile[]): Proof[] {
  const calls = (keep: (a: ParsedAiCall) => boolean) => usesOf(files, (f) => f.aiCalls, (a) => a.operation?.trim() || undefined, keep);
  return [
    { idea: 'large-language-models', what: ['place that asks a language model', 'places that ask a language model'], uses: calls(asksLanguageModel) },
    { idea: 'embeddings', what: ['place that turns text into a list of numbers', 'places that turn text into lists of numbers'], uses: calls(isEmbedding) },
    { idea: 'reranking', what: ['place that puts search results in a better order', 'places that put search results in a better order'], uses: calls(isReranking) },
  ];
}
