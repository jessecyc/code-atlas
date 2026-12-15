/**
 * Technology instances (BRD FR-11, AC-07): declared vs actually used.
 *
 * Sources: manifest dependencies (declared, scope, version spec, declaredIn with line),
 * imports in analyzed source (used, usage sites, nodes), npm scripts (tool usage),
 * languages of analyzed files, infrastructure configuration (Docker, Compose, CI, ...),
 * Compose service images and detected datastores. The curated catalog (knowledge module)
 * only enriches names/categories/concepts - unknown packages still appear by name.
 * Standard-library / built-in imports are never reported as "undeclared".
 */
import type { DependencyScope, SourceRef, TechCategory, TechnologyInstance } from '@codeatlas/shared';
import { lookupLanguage, lookupPackage, type CatalogEntry } from '../../knowledge/index.js';
import { resourceForImage, slug } from '../resources.js';
import type { BuildContext } from './context.js';
import type { DeploymentScan } from './deployment.js';
import { docLines } from './readme.js';
import { isNodeBuiltin, isPythonStdlib, normalizePyName, npmPackageName, PY_IMPORT_TO_DIST } from './stdlib.js';
import { basename, dedupeRefs, dirname, plural, pushUnique, truncate } from './util.js';

const MAX_USAGE_SITES = 50;
const SCOPE_RANK: Record<DependencyScope, number> = { runtime: 5, build: 4, dev: 3, test: 2, unknown: 1 };
const CATEGORY_ORDER: TechCategory[] = ['language', 'framework', 'database', 'ai', 'library', 'testing', 'build', 'tool', 'infrastructure', 'protocol', 'pattern'];

/** script command word -> npm package that provides it */
const BIN_ALIASES: Record<string, string> = { tsc: 'typescript', 'ts-node': 'ts-node', vite: 'vite', jest: 'jest', vitest: 'vitest', eslint: 'eslint', prettier: 'prettier', nodemon: 'nodemon', tsx: 'tsx', webpack: 'webpack', concurrently: 'concurrently', mocha: 'mocha', next: 'next', 'react-scripts': 'react-scripts', rollup: 'rollup', esbuild: 'esbuild', playwright: '@playwright/test', cypress: 'cypress', ava: 'ava', tap: 'tap', c8: 'c8', nyc: 'nyc', 'cross-env': 'cross-env', rimraf: 'rimraf', 'npm-run-all': 'npm-run-all', husky: 'husky', 'lint-staged': 'lint-staged', parcel: 'parcel', astro: 'astro', nuxt: 'nuxt', svelte: 'svelte-kit' };

