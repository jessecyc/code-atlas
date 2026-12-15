/**
 * A0 system node and A1 system-unit detection.
 *
 * Units are discovered from evidence, never from a fixed frontend/backend template:
 *   1. npm workspaces declared by a root manifest
 *   2. directories with their own manifest (package.json, pyproject.toml, requirements.txt, ...)
 *      or their own Dockerfile
 *   3. conventional root directories (client/, server/, worker/, dags/, notebooks/, cli/ ...)
 *   4. whatever code remains at the repository root becomes one root unit (single-app repos
 *      therefore get exactly one unit); a lone top-level Python package names that unit.
 * A candidate only survives if it owns at least one source/notebook file. The unit KIND is
 * decided from code evidence (routes => service, UI handlers => client, DAGs => pipeline,
 * consumers/jobs => worker, argparse/__main__ => cli) and only falls back to the directory
 * convention when no evidence exists (then labelled 'inferred').
 */
import type { ManifestInfo, NodeKind, Layer, SourceRef } from '@codeatlas/shared';
import { slug } from '../resources.js';
import type { BuildContext, FileEntry, UnitInfo } from './context.js';
import { basename, dirname, extname, isUnder, plural, relativeTo, segments, titleCase } from './util.js';

const CLIENT_DIRS = new Set(['client', 'frontend', 'web', 'ui', 'public', 'static', 'webapp', 'www']);
const SERVICE_DIRS = new Set(['server', 'backend']);
const SERVICE_IF_ROUTES = new Set(['api', 'app']);
const WORKER_DIRS = new Set(['worker', 'workers', 'jobs', 'consumer', 'consumers']);
const PIPELINE_DIRS = new Set(['dags', 'pipeline', 'pipelines', 'etl', 'streaming']);
const NOTEBOOK_DIRS = new Set(['notebooks', 'notebook']);
const CLI_DIRS = new Set(['cli', 'scripts', 'bin']);
const CONTAINER_DIRS = new Set(['apps', 'packages', 'services', 'src', 'projects', 'modules', 'libs']);
const MANIFEST_NAMES = new Set([
  'package.json', 'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'pipfile', 'go.mod', 'cargo.toml',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'gemfile', 'environment.yml',
]);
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

