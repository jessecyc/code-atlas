/**
 * Datastores, queues, caches (A1 'store:*'), external systems (A0 'ext:*', black boxes)
 * and actors (A0 'actor:*'), plus the edges that connect code to them:
 * reads / writes / uses (data access), publishes / consumes (messaging), invokes-ai,
 * http (absolute-URL calls), interacts (actors -> client/cli) and schedules (scheduler -> jobs).
 *
 * Nodes are only created from evidence: data-access calls, Compose images, schema files,
 * messaging calls, AI calls, absolute URLs and imports of well-known SaaS SDKs.
 * Edges are created at every architecture level that exists for the call site
 * (A4 symbol, A3 file, A2 component, A1 unit) so each zoom level stays connected.
 */
import type { EdgeKind, EvidenceStatus, NodeKind, ParsedAiCall, ParsedFile, SourceRef } from '@codeatlas/shared';
import {
  slug,
  protocolForDataVia,
  protocolForMessaging,
  resourceForAiProvider,
  resourceForDataAccess,
  resourceForMessaging,
  resourceForUrl,
  type ResourceRef,
} from '../resources.js';
import type { BuildContext } from './context.js';
import { composeStores, type DeploymentScan } from './deployment.js';
import { plural, truncate } from './util.js';

/** Well-known SaaS / cloud SDK packages -> external system (black box). */
const SAAS_SDKS: [RegExp, ResourceRef][] = [
  [/^stripe$/, { id: 'ext:stripe', name: 'Stripe API', kind: 'external' }],
  [/^twilio$/, { id: 'ext:twilio', name: 'Twilio API', kind: 'external' }],
  [/^(@sendgrid\/.+|sendgrid)$/, { id: 'ext:sendgrid', name: 'SendGrid API', kind: 'external' }],
  [/^(@aws-sdk\/.+|aws-sdk|boto3|botocore)$/, { id: 'ext:aws', name: 'Amazon Web Services', kind: 'external' }],
  [/^(@google-cloud\/.+|google-cloud-.+|google\.cloud)$/, { id: 'ext:google-cloud', name: 'Google Cloud', kind: 'external' }],
  [/^(firebase|firebase-admin|firebase_admin)$/, { id: 'ext:firebase', name: 'Firebase', kind: 'external' }],
  [/^(@supabase\/supabase-js|supabase)$/, { id: 'ext:supabase', name: 'Supabase', kind: 'external' }],
  [/^(@sentry\/.+|sentry-sdk|sentry_sdk)$/, { id: 'ext:sentry', name: 'Sentry', kind: 'external' }],
  [/^(@slack\/.+|slack-sdk|slack_sdk|slack_bolt)$/, { id: 'ext:slack', name: 'Slack API', kind: 'external' }],
  [/^(@octokit\/.+|octokit|github|pygithub)$/, { id: 'ext:github-api', name: 'GitHub API', kind: 'external' }],
  [/^nodemailer$/, { id: 'ext:smtp', name: 'Email (SMTP) server', kind: 'external' }],
  [/^(@pinecone-database\/pinecone|pinecone|pinecone-client)$/, { id: 'ext:pinecone', name: 'Pinecone', kind: 'external' }],
];

/** AI SDK packages -> provider name understood by resourceForAiProvider */
const AI_SDKS: [RegExp, string][] = [
  [/^(@anthropic-ai\/sdk|anthropic)$/, 'anthropic'],
  [/^openai$/, 'openai'],
  [/^(cohere|cohere-ai)$/, 'cohere'],
  [/^(@google\/generative-ai|@google\/genai|google\.generativeai|google\.genai)$/, 'google'],
];

const KIND_OF: Record<ResourceRef['kind'], NodeKind> = {
  datastore: 'datastore',
  cache: 'cache',
  queue: 'queue',
  external: 'external',
  'ai-service': 'ai-service',
};

