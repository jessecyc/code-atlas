/**
 * The system node (A0) and the parts of the project (A1).
 *
 * A part is a folder that can run, be opened or be installed on its own:
 *   1. a folder with its own package file, deployment file or workspace entry is always one part;
 *   2. any other top-level folder (second level under apps/, packages/, services/ ...) is a part when something in
 *      it shows that: a start command names it, it starts a server, it holds a web page, a scheduled job, notebooks,
 *      or a main program nobody else imports;
 *   3. a folder without its own way to run joins the part that imports it; imported by several parts, it is
 *      shared code;
 *   4. shell, batch and SQL files never make a part, and a part never gets the project's name unless it is the only one.
 *
 * Every part is marked as product or development (helper code the app neither starts nor uses), and carries the
 * lines that show why it is a part.
 */
import type { NodeKind, Layer, SourceRef } from '@codeatlas/shared';
import { slug } from '../resources.js';
import type { BuildContext, FileEntry, Proof, StartCommand, UnitInfo } from './context.js';
import { commandNames, startCommands } from './starts.js';
import { basename, dirname, extname, isUnder, joinPath, plural, relativeTo, segments } from './util.js';

const CONTAINER_DIRS = new Set(['apps', 'packages', 'services', 'projects', 'modules', 'libs', 'crates', 'plugins']);
/** folders that often hold a page and a server side by side */
const WRAPPER_DIRS = new Set(['src', 'app', 'source']);
const MANIFEST_NAMES = new Set([
  'package.json', 'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'pipfile', 'go.mod', 'cargo.toml',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'gemfile', 'environment.yml',
]);
/** settings file of a hosting service -> what the folder is set up to run as */
const HOSTING_FILES: [RegExp, string][] = [
  [/^wrangler\.(toml|jsonc?)$/i, 'Cloudflare Worker'],
  [/^vercel\.json$/i, 'Vercel'],
  [/^netlify\.toml$/i, 'Netlify'],
  [/^fly\.toml$/i, 'Fly.io'],
  [/^serverless\.ya?ml$/i, 'Serverless Framework'],
  [/^firebase\.json$/i, 'Firebase'],
];
/** languages a part can be written in; shell, batch, PowerShell, SQL and style files never make a part */
const PROGRAM_LANGUAGES = new Set([
  'typescript', 'javascript', 'python', 'go', 'java', 'kotlin', 'rust', 'ruby', 'php', 'csharp', 'fsharp', 'vbnet', 'c', 'cpp',
  'objective-c', 'swift', 'r', 'scala', 'lua', 'dart', 'elixir', 'erlang', 'haskell', 'clojure', 'groovy', 'perl', 'julia', 'zig',
  'nim', 'ocaml', 'elm', 'solidity', 'html', 'vue', 'svelte', 'astro',
]);
/** libraries that draw a web page from Python code */
const PAGE_KITS: Record<string, string> = { streamlit: 'Streamlit', gradio: 'Gradio', dash: 'Dash', nicegui: 'NiceGUI', flet: 'Flet' };
const FRAMEWORK_NAMES: Record<string, string> = {
  express: 'Express', fastify: 'Fastify', koa: 'Koa', hono: 'Hono', next: 'Next.js', nextjs: 'Next.js', flask: 'Flask', fastapi: 'FastAPI',
  django: 'Django', aiohttp: 'aiohttp', starlette: 'Starlette', nestjs: 'NestJS', http: 'Node.js',
};
/** libraries that draw the page in the browser, the more telling first */
const PAGE_LIBRARIES: [RegExp, string][] = [
  [/^next$/, 'Next.js'], [/^nuxt$/, 'Nuxt'], [/^@angular\/core$/, 'Angular'], [/^react(-dom)?$/, 'React'], [/^preact$/, 'Preact'], [/^vue$/, 'Vue'], [/^svelte$/, 'Svelte'], [/^solid-js$/, 'Solid'],
];
/**
 * Directories whose code is not product code of the project (examples, fixtures, tests, docs, vendored
 * code). They never become units, and their code never decides a unit's kind or summary. Kept in line
 * with inventory/classify.ts (which classifies most of them as example/test/vendored/doc).
 */
