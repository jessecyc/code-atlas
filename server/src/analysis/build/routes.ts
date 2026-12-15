/**
 * Route helpers:
 *  - mount-prefix completion: `app.use('/api/tasks', taskRoutes)` + `router.post('/')` in the
 *    router file => the route's full path is "/api/tasks" (also FastAPI include_router(prefix=)
 *    / APIRouter(prefix=) and Flask register_blueprint(url_prefix=) / Blueprint(url_prefix=)).
 *    The completed path is written back into ParsedRoute.path so every consumer
 *    (entry points, flow builder, HTTP matching) sees the same full path.
 *  - a safe wrapper around flows.matchRoute with a conservative local fallback.
 */
import type { ParsedFile, ParsedRoute, SourceRef } from '@codeatlas/shared';
import { matchRoute } from '../flows.js';
import type { BuildContext } from './context.js';
import { findImportForBinding } from './resolve.js';

interface Mount {
  fromFile: string;
  prefix: string;
  ref: SourceRef;
  /** target router file, or null for a router defined in fromFile itself */
  targetFile: string | null;
  /** local router identifier when targetFile is null */
  localRouter: string | null;
}

/** split a call's argument preview at top-level commas */
function splitArgs(args: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = '';
  for (const ch of args) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function joinRoute(prefix: string, path: string): string {
  const p = prefix.replace(/\/+$/, '');
  if (!path || path === '/') return p || '/';
  return `${p}${path.startsWith('/') ? '' : '/'}${path}`;
}

function lastSegment(id: string | undefined): string {
  if (!id) return '';
  const h = id.lastIndexOf('#');
  return h >= 0 ? id.slice(h + 1) : id;
}

/** resolve the router argument of a mount call to a file (or a local router name) */
function resolveRouterArg(ctx: BuildContext, file: ParsedFile, arg: string): { targetFile: string | null; localRouter: string | null } | null {
  const req = /require\(\s*['"`]([^'"`]+)['"`]\s*\)/.exec(arg);
  if (req) {
    const imp = file.imports.find((i) => i.specifier === req[1] && i.resolvedPath);
    return imp?.resolvedPath ? { targetFile: imp.resolvedPath, localRouter: null } : null;
  }
  const m = /^([A-Za-z_$][\w$]*)(?:\.([A-Za-z_$][\w$]*))?$/.exec(arg.trim());
  if (!m) return null;
  const head = m[1];
  // a router defined in this very file
  if (file.routes.some((r) => lastSegment(r.routerName) === head)) return { targetFile: null, localRouter: head };
  const imp = findImportForBinding(file, head);
  if (imp?.resolvedPath && ctx.parsedByPath.get(imp.resolvedPath)?.routes.length) return { targetFile: imp.resolvedPath, localRouter: null };
  // python: from app.routes import tasks; app.include_router(tasks.router)
  if (imp?.resolvedPath && m[2]) {
    const sibling = imp.resolvedPath.replace(/__init__\.py$/, `${head}.py`);
    if (ctx.parsedByPath.get(sibling)?.routes.length) return { targetFile: sibling, localRouter: null };
  }
  return null;
}

function collectMounts(ctx: BuildContext): { mounts: Mount[]; filePrefix: Map<string, { prefix: string; ref: SourceRef }> } {
  const mounts: Mount[] = [];
  const filePrefix = new Map<string, { prefix: string; ref: SourceRef }>();
  for (const file of ctx.parsedFiles()) {
    for (const call of file.calls) {
      const args = call.argsPreview;
      if (!args) continue;
      const method = call.callee.split('.').pop() ?? '';
      if (method === 'use' || method === 'route' || method === 'register') {
        const parts = splitArgs(args);
        const lit = /^(['"`])(\/[^'"`]*)\1$/.exec(parts[0] ?? '');
        if (!lit || parts.length < 2) continue;
        const target = resolveRouterArg(ctx, file, parts[parts.length - 1]);
        if (!target) continue;
        mounts.push({ fromFile: file.path, prefix: lit[2], ref: ctx.ref(file.path, call.line), ...target });
      } else if (method === 'include_router' || method === 'register_blueprint') {
        const parts = splitArgs(args);
        const pre = /(?:url_)?prefix\s*=\s*['"]([^'"]*)['"]/.exec(args);
        if (!pre || !parts[0]) continue;
        const target = resolveRouterArg(ctx, file, parts[0]);
        if (!target) continue;
        mounts.push({ fromFile: file.path, prefix: pre[1], ref: ctx.ref(file.path, call.line), ...target });
      } else if (method === 'APIRouter' || method === 'Blueprint') {
        const pre = /(?:url_)?prefix\s*=\s*['"]([^'"]*)['"]/.exec(args);
        if (pre && pre[1] && !filePrefix.has(file.path)) filePrefix.set(file.path, { prefix: pre[1], ref: ctx.ref(file.path, call.line) });
      }
    }
  }
  return { mounts, filePrefix };
}

