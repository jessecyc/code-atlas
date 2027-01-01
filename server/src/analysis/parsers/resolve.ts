/**
 * Import resolution against the snapshot path list (never the real filesystem):
 *  - JS/TS: relative specifiers with extension / index / TS-style ".js" -> ".ts" probing,
 *    tsconfig/jsconfig `paths` + `baseUrl` aliases, npm workspace package names,
 *    node builtins ("fs", "node:fs" -> packageName "node:fs").
 *  - Python: absolute and relative module names -> module.py / package/__init__.py
 *    (namespace packages without __init__.py are recognised), tried from the root,
 *    `src/` and the importing file's ancestor directories.
 */
import { builtinModules } from 'node:module';
import ts from 'typescript';
import { ancestorDirs, basename, dirname, joinPath } from './common.js';

export interface AliasRule {
  /** directory of the tsconfig that declared the rule ('' = root) */
  scopeDir: string;
  /** pattern prefix before '*' (or the exact key when no '*') */
  prefix: string;
  suffix: string;
  hasStar: boolean;
  /** target templates relative to snapshot root, '*' substituted */
  targets: string[];
}

export interface WorkspacePackage {
  name: string;
  dir: string;
  entries: string[];
}

export interface ResolverContext {
  paths: Set<string>;
  dirs: Set<string>;
  aliases: AliasRule[];
  baseUrls: { scopeDir: string; baseDir: string }[];
  workspaces: Map<string, WorkspacePackage>;
  /** python module suffix index: "a/b/c.py" -> full paths ending with it */
  pySuffix: Map<string, string[]>;
}

export interface JsResolution {
  resolvedPath: string | null;
  isExternal: boolean;
  packageName: string | null;
}

const NODE_BUILTINS = new Set(builtinModules.map((m) => m.replace(/^node:/, '')));

const JS_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json', '.vue', '.svelte', '.d.ts'];

export function buildResolverContext(allPaths: string[], files: { path: string; content: string }[]): ResolverContext {
  const paths = new Set(allPaths);
  for (const f of files) paths.add(f.path);
  const dirs = new Set<string>(['']);
  const pySuffix = new Map<string, string[]>();
  for (const p of paths) {
    let d = dirname(p);
    while (d && !dirs.has(d)) {
      dirs.add(d);
      d = dirname(d);
    }
    if (p.endsWith('.py')) {
      // index the last three path segments for unique-suffix fallback resolution
      const segs = p.split('/');
      for (let k = 1; k <= Math.min(3, segs.length); k++) {
        const key = segs.slice(segs.length - k).join('/');
        const list = pySuffix.get(key) ?? [];
        list.push(p);
        pySuffix.set(key, list);
      }
    }
  }
  const ctx: ResolverContext = { paths, dirs, aliases: [], baseUrls: [], workspaces: new Map(), pySuffix };
  for (const f of files) {
    const b = basename(f.path);
    if (/^(tsconfig|jsconfig)(\.[\w-]+)?\.json$/.test(b)) readTsConfig(ctx, f.path, f.content);
    else if (b === 'package.json') readWorkspacePackage(ctx, f.path, f.content);
  }
  return ctx;
}

function readTsConfig(ctx: ResolverContext, path: string, content: string): void {
  const parsed = ts.parseConfigFileTextToJson(path, content);
  const co = (parsed.config?.compilerOptions ?? {}) as { baseUrl?: unknown; paths?: unknown };
  const scopeDir = dirname(path);
  const baseDir = typeof co.baseUrl === 'string' ? joinPath(scopeDir, co.baseUrl) : scopeDir;
  if (baseDir === null) return;
  if (typeof co.baseUrl === 'string') ctx.baseUrls.push({ scopeDir, baseDir });
  if (co.paths && typeof co.paths === 'object') {
    for (const [key, val] of Object.entries(co.paths as Record<string, unknown>)) {
      if (!Array.isArray(val)) continue;
      const star = key.indexOf('*');
      const targets = val
        .filter((v): v is string => typeof v === 'string')
        .map((v) => joinPath(baseDir, v))
        .filter((v): v is string => v !== null);
      ctx.aliases.push({
        scopeDir,
        prefix: star >= 0 ? key.slice(0, star) : key,
        suffix: star >= 0 ? key.slice(star + 1) : '',
        hasStar: star >= 0,
        targets,
      });
    }
  }
}