const NON_UNIT_SEGMENTS = new Set([
  'example', 'examples', 'fixture', 'fixtures', '__fixtures__', 'test-fixtures', 'test_fixtures', 'testfixtures',
  'test', 'tests', '__tests__', '__mocks__', 'doc', 'docs', 'documentation', 'vendor', 'vendors', 'third_party', 'third-party',
  'node_modules', 'sample', 'samples', 'testdata', 'test_data', 'e2e', '.github',
]);
const DOC_SEGMENTS = new Set(['doc', 'docs', 'documentation']);
const EXAMPLE_SEGMENTS = new Set(['example', 'examples', 'sample', 'samples', 'fixture', 'fixtures', '__fixtures__', 'test-fixtures', 'test_fixtures', 'testfixtures']);
const VENDOR_SEGMENTS = new Set(['vendor', 'vendors', 'third_party', 'third-party', 'node_modules']);
const PIPELINE_FRAMEWORKS = new Set(['airflow', 'dagster', 'prefect', 'luigi', 'kedro', 'dbt', 'spark']);
/** timers in a page or a running program are not scheduled jobs, and CI schedules do not belong to a part */
const NOT_A_JOB = new Set(['timer', 'setinterval', 'settimeout', 'github-actions']);

/** folder names that measure or show the product; they are never part of a running app */
const CHECKING_DIRS = /^(evals?|evaluations?|benchmarks?|bench|demos?)$/i;
/** folder names that usually hold helper scripts; they count as such only next to an app that does not need them */
const HELPER_DIRS = /^(scripts?|tools?|tooling|ci|docker|dev|hack)$/i;
const RUNNING_KINDS: ReadonlySet<NodeKind> = new Set(['client', 'service', 'worker', 'pipeline', 'cli']);

const UNIT_LAYER: Partial<Record<NodeKind, Layer>> = {
  client: 'interface',
  service: 'application',
  worker: 'application',
  pipeline: 'data',
  cli: 'interface',
  notebook: 'data',
  library: 'domain',
};

export function isCodeFile(f: FileEntry): boolean {
  return f.inv.fileClass === 'source' || f.inv.fileClass === 'notebook';
}

/** code a part can be made of (see PROGRAM_LANGUAGES) */
export function isProgramFile(f: FileEntry): boolean {
  return f.inv.fileClass === 'notebook' || (f.inv.fileClass === 'source' && PROGRAM_LANGUAGES.has(f.inv.language ?? ''));
}

/** a real schedule (cron, Airflow, Celery ...), not a timer in a page */
export function isScheduledJob(j: { framework: string }): boolean {
  return !NOT_A_JOB.has(j.framework.toLowerCase());
}

function nonUnitDir(dir: string): boolean {
  return segments(dir).some((s) => NON_UNIT_SEGMENTS.has(s.toLowerCase()));
}

/**
 * Auxiliary class of a file that lives in a non-product directory (docs, vendored code, examples,
 * fixtures, tests), or null. Used for code that no unit owns, so it is classified explicitly instead
 * of being merged into a part.
 */
export function nonProductAuxiliary(path: string): string | null {
  const segs = segments(dirname(path)).map((s) => s.toLowerCase());
  if (segs.some((s) => VENDOR_SEGMENTS.has(s))) return 'vendored';
  if (segs.some((s) => EXAMPLE_SEGMENTS.has(s))) return 'example';
  if (segs.some((s) => DOC_SEGMENTS.has(s))) return 'documentation';
  return null; // tests and CI configuration keep their own roles
}

/** true when a path lies in a docs/examples/fixtures/tests/vendored directory below the unit root */
export function inNonProductDir(path: string, root: string): boolean {
  return nonUnitDir(dirname(root && isUnder(path, root) ? relativeTo(path, root) : path));
}

/** What a hosting settings file says the folder runs as, or null. */
export function hostingOf(path: string): string | null {
  return HOSTING_FILES.find(([re]) => re.test(basename(path)))?.[1] ?? null;
}

function isContainerFile(path: string): boolean {
  const b = basename(path).toLowerCase();
  return b === 'dockerfile' || b.startsWith('dockerfile.') || b.endsWith('.dockerfile');
}

// ---------------------------------------------------------------------------------------------------------------
// What the files of a part show
// ---------------------------------------------------------------------------------------------------------------

/** Counts used to decide the kind of a part and to describe it. */
interface UnitStats {
  codeFiles: number;
  routes: number;
  uiHandlers: number;
  uiComponents: number;
  htmlFiles: number;
  /** files that draw something: pages, components, files with handlers on controls */
  pageFiles: number;
  pipelineJobs: number;
  jobs: number;
  consumers: number;
  cliCommands: number;
  mains: number;
  notebooks: number;
  exports: number;
  /** files that start a web server (http.createServer, app.listen, uvicorn.run) */
  servers: number;
  frameworks: Set<string>;
}

