/**
 * Everything the code stores in or contacts: databases, files, browser storage, caches and queues (A1 'store:*'),
 * services on the network (A0 'ext:*'), and the edges that connect code to them: reads / writes / uses (data
 * access), publishes / consumes (messaging), invokes-ai and http (requests to other hosts).
 *
 * The proof rule: a node exists only with a line that shows it. That line is a call bound to an import of the
 * package, a web address that reaches a request (hosts.ts), a connection address (databases.ts) or a Compose image.
 * Libraries that run inside the program are no services, and tests and helper code never add a store or a service.
 * Edges are created at every architecture level that exists for the call site
 * (A4 symbol, A3 file, A2 component, A1 unit) so each zoom level stays connected.
 */
import type { EdgeKind, EvidenceStatus, NodeKind, ParsedAiCall, ParsedCall, ParsedDataAccess, ParsedFile, SourceRef } from '@codeatlas/shared';
import {
  slug,
  protocolForDataVia,
  protocolForMessaging,
  resourceForAiProvider,
  resourceForClientPackage,
  resourceForDataAccess,
  resourceForHost,
  resourceForMessaging,
  resourceForServicePackage,
  type ResourceRef,
} from '../resources.js';
import type { BuildContext } from './context.js';
import { databaseFor, engineOfLibrary, enginesText, namedEngines, type Engine } from './databases.js';
import { composeStores, type DeploymentScan } from './deployment.js';
import { findHosts } from './hosts.js';
import { isTooling } from './tooling.js';
import { plural } from './util.js';

const KIND_OF: Record<ResourceRef['kind'], NodeKind> = {
  datastore: 'datastore',
  cache: 'cache',
  queue: 'queue',
  external: 'external',
  'ai-service': 'ai-service',
};

