/**
 * The technologies of the project (BRD FR-11, AC-07): languages, packages, databases and the tools around the code.
 *
 * Sources: package files (declared, scope, version), imports (used, with the places), commands in npm scripts,
 * languages of the code, Docker / Compose / CI files, and the databases the architecture build found. The curated
 * catalog (knowledge module) only adds names, categories and concepts; unknown packages appear by name.
 *
 * Modules that come with Python or Node.js are part of the language and are not listed. A package nobody imports is
 * not called unused: the text of every file that was read is searched first, and the note says what was found.
 */
import type { DependencyScope, ManifestDependency, SourceRef, TechCategory, TechnologyInstance } from '@codeatlas/shared';
import { lookupLanguage, lookupPackage, type CatalogEntry } from '../../knowledge/index.js';
import { resourceForImage, slug } from '../resources.js';
import type { BuildContext } from './context.js';
import { CONFIG_NOTE, type DeploymentScan } from './deployment.js';
import { storeFacts } from './externals.js';
import { isNodeBuiltin, isPythonStdlib, normalizePyName, npmPackageName, PY_IMPORT_TO_DIST } from './stdlib.js';
import { basename, dedupeRefs, dirname, plural, pushUnique } from './util.js';

const MAX_USAGE_SITES = 50;
const SCOPE_RANK: Record<DependencyScope, number> = { runtime: 5, build: 4, dev: 3, test: 2, unknown: 1 };
const CATEGORY_ORDER: TechCategory[] = ['language', 'framework', 'database', 'ai', 'library', 'testing', 'build', 'tool', 'infrastructure', 'protocol', 'pattern'];

/** script command word -> npm package that provides it, when the names differ */
const BIN_ALIASES: Record<string, string> = { tsc: 'typescript', playwright: '@playwright/test', svelte: 'svelte-kit' };

const LANGUAGE_NAMES: Record<string, string> = {
  typescript: 'TypeScript', javascript: 'JavaScript', python: 'Python', sql: 'SQL', html: 'HTML', css: 'CSS', scss: 'Sass/SCSS',
  shell: 'Shell', bash: 'Shell', batch: 'Windows batch', powershell: 'PowerShell', go: 'Go', rust: 'Rust', java: 'Java', kotlin: 'Kotlin',
  ruby: 'Ruby', php: 'PHP', csharp: 'C#', c: 'C', cpp: 'C++', swift: 'Swift', r: 'R', scala: 'Scala', vue: 'Vue SFC', svelte: 'Svelte',
  graphql: 'GraphQL', prisma: 'Prisma schema',
};

const STORE_TECH: Record<string, { id: string; name: string }> = {
  'store:sqlite': { id: 'tech:sqlite', name: 'SQLite' },
  'store:postgresql': { id: 'tech:postgresql', name: 'PostgreSQL' },
  'store:mysql': { id: 'tech:mysql', name: 'MySQL' },
  'store:mongodb': { id: 'tech:mongodb', name: 'MongoDB' },
  'store:redis': { id: 'tech:redis', name: 'Redis' },
  'store:kafka': { id: 'tech:kafka', name: 'Apache Kafka' },
  'store:rabbitmq': { id: 'tech:rabbitmq', name: 'RabbitMQ' },
  'store:elasticsearch': { id: 'tech:elasticsearch', name: 'Elasticsearch' },
  'store:memcached': { id: 'tech:memcached', name: 'Memcached' },
};

type Ecosystem = 'npm' | 'pypi' | 'other';

interface Entry {
  tech: TechnologyInstance;
  files: Set<string>;
  /** a package that is installed, as opposed to a language, a database or a tool of the setup */
  isPackage: boolean;
  testOnly: boolean;
  packageNames: Set<string>;
  manifests: Set<string>;
}

class TechnologyList {
  readonly entries = new Map<string, Entry>();
  /** "<ecosystem>:<normalized package>" -> technology id */
  private readonly declared = new Map<string, string>();

  constructor(private readonly ctx: BuildContext) {}

  /** the catalog is an extra: without it, technologies keep their package names */
  private lookup(find: () => CatalogEntry | null): CatalogEntry | null {
    try {
      return find();
    } catch (err) {
      if (this.ctx.once('catalog')) this.ctx.issue('info', 'catalog-unavailable', `Names of technologies could not be looked up (${(err as Error).message}); they are listed by package name.`);
      return null;
    }
  }

