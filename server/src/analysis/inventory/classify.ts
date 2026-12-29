/**
 * Path-based language and file-class classification (BRD FR-03:
 * "distinguish source files, test code, generated files, vendored code and
 * examples"), plus path-based exclusion rules (build output, binaries, model
 * weights, archives, ...). Content-based checks live in text.ts / secrets.
 *
 * All rules are deterministic and depend only on the relative POSIX path.
 */
import type { FileClass } from '@codeatlas/shared';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export interface PathParts {
  /** original path */
  path: string;
  /** lower-cased directory segments (without the file name) */
  dirs: string[];
  /** file name as written */
  name: string;
  /** lower-cased file name */
  lower: string;
  /** lower-cased extension without the dot ("" when none); ".d.ts" style double extensions are not combined */
  ext: string;
}

export function pathParts(path: string): PathParts {
  const segments = path.split('/').filter(Boolean);
  const name = segments.pop() ?? '';
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot > 0 ? lower.slice(dot + 1) : '';
  return { path, dirs: segments.map((s) => s.toLowerCase()), name, lower, ext };
}

const hasDir = (p: PathParts, names: ReadonlySet<string>) => p.dirs.some((d) => names.has(d));

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------

const EXT_LANGUAGE: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  py: 'python', pyi: 'python', pyw: 'python', ipynb: 'python',
  sql: 'sql', psql: 'sql', pgsql: 'sql',
  json: 'json', jsonc: 'json', json5: 'json', jsonl: 'json', ndjson: 'json', geojson: 'json',
  yaml: 'yaml', yml: 'yaml',
  toml: 'toml',
  md: 'markdown', markdown: 'markdown', mdx: 'markdown',
  rst: 'restructuredtext', adoc: 'asciidoc', txt: 'text',
  dockerfile: 'dockerfile',
  sh: 'shell', bash: 'shell', zsh: 'shell', ksh: 'shell', fish: 'shell', command: 'shell',
  ps1: 'powershell', psm1: 'powershell', bat: 'batch', cmd: 'batch',
  html: 'html', htm: 'html', xhtml: 'html',
  css: 'css', scss: 'scss', sass: 'scss', less: 'less',
  vue: 'vue', svelte: 'svelte', astro: 'astro',
  go: 'go', java: 'java', kt: 'kotlin', kts: 'kotlin', rs: 'rust', rb: 'ruby', rake: 'ruby', gemspec: 'ruby',
  php: 'php', cs: 'csharp', fs: 'fsharp', fsx: 'fsharp', vb: 'vbnet',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp', ino: 'cpp',
  m: 'objective-c', mm: 'objective-c',
  swift: 'swift', r: 'r', rmd: 'r', scala: 'scala', sc: 'scala', lua: 'lua',
  dart: 'dart', ex: 'elixir', exs: 'elixir', erl: 'erlang', hrl: 'erlang', hs: 'haskell',
  clj: 'clojure', cljs: 'clojure', groovy: 'groovy', gradle: 'groovy', pl: 'perl', pm: 'perl',
  jl: 'julia', zig: 'zig', nim: 'nim', ml: 'ocaml', elm: 'elm', sol: 'solidity',
  xml: 'xml', xsd: 'xml', xsl: 'xml', svg: 'xml', plist: 'xml', csproj: 'xml', fsproj: 'xml',
  ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'ini', editorconfig: 'ini',
  env: 'dotenv',
  graphql: 'graphql', gql: 'graphql', prisma: 'prisma', proto: 'protobuf', thrift: 'thrift',
  tf: 'hcl', tfvars: 'hcl', hcl: 'hcl',
  csv: 'csv', tsv: 'tsv',
  mk: 'makefile', cmake: 'cmake',
};

const NAME_LANGUAGE: Record<string, string | null> = {
  dockerfile: 'dockerfile', containerfile: 'dockerfile',
  makefile: 'makefile', gnumakefile: 'makefile', 'cmakelists.txt': 'cmake',
  gemfile: 'ruby', rakefile: 'ruby', vagrantfile: 'ruby', podfile: 'ruby', guardfile: 'ruby',
  jenkinsfile: 'groovy', pipfile: 'toml', 'requirements.txt': 'text', procfile: null,
  '.bashrc': 'shell', '.zshrc': 'shell', '.profile': 'shell', '.envrc': 'shell',
};

