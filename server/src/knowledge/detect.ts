/**
 * Project-specific concept detection (BRD FR-11, AC-07).
 *
 * Produces one ConceptInstance per concept that has evidence in THIS
 * repository, with SourceRefs (path + line), mapped architecture node ids,
 * related technology ids and a repo-specific `role` sentence built from facts.
 *
 * Evidence sources, strongest first:
 *  1. Deterministic parser facts (routes, data access, HTTP calls, UI handlers,
 *     env vars, error handling, messaging, AI calls, symbols, imports, calls).
 *  2. Deterministic reads of configuration files (Dockerfile FROM lines,
 *     compose services, CI workflows, manifests, workspace declarations).
 *  3. Technologies that are actually USED (imported from analyzed source).
 *     Declared-only dependencies never produce instances: a manifest entry
 *     shows what a project could use, not what it does.
 *  4. Heuristic source-pattern rules (detect-rules.ts) on code files only, and
 *     naming/structure heuristics (layers, repositories, cache modules). These
 *     are labelled method 'heuristic' and status 'inferred'.
 *
 * Never emits an instance without at least one SourceRef with a line number.
 * Never reads documentation to claim a concept is implemented.
 */
import type {
  ArchNode,
  ConceptInstance,
  EvidenceStatus,
  ParsedFile,
  ProvenanceMethod,
  SourceRef,
  SourceRefKind,
  SymbolInfo,
  TechnologyInstance,
} from '@codeatlas/shared';
import { parse as parseYaml } from 'yaml';
import { isNodeBuiltin } from './catalog.js';
import { PATTERN_RULES, type LangFamily, type PatternRule } from './detect-rules.js';
import { codeLinesFor, type FileLines } from './source-text.js';
import { CANONICAL_CONCEPT_IDS, type CanonicalConceptSlug } from './validate.js';

export interface ConceptDetectionInput {
  revisionId: string;
  nodes: ArchNode[];
  technologies: TechnologyInstance[];
  parsed: ParsedFile[];
  contents: Map<string, string>;
}

// ---------------------------------------------------------------------------
// Internal model
// ---------------------------------------------------------------------------

type Method = Extract<ProvenanceMethod, 'deterministic' | 'heuristic'>;
type HitData = Record<string, string | number | string[] | undefined>;

interface Hit {
  concept: string;
  signal: string;
  path: string;
  line: number;
  endLine?: number;
  symbolId?: string | null;
  symbolName?: string | null;
  method: Method;
  techId?: string;
  data: HitData;
}

interface SignalDef {
  /** lower = stronger evidence, chosen first for the role sentence */
  priority: number;
  /** short phrase for the evidence rationale */
  source: string;
  describe: (hits: Hit[]) => string;
}

interface FileInfo {
  path: string;
  family: LangFamily | null;
  isTest: boolean;
  parsed?: ParsedFile;
}

const MAX_REFS = 12;
const MAX_REFS_PER_SIGNAL = 4;
const MAX_NODE_IDS = 15;
const MAX_HITS_PER_RULE = 40;

// ---------------------------------------------------------------------------
// Small text helpers
// ---------------------------------------------------------------------------

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

function plural(n: number, word: string, pluralWord = `${word}s`): string {
  return `${n} ${n === 1 ? word : pluralWord}`;
}

/** "a", "a and b", "a, b and c", "a, b, c and 2 more" */
function listNames(names: string[], max = 3): string {
  const u = uniq(names.filter(Boolean));
  if (u.length === 0) return '';
  if (u.length === 1) return u[0];
  if (u.length <= max) return `${u.slice(0, -1).join(', ')} and ${u[u.length - 1]}`;
  return `${u.slice(0, max).join(', ')} and ${u.length - max} more`;
}

function loc(h: Hit): string {
  return h.symbolName ? `${h.symbolName} (${h.path}:${h.line})` : `${h.path}:${h.line}`;
}

function filesOf(hits: Hit[]): string[] {
  return uniq(hits.map((h) => h.path));
}

function groupBy<T, K>(xs: T[], key: (x: T) => K): Map<K, T[]> {
  const m = new Map<K, T[]>();
  for (const x of xs) {
    const k = key(x);
    const arr = m.get(k);
    if (arr) arr.push(x);
    else m.set(k, [x]);
  }
  return m;
}

/** File with the most hits (ties: first seen). */
function topFile(hits: Hit[]): { path: string; count: number; others: number } {
  const byFile = groupBy(hits, (h) => h.path);
  let best = hits[0].path;
  let bestN = 0;
  for (const [p, hs] of byFile) if (hs.length > bestN) [best, bestN] = [p, hs.length];
  return { path: best, count: bestN, others: byFile.size - 1 };
}

function moreClause(hits: Hit[]): string {
  if (hits.length <= 1) return '';
  const files = filesOf(hits).length;
  return ` and ${plural(hits.length - 1, 'more place')}${files > 1 ? ` across ${files} files` : ''}`;
}

function str(v: HitData[string]): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

function arr(v: HitData[string]): string[] {
  return Array.isArray(v) ? v : [];
}