/** read/write classification of literal SQL */
function sqlKind(statement: string | null): 'read' | 'write' | null {
  if (!statement) return null;
  const s = statement.replace(/^[\s('"`]+/, '').toUpperCase();
  if (/^(SELECT|WITH|PRAGMA|SHOW|EXPLAIN)\b/.test(s)) return 'read';
  if (/^(INSERT|UPDATE|DELETE|REPLACE|UPSERT|MERGE|CREATE|DROP|ALTER|TRUNCATE)\b/.test(s)) return 'write';
  return null;
}

const SQL_NOISE = new Set(['select', 'where', 'set', 'values', 'if', 'not', 'exists', 'as', 'on', 'the', 'table', 'into', 'from', 'join']);

/** table names mentioned by a literal SQL statement */
function tablesFromSql(statement: string | null): string[] {
  if (!statement) return [];
  const out: string[] = [];
  const re = /\b(?:FROM|JOIN|INTO|UPDATE|TABLE(?:\s+IF\s+(?:NOT\s+)?EXISTS)?)\s+[`"[]?([A-Za-z_][\w.]*)/gi;
  for (let m = re.exec(statement); m; m = re.exec(statement)) {
    const t = m[1];
    if (!SQL_NOISE.has(t.toLowerCase()) && !out.includes(t)) out.push(t);
  }
  return out;
}

function looksLikeSql(statement: string | null): boolean {
  return sqlKind(statement) !== null;
}

interface ResourceEdge {
  kind: EdgeKind;
  label?: string;
  data?: string;
  protocol?: string;
  async?: boolean;
  status?: EvidenceStatus;
  rationale?: string;
}

const AI_REQUEST_FIELDS = /(?:^|[\s,{(])(system|messages|tools|tool_choice|prompt|input|inputs|documents|query|texts?|contents|instructions|response_format)\s*[:=]/g;

/** request fields (system, messages, tools, prompt, input ...) named in the arguments of an AI SDK call */
export function aiRequestFields(p: ParsedFile, a: ParsedAiCall): string[] {
  const op = a.operation?.split('.').pop() ?? null;
  const call = p.calls.find((c) => c.line === a.line && (!op || c.callee.endsWith(op))) ?? null;
  const args = call?.argsPreview ?? '';
  const out: string[] = [];
  for (const m of args.matchAll(AI_REQUEST_FIELDS)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

function isTestFile(ctx: BuildContext, path: string): boolean {
  const f = ctx.files.get(path);
  if (f?.inv.fileClass === 'test') return true;
  const comp = f?.inv.mappedNodeId ? ctx.nodes.get(f.inv.mappedNodeId) : undefined;
  return comp?.kind === 'test-suite';
}

/** Create an edge from the call site to the resource at every available level (A4, A3, A2, A1). */
function addLeveledEdges(ctx: BuildContext, path: string, fromSymbolId: string | null, targetId: string, spec: ResourceEdge, ref: SourceRef, fineTargetId?: string | null): void {
  const sources: string[] = [];
  if (fromSymbolId && ctx.nodes.has(fromSymbolId)) sources.push(fromSymbolId);
  const fileId = `file:${path}`;
  if (ctx.nodes.has(fileId)) sources.push(fileId);
  const comp = ctx.componentOfFile.get(path);
  if (comp) {
    sources.push(comp);
    const top = ctx.topComponentOf(comp);
    if (top && top !== comp) sources.push(top);
  }
  const unit = ctx.unitOfFile.get(path);
  const unitSource = unit && ctx.nodes.has(unit) && !isTestFile(ctx, path) ? unit : null;
  if (unitSource) sources.push(unitSource);
  const crossCutting = comp ? ctx.nodes.get(comp)?.kind === 'crosscutting' : false;
  for (const s of sources) {
    const consume = spec.kind === 'consumes';
    // units connect to the store itself; finer levels connect to the topic / dataset when known
    const target = s !== unitSource && fineTargetId && ctx.nodes.has(fineTargetId) ? fineTargetId : targetId;
    ctx.addEdge({
      kind: spec.kind,
      source: s,
      target,
      label: spec.label,
      data: spec.data,
      protocol: spec.protocol,
      async: spec.async ?? consume,
      crossCutting,
      refs: [ref],
      status: spec.status ?? 'source-confirmed',
      method: spec.status === 'inferred' ? 'heuristic' : 'deterministic',
      rationale: spec.rationale,
    });
  }
}

/** Child node for a topic / queue / dataset inside a store (A2, parent = the store). */
const MAX_CHILDREN_PER_STORE = 12;
const RESERVED_STORE_IDS = new Set(['store:sqlite', 'store:postgresql', 'store:mysql', 'store:database', 'store:mongodb', 'store:redis', 'store:filesystem', 'store:browser-storage', 'store:vector-index', 'store:kafka', 'store:rabbitmq', 'store:sqs', 'store:pubsub', 'store:task-queue', 'store:in-process-events', 'store:job-queue', 'store:elasticsearch', 'store:memcached', 'store:object-storage']);

function channelNoun(storeId: string): string {
  if (storeId === 'store:kafka' || storeId === 'store:pubsub') return 'Topic';
  if (storeId === 'store:redis') return 'Redis key';
  if (storeId === 'store:in-process-events') return 'Event';
  return 'Queue';
}

/** part of the text is filled in while the program runs */
const FILLED_IN = /[{$*%<`]/;

/** "data/lake/click_events/date={d}" -> "lake/click_events"; null when not a usable literal path */
function datasetKey(target: string): string | null {
  let t = target.trim().replace(/^['"`]|['"`]$/g, '');
  const cut = t.search(FILLED_IN);
  if (cut >= 0) t = t.slice(0, Math.max(0, t.lastIndexOf('/', cut)));
  t = t.replace(/^\.\//, '').replace(/\/+$/, '');
  t = t.replace(/\.[a-z0-9]{1,8}$/i, '');
  t = t.replace(/^data\//, '');
  t = t.replace(/\/+$/, '');
  if (!t || t.length > 60 || /^(r|w|a|rb|wb|ab|r\+|w\+)$/.test(t) || !/[a-z]/i.test(t)) return null;
  return t;
}

function ensureChild(ctx: BuildContext, parent: ResourceRef, key: string, label: string, ref: SourceRef, kind: NodeKind): string | null {
  const s = slug(key);
  if (!s || s === 'unknown') return null;
  const preferred = parent.kind === 'queue' || parent.id === 'store:redis' ? `${parent.id}-${s}` : `store:${s}`;
  const id = RESERVED_STORE_IDS.has(preferred) || (ctx.nodes.has(preferred) && ctx.nodes.get(preferred)!.parentId !== parent.id) ? `${parent.id}-${s}` : preferred;
  if (!ctx.nodes.has(id)) {
    const siblings = [...ctx.nodes.values()].filter((n) => n.parentId === parent.id && n.level === 'A2').length;
    if (siblings >= MAX_CHILDREN_PER_STORE) return null;
    ctx.addNode({
      id,
      kind,
      level: 'A2',
      name: label,
      parentId: parent.id,
      layer: 'data',
      summary: '',
      tags: [kind === 'queue' ? 'channel' : 'dataset'],
      evidence: { status: 'source-confirmed', method: 'deterministic', refs: [], rationale: `Literal ${kind === 'queue' ? 'channel' : 'path'} '${key}' used in code.` },
      confidence: 0.85,
    });
  }
  ctx.addNodeRefs(id, [ref]);
  return id;
}

/** What is known about one store beside its node. */
export interface StoreFacts {
  vias: Set<string>;
  /** files of the app that use it (tests and helper code not counted) */
  files: Set<string>;
  tables: Set<string>;
  /** databases named by an address or a Compose image, when the library works with several */
  engines: Engine[];
}

/** per-build store facts used by summaries and the start map */
export const storeFacts = new WeakMap<BuildContext, Map<string, StoreFacts>>();

/** creating folders, looking whether a file is there or removing it neither reads nor saves data */
const FILE_HOUSEKEEPING = /mkdir|rmdir|\brm\b|unlink|stat|exist|access|chmod|chown|watch|rename|remove|readdir|iterdir|glob/i;

const handlesContent = (d: ParsedDataAccess): boolean => !d.deletes && !FILE_HOUSEKEEPING.test(d.statement ?? '');

const DATA_LIBRARY = /^(pandas|numpy|polars|joblib|torch|pyarrow)\b/;
const DATA_FILE = /\.(csv|tsv|parquet|xlsx?|npz|npy|pkl|joblib|jsonl|ndjson|txt|db|feather|arrow)$/i;

/** reads a table, a list, a text: something the program works on, as opposed to its own settings */
export function readsData(d: ParsedDataAccess): boolean {
  return d.kind === 'read' && handlesContent(d) && (DATA_LIBRARY.test(d.via) || DATA_LIBRARY.test(d.statement ?? '') || DATA_FILE.test(d.target ?? ''));
}

/** Collects the stores and services of one build. */
class ResourceBuilder {
  readonly facts = new Map<string, StoreFacts>();

  constructor(private readonly ctx: BuildContext, private readonly product: ReadonlySet<string>) {}

  factsOf(id: string): StoreFacts {
    const known = this.facts.get(id) ?? { vias: new Set<string>(), files: new Set<string>(), tables: new Set<string>(), engines: [] };
    this.facts.set(id, known);
    return known;
  }

  node(r: ResourceRef, ref: SourceRef, rationale: string): void {
    const external = r.kind === 'external' || r.kind === 'ai-service';
    this.ctx.addNode({
      id: r.id,
      kind: KIND_OF[r.kind],
      level: external ? 'A0' : 'A1',
      name: r.name,
      parentId: external ? null : this.ctx.sysId,
      layer: r.kind === 'ai-service' ? 'ai' : external ? 'external' : 'data',
      summary: '',
      tags: external ? ['black-box'] : [],
      evidence: { status: 'source-confirmed', method: 'deterministic', refs: [], rationale },
      confidence: 1,
      external,
    });
    this.ctx.addNodeRefs(r.id, [ref]);
  }

  /** `defines`: the line describes the store (a table definition) and does not use it */
  use(r: ResourceRef, p: ParsedFile, line: number, via: string, rationale: string, defines = false): SourceRef {
    const ref = this.ctx.ref(p.path, line);
    this.node(r, ref, rationale);
    const f = this.factsOf(r.id);
    f.vias.add(via);
    if (this.product.has(p.path) && !defines) f.files.add(p.path);
    return ref;
  }
}

/** settings, tables and rights of the database: they show that it is used, but not what for */
export const isUpkeep = (d: ParsedDataAccess): boolean => /^\W*(PRAGMA|SET|CREATE|ALTER|DROP|GRANT|REVOKE|VACUUM)\b/i.test(d.statement ?? '');

/** packages that open the databases, as the parsers name them */
const DRIVER = /^((node:|python:)?sqlite3?|better-sqlite3|aiosqlite|pg|postgres|psycopg2?|asyncpg|mysql2?|pymysql|mariadb)$/;

/**
 * Parts in which a database can be reached: a driver is imported there, or in a part they import. A method that is
 * called `transaction` or `prepare` somewhere else (the browser's own database has both) is not data access.
 */
function unitsWithDriver(ctx: BuildContext): Set<string> {
  const own = new Set<string>();
  for (const p of ctx.parsedFiles()) if (p.imports.some((i) => DRIVER.test(i.packageName ?? ''))) own.add(ctx.unitOfFile.get(p.path) ?? '');
  const reach = new Set(own);
  for (const p of ctx.parsedFiles()) {
    if (p.imports.some((i) => i.resolvedPath && !i.typeOnly && own.has(ctx.unitOfFile.get(i.resolvedPath) ?? ''))) reach.add(ctx.unitOfFile.get(p.path) ?? '');
  }
  return reach;
}

/** product code first: tests and helper code connect to what the app uses, they never add to it */
function filesInOrder(ctx: BuildContext): { file: ParsedFile; product: boolean }[] {
  const files = ctx
    .parsedFiles()
    .filter((p) => ctx.files.get(p.path)?.inv.mappedNodeId)
    .map((file) => ({ file, product: !isTestFile(ctx, file.path) && !isTooling(ctx, file.path) }));
  return [...files.filter((f) => f.product), ...files.filter((f) => !f.product)];
}

export function buildResources(ctx: BuildContext, scan: DeploymentScan): void {
  const files = filesInOrder(ctx);
  const productFiles = new Set(files.filter((f) => f.product).map((f) => f.file.path));
  const b = new ResourceBuilder(ctx, productFiles);
  const engines = namedEngines(ctx, scan, (f) => productFiles.has(f.inv.path) && ctx.unitOfFile.has(f.inv.path));
  const drivers = files.filter((f) => f.product).flatMap((f) => f.file.dataAccess.map((d) => engineOfLibrary(d.via))).filter((r): r is ResourceRef => r !== null);
  const database = databaseFor(drivers, drivers.length ? [] : engines);
  const withDriver = unitsWithDriver(ctx);
  const worksOnFiles = files.some(({ file, product }) => product && file.dataAccess.some((d) => resourceForDataAccess(d.via)?.id === 'store:filesystem' && handlesContent(d) && (d.kind === 'write' || readsData(d))));

  for (const { file, product } of files) {
    const allow = (id: string) => product || ctx.nodes.has(id);
    addDataAccess(ctx, b, file, { allow, database, worksOnFiles, hasDriver: withDriver.size === 0 || withDriver.has(ctx.unitOfFile.get(file.path) ?? '') });
    addClients(ctx, b, file, allow);
    addMessaging(ctx, b, file, allow);
    addAiCalls(ctx, b, file, allow);
    addServicePackages(ctx, b, file, allow);
  }
  addDrivers(ctx, b, files.filter((f) => f.product).map((f) => f.file));
  addContactedHosts(ctx, b, productFiles);
  addComposeStores(ctx, b, scan, database);
  addSchemaFiles(ctx, b);
  if (ctx.nodes.has(database.id) && !drivers.length) {
    b.factsOf(database.id).engines = engines;
    if (engines.length > 1) ctx.nodes.get(database.id)!.evidence.rationale = `${enginesText(engines)}.`;
    ctx.addNodeRefs(database.id, engines.map((e) => ctx.ref(e.proof.path, e.proof.line)));
  }

  const computed = files.filter((f) => f.product).reduce((n, f) => n + f.file.httpCalls.filter((h) => !h.url).length, 0);
  if (computed > 0) ctx.uncertain(`${plural(computed, 'request')} ${computed === 1 ? 'goes' : 'go'} to an address that is put together while the app runs.`);
  storeFacts.set(ctx, b.facts);
}

interface DataRules {
  allow: (id: string) => boolean;
  /** where code that does not say which database it uses goes */
  database: ResourceRef;
  /** the app saves something to files or reads data from them; reading its own settings is not a store */
  worksOnFiles: boolean;
  /** see unitsWithDriver; true everywhere when no driver was recognised at all */
  hasDriver: boolean;
}

function addDataAccess(ctx: BuildContext, b: ResourceBuilder, p: ParsedFile, rules: DataRules): void {
  for (const d of p.dataAccess) {
    const found = resourceForDataAccess(d.via);
    const general = found?.id === 'store:database' || (!found && (d.via.toLowerCase() === 'sql' || looksLikeSql(d.statement)));
    const res = general ? rules.database : found;
    if (!res || (DRIVER.test(d.via) && !rules.hasDriver) || !rules.allow(res.id) || (res.id === 'store:filesystem' && !(rules.worksOnFiles && handlesContent(d)))) continue;
    const spec = dataEdge(d, /\.sql$/i.test(p.path) || ctx.files.get(p.path)?.inv.fileClass === 'schema');
    const ref = b.use(res, p, d.line, d.via, `Used from the code through ${d.via}.`, spec.kind === 'configures');
    const target = d.target && !FILLED_IN.test(d.target) && !SQL_NOISE.has(d.target.toLowerCase()) ? d.target : null;
    const tables = target ? [target] : tablesFromSql(d.statement).filter((t) => !FILLED_IN.test(t));
    for (const t of tables) b.factsOf(res.id).tables.add(t);
    const dataset = res.id === 'store:filesystem' && target ? datasetKey(target) : null;
    const fine = dataset ? ensureChild(ctx, res, dataset, dataset, ref, 'datastore') : null;
    for (const t of tables.length ? tables : [null]) {
      addLeveledEdges(ctx, p.path, d.fromSymbolId, res.id, { ...spec, label: t ? `${spec.label} ${t}` : spec.label, data: t ?? undefined, protocol: protocolForDataVia(d.via) ?? d.via }, ref, fine);
    }
  }
}

/** table definitions in a schema file describe the store, they do not write to it */
function dataEdge(d: ParsedDataAccess, isSchema: boolean): { kind: EdgeKind; label: string } {
  if (isSchema && /^\s*(CREATE|ALTER|DROP)\b/i.test(d.statement ?? '')) return { kind: 'configures', label: 'defines' };
  const kind = d.kind === 'unknown' ? sqlKind(d.statement) : d.kind;
  if (kind === 'read') return { kind: 'reads', label: 'reads' };
  return kind === 'write' ? { kind: 'writes', label: 'writes' } : { kind: 'uses', label: 'accesses' };
}

/** The file that opens the database uses it too, also when the reading and saving is done elsewhere. */
function addDrivers(ctx: BuildContext, b: ResourceBuilder, files: ParsedFile[]): void {
  const recognised = ['store:database', ...RELATIONAL].some((id) => ctx.nodes.has(id));
  for (const p of files) {
    for (const i of p.imports) {
      const res = !i.typeOnly && DRIVER.test(i.packageName ?? '') ? engineOfLibrary(i.packageName!) : null;
      if (!res || (recognised && !ctx.nodes.has(res.id)) || b.factsOf(res.id).files.has(p.path)) continue;
      const ref = b.use(res, p, i.line, i.packageName!, `The code uses the ${i.packageName} package.`);
      addLeveledEdges(ctx, p.path, functionOf(ctx, p.path, i.line), res.id, { kind: 'uses', label: `uses the ${i.packageName} package` }, ref);
    }
  }
}

/** an import of a client package shows the connection when no single read or write was recognised */
function addClients(ctx: BuildContext, b: ResourceBuilder, p: ParsedFile, allow: (id: string) => boolean): void {
  for (const i of p.imports) {
    const res = i.isExternal && !i.typeOnly && i.packageName ? resourceForClientPackage(i.packageName) : null;
    if (!res || !allow(res.id) || p.dataAccess.some((d) => resourceForDataAccess(d.via)?.id === res.id) || p.messaging.some((m) => resourceForMessaging(m.via).id === res.id)) continue;
    const ref = b.use(res, p, i.line, i.packageName!, `The code uses the ${i.packageName} package.`);
    addLeveledEdges(ctx, p.path, functionOf(ctx, p.path, i.line), res.id, { kind: 'uses', label: `uses the ${i.packageName} package` }, ref);
  }
}

/** function a line lies in, for facts that do not record it (imports inside a function) */
function functionOf(ctx: BuildContext, path: string, line: number): string | null {
  const around = (ctx.symbolsByFile.get(path) ?? []).filter((s) => s.startLine < line && s.endLine >= line && s.kind !== 'class');
  return around.sort((x, y) => x.endLine - x.startLine - (y.endLine - y.startLine))[0]?.id ?? null;
}

function addMessaging(ctx: BuildContext, b: ResourceBuilder, p: ParsedFile, allow: (id: string) => boolean): void {
  for (const m of p.messaging) {
    const res = resourceForMessaging(m.via);
    if (!allow(res.id)) continue;
    const ref = b.use(res, p, m.line, m.via, `${m.kind === 'publish' ? 'Published to' : 'Consumed from'} via ${m.via}.`);
    if (m.channel) b.factsOf(res.id).tables.add(m.channel);
    const topic = m.channel ? ensureChild(ctx, res, m.channel, `${channelNoun(res.id)} ${m.channel}`, ref, 'queue') : null;
    addLeveledEdges(ctx, p.path, m.fromSymbolId, res.id, {
      kind: m.kind === 'publish' ? 'publishes' : 'consumes',
      label: `${m.kind === 'publish' ? 'publishes to' : 'consumes'} ${m.channel ?? 'messages'}`,
      data: m.channel ?? undefined,
      protocol: protocolForMessaging(m.via),
      async: true,
    }, ref, topic);
  }
}

function addAiCalls(ctx: BuildContext, b: ResourceBuilder, p: ParsedFile, allow: (id: string) => boolean): void {
  for (const a of p.aiCalls) {
    const res = a.runsLocally ? null : resourceForAiProvider(a.provider);
    if (!res || res.kind !== 'ai-service' || !allow(res.id)) continue;
    const ref = b.use(res, p, a.line, a.provider, `Called through the ${a.provider} library.`);
    // the operation (e.g. messages.create) names the method; what is sent is described only from request fields
    // visible in the call's arguments, otherwise left unknown
    const fields = aiRequestFields(p, a);
    addLeveledEdges(ctx, p.path, a.fromSymbolId, res.id, {
      kind: 'invokes-ai',
      label: a.operation ?? 'model call',
      data: fields.length ? `request fields ${fields.join(', ')}` : undefined,
      protocol: `${a.provider} API`,
    }, ref);
  }
  for (const c of p.calls) {
    if (!downloadsFromHub(ctx, p, c)) continue;
    const res = resourceForAiProvider('huggingface')!;
    if (!allow(res.id)) continue;
    const ref = b.use(res, p, c.line, 'huggingface', 'Models or data are downloaded from it.');
    addLeveledEdges(ctx, p.path, c.fromSymbolId, res.id, { kind: 'http', label: 'downloads', protocol: 'HTTP' }, ref);
  }
}

const HUB_PACKAGE = /^(huggingface_hub|datasets|transformers|sentence_transformers|diffusers|@huggingface\/transformers)$/;
const ALWAYS_DOWNLOADS = /^(snapshot_download|hf_hub_download)$/;
const LOADS_BY_NAME = /^(load_dataset|from_pretrained|SentenceTransformer|pipeline)$/;
/** the name of something on the hub: "owner/name" */
const HUB_NAME = /^\s*(?:[a-z_]+\s*=\s*)?\\?["']([\w.-]+\/[\w.-]+)\\?["']/;

/**
 * A call that fetches a model or a dataset: either its only purpose is to download, or it is given the name of
 * something on the hub. A path that is put together elsewhere may as well be a folder on this computer.
 */
function downloadsFromHub(ctx: BuildContext, p: ParsedFile, c: ParsedCall): boolean {
  const name = c.callee.split('.').pop() ?? '';
  const root = c.callee.replace(/^new\s+/, '').split('.')[0];
  if (!ALWAYS_DOWNLOADS.test(name) && !LOADS_BY_NAME.test(name)) return false;
  if (!p.imports.some((i) => HUB_PACKAGE.test(i.packageName ?? '') && (i.names.includes(root) || i.names.includes('*')))) return false;
  if (ALWAYS_DOWNLOADS.test(name)) return true;
  if (HUB_NAME.test(c.argsPreview ?? '')) return true;
  const constant = /^\s*([A-Z][A-Z0-9_]*)\b/.exec(c.argsPreview ?? '')?.[1];
  const value = constant ? new RegExp(`(?:^|["\\s])${constant}\\s*=\\s*(.+)$`, 'm').exec(ctx.files.get(p.path)?.content ?? '')?.[1] : undefined;
  return value !== undefined && HUB_NAME.test(value);
}

/** packages made to talk to one service (Stripe, AWS ...); requests through them are not listed one by one */
function addServicePackages(ctx: BuildContext, b: ResourceBuilder, p: ParsedFile, allow: (id: string) => boolean): void {
  for (const i of p.imports) {
    const res = i.isExternal && !i.typeOnly && i.packageName ? resourceForServicePackage(i.packageName) : null;
    if (!res || !allow(res.id) || p.aiCalls.some((a) => resourceForAiProvider(a.provider)?.id === res.id)) continue;
    const ref = b.use(res, p, i.line, i.packageName!, `The code uses the ${i.packageName} package, which is made to talk to it.`);
    addLeveledEdges(ctx, p.path, functionOf(ctx, p.path, i.line), res.id, { kind: 'uses', label: `uses the ${i.packageName} package` }, ref);
  }
}

function addContactedHosts(ctx: BuildContext, b: ResourceBuilder, productFiles: ReadonlySet<string>): void {
  for (const h of findHosts(ctx)) {
    const res = h.use === 'contacted' ? resourceForHost(h.host) : null;
    const p = ctx.parsedByPath.get(h.path);
    if (!res || !p || !ctx.files.get(h.path)?.inv.mappedNodeId || !(productFiles.has(h.path) || ctx.nodes.has(res.id))) continue;
    const ref = b.use(res, p, h.line, h.host, 'A request of the code goes to this address.');
    b.factsOf(res.id).tables.add(h.host);
    const sender = h.sentAt && h.sentAt.path !== h.path ? h.sentAt : null;
    const request = p.httpCalls.find((x) => x.line === h.sentAt?.line);
    const spec = { kind: 'http' as const, label: h.host, data: request?.method ?? undefined, protocol: 'HTTP' };
    addLeveledEdges(ctx, h.path, h.fromSymbolId, res.id, spec, ref);
    if (h.sentAt) addLeveledEdges(ctx, h.sentAt.path, functionOf(ctx, h.sentAt.path, h.sentAt.line), res.id, spec, ctx.ref(h.sentAt.path, h.sentAt.line));
    if (sender) ctx.addNodeRefs(res.id, [ctx.ref(sender.path, sender.line)]);
  }
}

const RELATIONAL = new Set(['store:sqlite', 'store:postgresql', 'store:mysql']);

/** Databases, caches and queues a Compose file starts beside the app. */
function addComposeStores(ctx: BuildContext, b: ResourceBuilder, scan: DeploymentScan, database: ResourceRef): void {
  for (const { service, resource } of composeStores(scan)) {
    if (!resource) continue;
    // the database the code reaches through a general library may be this one, so it gets no node of its own
    const target = database.id === 'store:database' && ctx.nodes.has(database.id) && RELATIONAL.has(resource.id) ? database : resource;
    const ref = ctx.ref(service.path, service.line ?? undefined, undefined, { configKey: `services.${service.name}.image` });
    if (ctx.nodes.has(target.id)) ctx.addNodeRefs(target.id, [ref]);
    else b.node(target, ref, `Set up as '${service.name}' in ${service.path}.`);
    b.factsOf(target.id).vias.add(`compose:${service.image}`);
  }
}

/** schema files belong to the database the code uses; without such code they show that there is one */
function addSchemaFiles(ctx: BuildContext, b: ResourceBuilder): void {
  const schemaFiles = ctx.eligibleFiles().filter((f) => f.inv.fileClass === 'schema' || /\.(sql|prisma)$/i.test(f.inv.path));
  if (schemaFiles.length === 0) return;
  const refs = schemaFiles.slice(0, 5).map((f) => ctx.fileRef(f.inv.path));
  const known = ['store:sqlite', 'store:postgresql', 'store:mysql', 'store:database'].find((id) => ctx.nodes.has(id));
  const defines = schemaFiles.some((f) => /\.prisma$/i.test(f.inv.path) || /CREATE\s+TABLE/i.test(f.content ?? ''));
  if (!known && !defines) return;
  const id = known ?? 'store:database';
  if (!known) b.node({ id, name: 'Database', kind: 'datastore' }, refs[0], 'The project defines database tables.');
  ctx.addNodeRefs(id, refs);
  const node = ctx.nodes.get(id)!;
  for (const f of schemaFiles) {
    if (!node.files.includes(f.inv.path)) node.files.push(f.inv.path);
    if (defines) b.factsOf(id).vias.add('schema');
  }
}
