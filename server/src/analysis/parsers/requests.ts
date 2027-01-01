/**
 * Addresses of web requests. `postJson(api.project(id), body)` sends nothing itself: the request is two functions away
 * and the address comes from a third. Each request is read where it is written and, when its address is handed in from
 * outside, once more for every caller.
 */
import type { ParsedHttpCall } from '@codeatlas/shared';
import { aiProviderOfHost } from './aiProviders.js';
import { followToCallers, type Project, type ProjectFile, type Reading } from './callers.js';
import type { RequestSite } from './linkTypes.js';
import { openPlace, type Place, type Rendered, type ValueReader } from './values.js';

interface Request extends Reading {
  /** more than one when a condition picks the address */
  addresses: string[];
  method: string | null;
}

const METHOD = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i;
const MAX_ADDRESSES = 4;

const CLIENT_PACKAGE = /^(axios|ky|got|superagent|ofetch|requests|httpx2?|aiohttp)$/;

export function settleRequests(project: Project): void {
  for (const file of project.files) file.link.requests = file.link.requests.filter((r) => !r.client || confirmClient(project, file, r, r.client));
  const sites = project.files.flatMap((file) =>
    file.link.requests.map((origin) => ({ file, scope: origin.scope, origin, read: (at: Place) => readRequest(project.values, origin, at) })),
  );
  for (const s of sites) settle(s.file, s.origin, s.read(openPlace(s.file.link, s.scope)));
  /** requests for which some caller hands over an address that can be read */
  const answered = new Set<ParsedHttpCall>();
  followToCallers(project, sites, ({ meta, file }, site, value) => {
    const { line, fromSymbolId, resolvedSymbolId } = meta.call;
    for (const url of value.addresses) {
      answered.add(site.origin.fact);
      if (file.pf.httpCalls.some((h) => h.line === line && h.url === url)) continue;
      const fact: ParsedHttpCall = { method: value.method, url, line, via: site.origin.fact.via, fromSymbolId };
      if (resolvedSymbolId) fact.wrapperSymbolId = resolvedSymbolId;
      file.pf.httpCalls.push(fact);
      meta.external = true;
    }
  });
  // `fetch(info.tarball)`: nobody says where it goes, so the request is told where it is written
  for (const { origin } of sites) if (!answered.has(origin.fact)) delete origin.fact.addressFromCaller;
  for (const { pf } of project.files) {
    pf.httpCalls.sort((a, b) => a.line - b.line);
    recordAiRequests(pf);
  }
}

/** `http.get("/tasks")`: `http` was made by axios.create(...) in some file of the project. */
function confirmClient(project: Project, file: ProjectFile, r: RequestSite, client: string): boolean {
  // the object itself, not something read from it: `response.headers.get(name)` sends nothing
  const imported = !!file.link.bindings.get(client.split('.')[0])?.resolvedPath;
  if (!/^(?:(?:this|self|cls)\.)?[\w$]+$/.test(client) && !imported) return false;
  const origin = project.packageOf(file.link, client, r.scope);
  if (!origin || !CLIENT_PACKAGE.test(origin.module)) return false;
  const made = project.creation(file.link, client, r.scope);
  for (const option of ['baseURL', 'prefixUrl', 'base_url']) {
    const base = made ? project.values.property(made.options, option, made.at) : null;
    if (base) r.base ||= project.values.render(base.val, base.at)?.text ?? '';
  }
  r.fact.url = withBase(r.base, r.fact.url);
  r.fact.via = origin.module;
  r.fact.fromSymbolId = r.scope?.id ?? null;
  file.pf.httpCalls.push(r.fact);
  for (const c of file.link.calls) if (c.call.line === r.fact.line && c.call.callee.startsWith(`${client}.`)) c.external = true;
  return true;
}

function settle(file: ProjectFile, request: RequestSite, value: Request): void {
  const { fact } = request;
  if (value.method) fact.method = value.method;
  const [first, ...others] = value.addresses;
  if (first !== undefined && (fact.url === null || fact.url.includes('{'))) fact.url = first;
  if (value.open && !value.addresses.length) fact.addressFromCaller = true;
  if (fact.url === first) file.pf.httpCalls.splice(file.pf.httpCalls.indexOf(fact) + 1, 0, ...others.map((url) => ({ ...fact, url })));
}

function readRequest(values: ValueReader, r: RequestSite, at: Place): Request {
  const texts = values
    .options(r.address, at)
    .map((o) => values.render(o.val, o.at))
    .filter((t): t is Rendered => t !== null);
  const open = texts.some((t) => t.beforeParam !== null && isHandedIn(t.beforeParam)) || values.resolve(r.address, at).val.k === 'param';
  const addresses = texts.filter((t) => isAddress(t)).map((t) => withBase(r.base, withQuery(t.text)));
  return { open, method: readMethod(values, r, at), addresses: [...new Set(addresses)].slice(0, MAX_ADDRESSES) };
}

/** `${api.checks(id)}&limit=100` after the optional query of the first part was left out. */
function withQuery(url: string): string {
  return url.includes('?') ? url : url.replace('&', '?');
}

/** Something a reader recognises as an address, not just a server name with everything else filled in. */
function isAddress(t: Rendered): boolean {
  if (!t.literal || !/[\p{L}\p{N}]/u.test(t.text.replace(/\$?\{[^}]*\}/g, ''))) return false;
  return t.beforeParam === null || !isHandedIn(t.beforeParam);
}

/**
 * The path itself comes from the caller (`${API_URL}${path}`, `/api/${path}`), not just an id in the middle of it
 * (`/tasks/${id}`).
 */
function isHandedIn(before: string): boolean {
  const path = before
    .replace(/^https?:\/\/[^/{$]*/i, '')
    .replace(/^\$?\{[^}]*\}/, '')
    .replace(/^(\/(api|rest|v\d+))+(?=\/|$)/i, '');
  return path === '' || path === '/';
}

function readMethod(values: ValueReader, r: RequestSite, at: Place): string | null {
  if (r.method) {
    const text = values.text(r.method, at);
    return text && METHOD.test(text) ? text.toUpperCase() : null;
  }
  if (!r.options) return r.fact.method;
  const given = values.property(r.options, 'method', at);
  if (given.val.k === 'none') return 'GET';
  const text = values.text(given.val, given.at);
  return text && METHOD.test(text) ? text.toUpperCase() : null;
}

/** Address of a request sent with a client that has a base address. */
export function withBase<T extends string | null>(base: string, url: T): T | string {
  if (!base || url === null || /^https?:\/\//i.test(url)) return url;
  return `${base.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}`;
}

/** A request sent to an AI provider's server without its package is a question to the model as well. */
function recordAiRequests(pf: ProjectFile['pf']): void {
  for (const h of pf.httpCalls) {
    const provider = h.url ? aiProviderOfHost(h.url) : null;
    if (!provider || !h.url || /\/models\b/.test(h.url)) continue;
    pf.aiCalls.push({ provider, operation: `HTTP ${h.url.replace(/^https?:\/\/[^/]+/, '')}`, line: h.line, fromSymbolId: h.fromSymbolId });
  }
  pf.aiCalls.sort((a, b) => a.line - b.line);
}