function truncate(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** Terminate a role sentence. No capitalisation: sentences may start with a path or identifier. */
function sentence(s: string): string {
  const t = s.trim();
  if (!t) return t;
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

function basename(p: string): string {
  return p.split('/').pop() ?? p;
}

// ---------------------------------------------------------------------------
// File classification
// ---------------------------------------------------------------------------

const EXT_FAMILY: Record<string, LangFamily> = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js',
  py: 'py', pyw: 'py', ipynb: 'py',
  sql: 'sql',
  html: 'html', htm: 'html',
};

const PARSED_LANG_FAMILY: Record<string, LangFamily> = {
  javascript: 'js', typescript: 'js', jsx: 'js', tsx: 'js',
  python: 'py', notebook: 'py', jupyter: 'py', ipynb: 'py',
  sql: 'sql', html: 'html',
};

function familyOf(path: string, parsedLanguage?: string): LangFamily | null {
  if (/\.min\.[cm]?js$/i.test(path)) return null;
  const ext = path.toLowerCase().split('.').pop() ?? '';
  return EXT_FAMILY[ext] ?? (parsedLanguage ? PARSED_LANG_FAMILY[parsedLanguage.toLowerCase()] ?? null : null);
}

export function isTestPath(path: string): boolean {
  return (
    /(^|\/)(test|tests|__tests__|spec|specs|e2e|cypress)\//i.test(path) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(path) ||
    /(^|\/)test_[^/]*\.py$/i.test(path) ||
    /_test\.py$/i.test(path) ||
    /(^|\/)conftest\.py$/i.test(path)
  );
}

const DOCKERFILE_RE = /(^|\/)(Dockerfile(\.[\w.-]+)?|[\w.-]+\.Dockerfile|Containerfile)$/i;
const COMPOSE_RE = /(^|\/)(docker-)?compose(\.[\w-]+)*\.ya?ml$/i;
const CI_FILES: [RegExp, string][] = [
  [/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i, 'GitHub Actions'],
  [/(^|\/)\.gitlab-ci\.ya?ml$/i, 'GitLab CI'],
  [/(^|\/)Jenkinsfile$/, 'Jenkins'],
  [/(^|\/)\.circleci\/config\.ya?ml$/i, 'CircleCI'],
  [/(^|\/)azure-pipelines\.ya?ml$/i, 'Azure Pipelines'],
  [/(^|\/)bitbucket-pipelines\.ya?ml$/i, 'Bitbucket Pipelines'],
  [/(^|\/)\.travis\.ya?ml$/i, 'Travis CI'],
];
const MANIFEST_RE = /(^|\/)(package\.json|requirements[\w.-]*\.txt|pyproject\.toml|Pipfile|setup\.py|setup\.cfg|environment\.ya?ml)$/i;
const ENV_EXAMPLE_RE = /(^|\/)(\.env\.(example|sample|template|dist|defaults)|example\.env|env\.example)$/i;
const SECRET_NAME_RE = /(SECRET|TOKEN|API_?KEY|PASSWORD|PASSWD|PRIVATE_KEY|CREDENTIAL|ACCESS_KEY)/i;

function ciSystem(path: string): string | null {
  for (const [re, name] of CI_FILES) if (re.test(path)) return name;
  return null;
}

function refKind(path: string): SourceRefKind {
  if (isTestPath(path)) return 'test';
  if (ciSystem(path)) return 'ci';
  if (DOCKERFILE_RE.test(path) || COMPOSE_RE.test(path) || /\.(tf|hcl)$/i.test(path) || /(^|\/)(k8s|kubernetes|helm|charts?)\//i.test(path)) return 'infra';
  if (MANIFEST_RE.test(path)) return 'manifest';
  if (/\.(sql|prisma|graphql|gql)$/i.test(path)) return 'schema';
  if (/\.(md|mdx|rst|txt|adoc)$/i.test(path)) return 'doc';
  if (/\.(json|ya?ml|toml|ini|cfg|conf|properties)$/i.test(path) || /(^|\/)\.env/i.test(path)) return 'config';
  return 'code';
}

// ---------------------------------------------------------------------------
// Signal registry (role sentences)
// ---------------------------------------------------------------------------

const FRAMEWORK_LABELS: Record<string, string> = {
  express: 'Express', fastify: 'Fastify', koa: 'Koa', hono: 'Hono', next: 'Next.js', flask: 'Flask', fastapi: 'FastAPI',
  django: 'Django', aiohttp: 'aiohttp', http: 'Node http', starlette: 'Starlette', tornado: 'Tornado', nestjs: 'NestJS',
};

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: 'Anthropic', openai: 'OpenAI', langchain: 'LangChain', langgraph: 'LangGraph', huggingface: 'Hugging Face',
  'sentence-transformers': 'Sentence Transformers', google: 'Google', cohere: 'Cohere', mistral: 'Mistral', ollama: 'Ollama',
};

const GENERIC_SEGMENT = /^(api|v\d+|rest|public|internal|:.*|\{.*\}|<.*>|\*|\(.*\))$/i;

function resourceName(paths: string[]): string {
  const counts = new Map<string, number>();
  for (const p of paths) {
    const seg = p.split('/').filter((s) => s && !GENERIC_SEGMENT.test(s))[0];
    if (seg) counts.set(seg, (counts.get(seg) ?? 0) + 1);
  }
  let best = '';
  let n = 0;
  for (const [s, c] of counts) if (c > n) [best, n] = [s, c];
  return best;
}

function isRestLike(routes: { method: string; path: string }[]): boolean {
  const verbs = new Set(routes.map((r) => r.method.toUpperCase()).filter((m) => ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(m)));
  return verbs.size >= 2 || routes.some((r) => /(^|\/)api(\/|$)/i.test(r.path) || /(:\w+|\{\w+\}|<[\w:]+>)/.test(r.path));
}

function describeRoutes(hits: Hit[]): string {
  const t = topFile(hits);
  const fws = uniq(hits.map((h) => FRAMEWORK_LABELS[str(h.data.framework)] ?? '').filter(Boolean));
  const routes = hits.map((h) => ({ method: str(h.data.method), path: str(h.data.routePath) }));
  const endpoints = uniq(routes.map((r) => `${r.method} ${r.path}`));
  const resource = resourceName(routes.map((r) => r.path));
  const what = isRestLike(routes) ? `a REST API${resource ? ` for ${resource}` : ''}` : 'HTTP endpoints';
  const where = `${t.path}${t.others ? ` and ${plural(t.others, 'other file')}` : ''}`;
  return `${fws.length ? `${listNames(fws)} routes` : 'Routes'} in ${where} expose ${what} (${plural(endpoints.length, 'endpoint')}: ${listNames(endpoints, 3)})`;
}

function describeGenericLabel(label: string) {
  return (hits: Hit[]) => `${label} in ${loc(hits[0])}${moreClause(hits)}`;
}

const SIGNALS: Record<string, SignalDef> = {
  route: { priority: 1, source: 'parsed route definitions', describe: describeRoutes },
  'route-validation': {
    priority: 1,
    source: 'route middleware',
    describe: (hs) => `${str(hs[0].data.endpoint)} validates input with ${listNames(arr(hs[0].data.names))} before its handler (${hs[0].path}:${hs[0].line})${hs.length > 1 ? `; ${plural(hs.length, 'route')} use validation middleware` : ''}`,
  },
  'route-auth': {
    priority: 1,
    source: 'route middleware',
    describe: (hs) => `${str(hs[0].data.endpoint)} runs ${listNames(arr(hs[0].data.names))} before its handler (${hs[0].path}:${hs[0].line})${hs.length > 1 ? `; ${plural(hs.length, 'route')} are guarded this way` : ''}`,
  },
  'route-middleware': {
    priority: 2,
    source: 'route middleware',
    describe: (hs) => `Routes in ${topFile(hs).path} run middleware (${listNames(uniq(hs.flatMap((h) => arr(h.data.names))))}) before their handlers (e.g. ${str(hs[0].data.endpoint)} at line ${hs[0].line})`,
  },
  'error-middleware': { priority: 1, source: 'parsed error-handling middleware', describe: (hs) => `An error-handling middleware is registered at ${loc(hs[0])}${hs.length > 1 ? ` (${hs.length} in total)` : ''}` },
  'status-branch': {
    priority: 1,
    source: 'parsed early-exit branches',
    describe: (hs) => {
      const h = hs[0];
      const cond = str(h.data.condition);
      return `${h.symbolName ?? 'A handler'} responds with HTTP ${str(h.data.status)}${cond ? ` when \`${truncate(cond, 60)}\`` : ''} (${h.path}:${h.line})${hs.length > 1 ? `; ${plural(hs.length, 'such branch', 'such branches')} in total` : ''}`;
    },
  },
  transaction: {
    priority: 1,
    source: 'parsed transaction calls',
    describe: (hs) => {
      const h = hs[0];
      const targets = arr(h.data.targets);
      const what = targets.length ? `writes to ${listNames(targets)}` : 'its database work';
      return `${h.symbolName ?? 'Code'} wraps ${what} inside ${str(h.data.callee)} (${h.path}:${h.line})${hs.length > 1 ? `; ${plural(hs.length, 'transaction site')} in total` : ''}`;
    },
  },
  'sql-access': {
    priority: 1,
    source: 'parsed data-access statements',
    describe: (hs) => {
      const vias = uniq(hs.map((h) => str(h.data.via)).filter((v) => v && v !== 'other'));
      const tables = uniq(hs.map((h) => str(h.data.target)).filter(Boolean));
      const kinds = new Set(hs.map((h) => str(h.data.kind)));
      const verb = kinds.has('read') && kinds.has('write') ? 'read and write' : kinds.has('write') ? 'write' : kinds.has('read') ? 'read' : 'access';
      return `${plural(hs.length, 'SQL statement')}${vias.length ? ` via ${listNames(vias)}` : ''} ${verb} ${tables.length ? `the ${listNames(tables, 4)} ${tables.length === 1 ? 'table' : 'tables'}` : 'data'} (e.g. ${loc(hs[0])})`;
    },
  },
  'sqlite-access': { priority: 1, source: 'parsed data-access statements', describe: (hs) => `SQLite is accessed through ${listNames(uniq(hs.map((h) => str(h.data.via))))} (${plural(hs.length, 'statement')}, e.g. ${loc(hs[0])})` },
  'orm-access': { priority: 1, source: 'parsed data-access statements', describe: (hs) => `Data is accessed through ${listNames(uniq(hs.map((h) => str(h.data.via))))} ORM calls (e.g. ${loc(hs[0])}${hs.length > 1 ? `; ${hs.length} sites` : ''})` },
  'kv-access': { priority: 1, source: 'parsed data-access statements', describe: (hs) => `${listNames(uniq(hs.map((h) => str(h.data.via))))} key-value operations${hs.some((h) => h.data.target) ? ` on keys like ${listNames(uniq(hs.map((h) => str(h.data.target)).filter(Boolean)), 2)}` : ''} (e.g. ${loc(hs[0])})` },
  'dataframe-access': { priority: 1, source: 'parsed data-access statements', describe: (hs) => `pandas loads or writes tabular data (e.g. ${loc(hs[0])}${hs.length > 1 ? `; ${hs.length} sites` : ''})` },
  'sql-param': { priority: 2, source: 'parsed SQL statements', describe: (hs) => `Queries use parameter placeholders instead of string building (e.g. ${loc(hs[0])}), the standard defense against SQL injection` },
  'client-server': {
    priority: 1,
    source: 'HTTP calls matched to parsed routes',
    describe: (hs) => {
      const h = hs[0];
      return `${h.path} calls ${str(h.data.endpoint)} (line ${h.line}), which is served by ${str(h.data.serverPath)}${hs.length > 1 ? `; ${plural(hs.length, 'client call')} match server routes` : ''} — both sides of the client-server conversation are in this repository`;
    },
  },
  'external-http': { priority: 2, source: 'parsed HTTP calls', describe: (hs) => `${hs[0].path} acts as an HTTP client of ${listNames(uniq(hs.map((h) => str(h.data.host))))} (line ${hs[0].line}${hs.length > 1 ? `; ${hs.length} calls` : ''})` },
  'http-call': {
    priority: 2,
    source: 'parsed HTTP calls',
    describe: (hs) => {
      const t = topFile(hs);
      const vias = uniq(hs.map((h) => str(h.data.via)).filter(Boolean));
      const samples = uniq(hs.map((h) => str(h.data.endpoint)).filter(Boolean));
      return `${t.path}${t.others ? ` and ${plural(t.others, 'other file')}` : ''} send${t.others ? '' : 's'} ${plural(hs.length, 'HTTP request')}${vias.length ? ` with ${listNames(vias)}` : ''}${samples.length ? ` (e.g. ${listNames(samples, 2)})` : ''}`;
    },
  },
  'ui-handler': {
    priority: 2,
    source: 'parsed UI event handlers',
    describe: (hs) => {
      const t = topFile(hs);
      const events = uniq(hs.map((h) => str(h.data.event)));
      const h = hs[0];
      const el = str(h.data.element);
      return `UI event handlers (${listNames(events, 4)}) are wired in ${t.path}${t.others ? ` and ${plural(t.others, 'other file')}` : ''} (e.g. ${el ? `${el} ` : ''}"${str(h.data.event)}" at line ${h.line})`;
    },
  },
  cli: { priority: 1, source: 'parsed CLI commands', describe: (hs) => `Command-line entry points (${listNames(uniq(hs.map((h) => str(h.data.name))))}) use ${listNames(uniq(hs.map((h) => str(h.data.framework))))} (${loc(hs[0])})` },
  job: {
    priority: 1,
    source: 'parsed scheduled jobs',
    describe: (hs) => {
      const h = hs[0];
      const sched = str(h.data.schedule);
      return `${str(h.data.framework)} job "${str(h.data.name)}"${sched ? ` on schedule "${sched}"` : ''} is defined at ${h.path}:${h.line}${hs.length > 1 ? ` (${plural(hs.length, 'job')} in total)` : ''}`;
    },
  },
  messaging: {
    priority: 1,
    source: 'parsed messaging calls',
    describe: (hs) => {
      const kinds = new Set(hs.map((h) => str(h.data.kind)));
      const verb = kinds.has('publish') && kinds.has('consume') ? 'publishes to and consumes from' : kinds.has('publish') ? 'publishes to' : 'consumes from';
      const channels = uniq(hs.map((h) => str(h.data.channel)).filter(Boolean));
      const vias = uniq(hs.map((h) => str(h.data.via)));
      return `The code ${verb} ${channels.length ? listNames(channels.map((c) => `"${c}"`)) : 'channels'} via ${listNames(vias)} (e.g. ${loc(hs[0])})`;
    },
  },
  'ai-call': {
    priority: 1,
    source: 'parsed AI SDK calls',
    describe: (hs) => {
      const t = topFile(hs);
      const providers = uniq(hs.map((h) => PROVIDER_LABELS[str(h.data.provider)] ?? str(h.data.provider)));
      const ops = uniq(hs.map((h) => str(h.data.operation)).filter(Boolean));
      return `${listNames(providers)} ${ops.length ? `${listNames(ops, 2)} ` : ''}calls are made in ${t.path}${t.others ? ` and ${plural(t.others, 'other file')}` : ''} (${plural(hs.length, 'call site')}, e.g. ${loc(hs[0])})`;
    },
  },
  env: { priority: 1, source: 'parsed environment-variable reads', describe: (hs) => `Configuration is read from environment variables ${listNames(uniq(hs.map((h) => str(h.data.name))), 4)} (e.g. ${loc(hs[0])})` },
  'env-secret': { priority: 1, source: 'parsed environment-variable reads', describe: (hs) => `Secret-like settings (${listNames(uniq(hs.map((h) => str(h.data.name))), 3)}) are read from the environment instead of being hard-coded (e.g. ${loc(hs[0])})` },
  'env-example': { priority: 3, source: 'environment template files', describe: (hs) => `${hs[0].path} documents expected environment variables (${listNames(uniq(hs.map((h) => str(h.data.name))), 4)})` },
  'env-example-secret': {
    priority: 2,
    source: 'environment template files',
    describe: (hs) => `${hs[0].path} expects secrets such as ${listNames(uniq(hs.map((h) => str(h.data.name))), 3)} to be supplied through the environment rather than committed (line ${hs[0].line})`,
  },
  'error-handling': {
    priority: 2,
    source: 'parsed error-handling constructs',
    describe: (hs) => {
      const labels: Record<string, string> = { 'try-catch': 'try/catch', except: 'try/except', throw: 'throw', raise: 'raise', finally: 'finally', 'error-middleware': 'error middleware' };
      const counts = [...groupBy(hs, (h) => str(h.data.kind))].map(([k, v]) => `${v.length} ${labels[k] ?? k}`);
      return `Errors are handled or signalled at ${plural(hs.length, 'site')} (${counts.join(', ')}) across ${plural(filesOf(hs).length, 'file')}, e.g. ${loc(hs[0])}`;
    },
  },
  class: { priority: 2, source: 'parsed class symbols', describe: (hs) => `${plural(hs.length, 'class', 'classes')} ${hs.length === 1 ? 'is' : 'are'} defined, e.g. ${listNames(uniq(hs.map((h) => str(h.data.name))), 3)} (${hs[0].path}:${hs[0].line})` },
  'async-symbol': { priority: 2, source: 'parsed async functions', describe: (hs) => `${plural(hs.length, 'async function')}, e.g. ${listNames(uniq(hs.map((h) => str(h.data.name))), 3)} (${hs[0].path}:${hs[0].line})` },
  'await-call': { priority: 3, source: 'parsed awaited calls', describe: (hs) => `${plural(hs.length, 'awaited call')}, e.g. ${str(hs[0].data.callee)} in ${loc(hs[0])}` },
  component: { priority: 2, source: 'parsed component symbols', describe: (hs) => `${plural(hs.length, 'React component')}, e.g. ${listNames(uniq(hs.map((h) => str(h.data.name))), 3)} (${hs[0].path}:${hs[0].line})` },
  'type-decl': { priority: 2, source: 'parsed type declarations', describe: (hs) => `${plural(hs.length, 'interface/type declaration')}, e.g. ${listNames(uniq(hs.map((h) => str(h.data.name))), 3)} (${hs[0].path}:${hs[0].line})` },
  'internal-import': {
    priority: 2,
    source: 'parsed imports',
    describe: (hs) => `${plural(hs.length, 'internal import')} connect ${plural(uniq(hs.flatMap((h) => [h.path, str(h.data.to)])).length, 'file')}, e.g. ${hs[0].path} imports ${str(hs[0].data.to)} (line ${hs[0].line})`,
  },
  'dynamic-import': { priority: 3, source: 'parsed dynamic imports', describe: (hs) => `Modules are also loaded dynamically (e.g. ${loc(hs[0])})` },
  'resolved-call': { priority: 2, source: 'parsed call graph', describe: (hs) => `${plural(hs.length, 'resolved function-to-function call')}, e.g. ${str(hs[0].data.from)} calls ${str(hs[0].data.to)} (${hs[0].path}:${hs[0].line})` },
  recursion: { priority: 2, source: 'parsed call graph', describe: (hs) => `${str(hs[0].data.name)} calls itself recursively (${hs[0].path}:${hs[0].line})` },
  'node-builtin': { priority: 3, source: 'parsed imports', describe: (hs) => `Node.js built-in modules (${listNames(uniq(hs.map((h) => str(h.data.module))), 4)}) are imported (e.g. ${hs[0].path}:${hs[0].line})` },
  'test-file': {
    priority: 1,
    source: 'test files',
    describe: (hs) => {
      const cases = hs.reduce((n, h) => n + Number(h.data.cases ?? 0), 0);
      const fws = uniq(hs.map((h) => str(h.data.framework)).filter(Boolean));
      return `${plural(hs.length, 'test file')} ${hs.length === 1 ? 'defines' : 'define'} about ${plural(cases, 'test case')}${fws.length ? ` using ${listNames(fws)}` : ''} (e.g. ${hs[0].path})`;
    },
  },
  dockerfile: { priority: 1, source: 'Dockerfiles', describe: (hs) => `${hs[0].path} builds a container image${str(hs[0].data.image) ? ` from ${str(hs[0].data.image)}` : ''} (line ${hs[0].line})${hs.length > 1 ? `; ${plural(filesOf(hs).length, 'Dockerfile')} in total` : ''}` },
  compose: { priority: 1, source: 'compose files', describe: (hs) => `${hs[0].path} defines ${plural(arr(hs[0].data.services).length, 'service')} (${listNames(arr(hs[0].data.services), 4)})` },
  k8s: { priority: 1, source: 'Kubernetes manifests', describe: (hs) => `${hs[0].path} declares Kubernetes ${listNames(uniq(hs.map((h) => str(h.data.kind))))} resources (line ${hs[0].line})` },
  ci: {
    priority: 1,
    source: 'CI configuration',
    describe: (hs) => {
      const jobs = arr(hs[0].data.jobs);
      return `${hs[0].path} defines a ${str(hs[0].data.system)} pipeline${jobs.length ? ` with ${plural(jobs.length, 'job')} (${listNames(jobs, 4)})` : ''}${hs.length > 1 ? `; ${plural(filesOf(hs).length, 'CI file')} in total` : ''}`;
    },
  },
  manifest: { priority: 1, source: 'dependency manifests', describe: (hs) => `Dependencies are declared in ${listNames(filesOf(hs), 4)}` },
  workspaces: { priority: 1, source: 'workspace configuration', describe: (hs) => `${hs[0].path} declares a multi-package workspace${arr(hs[0].data.names).length ? ` (${listNames(arr(hs[0].data.names), 4)})` : ''} (line ${hs[0].line})` },
  layers: { priority: 3, source: 'component layers / directory structure', describe: (hs) => `Code is organised into layers: ${hs.map((h) => `${str(h.data.layer)} (${str(h.data.dir)})`).join(', ')}` },
  'layer-import': { priority: 3, source: 'parsed imports between layers', describe: (hs) => `Imports follow the layering, e.g. ${hs[0].path} imports ${str(hs[0].data.to)} (line ${hs[0].line})` },
  concerns: { priority: 3, source: 'directory structure', describe: (hs) => `Responsibilities are split into separate modules: ${hs.map((h) => `${str(h.data.concern)} (${str(h.data.dir)})`).join(', ')}` },
  repository: {
    priority: 2,
    source: 'naming plus data-access facts',
    describe: (hs) => {
      const h = hs[0];
      const ex = arr(h.data.exports);
      const used = arr(h.data.usedBy);
      return `${str(h.data.name)} (${h.path}) wraps data access${ex.length ? ` behind functions such as ${listNames(ex, 3)}` : ''}${used.length ? ` and is used by ${listNames(used, 2)}` : ''}`;
    },
  },
  'cache-module': {
    priority: 2,
    source: 'naming plus symbols',
    describe: (hs) => {
      const h = hs[0];
      const ex = arr(h.data.exports);
      const used = arr(h.data.usedBy);
      return `${h.path} implements a cache module${ex.length ? ` (${listNames(ex, 3)})` : ''}${used.length ? ` used by ${listNames(used, 2)}` : ''}`;
    },
  },
  'rag-composite': {
    priority: 4,
    source: 'co-occurring retrieval and LLM evidence',
    describe: (hs) => `Retrieval (${str(hs[0].data.retrieval)}) and LLM generation (${str(hs[0].data.llm)}) both appear in this codebase; that they are combined into retrieval-augmented generation is inferred`,
  },
  tech: {
    priority: 4,
    source: 'technologies referenced from source',
    describe: (hs) => {
      const names = uniq(hs.map((h) => str(h.data.techName)));
      const files = filesOf(hs);
      return `${listNames(names)} ${names.length === 1 ? 'is' : 'are'} used in ${listNames(files, 2)}`;
    },
  },
};

const RULE_PRIORITY = 5;

/** signals whose concept reading comes from naming, structure or co-occurrence (always 'inferred') */
const INTERPRETIVE_SIGNALS = new Set(['layers', 'layer-import', 'concerns', 'repository', 'cache-module', 'rag-composite']);

function signalDef(signal: string, rulesById: Map<string, PatternRule>): SignalDef {
  const def = SIGNALS[signal];
  if (def) return def;
  if (signal.startsWith('rule:')) {
    const rule = rulesById.get(signal.slice(5));
    const label = rule?.label ?? 'A matching pattern';
    return { priority: rule?.id === 'console-logging' ? RULE_PRIORITY + 1 : RULE_PRIORITY, source: 'source pattern matches', describe: describeGenericLabel(label) };
  }
  return { priority: 9, source: signal, describe: (hs) => `Evidence at ${loc(hs[0])}` };
}

// ---------------------------------------------------------------------------
// Detection context
// ---------------------------------------------------------------------------

const SYMBOL_SCOPE_KINDS = new Set(['function', 'method', 'class', 'component', 'route-handler', 'variable', 'constant']);

class Detector {
  readonly hits: Hit[] = [];
  readonly files = new Map<string, FileInfo>();
  readonly symbolsById = new Map<string, SymbolInfo>();
  readonly symbolsByPath = new Map<string, SymbolInfo[]>();
  /** resolvedPath -> importer paths */
  readonly importedBy = new Map<string, Set<string>>();
  private readonly lineCache = new Map<string, FileLines>();

  constructor(readonly input: ConceptDetectionInput) {
    for (const pf of input.parsed) {
      this.files.set(pf.path, { path: pf.path, family: familyOf(pf.path, pf.language), isTest: isTestPath(pf.path), parsed: pf });
      for (const s of pf.symbols ?? []) {
        this.symbolsById.set(s.id, s);
        const list = this.symbolsByPath.get(s.path ?? pf.path) ?? [];
        list.push(s);
        this.symbolsByPath.set(s.path ?? pf.path, list);
      }
      for (const im of pf.imports ?? []) {
        if (im.resolvedPath) {
          const set = this.importedBy.get(im.resolvedPath) ?? new Set<string>();
          set.add(pf.path);
          this.importedBy.set(im.resolvedPath, set);
        }
      }
    }
    for (const path of input.contents.keys()) {
      if (!this.files.has(path)) this.files.set(path, { path, family: familyOf(path), isTest: isTestPath(path) });
    }
  }

  lines(path: string): FileLines | null {
    const cached = this.lineCache.get(path);
    if (cached) return cached;
    const text = this.input.contents.get(path);
    const info = this.files.get(path);
    if (text == null || !info) return null;
    const plain = text.split(/\r?\n/);
    const res = info.family ? codeLinesFor(text, info.family, path) : { raw: plain, code: plain, short: plain, bare: plain };
    this.lineCache.set(path, res);
    return res;
  }

  /** Smallest symbol whose range contains the line (functions/classes/variables). */
  enclosing(path: string, line: number): SymbolInfo | null {
    let best: SymbolInfo | null = null;
    for (const s of this.symbolsByPath.get(path) ?? []) {
      if (!SYMBOL_SCOPE_KINDS.has(s.kind)) continue;
      if (s.startLine <= line && line <= s.endLine) {
        if (!best || s.endLine - s.startLine < best.endLine - best.startLine) best = s;
      }
    }
    return best;
  }

  add(concept: CanonicalConceptSlug, signal: string, path: string, line: number, method: Method, opts: { symbolId?: string | null; data?: HitData; techId?: string; endLine?: number } = {}): void {
    if (!path || !Number.isFinite(line) || line < 1) return;
    let symbolId = opts.symbolId ?? null;
    let sym = symbolId ? this.symbolsById.get(symbolId) ?? null : null;
    if (!sym) {
      sym = this.enclosing(path, line);
      symbolId = sym?.id ?? symbolId;
    }
    this.hits.push({
      concept: `concept:${concept}`,
      signal,
      path,
      line: Math.floor(line),
      endLine: opts.endLine,
      symbolId,
      symbolName: sym ? sym.qualifiedName || sym.name : null,
      method,
      techId: opts.techId,
      data: opts.data ?? {},
    });
  }

  hasConcept(slug: CanonicalConceptSlug, exceptSignal?: string): boolean {
    const id = `concept:${slug}`;
    return this.hits.some((h) => h.concept === id && h.signal !== exceptSignal);
  }
}

// ---------------------------------------------------------------------------
// 1. Deterministic parser facts
// ---------------------------------------------------------------------------

const SQL_VIAS = new Set(['sqlite', 'better-sqlite3', 'sqlite3', 'node:sqlite', 'pg', 'postgres', 'mysql', 'mysql2', 'psycopg', 'psycopg2', 'asyncpg', 'duckdb', 'mssql', 'knex']);
const SQLITE_VIAS = new Set(['sqlite', 'better-sqlite3', 'sqlite3', 'node:sqlite', 'aiosqlite']);
const ORM_VIAS = new Set(['prisma', 'sqlalchemy', 'sequelize', 'typeorm', 'django', 'peewee', 'sqlmodel', 'drizzle', 'mikro-orm', 'tortoise']);
const KV_VIAS = new Set(['redis', 'ioredis', 'memcached', 'dynamodb']);
const SQL_STATEMENT_RE = /^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|WITH|REPLACE|UPSERT|BEGIN|COMMIT|PRAGMA)\b/i;
const PLACEHOLDER_RE = /(\?|\$\d+|%s|%\(\w+\)s|(^|[\s(,=])[:@][a-zA-Z_]\w*)/;
const BROKER_VIAS = new Set(['kafka', 'rabbitmq', 'amqp', 'sqs', 'pubsub', 'nats', 'kinesis', 'redis']);
const STREAM_VIAS = new Set(['kafka', 'kinesis']);
const QUEUE_VIAS = new Set(['sqs', 'rabbitmq', 'amqp', 'celery', 'bull', 'bullmq']);
const PY_WEB = new Set(['flask', 'fastapi', 'django', 'aiohttp', 'starlette', 'tornado', 'sanic']);
const CLIENT_VIAS = new Set(['fetch', 'axios', 'xhr', 'ky', 'jquery']);
const ORCHESTRATORS = new Set(['airflow', 'prefect', 'dagster', 'luigi']);

function collectParsedFacts(d: Detector): void {
  const allRoutes: { method: string; path: string; file: string; line: number }[] = [];
  for (const pf of d.input.parsed) {
    for (const r of pf.routes ?? []) if (r.method !== 'WS') allRoutes.push({ method: r.method.toUpperCase(), path: r.path, file: pf.path, line: r.line });
  }
  const restLike = isRestLike(allRoutes);

  for (const pf of d.input.parsed) {
    const info = d.files.get(pf.path);
    const family = info?.family ?? null;
    const test = info?.isTest ?? false;

    // --- routes -------------------------------------------------------------
    for (const r of pf.routes ?? []) {
      const data: HitData = { method: r.method.toUpperCase(), routePath: r.path, framework: r.framework };
      const opts = { symbolId: r.handlerSymbolId, data };
      d.add('http', 'route', pf.path, r.line, 'deterministic', opts);
      if (restLike && r.method !== 'WS') d.add('rest-api', 'route', pf.path, r.line, 'deterministic', opts);
      if (r.framework === 'express') d.add('express-framework', 'route', pf.path, r.line, 'deterministic', opts);
      if (PY_WEB.has(r.framework)) d.add('python-web-frameworks', 'route', pf.path, r.line, 'deterministic', opts);
      const mw = (r.middleware ?? []).filter(Boolean);
      if (mw.length) {
        const endpoint = `${r.method.toUpperCase()} ${r.path}`;
        d.add('middleware', 'route-middleware', pf.path, r.line, 'deterministic', { data: { names: mw, endpoint } });
        const val = mw.filter((m) => /valid|schema|sanitiz/i.test(m));
        if (val.length) d.add('input-validation', 'route-validation', pf.path, r.line, 'deterministic', { data: { names: val, endpoint } });
        const auth = mw.filter((m) => /auth|jwt|login|session|passport|token|require_?user|ensure_?logged/i.test(m));
        if (auth.length) d.add('authentication', 'route-auth', pf.path, r.line, 'deterministic', { data: { names: auth, endpoint } });
        const lim = mw.filter((m) => /limit|throttl/i.test(m));
        if (lim.length) d.add('rate-limiting', 'route-auth', pf.path, r.line, 'deterministic', { data: { names: lim, endpoint } });
      }
    }

    // --- early-exit branches with HTTP status codes ------------------------------
    for (const b of pf.branches ?? []) {
      const status = b.statusCode;
      if (!status) continue;
      const data = { status, condition: b.condition };
      if (status === 400 || status === 422) d.add('input-validation', 'status-branch', pf.path, b.line, 'deterministic', { symbolId: b.symbolId, data });
      else if (status === 401) d.add('authentication', 'status-branch', pf.path, b.line, 'deterministic', { symbolId: b.symbolId, data });
      else if (status === 403) d.add('authorization', 'status-branch', pf.path, b.line, 'deterministic', { symbolId: b.symbolId, data });
      else if (status === 429) d.add('rate-limiting', 'status-branch', pf.path, b.line, 'deterministic', { symbolId: b.symbolId, data });
    }

    // --- data access -------------------------------------------------------------
    for (const a of pf.dataAccess ?? []) {
      const via = (a.via ?? '').toLowerCase();
      const stmt = a.statement ?? '';
      const isSql = SQL_VIAS.has(via) || SQL_STATEMENT_RE.test(stmt);
      const data: HitData = { via: a.via, target: a.target ?? undefined, kind: a.kind, statement: stmt ? truncate(stmt, 80) : undefined };
      const opts = { symbolId: a.fromSymbolId, data };
      if (isSql) {
        d.add('sql', 'sql-access', pf.path, a.line, 'deterministic', opts);
        d.add('relational-databases', 'sql-access', pf.path, a.line, 'deterministic', opts);
        if (stmt && SQL_STATEMENT_RE.test(stmt) && PLACEHOLDER_RE.test(stmt)) d.add('sql-injection', 'sql-param', pf.path, a.line, 'deterministic', opts);
        if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(stmt)) d.add('database-transactions', 'transaction', pf.path, a.line, 'deterministic', { symbolId: a.fromSymbolId, data: { callee: `"${truncate(stmt, 20)}"`, targets: [] } });
      }
      if (SQLITE_VIAS.has(via)) d.add('sqlite', 'sqlite-access', pf.path, a.line, 'deterministic', opts);
      if (ORM_VIAS.has(via)) {
        d.add('orm', 'orm-access', pf.path, a.line, 'deterministic', opts);
        d.add('relational-databases', 'orm-access', pf.path, a.line, 'deterministic', opts);
      }
      if (KV_VIAS.has(via)) d.add('key-value-stores', 'kv-access', pf.path, a.line, 'deterministic', opts);
      if (via === 'pandas' || via === 'polars') d.add('dataframes', 'dataframe-access', pf.path, a.line, 'deterministic', opts);
    }

    // --- transactions from calls ---------------------------------------------------
    for (const c of pf.calls ?? []) {
      const callee = c.callee ?? '';
      if (/(^|\.)\$?transaction$|(^|\.)atomic$|(^|\.)begin_nested$|^(session|db|conn|connection|engine|tx|trx)\.begin$|^(self\.)?(session|db|conn|connection|tx|trx)\.(commit|rollback)$/i.test(callee)) {
        const sym = (c.fromSymbolId ? d.symbolsById.get(c.fromSymbolId) : null) ?? d.enclosing(pf.path, c.line);
        const lo = sym ? sym.startLine : c.line;
        const hi = sym ? sym.endLine : c.line + 40;
        const targets = uniq((pf.dataAccess ?? []).filter((a) => a.kind === 'write' && a.target && a.line >= lo && a.line <= Math.max(hi, c.line + 40)).map((a) => a.target as string));
        d.add('database-transactions', 'transaction', pf.path, c.line, 'deterministic', { symbolId: sym?.id ?? c.fromSymbolId, data: { callee, targets } });
      }
      if (c.isAwait && !test) d.add('asynchronous-programming', 'await-call', pf.path, c.line, 'deterministic', { symbolId: c.fromSymbolId, data: { callee } });
      if (c.resolvedSymbolId && c.fromSymbolId) {
        const from = d.symbolsById.get(c.fromSymbolId);
        const to = d.symbolsById.get(c.resolvedSymbolId);
        if (from && to && !test) {
          if (from.id === to.id) d.add('functions-and-call-stack', 'recursion', pf.path, c.line, 'deterministic', { symbolId: from.id, data: { name: from.qualifiedName || from.name } });
          else d.add('functions-and-call-stack', 'resolved-call', pf.path, c.line, 'deterministic', { symbolId: from.id, data: { from: from.qualifiedName || from.name, to: to.qualifiedName || to.name } });
        }
      }
    }

    // --- HTTP calls -------------------------------------------------------------------
    for (const h of pf.httpCalls ?? []) {
      if (test) continue;
      const via = (h.via ?? '').toLowerCase();
      const endpoint = h.url ? `${h.method ? `${h.method.toUpperCase()} ` : ''}${truncate(h.url, 60)}` : '';
      const data: HitData = { via: h.via, endpoint };
      d.add('http', 'http-call', pf.path, h.line, 'deterministic', { symbolId: h.fromSymbolId, data });
      if (CLIENT_VIAS.has(via) && (family === 'js' || family === 'html')) d.add('fetch-and-ajax', 'http-call', pf.path, h.line, 'deterministic', { symbolId: h.fromSymbolId, data });
      const host = externalHost(h.url);
      if (host) d.add('client-server-model', 'external-http', pf.path, h.line, 'deterministic', { symbolId: h.fromSymbolId, data: { host } });
    }

    // --- UI handlers ------------------------------------------------------------------
    for (const u of pf.uiHandlers ?? []) {
      if (test) continue;
      d.add('dom-and-events', 'ui-handler', pf.path, u.line, 'deterministic', { symbolId: u.handlerSymbolId, data: { event: u.event, element: u.element ?? undefined } });
    }

    // --- CLI / jobs / messaging / AI --------------------------------------------------------
    for (const c of pf.cliCommands ?? []) d.add('cli-applications', 'cli', pf.path, c.line, 'deterministic', { symbolId: c.handlerSymbolId, data: { name: c.name, framework: c.framework } });
    for (const j of pf.jobs ?? []) {
      const fw = (j.framework ?? '').toLowerCase();
      const data = { name: j.name, schedule: j.schedule ?? undefined, framework: j.framework };
      if (ORCHESTRATORS.has(fw)) d.add('workflow-orchestration', 'job', pf.path, j.line, 'deterministic', { symbolId: j.handlerSymbolId, data });
      if (fw === 'github-actions') d.add('ci-cd', 'job', pf.path, j.line, 'deterministic', { symbolId: j.handlerSymbolId, data });
      if (fw === 'celery') d.add('queues-and-backpressure', 'job', pf.path, j.line, 'deterministic', { symbolId: j.handlerSymbolId, data });
    }
    for (const m of pf.messaging ?? []) {
      if (test) continue;
      const via = (m.via ?? '').toLowerCase();
      const opts = { symbolId: m.fromSymbolId, data: { kind: m.kind, channel: m.channel ?? undefined, via: m.via } };
      d.add('event-driven-architecture', 'messaging', pf.path, m.line, 'deterministic', opts);
      if (BROKER_VIAS.has(via)) d.add('message-brokers', 'messaging', pf.path, m.line, 'deterministic', opts);
      if (STREAM_VIAS.has(via)) d.add('batch-vs-streaming', 'messaging', pf.path, m.line, 'deterministic', opts);
      if (QUEUE_VIAS.has(via)) d.add('queues-and-backpressure', 'messaging', pf.path, m.line, 'deterministic', opts);
    }
    for (const a of pf.aiCalls ?? []) {
      if (test) continue;
      const provider = (a.provider ?? '').toLowerCase();
      const op = (a.operation ?? '').toLowerCase();
      const opts = { symbolId: a.fromSymbolId, data: { provider: a.provider, operation: a.operation ?? undefined } };
      if (/embed/.test(op) || provider === 'sentence-transformers') d.add('embeddings', 'ai-call', pf.path, a.line, 'deterministic', opts);
      else if (provider === 'langgraph') d.add('agent-orchestration-graphs', 'ai-call', pf.path, a.line, 'deterministic', opts);
      else if (/rerank/.test(op)) d.add('reranking', 'ai-call', pf.path, a.line, 'deterministic', opts);
      else d.add('large-language-models', 'ai-call', pf.path, a.line, 'deterministic', opts);
    }

    // --- environment variables -----------------------------------------------------------
    if (!test) {
      for (const e of pf.envVars ?? []) {
        d.add('configuration-and-environment', 'env', pf.path, e.line, 'deterministic', { data: { name: e.name } });
        if (SECRET_NAME_RE.test(e.name)) d.add('secrets-management', 'env-secret', pf.path, e.line, 'deterministic', { data: { name: e.name } });
      }
    }

    // --- error handling ----------------------------------------------------------------------
    for (const e of pf.errorHandling ?? []) {
      if (test) continue;
      const opts = { symbolId: e.symbolId, data: { kind: e.kind } };
      if (e.kind === 'error-middleware') {
        d.add('error-handling', 'error-middleware', pf.path, e.line, 'deterministic', opts);
        d.add('middleware', 'error-middleware', pf.path, e.line, 'deterministic', opts);
      } else {
        d.add('error-handling', 'error-handling', pf.path, e.line, 'deterministic', opts);
      }
    }

    // --- symbols -------------------------------------------------------------------------------
    if (!test) {
      for (const s of pf.symbols ?? []) {
        const opts = { symbolId: s.id, data: { name: s.qualifiedName || s.name } };
        if (s.kind === 'class') d.add('classes-and-objects', 'class', pf.path, s.startLine, 'deterministic', opts);
        if (s.kind === 'component') d.add('react-components', 'component', pf.path, s.startLine, 'deterministic', opts);
        if ((s.kind === 'interface' || s.kind === 'type') && family === 'js') d.add('type-systems', 'type-decl', pf.path, s.startLine, 'deterministic', opts);
        if (s.isAsync && (s.kind === 'function' || s.kind === 'method' || s.kind === 'route-handler')) d.add('asynchronous-programming', 'async-symbol', pf.path, s.startLine, 'deterministic', opts);
      }
    }

    // --- imports ---------------------------------------------------------------------------------
    for (const im of pf.imports ?? []) {
      if (im.typeOnly) continue;
      if (im.resolvedPath && !test) d.add('modules-and-imports', 'internal-import', pf.path, im.line, 'deterministic', { data: { to: im.resolvedPath } });
      if (im.isDynamic || im.kind === 'dynamic') d.add('modules-and-imports', 'dynamic-import', pf.path, im.line, 'deterministic', {});
      if (family === 'js' && im.isExternal && (im.specifier.startsWith('node:') || isNodeBuiltin(im.packageName ?? im.specifier))) {
        d.add('nodejs-runtime', 'node-builtin', pf.path, im.line, 'deterministic', { data: { module: im.specifier.replace(/^node:/, '') } });
      }
    }
  }

  matchClientServer(d, allRoutes);
}

function externalHost(url: string | null): string | null {
  if (!url) return null;
  const m = /^(https?:)?\/\/([^/:?#'"`$]+)/i.exec(url.trim());
  if (!m) return null;
  const host = m[2].toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '[::1]') return null;
  return host;
}