export function unitStats(files: FileEntry[]): UnitStats {
  const st: UnitStats = {
    codeFiles: 0, routes: 0, uiHandlers: 0, uiComponents: 0, htmlFiles: 0, pageFiles: 0, pipelineJobs: 0, jobs: 0, consumers: 0,
    cliCommands: 0, mains: 0, notebooks: 0, exports: 0, servers: 0, frameworks: new Set(),
  };
  for (const f of files) {
    if (!isProgramFile(f)) continue;
    const html = isPage(f);
    const p = f.parsed;
    const components = p?.symbols.filter((s) => s.kind === 'component').length ?? 0;
    st.codeFiles++;
    if (f.inv.fileClass === 'notebook') st.notebooks++;
    if (html) st.htmlFiles++;
    if (html || components > 0 || (p?.uiHandlers.length ?? 0) > 0) st.pageFiles++;
    if (!p) continue;
    st.routes += p.routes.filter((r) => r.method.toUpperCase() !== 'USE').length;
    for (const r of p.routes) if (r.framework) st.frameworks.add(r.framework);
    st.uiHandlers += p.uiHandlers.length;
    st.uiComponents += components;
    for (const j of p.jobs) {
      if (PIPELINE_FRAMEWORKS.has(j.framework.toLowerCase())) st.pipelineJobs++;
      else if (isScheduledJob(j)) st.jobs++;
    }
    st.consumers += p.messaging.filter((m) => m.kind === 'consume').length;
    st.cliCommands += p.cliCommands.length;
    if (p.isMainModule && !html && f.inv.fileClass !== 'notebook') st.mains++;
    st.exports += p.exports.length;
    if (serverStart(f) !== null) st.servers++;
  }
  return st;
}

function isPage(f: FileEntry): boolean {
  return ['.html', '.htm', '.vue', '.svelte', '.astro'].includes(extname(f.inv.path));
}

const SERVER_LIBRARY = /^(node:)?(http|https|http2)$|^(express|fastify|koa|hono|@hono\/node-server|@hapi\/hapi|restify|uvicorn|hypercorn|aiohttp|http\.server|python:(http|wsgiref|socketserver))$/;

/** line of the call that starts a web server, when the file imports a server library */
function serverStart(f: FileEntry): number | null {
  const p = f.parsed;
  if (!p?.imports.some((i) => SERVER_LIBRARY.test(i.packageName ?? i.specifier))) return null;
  // the last one: a check whether the port is free comes before the start itself
  const starts = p.calls.findLast((c) => /(^|\.)(listen|run_app|serve_forever)$/.test(c.callee) || /^(uvicorn|hypercorn)\.run$/.test(c.callee));
  return (starts ?? p.calls.find((c) => /(^|\.)createServer$/.test(c.callee) && !/^net\./.test(c.callee)))?.line ?? null;
}

/** line that imports a library which draws pages from Python */
function pageKit(f: FileEntry): { name: string; line: number } | null {
  const i = f.parsed?.imports.find((x) => x.isExternal && PAGE_KITS[x.packageName ?? ''] !== undefined);
  return i ? { name: PAGE_KITS[i.packageName!], line: i.line } : null;
}

function pageLibrary(files: FileEntry[]): string | null {
  const packages = new Set(files.flatMap((f) => f.parsed?.imports.map((i) => i.packageName) ?? []));
  return PAGE_LIBRARIES.find(([re]) => [...packages].some((p) => p && re.test(p)))?.[1] ?? null;
}

/** lines that show what kind of part it is: where the server starts, the page, the first job */
function kindProof(kind: NodeKind, files: FileEntry[]): Proof[] {
  const lines = (pick: (f: FileEntry) => number | null | undefined): Proof[] =>
    files.flatMap((f) => {
      const line = pick(f);
      return line === null || line === undefined ? [] : [proofOf(f.inv.path, line)];
    });
  const depth = (p: Proof) => segments(p.path).length;
  switch (kind) {
    case 'service':
      return [...lines(serverStart), ...lines((f) => f.parsed?.routes.find((r) => r.method.toUpperCase() !== 'USE')?.line)];
    case 'client':
      return [...lines((f) => (/\.html?$/i.test(f.inv.path) ? 1 : null)).sort((a, b) => depth(a) - depth(b)), ...lines((f) => pageKit(f)?.line), ...lines((f) => f.parsed?.symbols.find((s) => s.kind === 'component')?.startLine)];
    case 'worker':
    case 'pipeline':
      return lines((f) => f.parsed?.messaging.find((m) => m.kind === 'consume')?.line ?? f.parsed?.jobs.find(isScheduledJob)?.line);
    case 'cli':
      return lines((f) => (f.parsed?.isMainModule || f.parsed?.cliCommands.length ? (f.parsed.cliCommands[0]?.line ?? 1) : null));
    default:
      return [];
  }
}

