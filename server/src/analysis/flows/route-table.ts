/**
 * Which address of the project answers a request. An address that answers "everything else" never counts as the
 * answer to a certain request, and two servers with the same addresses are both named, so nobody is told that a
 * button talks to one of them when the code does not say which.
 */
import type { EntryPoint } from '@codeatlas/shared';
import { resourceForUrl } from '../resources.js';
import { matchRouteScore, plainUrl } from './match-route.js';
import type { HttpEvent } from './types.js';

/** below this a part of the address would be a guess */
const MATCHES = 0.6;

/** "*", "{path:path}", "[...slug]", a regular expression with "anything": it answers whatever nothing else answers */
export function isCatchAll(path: string): boolean {
  return path.startsWith('/^') ? /\.\*|\(\?/.test(path) : /\*|:path\}|<path:|\[\.\.\./.test(path);
}

/** one spelling for `:id`, `{id}`, `<int:id>` and the "…" of a pattern */
export const sameAddress = (path: string): string => path.replace(/\{[^}]+\}|:[A-Za-z_]\w*\??|<[^>]+>|\[[^\]]+\]|…/g, '{}').replace(/(.)\/+$/, '$1');

/** `/^\\/v1\\/models\\/[\\w.-]+$/` reads "/v1/models/…": what a part may look like is left to the code; other addresses stay as written */
export function plainRoute(route: string): string {
  const pattern = /^\/\^([\s\S]*?)\$?\/[a-z]*$/.exec(route)?.[1];
  if (pattern === undefined) return route;
  const plain = pattern
    .replace(/\\\/\?$/, '')
    .replace(/\(\?<(\w+)>(?:[^()\\]|\\.)*\)[+*?]?/g, '<$1>')
    .replace(/\((?:\?:)?(?:[^()\\]|\\.)*\)[+*?]?|\[(?:[^\]\\]|\\.)*\](?:[+*?]|\{[\d,]+\})?|\\[wdsWDS](?:[+*?]|\{[\d,]+\})?|\.[+*]\??/g, '…')
    .replace(/\\([^\w])/g, '$1');
  return plain.startsWith('/') && !/[\\^$|()[\]+*?]/.test(plain) ? plain.replace(/…{2,}/g, '…') : route;
}

export const addressOf = (ep: Pick<EntryPoint, 'method' | 'route'>): string => `${(ep.method ?? 'ANY').toUpperCase()} ${plainRoute(ep.route ?? '')}`;

export interface RouteMatch {
  ep: EntryPoint;
  score: number;
}

export class RouteTable {
  private readonly routes: EntryPoint[];
  private readonly known = new Map<string, RouteMatch[]>();

  /** @param serverOf  the part of the project a file belongs to: two parts are two servers */
  constructor(entryPoints: EntryPoint[], private readonly serverOf: (path: string) => string) {
    this.routes = entryPoints.filter((e) => e.kind === 'http-route' && e.route && !isCatchAll(e.route));
  }

  /** The address that fits best, once per server; the server the request comes from goes first. */
  answering(ev: Pick<HttpEvent, 'url' | 'method'>, fromPath: string): RouteMatch[] {
    if (!ev.url || resourceForUrl(plainUrl(ev.url))) return [];
    const key = `${ev.method ?? ''} ${ev.url} ${this.serverOf(fromPath)}`;
    let found = this.known.get(key);
    if (!found) this.known.set(key, (found = this.search(ev.url, ev.method, fromPath)));
    return found;
  }

  private search(url: string, method: string | null, fromPath: string): RouteMatch[] {
    const scored = this.routes.map((ep) => ({ ep, score: matchRouteScore(url, method, ep.route!, ep.method ?? 'ALL') })).filter((m) => m.score >= MATCHES);
    const best = Math.max(0, ...scored.map((m) => m.score));
    const ties = scored.filter((m) => Math.abs(m.score - best) < 1e-6);
    const own = ties.filter((m) => this.serverOf(m.ep.ref.path) === this.serverOf(fromPath));
    const perServer = new Map<string, RouteMatch>();
    for (const m of own.length ? own : ties) {
      const server = this.serverOf(m.ep.ref.path);
      if (!perServer.has(server)) perServer.set(server, m);
    }
    return [...perServer.values()];
  }
}
