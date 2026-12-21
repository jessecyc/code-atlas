/**
 * Dependency / package manifests -> ManifestInfo (+ a small ParsedFile so the
 * manifest counts as analyzed). Scripts are recorded as text only; nothing is run.
 *
 * Supported: package.json, requirements*.txt (and requirements/*.txt), pyproject.toml
 * (PEP 621, Poetry, PDM, PEP 735 groups), Pipfile, setup.py (regex, no execution),
 * setup.cfg, environment.yml (conda), go.mod, Cargo.toml, Makefile.
 */
import type { ManifestDependency, ManifestInfo, ParsedFile } from '@codeatlas/shared';
import { parse as parseToml } from 'smol-toml';
import { parse as parseYaml } from 'yaml';
import { LineIndex, PARSER, basename, collapse, dirname, emptyParsed, joinPath } from './common.js';
import { probeJsFile, resolvePythonModule, type ResolverContext } from './resolve.js';

export type ManifestKind = 'package.json' | 'requirements' | 'pyproject' | 'pipfile' | 'setup.py' | 'setup.cfg' | 'conda' | 'go.mod' | 'cargo' | 'makefile';

export function manifestKind(path: string): ManifestKind | null {
  const b = basename(path);
  const lower = b.toLowerCase();
  if (b === 'package.json') return 'package.json';
  if (/^requirements.*\.(txt|in)$/i.test(b) || (/(^|\/)requirements\/[^/]+\.(txt|in)$/i.test(path))) return 'requirements';
  if (lower === 'pyproject.toml') return 'pyproject';
  if (b === 'Pipfile') return 'pipfile';
  if (lower === 'setup.py') return 'setup.py';
  if (lower === 'setup.cfg') return 'setup.cfg';
  if (/^(environment|conda)(\.[\w-]+)?\.ya?ml$/i.test(b)) return 'conda';
  if (b === 'go.mod') return 'go.mod';
  if (b === 'Cargo.toml') return 'cargo';
  if (b === 'Makefile' || b === 'makefile' || b === 'GNUmakefile') return 'makefile';
  return null;
}

export interface ManifestResult {
  manifest: ManifestInfo;
  /** null for setup.py (the Python parser emits its ParsedFile) */
  parsed: ParsedFile | null;
}

class Lines {
  private idx: LineIndex;
  constructor(private text: string) {
    this.idx = new LineIndex(text);
  }
  /** line of the first occurrence of `needle` at or after `from` (character offset) */
  find(needle: string, from = 0): number | null {
    const i = this.text.indexOf(needle, from);
    return i < 0 ? null : this.idx.line(i);
  }
  offsetOf(needle: string, from = 0): number {
    return this.text.indexOf(needle, from);
  }
  /** line of a key inside a named section/table: searches after the section header */
  inSection(section: string, key: string, quoted = true): number | null {
    const s = this.text.indexOf(section);
    const start = s < 0 ? 0 : s;
    const k = quoted ? `"${key}"` : key;
    const i = this.text.indexOf(k, start);
    return i < 0 ? null : this.idx.line(i);
  }
}

function emptyManifest(path: string, ecosystem: ManifestInfo['ecosystem']): ManifestInfo {
  return { path, ecosystem, name: null, description: null, dependencies: [], scripts: [], entryFiles: [], workspaces: [] };
}

function manifestParsed(m: ManifestInfo, language: string, error: string | null = null): ParsedFile {
  const pf = emptyParsed(m.path, language, PARSER.manifest);
  pf.parseError = error;
  pf.moduleDoc = m.description;
  pf.extra = { manifest: { ecosystem: m.ecosystem, name: m.name, dependencies: m.dependencies.length, scripts: m.scripts.length, entryFiles: m.entryFiles } };
  return pf;
}

/** PEP 508 requirement -> name + version spec (markers dropped). */
export function parsePep508(req: string): { name: string; spec: string | null } | null {
  const s = req.split(';')[0].trim();
  const at = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(\[[^\]]*\])?\s*@\s*(\S+)/.exec(s);
  if (at) return { name: at[1], spec: `@ ${at[3]}` };
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(\[[^\]]*\])?\s*(.*)$/.exec(s);
  if (!m) return null;
  const spec = m[3].trim().replace(/^\(|\)$/g, '');
  return { name: m[1], spec: spec || null };
}