/** Language id for a path, or null when unknown. */
export function languageOf(p: PathParts): string | null {
  if (Object.prototype.hasOwnProperty.call(NAME_LANGUAGE, p.lower)) return NAME_LANGUAGE[p.lower] ?? null;
  if (p.lower.startsWith('dockerfile.') || p.lower.endsWith('.dockerfile')) return 'dockerfile';
  if (p.lower === '.env' || p.lower.startsWith('.env.')) return 'dotenv';
  return EXT_LANGUAGE[p.ext] ?? null;
}

/** Languages whose files are program source code (vs. markup/data/config). */
export const CODE_LANGUAGES: ReadonlySet<string> = new Set([
  'typescript', 'javascript', 'python', 'go', 'java', 'kotlin', 'rust', 'ruby', 'php', 'csharp', 'fsharp', 'vbnet',
  'c', 'cpp', 'objective-c', 'swift', 'r', 'scala', 'lua', 'dart', 'elixir', 'erlang', 'haskell', 'clojure', 'groovy',
  'perl', 'julia', 'zig', 'nim', 'ocaml', 'elm', 'solidity', 'shell', 'powershell', 'batch', 'html', 'css', 'scss',
  'less', 'vue', 'svelte', 'astro',
]);

// ---------------------------------------------------------------------------
// File classes
// ---------------------------------------------------------------------------

const VENDOR_DIRS = new Set(['vendor', 'vendors', 'third_party', 'third-party', 'thirdparty', 'external_libs']);
const TEST_DIRS = new Set(['test', 'tests', '__tests__', '__mocks__', 'e2e', 'testdata', 'test_data']);
/** "spec/" holds tests in Ruby/JS projects but API specs elsewhere: only code files there count as tests. */
const SPEC_DIRS = new Set(['spec', 'specs']);
const EXAMPLE_DIRS = new Set(['example', 'examples', 'sample', 'samples', 'demo', 'demos']);
/**
 * Test fixtures: sample inputs (often whole sample repositories, JSON data or snapshots) used by tests.
 * They are not production source of the project, so they are classified as auxiliary examples that are
 * not parsed for architecture (consistent with build/units.ts, where they never form units).
 * "tests/fixtures/..." stays "test" (TEST_DIRS is checked first).
 */
const FIXTURE_DIRS = new Set(['fixture', 'fixtures', '__fixtures__', 'test-fixtures', 'test_fixtures', 'testfixtures']);
const DOC_DIRS = new Set(['docs', 'doc', 'documentation']);
const DATA_DIRS = new Set(['data', 'datasets', 'dataset']);
const INFRA_DIRS = new Set(['k8s', 'kubernetes', 'helm', 'charts', 'terraform', 'ansible', 'kustomize', 'manifests']);

const LOCKFILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'bun.lock',
  'poetry.lock', 'pipfile.lock', 'uv.lock', 'pdm.lock', 'cargo.lock', 'gemfile.lock', 'composer.lock', 'go.sum',
  'packages.lock.json', 'package.resolved', 'conda-lock.yml', 'flake.lock', 'mix.lock', 'pubspec.lock',
  'podfile.lock', 'gradle.lockfile', 'renv.lock', 'deno.lock',
]);

const MANIFESTS = new Set([
  'package.json', 'pyproject.toml', 'pipfile', 'setup.py', 'setup.cfg', 'environment.yml', 'environment.yaml',
  'cargo.toml', 'go.mod', 'gemfile', 'composer.json', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'settings.gradle', 'settings.gradle.kts', 'package.swift', 'pubspec.yaml', 'mix.exs', 'deno.json', 'deno.jsonc',
  'cmakelists.txt', 'conanfile.txt', 'conanfile.py', 'vcpkg.json', 'build.sbt', 'project.clj',
  'requirements.in', 'conda.yml', 'conda.yaml',
]);

const CI_FILES = new Set([
  '.gitlab-ci.yml', 'jenkinsfile', 'azure-pipelines.yml', 'azure-pipelines.yaml', '.travis.yml',
  'bitbucket-pipelines.yml', '.drone.yml', 'appveyor.yml', '.appveyor.yml', 'cloudbuild.yaml', 'cloudbuild.yml',
  'codecov.yml', '.codecov.yml',
]);