  package(eco: Ecosystem, name: string): CatalogEntry | null {
    return this.lookup(() => lookupPackage(eco, name));
  }

  language(name: string): CatalogEntry | null {
    return this.lookup(() => lookupLanguage(name));
  }

  get(id: string, name: string, category: TechCategory, known: CatalogEntry | null): Entry {
    const existing = this.entries.get(id);
    if (existing) return existing;
    const entry: Entry = {
      tech: {
        id, name: known?.name ?? name, category: known?.category ?? category, version: null, declared: false, used: false, scope: 'unknown',
        declaredIn: [], usageSites: [], nodeIds: [], conceptIds: [...(known?.conceptIds ?? [])], notes: [],
      },
      files: new Set(), isPackage: false, testOnly: true, packageNames: new Set(), manifests: new Set(),
    };
    this.entries.set(id, entry);
    return entry;
  }

  declare(eco: Ecosystem, name: string, category: TechCategory): Entry {
    const key = `${eco}:${eco === 'pypi' ? normalizePyName(name) : name}`;
    const known = this.package(eco, name);
    const id = this.declared.get(key) ?? known?.id ?? `tech:${slug(name)}`;
    this.declared.set(key, id);
    return this.get(id, name, category, known);
  }

  /** the declared technology an imported module belongs to */
  declaredFor(eco: Ecosystem, module: string): string | undefined {
    if (eco !== 'pypi') return this.declared.get(`${eco}:${module}`);
    return [module, ...(PY_IMPORT_TO_DIST[module.toLowerCase()] ?? [])].map((n) => this.declared.get(`pypi:${normalizePyName(n)}`)).find(Boolean);
  }

  addScope(e: Entry, s: DependencyScope): void {
    if (SCOPE_RANK[s] > SCOPE_RANK[e.tech.scope]) e.tech.scope = s;
  }

  /** a place in a file that uses the technology */
  addUse(e: Entry, path: string, line: number | undefined, extra?: Partial<SourceRef>): void {
    const { ctx } = this;
    e.tech.used = true;
    e.files.add(path);
    if (e.tech.usageSites.length < MAX_USAGE_SITES) e.tech.usageSites.push(line === undefined ? ctx.fileRef(path) : ctx.ref(path, line, undefined, extra));
    for (const id of [`file:${path}`, ctx.componentOfFile.get(path), ctx.unitOfFile.get(path)]) if (id && ctx.nodes.has(id)) pushUnique(e.tech.nodeIds, id);
    if (!isTestPath(ctx, path)) e.testOnly = false;
  }
}

function isTestPath(ctx: BuildContext, path: string): boolean {
  return ctx.files.get(path)?.inv.fileClass === 'test' || ctx.nodes.get(ctx.componentOfFile.get(path) ?? '')?.kind === 'test-suite';
}

export function buildTechnologies(ctx: BuildContext, scan: DeploymentScan): TechnologyInstance[] {
  const list = new TechnologyList(ctx);
  addDeclared(ctx, list);
  addImports(ctx, list);
  addScriptCommands(ctx, list);
  addLanguages(ctx, list);
  addSetup(ctx, list, scan);
  addStores(ctx, list, scan);
  const search = new TextSearch(ctx);
  for (const e of list.entries.values()) {
    if (e.isPackage) addPackageNotes(list, e, search);
    finish(ctx, e);
  }
  return [...list.entries.values()]
    .map((e) => e.tech)
    .sort((x, y) => CATEGORY_ORDER.indexOf(x.category) - CATEGORY_ORDER.indexOf(y.category) || Number(y.used) - Number(x.used) || x.name.localeCompare(y.name));
}

// ---------------------------------------------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------------------------------------------

function addDeclared(ctx: BuildContext, list: TechnologyList): void {
  for (const m of ctx.src.manifests) {
    // steps of an automatic check are part of that check, not a technology of the project
    if (m.ecosystem === 'ci') continue;
    const image = m.ecosystem === 'docker' || m.ecosystem === 'compose';
    for (const d of m.dependencies) {
      // databases and caches of a Compose file are added with the stores
      if (image && resourceForImage(d.name)) continue;
      // a base image such as python:3.13 stands for the language, which is listed anyway
      if (image && list.package(d.ecosystem, d.name)?.category === 'language') continue;
      const e = list.declare(d.ecosystem, d.name, image ? 'infrastructure' : 'library');
      const path = d.manifestPath || m.path;
      e.tech.declared = true;
      e.tech.version ??= d.versionSpec;
      e.tech.declaredIn.push(ctx.ref(path, d.line ?? undefined, undefined, { configKey: dependencyKey(d) }));
      e.packageNames.add(d.name);
      e.manifests.add(path);
      if (image) pushUnique(e.tech.notes, `Container image in ${basename(path)}. ${CONFIG_NOTE}`);
      else e.isPackage = true;
      list.addScope(e, d.scope);
    }
  }
}