function scopeFromName(name: string): ManifestDependency['scope'] {
  const n = name.toLowerCase();
  if (/test|qa|check/.test(n)) return 'test';
  if (/dev|lint|doc|format|type|style/.test(n)) return 'dev';
  if (/build|dist|packag/.test(n)) return 'build';
  return 'runtime';
}

// ---------------------------------------------------------------------------
// package.json
// ---------------------------------------------------------------------------

const SCRIPT_FILE_RE = /\b(?:node|nodemon|tsx|ts-node(?:-dev)?|bun(?:\s+run)?|deno\s+run|python3?|electron|esno|vite-node)\s+(?:--?[\w-]+(?:[= ][^\s-][^\s]*)?\s+)*["']?([\w@./-]+\.(?:[cm]?[jt]sx?|py))\b/g;

function resolveEntry(ctx: ResolverContext, dir: string, rel: string): string | null {
  const p = joinPath(dir, rel);
  if (p === null) return null;
  if (ctx.paths.has(p)) return p;
  const viaProbe = probeJsFile(ctx, p);
  if (viaProbe) return viaProbe;
  // built output (dist/lib/build) -> source equivalent
  const src = p.replace(/(^|\/)(dist|lib|build|out)\//, '$1src/');
  if (src !== p) return probeJsFile(ctx, src) ?? probeJsFile(ctx, src.replace(/\.(m|c)?js$/, ''));
  return null;
}

export function parsePackageJson(path: string, text: string, ctx: ResolverContext): ManifestResult {
  const m = emptyManifest(path, 'npm');
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(text) as Record<string, unknown>;
  } catch (e) {
    return { manifest: m, parsed: manifestParsed(m, 'json', `package.json is not valid JSON: ${collapse((e as Error).message, 120)}`) };
  }
  const lines = new Lines(text);
  const dir = dirname(path);
  m.name = typeof pkg.name === 'string' ? pkg.name : null;
  m.description = typeof pkg.description === 'string' ? pkg.description : null;
  const sections: [string, ManifestDependency['scope']][] = [
    ['dependencies', 'runtime'],
    ['devDependencies', 'dev'],
    ['peerDependencies', 'runtime'],
    ['optionalDependencies', 'runtime'],
  ];
  for (const [section, scope] of sections) {
    const deps = pkg[section];
    if (!deps || typeof deps !== 'object') continue;
    const secOffset = lines.offsetOf(`"${section}"`);
    for (const [name, spec] of Object.entries(deps as Record<string, unknown>)) {
      const off = lines.offsetOf(`"${name}"`, Math.max(0, secOffset));
      m.dependencies.push({ name, versionSpec: typeof spec === 'string' ? spec : null, scope, manifestPath: path, line: off < 0 ? null : lines.find(`"${name}"`, Math.max(0, secOffset)), ecosystem: 'npm' });
    }
  }
  const scripts = pkg.scripts;
  const entries = new Set<string>();
  if (scripts && typeof scripts === 'object') {
    const secOffset = Math.max(0, lines.offsetOf('"scripts"'));
    for (const [name, cmd] of Object.entries(scripts as Record<string, unknown>)) {
      if (typeof cmd !== 'string') continue;
      m.scripts.push({ name, command: cmd, line: lines.find(`"${name}"`, secOffset) });
      for (const sm of cmd.matchAll(SCRIPT_FILE_RE)) {
        const e = resolveEntry(ctx, dir, sm[1]);
        if (e) entries.add(e);
      }
    }
  }
  const fields: unknown[] = [pkg.main, pkg.module, pkg.source];
  if (typeof pkg.bin === 'string') fields.push(pkg.bin);
  else if (pkg.bin && typeof pkg.bin === 'object') fields.push(...Object.values(pkg.bin as Record<string, unknown>));
  if (typeof pkg.exports === 'string') fields.push(pkg.exports);
  for (const f of fields) {
    if (typeof f !== 'string') continue;
    const e = resolveEntry(ctx, dir, f);
    if (e) entries.add(e);
  }
  if (!entries.size && typeof pkg.main !== 'string') {
    const idx = resolveEntry(ctx, dir, 'index.js');
    if (idx) entries.add(idx);
  }
  m.entryFiles = [...entries];
  const ws = pkg.workspaces;
  if (Array.isArray(ws)) m.workspaces = ws.filter((x): x is string => typeof x === 'string');
  else if (ws && typeof ws === 'object' && Array.isArray((ws as { packages?: unknown }).packages)) {
    m.workspaces = ((ws as { packages: unknown[] }).packages).filter((x): x is string => typeof x === 'string');
  }
  return { manifest: m, parsed: manifestParsed(m, 'json') };
}

// ---------------------------------------------------------------------------
// Python manifests
// ---------------------------------------------------------------------------

export function parseRequirements(path: string, text: string): ManifestResult {
  const m = emptyManifest(path, 'pypi');
  const scope = scopeFromName(basename(path).replace(/^requirements[-_.]?/i, '').replace(/\.(txt|in)$/i, '') || 'runtime');
  text.split(/\r?\n/).forEach((raw, i) => {
    let t = raw.replace(/\s+#.*$/, '').trim();
    if (!t || t.startsWith('#')) return;
    if (/^-e\s+/.test(t)) {
      const egg = /#egg=([\w.-]+)/.exec(raw);
      if (egg) m.dependencies.push({ name: egg[1], versionSpec: t.replace(/^-e\s+/, ''), scope, manifestPath: path, line: i + 1, ecosystem: 'pypi' });
      return;
    }
    if (t.startsWith('-') || t.startsWith('--')) return; // -r other.txt, --index-url ...
    if (/^(https?|git\+)/.test(t)) {
      const egg = /#egg=([\w.-]+)/.exec(t);
      if (egg) m.dependencies.push({ name: egg[1], versionSpec: t, scope, manifestPath: path, line: i + 1, ecosystem: 'pypi' });
      return;
    }
    t = t.replace(/\s+--hash=\S+/g, '');
    const r = parsePep508(t);
    if (r) m.dependencies.push({ name: r.name, versionSpec: r.spec, scope, manifestPath: path, line: i + 1, ecosystem: 'pypi' });
  });
  return { manifest: m, parsed: manifestParsed(m, 'text') };
}

function tomlLine(lines: Lines, section: string, key: string): number | null {
  return lines.inSection(`[${section}`, `"${key}`, false) ?? lines.inSection(`[${section}`, `${key} =`, false) ?? lines.inSection(`[${section}`, `${key}=`, false) ?? lines.find(`"${key}`) ?? lines.find(`${key} =`);
}

/** line of `key = ...` inside a table; "notes" must not find "notes-evals" */
function tomlKeyLine(text: string, section: string, key: string): number | null {
  const header = text.indexOf(`[${section}]`);
  const at = new RegExp(`^\\s*["']?${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?\\s*=`, 'm').exec(text.slice(Math.max(0, header)));
  return at ? new LineIndex(text).line(Math.max(0, header) + at.index + at[0].search(/\S/)) : null;
}

function addPyDep(m: ManifestInfo, lines: Lines, section: string, req: string, scope: ManifestDependency['scope']): void {
  const r = parsePep508(req);
  if (!r) return;
  m.dependencies.push({ name: r.name, versionSpec: r.spec, scope, manifestPath: m.path, line: tomlLine(lines, section, r.name), ecosystem: 'pypi' });
}

function poetrySpec(v: unknown): string | null {
  if (typeof v === 'string') return v === '*' ? null : v;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.version === 'string') return o.version;
    if (typeof o.git === 'string') return `git ${o.git}`;
    if (typeof o.path === 'string') return `path ${o.path}`;
  }
  return null;
}

