/**
 * A2 component synthesis and per-file logical mapping (BRD FR-03, FR-05).
 *
 * Inside each unit, files are grouped by directory (below the unit's code root, e.g.
 * server/src) and the group gets a semantic name from its directory and its evidence
 * (routes/ -> "HTTP routes", services/ -> "Services", db/ -> "Data access", middleware/ ->
 * "Middleware" (cross-cutting) ...). Large groups are split one level further; tiny
 * generic sibling groups are merged when a unit has many groups. Tests become test-suite
 * components; manifests/config become a per-unit config component; Docker/compose/CI and
 * root-level configuration become the system-level "Configuration & deployment" component.
 *
 * Every eligible file ends up with exactly one of: mappedNodeId (its component),
 * auxiliary (documentation, lockfile, asset, data, example, generated, vendored) or
 * unresolvedReason.
 */
import type { Layer, NodeKind, SourceRef } from '@codeatlas/shared';
import type { BuildContext, FileEntry } from './context.js';
import { isCodeFile, nonProductAuxiliary } from './units.js';
import { basename, dirname, isUnder, joinPath, plural, relativeTo, segments, titleCase } from './util.js';

const TEST_DIRS = new Set(['tests', 'test', '__tests__', 'spec', 'specs', 'e2e', 'cypress', 'testing']);
const DESCEND_DIRS = new Set(['src', 'source', 'lib', 'app', 'pkg']);
const DOC_NAMES = /^(license|licence|notice|authors|contributors|changelog|changes|history|codeowners|contributing|code_of_conduct|security|maintainers)(\.[a-z]+)?$/i;
const SPLIT_THRESHOLD = 30;
const CONFIG_DIR = /^(config|configs|configuration|settings|conf)$/i;
const MERGE_THRESHOLD = 8;

