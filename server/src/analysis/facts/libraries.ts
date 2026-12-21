/** The libraries the project lists, the versions its lock file installs, and how many files use each. */
import type { FactRef, LibraryFact, ManifestDependency } from '@codeatlas/shared';
import { isNodeBuiltin, isPythonStdlib, normalizePyName, PY_IMPORT_TO_DIST } from '../build/stdlib.js';
import { folderOf, groupBy, nameOf, uniqueRefs, type FactsContext } from './context.js';

type Ecosystem = ManifestDependency['ecosystem'];
type Use = { path: string; line: number };

export function buildLibraries(ctx: FactsContext): LibraryFact[] {
  const own = ownPackages(ctx);
  const listed = ctx.manifests.filter((m) => !['docker', 'compose', 'ci'].includes(m.ecosystem) && !ctx.isTest(m.path)).flatMap((m) => m.dependencies.filter((d) => !own.has(d.name)));
  const uses = usesByLibrary(ctx);
  const locks = readLockFiles(ctx);
  return [...groupBy(listed, (d) => keyOf(d.ecosystem, d.name)).values()]
    .map((same): LibraryFact => {
      const first = same.find((d) => d.scope === 'runtime') ?? same[0];
      const used = uses.get(keyOf(first.ecosystem, first.name)) ?? [];
      return {
        name: first.name,
        version: first.versionSpec,
        installed: installedVersion(locks, first),
        onlyForDevelopment: same.every((d) => d.scope === 'dev' || d.scope === 'test' || d.scope === 'build'),
        listedAt: { path: first.manifestPath, line: first.line },
        usedInFiles: new Set(used.map((u) => u.path)).size,
        firstUse: used[0] ? ctx.fileRef(used[0].path, used[0].line) : null,
        ecosystem: first.ecosystem,
      };
    })
    .sort((a, b) => Number(a.onlyForDevelopment) - Number(b.onlyForDevelopment));
}

/** Packages this project is made of: one of its folders can use another by its name, which installs nothing from outside. */
export const ownPackages = (ctx: FactsContext): Set<string> => new Set(ctx.manifests.filter((m) => m.ecosystem === 'npm').flatMap((m) => m.name ?? []));

const keyOf = (ecosystem: Ecosystem, name: string): string => `${ecosystem}:${ecosystem === 'pypi' ? normalizePyName(name) : name}`;

const isPython = (path: string): boolean => /\.(py|ipynb)$/.test(path);

/** several libraries put their modules under one name; these modules come from the one named here */
const SHARED_NAME: Record<string, { from: string; parts: RegExp }> = {
  opentelemetry: { from: 'opentelemetry-api', parts: /^(|trace|metrics|context|baggage|propagate|propagators|_logs)$/ },
};

/**
 * The names a package file can use for an imported module: `import bs4` is beautifulsoup4, and
 * `opentelemetry.sdk.trace` can come from opentelemetry-sdk.
 */
function libraryKeys(path: string, module: string, specifier: string): string[] {
  if (!isPython(path)) return [keyOf('npm', module)];
  const parts = specifier.split('.').slice(0, 5);
  const inside = parts.slice(1).map((_, i) => parts.slice(0, i + 2).join('-'));
  const shared = SHARED_NAME[module]?.parts.test(parts[1] ?? '') ? [SHARED_NAME[module].from] : [];
  return [...(PY_IMPORT_TO_DIST[module.toLowerCase()] ?? [module]), ...shared, ...inside].map((name) => keyOf('pypi', name));
}

/** every import of a library in the project's own files */
function usesByLibrary(ctx: FactsContext): Map<string, Use[]> {
  const out = new Map<string, Use[]>();
  for (const p of ctx.parsed.filter((x) => ctx.isOwn(x.path))) {
    for (const i of p.imports) {
      if (!i.isExternal || !i.packageName) continue;
      for (const key of libraryKeys(p.path, i.packageName, i.specifier)) out.set(key, [...(out.get(key) ?? []), { path: p.path, line: i.line }]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// exact versions
// ---------------------------------------------------------------------------------------------------------------

interface LockFile {
  folder: string;
  ecosystem: Ecosystem;
  versions: Map<string, string>;
}

const LOCK_READERS: Record<string, { ecosystem: Ecosystem; read: (text: string) => Map<string, string> }> = {
  'package-lock.json': { ecosystem: 'npm', read: packageLock },
  'yarn.lock': { ecosystem: 'npm', read: (t) => versionPairs(t, /^"?(@?[^@\s"]+)@[^\n]*:\n\s+version:? "?([^"\s]+)/gm) },
  'pnpm-lock.yaml': { ecosystem: 'npm', read: (t) => versionPairs(t, /^ {2}['"]?\/?(@?[^@\s'"(]+)@(\d[^\s:'"(]*)/gm) },
  'uv.lock': { ecosystem: 'pypi', read: tomlPackages },
  'poetry.lock': { ecosystem: 'pypi', read: tomlPackages },
  'pdm.lock': { ecosystem: 'pypi', read: tomlPackages },
};

