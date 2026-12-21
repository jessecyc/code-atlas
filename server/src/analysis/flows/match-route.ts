/**
 * Client URL <-> server route matching used for client-server flow stitching.
 *
 * The client side URL is source text as written ("'/api/tasks/' + id", `/api/tasks/${id}`,
 * f"/api/tasks/{task_id}", "http://localhost:3000/api/tasks?limit=5"). Dynamic parts become
 * wildcard segments. Route patterns use framework parameter syntax (":id", "{id}", "<int:id>",
 * "[id]", "*"). The score is a heuristic similarity in 0..1; callers treat >= 0.6 as a match.
 */

/** Marker for a dynamic (runtime-computed) URL segment. */
const DYN = '\u0000';

interface Seg {
  text: string;
  /** dynamic on the client side / parameter on the route side */
  dynamic: boolean;
  /** route-side optional parameter (":id?") */
  optional?: boolean;
  /** route-side catch-all ("*", "[...slug]", "<path:p>") */
  rest?: boolean;
}

/** Split an expression on top-level "+" operators (outside quotes, template literals and brackets). */
function splitConcat(expr: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      cur += ch;
      if (ch === '\\') {
        cur += expr[++i] ?? '';
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      cur += ch;
      continue;
    }
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth--;
    if (ch === '+' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** Replace `${...}` and `{...}` placeholders (balanced) with the dynamic marker. */
function replacePlaceholders(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const isTemplate = s[i] === '$' && s[i + 1] === '{';
    if (isTemplate || s[i] === '{') {
      let depth = 0;
      let j = isTemplate ? i + 1 : i;
      for (; j < s.length; j++) {
        if (s[j] === '{') depth++;
        else if (s[j] === '}') {
          depth--;
          if (depth === 0) break;
        }
      }
      // `/update${force ? "?force=1" : ""}`: what is added behind the address is not part of it
      if (!/["'`][?&]/.test(s.slice(i, j))) out += DYN;
      i = j;
      continue;
    }
    out += s[i];
  }
  return out;
}

/** Turn a client-side URL expression into plain text with dynamic markers. */
export function urlExpressionToText(url: string): string {
  const parts = splitConcat(url.trim());
  let text = '';
  for (const raw of parts) {
    let p = raw.trim();
    // Python f-string / byte prefixes
    const prefixed = /^[fFrRbB]{1,2}(["'])/.exec(p);
    if (prefixed) p = p.slice(prefixed[0].length - 1);
    const q = p[0];
    if ((q === '"' || q === "'" || q === '`') && p.endsWith(q) && p.length >= 2) {
      let inner = p.slice(1, -1);
      // ".format(...)" style placeholders and template literals
      inner = replacePlaceholders(inner);
      text += inner;
    } else if (/^(["'`]).*\1\.format\(/.test(p)) {
      text += replacePlaceholders(p.slice(1, p.indexOf(q, 1)));
    } else if (p.includes('${') || /^\//.test(p) || /^[a-z][a-z0-9+.-]*:\/\//i.test(p) || (/\//.test(p) && !/[\s()]/.test(p))) {
      // literal path written without quotes (parsers may already strip them)
      text += replacePlaceholders(p);
    } else {
      // identifier / call / member expression: runtime value
      text += DYN;
    }
  }
  return text;
}

function clientSegments(url: string): { segs: Seg[]; dynamicBase: boolean } | null {
  let text = urlExpressionToText(url);
  if (!text) return null;
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, ''); // scheme + host
  let dynamicBase = false;
  // a leading runtime value (API base URL / origin) followed by a path
  while (text.startsWith(DYN)) {
    dynamicBase = true;
    text = text.slice(1);
  }
  const cut = text.search(/[?#]/);
  if (cut >= 0) text = text.slice(0, cut);
  if (!text.startsWith('/') && !dynamicBase && text.includes('://')) return null;
  const segs = text
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => ({ text: s.toLowerCase(), dynamic: s.includes(DYN) }));
  return { segs, dynamicBase };
}

function routeSegments(routePath: string): Seg[] {
  let p = routePath.trim().replace(/^["'`]|["'`]$/g, '');
  p = p.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '');
  const cut = p.search(/[?#]/);
  if (cut >= 0) p = p.slice(0, cut);
  return p
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => {
      if (s === '*' || s === '**' || /^\[\.\.\..*\]$/.test(s) || /^<path:/.test(s) || /^:\w+\*$/.test(s) || /^\{\w+:path\}$/.test(s)) {
        return { text: s, dynamic: true, rest: true };
      }
      if (/^:\w+/.test(s)) return { text: s, dynamic: true, optional: s.endsWith('?') };
      if (/^\{[^}]*\}$/.test(s) || /^<[^>]*>$/.test(s) || /^\[[^\]]*\]$/.test(s) || /^\$\w+/.test(s)) return { text: s, dynamic: true };
      return { text: s.toLowerCase(), dynamic: false };
    });
}

/** Score aligned segment lists; 0 when a literal mismatch occurs. */
function scoreAligned(url: Seg[], route: Seg[]): number {
  if (url.length === 0 && route.length === 0) return 1;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < route.length; i++) {
    const r = route[i];
    if (r.rest) {
      // catch-all consumes the remainder
      sum += 0.8;
      n++;
      return n ? sum / n : 0;
    }
    const u = url[i];
    if (!u) {
      if (r.optional) continue;
      return 0;
    }
    n++;
    // `files-${id}`: the written beginning has to fit too
    if (u.dynamic && !r.dynamic && !r.text.startsWith(u.text.slice(0, u.text.indexOf(DYN)))) return 0;
    if (!u.dynamic && !r.dynamic) {
      if (u.text !== r.text) return 0;
      sum += 1;
    } else if (u.dynamic && r.dynamic) sum += 1;
    else if (!u.dynamic && r.dynamic) sum += 0.9;
    else sum += 0.6; // runtime value where the route has a literal: possible, uncertain
  }
  if (url.length > route.length) return 0;
  return n ? sum / n : 1;
}

function normMethod(m: string | null | undefined): string | null {
  if (!m) return null;
  const u = m.trim().replace(/^["'`]|["'`]$/g, '').toUpperCase();
  return u || null;
}

/**
 * Match a client-side URL expression and method against a route pattern and method.
 * Returns 0 for a method mismatch or a literal segment mismatch, otherwise a score in (0, 1].
 */
export function matchRouteScore(url: string, method: string | null, routePath: string, routeMethod: string): number {
  if (!url || !routePath) return 0;
  const um = normMethod(method);
  const rm = normMethod(routeMethod) ?? 'ALL';
  let methodFactor = 1;
  const anyRoute = rm === 'ALL' || rm === 'USE' || rm === '*' || rm === 'ANY';
  if (anyRoute) methodFactor = 0.9;
  else if (um === null) methodFactor = rm === 'GET' ? 0.95 : 0.7; // fetch() without options defaults to GET
  else if (um !== rm) return 0;

  const client = clientSegments(url);
  if (!client) return 0;
  // a fully runtime-computed URL cannot be matched honestly
  if (client.segs.length === 0 && client.dynamicBase) return 0;
  const route = routeSegments(routePath);

  let score = scoreAligned(client.segs, route);
  // The route may be mounted under a prefix the parser could not see (app.use('/api', router)):
  // align the route against the tail of the URL, with a penalty.
  if (score === 0 && client.segs.length > route.length && route.some((r) => !r.dynamic)) {
    const tail = client.segs.slice(client.segs.length - route.length);
    const s = scoreAligned(tail, route);
    if (s > 0) score = s * 0.75;
  }
  if (score === 0) return 0;
  if (client.dynamicBase) score *= 0.95;
  return Math.round(score * methodFactor * 1000) / 1000;
}

/** Display form of a client URL: dynamic parts shown as ":param" ("/api/tasks/:param"). */
export function displayUrl(url: string | null): string {
  if (!url) return '(URL computed at runtime)';
  const text = urlExpressionToText(url);
  const shown = text.replace(new RegExp(DYN, 'g'), ':param');
  return shown || '(URL computed at runtime)';
}

/** URL text without quotes/template syntax (dynamic parts as ":param"), for host detection; null when empty. */
export function plainUrl(url: string | null): string | null {
  if (!url) return null;
  const t = urlExpressionToText(url).replace(new RegExp(DYN, 'g'), ':param');
  return t || null;
}