/** read/write classification of literal SQL */
export function sqlKind(statement: string | null): 'read' | 'write' | null {
  if (!statement) return null;
  const s = statement.replace(/^[\s('"`]+/, '').toUpperCase();
  if (/^(SELECT|WITH|PRAGMA|SHOW|EXPLAIN)\b/.test(s)) return 'read';
  if (/^(INSERT|UPDATE|DELETE|REPLACE|UPSERT|MERGE|CREATE|DROP|ALTER|TRUNCATE)\b/.test(s)) return 'write';
  return null;
}

const SQL_NOISE = new Set(['select', 'where', 'set', 'values', 'if', 'not', 'exists', 'as', 'on', 'the', 'table', 'into', 'from', 'join']);

/** table names mentioned by a literal SQL statement */
export function tablesFromSql(statement: string | null): string[] {
  if (!statement) return [];
  const out: string[] = [];
  const re = /\b(?:FROM|JOIN|INTO|UPDATE|TABLE(?:\s+IF\s+(?:NOT\s+)?EXISTS)?)\s+[`"[]?([A-Za-z_][\w.]*)/gi;
  for (let m = re.exec(statement); m; m = re.exec(statement)) {
    const t = m[1];
    if (!SQL_NOISE.has(t.toLowerCase()) && !out.includes(t)) out.push(t);
  }
  return out;
}

const RELATIONAL_NAMES: Record<string, string> = { 'store:sqlite': 'SQLite database', 'store:postgresql': 'PostgreSQL database', 'store:mysql': 'MySQL database' };
function resourceNameOf(id: string): string {
  return RELATIONAL_NAMES[id] ?? 'Database';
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
export function addLeveledEdges(ctx: BuildContext, path: string, fromSymbolId: string | null, targetId: string, spec: ResourceEdge, ref: SourceRef, fineTargetId?: string | null): void {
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
const RESERVED_STORE_IDS = new Set(['store:sqlite', 'store:postgresql', 'store:mysql', 'store:database', 'store:mongodb', 'store:redis', 'store:filesystem', 'store:data-files', 'store:browser-storage', 'store:vector-index', 'store:kafka', 'store:rabbitmq', 'store:sqs', 'store:pubsub', 'store:task-queue', 'store:in-process-events', 'store:job-queue', 'store:elasticsearch', 'store:memcached', 'store:object-storage']);

function channelNoun(storeId: string): string {
  if (storeId === 'store:kafka' || storeId === 'store:pubsub') return 'Topic';
  if (storeId === 'store:redis') return 'Redis key';
  if (storeId === 'store:in-process-events') return 'Event';
  return 'Queue';
}

/** "data/lake/click_events/date={d}" -> "lake/click_events"; null when not a usable literal path */
export function datasetKey(target: string): string | null {
  let t = target.trim().replace(/^['"`]|['"`]$/g, '');
  t = t.split(/[{$*%<]/)[0];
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

interface StoreAcc {
  vias: Set<string>;
  files: Set<string>;
  tables: Set<string>;
}

export function buildResources(ctx: BuildContext, scan: DeploymentScan): void {
  const acc = new Map<string, StoreAcc>();
  const touch = (id: string, via: string, path: string, tables: string[] = []) => {
    const a = acc.get(id) ?? { vias: new Set(), files: new Set(), tables: new Set() };
    a.vias.add(via);
    a.files.add(path);
    for (const t of tables) a.tables.add(t);
    acc.set(id, a);
  };
  const ensure = (r: ResourceRef, ref: SourceRef, rationale: string, status: EvidenceStatus = 'source-confirmed'): boolean => {
    if (!ctx.nodes.has(r.id)) {
      const external = r.kind === 'external' || r.kind === 'ai-service';
      ctx.addNode({
        id: r.id,
        kind: KIND_OF[r.kind],
        level: external ? 'A0' : 'A1',
        name: r.name,
        parentId: external ? null : ctx.sysId,
        layer: r.kind === 'ai-service' ? 'ai' : external ? 'external' : 'data',
        summary: '',
        tags: external ? ['black-box'] : [],
        evidence: { status, method: status === 'inferred' ? 'heuristic' : 'deterministic', refs: [], rationale },
        confidence: status === 'inferred' ? 0.6 : 0.9,
        external,
      });
    } else if (status === 'source-confirmed') {
      const n = ctx.nodes.get(r.id)!;
      if (n.evidence.status !== 'source-confirmed') {
        n.evidence.status = 'source-confirmed';
        n.evidence.method = 'deterministic';
        n.evidence.rationale = rationale;
        n.confidence = 0.9;
      }
    }
    ctx.addNodeRefs(r.id, [ref]);
    return true;
  };

  // non-test code first so that test-only usage never invents a store
  const parsed = ctx.parsedFiles().filter((p) => ctx.files.get(p.path)?.inv.mappedNodeId);
  const ordered = [...parsed.filter((p) => !isTestFile(ctx, p.path)), ...parsed.filter((p) => isTestFile(ctx, p.path))];
  const unknownVias = new Map<string, number>();
  let unmatchedUrls = 0;

  // SQL whose driver the parser could not determine: attribute it to the single relational store
  // known from other evidence (labelled by rationale), otherwise to a generic "Database" node.
  const knownRelational = new Set<string>();
  for (const p of ordered) for (const da of p.dataAccess) {
    const r = resourceForDataAccess(da.via);
    if (r && ['store:sqlite', 'store:postgresql', 'store:mysql'].includes(r.id)) knownRelational.add(r.id);
  }
  for (const { resource } of composeStores(scan)) if (resource && ['store:postgresql', 'store:mysql'].includes(resource.id)) knownRelational.add(resource.id);
  const single = knownRelational.size === 1 ? [...knownRelational][0] : null;
  const genericSqlStore: ResourceRef = single
    ? { id: single, name: resourceNameOf(single), kind: 'datastore' }
    : { id: 'store:database', name: 'Database', kind: 'datastore' };

  // The local filesystem is only a datastore when code persists data to it; reading a config or
  // schema file, creating directories or checking existence is not shown as a store.
  const fsAccesses = ordered.flatMap((p) => p.dataAccess.filter((d) => resourceForDataAccess(d.via)?.id === 'store:filesystem'));
  const fsIsStore = fsAccesses.some((d) => d.kind === 'write' && !/mkdir|rmdir|\brm\b|unlink|stat|exist|access|chmod|chown|watch/i.test(d.statement ?? ''));
  if (fsAccesses.length > 0 && !fsIsStore) {
    ctx.uncertain(`${plural(fsAccesses.length, 'file-system operation')} (reading configuration/schema files, creating directories) ${fsAccesses.length === 1 ? 'is' : 'are'} not shown as a datastore because no data is persisted to files.`);
  }

  for (const p of ordered) {
    const test = isTestFile(ctx, p.path);
    const allow = (id: string) => !test || ctx.nodes.has(id);

    for (const da of p.dataAccess) {
      const res = resourceForDataAccess(da.via) ?? (da.via.toLowerCase() === 'sql' || looksLikeSql(da.statement) ? genericSqlStore : null);
      if (!res) {
        unknownVias.set(da.via, (unknownVias.get(da.via) ?? 0) + 1);
        continue;
      }
      if (res.id === 'store:filesystem' && !fsIsStore) continue;
      if (!allow(res.id)) continue;
      const ref = ctx.ref(p.path, da.line);
      ensure(res, ref, `Accessed from code via ${da.via}.`);
      const kind = da.kind === 'unknown' ? (sqlKind(da.statement) ?? 'unknown') : da.kind;
      const tables = da.target ? [da.target] : tablesFromSql(da.statement);
      touch(res.id, da.via, p.path, tables);
      let edgeKind: EdgeKind = kind === 'read' ? 'reads' : kind === 'write' ? 'writes' : 'uses';
      let verb = edgeKind === 'reads' ? 'reads' : edgeKind === 'writes' ? 'writes' : 'accesses';
      // schema DDL in a schema file defines the store's structure rather than writing data
      const fileClass = ctx.files.get(p.path)?.inv.fileClass;
      if ((fileClass === 'schema' || /\.sql$/i.test(p.path)) && /^\s*(CREATE|ALTER|DROP)\b/i.test(da.statement ?? '')) {
        edgeKind = 'configures';
        verb = 'defines';
      }
      const fileStore = res.id === 'store:filesystem' || res.id === 'store:data-files';
      const dsKey = fileStore && da.target ? datasetKey(da.target) : null;
      const fine = dsKey ? ensureChild(ctx, res, dsKey, `Dataset ${dsKey}`, ref, 'datastore') : null;
      for (const t of tables.length ? tables : [null]) {
        addLeveledEdges(ctx, p.path, da.fromSymbolId, res.id, {
          kind: edgeKind,
          label: t ? `${verb} ${t}` : verb,
          data: t ?? undefined,
          protocol: protocolForDataVia(da.via) ?? (da.via.toLowerCase() === 'sql' ? 'SQL' : da.via),
          rationale: edgeKind === 'configures' ? 'Schema definition (DDL) for this store.' : kind === 'unknown' ? 'Direction (read/write) could not be determined statically.' : undefined,
        }, ref, fine);
      }
    }

    for (const m of p.messaging) {
      const res = resourceForMessaging(m.via);
      if (!allow(res.id)) continue;
      const ref = ctx.ref(p.path, m.line);
      ensure(res, ref, `${m.kind === 'publish' ? 'Published to' : 'Consumed from'} via ${m.via}.`);
      touch(res.id, m.via, p.path, m.channel ? [m.channel] : []);
      const topic = m.channel ? ensureChild(ctx, res, m.channel, `${channelNoun(res.id)} ${m.channel}`, ref, 'queue') : null;
      addLeveledEdges(ctx, p.path, m.fromSymbolId, res.id, {
        kind: m.kind === 'publish' ? 'publishes' : 'consumes',
        label: `${m.kind === 'publish' ? 'publishes to' : 'consumes'} ${m.channel ?? 'messages'}`,
        data: m.channel ?? undefined,
        protocol: protocolForMessaging(m.via),
        async: true,
      }, ref, topic);
    }

    for (const a of p.aiCalls) {
      const res = resourceForAiProvider(a.provider);
      if (!allow(res.id)) continue;
      const ref = ctx.ref(p.path, a.line);
      ensure(res, ref, `Called via the ${a.provider} SDK/API.`);
      touch(res.id, a.provider, p.path);
      // the operation (e.g. messages.create) names the API method; the data crossing the boundary
      // is described only from request fields visible in the call's arguments, otherwise left unknown
      const fields = aiRequestFields(p, a);
      addLeveledEdges(ctx, p.path, a.fromSymbolId, res.id, {
        kind: 'invokes-ai',
        label: a.operation ?? 'model call',
        data: fields.length ? `request fields ${fields.join(', ')}` : undefined,
        protocol: `${a.provider} API`,
      }, ref);
    }

    for (const h of p.httpCalls) {
      const res = resourceForUrl(h.url);
      if (!res) continue;
      if (!allow(res.id)) continue;
      const ref = ctx.ref(p.path, h.line);
      ensure(res, ref, `Called over HTTP from code (${h.via}).`);
      touch(res.id, h.via, p.path);
      const pathPart = (h.url ?? '').replace(/^['"`]?https?:\/\/[^/'"`]+/i, '').replace(/['"`]$/, '') || '/';
      addLeveledEdges(ctx, p.path, h.fromSymbolId, res.id, {
        kind: 'http',
        label: `${h.method ?? 'HTTP'} ${truncate(pathPart, 60)}`,
        protocol: 'HTTP',
      }, ref);
    }
    if (!test) unmatchedUrls += p.httpCalls.filter((h) => !h.url).length;
  }

  // SaaS / AI SDK imports (black boxes) when no explicit call evidence exists for them
  for (const p of ordered) {
    if (isTestFile(ctx, p.path)) continue;
    for (const imp of p.imports) {
      if (!imp.isExternal || !imp.packageName) continue;
      const name = imp.packageName;
      const saas = SAAS_SDKS.find(([re]) => re.test(name))?.[1];
      const aiProvider = AI_SDKS.find(([re]) => re.test(name))?.[1];
      const res = saas ?? (aiProvider ? resourceForAiProvider(aiProvider) : null);
      if (!res) continue;
      if (aiProvider && acc.has(res.id)) continue; // explicit AI call evidence already exists
      const ref = ctx.ref(p.path, imp.line);
      ensure(res, ref, `SDK '${name}' is imported; the service itself is outside the snapshot.`, 'inferred');
      touch(res.id, name, p.path);
      addLeveledEdges(ctx, p.path, null, res.id, {
        kind: 'uses',
        label: `uses ${name} SDK`,
        protocol: 'SDK (HTTPS)',
        status: 'inferred',
        rationale: `Inferred from the import of '${name}'; individual calls were not resolved.`,
      }, ref);
    }
  }

  // Compose services with well-known data images
  for (const { service, resource } of composeStores(scan)) {
    if (!resource) continue;
    const ref = ctx.ref(service.path, service.line ?? undefined, undefined, { configKey: `services.${service.name}.image` });
    ensure(resource, ref, `Declared as Compose service '${service.name}' (image ${service.image}); configuration only.`);
    touch(resource.id, `compose:${service.image}`, service.path);
  }

  // schema files: attach to the relational store, or record a schema-only database
  const schemaFiles = ctx.eligibleFiles().filter((f) => f.inv.fileClass === 'schema' || /\.(sql|prisma)$/i.test(f.inv.path));
  if (schemaFiles.length > 0) {
    const relational = ['store:sqlite', 'store:postgresql', 'store:mysql', 'store:database'].find((id) => ctx.nodes.has(id));
    const refs = schemaFiles.slice(0, 5).map((f) => ctx.fileRef(f.inv.path));
    if (relational) {
      ctx.addNodeRefs(relational, refs);
      const node = ctx.nodes.get(relational)!;
      for (const f of schemaFiles) if (!node.files.includes(f.inv.path)) node.files.push(f.inv.path);
    }
    else if (schemaFiles.some((f) => /\.prisma$/i.test(f.inv.path) || /CREATE\s+TABLE/i.test(f.content ?? ''))) {
      ensure({ id: 'store:database', name: 'Relational database (schema only)', kind: 'datastore' }, refs[0], 'Table definitions (DDL) exist but no data-access code was detected; the database engine is not confirmed.', 'inferred');
      ctx.addNodeRefs('store:database', refs);
      ctx.nodes.get('store:database')!.files.push(...schemaFiles.map((f) => f.inv.path));
      for (const f of schemaFiles) touch('store:database', 'schema', f.inv.path);
    }
  }

  for (const [via, n] of unknownVias) {
    ctx.uncertain(`${plural(n, 'data-access call')} via '${via}' could not be attributed to a known datastore.`);
  }
  if (unmatchedUrls > 0) ctx.uncertain(`${plural(unmatchedUrls, 'HTTP call')} use a computed URL that could not be resolved statically.`);

  // remember per-store facts for summaries
  storeFacts.set(ctx, acc);
}

/** per-build store facts (vias, files, tables) used by summaries */
export const storeFacts = new WeakMap<BuildContext, Map<string, StoreAcc>>();

/** Actors (user / operator / scheduler) and their interacts / schedules edges. */
export function buildActors(ctx: BuildContext, scan: DeploymentScan): void {
  const units = ctx.units;
  const parsed = ctx.parsedFiles().filter((p) => ctx.files.get(p.path)?.inv.mappedNodeId && !isTestFile(ctx, p.path));
  const refsOf = (pred: (p: ParsedFile) => { line: number }[]) =>
    parsed.flatMap((p) => pred(p).slice(0, 2).map((x) => ctx.ref(p.path, x.line))).slice(0, 6);

  // user
  const clients = units.filter((u) => u.kind === 'client');
  const servers = units.filter((u) => u.tags.includes('http-api'));
  const routeRefs = refsOf((p) => p.routes);
  if (routeRefs.length === 0) for (const u of servers) routeRefs.push(...(ctx.nodes.get(u.id)?.evidence.refs.slice(0, 2) ?? []));
  const uiRefs = refsOf((p) => p.uiHandlers);
  if (clients.length > 0 || routeRefs.length > 0 || servers.length > 0) {
    ctx.addNode({
      id: 'actor:user',
      kind: 'actor',
      level: 'A0',
      name: 'User',
      parentId: null,
      layer: 'actor',
      summary: clients.length > 0 ? 'A person using the application through its user interface.' : 'A client or person calling the HTTP API.',
      evidence: {
        status: 'inferred',
        method: 'heuristic',
        refs: [...uiRefs, ...routeRefs].slice(0, 6),
        rationale: clients.length > 0 ? 'Inferred from UI code (event handlers/components).' : 'Inferred from HTTP routes exposed by the system.',
      },
      confidence: 0.7,
    });
    if (clients.length > 0) {
      for (const u of clients) {
        ctx.addEdge({ kind: 'interacts', source: 'actor:user', target: u.id, label: 'uses the UI', protocol: 'browser UI', refs: uiRefs.length ? uiRefs : ctx.nodes.get(u.id)!.evidence.refs.slice(0, 3), status: 'inferred', method: 'heuristic', rationale: 'Users interact with the client unit.' });
      }
    } else {
      for (const u of units.filter((x) => x.tags.includes('http-api'))) {
        ctx.addEdge({ kind: 'interacts', source: 'actor:user', target: u.id, label: 'calls the HTTP API', protocol: 'HTTP', refs: routeRefs, status: 'inferred', method: 'heuristic', rationale: 'No client code in the snapshot; callers of the API are outside it.' });
      }
    }
  }

  // operator: CLI units, CLI commands, runnable scripts
  const cliUnits = units.filter((u) => u.kind === 'cli');
  const cliRefs = refsOf((p) => p.cliCommands);
  if (cliUnits.length > 0 || cliRefs.length > 0) {
    ctx.addNode({
      id: 'actor:operator',
      kind: 'actor',
      level: 'A0',
      name: 'Operator',
      parentId: null,
      layer: 'actor',
      summary: 'A developer or operator running command-line tools and scripts.',
      evidence: { status: 'inferred', method: 'heuristic', refs: cliRefs, rationale: 'Inferred from command-line entry points.' },
      confidence: 0.7,
    });
    const targets = new Set(cliUnits.map((u) => u.id));
    for (const p of parsed) if (p.cliCommands.length > 0) {
      const u = ctx.unitOfFile.get(p.path);
      if (u) targets.add(u);
    }
    for (const t of targets) {
      ctx.addEdge({ kind: 'interacts', source: 'actor:operator', target: t, label: 'runs commands', protocol: 'command line', refs: cliRefs.length ? cliRefs : ctx.nodes.get(t)!.evidence.refs.slice(0, 3), status: 'inferred', method: 'heuristic', rationale: 'Operators run the command-line entry points.' });
    }
  }

  // scheduler: jobs / DAGs / CI cron schedules
  const jobFiles = parsed.filter((p) => p.jobs.length > 0);
  const pipelineUnits = units.filter((u) => u.kind === 'pipeline');
  if (jobFiles.length > 0 || scan.ciSchedules.length > 0 || pipelineUnits.length > 0) {
    const refs = [...refsOf((p) => p.jobs), ...scan.ciSchedules.map((s) => ctx.ref(s.path, s.line ?? undefined))].slice(0, 6);
    ctx.addNode({
      id: 'actor:scheduler',
      kind: 'actor',
      level: 'A0',
      name: 'Scheduler',
      parentId: null,
      layer: 'actor',
      summary: 'A scheduler or orchestrator that triggers jobs and pipelines (configuration, not observed runs).',
      evidence: { status: 'inferred', method: 'heuristic', refs, rationale: 'Inferred from job/DAG definitions and schedules.' },
      confidence: 0.7,
    });
    for (const p of jobFiles) {
      for (const j of p.jobs) {
        const ref = ctx.ref(p.path, j.line);
        const data = j.schedule ?? undefined;
        for (const target of [ctx.unitOfFile.get(p.path), ctx.componentOfFile.get(p.path)]) {
          if (!target || !ctx.nodes.has(target)) continue;
          ctx.addEdge({ kind: 'schedules', source: 'actor:scheduler', target, label: j.schedule ? `schedule ${j.schedule}` : `triggers ${j.name}`, data, protocol: j.framework, async: true, refs: [ref], rationale: j.schedule ? undefined : 'Trigger configuration not literal; schedule unknown.' });
        }
      }
    }
    for (const u of pipelineUnits) {
      if (jobFiles.some((p) => ctx.unitOfFile.get(p.path) === u.id)) continue;
      ctx.addEdge({ kind: 'schedules', source: 'actor:scheduler', target: u.id, label: 'runs pipeline', async: true, refs: ctx.nodes.get(u.id)!.evidence.refs.slice(0, 3), status: 'inferred', method: 'heuristic', rationale: 'Pipeline unit without a literal schedule definition.' });
    }
  }
}