export const isLockFile = (path: string): boolean => Object.hasOwn(LOCK_READERS, nameOf(path).toLowerCase()) || /^(bun\.lockb?|pipfile\.lock|npm-shrinkwrap\.json|cargo\.lock|go\.sum|gemfile\.lock|composer\.lock)$/i.test(nameOf(path));

function readLockFiles(ctx: FactsContext): LockFile[] {
  return ctx.paths.flatMap((path) => {
    const name = nameOf(path).toLowerCase();
    const reader = Object.hasOwn(LOCK_READERS, name) ? LOCK_READERS[name] : null;
    const text = reader && ctx.contents.get(path);
    return text ? [{ folder: folderOf(path), ecosystem: reader.ecosystem, versions: reader.read(text.replace(/\r\n/g, '\n')) }] : [];
  });
}

/** from the lock file beside the list, or the nearest one above it */
function installedVersion(locks: LockFile[], d: ManifestDependency): string | null {
  const near = locks.filter((l) => l.ecosystem === d.ecosystem && (l.folder === '' || d.manifestPath.startsWith(`${l.folder}/`))).sort((a, b) => b.folder.length - a.folder.length)[0];
  return near?.versions.get(d.ecosystem === 'pypi' ? normalizePyName(d.name) : d.name) ?? null;
}

/** the first entry of a name wins */
function versionPairs(text: string, entry: RegExp): Map<string, string> {
  return new Map([...text.matchAll(entry)].reverse().map((m) => [m[1], m[2]]));
}

