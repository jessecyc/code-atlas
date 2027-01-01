/** The server programs of the project, who can reach them, and what runs by itself. */
import type { Door, FactGap, FactList, ParsedFile, ProjectFacts, ServerFact } from '@codeatlas/shared';
import { doorsGapText, plainText } from '@codeatlas/shared';
import { folderOf, groupBy, usersOf, type FactsContext, type Found } from './context.js';

/** one running server: the file that starts it and every file that adds addresses to it */
export interface Server {
  root: string;
  files: string[];
  fact: ServerFact;
  /** method and address of everything it answers, without the "everything else" routes */
  routes: { method: string; path: string; file: string; line: number }[];
}

const FRAMEWORK_NAMES: Record<string, string> = {
  express: 'Express', fastify: 'Fastify', koa: 'Koa', hono: 'Hono', next: 'Next.js', nest: 'NestJS', flask: 'Flask', fastapi: 'FastAPI', starlette: 'Starlette', django: 'Django', aiohttp: 'aiohttp', supabase: 'Supabase functions',
};

/** answers whatever nothing else answers: `*`, `/{rest:path}`, `/^\/(?!api).*` (a pattern without "anything" is an address) */
const isCatchAll = (path: string): boolean => (path.startsWith('/^') ? /\.\*|\(\?/.test(path) : /\*|:path\}|<path:|\[\.\.\./.test(path));

/** one spelling for `:id`, `{id}` and `<int:id>` */
export const sameAddress = (path: string): string => path.replace(/\{[^}]+\}|:[A-Za-z_]\w*|<[^>]+>|\[[^\]]+\]/g, '{}').replace(/(.)\/$/, '$1');

export function buildServers(ctx: FactsContext, doors: Door[]): { facts: FactList<ServerFact>; servers: Server[] } {
  const routed = ctx.parsed.filter((p) => p.routes.length > 0 && ctx.isApp(p.path));
  const listens = ctx.found('listens').map((l) => ({ ...l, root: servedFile(ctx, l) }));
  const servers = [...groupBy(routed, (p) => rootOf(ctx, p, routed, listens))].map(([root, files]) => serverOf(ctx, root, files, listens.filter((l) => l.root === root), doors));
  servers.sort((a, b) => b.fact.addresses - a.fact.addresses || a.root.localeCompare(b.root));
  const unlisted = [...new Set(ctx.found('ownServers').map((s) => s.path))].filter((p) => !servers.some((s) => s.files.includes(p) || s.root === p));
  const gaps: FactGap[] = unlisted.length ? [{ kind: 'unknown-way', text: plainText(doorsGapText(unlisted)), refs: ctx.found('ownServers').filter((s) => unlisted.includes(s.path)).map((s) => ctx.ref(s.path, s.line)), count: unlisted.length }] : [];
  return { facts: { items: servers.map((s) => s.fact), gaps: [...gaps, ...ctx.readingGaps()] }, servers };
}

type Listen = Found<'listens'> & { root: string };

/** the file whose server is started: `uvicorn.run("app.main:app")` starts app/main.py */
function servedFile(ctx: FactsContext, l: Found<'listens'>): string {
  const target = ctx.values(l.app, l).find((v) => /^[\w.]+:\w+$/.test(v));
  const file = target && `${target.split(':')[0].replace(/\./g, '/')}.py`;
  const named = file && ctx.paths.find((p) => p === file || p.endsWith(`/${file}`));
  if (named) return named;
  const imported = l.app?.k === 'name' ? ctx.input.ctx.parsedByPath.get(l.path)?.imports.find((i) => i.names.includes(l.app!.k === 'name' ? l.app!.n : '')) : undefined;
  return imported?.resolvedPath ?? l.path;
}

/** The file that starts the server these routes belong to: the nearest one that opens a port and leads here through imports. */
function rootOf(ctx: FactsContext, file: ParsedFile, routed: ParsedFile[], listens: Listen[]): string {
  const users = usersOf(ctx);
  const seen = new Set([file.path]);
  let last = file.path;
  for (let level = [file.path]; level.length; ) {
    const opens = level.find((p) => listens.some((l) => l.root === p));
    if (opens) return opens;
    const withRoutes = level.filter((p) => routed.some((r) => r.path === p));
    if (withRoutes.length) last = withRoutes[0];
    const next = level.flatMap((p) => users.get(p) ?? []).filter((p) => ctx.isApp(p) && !seen.has(p));
    next.forEach((p) => seen.add(p));
    level = [...new Set(next)].sort();
  }
  return last;
}