/**
 * Complete route paths with detected mount prefixes (writes ParsedRoute.path in place).
 * Returns the number of routes whose path changed.
 */
export function applyMountPrefixes(ctx: BuildContext): number {
  const { mounts, filePrefix } = collectMounts(ctx);
  if (mounts.length === 0 && filePrefix.size === 0) return 0;
  // Parsers that understand mounts already compose full paths; then this fallback must not touch them.
  const composed = mounts.some((m) => {
    const target = m.targetFile ? ctx.parsedByPath.get(m.targetFile) : ctx.parsedByPath.get(m.fromFile);
    const pre = m.prefix.replace(/\/+$/, '');
    return (target?.routes ?? []).some((r) => pre && (r.path === pre || r.path.startsWith(pre + '/')));
  });
  if (composed) return 0;

  const byTarget = new Map<string, Mount[]>();
  for (const m of mounts) {
    if (!m.targetFile) continue;
    const list = byTarget.get(m.targetFile) ?? [];
    list.push(m);
    byTarget.set(m.targetFile, list);
  }

  // full prefix of a router file = prefix of the file mounting it + mount prefix (+ own router prefix)
  const memo = new Map<string, string>();
  const prefixOf = (file: string, seen: Set<string>): string => {
    if (memo.has(file)) return memo.get(file)!;
    if (seen.has(file)) return '';
    seen.add(file);
    const ms = byTarget.get(file);
    let p = '';
    if (ms && ms.length > 0) {
      if (ms.length > 1 && new Set(ms.map((m) => m.prefix)).size > 1) {
        ctx.uncertain(`Router ${file} is mounted at several prefixes (${ms.map((m) => m.prefix).join(', ')}); the first one is used for its routes.`);
      }
      p = joinRoute(prefixOf(ms[0].fromFile, seen), ms[0].prefix);
      if (p === '/') p = '';
    }
    const own = filePrefix.get(file);
    if (own) p = joinRoute(p, own.prefix);
    if (p === '/') p = '';
    memo.set(file, p);
    return p;
  };

  let changed = 0;
  const apply = (route: ParsedRoute, prefix: string, ref: SourceRef) => {
    if (!prefix || prefix === '/') return;
    if (route.path === prefix || route.path.startsWith(prefix.replace(/\/+$/, '') + '/')) return; // already complete
    route.path = joinRoute(prefix, route.path);
    ctx.mountedRoutes.set(route, { prefix, ref });
    changed++;
  };

  for (const file of ctx.parsedFiles()) {
    if (file.routes.length === 0) continue;
    const ms = byTarget.get(file.path);
    const own = filePrefix.get(file.path);
    if (ms || own) {
      const prefix = prefixOf(file.path, new Set());
      const ref = ms?.[0]?.ref ?? own!.ref;
      for (const r of file.routes) apply(r, prefix, ref);
    }
  }
  // routers defined and mounted in the same file
  for (const m of mounts) {
    if (m.targetFile || !m.localRouter) continue;
    const file = ctx.parsedByPath.get(m.fromFile);
    if (!file) continue;
    const prefix = joinRoute(prefixOf(m.fromFile, new Set()), m.prefix);
    for (const r of file.routes) if (lastSegment(r.routerName) === m.localRouter) apply(r, prefix, m.ref);
  }
  return changed;
}