const INFRA_FILES = new Set([
  'procfile', 'serverless.yml', 'serverless.yaml', 'skaffold.yaml', 'kustomization.yaml', 'kustomization.yml',
  'fly.toml', 'render.yaml', 'netlify.toml', 'vercel.json', 'vagrantfile', 'containerfile',
  'nginx.conf', 'chart.yaml', 'values.yaml', 'helmfile.yaml', 'docker-bake.hcl', 'nixpacks.toml', 'railway.json',
]);

const SCHEMA_EXT = new Set(['sql', 'psql', 'pgsql', 'prisma', 'graphql', 'gql', 'proto', 'avsc', 'xsd', 'thrift', 'dbml']);
const DATA_EXT = new Set([
  'csv', 'tsv', 'parquet', 'jsonl', 'ndjson', 'npy', 'npz', 'feather', 'arrow', 'avro', 'orc', 'xlsx', 'xls',
  'sqlite', 'sqlite3', 'db', 'mat', 'dta', 'sav', 'geojson', 'arff', 'libsvm', 'tfrecord', 'rds', 'rdata',
]);
const ASSET_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'bmp', 'ico', 'icns', 'svg', 'webp', 'avif', 'tif', 'tiff', 'psd', 'ai', 'eps',
  'woff', 'woff2', 'ttf', 'otf', 'eot', 'mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'mp4', 'webm', 'mov', 'avi',
  'mkv', 'cur', 'ani', 'blend', 'fbx', 'glb', 'gltf', 'stl',
]);
const DOC_EXT = new Set(['md', 'markdown', 'mdx', 'rst', 'adoc', 'asciidoc', 'pdf', 'docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt']);
/** README, LICENSE-MIT, CHANGELOG.txt, ... (never code files such as "security.py" or "authors.js"). */
const DOC_NAMES = /^(readme|license|licence|copying|changelog|changes|history|news|notice|authors|contributors|contributing|security|code_of_conduct|support|governance|maintainers|codeowners)([.-][a-z0-9.-]+)?$/;
/** Formats that are only used for settings. */
const CONFIG_EXT = new Set(['toml', 'ini', 'cfg', 'conf', 'properties', 'plist', 'env', 'editorconfig', 'tfvars']);
/** Formats that hold settings or data: settings only when the name or the folder says so, see `isConfig`. */
const STRUCTURED_EXT = new Set(['json', 'jsonc', 'json5', 'yaml', 'yml', 'xml']);
const CONFIG_DIRS = new Set(['config', 'configs', 'conf', 'settings']);
/** File names (without extension) that tools read their settings from. */
const CONFIG_STEMS = new Set([
  'angular', 'androidmanifest', 'app', 'amplify', 'apphosting', 'biome', 'bower', 'browserslist', 'buf', 'buf.gen', 'codegen',
  'cog', 'components', 'cspell', 'cypress', 'database.rules', 'dependabot', 'devcontainer', 'dvc', 'electron-builder', 'firebase',
  'firestore.indexes', 'global', 'import_map', 'importmap', 'jsdoc', 'launch', 'lefthook', 'lerna', 'log4j', 'log4j2', 'logback',
  'logging', 'manifest', 'markdownlint', 'mkdocs', 'nest-cli', 'netlify', 'nodemon', 'now', 'nx', 'params', 'pnpm-workspace', 'project',
  'renovate', 'rush', 'storage.rules', 'taskfile', 'tslint', 'turbo', 'typedoc', 'vercel', 'web', 'workspace', 'wrangler',
]);
/** "tsconfig.build.json", "model_config.yaml", "app-settings.json", "application-dev.yml" */
const CONFIG_WORD = /(^|[._-])(?:(?:ts|js)?configs?|configuration|settings|options)([._-]|$)|^(?:appsettings|application)([._-]|$)/;

function isTestName(p: PathParts): boolean {
  const n = p.lower;
  return (
    /\.(test|spec)\.[a-z0-9]+$/.test(n) ||
    /^test_.*\.py$/.test(n) ||
    /_test\.(py|go|rb|exs|dart|cpp|cc|c)$/.test(n) ||
    /_spec\.rb$/.test(n) ||
    n === 'conftest.py' ||
    n === 'tests.py' ||
    /[a-z0-9](Test|Tests|Spec|IT)\.(java|kt|cs|swift|scala|groovy)$/.test(p.name) ||
    /^Test[A-Z][A-Za-z0-9]*\.(java|kt|cs|swift|scala)$/.test(p.name)
  );
}