function readWorkspacePackage(ctx: ResolverContext, path: string, content: string): void {
  try {
    const pkg = JSON.parse(content) as Record<string, unknown>;
    if (typeof pkg.name !== 'string' || !pkg.name) return;
    const dir = dirname(path);
    if (!dir) return; // the root package is not imported by name
    const entries: string[] = [];
    for (const field of ['source', 'types', 'typings', 'module', 'main']) {
      const v = pkg[field];
      if (typeof v === 'string') entries.push(v);
    }
    const exp = pkg.exports;
    if (typeof exp === 'string') entries.push(exp);
    else if (exp && typeof exp === 'object') {
      const dot = (exp as Record<string, unknown>)['.'];
      if (typeof dot === 'string') entries.push(dot);
      else if (dot && typeof dot === 'object') {
        for (const v of Object.values(dot as Record<string, unknown>)) if (typeof v === 'string') entries.push(v);
      }
    }
    ctx.workspaces.set(pkg.name, { name: pkg.name, dir, entries });
  } catch {
    /* malformed package.json: reported by the manifest parser */
  }
}

/** Probe a candidate base path with JS/TS extension conventions. */
export function probeJsFile(ctx: ResolverContext, base: string | null): string | null {
  if (base === null) return null;
  const clean = base.replace(/[?#].*$/, '');
  if (ctx.paths.has(clean)) return clean;
  const m = /\.(m|c)?jsx?$/.exec(clean);
  if (m) {
    const stem = clean.slice(0, m.index);
    const mod = m[1] ?? '';
    for (const e of mod ? [`.${mod}ts`] : ['.ts', '.tsx']) if (ctx.paths.has(stem + e)) return stem + e;
  }
  for (const e of JS_EXTS) if (ctx.paths.has(clean + e)) return clean + e;
  for (const e of JS_EXTS) if (ctx.paths.has(`${clean}/index${e}`)) return `${clean}/index${e}`;
  return null;
}

/** addresses that hand out npm packages: `https://esm.sh/@supabase/supabase-js@2`, and the `npm:` and `jsr:` of Deno */
const PACKAGE_ADDRESS = /^(?:npm:\/?|jsr:\/?|https:\/\/(?:esm\.sh\/(?:v\d+\/|stable\/)?|cdn\.skypack\.dev\/|unpkg\.com\/|cdn\.jsdelivr\.net\/npm\/|deno\.land\/x\/))((?:@[^/@]+\/)?[^/@?]+)(?:@[^/?]*)?/;
/** Google's own address for its library: `https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js` */
const FIREBASE_ADDRESS = /^https:\/\/www\.gstatic\.com\/firebasejs\/[^/]+\/firebase-([a-z-]+?)(?:-lite)?\.js$/;

/** The import as it is written with npm: "@supabase/supabase-js" for the address of that package, otherwise unchanged. */
export function packageSpec(spec: string): string {
  const firebase = FIREBASE_ADDRESS.exec(spec);
  if (firebase) return `firebase/${firebase[1]}`;
  const found = PACKAGE_ADDRESS.exec(spec);
  return found ? `${found[1]}${spec.slice(found[0].length).replace(/\?.*$/, '')}` : spec;
}

export function jsPackageName(written: string): string {
  const spec = packageSpec(written);
  if (spec.startsWith('@')) return spec.split('/').slice(0, 2).join('/');
  return spec.split('/')[0];
}

export function isNodeBuiltin(spec: string): boolean {
  if (spec.startsWith('node:')) return true;
  return NODE_BUILTINS.has(spec) || NODE_BUILTINS.has(spec.split('/')[0]);
}

/** Resolve a JS/TS module specifier written in `fromPath`. */
export function resolveJsSpecifier(ctx: ResolverContext, fromPath: string, spec: string): JsResolution {
  const fromDir = dirname(fromPath);
  if (spec.startsWith('./') || spec.startsWith('../') || spec === '.' || spec === '..') {
    return { resolvedPath: probeJsFile(ctx, joinPath(fromDir, spec)), isExternal: false, packageName: null };
  }
  if (spec.startsWith('/')) {
    // root-relative (browser <script src="/app.js">): try next to the file, at the root, and common static dirs
    const p =
      probeJsFile(ctx, joinPath(fromDir, spec)) ??
      probeJsFile(ctx, joinPath(spec)) ??
      probeJsFile(ctx, joinPath('public', spec)) ??
      probeJsFile(ctx, joinPath('static', spec));
    return { resolvedPath: p, isExternal: false, packageName: null };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(spec) || spec.startsWith('//')) {
    return { resolvedPath: null, isExternal: true, packageName: spec.replace(/^(?:[a-z]+:)?\/\//i, '').split('/')[0] };
  }
  if (isNodeBuiltin(spec)) {
    const name = spec.replace(/^node:/, '').split('/')[0];
    return { resolvedPath: null, isExternal: true, packageName: `node:${name}` };
  }
  // tsconfig/jsconfig path aliases (nearest scope first)
  const aliases = [...ctx.aliases].sort((a, b) => b.scopeDir.length - a.scopeDir.length);
  for (const a of aliases) {
    if (a.scopeDir && !(fromPath.startsWith(`${a.scopeDir}/`))) continue;
    let rest: string | null = null;
    if (a.hasStar) {
      if (spec.startsWith(a.prefix) && spec.endsWith(a.suffix) && spec.length >= a.prefix.length + a.suffix.length) {
        rest = spec.slice(a.prefix.length, spec.length - a.suffix.length);
      }
    } else if (spec === a.prefix) rest = '';
    if (rest === null) continue;
    for (const t of a.targets) {
      const p = probeJsFile(ctx, a.hasStar ? t.replace('*', rest) : t);
      if (p) return { resolvedPath: p, isExternal: false, packageName: null };
    }
  }
  // conventional "@/..." and "~/..." aliases even without a tsconfig
  if (spec.startsWith('@/') || spec.startsWith('~/')) {
    const rest = spec.slice(2);
    for (const root of ancestorDirs(fromPath).concat([''])) {
      const p = probeJsFile(ctx, joinPath(root, 'src', rest)) ?? probeJsFile(ctx, joinPath(root, rest));
      if (p) return { resolvedPath: p, isExternal: false, packageName: null };
    }
    return { resolvedPath: null, isExternal: false, packageName: null };
  }
  // npm workspaces / monorepo packages
  const pkgName = jsPackageName(spec);
  const ws = ctx.workspaces.get(pkgName);
  if (ws) {
    const sub = spec.slice(pkgName.length).replace(/^\//, '');
    let p: string | null = null;
    if (sub) p = probeJsFile(ctx, joinPath(ws.dir, sub)) ?? probeJsFile(ctx, joinPath(ws.dir, 'src', sub));
    else {
      for (const e of ws.entries) {
        p = probeJsFile(ctx, joinPath(ws.dir, e));
        if (!p) p = probeJsFile(ctx, joinPath(ws.dir, e.replace(/^\.?\/?(dist|lib|build)\//, 'src/')));
        if (p) break;
      }
      p ??= probeJsFile(ctx, joinPath(ws.dir, 'src/index')) ?? probeJsFile(ctx, joinPath(ws.dir, 'index'));
    }
    return { resolvedPath: p, isExternal: false, packageName: pkgName };
  }
  // baseUrl-relative bare specifiers, only when they resolve to a real snapshot file
  for (const b of ctx.baseUrls) {
    if (b.scopeDir && !fromPath.startsWith(`${b.scopeDir}/`)) continue;
    const p = probeJsFile(ctx, joinPath(b.baseDir, spec));
    if (p) return { resolvedPath: p, isExternal: false, packageName: null };
  }
  return { resolvedPath: null, isExternal: true, packageName: pkgName };
}

// ---------------------------------------------------------------------------
// Python
// ---------------------------------------------------------------------------

/** Top-level module names of the CPython standard library (3.8 - 3.13). */
export const PY_STDLIB = new Set(
  `__future__ _thread abc aifc argparse array ast asynchat asyncio asyncore atexit audioop base64 bdb binascii bisect builtins bz2
calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys compileall concurrent configparser contextlib contextvars copy
copyreg cProfile crypt csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip enum errno
faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac
html http idlelib imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale logging lzma mailbox
mailcap marshal math mimetypes mmap modulefinder msilib msvcrt multiprocessing netrc nis nntplib ntpath numbers operator optparse os
ossaudiodev pathlib pdb pickle pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile
pyclbr pydoc queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal
site smtpd smtplib sndhdr socket socketserver spwd sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep struct
subprocess sunau symtable sys sysconfig syslog tabnanny tarfile telnetlib tempfile termios textwrap threading time timeit tkinter token
tokenize tomllib trace traceback tracemalloc tty turtle types typing unicodedata unittest urllib uu uuid venv warnings wave weakref
webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo`.split(/\s+/),
);

export interface PyModuleResolution {
  /** module file (x.py or pkg/__init__.py) when found */
  resolvedPath: string | null;
  /** namespace package directory (no __init__.py) when that is what matched */
  namespaceDir: string | null;
  /** true when the module belongs to the snapshot (even if only a namespace dir matched) */
  internal: boolean;
}

function probePyModule(ctx: ResolverContext, root: string, parts: string[]): PyModuleResolution | null {
  const rel = joinPath(root, ...parts);
  if (rel === null) return null;
  if (!parts.length) {
    const init = joinPath(root, '__init__.py');
    if (init && ctx.paths.has(init)) return { resolvedPath: init, namespaceDir: null, internal: true };
    return ctx.dirs.has(root) ? { resolvedPath: null, namespaceDir: root, internal: true } : null;
  }
  if (ctx.paths.has(`${rel}.py`)) return { resolvedPath: `${rel}.py`, namespaceDir: null, internal: true };
  if (ctx.paths.has(`${rel}.pyi`)) return { resolvedPath: `${rel}.pyi`, namespaceDir: null, internal: true };
  if (ctx.paths.has(`${rel}/__init__.py`)) return { resolvedPath: `${rel}/__init__.py`, namespaceDir: null, internal: true };
  if (rel && ctx.dirs.has(rel)) return { resolvedPath: null, namespaceDir: rel, internal: true };
  return null;
}

/**
 * Resolve a Python module: `module` is dotted ("a.b.c", may be '' for `from . import x`),
 * `level` is the number of leading dots of a relative import.
 */
export function resolvePythonModule(ctx: ResolverContext, fromPath: string, module: string, level: number): PyModuleResolution {
  const parts = module ? module.split('.').filter(Boolean) : [];
  if (level > 0) {
    let base: string | null = dirname(fromPath);
    for (let i = 1; i < level && base !== null; i++) base = base ? dirname(base) : null;
    if (base === null) return { resolvedPath: null, namespaceDir: null, internal: true };
    return probePyModule(ctx, base, parts) ?? { resolvedPath: null, namespaceDir: null, internal: true };
  }
  if (!parts.length) return { resolvedPath: null, namespaceDir: null, internal: false };
  // stdlib names are only shadowed by top-level project modules, never by nested ones
  const stdlib = PY_STDLIB.has(parts[0]);
  const roots = stdlib ? ['', 'src'] : ['', 'src', ...ancestorDirs(fromPath)];
  const seen = new Set<string>();
  let namespaceHit: PyModuleResolution | null = null;
  for (const r of roots) {
    if (seen.has(r)) continue;
    seen.add(r);
    const hit = probePyModule(ctx, r, parts);
    if (hit?.resolvedPath) return hit;
    if (hit && !namespaceHit) namespaceHit = hit; // prefer a real module file found later
  }
  if (namespaceHit) return namespaceHit;
  if (stdlib) return { resolvedPath: null, namespaceDir: null, internal: false };
  // unique suffix fallback (e.g. run-from-subdirectory layouts)
  const rel = parts.join('/');
  for (const key of [`${rel}.py`, `${rel}/__init__.py`]) {
    const keySegs = key.split('/').length;
    if (keySegs > 3) continue;
    const hits = ctx.pySuffix.get(key) ?? [];
    if (hits.length === 1) return { resolvedPath: hits[0], namespaceDir: null, internal: true };
  }
  return { resolvedPath: null, namespaceDir: null, internal: false };
}

export function pythonPackageName(module: string): string {
  const top = module.split('.')[0];
  return PY_STDLIB.has(top) ? `python:${top}` : top;
}