function decideKind(st: UnitStats, hosting: string | null): { kind: NodeKind; rationale: string } {
  const draws = st.pageFiles > 0 && (st.mains + st.cliCommands === 0 || st.pageFiles * 2 >= st.codeFiles);
  if (st.routes > 0) return { kind: 'service', rationale: `answers ${plural(st.routes, 'address', 'addresses')}` };
  if (hosting) return { kind: draws ? 'client' : 'service', rationale: `is set up to run as a ${hosting}` };
  if (st.servers > 0 && st.cliCommands < 2) return { kind: 'service', rationale: 'starts a web server' };
  if (draws) return { kind: 'client', rationale: st.uiComponents > 0 ? `draws ${plural(st.uiComponents, 'screen component')}` : `holds ${plural(st.pageFiles, 'page file')}` };
  if (st.pipelineJobs > 0) return { kind: 'pipeline', rationale: `defines ${plural(st.pipelineJobs, 'scheduled data job')}` };
  if (st.consumers > 0) return { kind: 'worker', rationale: 'waits for messages and handles them' };
  if (st.jobs > 0) return { kind: 'worker', rationale: `runs ${plural(st.jobs, 'job')} in the background` };
  if (st.notebooks > 0 && st.notebooks * 2 >= st.codeFiles) return { kind: 'notebook', rationale: `holds ${plural(st.notebooks, 'notebook')}` };
  if (st.cliCommands + st.mains > 0) return { kind: 'cli', rationale: 'can be started from the command line' };
  return { kind: 'library', rationale: 'is used by other code and does not start by itself' };
}

// ---------------------------------------------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------------------------------------------

/** a folder (or single file) that may be a part, or become a piece of one */
interface Group {
  /** '' for program files directly in the top folder */
  folder: string;
  files: FileEntry[];
  /** has its own package file, deployment file or workspace entry */
  standalone: boolean;
  proof: Proof[];
}

const proofOf = (path: string, line = 1): Proof => ({ path, line });
const pathsOf = (files: FileEntry[]): Set<string> => new Set(files.map((f) => f.inv.path));

/** folders with their own package file, deployment file or workspace entry, with the file that shows it */
function standaloneFolders(ctx: BuildContext, code: FileEntry[]): Map<string, Proof> {
  const dirs = new Set(code.flatMap((f) => parentDirs(f.inv.path)));
  const out = new Map<string, Proof>();
  const add = (dir: string, proof: Proof) => {
    if (dirs.has(dir) && !nonUnitDir(dir) && !out.has(dir)) out.set(dir, proof);
  };
  for (const f of ctx.eligibleFiles()) {
    const path = f.inv.path;
    const name = basename(path).toLowerCase();
    if (MANIFEST_NAMES.has(name) || /^requirements.*\.txt$/.test(name) || isContainerFile(path) || hostingOf(path)) add(dirname(path), proofOf(path));
  }
  for (const m of ctx.src.manifests.filter((x) => dirname(x.path) === '')) {
    const line = lineContaining(ctx, m.path, /workspaces|members/);
    for (const re of m.workspaces.map(globToRegex)) for (const d of dirs) if (re.test(d)) add(d, proofOf(m.path, line));
  }
  return out;
}

function parentDirs(path: string): string[] {
  const out: string[] = [];
  for (let d = dirname(path); d; d = dirname(d)) out.push(d);
  return out;
}