function isGeneratedName(p: PathParts): boolean {
  const n = p.lower;
  return (
    /\.min\.(js|css|mjs)$/.test(n) ||
    /_pb2(_grpc)?\.pyi?$/.test(n) ||
    /\.pb\.(go|cc|h)$/.test(n) ||
    /\.pb\.gw\.go$/.test(n) ||
    /\.generated\.[a-z0-9]+$/.test(n) ||
    /\.g\.(dart|cs)$/.test(n) ||
    /\.designer\.cs$/.test(n) ||
    /_generated\.[a-z0-9]+$/.test(n) ||
    /\.(js|css)\.map$/.test(n)
  );
}

function isCiPath(p: PathParts): boolean {
  if (CI_FILES.has(p.lower)) return true;
  // Position-independent so nested projects (monorepos, wrapped archives) are recognized too.
  const d = p.dirs;
  const gh = d.lastIndexOf('.github');
  if (gh >= 0 && d[gh + 1] === 'workflows' && d.length === gh + 2) return p.ext === 'yml' || p.ext === 'yaml';
  if (gh >= 0 && d[gh + 1] === 'actions') return p.lower === 'action.yml' || p.lower === 'action.yaml';
  return d.some((x) => x === '.circleci' || x === '.buildkite' || x === '.woodpecker');
}

function isInfraPath(p: PathParts): boolean {
  const n = p.lower;
  if (n === 'dockerfile' || n.startsWith('dockerfile.') || n.endsWith('.dockerfile')) return true;
  if (/^(docker-)?compose([.-][a-z0-9_.-]+)?\.ya?ml$/.test(n)) return true;
  if (INFRA_FILES.has(n)) return true;
  if (p.ext === 'tf' || p.ext === 'tfvars' || p.ext === 'hcl') return true;
  if (hasDir(p, INFRA_DIRS) && ['yaml', 'yml', 'json', 'tpl', 'tf', 'jsonnet', 'libsonnet'].includes(p.ext)) return true;
  return false;
}

/** True for package / dependency manifests (package.json, pyproject.toml, go.mod, ...). */
export function isManifest(p: PathParts): boolean {
  const n = p.lower;
  if (MANIFESTS.has(n)) return true;
  if (/^requirements([._-][a-z0-9_.-]+)?\.(txt|in)$/.test(n)) return true;
  if (/^constraints([._-][a-z0-9_.-]+)?\.txt$/.test(n)) return true;
  if (p.dirs[p.dirs.length - 1] === 'requirements' && (p.ext === 'txt' || p.ext === 'in')) return true;
  if (p.ext === 'csproj' || p.ext === 'fsproj' || p.ext === 'vbproj' || p.ext === 'gemspec' || p.ext === 'cabal') return true;
  return false;
}

function isLockfile(p: PathParts): boolean {
  return LOCKFILES.has(p.lower) || (p.ext === 'lock' && !p.lower.startsWith('.'));
}

function isSchema(p: PathParts): boolean {
  const n = p.lower;
  if (SCHEMA_EXT.has(p.ext)) return true;
  if (/^(openapi|swagger)([._-][a-z0-9_-]+)?\.(json|ya?ml)$/.test(n)) return true;
  if (/\.schema\.json$/.test(n) || n === 'schema.json') return true;
  return false;
}

function isDoc(p: PathParts, language: string | null): boolean {
  if (DOC_EXT.has(p.ext)) return true;
  if (DOC_NAMES.test(p.lower) && !(language && CODE_LANGUAGES.has(language))) return true;
  if (hasDir(p, DOC_DIRS) && ['txt', 'html', 'htm'].includes(p.ext)) return true;
  return false;
}