function dependencyKey(d: ManifestDependency): string {
  return `${d.ecosystem === 'npm' && ['dev', 'build', 'test'].includes(d.scope) ? 'devDependencies' : 'dependencies'}.${d.name}`;
}

function ecosystemOf(language: string): Ecosystem {
  if (/python/.test(language)) return 'pypi';
  return /(typescript|javascript|tsx|jsx|vue|svelte)/.test(language) ? 'npm' : 'other';
}

function addImports(ctx: BuildContext, list: TechnologyList): void {
  for (const p of ctx.parsedFiles()) {
    const eco = ecosystemOf(ctx.files.get(p.path)?.inv.language ?? p.language ?? '');
    for (const i of p.imports) {
      if (!i.isExternal && i.resolvedPath) {
        addWorkspaceImport(ctx, list, eco, p.path, i.specifier, i.resolvedPath, i.line);
        continue;
      }
      if (!i.isExternal || !i.packageName || i.packageName.startsWith('python:')) continue;
      const module = eco === 'npm' ? npmPackageName(i.packageName) : i.packageName.split('.')[0];
      if ((eco === 'npm' && isNodeBuiltin(module)) || (eco === 'pypi' && isPythonStdlib(module))) continue;
      const known = list.package(eco, module);
      const e = list.get(list.declaredFor(eco, module) ?? known?.id ?? `tech:${slug(module)}`, module, 'library', known);
      e.isPackage = true;
      list.addUse(e, p.path, i.line);
    }
  }
}

/** a declared package whose source lies in this repository (a workspace package, a local Python package) */
function addWorkspaceImport(ctx: BuildContext, list: TechnologyList, eco: Ecosystem, path: string, specifier: string, resolved: string, line: number): void {
  if (eco === 'other' || !/^[@\w]/.test(specifier) || specifier.startsWith('@/')) return;
  const id = list.declaredFor(eco, eco === 'npm' ? npmPackageName(specifier) : specifier.split('.')[0]);
  const e = id ? list.entries.get(id) : undefined;
  if (!e) return;
  list.addUse(e, path, line);
  const unit = ctx.unitOfFile.get(resolved);
  const dir = unit && unit !== 'unit:.' ? unit.slice('unit:'.length) : dirname(resolved) || '.';
  pushUnique(e.tech.notes, `Part of this project: its code is in ${dir}/.`);
}