/** Files that describe how the system is built, deployed or run (system-level component). */
export function isDeploymentPath(path: string): boolean {
  const base = basename(path).toLowerCase();
  if (base === 'dockerfile' || base.startsWith('dockerfile.') || base.endsWith('.dockerfile')) return true;
  if (/^(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(base)) return true;
  if (base === 'procfile' || base === 'jenkinsfile' || base === '.gitlab-ci.yml' || base === 'azure-pipelines.yml') return true;
  if (/^(fly\.toml|render\.ya?ml|vercel\.json|netlify\.toml|app\.ya?ml|serverless\.ya?ml|skaffold\.ya?ml|heroku\.yml)$/.test(base)) return true;
  if (base.endsWith('.tf') || base.endsWith('.tfvars')) return true;
  const segs = segments(path).map((s) => s.toLowerCase());
  if (segs[0] === '.github' && segs[1] === 'workflows') return true;
  if (segs[0] === '.circleci') return true;
  if (segs.some((s) => s === 'k8s' || s === 'kubernetes' || s === 'helm' || s === 'charts' || s === 'deploy' || s === 'deployment' || s === 'terraform')) {
    return /\.(ya?ml|json|tf|tpl)$/.test(base);
  }
  return false;
}

type Role = 'code' | 'test' | 'config' | 'deployment' | 'other';

function roleOf(f: FileEntry): { role: Role } | { aux: string } {
  const path = f.inv.path;
  const base = basename(path);
  switch (f.inv.fileClass) {
    case 'doc':
      return { aux: 'documentation' };
    case 'lockfile':
      return { aux: 'lockfile' };
    case 'asset':
      return { aux: 'asset' };
    case 'data':
      return { aux: 'data' };
    case 'example':
      return { aux: 'example' };
    case 'generated':
      return { aux: 'generated' };
    case 'vendored':
      return { aux: 'vendored' };
    default:
      break;
  }
  if (isDeploymentPath(path) || f.inv.fileClass === 'ci' || f.inv.fileClass === 'infra') return { role: 'deployment' };
  switch (f.inv.fileClass) {
    case 'source':
    case 'notebook':
    case 'schema':
      return { role: 'code' };
    case 'test':
      return { role: 'test' };
    case 'config':
    case 'manifest':
      return { role: 'config' };
    default:
      if (DOC_NAMES.test(base)) return { aux: 'documentation' };
      if (base.startsWith('.')) return { role: 'config' };
      return { role: 'other' };
  }
}

interface Group {
  key: string; // component id without "comp:"
  dir: string;
  unitId: string | null;
  role: 'code' | 'test' | 'config' | 'deployment' | 'schema';
  files: string[];
  parentKey: string | null;
  isCodeRoot: boolean;
  /** direct files of an opened-up main package (its sub-directories are separate components) */
  isPackageRoot?: boolean;
}

interface RoleName {
  name: string;
  layer: Layer;
  crossCutting: boolean;
  rule: string;
}

/** Semantic naming of a code group (directory name + evidence). */
function nameGroup(ctx: BuildContext, g: Group, unitKind: NodeKind | null): RoleName {
  const base = basename(g.dir).toLowerCase();
  const files = g.files.map((p) => ctx.files.get(p)).filter((f): f is FileEntry => Boolean(f));
  const has = (pred: (f: FileEntry) => boolean) => files.some(pred);
  const hasRoutes = has((f) => (f.parsed?.routes.length ?? 0) > 0);
  const hasData = has((f) => (f.parsed?.dataAccess.length ?? 0) > 0);
  const hasAi = has((f) => (f.parsed?.aiCalls.length ?? 0) > 0);
  const hasUi = has((f) => (f.parsed?.uiHandlers.length ?? 0) > 0 || (f.parsed?.symbols.some((s) => s.kind === 'component') ?? false));
  const mlImports = has((f) => (f.parsed?.imports ?? []).some((i) => /^(torch|tensorflow|keras|sklearn|xgboost|lightgbm|transformers)$/.test(i.packageName ?? '')));
  const isClient = unitKind === 'client';
  const rule = (name: string, layer: Layer, crossCutting = false): RoleName => ({ name, layer, crossCutting, rule: `directory '${basename(g.dir)}'` });

  if (g.isPackageRoot) {
    return { name: `${basename(g.dir)} package modules`, layer: 'domain', crossCutting: false, rule: `top-level modules of package '${basename(g.dir)}'` };
  }
  // groups made only of SQL files: schema (DDL) or query/model files (e.g. dbt models)
  if (files.length > 0 && files.every((f) => /\.sql$/i.test(f.inv.path))) {
    const ddl = files.some((f) => /CREATE\s+(TABLE|VIEW|INDEX)/i.test(f.content ?? ''));
    return { name: ddl ? 'Database schema' : 'SQL models & queries', layer: 'data', crossCutting: false, rule: 'SQL files only' };
  }
  if (files.length > 0 && files.every((f) => f.inv.fileClass === 'notebook')) {
    return { name: 'Notebooks', layer: 'data', crossCutting: false, rule: 'notebook files' };
  }
  if (g.isCodeRoot) {
    const entry = has((f) => Boolean(f.parsed?.isMainModule) || (f.parsed?.routes.length ?? 0) > 0 || (f.parsed?.cliCommands.length ?? 0) > 0);
    const jobs = has((f) => (f.parsed?.jobs.length ?? 0) > 0);
    if (isClient) return { name: 'Client app', layer: 'interface', crossCutting: false, rule: 'files at the client root' };
    if (entry) return { name: 'Application entry & setup', layer: 'interface', crossCutting: false, rule: 'top-level files with entry points' };
    if (jobs) return { name: 'Job & pipeline definitions', layer: 'data', crossCutting: false, rule: 'top-level files defining jobs' };
    const base = basename(g.dir);
    return { name: base ? `${titleCase(base)} modules` : 'Top-level modules', layer: hasAi ? 'ai' : hasData ? 'data' : 'domain', crossCutting: false, rule: 'files at the code root' };
  }
  if (/^(routes?|routers?|endpoints?)$/.test(base)) return isClient && !hasRoutes ? rule('Pages', 'interface') : rule('HTTP routes', 'interface');
  if (/^(controllers?|handlers?|resources)$/.test(base)) return hasRoutes ? rule('HTTP routes', 'interface') : rule(titleCase(basename(g.dir)), 'application');
  if (/^(src|source|sources)$/.test(base)) return rule(isClient ? 'UI source' : hasRoutes ? 'Service source' : 'Source', isClient ? 'interface' : 'domain');
  if (/^(api|apis)$/.test(base)) return hasRoutes ? rule('HTTP routes', 'interface') : isClient ? rule('API client', 'interface') : rule('API', 'interface');
  if (/^views?$/.test(base)) return hasRoutes ? rule('HTTP routes', 'interface') : rule('Views', 'interface');
  if (/^services?$/.test(base)) return isClient ? rule('API client', 'interface') : rule('Services', 'application');
  if (/^(stores?|state|redux|slices)$/.test(base) && isClient) return rule('Client state', 'interface');
  if (/^models?$/.test(base) && mlImports && !hasData) return rule('ML models', 'ai');
  if (/^(db|database|databases|repositor(y|ies)|repos?|models?|dal|dao|persistence|storage|stores?|entities|orm)$/.test(base)) return rule('Data access', 'data');
  if (/^migrations?$/.test(base)) return rule('Database migrations', 'data');
  if (/^middlewares?$/.test(base)) return rule('Middleware', 'crosscutting', true);
  if (/^(config|configs|configuration|settings|conf)$/.test(base)) return rule('Configuration', 'crosscutting', true);
  if (/^(utils?|utilities|helpers?|lib|libs|common|shared)$/.test(base)) return rule('Shared utilities', 'crosscutting', true);
  if (/^(validation|validators?|schemas?)$/.test(base)) return rule('Validation', 'application');
  if (/^(auth|authentication|authorization|security)$/.test(base)) return rule('Authentication', 'crosscutting', true);
  if (/^(logging|loggers?|logs|monitoring|telemetry|observability|metrics)$/.test(base)) return rule('Logging & monitoring', 'crosscutting', true);
  if (/^(components?|widgets)$/.test(base)) return rule('UI components', 'interface');
  if (/^(pages|screens|layouts?)$/.test(base)) return rule('Pages', 'interface');
  if (/^hooks$/.test(base)) return rule('React hooks', 'interface');
  if (/^(styles?|css|scss|themes?)$/.test(base)) return rule('Styles', 'interface');
  if (/^(assets|static|public|images|img)$/.test(base)) return rule('Static assets', 'interface');
  if (/^(types|typings|interfaces)$/.test(base)) return rule('Type definitions', 'domain');
  if (/^templates?$/.test(base)) return rule('Templates', 'interface');

  // generic: title-cased directory name, layer from evidence or AI/data-ish naming
  let layer: Layer = 'domain';
  if (hasAi || /^(agents?|llm|llms|rag|retrieval|retriever|embeddings?|prompts?|chains?|graphs?|tools|rerank(ing|er)?|generation|inference)$/.test(base)) layer = 'ai';
  else if (hasData || /^(ingest(ion)?|etl|pipelines?|transforms?|loaders?|extract(ors?)?|processing|features?|datasets?|data)$/.test(base)) layer = 'data';
  else if (hasRoutes || hasUi) layer = 'interface';
  return { name: titleCase(basename(g.dir)), layer, crossCutting: false, rule: `directory '${basename(g.dir)}'` };
}

/** Descend through wrapper directories (src/, app/, a lone Python package) to the real code root. */
function codeRootOf(unitRoot: string, codePaths: string[]): string {
  let dir = unitRoot;
  for (let depth = 0; depth < 3; depth++) {
    const inside = codePaths.filter((p) => isUnder(p, dir));
    if (inside.some((p) => dirname(p) === dir)) return dir;
    const children = new Set(inside.map((p) => segments(relativeTo(p, dir))[0]));
    if (children.size !== 1) return dir;
    const child = [...children][0];
    const childDir = joinPath(dir, child);
    const isPyPkg = inside.some((p) => p === `${childDir}/__init__.py`);
    if (!DESCEND_DIRS.has(child.toLowerCase()) && !isPyPkg) return dir;
    dir = childDir;
  }
  return dir;
}

function firstLevelDir(path: string, root: string): string {
  const rel = relativeTo(dirname(path), root);
  const first = segments(rel)[0];
  return first ? joinPath(root, first) : root;
}

function testGroupDir(path: string, from: string): string | null {
  const segs = segments(relativeTo(path, from));
  for (let i = 0; i < segs.length - 1; i++) {
    if (TEST_DIRS.has(segs[i].toLowerCase())) return joinPath(from, segs.slice(0, i + 1).join('/'));
  }
  return null;
}

function compKey(dir: string): string {
  return dir || '.';
}

/** Build A2 components, map every eligible file, fill ctx.componentOfFile. */
export function buildComponents(ctx: BuildContext): void {
  const groups = new Map<string, Group>();
  const ensure = (key: string, init: Omit<Group, 'key' | 'files'>): Group => {
    let g = groups.get(key);
    if (!g) {
      g = { key, files: [], ...init };
      groups.set(key, g);
    }
    return g;
  };
  const unitById = new Map(ctx.units.map((u) => [u.id, u]));

  // code roots per unit
  const codeRoots = new Map<string, string>();
  for (const u of ctx.units) {
    const codePaths = ctx
      .eligibleFiles()
      .filter((f) => isCodeFile(f) && ctx.unitOfFile.get(f.inv.path) === u.id)
      .map((f) => f.inv.path);
    codeRoots.set(u.id, codeRootOf(u.root, codePaths));
  }
  // A first-level directory holding most of a unit's code and several sub-packages (e.g. the
  // project's main Python package next to cli.py) is opened up: its sub-directories become the
  // components, so the map shows ingest / retrieval / agent instead of one opaque package box.
  const packageRoots = new Map<string, string>();
  for (const u of ctx.units) {
    const cr = codeRoots.get(u.id) ?? u.root;
    const codePaths = ctx.eligibleFiles().filter((f) => isCodeFile(f) && ctx.unitOfFile.get(f.inv.path) === u.id).map((f) => f.inv.path);
    const byFirst = new Map<string, string[]>();
    for (const p of codePaths) {
      if (!isUnder(p, cr)) continue;
      const d = firstLevelDir(p, cr);
      if (d === cr) continue;
      byFirst.set(d, [...(byFirst.get(d) ?? []), p]);
    }
    for (const [d, files] of byFirst) {
      const subdirs = new Set(files.map((p) => segments(relativeTo(dirname(p), d))[0]).filter(Boolean));
      if (files.length >= 6 && files.length * 2 >= codePaths.length && subdirs.size >= 2) packageRoots.set(u.id, d);
    }
  }
  const codeGroupDir = (path: string, unitId: string): string => {
    const unit = unitById.get(unitId)!;
    const cr = codeRoots.get(unitId) ?? unit.root;
    const pkg = packageRoots.get(unitId);
    if (pkg && isUnder(path, pkg)) return firstLevelDir(path, pkg);
    return isUnder(path, cr) ? firstLevelDir(path, cr) : firstLevelDir(path, unit.root);
  };
  const packageRootDirs = new Set(packageRoots.values());

  const pending: { f: FileEntry; role: Role }[] = [];
  for (const f of ctx.eligibleFiles()) {
    const r = roleOf(f);
    if ('aux' in r) {
      f.inv.auxiliary = r.aux;
      f.inv.mappedNodeId = null;
      f.inv.unresolvedReason = null;
      continue;
    }
    let role = r.role;
    // code/config in docs, example, fixture or vendored directories that no unit owns is not part of
    // the product architecture: it is classified explicitly instead of joining a component
    if ((role === 'code' || role === 'config' || role === 'other') && !ctx.unitOfFile.get(f.inv.path)) {
      const aux = nonProductAuxiliary(f.inv.path);
      if (aux) {
        f.inv.auxiliary = aux;
        f.inv.mappedNodeId = null;
        f.inv.unresolvedReason = null;
        continue;
      }
    }
    // helper modules living inside a test directory belong to the test suite, not to a code component
    if (role === 'code' && f.inv.fileClass !== 'notebook') {
      const unitId = ctx.unitOfFile.get(f.inv.path);
      const from = unitId ? (unitById.get(unitId)?.root ?? '') : '';
      if (testGroupDir(f.inv.path, from)) role = 'test';
    }
    pending.push({ f, role });
  }

  // pass 1: code groups (they decide where config/other files can attach)
  for (const { f, role } of pending) {
    if (role !== 'code') continue;
    const unitId = ctx.unitOfFile.get(f.inv.path);
    if (!unitId) {
      // schema files outside every unit -> system-level schema component
      if (f.inv.fileClass === 'schema') ensure('#schema', { dir: '', unitId: null, role: 'schema', parentKey: null, isCodeRoot: false }).files.push(f.inv.path);
      continue;
    }
    const dir = codeGroupDir(f.inv.path, unitId);
    const cr = codeRoots.get(unitId) ?? '';
    ensure(compKey(dir), { dir, unitId, role: 'code', parentKey: null, isCodeRoot: dir === cr }).files.push(f.inv.path);
  }

  // pass 2: tests, config, deployment, other
  for (const { f, role } of pending) {
    const path = f.inv.path;
    const unitId = ctx.unitOfFile.get(path) ?? null;
    if (role === 'code') continue;
    if (role === 'deployment' || (role === 'config' && dirname(path) === '')) {
      ensure('#deployment', { dir: '', unitId: null, role: 'deployment', parentKey: null, isCodeRoot: false }).files.push(path);
      continue;
    }
    if (role === 'test') {
      const unit = unitId ? unitById.get(unitId) : undefined;
      const from = unit?.root ?? '';
      const tdir = testGroupDir(path, from);
      const key = tdir ? compKey(tdir) : `${compKey(from)}#tests`;
      ensure(key, { dir: tdir ?? from, unitId, role: 'test', parentKey: null, isCodeRoot: false }).files.push(path);
      continue;
    }
    if (role === 'config') {
      if (unitId) {
        const dir = codeGroupDir(path, unitId);
        const g = groups.get(compKey(dir));
        const unit = unitById.get(unitId)!;
        if (g && g.role === 'code' && !g.isCodeRoot && !g.isPackageRoot) g.files.push(path);
        else if (!g && dir !== unit.root && CONFIG_DIR.test(basename(dir))) {
          // a dedicated configuration directory (config/, settings/) is its own component
          ensure(compKey(dir), { dir, unitId, role: 'config', parentKey: null, isCodeRoot: false }).files.push(path);
        } else {
          ensure(`${compKey(unit.root)}#config`, { dir: unit.root, unitId, role: 'config', parentKey: null, isCodeRoot: false }).files.push(path);
        }
      } else {
        ensure('#deployment', { dir: '', unitId: null, role: 'deployment', parentKey: null, isCodeRoot: false }).files.push(path);
      }
      continue;
    }
    // other (html/css/unknown types): attach to an existing code group of the same directory
    if (unitId) {
      const g = groups.get(compKey(codeGroupDir(path, unitId)));
      if (g && g.role === 'code') {
        g.files.push(path);
        continue;
      }
    }
    f.inv.mappedNodeId = null;
    f.inv.auxiliary = null;
    f.inv.unresolvedReason = unitId
      ? 'Unrecognized file type with no matching component directory; inventoried only.'
      : 'Unrecognized file type outside every detected unit; inventoried only.';
  }

  for (const g of groups.values()) if (g.role === 'code' && packageRootDirs.has(g.dir)) g.isPackageRoot = true;
  mergeTinyGroups(ctx, groups, codeRoots);
  splitLargeGroups(groups);
  createComponentNodes(ctx, groups, unitById);
}

/** When a unit has many top-level groups, fold single-file generic groups into the code-root group. */
function mergeTinyGroups(ctx: BuildContext, groups: Map<string, Group>, codeRoots: Map<string, string>): void {
  for (const u of ctx.units) {
    const codeGroups = [...groups.values()].filter((g) => g.unitId === u.id && g.role === 'code');
    if (codeGroups.length <= MERGE_THRESHOLD) continue;
    const cr = codeRoots.get(u.id) ?? u.root;
    for (const g of codeGroups) {
      if (g.isCodeRoot || g.isPackageRoot || g.files.length !== 1) continue;
      const named = nameGroup(ctx, g, u.kind);
      if (named.rule.startsWith('directory') && named.name !== titleCase(basename(g.dir))) continue; // semantic name: keep
      const root = groups.get(compKey(cr)) ?? { key: compKey(cr), dir: cr, unitId: u.id, role: 'code' as const, files: [], parentKey: null, isCodeRoot: true };
      groups.set(root.key, root);
      root.files.push(...g.files);
      groups.delete(g.key);
    }
  }
}

/** Split very large code groups into sub-components by their next directory level. */
function splitLargeGroups(groups: Map<string, Group>): void {
  const queue = [...groups.values()].filter((g) => g.role === 'code' && !g.isCodeRoot);
  let guard = 0;
  while (queue.length > 0 && guard++ < 500) {
    const g = queue.shift()!;
    if (g.files.length <= SPLIT_THRESHOLD) continue;
    const bySub = new Map<string, string[]>();
    for (const p of g.files) {
      const rel = relativeTo(dirname(p), g.dir);
      const first = segments(rel)[0];
      if (!first) continue;
      const sub = joinPath(g.dir, first);
      const list = bySub.get(sub) ?? [];
      list.push(p);
      bySub.set(sub, list);
    }
    if (bySub.size < 2) continue;
    for (const [sub, files] of bySub) {
      const child: Group = { key: compKey(sub), dir: sub, unitId: g.unitId, role: 'code', files, parentKey: g.key, isCodeRoot: false };
      groups.set(child.key, child);
      g.files = g.files.filter((p) => !files.includes(p));
      queue.push(child);
    }
  }
}

function createComponentNodes(ctx: BuildContext, groups: Map<string, Group>, unitById: Map<string, { id: string; kind: NodeKind; root: string }>): void {
  // test suites outside a unit attach to the unit they import most
  const testParent = (g: Group): string => {
    if (g.unitId) return g.unitId;
    const counts = new Map<string, number>();
    for (const p of g.files) {
      for (const imp of ctx.parsedByPath.get(p)?.imports ?? []) {
        const u = imp.resolvedPath ? ctx.unitOfFile.get(imp.resolvedPath) : undefined;
        if (u) counts.set(u, (counts.get(u) ?? 0) + 1);
      }
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    return best ? best[0] : ctx.sysId;
  };

  // unique names inside a unit
  const usedNames = new Map<string, Set<string>>();
  const uniqueName = (scope: string, name: string, dir: string): string => {
    const set = usedNames.get(scope) ?? new Set<string>();
    usedNames.set(scope, set);
    let n = name;
    if (set.has(n)) n = `${name} (${dir || '.'})`;
    set.add(n);
    return n;
  };

  const sorted = [...groups.values()].sort((a, b) => (a.parentKey ? 1 : 0) - (b.parentKey ? 1 : 0) || a.key.localeCompare(b.key));
  const deploymentFiles = groups.get('#deployment')?.files ?? [];
  const hasDeployment = deploymentFiles.some((p) => isDeploymentPath(p) || ['ci', 'infra'].includes(ctx.files.get(p)?.inv.fileClass ?? ''));

  // A large group split into sub-directory components may keep no files of its own (all of
  // src/features/* lives in sub-directories). It still becomes a container node so the split
  // components keep their place in the unit -> component hierarchy (FR-05) instead of losing
  // their parent and floating at the top level.
  const childKeys = new Map<string, string[]>();
  for (const g of groups.values()) if (g.parentKey) childKeys.set(g.parentKey, [...(childKeys.get(g.parentKey) ?? []), g.key]);
  const descendantFiles = (key: string, seen = new Set<string>()): string[] => {
    if (seen.has(key)) return [];
    seen.add(key);
    return (childKeys.get(key) ?? []).flatMap((k) => [...(groups.get(k)?.files ?? []), ...descendantFiles(k, seen)]);
  };
  const hasContent = (key: string): boolean => (groups.get(key)?.files.length ?? 0) > 0 || descendantFiles(key).length > 0;

  for (const g of sorted) {
    const isContainer = g.files.length === 0 && g.role === 'code' && (childKeys.get(g.key) ?? []).some(hasContent);
    if (g.files.length === 0 && !isContainer) continue;
    const id = `comp:${g.key}`;
    const unit = g.unitId ? unitById.get(g.unitId) : undefined;
    const refs: SourceRef[] = (isContainer ? descendantFiles(g.key) : g.files).slice(0, 10).map((p) => ctx.fileRef(p));
    let kind: NodeKind = 'component';
    let layer: Layer = 'domain';
    let name: string;
    let crossCutting = false;
    let rationale: string;
    let parentId: string = g.parentKey ? `comp:${g.parentKey}` : (g.unitId ?? ctx.sysId);
    const where = g.dir ? `${g.dir}/` : 'the repository root';

    if (g.role === 'deployment') {
      kind = hasDeployment ? 'deployment' : 'config';
      layer = 'infrastructure';
      name = hasDeployment ? 'Configuration & deployment' : 'Project configuration';
      parentId = ctx.sysId;
      rationale = 'Groups root-level manifests/configuration and all build, container and CI files.';
    } else if (g.role === 'config') {
      kind = 'config';
      const configDir = !g.key.endsWith('#config') && CONFIG_DIR.test(basename(g.dir));
      layer = configDir ? 'crosscutting' : 'tooling';
      name = configDir ? 'Configuration' : 'Build & package configuration';
      if (configDir) crossCutting = true;
      rationale = configDir ? `Groups the configuration files in ${where}.` : `Groups manifest and configuration files of ${where}.`;
    } else if (g.role === 'test') {
      kind = 'test-suite';
      layer = 'test';
      parentId = testParent(g);
      const base = basename(g.dir).toLowerCase();
      name = base === 'e2e' || base === 'cypress' ? 'End-to-end tests' : 'Tests';
      rationale = `Groups ${plural(g.files.length, 'test file')} (${g.dir && !g.key.endsWith('#tests') ? `directory ${where}` : 'co-located test files'}).`;
    } else if (g.role === 'schema') {
      layer = 'data';
      name = 'Database schema';
      parentId = ctx.sysId;
      rationale = 'Groups schema definitions that are not inside a detected unit.';
    } else {
      const named = nameGroup(ctx, isContainer ? { ...g, files: descendantFiles(g.key) } : g, unit?.kind ?? null);
      name = named.name;
      layer = named.layer;
      crossCutting = named.crossCutting;
      if (crossCutting) kind = 'crosscutting';
      rationale = isContainer
        ? `Groups ${plural((childKeys.get(g.key) ?? []).filter(hasContent).length, 'sub-component')} (${plural(descendantFiles(g.key).length, 'file')}) under ${where}; it has no files of its own because it was split by sub-directory; named from ${named.rule}.`
        : `Groups ${plural(g.files.length, 'file')} under ${where}; named from ${named.rule}.`;
    }
    name = uniqueName(parentId, name, g.dir);
    const node = ctx.addNode({
      id,
      kind,
      level: 'A2',
      name,
      parentId,
      layer,
      summary: '',
      tags: crossCutting ? ['cross-cutting'] : [],
      files: [...g.files].sort(),
      evidence: { status: 'source-confirmed', method: 'heuristic', refs, rationale },
      confidence: 0.85,
    });
    void node;
    for (const p of g.files) {
      const entry = ctx.files.get(p);
      if (!entry) continue;
      entry.inv.mappedNodeId = id;
      entry.inv.auxiliary = null;
      entry.inv.unresolvedReason = null;
      ctx.componentOfFile.set(p, id);
    }
  }
}