function isConfig(p: PathParts): boolean {
  const n = p.lower;
  if (CONFIG_EXT.has(p.ext)) return true;
  if (STRUCTURED_EXT.has(p.ext) && isStructuredConfig(p)) return true;
  if (n.startsWith('.') && !n.includes('.', 1)) return true; // dotfiles: .gitignore, .eslintrc, .nvmrc, .env, ...
  if (n.startsWith('.env.') || /^\.[a-z0-9_-]+rc(\.[a-z]+)?$/.test(n)) return true;
  if (/\.config\.(c|m)?(js|ts)$/.test(n) || /^(babel|jest|vite|webpack|rollup|tailwind|postcss|next|nuxt|svelte|astro|vitest|playwright|karma|metro|eslint|prettier|commitlint|lint-staged)\.config\./.test(n)) return true;
  if (n === 'makefile' || n === 'gnumakefile' || p.ext === 'mk' || p.ext === 'cmake') return true;
  if (n === 'tox.ini' || n === 'manifest.in' || n === '.tool-versions') return true;
  return false;
}

/** JSON, YAML and XML hold settings when a tool is known to read them by that name, or they lie among settings. */
function isStructuredConfig(p: PathParts): boolean {
  const stem = p.lower.slice(0, -(p.ext.length + 1));
  return p.lower.startsWith('.') || CONFIG_STEMS.has(stem) || CONFIG_WORD.test(stem) || p.dirs.some((d) => CONFIG_DIRS.has(d) || d.startsWith('.'));
}

/** Tables and files in a data folder (as opposed to a JSON file anywhere else). */
function isBulkData(p: PathParts): boolean {
  return DATA_EXT.has(p.ext) || (hasDir(p, DATA_DIRS) && ['json', 'xml', 'yaml', 'yml', 'txt'].includes(p.ext));
}

/** Classify a path into language + file class (first matching rule wins). */
export function classifyParts(p: PathParts): { language: string | null; fileClass: FileClass } {
  const language = languageOf(p);
  let fileClass: FileClass;
  if (hasDir(p, VENDOR_DIRS)) fileClass = 'vendored';
  else if (hasDir(p, TEST_DIRS)) fileClass = 'test';
  else if (hasDir(p, SPEC_DIRS) && language !== null && CODE_LANGUAGES.has(language)) fileClass = 'test';
  else if (hasDir(p, EXAMPLE_DIRS) || hasDir(p, FIXTURE_DIRS)) fileClass = 'example';
  else fileClass = classifyName(p, language);
  return { language, fileClass };
}

/** The class a file has by itself, whatever test, example or vendor folder it lies in. */
export function classifyName(p: PathParts, language: string | null = languageOf(p)): FileClass {
  if (isLockfile(p)) return 'lockfile';
  if (isManifest(p)) return 'manifest';
  if (isCiPath(p)) return 'ci';
  if (isInfraPath(p)) return 'infra';
  if (p.ext === 'ipynb') return 'notebook';
  if (isGeneratedName(p)) return 'generated';
  if (isTestName(p)) return 'test';
  if (isSchema(p)) return 'schema';
  if (isBulkData(p)) return 'data';
  if (ASSET_EXT.has(p.ext)) return 'asset';
  if (isDoc(p, language)) return 'doc';
  if (isConfig(p)) return 'config';
  if (STRUCTURED_EXT.has(p.ext)) return 'data';
  if (language && CODE_LANGUAGES.has(language)) return 'source';
  return 'other';
}

export function classifyFilePath(path: string): { language: string | null; fileClass: FileClass } {
  return classifyParts(pathParts(path));
}

// ---------------------------------------------------------------------------
// Path-based exclusions
// ---------------------------------------------------------------------------

/** Build output directories that are excluded wherever they appear (also pruned at import time). */
export const BUILD_DIRS: ReadonlySet<string> = new Set(['dist', '.next', '.nuxt', '.svelte-kit', '.output', 'htmlcov', '.angular', '.expo', '.docusaurus', '.vercel', '.serverless', '.terraform', '.cache', 'site-packages', '.eggs']);
/**
 * Names that are build output only at a project root (repository root or a
 * directory with a manifest, e.g. "packages/app/build/") and only when they
 * do not contain a manifest themselves. "server/src/analysis/build/" is source.
 */
export const CONDITIONAL_BUILD_DIRS: ReadonlySet<string> = new Set(['build', 'out', 'target', 'coverage']);