function serverOf(ctx: FactsContext, root: string, files: ParsedFile[], listens: Listen[], doors: Door[]): Server {
  const routes = files.flatMap((p) => p.routes.filter((r) => !isCatchAll(r.path)).map((r) => ({ method: r.method, path: r.path, file: p.path, line: r.line })));
  const framework = files[0].routes[0].framework;
  const paths = files.map((p) => p.path);
  // the addresses "What it can do" lists: without the ones that only hand out files or answer everything else
  const listed = doors.filter((d) => d.kind === 'address' && d.hidden === null && d.answeredBy.some((a) => paths.includes(a.ref.path)));
  const start = listens.find((l) => !l.probe) ?? listens[0];
  return {
    root,
    files: paths,
    routes,
    fact: {
      id: root,
      title: root,
      framework: FRAMEWORK_NAMES[framework] ?? languageOf(ctx, root),
      reach: reachOf(ctx, listens, framework),
      addresses: listed.length || new Set(routes.map((r) => `${r.method} ${sameAddress(r.path)}`)).size,
      ...runsAt(ctx, root),
      ref: start?.path === root ? ctx.ref(root, start.line) : ctx.ref(root, files.find((p) => p.path === root)?.routes[0]?.line ?? 1),
    },
  };
}

/** `main = "worker.js"` in wrangler.toml: Cloudflare runs that program */
function runsAt(ctx: FactsContext, root: string): Pick<ServerFact, 'runsAt'> {
  for (const { path } of ctx.ownTexts(/(^|\/)wrangler\.toml$/)) {
    const line = ctx.lineOf(path, /^\s*main\s*=/);
    const main = line && /=\s*["'](?:\.\/)?([^"']+)["']/.exec(ctx.lines(path)[line - 1])?.[1];
    if (main && [folderOf(path), main].filter(Boolean).join('/') === root) return { runsAt: { company: 'Cloudflare', ref: { path, line } } };
  }
  return {};
}

/** a server written without a framework is named by its language */
function languageOf(ctx: FactsContext, path: string): string {
  if (path.endsWith('.py')) return 'Python';
  return ctx.input.ctx.parsedByPath.get(path)?.imports.some((i) => /^(node:)?https?$/.test(i.specifier)) ? 'Node.js' : 'JavaScript';
}

/** what a server does when the code gives no address: listen to everyone, or only to this computer */
const REACH_WITHOUT_ADDRESS: Record<string, 'network' | 'this-computer'> = { node: 'network', bun: 'network', 'python-http': 'network', aiohttp: 'network', uvicorn: 'this-computer', flask: 'this-computer' };

function reachOf(ctx: FactsContext, listens: Listen[], framework: string): ServerFact['reach'] {
  const start = listens.find((l) => !l.probe);
  for (const l of [...listens.filter((x) => !x.probe), ...listens.filter((x) => x.probe)]) {
    // a probe tells the address, the line that stays open is where it is used
    const shown = l.probe && start ? start : l;
    const ref = ctx.ref(shown.path, shown.line);
    if (!l.host) return { kind: l.by === 'node' && framework === 'fastify' ? 'this-computer' : REACH_WITHOUT_ADDRESS[l.by], changeWith: null, ref };
    const values = ctx.values(l.host, l);
    const changeWith = /^<(\w+)>$/.exec(values.find((v) => v.startsWith('<')) ?? '')?.[1] ?? null;
    const kinds = new Set(values.filter((v) => !v.startsWith('<')).map(reachOfAddress));
    if (kinds.size === 1) {
      const [kind] = kinds;
      if (kind !== 'unknown') return { kind, changeWith, ref };
    }
  }
  return { kind: 'unknown', changeWith: null, ref: null };
}

function reachOfAddress(address: string): ServerFact['reach']['kind'] {
  if (/^(127\.\d+\.\d+\.\d+|localhost|::1)$/.test(address)) return 'this-computer';
  return /^(0\.0\.0\.0|::|)$/.test(address) ? 'network' : 'unknown';
}

/** Work that starts by itself at set times. Timers inside a running page or program are part of its steps, not listed here. */
export function buildSchedules(ctx: FactsContext): ProjectFacts['schedules'] {
  return ctx.parsed.filter((p) => ctx.isApp(p.path)).flatMap((p) => p.jobs.filter((j) => !/^(timer|setInterval|setTimeout)$/.test(j.framework)).map((j) => ({ name: j.name, when: j.schedule, ref: ctx.fileRef(p.path, j.line) })));
}