export const UNIT_LAYER: Partial<Record<NodeKind, Layer>> = {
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

function nonUnitDir(dir: string): boolean {
  return segments(dir).some((s) => NON_UNIT_SEGMENTS.has(s.toLowerCase()));
}

/**
 * Auxiliary class of a file that lives in a non-product directory (docs, vendored code, examples,
 * fixtures, tests), or null. Used for code that no unit owns, so it is classified explicitly instead
 * of being merged into the repository-root unit.
 */
export function nonProductAuxiliary(path: string): string | null {
  const segs = segments(dirname(path)).map((s) => s.toLowerCase());
  if (segs.some((s) => VENDOR_SEGMENTS.has(s))) return 'vendored';
  if (segs.some((s) => EXAMPLE_SEGMENTS.has(s))) return 'example';
  if (segs.some((s) => DOC_SEGMENTS.has(s))) return 'documentation';
  return null; // tests and CI configuration keep their own roles
}

/** code files that count as product code of a unit rooted at `root` (not under docs/examples/fixtures/tests below it) */
/** true when a path lies in a docs/examples/fixtures/tests/vendored directory below the unit root */
export function inNonProductDir(path: string, root: string): boolean {
  return nonUnitDir(dirname(root ? relativeTo(path, root) : path));
}

function productCodeOf(files: FileEntry[], root: string): FileEntry[] {
  return files.filter((f) => isCodeFile(f) && !inNonProductDir(f.inv.path, root));
}

interface Candidate {
  root: string;
  discovery: string;
  manifest: ManifestInfo | null;
  convention: NodeKind | null;
}

function globToRegex(pattern: string): RegExp {
  const p = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
  const re = p
    .split('/')
    .map((seg) => (seg === '**' ? '.*' : seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')))
    .join('/');
  return new RegExp(`^${re}$`);
}

/** Per-unit evidence counts used to decide the kind and to write summaries. */
export interface UnitStats {
  codeFiles: number;
  routes: number;
  uiHandlers: number;
  uiComponents: number;
  htmlFiles: number;
  pipelineJobs: number;
  jobs: number;
  consumers: number;
  cliCommands: number;
  mains: number;
  notebooks: number;
  exports: number;
  /** files that start an HTTP server without declarative routes (http.createServer, app.listen, uvicorn.run) */
  servers: number;
  frameworks: Set<string>;
}

export function unitStats(ctx: BuildContext, files: FileEntry[]): UnitStats {
  const st: UnitStats = {
    codeFiles: 0, routes: 0, uiHandlers: 0, uiComponents: 0, htmlFiles: 0, pipelineJobs: 0, jobs: 0, consumers: 0,
    cliCommands: 0, mains: 0, notebooks: 0, exports: 0, servers: 0, frameworks: new Set(),
  };
  for (const f of files) {
    if (!isCodeFile(f)) continue;
    st.codeFiles++;
    if (f.inv.fileClass === 'notebook') st.notebooks++;
    const ext = extname(f.inv.path);
    if (ext === '.html' || ext === '.htm' || ext === '.vue' || ext === '.svelte') st.htmlFiles++;
    const p = f.parsed;
    if (!p) continue;
    st.routes += p.routes.filter((r) => r.method.toUpperCase() !== 'USE').length;
    for (const r of p.routes) if (r.framework) st.frameworks.add(r.framework);
    st.uiHandlers += p.uiHandlers.length;
    st.uiComponents += p.symbols.filter((s) => s.kind === 'component').length;
    for (const j of p.jobs) {
      if (PIPELINE_FRAMEWORKS.has(j.framework.toLowerCase())) st.pipelineJobs++;
      else st.jobs++;
    }
    st.consumers += p.messaging.filter((m) => m.kind === 'consume').length;
    st.cliCommands += p.cliCommands.length;
    if (p.isMainModule) st.mains++;
    st.exports += p.exports.length;
    const httpLib = p.imports.some((i) => /^(node:)?(http|https|http2)$|^(express|fastify|koa|hono|@hapi\/hapi|restify|uvicorn|aiohttp|http\.server|python:http)$/.test(i.packageName ?? i.specifier));
    if (httpLib && p.calls.some((c) => /(^|\.)(createServer|listen|run_app|serve_forever)$/.test(c.callee) || /^uvicorn\.run$/.test(c.callee))) st.servers++;
  }
  return st;
}

function decideKind(st: UnitStats, convention: NodeKind | null): { kind: NodeKind; fromEvidence: boolean; rationale: string; tags: string[] } {
  const tags: string[] = [];
  if (st.routes > 0) tags.push('http-api');
  if (st.uiHandlers > 0 || st.uiComponents > 0) tags.push('web-ui');
  if (st.routes > 0) {
    return { kind: 'service', fromEvidence: true, rationale: `defines ${plural(st.routes, 'HTTP route')}`, tags };
  }
  if (st.servers > 0 && st.uiHandlers === 0 && st.uiComponents === 0) {
    return { kind: 'service', fromEvidence: true, rationale: `starts an HTTP server (${plural(st.servers, 'file')} call createServer/listen), although no declarative routes were recognised`, tags: [...tags, 'http-api'] };
  }
  if (st.uiHandlers > 0 || st.uiComponents > 0) {
    const what = st.uiComponents > 0 ? plural(st.uiComponents, 'UI component') : plural(st.uiHandlers, 'UI event handler');
    return { kind: 'client', fromEvidence: true, rationale: `contains ${what}`, tags };
  }
  if (st.pipelineJobs > 0) return { kind: 'pipeline', fromEvidence: true, rationale: `defines ${plural(st.pipelineJobs, 'pipeline/DAG job')}`, tags };
  if (st.consumers > 0) return { kind: 'worker', fromEvidence: true, rationale: `consumes messages (${plural(st.consumers, 'consumer')})`, tags };
  if (st.jobs > 0) {
    const kind: NodeKind = convention === 'pipeline' ? 'pipeline' : 'worker';
    return { kind, fromEvidence: true, rationale: `defines ${plural(st.jobs, 'scheduled/background job')}`, tags };
  }
  if (st.cliCommands > 0) return { kind: 'cli', fromEvidence: true, rationale: `defines ${plural(st.cliCommands, 'command-line command')}`, tags };
  if (st.notebooks > 0 && st.notebooks === st.codeFiles) return { kind: 'notebook', fromEvidence: true, rationale: `contains only notebooks (${st.notebooks})`, tags };
  if (st.htmlFiles > 0 && (convention === 'client' || convention === null)) {
    return { kind: 'client', fromEvidence: true, rationale: `contains ${plural(st.htmlFiles, 'HTML/UI template file')}`, tags: [...tags, 'web-ui'] };
  }
  // A naming convention only decides the kind when the code does not contradict it: a 'pipeline/'
  // or 'worker/' package that only exports functions and has nothing runnable is a library.
  if (convention && (convention === 'client' || convention === 'notebook' || st.mains > 0 || st.exports === 0)) {
    return { kind: convention, fromEvidence: false, rationale: `directory naming convention (no stronger code evidence found)`, tags };
  }
  if (st.mains > 0) return { kind: 'cli', fromEvidence: true, rationale: `has ${plural(st.mains, 'runnable main module')} and no HTTP routes or UI`, tags };
  return { kind: 'library', fromEvidence: true, rationale: `no runnable entry point detected; ${plural(st.exports, 'exported symbol')}`, tags };
}

function conventionFor(ctx: BuildContext, dir: string, filesUnder: FileEntry[]): NodeKind | null {
  const segs = segments(dir);
  if (!(segs.length === 1 || (segs.length === 2 && CONTAINER_DIRS.has(segs[0].toLowerCase())))) return null;
  const name = segs[segs.length - 1].toLowerCase();
  if (CLIENT_DIRS.has(name)) return 'client';
  if (SERVICE_DIRS.has(name)) return 'service';
  if (SERVICE_IF_ROUTES.has(name)) return filesUnder.some((f) => (f.parsed?.routes.length ?? 0) > 0) ? 'service' : null;
  if (WORKER_DIRS.has(name)) return 'worker';
  if (PIPELINE_DIRS.has(name)) return 'pipeline';
  if (NOTEBOOK_DIRS.has(name)) return 'notebook';
  if (CLI_DIRS.has(name)) return 'cli';
  void ctx;
  return null;
}

/** longest candidate root containing the path */
function ownerRoot(path: string, roots: string[]): string | null {
  let best: string | null = null;
  for (const r of roots) if (isUnder(path, r) && (best === null || r.length > best.length)) best = r;
  return best;
}

/** Detect units, create the A0 system node and the A1 unit nodes; fills ctx.units and ctx.unitOfFile. */
export function detectUnits(ctx: BuildContext): void {
  const eligible = ctx.eligibleFiles();
  // Code under docs/examples/fixtures/tests/vendored directories is not product code: it never
  // creates or decides a unit (otherwise it is merged into a fake repository-root unit that then
  // describes the project). Only a repository made solely of such code is analyzed from it.
  const allCode = eligible.filter(isCodeFile);
  const productCode = allCode.filter((f) => !nonUnitDir(dirname(f.inv.path)));
  const code = productCode.length > 0 ? productCode : allCode;
  const nonProductExcluded = productCode.length > 0 && productCode.length < allCode.length;
  const codeDirs = new Set<string>();
  for (const f of code) {
    let d = dirname(f.inv.path);
    while (d && !codeDirs.has(d)) {
      codeDirs.add(d);
      d = dirname(d);
    }
  }

  const candidates = new Map<string, Candidate>();
  const add = (root: string, discovery: string, manifest: ManifestInfo | null) => {
    if (!root || nonUnitDir(root)) return;
    const c = candidates.get(root);
    if (c) {
      if (manifest && !c.manifest) c.manifest = manifest;
      return;
    }
    candidates.set(root, { root, discovery, manifest, convention: null });
  };

  const manifestByDir = new Map<string, ManifestInfo>();
  for (const m of ctx.src.manifests) {
    if (m.ecosystem === 'docker' || m.ecosystem === 'compose' || m.ecosystem === 'ci') continue;
    const d = dirname(m.path);
    if (!manifestByDir.has(d)) manifestByDir.set(d, m);
  }

  // 1. workspaces declared by root manifests
  const rootManifests = ctx.src.manifests.filter((m) => dirname(m.path) === '');
  const allDirs = new Set<string>([...codeDirs, ...manifestByDir.keys()]);
  for (const m of rootManifests) {
    for (const pattern of m.workspaces) {
      const re = globToRegex(pattern);
      for (const d of allDirs) if (d && re.test(d)) add(d, 'workspace', manifestByDir.get(d) ?? null);
    }
  }
  // 2. directories with their own manifest or Dockerfile
  for (const f of eligible) {
    const base = basename(f.inv.path).toLowerCase();
    const d = dirname(f.inv.path);
    if (!d) continue;
    if (MANIFEST_NAMES.has(base) || /^requirements.*\.txt$/.test(base)) add(d, 'manifest', manifestByDir.get(d) ?? null);
    else if (base === 'dockerfile' || base.startsWith('dockerfile.') || base.endsWith('.dockerfile')) add(d, 'dockerfile', manifestByDir.get(d) ?? null);
  }
  // 3. conventional directories
  for (const d of codeDirs) {
    const under = code.filter((f) => isUnder(f.inv.path, d));
    const conv = conventionFor(ctx, d, under);
    if (!conv) continue;
    add(d, 'convention', manifestByDir.get(d) ?? null);
    const c = candidates.get(d);
    if (c) c.convention = conv;
  }
  for (const c of candidates.values()) {
    if (!c.convention) {
      const under = code.filter((f) => isUnder(f.inv.path, c.root));
      c.convention = conventionFor(ctx, c.root, under);
    }
  }

  // drop candidates that own no code (iterate: removing one can change ownership of others)
  for (let i = 0; i < 3; i++) {
    const roots = [...candidates.keys()];
    const owned = new Map<string, number>();
    for (const f of code) {
      const r = ownerRoot(f.inv.path, roots);
      if (r !== null) owned.set(r, (owned.get(r) ?? 0) + 1);
    }
    let removed = false;
    for (const r of roots) {
      if (!owned.get(r)) {
        candidates.delete(r);
        removed = true;
      }
    }
    if (!removed) break;
  }

  // 4. remaining root-level code => root unit
  const roots = [...candidates.keys()];
  const leftover = code.filter((f) => ownerRoot(f.inv.path, roots) === null);
  if (leftover.length > 0) {
    const tops = new Set(leftover.map((f) => segments(f.inv.path)[0]));
    const noRootFiles = leftover.every((f) => segments(f.inv.path).length > 1);
    const onlyTop = tops.size === 1 && noRootFiles ? [...tops][0] : null;
    // top-level directories written in different languages are different executables (e.g. src/ in
    // JavaScript next to py/ in Python): each becomes its own unit instead of one mixed root unit
    const langOf = (top: string): string => {
      const counts = new Map<string, number>();
      for (const f of leftover) if (segments(f.inv.path)[0] === top) counts.set(f.inv.language ?? '?', (counts.get(f.inv.language ?? '?') ?? 0) + 1);
      return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '?';
    };
    const langs = new Set([...tops].map(langOf));
    if (onlyTop && ctx.files.has(`${onlyTop}/__init__.py`)) {
      candidates.set(onlyTop, { root: onlyTop, discovery: 'python-package', manifest: manifestByDir.get('') ?? null, convention: null });
    } else if (noRootFiles && tops.size >= 2 && langs.size >= 2) {
      for (const top of tops) candidates.set(top, { root: top, discovery: 'language-split', manifest: manifestByDir.get(top) ?? null, convention: null });
    } else {
      candidates.set('', { root: '', discovery: 'root', manifest: manifestByDir.get('') ?? null, convention: null });
    }
  }

  if (nonProductExcluded && !candidates.has('') && allCode.some((f) => ownerRoot(f.inv.path, [...candidates.keys()]) === null)) {
    ctx.uncertain('Code in documentation, example, fixture or test directories that no unit contains is classified as auxiliary (not part of the product architecture).');
  }

  // system node
  ctx.sysId = `sys:${slug(ctx.projectName)}`;
  const finalRoots = [...candidates.keys()];
  for (const f of eligible) {
    const r = ownerRoot(f.inv.path, finalRoots);
    if (r !== null) ctx.unitOfFile.set(f.inv.path, unitIdFor(r));
  }

  const units: UnitInfo[] = [];
  for (const c of [...candidates.values()].sort((a, b) => a.root.localeCompare(b.root))) {
    const id = unitIdFor(c.root);
    const files = eligible.filter((f) => ctx.unitOfFile.get(f.inv.path) === id);
    // the kind is decided from the unit's product code only (not its docs/examples/fixtures)
    const product = productCodeOf(files, c.root);
    const st = unitStats(ctx, product.length ? product : files);
    const decided = decideKind(st, c.convention);
    const name =
      c.manifest?.name && c.root !== '' ? c.manifest.name : c.root === '' ? ctx.projectName : titleCase(basename(c.root));
    units.push({
      id,
      root: c.root,
      kind: decided.kind,
      name,
      manifest: c.manifest,
      discovery: c.discovery,
      kindFromEvidence: decided.fromEvidence,
      kindRationale: decided.rationale,
      tags: decided.tags,
    });
  }
  ctx.units = units;

  createSystemNode(ctx);
  for (const u of units) createUnitNode(ctx, u);
}

export function unitIdFor(root: string): string {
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
    evidence: {
      status: 'source-confirmed',
      method: 'deterministic',
      refs,
      rationale: 'System boundary: everything contained in the analyzed snapshot.',
    },
    confidence: 1,
  });
}

function createUnitNode(ctx: BuildContext, u: UnitInfo): void {
  const files = [...ctx.unitOfFile.entries()].filter(([, id]) => id === u.id).map(([p]) => p);
  const refs: SourceRef[] = [];
  if (u.manifest) refs.push(ctx.ref(u.manifest.path));
  // a few key evidence lines (routes, UI handlers, commands, jobs)
  for (const p of files) {
    const parsed = ctx.parsedByPath.get(p);
    if (!parsed) continue;
    for (const r of parsed.routes.slice(0, 2)) refs.push(ctx.ref(p, r.line));
    for (const h of parsed.uiHandlers.slice(0, 1)) refs.push(ctx.ref(p, h.line));
    for (const c of parsed.cliCommands.slice(0, 1)) refs.push(ctx.ref(p, c.line));
    for (const j of parsed.jobs.slice(0, 1)) refs.push(ctx.ref(p, j.line));
    if (refs.length >= 8) break;
  }
  if (refs.length === 0 && files.length > 0) refs.push(ctx.fileRef(files[0]));
  const where = u.root ? `directory '${u.root}/'` : 'the repository root';
  const how =
    u.discovery === 'workspace'
      ? `declared as an npm workspace (${where})`
      : u.discovery === 'manifest'
        ? `${where} has its own manifest`
        : u.discovery === 'dockerfile'
          ? `${where} has its own Dockerfile`
          : u.discovery === 'convention'
            ? `${where} follows a conventional name`
            : u.discovery === 'python-package'
              ? `${where} is the project's single top-level Python package`
              : u.discovery === 'language-split'
                ? `${where} holds code in a different language than its sibling directories`
                : `source code at ${where}`;
  ctx.addNode({
    id: u.id,
    kind: u.kind,
    level: 'A1',
    name: u.name,
    parentId: ctx.sysId,
    layer: UNIT_LAYER[u.kind] ?? 'application',
    summary: '',
    tags: [...u.tags],
    files,
    evidence: {
      status: u.kindFromEvidence ? 'source-confirmed' : 'inferred',
      method: u.kindFromEvidence ? 'deterministic' : 'heuristic',
      refs,
      rationale: `Unit discovered because ${how}; kind '${u.kind}' because it ${u.kindRationale}.`,
    },
    confidence: u.kindFromEvidence ? 0.9 : 0.6,
  });
}