function globToRegex(pattern: string): RegExp {
  const re = pattern
    .replace(/^\.\//, '')
    .replace(/\/+$/, '')
    .split('/')
    .map((seg) => (seg === '**' ? '.*' : seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')))
    .join('/');
  return new RegExp(`^${re}$`);
}

function lineContaining(ctx: BuildContext, path: string, re: RegExp): number {
  const i = (ctx.files.get(path)?.content ?? '').split(/\r?\n/).findIndex((l) => re.test(l));
  return i < 0 ? 1 : i + 1;
}

/** "server/routes/a.js" -> "server", "packages/api/src/a.ts" -> "packages/api", "app.py" -> "" */
function topFolder(path: string): string {
  const segs = segments(dirname(path));
  return segs.slice(0, CONTAINER_DIRS.has(segs[0]?.toLowerCase() ?? '') && segs[1] ? 2 : 1).join('/');
}

/** the longest of the given folders that contains the path */
function owningFolder(path: string, folders: Iterable<string>): string | null {
  let best: string | null = null;
  for (const d of folders) if (d && isUnder(path, d) && (best === null || d.length > best.length)) best = d;
  return best;
}

function groupByFolder(ctx: BuildContext, code: FileEntry[]): Group[] {
  const standalone = standaloneFolders(ctx, code);
  const groups = new Map<string, Group>();
  for (const f of code) {
    const own = owningFolder(f.inv.path, standalone.keys());
    const folder = own ?? topFolder(f.inv.path);
    const g = groups.get(folder) ?? { folder, files: [], standalone: own !== null, proof: own !== null ? [standalone.get(own)!] : [] };
    g.files.push(f);
    groups.set(folder, g);
  }
  return [...groups.values()].flatMap(splitPageAndServer).flatMap(splitPageKit);
}

/** lines in files of one group that import files of another (imports that only bring in types do not count) */
function importsInto(from: FileEntry[], to: ReadonlySet<string>): Proof[] {
  return from.flatMap((f) => (f.parsed?.imports ?? []).filter((i) => i.resolvedPath && !i.typeOnly && to.has(i.resolvedPath)).map((i) => proofOf(f.inv.path, i.line)));
}

/** src/client beside src/server: two parts when one draws pages, another answers requests, and neither imports the other */
function splitPageAndServer(g: Group): Group[] {
  const candidates = [g.folder, ...[...WRAPPER_DIRS].map((d) => joinPath(g.folder, d))];
  const wrapper = candidates.find((d) => WRAPPER_DIRS.has(basename(d)) && g.files.every((f) => isUnder(f.inv.path, d)));
  if (wrapper === undefined) return [g];
  const children = new Map<string, FileEntry[]>();
  for (const f of g.files) {
    const first = segments(relativeTo(dirname(f.inv.path), wrapper))[0];
    const dir = first ? joinPath(wrapper, first) : wrapper;
    children.set(dir, [...(children.get(dir) ?? []), f]);
  }
  const counted = [...children].map(([folder, files]) => ({ folder, files, st: unitStats(files) }));
  const page = counted.find((c) => c.st.pageFiles * 2 >= c.st.codeFiles && c.st.routes + c.st.servers === 0);
  const server = counted.find((c) => c.st.routes + c.st.servers > 0 && c.st.pageFiles === 0);
  if (!page || !server || importsInto(page.files, pathsOf(server.files)).length || importsInto(server.files, pathsOf(page.files)).length) return [g];
  return counted.map(({ folder, files }) => ({ folder, files, standalone: false, proof: folder === page.folder || folder === server.folder ? g.proof : [] }));
}

/** a Streamlit, Gradio ... page inside a larger Python folder is a part of its own */
function splitPageKit(g: Group): Group[] {
  const pages = g.files.filter((f) => pageKit(f));
  const st = unitStats(g.files.filter((f) => !pageKit(f)));
  if (pages.length === 0 || st.routes + st.servers + st.cliCommands + st.mains === 0) return [g];
  const dir = dirname(pages[0].inv.path);
  const inDir = g.files.filter((f) => isUnder(f.inv.path, dir));
  const ownDir = dir !== g.folder && inDir.length < g.files.length && pages.every((f) => isUnder(f.inv.path, dir));
  const own = ownDir ? [{ folder: dir, files: inDir }] : pages.map((f) => ({ folder: f.inv.path, files: [f] }));
  const taken = new Set(own.flatMap((s) => s.files));
  const kitProof = (files: FileEntry[]) => files.flatMap((f) => (pageKit(f) ? [proofOf(f.inv.path, pageKit(f)!.line)] : []));
  return [{ ...g, files: g.files.filter((f) => !taken.has(f)) }, ...own.map((s) => ({ ...s, standalone: false, proof: kitProof(s.files) }))];
}

// ---------------------------------------------------------------------------------------------------------------
// Which folders are parts of their own
// ---------------------------------------------------------------------------------------------------------------

const namedByStart = (ctx: BuildContext, g: Group, starts: StartCommand[]): StartCommand[] => starts.filter((s) => commandNames(ctx, s, { root: g.folder, folders: [g.folder], manifest: null }));

/** lines that show the folder can run or be opened on its own */
function ownWayToRun(ctx: BuildContext, g: Group, starts: StartCommand[], imported: boolean): Proof[] {
  const inFiles = g.files.flatMap((f) => {
    const p = f.parsed;
    const lines = [
      serverStart(f) ?? undefined,
      pageKit(f)?.line,
      /\.html?$/i.test(f.inv.path) || f.inv.fileClass === 'notebook' ? 1 : undefined,
      p?.jobs.find(isScheduledJob)?.line,
      p?.messaging.find((m) => m.kind === 'consume')?.line,
      p?.isMainModule && !imported && !isPage(f) ? (p.cliCommands[0]?.line ?? 1) : undefined,
    ];
    return lines.filter((line) => line !== undefined).map((line) => proofOf(f.inv.path, line));
  });
  return [...inFiles, ...namedByStart(ctx, g, starts).slice(0, 2).map((s) => proofOf(s.path, s.line))];
}

/** a part made of one or more folders; the first is the one that runs */
interface Part {
  groups: Group[];
  proof: Proof[];
}

const filesOf = (p: Part): FileEntry[] => p.groups.flatMap((g) => g.files);

function formParts(ctx: BuildContext, groups: Group[], starts: StartCommand[]): Part[] {
  const importers = new Map(groups.map((g) => [g, groups.filter((o) => o !== g && importsInto(o.files, pathsOf(g.files)).length > 0)]));
  const proof = new Map(groups.map((g) => [g, g.standalone ? g.proof : [...g.proof, ...ownWayToRun(ctx, g, starts, importers.get(g)!.length > 0)]]));
  const runsAlone = (g: Group): boolean => proof.get(g)!.length > 0 || importers.get(g)!.length === 0;
  const isHelper = (g: Group): boolean => (CHECKING_DIRS.test(basename(g.folder)) || HELPER_DIRS.test(basename(g.folder))) && namedByStart(ctx, g, starts).length === 0;

  const parts = new Map<Group, Part>();
  for (const g of groups) if (runsAlone(g)) parts.set(g, { groups: [g], proof: proof.get(g)! });
  for (const g of groups) {
    if (parts.has(g)) continue;
    const users = usersOf(g, importers, runsAlone);
    const host = hostFor(g, users, isHelper);
    if (host) parts.get(host)!.groups.push(g);
    else parts.set(g, { groups: [g], proof: importsInto(users.flatMap((u) => u.files), pathsOf(g.files)).slice(0, 3) });
  }
  return mergePageFolders(mergeFrameworkFolders([...parts.values()]));
}

/**
 * The part a folder without its own way to run belongs to: its only user, or the only one that is an app when helper
 * scripts use it too. Code that answers requests belongs to a server, never to a command-line program beside it, and
 * the product is never a piece of its helper scripts.
 */
function hostFor(g: Group, users: Group[], isHelper: (g: Group) => boolean): Group | null {
  const apps = users.filter((u) => !isHelper(u) && RUNNING_KINDS.has(decideKind(unitStats(u.files), null).kind));
  const host = users.length === 1 ? users[0] : apps.length === 1 && users.every((u) => u === apps[0] || isHelper(u)) ? apps[0] : null;
  if (!host || (isHelper(host) && !isHelper(g))) return null;
  const st = unitStats(host.files);
  return unitStats(g.files).routes > 0 && st.routes + st.servers === 0 ? null : host;
}

/** the groups that run alone and reach this one through imports */
function usersOf(g: Group, importers: Map<Group, Group[]>, runsAlone: (g: Group) => boolean): Group[] {
  const seen = new Set<Group>([g]);
  const queue = [g];
  const users: Group[] = [];
  for (let cur = queue.shift(); cur; cur = queue.shift()) {
    for (const i of importers.get(cur) ?? []) {
      if (seen.has(i)) continue;
      seen.add(i);
      if (runsAlone(i)) users.push(i);
      else queue.push(i);
    }
  }
  return users;
}

/**
 * Frameworks such as Next.js or Nuxt call the files of app/, pages/ or server/ themselves: no start command, import
 * or server start names them. Such folders beside the same package file are one app.
 */
function mergeFrameworkFolders(parts: Part[]): Part[] {
  const called = parts.filter((p) => p.proof.length === 0 && drawsOrAnswers(p));
  if (called.length < 2) return parts;
  called.sort((a, b) => filesOf(b).length - filesOf(a).length);
  return [...parts.filter((p) => !called.includes(p)), { groups: called.flatMap((p) => p.groups), proof: [] }];
}

function drawsOrAnswers(p: Part): boolean {
  const st = unitStats(filesOf(p));
  return st.routes + st.pageFiles > 0;
}

/** templates/ holds the page, static/ or src/ the code that runs in it: together they are one web page */
function mergePageFolders(parts: Part[]): Part[] {
  const pages = parts.filter((p) => !p.groups[0].standalone && !filesOf(p).some(pageKit) && decideKind(unitStats(filesOf(p)), null).kind === 'client');
  const html = pages.filter((p) => filesOf(p).every(isPage));
  const script = pages.filter((p) => !filesOf(p).some(isPage));
  if (html.length !== 1 || script.length !== 1) return parts;
  const page = { groups: [...html[0].groups, ...script[0].groups], proof: [...html[0].proof, ...script[0].proof] };
  return [...parts.filter((p) => p !== html[0] && p !== script[0]), page];
}

// ---------------------------------------------------------------------------------------------------------------
// Description and scope
// ---------------------------------------------------------------------------------------------------------------

function describePart(ctx: BuildContext, part: Part, starts: StartCommand[], only: boolean): UnitInfo {
  const found = part.groups.map((g) => g.folder);
  const root = found.includes('') ? '' : found[0];
  const folders = [root, ...found.filter((f) => f !== root)];
  const own = filesOf(part).filter((f) => !inNonProductDir(f.inv.path, root));
  const files = own.length ? own : filesOf(part);
  const st = unitStats(files);
  const kit = files.map((f) => pageKit(f)?.name).find(Boolean) ?? null;
  const hosting = root ? (ctx.eligibleFiles().filter((f) => dirname(f.inv.path) === root).map((f) => hostingOf(f.inv.path)).find(Boolean) ?? null) : null;
  const decided = kit && st.routes === 0 ? { kind: 'client' as const, rationale: `draws its pages with ${kit}` } : decideKind(st, hosting);
  const manifest = ctx.src.manifests.find((m) => dirname(m.path) === root && !['docker', 'compose', 'ci'].includes(m.ecosystem)) ?? null;
  const answering = [...st.frameworks].map((f) => FRAMEWORK_NAMES[f.toLowerCase()] ?? f).filter((f) => f !== 'other');
  return {
    id: unitIdFor(root),
    root,
    folders,
    kind: decided.kind,
    name: root ? (ctx.files.has(root) ? root : `${root}/`) : only ? ctx.projectName : 'Top folder',
    manifest,
    proof: [...kindProof(decided.kind, files).slice(0, 2), ...part.proof, ...(part.proof.length ? [] : [proofOf(files[0].inv.path)])],
    kindRationale: decided.rationale,
    tags: tagsOf(st, kit, hosting),
    frameworks: [...new Set(kit ? [kit] : st.servers === 0 && hosting ? [hosting] : answering.length ? answering : [pageLibrary(files)].filter((x) => x !== null))],
    startedBy: starts.filter((s) => commandNames(ctx, s, { root, folders, manifest })),
    scope: 'product',
  };
}

function tagsOf(st: UnitStats, kit: string | null, hosting: string | null): string[] {
  return [
    ...(st.routes + st.servers > 0 ? ['http-api'] : []),
    ...(st.htmlFiles + st.uiComponents > 0 || kit ? ['web-ui'] : []),
    ...(hosting ? ['hosted'] : []),
  ];
}

/**
 * Helper code by its folder name, unless a start command names it or the product imports it. Folder names are a
 * convention, so the map always lists these folders with the reason instead of hiding them.
 */
function markDevelopment(ctx: BuildContext): void {
  const named = (u: UnitInfo, re: RegExp) => u.folders.every((f) => re.test(basename(f)));
  const app = ctx.units.filter((u) => !named(u, CHECKING_DIRS) && !named(u, HELPER_DIRS));
  const runs = app.some((u) => RUNNING_KINDS.has(u.kind));
  for (const u of ctx.units) {
    const helper = (named(u, CHECKING_DIRS) && ctx.units.some((o) => !named(o, CHECKING_DIRS))) || (named(u, HELPER_DIRS) && runs);
    if (helper && u.startedBy.length === 0) u.scope = 'development';
  }
  const files = new Map(ctx.units.map((u) => [u, productCode(ctx, u)]));
  const usedByProduct = (u: UnitInfo) => ctx.units.some((o) => o.scope === 'product' && importsInto(files.get(o)!, pathsOf(files.get(u)!)).length > 0);
  for (let next = ctx.units.find((u) => u.scope === 'development' && usedByProduct(u)); next; next = ctx.units.find((u) => u.scope === 'development' && usedByProduct(u))) {
    next.scope = 'product';
  }
}

/** code of a part without its tests, examples and docs */
export function productCode(ctx: BuildContext, u: UnitInfo): FileEntry[] {
  return ctx.eligibleFiles().filter((f) => ctx.unitOfFile.get(f.inv.path) === u.id && isCodeFile(f) && !inNonProductDir(f.inv.path, u.root));
}

// ---------------------------------------------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------------------------------------------

/** Detect the parts, create the A0 system node and the A1 unit nodes; fills ctx.units and ctx.unitOfFile. */
export function detectUnits(ctx: BuildContext): void {
  const program = ctx.eligibleFiles().filter(isProgramFile);
  // code under docs/examples/fixtures/tests/vendored folders describes the project only when there is nothing else
  const product = program.filter((f) => !nonUnitDir(dirname(f.inv.path)));
  const starts = startCommands(ctx);
  const parts = formParts(ctx, groupByFolder(ctx, product.length > 0 ? product : program), starts);
  ctx.units = parts.map((p) => describePart(ctx, p, starts, parts.length === 1)).sort((a, b) => a.root.localeCompare(b.root));
  assignFiles(ctx);
  markDevelopment(ctx);

  ctx.sysId = `sys:${slug(ctx.projectName)}`;
  createSystemNode(ctx);
  for (const u of ctx.units) createUnitNode(ctx, u);
}

/** every file inside a part's folders; program files directly in the top folder go to the part that consists of them */
function assignFiles(ctx: BuildContext): void {
  const unitOfFolder = new Map(ctx.units.flatMap((u) => u.folders.map((f) => [f, u.id] as const)));
  const pages = ctx.units.filter((u) => u.kind === 'client');
  for (const f of ctx.eligibleFiles()) {
    const path = f.inv.path;
    const folder = owningFolder(path, unitOfFolder.keys());
    // a folder with nothing but style files belongs to the page that is drawn with them
    const styles = pages.length === 1 && /^(css|scss|less)$/.test(f.inv.language ?? '') && !nonUnitDir(dirname(path)) ? pages[0].id : undefined;
    const id = folder !== null ? unitOfFolder.get(folder) : dirname(path) === '' && isProgramFile(f) ? unitOfFolder.get('') : styles;
    if (id) ctx.unitOfFile.set(path, id);
  }
}

function unitIdFor(root: string): string {
  return root ? `unit:${root}` : 'unit:.';
}

function createSystemNode(ctx: BuildContext): void {
  const refs: SourceRef[] = [];
  const readme = [...ctx.files.keys()].find((p) => /^readme(\.[a-z]+)?$/i.test(p));
  if (readme) refs.push(ctx.fileRef(readme));
  for (const m of ctx.src.manifests.filter((x) => dirname(x.path) === '')) refs.push(ctx.ref(m.path));
  ctx.addNode({
    id: ctx.sysId,
    kind: 'system',
    level: 'A0',
    name: ctx.projectName,
    parentId: null,
    layer: 'application',
    summary: '',
    evidence: { status: 'source-confirmed', method: 'deterministic', refs, rationale: 'Everything that was read of this project.' },
    confidence: 1,
  });
}

function createUnitNode(ctx: BuildContext, u: UnitInfo): void {
  ctx.addNode({
    id: u.id,
    kind: u.kind,
    level: 'A1',
    name: u.name,
    parentId: ctx.sysId,
    layer: UNIT_LAYER[u.kind] ?? 'application',
    summary: '',
    tags: [...u.tags, ...(u.scope === 'development' ? ['development'] : [])],
    files: [...ctx.unitOfFile.entries()].filter(([, id]) => id === u.id).map(([p]) => p),
    evidence: {
      status: 'source-confirmed',
      method: 'deterministic',
      refs: u.proof.slice(0, 8).map((p) => ctx.ref(p.path, p.line)),
      rationale: `A part of its own: it ${u.kindRationale}.`,
    },
    confidence: 1,
  });
}