/** "package.module:function" -> the project file and function it runs */
function pythonTarget(ctx: ResolverContext, path: string, target: string): { targetPath: string | null; targetSymbolId: string | null } {
  const [mod, fn] = target.split(':').map((x) => x.trim().split(/\s/)[0]);
  const targetPath = mod ? resolvePythonModule(ctx, path, mod, 0).resolvedPath : null;
  return { targetPath, targetSymbolId: targetPath && fn ? `sym:${targetPath}#${fn}` : null };
}

export function parsePyproject(path: string, text: string, ctx: ResolverContext): ManifestResult {
  const m = emptyManifest(path, 'pypi');
  let doc: Record<string, unknown>;
  try {
    doc = parseToml(text) as Record<string, unknown>;
  } catch (e) {
    return { manifest: m, parsed: manifestParsed(m, 'toml', `pyproject.toml could not be parsed: ${collapse((e as Error).message, 120)}`) };
  }
  const lines = new Lines(text);
  const project = (doc.project ?? {}) as Record<string, unknown>;
  const tool = (doc.tool ?? {}) as Record<string, unknown>;
  const poetry = (tool.poetry ?? {}) as Record<string, unknown>;
  m.name = (typeof project.name === 'string' ? project.name : typeof poetry.name === 'string' ? poetry.name : null) ?? null;
  m.description = (typeof project.description === 'string' ? project.description : typeof poetry.description === 'string' ? poetry.description : null) ?? null;
  if (Array.isArray(project.dependencies)) for (const d of project.dependencies) if (typeof d === 'string') addPyDep(m, lines, 'project', d, 'runtime');
  const opt = project['optional-dependencies'];
  if (opt && typeof opt === 'object') {
    for (const [group, list] of Object.entries(opt as Record<string, unknown>)) {
      if (Array.isArray(list)) for (const d of list) if (typeof d === 'string') addPyDep(m, lines, 'project.optional-dependencies', d, scopeFromName(group));
    }
  }
  const groups = doc['dependency-groups'];
  if (groups && typeof groups === 'object') {
    for (const [group, list] of Object.entries(groups as Record<string, unknown>)) {
      if (Array.isArray(list)) for (const d of list) if (typeof d === 'string') addPyDep(m, lines, 'dependency-groups', d, scopeFromName(group));
    }
  }
  const addPoetry = (deps: unknown, section: string, scope: ManifestDependency['scope']) => {
    if (!deps || typeof deps !== 'object') return;
    for (const [name, spec] of Object.entries(deps as Record<string, unknown>)) {
      if (name.toLowerCase() === 'python') continue;
      m.dependencies.push({ name, versionSpec: poetrySpec(spec), scope, manifestPath: path, line: tomlLine(lines, section, name), ecosystem: 'pypi' });
    }
  };
  addPoetry(poetry.dependencies, 'tool.poetry.dependencies', 'runtime');
  addPoetry(poetry['dev-dependencies'], 'tool.poetry.dev-dependencies', 'dev');
  const pg = poetry.group;
  if (pg && typeof pg === 'object') {
    for (const [g, v] of Object.entries(pg as Record<string, unknown>)) addPoetry((v as Record<string, unknown>)?.dependencies, `tool.poetry.group.${g}`, scopeFromName(g));
  }
  const pdm = (tool.pdm ?? {}) as Record<string, unknown>;
  const pdmDev = pdm['dev-dependencies'];
  if (pdmDev && typeof pdmDev === 'object') {
    for (const [g, list] of Object.entries(pdmDev as Record<string, unknown>)) {
      if (Array.isArray(list)) for (const d of list) if (typeof d === 'string') addPyDep(m, lines, 'tool.pdm', d, scopeFromName(g) === 'runtime' ? 'dev' : scopeFromName(g));
    }
  }
  const bs = (doc['build-system'] ?? {}) as Record<string, unknown>;
  if (Array.isArray(bs.requires)) for (const d of bs.requires) if (typeof d === 'string') addPyDep(m, lines, 'build-system', d, 'build');
  const entries = new Set<string>();
  for (const [section, table] of [['project.scripts', project.scripts], ['project.gui-scripts', project['gui-scripts']], ['tool.poetry.scripts', poetry.scripts]] as const) {
    if (!table || typeof table !== 'object') continue;
    for (const [name, target] of Object.entries(table as Record<string, unknown>)) {
      const cmd = typeof target === 'string' ? target : typeof (target as { callable?: unknown })?.callable === 'string' ? String((target as { callable: string }).callable) : null;
      if (!cmd) continue;
      const runs = pythonTarget(ctx, path, cmd);
      m.scripts.push({ name, command: cmd, line: tomlKeyLine(text, section, name) ?? tomlLine(lines, section, name), ...runs });
      if (runs.targetPath) entries.add(runs.targetPath);
    }
  }
  m.entryFiles = [...entries];
  return { manifest: m, parsed: manifestParsed(m, 'toml') };
}