const MODEL_WEIGHT_EXT = new Set(['pt', 'pth', 'bin', 'safetensors', 'onnx', 'h5', 'hdf5', 'ckpt', 'pkl', 'pickle', 'joblib', 'tflite', 'pb', 'mlmodel', 'gguf', 'ggml', 'keras', 'caffemodel', 'params', 'weights']);
const ARCHIVE_EXT = new Set(['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', '7z', 'rar', 'jar', 'war', 'ear', 'whl', 'egg', 'nupkg', 'deb', 'rpm', 'dmg', 'iso', 'apk', 'aab', 'ipa', 'msi', 'cab', 'lz', 'lzma', 'txz', 'tbz2']);
const BINARY_EXT = new Set([
  ...[...ASSET_EXT].filter((e) => e !== 'svg' && e !== 'gltf'),
  'pdf', 'docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt', 'xlsx', 'xls', 'ods',
  'exe', 'dll', 'so', 'dylib', 'a', 'lib', 'pyd', 'wasm', 'node',
  'sqlite', 'sqlite3', 'db', 'mdb', 'parquet', 'npy', 'npz', 'feather', 'arrow', 'avro', 'orc', 'tfrecord', 'rds', 'rdata',
  'lockb', 'jks', 'keystore', 'p12', 'pfx', 'der', 'swf', 'fla', 'sketch', 'fig', 'xd',
]);
/** Compiled artifacts (excluded as build output). */
const COMPILED_EXT = new Set(['pyc', 'pyo', 'class', 'o', 'obj', 'tsbuildinfo']);
const OS_JUNK = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '.eslintcache']);

/** Data files above this size are excluded as "large-data" (inventory and import time). */
const LARGE_DATA_BYTES = 256 * 1024;

/**
 * True for data that is left closed because of its size. Only tables and files in data folders: a big JSON
 * file anywhere else is still read, because it may be part of how the program works.
 */
export function isLargeData(p: PathParts, size: number): boolean {
  return size > LARGE_DATA_BYTES && isBulkData(p) && classifyParts(p).fileClass === 'data';
}

export interface BuildDirContext {
  /** lower-cased directory paths (e.g. "packages/app", "" for the root) that directly contain a manifest */
  manifestDirs: ReadonlySet<string>;
}

/** Compute the context needed by `pathExclusion` (which build/ dirs are real packages). */
export function buildDirContext(paths: string[]): BuildDirContext {
  const manifestDirs = new Set<string>();
  for (const path of paths) {
    const p = pathParts(path);
    if (isManifest(p)) manifestDirs.add(p.dirs.join('/'));
  }
  return { manifestDirs };
}

/**
 * True when the directory whose lower-cased segments are `dirs` is build output by itself (only its
 * LAST segment is examined; callers check ancestors separately). "build"/"out"/"target"/"coverage"
 * count only at a project root (repository root or a directory with a manifest) and only when they
 * do not contain a manifest themselves.
 */
export function isBuildOutputDir(dirs: string[], ctx: BuildDirContext): boolean {
  const i = dirs.length - 1;
  if (i < 0) return false;
  const d = dirs[i];
  if (BUILD_DIRS.has(d)) return true;
  if (CONDITIONAL_BUILD_DIRS.has(d)) {
    const parent = dirs.slice(0, i).join('/');
    const atProjectRoot = i === 0 || ctx.manifestDirs.has(parent);
    return atProjectRoot && !ctx.manifestDirs.has(dirs.join('/'));
  }
  return false;
}

/** Exclusion reason that depends only on the file name / extension (no directory rules). */
export function fileNameExclusion(p: PathParts): string | null {
  if (OS_JUNK.has(p.lower)) return 'os-metadata';
  if (COMPILED_EXT.has(p.ext)) return 'build-output';
  if (MODEL_WEIGHT_EXT.has(p.ext)) return 'model-weights';
  if (ARCHIVE_EXT.has(p.ext) || /\.tar\.[a-z0-9]+$/.test(p.lower)) return 'archive';
  if (BINARY_EXT.has(p.ext)) return 'binary';
  return null;
}

/**
 * Path-only exclusion reason, or null when the file is eligible on path grounds.
 * Secret-file rules are handled separately (secrets.ts).
 */
export function pathExclusion(p: PathParts, ctx: BuildDirContext): string | null {
  for (let i = 0; i < p.dirs.length; i++) {
    if (isBuildOutputDir(p.dirs.slice(0, i + 1), ctx)) return 'build-output';
  }
  return fileNameExclusion(p);
}