// ---------------------------------------------------------------------------
// URL to route matching
// ---------------------------------------------------------------------------

const PARAM = ':param';

/** normalize a client URL expression into path segments; non-literal parts become ':param' */
export function urlSegments(url: string): { segs: string[]; dynamicBase: boolean } {
  let u = url.trim();
  // string concatenation: '/api/tasks/' + id  ->  /api/tasks/:param
  if (/['"`]\s*\+|\+\s*['"`]/.test(u)) {
    u = u
      .split('+')
      .map((part) => {
        const t = part.trim();
        const lit = /^(['"`])(.*)\1$/.exec(t);
        return lit ? lit[2] : PARAM;
      })
      .join('');
  }
  u = u.replace(/^['"`]|['"`]$/g, '');
  u = u.replace(/\$\{[^}]*\}/g, PARAM);
  u = u.replace(/^https?:\/\/[^/]+/i, '');
  u = u.split(/[?#]/)[0];
  const segs = u.split('/').filter(Boolean);
  const dynamicBase = segs.length > 0 && segs[0].startsWith(PARAM) && !u.startsWith('/');
  return { segs: dynamicBase ? segs.slice(1) : segs, dynamicBase };
}

function isRouteParam(seg: string): boolean {
  return seg.startsWith(':') || seg.startsWith('{') || seg.startsWith('<') || seg === '*' || seg.startsWith('[');
}

/** Conservative local matcher used only if flows.matchRoute is unavailable. Score 0..1. */
export function fallbackMatchRoute(url: string, method: string | null, routePath: string, routeMethod: string): number {
  const rm = routeMethod.toUpperCase();
  const cm = (method ?? '').toUpperCase();
  if (cm && rm !== 'ALL' && rm !== '*' && cm !== rm) return 0;
  const { segs, dynamicBase } = urlSegments(url);
  const rsegs = routePath.split('/').filter(Boolean);
  const cmp = (us: string[], rs: string[]): number => {
    if (us.length !== rs.length) return 0;
    let score = 1;
    for (let i = 0; i < us.length; i++) {
      const a = us[i];
      const b = rs[i];
      if (a === b) continue;
      if (isRouteParam(b) && a.includes(PARAM)) {
        score = Math.min(score, 0.95);
        continue;
      }
      if (isRouteParam(b)) {
        score = Math.min(score, 0.8);
        continue;
      }
      return 0;
    }
    return score;
  };
  let s = cmp(segs, rsegs);
  if (s === 0 && dynamicBase && segs.length > 0 && rsegs.length > segs.length) {
    // `${API}/tasks` vs "/api/tasks": compare the suffix only
    s = cmp(segs, rsegs.slice(rsegs.length - segs.length)) * 0.7;
  }
  if (s > 0 && !cm) s *= rm === 'GET' ? 0.9 : 0.6; // method unknown (fetch default is GET)
  return s;
}

/** flows.matchRoute when available, otherwise the local fallback (recorded once as an issue) */
export function safeMatchRoute(ctx: BuildContext, url: string, method: string | null, routePath: string, routeMethod: string): number {
  try {
    const s = matchRoute(url, method, routePath, routeMethod);
    if (typeof s === 'number' && Number.isFinite(s)) return Math.max(0, Math.min(1, s));
  } catch (err) {
    if (ctx.once('match-route-fallback')) {
      ctx.issue('info', 'route-matcher-fallback', `Shared route matcher unavailable (${(err as Error).message}); a conservative local matcher was used for client-to-route HTTP edges.`);
    }
  }
  return fallbackMatchRoute(url, method, routePath, routeMethod);
}