export function parsePipfile(path: string, text: string): ManifestResult {
  const m = emptyManifest(path, 'pypi');
  let doc: Record<string, unknown>;
  try {
    doc = parseToml(text) as Record<string, unknown>;
  } catch (e) {
    return { manifest: m, parsed: manifestParsed(m, 'toml', `Pipfile could not be parsed: ${collapse((e as Error).message, 120)}`) };
  }
  const lines = new Lines(text);
  for (const [section, scope] of [['packages', 'runtime'], ['dev-packages', 'dev']] as const) {
    const t = doc[section];
    if (!t || typeof t !== 'object') continue;
    for (const [name, spec] of Object.entries(t as Record<string, unknown>)) {
      m.dependencies.push({ name, versionSpec: poetrySpec(spec), scope, manifestPath: path, line: tomlLine(lines, section, name), ecosystem: 'pypi' });
    }
  }
  const scripts = doc.scripts;
  if (scripts && typeof scripts === 'object') {
    for (const [name, cmd] of Object.entries(scripts as Record<string, unknown>)) if (typeof cmd === 'string') m.scripts.push({ name, command: cmd, line: tomlKeyLine(text, 'scripts', name) });
  }
  return { manifest: m, parsed: manifestParsed(m, 'toml') };
}

function quotedStrings(s: string): string[] {
  return [...s.matchAll(/(['"])((?:(?!\1)[^\\]|\\.)*)\1/g)].map((x) => x[2]);
}

/** setup.py read with regexes only (never executed). */
export function parseSetupPy(path: string, text: string, ctx: ResolverContext): ManifestResult {
  const m = emptyManifest(path, 'pypi');
  const idx = new LineIndex(text);
  m.name = /\bname\s*=\s*['"]([^'"]+)['"]/.exec(text)?.[1] ?? null;
  m.description = /\bdescription\s*=\s*['"]([^'"]+)['"]/.exec(text)?.[1] ?? null;
  const listDeps = (re: RegExp, scope: ManifestDependency['scope']) => {
    const mm = re.exec(text);
    if (!mm) return;
    const start = mm.index;
    for (const q of mm[1].matchAll(/(['"])([^'"]+)\1/g)) {
      const r = parsePep508(q[2]);
      if (r) m.dependencies.push({ name: r.name, versionSpec: r.spec, scope, manifestPath: path, line: idx.line(start + mm[0].indexOf(q[0])), ecosystem: 'pypi' });
    }
  };
  listDeps(/install_requires\s*=\s*\[([\s\S]*?)\]/, 'runtime');
  listDeps(/tests_require\s*=\s*\[([\s\S]*?)\]/, 'test');
  listDeps(/setup_requires\s*=\s*\[([\s\S]*?)\]/, 'build');
  const extras = /extras_require\s*=\s*\{([\s\S]*?)\}\s*[,)]/.exec(text);
  if (extras) {
    for (const g of extras[1].matchAll(/['"]([\w.-]+)['"]\s*:\s*\[([^\]]*)\]/g)) {
      for (const q of quotedStrings(g[2])) {
        const r = parsePep508(q);
        if (r) m.dependencies.push({ name: r.name, versionSpec: r.spec, scope: scopeFromName(g[1]), manifestPath: path, line: idx.line(extras.index + extras[0].indexOf(g[0])), ecosystem: 'pypi' });
      }
    }
  }
  const cs = /['"]console_scripts['"]\s*:\s*\[([\s\S]*?)\]/.exec(text);
  const entries = new Set<string>();
  if (cs) {
    for (const q of quotedStrings(cs[1])) {
      const [name, target] = q.split('=').map((x) => x.trim());
      if (!name || !target) continue;
      const runs = pythonTarget(ctx, path, target);
      m.scripts.push({ name, command: target, line: idx.line(cs.index + cs[0].indexOf(q)), ...runs });
      if (runs.targetPath) entries.add(runs.targetPath);
    }
  }
  m.entryFiles = [...entries];
  return { manifest: m, parsed: null };
}

/** Minimal INI reader for setup.cfg (multi-line values supported). */
function readIni(text: string): Map<string, Map<string, { value: string; line: number }>> {
  const out = new Map<string, Map<string, { value: string; line: number }>>();
  let section = '';
  let lastKey: string | null = null;
  text.split(/\r?\n/).forEach((raw, i) => {
    if (/^\s*[#;]/.test(raw)) return;
    const sec = /^\[([^\]]+)\]/.exec(raw);
    if (sec) {
      section = sec[1].trim();
      lastKey = null;
      if (!out.has(section)) out.set(section, new Map());
      return;
    }
    const kv = /^([\w.-]+)\s*[=:]\s*(.*)$/.exec(raw);
    if (kv && !/^\s/.test(raw)) {
      lastKey = kv[1];
      out.get(section)?.set(kv[1], { value: kv[2], line: i + 1 });
      return;
    }
    if (lastKey && /^\s+\S/.test(raw)) {
      const e = out.get(section)?.get(lastKey);
      if (e) e.value += `\n${raw.trim()}`;
    }
  });
  return out;
}

export function parseSetupCfg(path: string, text: string, ctx: ResolverContext): ManifestResult {
  const m = emptyManifest(path, 'pypi');
  const ini = readIni(text);
  m.name = ini.get('metadata')?.get('name')?.value.trim() || null;
  m.description = ini.get('metadata')?.get('description')?.value.trim() || null;
  const lineFor = (section: string, dep: string): number | null => {
    const e = [...(ini.get(section)?.values() ?? [])].find((v) => v.value.includes(dep));
    if (!e) return null;
    const off = e.value.split('\n').findIndex((l) => l.includes(dep));
    return e.line + Math.max(0, off);
  };
  const reqs = ini.get('options')?.get('install_requires')?.value ?? '';
  for (const l of reqs.split('\n')) {
    const r = parsePep508(l.trim());
    if (r) m.dependencies.push({ name: r.name, versionSpec: r.spec, scope: 'runtime', manifestPath: path, line: lineFor('options', r.name), ecosystem: 'pypi' });
  }
  for (const [group, v] of ini.get('options.extras_require') ?? []) {
    for (const l of v.value.split('\n')) {
      const r = parsePep508(l.trim());
      if (r) m.dependencies.push({ name: r.name, versionSpec: r.spec, scope: scopeFromName(group), manifestPath: path, line: lineFor('options.extras_require', r.name), ecosystem: 'pypi' });
    }
  }
  const entries = new Set<string>();
  const cs = ini.get('options.entry_points')?.get('console_scripts');
  if (cs) {
    cs.value.split('\n').forEach((l, k) => {
      const [name, target] = l.split('=').map((x) => x.trim());
      if (!name || !target) return;
      const runs = pythonTarget(ctx, path, target);
      m.scripts.push({ name, command: target, line: cs.line + k, ...runs });
      if (runs.targetPath) entries.add(runs.targetPath);
    });
  }
  m.entryFiles = [...entries];
  return { manifest: m, parsed: manifestParsed(m, 'ini') };
}

export function parseCondaEnv(path: string, text: string): ManifestResult {
  const m = emptyManifest(path, 'pypi');
  let doc: unknown;
  try {
    doc = parseYaml(text);
  } catch (e) {
    return { manifest: m, parsed: manifestParsed(m, 'yaml', `environment file could not be parsed: ${collapse((e as Error).message, 120)}`) };
  }
  const lines = new Lines(text);
  const d = (doc ?? {}) as Record<string, unknown>;
  m.name = typeof d.name === 'string' ? d.name : null;
  const deps = Array.isArray(d.dependencies) ? d.dependencies : [];
  for (const dep of deps) {
    if (typeof dep === 'string') {
      const mm = /^([\w.-]+)(?:\s*([=<>!~].*))?$/.exec(dep.replace(/^[\w-]+::/, '').trim());
      if (mm) m.dependencies.push({ name: mm[1], versionSpec: mm[2]?.trim() ?? null, scope: 'runtime', manifestPath: path, line: lines.find(dep), ecosystem: 'other' });
    } else if (dep && typeof dep === 'object' && Array.isArray((dep as { pip?: unknown }).pip)) {
      for (const p of (dep as { pip: unknown[] }).pip) {
        if (typeof p !== 'string') continue;
        const r = parsePep508(p);
        if (r) m.dependencies.push({ name: r.name, versionSpec: r.spec, scope: 'runtime', manifestPath: path, line: lines.find(p), ecosystem: 'pypi' });
      }
    }
  }
  return { manifest: m, parsed: manifestParsed(m, 'yaml') };
}

// ---------------------------------------------------------------------------
// other ecosystems
// ---------------------------------------------------------------------------

export function parseGoMod(path: string, text: string): ManifestResult {
  const m = emptyManifest(path, 'other');
  m.name = /^module\s+(\S+)/m.exec(text)?.[1] ?? null;
  let inBlock = false;
  text.split(/\r?\n/).forEach((raw, i) => {
    const t = raw.replace(/\/\/.*$/, '').trim();
    if (/^require\s*\($/.test(t)) {
      inBlock = true;
      return;
    }
    if (inBlock && t === ')') {
      inBlock = false;
      return;
    }
    const single = /^require\s+(\S+)\s+(\S+)/.exec(t);
    const inner = inBlock ? /^(\S+)\s+(\S+)/.exec(t) : null;
    const mm = single ?? inner;
    if (mm) m.dependencies.push({ name: mm[1], versionSpec: mm[2], scope: 'runtime', manifestPath: path, line: i + 1, ecosystem: 'other' });
  });
  return { manifest: m, parsed: manifestParsed(m, 'go.mod') };
}

export function parseCargo(path: string, text: string): ManifestResult {
  const m = emptyManifest(path, 'other');
  let doc: Record<string, unknown>;
  try {
    doc = parseToml(text) as Record<string, unknown>;
  } catch (e) {
    return { manifest: m, parsed: manifestParsed(m, 'toml', `Cargo.toml could not be parsed: ${collapse((e as Error).message, 120)}`) };
  }
  const lines = new Lines(text);
  const pkg = (doc.package ?? {}) as Record<string, unknown>;
  m.name = typeof pkg.name === 'string' ? pkg.name : null;
  m.description = typeof pkg.description === 'string' ? pkg.description : null;
  for (const [section, scope] of [['dependencies', 'runtime'], ['dev-dependencies', 'dev'], ['build-dependencies', 'build']] as const) {
    const t = doc[section];
    if (!t || typeof t !== 'object') continue;
    for (const [name, spec] of Object.entries(t as Record<string, unknown>)) {
      m.dependencies.push({ name, versionSpec: poetrySpec(spec), scope, manifestPath: path, line: tomlLine(lines, section, name), ecosystem: 'other' });
    }
  }
  const ws = (doc.workspace ?? {}) as Record<string, unknown>;
  if (Array.isArray(ws.members)) m.workspaces = ws.members.filter((x): x is string => typeof x === 'string');
  return { manifest: m, parsed: manifestParsed(m, 'toml') };
}

export function parseMakefile(path: string, text: string): ManifestResult {
  const m = emptyManifest(path, 'other');
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = /^([A-Za-z0-9][\w.-]*)\s*:(?!=)([^#]*)/.exec(lines[i]);
    if (!t || t[1].startsWith('.')) continue;
    const recipe: string[] = [];
    for (let j = i + 1; j < lines.length && /^\t/.test(lines[j]); j++) recipe.push(lines[j].trim().replace(/^@/, ''));
    m.scripts.push({ name: t[1], command: collapse(recipe.join(' && ') || t[2].trim(), 300), line: i + 1 });
  }
  return { manifest: m, parsed: manifestParsed(m, 'makefile') };
}

export function parseManifest(kind: ManifestKind, path: string, text: string, ctx: ResolverContext): ManifestResult {
  switch (kind) {
    case 'package.json':
      return parsePackageJson(path, text, ctx);
    case 'requirements':
      return parseRequirements(path, text);
    case 'pyproject':
      return parsePyproject(path, text, ctx);
    case 'pipfile':
      return parsePipfile(path, text);
    case 'setup.py':
      return parseSetupPy(path, text, ctx);
    case 'setup.cfg':
      return parseSetupCfg(path, text, ctx);
    case 'conda':
      return parseCondaEnv(path, text);
    case 'go.mod':
      return parseGoMod(path, text);
    case 'cargo':
      return parseCargo(path, text);
    case 'makefile':
      return parseMakefile(path, text);
  }
}