/** Turn a route path into a regex ("/api/tasks/:id" -> ^/api/tasks/[^/]+/?$). */
function routeRegex(path: string): RegExp | null {
  if (!path.startsWith('/')) return null;
  const pattern = path
    .split('/')
    .map((seg) => (/^(:\w+\??|\{[^}]+\}|<[^>]+>|\*)$/.test(seg) ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  try {
    return new RegExp(`^${pattern}/?$`);
  } catch {
    return null;
  }
}

/** Normalise a client URL for matching: drop local origin, query, template holes. */
function normaliseClientUrl(url: string): string | null {
  let u = url.trim().replace(/^['"`]|['"`]$/g, '');
  u = u.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, '');
  u = u.replace(/^\$\{[^}]*\}/, ''); // `${API_BASE}/tasks`
  if (!u.startsWith('/')) return null;
  u = u.split(/[?#]/)[0];
  u = u.replace(/\$\{[^}]*\}/g, 'X').replace(/\{[^}]*\}/g, 'X');
  return u;
}

function matchClientServer(d: Detector, routes: { method: string; path: string; file: string; line: number }[]): void {
  if (routes.length === 0) return;
  const compiled = routes.map((r) => ({ ...r, re: routeRegex(r.path) })).filter((r) => r.re);
  for (const pf of d.input.parsed) {
    if (isTestPath(pf.path)) continue;
    for (const h of pf.httpCalls ?? []) {
      if (!h.url) continue;
      const u = normaliseClientUrl(h.url);
      if (!u) continue;
      const method = (h.method ?? 'GET').toUpperCase();
      const match =
        compiled.find((r) => r.re!.test(u) && (r.method === method || r.method === 'ALL')) ??
        (h.method ? undefined : compiled.find((r) => r.re!.test(u)));
      if (match && match.file !== pf.path) {
        d.add('client-server-model', 'client-server', pf.path, h.line, 'deterministic', {
          symbolId: h.fromSymbolId,
          data: { endpoint: `${match.method} ${match.path}`, serverPath: match.file },
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Configuration / infrastructure files (deterministic reads)
// ---------------------------------------------------------------------------

function lineOf(lines: string[], re: RegExp, fallback = 1): number {
  const i = lines.findIndex((l) => re.test(l));
  return i >= 0 ? i + 1 : fallback;
}

function safeYaml(text: string): unknown {
  try {
    return parseYaml(text, { maxAliasCount: 50 });
  } catch {
    return null;
  }
}

function collectConfigFacts(d: Detector): void {
  for (const [path, text] of d.input.contents) {
    const lines = text.split(/\r?\n/);
    const base = basename(path);

    if (DOCKERFILE_RE.test(path)) {
      const fromIdx = lines.findIndex((l) => /^\s*FROM\s+\S+/i.test(l));
      const image = fromIdx >= 0 ? /^\s*FROM\s+(\S+)/i.exec(lines[fromIdx])?.[1] : undefined;
      d.add('containers', 'dockerfile', path, fromIdx >= 0 ? fromIdx + 1 : 1, 'deterministic', { data: { image } });
      continue;
    }

    if (COMPOSE_RE.test(path)) {
      const doc = safeYaml(text) as { services?: Record<string, unknown> } | null;
      const services = doc && typeof doc === 'object' && doc.services && typeof doc.services === 'object' ? Object.keys(doc.services) : [];
      if (services.length) {
        const line = lineOf(lines, /^services\s*:/);
        d.add('container-orchestration', 'compose', path, line, 'deterministic', { data: { services } });
        d.add('containers', 'compose', path, line, 'deterministic', { data: { services } });
      }
      continue;
    }

    const ci = ciSystem(path);
    if (ci) {
      let jobs: string[] = [];
      if (/\.ya?ml$/i.test(path)) {
        const doc = safeYaml(text) as { jobs?: Record<string, unknown> } | null;
        if (doc && typeof doc === 'object' && doc.jobs && typeof doc.jobs === 'object') jobs = Object.keys(doc.jobs);
      }
      d.add('ci-cd', 'ci', path, lineOf(lines, /^(jobs|stages|pipeline|workflows)\s*:|^\s*pipeline\s*\{/), 'deterministic', { data: { system: ci, jobs } });
      continue;
    }

    if (/\.ya?ml$/i.test(path) && /^\s*apiVersion\s*:/m.test(text)) {
      if (base.toLowerCase() === 'chart.yaml') {
        d.add('container-orchestration', 'k8s', path, lineOf(lines, /^\s*apiVersion\s*:/), 'deterministic', { data: { kind: 'Helm chart' } });
        continue;
      }
      lines.forEach((l, i) => {
        const m = /^\s*kind\s*:\s*(Deployment|StatefulSet|DaemonSet|Service|Pod|Job|CronJob|Ingress|ReplicaSet)\b/.exec(l);
        if (m) d.add('container-orchestration', 'k8s', path, i + 1, 'deterministic', { data: { kind: m[1] } });
      });
      continue;
    }

    if (MANIFEST_RE.test(path)) collectManifest(d, path, base, text, lines);
    else if (/(^|\/)(pnpm-workspace\.yaml|lerna\.json|nx\.json|turbo\.json|rush\.json)$/i.test(path)) {
      d.add('monorepos', 'workspaces', path, 1, 'deterministic', { data: { names: [] } });
    } else if (ENV_EXAMPLE_RE.test(path)) {
      lines.forEach((l, i) => {
        const m = /^\s*(?:export\s+)?([A-Z][A-Z0-9_]{1,})\s*=/.exec(l);
        if (!m) return;
        d.add('configuration-and-environment', 'env-example', path, i + 1, 'deterministic', { data: { name: m[1] } });
        if (SECRET_NAME_RE.test(m[1])) d.add('secrets-management', 'env-example-secret', path, i + 1, 'deterministic', { data: { name: m[1] } });
      });
    }
  }
}

function collectManifest(d: Detector, path: string, base: string, text: string, lines: string[]): void {
  const lower = base.toLowerCase();
  if (lower === 'package.json') {
    let pkg: { dependencies?: object; devDependencies?: object; workspaces?: unknown } | null = null;
    try {
      pkg = JSON.parse(text);
    } catch {
      pkg = null;
    }
    if (!pkg || typeof pkg !== 'object') return;
    if (pkg.dependencies || pkg.devDependencies) {
      d.add('package-management', 'manifest', path, lineOf(lines, /"(dev)?[dD]ependencies"\s*:/), 'deterministic', { data: { ecosystem: 'npm' } });
    }
    const ws = Array.isArray(pkg.workspaces)
      ? pkg.workspaces
      : pkg.workspaces && typeof pkg.workspaces === 'object' && Array.isArray((pkg.workspaces as { packages?: unknown }).packages)
        ? (pkg.workspaces as { packages: unknown[] }).packages
        : null;
    if (ws && ws.length) {
      d.add('monorepos', 'workspaces', path, lineOf(lines, /"workspaces"\s*:/), 'deterministic', { data: { names: ws.filter((x): x is string => typeof x === 'string') } });
    }
    return;
  }
  if (lower === 'pyproject.toml') {
    const depLine = lineOf(lines, /^\s*(dependencies\s*=|\[tool\.poetry\.dependencies\]|\[project\.optional-dependencies\]|\[dependency-groups\])/, 0);
    if (depLine) d.add('package-management', 'manifest', path, depLine, 'deterministic', { data: { ecosystem: 'pypi' } });
    const wsLine = lineOf(lines, /^\s*\[tool\.uv\.workspace\]/, 0);
    if (wsLine) d.add('monorepos', 'workspaces', path, wsLine, 'deterministic', { data: { names: [] } });
    return;
  }
  if (/^requirements[\w.-]*\.txt$/i.test(base)) {
    const idx = lines.findIndex((l) => /^\s*[A-Za-z0-9][\w.-]*/.test(l) && !/^\s*#/.test(l));
    if (idx >= 0) d.add('package-management', 'manifest', path, idx + 1, 'deterministic', { data: { ecosystem: 'pypi' } });
    return;
  }
  const re = lower === 'pipfile' ? /^\s*\[packages\]/ : lower.startsWith('setup.') ? /install_requires/ : /^\s*dependencies\s*:/;
  const line = lineOf(lines, re, 0);
  if (line) d.add('package-management', 'manifest', path, line, 'deterministic', { data: { ecosystem: lower.startsWith('environment') ? 'conda' : 'pypi' } });
}

// ---------------------------------------------------------------------------
// 3. Technologies actually used
// ---------------------------------------------------------------------------

function collectTechnologies(d: Detector): void {
  for (const t of d.input.technologies) {
    if (!t.used) continue; // declared-only: no claim (FR-11 / AC-07)
    const concepts = (t.conceptIds ?? []).filter((c) => CANONICAL_CONCEPT_IDS.has(c));
    if (concepts.length === 0) continue;
    const sites: { path: string; line: number }[] = [];
    for (const s of t.usageSites ?? []) {
      if (!s.path) continue;
      const line = s.startLine ?? locateTechLine(d, s.path, t);
      if (line) sites.push({ path: s.path, line });
      if (sites.length >= 5) break;
    }
    if (sites.length === 0) continue;
    for (const c of concepts) {
      for (const s of sites) {
        d.add(c.slice('concept:'.length) as CanonicalConceptSlug, 'tech', s.path, s.line, 'deterministic', { techId: t.id, data: { techName: t.name } });
      }
    }
  }
}

/** Find the import/require line for a technology when the usage site has no line. */
function locateTechLine(d: Detector, path: string, t: TechnologyInstance): number | null {
  const lines = d.lines(path)?.raw;
  if (!lines) return null;
  const slug = t.id.replace(/^tech:/, '').toLowerCase();
  const tokens = uniq([slug, t.name.toLowerCase()]).filter((x) => x.length >= 2);
  const idx = lines.findIndex((l) => /\b(import|require|from)\b/.test(l) && tokens.some((tok) => l.toLowerCase().includes(tok)));
  return idx >= 0 ? idx + 1 : null;
}

// ---------------------------------------------------------------------------
// 4a. Heuristic source-pattern rules
// ---------------------------------------------------------------------------

/** Rules with comment-evidence dependencies run after the rules they depend on. */
const ORDERED_RULES: PatternRule[] = [
  ...PATTERN_RULES.filter((r) => !r.commentEvidenceWith?.length),
  ...PATTERN_RULES.filter((r) => r.commentEvidenceWith?.length),
];

const multilineCache = new WeakMap<RegExp, RegExp>();
function multiline(re: RegExp): RegExp {
  let m = multilineCache.get(re);
  if (!m) {
    m = new RegExp(re.source, re.flags.replace(/[gy]/g, '') + (re.flags.includes('m') ? '' : 'm'));
    multilineCache.set(re, m);
  }
  return m;
}

function collectPatternRules(d: Detector): void {
  const perRule = new Map<string, number>();
  /** path -> ids of rules that matched real code (not comments) in that file */
  const codeHitRules = new Map<string, Set<string>>();
  const paths = [...d.files.values()].filter((f) => f.family && d.input.contents.has(f.path)).sort((a, b) => a.path.localeCompare(b.path));
  for (const f of paths) {
    const lines = d.lines(f.path);
    if (!lines) continue;
    const texts = {
      raw: lines.raw.join('\n'),
      all: lines.code.join('\n'),
      short: lines.short.join('\n'),
      bare: lines.bare.join('\n'),
    };
    for (const rule of ORDERED_RULES) {
      const scope = rule.scope ?? 'source';
      if (scope === 'source' && f.isTest) continue;
      if (scope === 'test' && !f.isTest) continue;
      if (!(rule.langs ?? ['js', 'py']).includes(f.family!)) continue;
      if (rule.pathPattern && !rule.pathPattern.test(f.path)) continue;
      if ((perRule.get(rule.id) ?? 0) >= MAX_HITS_PER_RULE) continue;
      const withComments = rule.includeComments || (rule.commentEvidenceWith ?? []).some((id) => codeHitRules.get(f.path)?.has(id));
      const codeView = rule.strings === 'all' ? lines.code : rule.strings === 'short' ? lines.short : lines.bare;
      const codeViewText = rule.strings === 'all' ? texts.all : rule.strings === 'short' ? texts.short : texts.bare;
      const source = withComments ? lines.raw : codeView;
      if (!multiline(rule.pattern).test(withComments ? texts.raw : codeViewText)) continue;
      let inFile = 0;
      for (let i = 0; i < source.length && inFile < (rule.maxPerFile ?? 3); i++) {
        if (!source[i] || !rule.pattern.test(source[i]) || rule.exclude?.test(source[i])) continue;
        inFile++;
        perRule.set(rule.id, (perRule.get(rule.id) ?? 0) + 1);
        if (!rule.includeComments && codeView[i] && rule.pattern.test(codeView[i])) {
          const set = codeHitRules.get(f.path) ?? new Set<string>();
          set.add(rule.id);
          codeHitRules.set(f.path, set);
        }
        for (const c of rule.concepts) d.add(c, `rule:${rule.id}`, f.path, i + 1, 'heuristic', { data: { excerpt: truncate(lines.raw[i], 80) } });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 4b. Structural heuristics: tests, layers, repositories, cache modules
// ---------------------------------------------------------------------------

const TEST_CASE_RE = /^\s*(it|test)(\.(each|only|skip|concurrent)\b[^(]*\([^)]*\))?\s*\(\s*['"`]|^\s*(async\s+)?def\s+test_\w*\s*\(/;
const TEST_FRAMEWORKS: [RegExp, string][] = [
  [/^vitest/, 'Vitest'], [/^(jest|@jest\/)/, 'Jest'], [/^mocha$/, 'Mocha'], [/^node:test$/, 'node:test'], [/^ava$/, 'AVA'],
  [/^pytest$/, 'pytest'], [/^unittest/, 'unittest'], [/^@playwright\/test$/, 'Playwright'], [/^cypress$/, 'Cypress'],
];

/** Content fallback when parsed imports are unavailable. */
function testFrameworkFromText(text: string, family: LangFamily): string {
  if (family === 'py') return /^\s*(import|from)\s+pytest\b/m.test(text) ? 'pytest' : /unittest\.TestCase|^\s*import\s+unittest\b/m.test(text) ? 'unittest' : '';
  const m = /(?:from\s+|require\(\s*)['"](vitest|node:test|@jest\/globals|jest|mocha|ava|@playwright\/test)['"]/.exec(text);
  return m ? TEST_FRAMEWORKS.find(([re]) => re.test(m[1]))?.[1] ?? '' : '';
}

function collectTests(d: Detector): void {
  for (const f of d.files.values()) {
    if (!f.isTest || !f.family || f.family === 'sql' || f.family === 'html') continue;
    const lines = d.lines(f.path);
    if (!lines) continue;
    let first = 0;
    let cases = 0;
    lines.code.forEach((l, i) => {
      if (TEST_CASE_RE.test(l)) {
        cases++;
        if (!first) first = i + 1;
      }
    });
    if (!cases) continue;
    let framework = '';
    for (const im of f.parsed?.imports ?? []) {
      const name = im.packageName ?? im.specifier;
      const hit = TEST_FRAMEWORKS.find(([re]) => re.test(name));
      if (hit) {
        framework = hit[1];
        break;
      }
    }
    if (!framework) framework = testFrameworkFromText(lines.code.join('\n'), f.family);
    d.add('unit-testing', 'test-file', f.path, first, 'deterministic', { data: { cases, framework } });
  }
}

type Bucket = 'interface' | 'presentation' | 'logic' | 'data' | 'middleware' | 'config';

const BUCKET_LABEL: Record<Bucket, string> = {
  interface: 'HTTP/API interface',
  presentation: 'presentation (UI)',
  logic: 'application/domain logic',
  data: 'data access',
  middleware: 'cross-cutting middleware',
  config: 'configuration',
};

const DIR_BUCKETS: [RegExp, Bucket][] = [
  [/^(routes?|controllers?|handlers?|api|endpoints|views|resources|routers?)$/i, 'interface'],
  [/^(services?|usecases?|use-cases|domain|core|logic|business|interactors?)$/i, 'logic'],
  [/^(db|database|repositories|repository|repos|dal|data|models?|persistence|stores?|dao|entities)$/i, 'data'],
  [/^(components|pages|ui|frontend|client|web|screens|widgets)$/i, 'presentation'],
  [/^(middlewares?)$/i, 'middleware'],
  [/^(config|configs|settings)$/i, 'config'],
];

const UNIT_MANIFESTS = ['package.json', 'pyproject.toml', 'requirements.txt', 'setup.py', 'Dockerfile', 'go.mod', 'Cargo.toml'];

/**
 * Layer bucket of a file from its directory names. A directory that has its own
 * manifest (or one between it and the file) is a separately built unit/package,
 * not a layer — e.g. services/worker/ in a monorepo is not an "application layer".
 */
function bucketOfPath(path: string, allPaths: ReadonlySet<string>): { bucket: Bucket; dir: string } | null {
  const segs = path.split('/').slice(0, -1);
  const hasManifest = (dir: string) => UNIT_MANIFESTS.some((m) => allPaths.has(`${dir}/${m}`));
  for (let i = segs.length - 1; i >= 0; i--) {
    const hit = DIR_BUCKETS.find(([re]) => re.test(segs[i]));
    if (!hit) continue;
    for (let j = i; j < segs.length; j++) if (hasManifest(segs.slice(0, j + 1).join('/'))) return null;
    return { bucket: hit[1], dir: segs.slice(0, i + 1).join('/') };
  }
  return null;
}

interface Outline {
  /** exported / top-level names in source order */
  names: string[];
  classes: { name: string; line: number; id?: string }[];
  firstLine: number;
}

const TOP_LEVEL_DEF_RES: RegExp[] = [
  /^export\s+(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/,
  /^export\s+(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/,
  /^(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/,
  /^(?:async\s+)?def\s+([A-Za-z_]\w*)/,
  /^class\s+([A-Za-z_]\w*)/,
];

/**
 * Exports / top-level definitions of a file: parsed facts when available,
 * otherwise a conservative scan of top-level (column 0) definitions.
 */
function outlineOf(d: Detector, path: string): Outline {
  const pf = d.files.get(path)?.parsed;
  const syms = (d.symbolsByPath.get(path) ?? []).filter((s) => s.startLine >= 1).sort((a, b) => a.startLine - b.startLine);
  if (pf && syms.length) {
    const exported = (pf.exports ?? []).filter((e) => e !== 'default' && e !== '*');
    const names = exported.length ? exported : syms.filter((s) => !s.parentId && s.kind !== 'variable').map((s) => s.name);
    return {
      names: uniq(names).slice(0, 6),
      classes: syms.filter((s) => s.kind === 'class').map((s) => ({ name: s.name, line: s.startLine, id: s.id })),
      firstLine: syms[0].startLine,
    };
  }
  const lines = d.lines(path)?.code ?? [];
  const names: string[] = [];
  const classes: Outline['classes'] = [];
  let firstLine = 0;
  lines.forEach((l, i) => {
    for (const re of TOP_LEVEL_DEF_RES) {
      const m = re.exec(l);
      if (!m) continue;
      if (!firstLine) firstLine = i + 1;
      if (!m[1].startsWith('_')) names.push(m[1]);
      if (/^(export\s+)?class\s/.test(l)) classes.push({ name: m[1], line: i + 1 });
      break;
    }
    const cjs = /^module\.exports\s*=\s*\{([^}]*)\}/.exec(l);
    if (cjs) names.push(...cjs[1].split(',').map((x) => x.split(':')[0].trim()).filter((x) => /^[A-Za-z_$][\w$]*$/.test(x)));
  });
  return { names: uniq(names).slice(0, 6), classes, firstLine: firstLine || 1 };
}

/** Files that import `path` (parsed resolution, else a text match on the module stem). */
function importersOf(d: Detector, path: string): string[] {
  const parsed = [...(d.importedBy.get(path) ?? [])];
  if (parsed.length) return parsed.filter((p) => !isTestPath(p));
  const stem = basename(path).replace(/\.[^.]+$/, '');
  if (stem.length < 3 || stem === 'index') return [];
  const esc = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(from\\s+['"][^'"]*\\/${esc}(\\.[cm]?[jt]s)?['"]|require\\(\\s*['"][^'"]*\\/${esc}(\\.[cm]?js)?['"]|^\\s*from\\s+[\\w.]*\\b${esc}\\s+import\\b|^\\s*import\\s+[\\w.]*\\b${esc}\\b)`, 'm');
  const out: string[] = [];
  for (const [p, text] of d.input.contents) {
    if (p === path || isTestPath(p) || !d.files.get(p)?.family) continue;
    if (re.test(text)) out.push(p);
  }
  return out;
}

function firstSymbolLine(d: Detector, path: string): number {
  const syms = (d.symbolsByPath.get(path) ?? []).filter((s) => s.startLine >= 1).sort((a, b) => a.startLine - b.startLine);
  return syms[0]?.startLine ?? 1;
}

/** components / directories that are not application layers (tooling, evaluation, tests, docs, entry scripts) */
const NON_LAYER_NAME = /^(tests?|__tests__|spec|specs|e2e|evals?|evaluation|benchmarks?|bench|scripts?|tools?|tooling|bin|cli|cmd|commands?|examples?|samples?|fixtures?|docs?|notebooks?|migrations?|seeds?|config|configs|settings)$/i;

interface LayerEntry {
  dir: string;
  path: string;
  line: number;
  files: Set<string>;
  /** part of an upper -> logic -> data chain confirmed by imports */
  inChain?: boolean;
}

/**
 * Layer roles backed by facts, not names alone: an interface layer must define HTTP routes, a
 * presentation layer must handle UI events or define components, a data layer must access data
 * (parsed SQL/ORM/store calls); a logic layer must be named like one (services/, domain/ ...) or sit
 * between the interface and data layers in the import graph. Tooling, evaluation, CLI and test
 * code never counts as a layer.
 */
function strongLayers(d: Detector, groups: { name: string; dir: string; files: string[] }[]): Map<Bucket, LayerEntry> {
  const out = new Map<Bucket, LayerEntry>();
  const facts = (files: string[]) => {
    const pfs = files.map((p) => d.files.get(p)?.parsed).filter((p): p is ParsedFile => !!p);
    return {
      routes: pfs.some((p) => (p.routes ?? []).some((r) => r.method.toUpperCase() !== 'USE')),
      ui: pfs.some((p) => (p.uiHandlers ?? []).length > 0 || (p.symbols ?? []).some((s) => s.kind === 'component')),
      data: pfs.some((p) => (p.dataAccess ?? []).some((a) => a.via !== 'fs')),
    };
  };
  const set = (bucket: Bucket, g: { name: string; files: string[] }) => {
    if (out.has(bucket)) return;
    const file = g.files.find((p) => d.files.get(p)?.family && !isTestPath(p));
    if (!file) return;
    out.set(bucket, { dir: g.name, path: file, line: firstSymbolLine(d, file), files: new Set(g.files) });
  };
  const candidates = groups.filter((g) => !NON_LAYER_NAME.test(g.dir.split('/').pop() ?? '') && g.files.some((p) => !isTestPath(p)));
  const uppers: typeof candidates = [];
  const datas: typeof candidates = [];
  const logics: typeof candidates = [];
  const named = (g: (typeof candidates)[number]) => DIR_BUCKETS.some(([re, b]) => b === 'logic' && re.test(g.dir.split('/').pop() ?? ''));
  for (const g of candidates) {
    const f = facts(g.files);
    if (f.routes || f.ui) uppers.push(g);
    else if (f.data) datas.push(g);
    else logics.push(g);
  }
  const files = new Map(candidates.map((g) => [g, new Set(g.files)] as const));
  // a layering is upper (routes/UI) -> logic -> data, visible in the imports; named logic layers first
  let chain: { upper: (typeof candidates)[number]; logic: (typeof candidates)[number]; data: (typeof candidates)[number] } | null = null;
  const orderedLogics = [...logics.filter(named), ...logics.filter((g) => !named(g))];
  outer: for (const logic of orderedLogics) {
    for (const upper of uppers) {
      if (!importsInto(d, files.get(upper)!, files.get(logic)!)) continue;
      for (const data of datas) {
        if (importsInto(d, files.get(logic)!, files.get(data)!)) {
          chain = { upper, logic, data };
          break outer;
        }
      }
    }
  }
  if (chain) {
    set(facts(chain.upper.files).routes ? 'interface' : 'presentation', chain.upper);
    set('logic', chain.logic);
    set('data', chain.data);
    for (const e of out.values()) e.inChain = true;
  }
  // remaining fact-backed roles (separation of concerns; never a layering claim on their own)
  for (const g of uppers) set(facts(g.files).routes ? 'interface' : 'presentation', g);
  for (const g of datas) set('data', g);
  for (const g of logics.filter(named)) set('logic', g);
  for (const g of candidates) {
    const base = g.dir.split('/').pop() ?? '';
    if (/^middlewares?$/i.test(base)) set('middleware', g);
  }
  return out;
}

/** some file of `from` imports some file of `to` (resolved imports) */
function importsInto(d: Detector, from: Set<string>, to: Set<string>): boolean {
  for (const p of from) {
    for (const im of d.files.get(p)?.parsed?.imports ?? []) if (im.resolvedPath && to.has(im.resolvedPath)) return true;
  }
  return false;
}

function collectStructure(d: Detector): void {
  const codeFiles = [...d.files.values()].filter((f) => (f.family === 'js' || f.family === 'py') && !f.isTest && d.input.contents.has(f.path)).sort((a, b) => a.path.localeCompare(b.path));

  // --- layers: architecture components first, else directories; roles must be backed by facts ---
  const nodeGroups = d.input.nodes
    .filter((n) => n.level === 'A2' && !n.external && !['test-suite', 'config', 'deployment', 'crosscutting'].includes(n.kind) && n.files.length > 0)
    .map((n) => ({ name: n.name, dir: n.id.startsWith('comp:') ? n.id.slice(5) : n.name, files: n.files }));
  const fromNodes = strongLayers(d, nodeGroups);
  const dirFiles = new Map<string, string[]>();
  const allPaths = new Set(d.files.keys());
  for (const f of codeFiles) {
    const b = bucketOfPath(f.path, allPaths);
    if (!b) continue;
    dirFiles.set(b.dir, [...(dirFiles.get(b.dir) ?? []), f.path]);
  }
  const fromDirs = strongLayers(d, [...dirFiles.entries()].map(([dir, files]) => ({ name: dir, dir, files })));
  // the layering must show in the imports: upper -> logic -> data (chosen in strongLayers)
  const layered = (m: Map<Bucket, LayerEntry>) => [...m.values()].filter((e) => e.inChain).length >= 3;
  const layerSource = layered(fromNodes) ? fromNodes : layered(fromDirs) ? fromDirs : null;
  if (layerSource) {
    const fileBucket = new Map<string, Bucket>();
    for (const [bucket, e] of layerSource) if (e.inChain) for (const p of e.files) fileBucket.set(p, bucket);
    for (const bucket of ['presentation', 'interface', 'logic', 'data'] as Bucket[]) {
      const e = layerSource.get(bucket);
      if (e?.inChain) d.add('layered-architecture', 'layers', e.path, e.line, 'heuristic', { data: { layer: BUCKET_LABEL[bucket], dir: e.dir } });
    }
    // imports from an upper layer into a lower one (the import is a fact; reading it as layering is not)
    const order: Record<string, number> = { presentation: 0, interface: 1, logic: 2, data: 3 };
    let n = 0;
    for (const pf of d.input.parsed) {
      const from = fileBucket.get(pf.path);
      if (!from || order[from] === undefined) continue;
      for (const im of pf.imports ?? []) {
        const to = im.resolvedPath ? fileBucket.get(im.resolvedPath) : undefined;
        if (to && order[to] !== undefined && order[to] > order[from] && n < 3) {
          d.add('layered-architecture', 'layer-import', pf.path, im.line, 'heuristic', { data: { to: im.resolvedPath! } });
          n++;
        }
      }
    }
  }
  const concerns = fromNodes.size >= 2 ? fromNodes : fromDirs;
  if (concerns.size >= 2) {
    for (const [bucket, e] of concerns) d.add('separation-of-concerns', 'concerns', e.path, e.line, 'heuristic', { data: { concern: BUCKET_LABEL[bucket], dir: e.dir } });
  }

  // --- repositories and cache modules ---
  for (const f of codeFiles) {
    const pf = f.parsed;
    const stem = basename(f.path).replace(/\.[^.]+$/, '');
    const isRepoName = /(^|[._-])(repo|repository|repositories|dao)([._-]|$)|(Repository|Repo)$/i.test(stem);
    const isCacheName = /cache/i.test(stem) || /(^|\/)caches?\//i.test(f.path);
    if (!isRepoName && !isCacheName && !(pf?.symbols ?? []).some((s) => s.kind === 'class' && /(Repository|Repo|Dao|DAO)$/.test(s.name))) continue;
    const outline = outlineOf(d, f.path);
    const repoClass = outline.classes.find((c) => /(Repository|Repo|Dao|DAO)$/.test(c.name));
    if (repoClass || isRepoName) {
      const lines = d.lines(f.path);
      const hasData = (pf?.dataAccess?.length ?? 0) > 0 || (!!lines && /\b(SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b|\.(prepare|query|execute|find\w*|insert\w*|save)\(/.test(lines.code.join('\n')));
      if (hasData) {
        d.add('repository-pattern', 'repository', f.path, repoClass?.line ?? outline.firstLine, 'heuristic', {
          symbolId: repoClass?.id,
          data: { name: repoClass?.name ?? stem, exports: outline.names, usedBy: importersOf(d, f.path) },
        });
      }
    }
    if (isCacheName && outline.names.length) {
      d.add('caching', 'cache-module', f.path, outline.firstLine, 'heuristic', { data: { exports: outline.names, usedBy: importersOf(d, f.path) } });
    }
  }
}

function isLayered(m: Map<Bucket, unknown>): boolean {
  return (m.has('interface') || m.has('presentation')) && m.has('logic') && m.has('data');
}

// ---------------------------------------------------------------------------
// 5. Post-processing: rule requirements and composite inferences
// ---------------------------------------------------------------------------

function applyRequirements(d: Detector): void {
  const rulesById = new Map(PATTERN_RULES.map((r) => [r.id, r]));
  // evidence that does not itself depend on a requirement
  const independent = new Set(
    d.hits
      .filter((h) => {
        if (!h.signal.startsWith('rule:')) return true;
        const r = rulesById.get(h.signal.slice(5));
        return !r?.requires?.length && !r?.requiresAny?.length;
      })
      .map((h) => h.concept),
  );
  const keep = (h: Hit): boolean => {
    if (!h.signal.startsWith('rule:')) return true;
    const r = rulesById.get(h.signal.slice(5));
    if (!r) return true;
    if (r.requires?.length && !r.requires.every((c) => independent.has(`concept:${c}`))) return false;
    if (r.requiresAny?.length && !r.requiresAny.some((c) => independent.has(`concept:${c}`))) return false;
    return true;
  };
  const kept = d.hits.filter(keep);
  d.hits.length = 0;
  d.hits.push(...kept);
}

function addRagComposite(d: Detector): void {
  const llm = d.hits.filter((h) => h.concept === 'concept:large-language-models' && !isTestPath(h.path));
  const retrievalConcepts = new Set(['concept:vector-search', 'concept:lexical-search-bm25', 'concept:hybrid-search']);
  const retrieval = d.hits.filter((h) => retrievalConcepts.has(h.concept) && !isTestPath(h.path));
  if (!llm.length || !retrieval.length) return;
  const r = retrieval[0];
  const l = llm[0];
  const data = { retrieval: `${r.path}:${r.line}`, llm: `${l.path}:${l.line}` };
  d.add('retrieval-augmented-generation', 'rag-composite', r.path, r.line, 'heuristic', { symbolId: r.symbolId, data });
  d.add('retrieval-augmented-generation', 'rag-composite', l.path, l.line, 'heuristic', { symbolId: l.symbolId, data });
}

// ---------------------------------------------------------------------------
// 6. Assembly
// ---------------------------------------------------------------------------

function buildNodeLookup(nodes: ArchNode[]): (h: Hit) => string[] {
  const ids = new Set(nodes.map((n) => n.id));
  const fileNode = new Map<string, string>();
  const container = new Map<string, { id: string; rank: number }>();
  const rank: Record<string, number> = { A3: 0, A2: 1, A1: 2, A0: 3, A4: 4 };
  for (const n of nodes) {
    if (n.kind === 'file' || n.id.startsWith('file:')) {
      const p = n.id.startsWith('file:') ? n.id.slice(5) : n.files[0];
      if (p) fileNode.set(p, n.id);
      continue;
    }
    if (n.level === 'A4' || n.external) continue;
    for (const p of n.files ?? []) {
      const r = rank[n.level] ?? 9;
      const cur = container.get(p);
      if (!cur || r < cur.rank) container.set(p, { id: n.id, rank: r });
    }
  }
  return (h: Hit) => {
    const out: string[] = [];
    if (h.symbolId && ids.has(h.symbolId)) out.push(h.symbolId);
    const f = fileNode.get(h.path);
    if (f) out.push(f);
    else {
      const c = container.get(h.path);
      if (c) out.push(c.id);
    }
    return out;
  };
}

function assemble(d: Detector): ConceptInstance[] {
  const rulesById = new Map(PATTERN_RULES.map((r) => [r.id, r]));
  const nodesFor = buildNodeLookup(d.input.nodes);
  const usedTechs = d.input.technologies.filter((t) => t.used);
  const out: ConceptInstance[] = [];

  for (const [concept, hits] of groupBy(d.hits, (h) => h.concept)) {
    if (!CANONICAL_CONCEPT_IDS.has(concept)) continue;
    const groups = [...groupBy(hits, (h) => h.signal)]
      .map(([signal, hs]) => {
        const sorted = [...hs].sort((a, b) => Number(isTestPath(a.path)) - Number(isTestPath(b.path)) || a.path.localeCompare(b.path) || a.line - b.line);
        // keep the original first hit first for role sentences built from facts
        return { signal, hits: hs, sorted, def: signalDef(signal, rulesById) };
      })
      .sort((a, b) => a.def.priority - b.def.priority || b.hits.length - a.hits.length);

    // refs ----------------------------------------------------------------------------
    const refs: SourceRef[] = [];
    const seen = new Set<string>();
    for (const g of groups) {
      let taken = 0;
      for (const h of g.sorted) {
        if (refs.length >= MAX_REFS || taken >= MAX_REFS_PER_SIGNAL) break;
        const key = `${h.path}:${h.line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        taken++;
        const ref: SourceRef = { revisionId: d.input.revisionId, path: h.path, startLine: h.line, kind: refKind(h.path) };
        if (h.endLine && h.endLine >= h.line) ref.endLine = h.endLine;
        if (h.symbolName) ref.symbol = h.symbolName;
        refs.push(ref);
      }
    }
    if (refs.length === 0) continue; // never emit an instance without evidence

    // role -------------------------------------------------------------------------------
    const primary = groups[0];
    const parts = [sentence(primary.def.describe(primary.hits))];
    // a second sentence only when it adds evidence at new locations (no restating the same lines)
    const primaryLocs = new Set(primary.hits.map((h) => `${h.path}:${h.line}`));
    const secondary = groups.find((g) => g !== primary && g.hits.some((h) => !primaryLocs.has(`${h.path}:${h.line}`)));
    if (secondary && (secondary.def.priority <= RULE_PRIORITY || primary.signal === 'tech')) parts.push(sentence(secondary.def.describe(secondary.hits)));
    const role = parts.join(' ');

    // nodes / technologies -----------------------------------------------------------------
    const nodeIds: string[] = [];
    for (const g of groups) for (const h of g.sorted) for (const id of nodesFor(h)) if (!nodeIds.includes(id) && nodeIds.length < MAX_NODE_IDS) nodeIds.push(id);
    const hitPaths = new Set(hits.map((h) => h.path));
    const technologyIds = uniq([
      ...hits.filter((h) => h.techId).map((h) => h.techId as string),
      ...usedTechs.filter((t) => t.conceptIds?.includes(concept) && (t.usageSites ?? []).some((s) => hitPaths.has(s.path))).map((t) => t.id),
    ]);

    // evidence -------------------------------------------------------------------------------
    // naming / structure / pattern readings are inferences even when the facts they rest on are
    // deterministic: such an instance is never presented as source-confirmed
    const primaryDeterministic = primary.hits.every((h) => h.method === 'deterministic') && !INTERPRETIVE_SIGNALS.has(primary.signal) && !primary.signal.startsWith('rule:');
    const status: EvidenceStatus = primaryDeterministic ? 'source-confirmed' : 'inferred';
    const method: ProvenanceMethod = primaryDeterministic ? 'deterministic' : 'heuristic';
    const sources = uniq(groups.map((g) => `${g.def.source} (${g.hits.every((h) => h.method === 'deterministic') ? 'deterministic' : 'heuristic'})`));
    let rationale = `Detected from ${listNames(sources, 4)}.`;
    if (groups.some((g) => g.hits.some((h) => h.method === 'heuristic'))) {
      rationale += ' Pattern and naming matches show that the construct appears in source; reading it as this concept is an inference.';
    }
    if (groups.some((g) => g.signal === 'tech')) {
      rationale += ' Technologies count only where they are referenced from analyzed source; declared-only dependencies are ignored.';
    }

    out.push({
      conceptId: concept,
      revisionId: d.input.revisionId,
      role,
      nodeIds,
      technologyIds,
      refs,
      evidence: { status, method, refs, rationale },
    });
  }

  const statusRank = (i: ConceptInstance) => (i.evidence.status === 'source-confirmed' ? 0 : 1);
  return out.sort((a, b) => statusRank(a) - statusRank(b) || b.refs.length - a.refs.length || a.conceptId.localeCompare(b.conceptId));
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/** Detect project-specific concept instances from technologies and code patterns, with evidence. */
export function detectProjectConcepts(input: ConceptDetectionInput): ConceptInstance[] {
  const d = new Detector({
    revisionId: input.revisionId,
    nodes: input.nodes ?? [],
    technologies: input.technologies ?? [],
    parsed: input.parsed ?? [],
    contents: input.contents ?? new Map(),
  });
  collectParsedFacts(d);
  collectConfigFacts(d);
  collectTechnologies(d);
  collectPatternRules(d);
  collectTests(d);
  collectStructure(d);
  applyRequirements(d);
  addRagComposite(d);
  return assemble(d);
}