/** tools an npm script runs, such as vite or typescript */
function addScriptCommands(ctx: BuildContext, list: TechnologyList): void {
  for (const m of ctx.src.manifests.filter((x) => x.ecosystem === 'npm')) {
    for (const s of m.scripts) {
      for (const word of new Set(s.command.split(/[\s;&|()"']+/).filter(Boolean))) {
        const e = list.entries.get(list.declaredFor('npm', BIN_ALIASES[word] ?? word) ?? '');
        if (!e) continue;
        if (!e.tech.used) e.tech.notes.push(`Used as a command in the script "${s.name}".`);
        list.addUse(e, m.path, s.line ?? 1, { configKey: `scripts.${s.name}` });
      }
    }
  }
}

function addLanguages(ctx: BuildContext, list: TechnologyList): void {
  const files = new Map<string, string[]>();
  for (const f of ctx.eligibleFiles()) {
    if (f.inv.language && ['source', 'test', 'notebook', 'schema'].includes(f.inv.fileClass)) files.set(f.inv.language, [...(files.get(f.inv.language) ?? []), f.inv.path]);
  }
  for (const [language, paths] of files) {
    const known = list.language(language);
    const e = list.get(known?.id ?? `tech:${slug(language)}`, LANGUAGE_NAMES[language] ?? language, 'language', known);
    const product = paths.filter((p) => !isTestPath(ctx, p));
    list.addScope(e, product.length ? 'runtime' : 'test');
    for (const p of [...product, ...paths.filter((x) => !product.includes(x))]) {
      e.tech.used = true;
      e.files.add(p);
      if (e.tech.usageSites.length < 20) e.tech.usageSites.push(ctx.fileRef(p));
      const unit = ctx.unitOfFile.get(p);
      if (unit && ctx.nodes.has(unit)) pushUnique(e.tech.nodeIds, unit);
    }
    e.testOnly = product.length === 0;
    e.tech.notes.push(`${plural(paths.length, 'file')}.`);
  }
}

/** Docker, Compose, automatic checks, Terraform ... */
function addSetup(ctx: BuildContext, list: TechnologyList, scan: DeploymentScan): void {
  const named = (re: RegExp) => scan.otherFiles.filter((p) => re.test(p)).map((p) => ctx.fileRef(p));
  const makefiles = ctx.eligibleFiles().filter((f) => basename(f.inv.path) === 'Makefile').map((f) => ctx.fileRef(f.inv.path));
  const found: [string, string, SourceRef[], TechCategory?][] = [
    ['docker', 'Docker', scan.dockerfiles.map((d) => ctx.ref(d.path, d.baseLine ?? undefined))],
    ['docker-compose', 'Docker Compose', scan.composeFiles.map((p) => ctx.fileRef(p))],
    ['github-actions', 'GitHub Actions', scan.ciFiles.filter((p) => p.startsWith('.github/')).map((p) => ctx.fileRef(p)), 'tool'],
    ['gitlab-ci', 'GitLab CI', scan.ciFiles.filter((p) => basename(p) === '.gitlab-ci.yml').map((p) => ctx.fileRef(p)), 'tool'],
    ['procfile', 'Procfile', scan.procfile.slice(0, 1).map((p) => ctx.ref(p.path, p.line))],
    ['terraform', 'Terraform', named(/\.tf$/)],
    ['kubernetes', 'Kubernetes', named(/(^|\/)(k8s|kubernetes|helm|charts)\//i)],
    ['make', 'Make', makefiles, 'build'],
  ];
  for (const [key, name, refs, category] of found) {
    if (refs.length === 0) continue;
    const known = list.language(key);
    const e = list.get(known?.id ?? `tech:${slug(key)}`, name, category ?? 'infrastructure', known);
    e.tech.declared = true;
    e.tech.used = true;
    e.testOnly = false;
    e.tech.declaredIn.push(...refs.slice(0, 10));
    list.addScope(e, 'build');
    pushUnique(e.tech.notes, CONFIG_NOTE);
    if (ctx.nodes.has('comp:#deployment')) pushUnique(e.tech.nodeIds, 'comp:#deployment');
  }
}

/** databases, caches and message queues: used by the code, named by a connection address, or set up with Compose */
function addStores(ctx: BuildContext, list: TechnologyList, scan: DeploymentScan): void {
  const store = (id: string, nodeId: string): Entry | null => {
    const t = STORE_TECH[id];
    if (!t) return null;
    const category = ['store:kafka', 'store:rabbitmq'].includes(id) ? 'infrastructure' : 'database';
    // the catalog knows the packages for a database by the same name; here the database itself is meant
    const known = list.package('other', t.name.toLowerCase());
    const e = list.get(t.id, t.name, category, known && { ...known, name: t.name, category });
    if (ctx.nodes.has(nodeId)) pushUnique(e.tech.nodeIds, nodeId);
    e.testOnly = false;
    return e;
  };
  for (const s of scan.compose) {
    const e = s.image ? store(resourceForImage(s.image)?.id ?? '', resourceForImage(s.image)?.id ?? '') : null;
    if (!e) continue;
    e.tech.declared = true;
    e.tech.version ??= /:([\w.-]+)$/.exec(s.image!)?.[1] ?? null;
    e.tech.declaredIn.push(ctx.ref(s.path, s.line ?? undefined, undefined, { configKey: `services.${s.name}.image` }));
    pushUnique(e.tech.notes, `Set up as "${s.name}" in ${basename(s.path)}.`);
  }
  for (const [nodeId, facts] of storeFacts.get(ctx) ?? []) {
    for (const engine of facts.engines) {
      const e = store(engine.resource.id, nodeId);
      if (!e) continue;
      e.tech.used = true;
      e.tech.usageSites.push(ctx.ref(engine.proof.path, engine.proof.line));
      pushUnique(e.tech.notes, `Named by a connection address in ${basename(engine.proof.path)}.`);
    }
    const codeRefs = (ctx.nodes.get(nodeId)?.evidence.refs ?? []).filter((r) => r.kind === 'code' && facts.files.has(r.path));
    const e = codeRefs.length ? store(nodeId, nodeId) : null;
    if (!e) continue;
    e.tech.used = true;
    e.tech.usageSites.push(...codeRefs.slice(0, MAX_USAGE_SITES));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Packages nobody imports
// ---------------------------------------------------------------------------------------------------------------

interface Mention {
  path: string;
  line: number;
}

/** The text of every file that was read, searched for package names. */
class TextSearch {
  private readonly files: { path: string; text: string; code: boolean }[];

  constructor(ctx: BuildContext) {
    this.files = ctx
      .eligibleFiles()
      .filter((f) => f.content !== null && f.inv.fileClass !== 'lockfile')
      .map((f) => ({ path: f.inv.path, text: f.content!, code: f.inv.fileClass !== 'doc' }));
  }

  /** files whose text contains the pattern, program and setup files first; `codeOnly` leaves out documents */
  find(pattern: RegExp, except: ReadonlySet<string>, codeOnly = false): Mention[] {
    return [...this.files]
      .sort((a, b) => Number(b.code) - Number(a.code))
      .filter((f) => !except.has(f.path) && (f.code || !codeOnly))
      .flatMap((f) => {
        const at = f.text.search(pattern);
        return at < 0 ? [] : [{ path: f.path, line: f.text.slice(0, at).split('\n').length }];
      });
  }
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** package names that are also everyday words in code; finding the word says nothing */
const EVERYDAY_WORD = /^(build|click|rich|six|mock|wheel|packaging|schedule|requests?|config|glob|path|main|core|test|check|time|attrs|install)$/i;

/** ways to use a package without importing it: from node_modules, as the name of a driver or parser, in a connection address, as a command */
function indirectUse(name: string): RegExp {
  const n = escapeRe(name);
  return new RegExp(`node_modules/${n}/|["'\`]${n}["'\`]|\\+${n}://|(^|[\\s/;&|(])${n}\\s+(--?\\w|run\\b|check\\b|format\\b|sync\\b|src\\b|\\.)`, 'm');
}

function addPackageNotes(list: TechnologyList, e: Entry, search: TextSearch): void {
  const t = e.tech;
  if (!t.declared) {
    t.notes.push('Imported, but not listed in a package file.');
    return;
  }
  if (t.used) return;
  if (t.name.startsWith('@types/')) {
    t.notes.push('Describes a library to the editor and the type checker. It is never imported.');
    return;
  }
  const names = [...e.packageNames];
  // a document that names a package in quotes or shows its command does not use it
  const indirect = names.filter((n) => !EVERYDAY_WORD.test(n)).flatMap((n) => search.find(indirectUse(n), e.manifests, true))[0];
  if (indirect) {
    list.addUse(e, indirect.path, indirect.line);
    t.notes.push(`Not imported directly; named in ${indirect.path}, line ${indirect.line}.`);
    return;
  }
  const mentions = names.flatMap((n) => search.find(new RegExp(`(?<![\\w@-])${escapeRe(n)}(?![\\w-])`, 'i'), e.manifests));
  const [first] = mentions;
  t.notes.push(
    first
      ? `Not imported directly. The name appears in ${first.path}${mentions.length > 1 ? ` and ${plural(mentions.length - 1, 'other file')}` : ''}.`
      : 'Not seen in any file that was read. Some tools work only from the command line.',
  );
}

function finish(ctx: BuildContext, e: Entry): void {
  const t = e.tech;
  if (t.used && !t.declared && t.scope === 'unknown') t.scope = e.testOnly ? 'test' : 'runtime';
  if (e.isPackage && e.files.size > MAX_USAGE_SITES) t.notes.push(`Imported in ${plural(e.files.size, 'file')}; the first ${MAX_USAGE_SITES} places are listed.`);
  t.declaredIn = dedupeRefs(t.declaredIn, 50);
  t.usageSites = dedupeRefs(t.usageSites, MAX_USAGE_SITES);
  for (const id of t.nodeIds) {
    const node = ctx.nodes.get(id);
    if (node) pushUnique(node.technologies, t.id);
  }
}