function tomlPackages(text: string): Map<string, string> {
  return new Map([...text.matchAll(/^\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"/gm)].map((m) => [normalizePyName(m[1]), m[2]]));
}

function packageLock(text: string): Map<string, string> {
  const out = new Map<string, string>();
  try {
    const lock = JSON.parse(text) as { packages?: Record<string, { version?: unknown }>; dependencies?: Record<string, { version?: unknown }> };
    for (const [path, p] of Object.entries(lock.packages ?? {})) {
      const name = /^node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(path)?.[1];
      if (name && typeof p.version === 'string') out.set(name, p.version);
    }
    for (const [name, p] of Object.entries(lock.dependencies ?? {})) if (!out.has(name) && typeof p.version === 'string') out.set(name, p.version);
  } catch {
    // an unreadable lock file tells nothing
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// used but not listed
// ---------------------------------------------------------------------------------------------------------------

/** Libraries the app imports although no package file lists them. Only for languages that do have such a file. */
export function unlistedLibraries(ctx: FactsContext, listed: LibraryFact[]): Unlisted[] {
  const known = new Set(listed.map((l) => keyOf(l.ecosystem, l.name)));
  // opentelemetry-api provides `opentelemetry`: a family of libraries that share one name
  const families = new Set(listed.filter((l) => l.ecosystem === 'pypi').map((l) => normalizePyName(l.name).split('-')[0]));
  const ecosystems = new Set(listed.map((l) => l.ecosystem));
  const ownNames = new Set([...ctx.paths.flatMap((p) => p.split('/').map((part) => part.replace(/\.py$/, ''))), ...ctx.manifests.map((m) => m.name)]);
  // what runs notebooks brings these along
  const notebooks = ctx.paths.some((p) => p.endsWith('.ipynb'));
  const found = new Map<string, Use[]>();
  for (const p of ctx.parsed.filter((x) => ctx.isApp(x.path))) {
    if (!ecosystems.has(isPython(p.path) ? 'pypi' : 'npm')) continue;
    for (const i of p.imports) {
      const name = i.isExternal && !i.typeOnly ? i.packageName : null;
      if (!name || ownNames.has(name) || isBuiltIn(name, isPython(p.path)) || (notebooks && /^(IPython|ipykernel)$/.test(name)) || libraryKeys(p.path, name, i.specifier).some((k) => known.has(k))) continue;
      if (isPython(p.path) && families.has(normalizePyName(name))) continue;
      found.set(name, [...(found.get(name) ?? []), { path: p.path, line: i.line }]);
    }
  }
  const needs = neededInLocks(ctx);
  return [...found].map(([name, uses]) => {
    const ecosystem = isPython(uses[0].path) ? 'pypi' : 'npm';
    const names = libraryKeys(uses[0].path, name, name).map((key) => key.slice(ecosystem.length + 1));
    const comesWith = needs.filter((n) => n.ecosystem === ecosystem && names.includes(n.needed)).sort((a, b) => Number(known.has(keyOf(ecosystem, b.by))) - Number(known.has(keyOf(ecosystem, a.by))))[0];
    return { name, refs: uniqueRefs(uses.map((u) => ctx.fileRef(u.path, u.line))), ...(comesWith ? { comesWith: { library: comesWith.by, ref: comesWith.ref } } : {}) };
  });
}

interface Unlisted {
  name: string;
  refs: FactRef[];
  /** the lock file installs it because this library needs it */
  comesWith?: { library: string; ref: FactRef };
}

/** "langgraph needs langchain-core", for every library in uv.lock, poetry.lock and package-lock.json */
interface Need {
  ecosystem: Ecosystem;
  by: string;
  needed: string;
  ref: FactRef;
}

function neededInLocks(ctx: FactsContext): Need[] {
  return ctx.paths.flatMap((path) => {
    const file = nameOf(path).toLowerCase();
    if (!ctx.contents.has(path)) return [];
    if (file === 'package-lock.json') return neededInNpm(ctx, path);
    return file === 'uv.lock' || file === 'poetry.lock' ? neededInToml(ctx, path) : [];
  });
}

/** uv: `{ name = "x" }` under `dependencies = [`; poetry: `x = ">=1"` under [package.dependencies] */
function neededInToml(ctx: FactsContext, path: string): Need[] {
  let by = '';
  let listing = false;
  let own = false;
  return ctx.lines(path).flatMap((text, i) => {
    const heading = /^\[+([^\]]+)\]+/.exec(text)?.[1];
    if (heading === 'package') [by, own] = ['', false];
    if (heading) listing = heading === 'package.dependencies';
    else if (/^dependencies = \[/.test(text)) listing = true;
    else if (/^\]/.test(text)) listing = false;
    by ||= /^name = "([^"]+)"/.exec(text)?.[1] ?? '';
    // the project itself is in the file too
    own ||= /^source = \{ (?:virtual|editable|directory) /.test(text);
    if (!listing || !by || own) return [];
    return [...text.matchAll(/\{ name = "([^"]+)"/g), ...text.matchAll(/^([A-Za-z][\w.-]*) = /g)].filter(([, n]) => n !== 'dependencies').map(([, n]) => ({ ecosystem: 'pypi', by, needed: normalizePyName(n), ref: { path, line: i + 1 } }));
  });
}

function neededInNpm(ctx: FactsContext, path: string): Need[] {
  let by = '';
  let listing = false;
  return ctx.lines(path).flatMap((text, i) => {
    const entry = /^ {4}"([^"]*)": \{/.exec(text)?.[1];
    // "server" is a folder of the project; "node_modules/x" is an installed library
    if (entry !== undefined) [by, listing] = [/^node_modules\/(.+)$/.exec(entry)?.[1].split('node_modules/').at(-1) ?? '', false];
    else if (/^ {6}"\w+": /.test(text)) listing = /^ {6}"(dependencies|peerDependencies)": \{/.test(text);
    const needed = listing && by ? /^ {8}"([^"]+)":/.exec(text)?.[1] : undefined;
    return needed ? [{ ecosystem: 'npm', by, needed, ref: { path, line: i + 1 } }] : [];
  });
}

function isBuiltIn(name: string, python: boolean): boolean {
  // names such as python:json, virtual:pwa or cloudflare:workers come with the tool that runs the code
  if (name.includes(':')) return true;
  return python ? isPythonStdlib(name) || name.startsWith('__') : isNodeBuiltin(name) || name === 'bun';
}