const LANGUAGE_NAMES: Record<string, string> = {
  typescript: 'TypeScript', javascript: 'JavaScript', python: 'Python', sql: 'SQL', html: 'HTML', css: 'CSS', scss: 'Sass/SCSS',
  shell: 'Shell', bash: 'Shell', go: 'Go', rust: 'Rust', java: 'Java', kotlin: 'Kotlin', ruby: 'Ruby', php: 'PHP', csharp: 'C#',
  c: 'C', cpp: 'C++', swift: 'Swift', r: 'R', scala: 'Scala', vue: 'Vue SFC', svelte: 'Svelte', tsx: 'TypeScript (TSX)', jsx: 'JavaScript (JSX)',
  graphql: 'GraphQL', prisma: 'Prisma schema', jupyter: 'Jupyter notebook', notebook: 'Jupyter notebook',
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

// explicit reasoning cues only: generic adjectives (fast, easy, simple) and contrasts (instead of, rather than)
// also describe behaviour ("a JSON 404 instead of Express's default page"), which is not a reason for choosing a technology
const RATIONALE_RE = /\b(because|so that|so we|chosen|chose|choose|why we|in order to|to keep|lightweight|zero[- ]config|no (separate )?server|embedded|for (simplicity|speed|portability))\b/i;
/**
 * Stricter cues for code comments and docstrings: comments mention technologies constantly ("fast
 * path for SQLite reads"), so only explicit reasoning counts there.
 */
const SOURCE_RATIONALE_RE = /\b(because|since it|so that|so we|chosen|chose|choose|we use|we picked|in order to|keeps?|avoids?|enough|trade-?offs?|lightweight|zero[- ]config|no (separate )?server|embedded|simpler|cheaper|for (simplicity|speed|portability))\b/i;
/** a sentence that continues the previous one ("That keeps the code simple ...") */
const CONTINUATION_RE = /^(that|this|it|which|so|because|since|doing so|using it)\b/i;
const ABBREVIATIONS = /\b(e\.g|i\.e|etc|vs|cf)\.$/i;

interface Acc {
  inst: TechnologyInstance;
  usageCount: number;
  usageFiles: Set<string>;
  builtin: boolean;
  viaScripts: string[];
  /** used only from test files */
  testOnlyUse: boolean;
  declaredManifests: Set<string>;
  catalog: boolean;
  /** declared package names (for matching documentation) */
  packageNames: Set<string>;
  /** directory of the in-repository workspace package the imports resolve to */
  workspaceDir: string | null;
  /** declared by a package/CI manifest (not only as a container image) */
  codeManifest: boolean;
}

interface CommentSentence {
  text: string;
  line: number;
  endLine: number;
}

/**
 * Sentences of comment blocks and docstrings in product source files (JS/TS block and line
 * comments, Python docstrings and # comments). Blank comment lines end a paragraph.
 */
function commentSentences(ctx: BuildContext): { path: string; paragraphs: CommentSentence[][] }[] {
  const out: { path: string; paragraphs: CommentSentence[][] }[] = [];
  for (const f of ctx.files.values()) {
    if (f.inv.fileClass !== 'source' || !f.inv.mappedNodeId || f.inv.auxiliary || !f.content) continue;
    if (ctx.nodes.get(f.inv.mappedNodeId)?.kind === 'test-suite') continue;
    const lines = f.content.split(/\r?\n/);
    const hashComments = ['python', 'shell', 'ruby', 'r', 'perl'].includes(f.inv.language ?? '');
    const paragraphs: CommentSentence[][] = [];
    let para: { text: string; line: number }[] = [];
    const flush = () => {
      if (para.length) paragraphs.push(splitSentences(para));
      para = [];
    };
    let mode: 'none' | 'block' | 'triple' = 'none';
    let triple = '';
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trim();
      let text: string | null = null;
      if (mode === 'block') {
        const end = raw.includes('*/');
        text = raw.replace(/\*\/.*$/, '').replace(/^\*+\s?/, '');
        if (end) mode = 'none';
      } else if (mode === 'triple') {
        const end = raw.includes(triple);
        text = raw.slice(0, end ? raw.indexOf(triple) : undefined);
        if (end) mode = 'none';
      } else if (!hashComments && raw.startsWith('/*')) {
        const end = raw.indexOf('*/', 2);
        text = raw.replace(/^\/\*+\s?/, '').replace(/\*\/.*$/, '');
        if (end < 0) mode = 'block';
      } else if (!hashComments && raw.startsWith('//')) text = raw.replace(/^\/\/+\s?/, '');
      else if (hashComments && raw.startsWith('#') && !raw.startsWith('#!')) text = raw.replace(/^#+\s?/, '');
      else if (/^[rRbBuU]?("""|''')/.test(raw)) {
        triple = raw.includes('"""') ? '"""' : "'''";
        const body = raw.slice(raw.indexOf(triple) + 3);
        const end = body.indexOf(triple);
        text = end >= 0 ? body.slice(0, end) : body;
        if (end < 0) mode = 'triple';
      } else {
        flush();
        continue;
      }
      if (!text.trim() || /^@\w+/.test(text.trim())) {
        flush(); // blank comment line or JSDoc tag: paragraph boundary
        if (mode === 'none') flush();
        continue;
      }
      para.push({ text: text.trim(), line: i + 1 });
      if (mode === 'none' && !raw.startsWith('//') && !raw.startsWith('#')) flush();
    }
    flush();
    if (paragraphs.length) out.push({ path: f.inv.path, paragraphs });
  }
  return out;
}

function splitSentences(lines: { text: string; line: number }[]): CommentSentence[] {
  const out: CommentSentence[] = [];
  let cur = '';
  let start = lines[0]?.line ?? 1;
  let end = start;
  for (const l of lines) {
    for (const word of l.text.split(/\s+/)) {
      if (!cur) start = l.line;
      cur = cur ? `${cur} ${word}` : word;
      end = l.line;
      if (/[.!?]["')\]]?$/.test(word) && !ABBREVIATIONS.test(word)) {
        out.push({ text: cur, line: start, endLine: end });
        cur = '';
      }
    }
  }
  if (cur) out.push({ text: cur, line: start, endLine: end });
  return out;
}

/**
 * First comment/docstring passage that names the technology and states a reason: either one
 * sentence with both, or a sentence naming it followed by a continuation sentence with the reason.
 */
function sourceRationale(
  files: { path: string; paragraphs: CommentSentence[][] }[],
  mentions: (text: string) => boolean,
): { path: string; text: string; line: number; endLine: number } | null {
  for (const f of files) {
    for (const para of f.paragraphs) {
      for (let i = 0; i < para.length; i++) {
        const s = para[i];
        if (!mentions(s.text)) continue;
        if (SOURCE_RATIONALE_RE.test(s.text)) return { path: f.path, text: s.text, line: s.line, endLine: s.endLine };
        const next = para[i + 1];
        if (next && CONTINUATION_RE.test(next.text) && SOURCE_RATIONALE_RE.test(next.text)) {
          return { path: f.path, text: `${s.text} ${next.text}`, line: s.line, endLine: next.endLine };
        }
      }
    }
  }
  return null;
}

/**
 * The technology is what the sentence is about: named within its first words ("better-sqlite3 is
 * synchronous ...") or as the object of a choice ("we use Redis", "built on FastAPI"). A passing
 * mention ("... a JSON 404 instead of Express's default page") is not a rationale for it.
 */
function subjectOf(text: string, re: RegExp): boolean {
  const head = text.split(/\s+/).slice(0, 6).join(' ');
  if (re.test(head)) return true;
  const m = /\b(use[sd]?|using|chose|choose|chosen|picked|rel(y|ies) on|built (on|with)|based on)\s+(the\s+)?(\S+(\s+\S+)?)/i.exec(text);
  return !!m && re.test(` ${m[5]} `);
}

function nameRegex(name: string): RegExp {
  return new RegExp(`(^|[^\\w@/-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w-]|$)`, 'i');
}

export function buildTechnologies(ctx: BuildContext, scan: DeploymentScan): TechnologyInstance[] {
  const acc = new Map<string, Acc>();
  const declaredIndex = new Map<string, string>(); // "<eco>:<normalized package>" -> tech id

  const safe = <T>(fn: () => T, key: string): T | null => {
    try {
      return fn();
    } catch (err) {
      if (ctx.once(`catalog-${key}`)) {
        ctx.issue('info', 'catalog-unavailable', `Technology catalog lookup unavailable (${(err as Error).message}); technologies are listed by package name only.`);
      }
      return null;
    }
  };
  const lookupPkg = (eco: 'npm' | 'pypi' | 'other', name: string) => safe(() => lookupPackage(eco, name), 'package');
  const lookupLang = (lang: string) => safe(() => lookupLanguage(lang), 'language');

  const get = (id: string, name: string, category: TechCategory, entry: CatalogEntry | null): Acc => {
    let a = acc.get(id);
    if (!a) {
      a = {
        inst: {
          id,
          name: entry?.name ?? name,
          category: entry?.category ?? category,
          version: null,
          declared: false,
          used: false,
          scope: 'unknown',
          declaredIn: [],
          usageSites: [],
          nodeIds: [],
          conceptIds: [...(entry?.conceptIds ?? [])],
          notes: [],
        },
        usageCount: 0,
        usageFiles: new Set(),
        builtin: false,
        viaScripts: [],
        testOnlyUse: true,
        declaredManifests: new Set(),
        catalog: Boolean(entry),
        packageNames: new Set(),
        workspaceDir: null,
        codeManifest: false,
      };
      acc.set(id, a);
    } else if (entry && !a.catalog) {
      a.inst.name = entry.name;
      a.inst.category = entry.category;
      for (const c of entry.conceptIds) pushUnique(a.inst.conceptIds, c);
      a.catalog = true;
    }
    return a;
  };
  const mergeScope = (a: Acc, s: DependencyScope) => {
    if (SCOPE_RANK[s] > SCOPE_RANK[a.inst.scope]) a.inst.scope = s;
  };
  const addNodes = (a: Acc, path: string) => {
    for (const id of [`file:${path}`, ctx.componentOfFile.get(path), ctx.unitOfFile.get(path)]) {
      if (id && ctx.nodes.has(id)) pushUnique(a.inst.nodeIds, id);
    }
  };

  // 1. declared dependencies
  for (const m of ctx.src.manifests) {
    // A CI workflow step `uses: actions/checkout@v4` IS the usage of that action (configuration only,
    // runs are not observed). Container images (FROM / image:) stay declared configuration: they are
    // not referenced from application code, and the note says so instead of "never imported".
    const ciUse = m.ecosystem === 'ci';
    const image = m.ecosystem === 'docker' || m.ecosystem === 'compose';
    for (const d of m.dependencies) {
      const eco = d.ecosystem;
      const norm = eco === 'pypi' ? normalizePyName(d.name) : d.name;
      const entry = lookupPkg(eco, d.name);
      const id = declaredIndex.get(`${eco}:${norm}`) ?? entry?.id ?? `tech:${slug(d.name)}`;
      declaredIndex.set(`${eco}:${norm}`, id);
      const a = get(id, d.name, ciUse ? 'tool' : image ? 'infrastructure' : 'library', entry);
      a.inst.declared = true;
      a.packageNames.add(d.name);
      if (!a.inst.version && d.versionSpec) a.inst.version = d.versionSpec;
      mergeScope(a, d.scope);
      a.declaredManifests.add(basename(d.manifestPath || m.path));
      if (!image) a.codeManifest = true;
      const ref = ctx.ref(d.manifestPath || m.path, d.line ?? undefined, undefined, { configKey: depKey(m.ecosystem, d.scope, d.name) });
      a.inst.declaredIn.push(ref);
      if (ciUse) {
        a.inst.used = true;
        if (a.inst.usageSites.length < MAX_USAGE_SITES) a.inst.usageSites.push(ref);
        addNodes(a, d.manifestPath || m.path);
        pushUnique(a.inst.notes, `CI action used by a workflow step (\`uses:\`) in ${basename(d.manifestPath || m.path)}; configuration only, runs were not observed.`);
      }
    }
  }

  // 2. imports in analyzed source
  for (const p of ctx.parsedFiles()) {
    const lang = ctx.files.get(p.path)?.inv.language ?? p.language;
    const eco: 'npm' | 'pypi' | 'other' = /python/.test(lang ?? '') ? 'pypi' : /(typescript|javascript|tsx|jsx|vue|svelte)/.test(lang ?? '') ? 'npm' : 'other';
    const isTest = ctx.files.get(p.path)?.inv.fileClass === 'test' || ctx.nodes.get(ctx.componentOfFile.get(p.path) ?? '')?.kind === 'test-suite';
    for (const imp of p.imports) {
      if (!imp.isExternal && imp.resolvedPath && eco !== 'other' && /^[@\w]/.test(imp.specifier) && !imp.specifier.startsWith('@/')) {
        // a declared dependency that resolves to source in this repository (npm workspace package,
        // local Python package): it is used, from the in-repository source
        const pkg = eco === 'npm' ? npmPackageName(imp.specifier) : imp.specifier.split('.')[0];
        const id = declaredIndex.get(eco === 'npm' ? `npm:${pkg}` : `pypi:${normalizePyName(pkg)}`);
        const a = id ? acc.get(id) : undefined;
        if (a) {
          a.inst.used = true;
          if (!isTest) a.testOnlyUse = false;
          a.usageCount++;
          a.usageFiles.add(p.path);
          if (a.inst.usageSites.length < MAX_USAGE_SITES) a.inst.usageSites.push(ctx.ref(p.path, imp.line));
          addNodes(a, p.path);
          const unit = ctx.unitOfFile.get(imp.resolvedPath);
          a.workspaceDir ??= unit && unit !== 'unit:.' ? unit.slice('unit:'.length) : dirname(imp.resolvedPath) || '.';
        }
        continue;
      }
      if (!imp.isExternal || !imp.packageName) continue;
      // parsers may tag standard-library modules as "python:<module>"
      const raw = imp.packageName.replace(/^python:/, '');
      const pkg = eco === 'npm' ? npmPackageName(raw) : raw.split('.')[0];
      const builtin = imp.packageName.startsWith('python:') || (eco === 'npm' ? isNodeBuiltin(pkg) : eco === 'pypi' ? isPythonStdlib(pkg) : false);
      const entry = lookupPkg(eco, pkg);
      if (builtin && !entry) continue; // standard library: not a tracked technology
      let declaredId: string | undefined;
      if (eco === 'pypi') {
        declaredId = declaredIndex.get(`pypi:${normalizePyName(pkg)}`);
        for (const dist of PY_IMPORT_TO_DIST[pkg.toLowerCase()] ?? []) declaredId ??= declaredIndex.get(`pypi:${normalizePyName(dist)}`);
      } else if (eco === 'npm') {
        declaredId = declaredIndex.get(`npm:${pkg}`);
      }
      const id = declaredId ?? entry?.id ?? `tech:${slug(pkg)}`;
      const a = get(id, pkg, 'library', entry);
      a.inst.used = true;
      if (builtin) a.builtin = true;
      if (!isTest) a.testOnlyUse = false;
      a.usageCount++;
      a.usageFiles.add(p.path);
      if (a.inst.usageSites.length < MAX_USAGE_SITES) a.inst.usageSites.push(ctx.ref(p.path, imp.line));
      addNodes(a, p.path);
    }
  }

  // 3. tools used via npm scripts (declared, never imported)
  for (const m of ctx.src.manifests.filter((x) => x.ecosystem === 'npm')) {
    for (const s of m.scripts) {
      const words = s.command.split(/[\s;&|()]+/).filter(Boolean);
      for (const w of words) {
        const pkg = BIN_ALIASES[w] ?? w;
        const id = declaredIndex.get(`npm:${pkg}`);
        const a = id ? acc.get(id) : undefined;
        if (!a || a.viaScripts.includes(s.name)) continue;
        a.viaScripts.push(s.name);
        a.inst.usageSites.push(ctx.ref(m.path, s.line ?? undefined, undefined, { configKey: `scripts.${s.name}` }));
      }
    }
  }

  // 4. languages of analyzed code
  const langFiles = new Map<string, string[]>();
  for (const f of ctx.eligibleFiles()) {
    const lang = f.inv.language;
    if (!lang || !['source', 'test', 'notebook', 'schema'].includes(f.inv.fileClass)) continue;
    const list = langFiles.get(lang) ?? [];
    list.push(f.inv.path);
    langFiles.set(lang, list);
  }
  for (const [lang, files] of langFiles) {
    const entry = lookupLang(lang);
    const id = entry?.id ?? `tech:${slug(lang)}`;
    const a = get(id, LANGUAGE_NAMES[lang] ?? lang, 'language', entry);
    a.inst.used = true;
    a.builtin = true;
    const nonTest = files.filter((p) => ctx.files.get(p)?.inv.fileClass !== 'test');
    mergeScope(a, nonTest.length ? 'runtime' : 'test');
    a.testOnlyUse = nonTest.length === 0;
    a.usageCount += files.length;
    for (const p of files) {
      a.usageFiles.add(p);
      if (a.inst.usageSites.length < 20) a.inst.usageSites.push(ctx.fileRef(p));
      const u = ctx.unitOfFile.get(p);
      if (u && ctx.nodes.has(u)) pushUnique(a.inst.nodeIds, u);
    }
    pushUnique(a.inst.notes, `${plural(files.length, 'file')} in the snapshot.`);
  }

  // 5. infrastructure configuration
  const infra = (key: string, name: string, refs: SourceRef[], category: TechCategory = 'infrastructure') => {
    if (refs.length === 0) return;
    const entry = lookupLang(key);
    const a = get(entry?.id ?? `tech:${slug(key)}`, name, category, entry);
    a.inst.declared = true;
    a.inst.used = true;
    a.builtin = true;
    mergeScope(a, 'build');
    a.inst.declaredIn.push(...refs.slice(0, 10));
    pushUnique(a.inst.notes, 'Configuration only; deployment was not observed.');
    pushUnique(a.inst.nodeIds, 'comp:#deployment');
  };
  infra('docker', 'Docker', scan.dockerfiles.map((d) => ctx.ref(d.path, d.baseLine ?? undefined)));
  infra('docker-compose', 'Docker Compose', scan.composeFiles.map((p) => ctx.fileRef(p)));
  infra('github-actions', 'GitHub Actions', scan.ciFiles.filter((p) => p.startsWith('.github/')).map((p) => ctx.fileRef(p)), 'tool');
  infra('gitlab-ci', 'GitLab CI', scan.ciFiles.filter((p) => basename(p) === '.gitlab-ci.yml').map((p) => ctx.fileRef(p)), 'tool');
  infra('procfile', 'Procfile process model', scan.procfile.slice(0, 1).map((p) => ctx.ref(p.path, p.line)));
  infra('terraform', 'Terraform', scan.otherFiles.filter((p) => /\.tf$/.test(p)).map((p) => ctx.fileRef(p)));
  infra('kubernetes', 'Kubernetes', scan.otherFiles.filter((p) => /(^|\/)(k8s|kubernetes|helm|charts)\//i.test(p)).map((p) => ctx.fileRef(p)));
  const makefiles = ctx.eligibleFiles().filter((f) => basename(f.inv.path) === 'Makefile').map((f) => ctx.fileRef(f.inv.path));
  infra('make', 'Make', makefiles, 'build');

  // 6. Compose images and detected stores as database / broker technologies
  for (const s of scan.compose) {
    const r = s.image ? resourceForImage(s.image) : null;
    const t = r ? STORE_TECH[r.id] : undefined;
    if (!t) continue;
    const a = get(t.id, t.name, r!.kind === 'queue' ? 'infrastructure' : 'database', lookupPkg('other', t.name.toLowerCase()));
    a.inst.declared = true;
    a.builtin = true;
    if (!a.inst.version && s.image?.includes(':')) a.inst.version = s.image.split(':').pop() ?? null;
    a.inst.declaredIn.push(ctx.ref(s.path, s.line ?? undefined, undefined, { configKey: `services.${s.name}.image` }));
    pushUnique(a.inst.notes, `Declared as Compose service '${s.name}' (configuration only).`);
  }
  for (const [storeId, t] of Object.entries(STORE_TECH)) {
    const node = ctx.nodes.get(storeId);
    if (!node) continue;
    const codeRefs = node.evidence.refs.filter((r) => r.kind === 'code');
    const fresh = !acc.has(t.id);
    const a = get(t.id, t.name, node.kind === 'queue' ? 'infrastructure' : 'database', null);
    if (fresh) a.builtin = true; // a datastore engine, not a package: no declared/imported notes
    pushUnique(a.inst.nodeIds, storeId);
    if (codeRefs.length > 0) {
      a.inst.used = true;
      a.testOnlyUse = false;
      for (const r of codeRefs) if (a.inst.usageSites.length < MAX_USAGE_SITES) a.inst.usageSites.push(r);
      pushUnique(a.inst.notes, `Accessed from code (${node.name}).`);
    } else if (a.inst.declared) {
      pushUnique(a.inst.notes, `No data-access code for ${t.name} was found in analyzed source.`);
    }
  }

  // 7. documented rationale: README/docs sentences that explain a choice, else a comment or
  //    docstring in the project's own source that names the technology and gives a reason
  //    ("better-sqlite3 is synchronous ... That keeps the code simple and is fast enough ...")
  const lines = docLines(ctx);
  let comments: ReturnType<typeof commentSentences> | null = null;
  for (const a of acc.values()) {
    const names = [a.inst.name, ...a.packageNames].filter((n) => n.length >= 3);
    if (names.length === 0) continue;
    const res = [...new Set(names)].map(nameRegex);
    const mentions = (text: string) => res.some((re) => re.test(text));
    const hit = lines.find((l) => mentions(l.text) && RATIONALE_RE.test(l.text));
    if (hit) {
      a.inst.documentedRationale = { text: truncate(hit.text.replace(/^[#>*\-\s]+/, ''), 240), ref: ctx.ref(hit.path, hit.line, undefined, { kind: 'doc' }) };
      continue;
    }
    if (a.inst.category === 'language' || !a.inst.used) continue;
    comments ??= commentSentences(ctx);
    const found = sourceRationale(comments, (text) => res.some((re) => subjectOf(text, re)));
    if (found) a.inst.documentedRationale = { text: truncate(found.text, 240), ref: ctx.ref(found.path, found.line, found.endLine) };
  }

  // 8. notes and node.technologies
  const out: TechnologyInstance[] = [];
  for (const a of acc.values()) {
    const t = a.inst;
    if (a.workspaceDir) {
      pushUnique(t.notes, `Internal workspace package: imports resolve to source in ${a.workspaceDir}/ of this repository (not installed from a registry).`);
    }
    if (a.viaScripts.length > 0 && !t.used) {
      t.used = true;
      t.notes.push(`Used as a command in script(s) ${a.viaScripts.map((s) => `"${s}"`).join(', ')}; not imported in source.`);
    }
    if (!a.builtin) {
      if (t.declared && !t.used) {
        t.notes.push(
          t.name.startsWith('@types/')
            ? 'Type declarations package: consumed by the TypeScript compiler, never imported directly.'
            : !a.codeManifest
              ? `Container image declared in ${[...a.declaredManifests].join(', ')} (configuration only; not referenced from application code).`
              : `Declared in ${[...a.declaredManifests].join(', ') || 'a manifest'} but never imported in analyzed source.`,
        );
      }
      if (t.used && !t.declared && a.usageCount > 0) t.notes.push('Imported but not declared in a manifest.');
    } else if (t.used && a.usageCount > 0 && !t.declared && t.category !== 'language') {
      const lang = [...a.usageFiles].some((p) => /\.py$/.test(p)) ? 'Python standard library' : 'Node.js built-in modules';
      pushUnique(t.notes, `Part of the ${lang}; no manifest declaration needed.`);
    }
    if (t.used && !t.declared && t.scope === 'unknown') t.scope = a.testOnlyUse ? 'test' : 'runtime';
    if (a.usageCount > t.usageSites.length && t.category !== 'language') t.notes.push(`Imported in ${plural(a.usageFiles.size, 'file')}; first ${t.usageSites.length} usage sites listed.`);
    t.declaredIn = dedupeRefs(t.declaredIn, 50);
    t.usageSites = dedupeRefs(t.usageSites, MAX_USAGE_SITES);
    for (const n of t.nodeIds) {
      const node = ctx.nodes.get(n);
      if (node) pushUnique(node.technologies, t.id);
    }
    out.push(t);
  }
  out.sort((x, y) => CATEGORY_ORDER.indexOf(x.category) - CATEGORY_ORDER.indexOf(y.category) || Number(y.used) - Number(x.used) || x.name.localeCompare(y.name));
  return out;
}

function depKey(eco: string, scope: DependencyScope, name: string): string {
  if (eco === 'npm') {
    const section = scope === 'dev' || scope === 'build' || scope === 'test' ? 'devDependencies' : 'dependencies';
    return `${section}.${name}`;
  }
  return `dependencies.${name}`;
}
