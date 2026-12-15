/**
 * Framework / library call-pattern recognition for the JS/TS extractor.
 *
 * Every rule here is syntactic: it looks at callee paths, literal arguments and
 * where a receiver variable was initialised (`const app = express()`), plus the
 * packages the file imports. Nothing is evaluated. When a rule has to guess
 * (e.g. a receiver *named* `router` in a file importing express) it only fires
 * on shapes that are hard to confuse (path literal + handler argument).
 */
import ts from 'typescript';
import type {
  ParsedDataAccess,
  ParsedHttpCall,
  ParsedMessaging,
  ParsedRoute,
  ParsedUiHandler,
  SymbolInfo,
} from '@codeatlas/shared';
import { HTML_TAGS, basename, collapse, isStatusCode, joinRoutePath } from './common.js';
import { jsPackageName, resolveJsSpecifier } from './resolve.js';
import { classifySql, looksLikeSql } from './sql.js';
import { addEmbeddedTables, type JsExtractor } from './typescript.js';
import {
  containsCall,
  exprPath,
  fnSummary,
  isFunctionLike,
  literalText,
  numericLiteral,
  objProp,
  propName,
  rootIdent,
  unwrap,
  type Scope,
} from './tsUtil.js';

interface Origin {
  kind: string;
  detail?: string | null;
}

const ROUTER_KINDS = new Set(['express-app', 'express-router', 'fastify', 'koa', 'koa-router', 'hono']);
const ROUTER_NAME = /^(app|router|api|apiRouter|server|routes|fastify|instance|\w+Router|\w+Routes|\w+App)$/;
const ROUTE_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'del', 'options', 'head', 'all']);
const SERVER_PKGS: [string, string][] = [
  ['express', 'express'],
  ['fastify', 'fastify'],
  ['koa', 'koa'],
  ['@koa/router', 'koa'],
  ['koa-router', 'koa'],
  ['hono', 'hono'],
  ['restify', 'other'],
  ['polka', 'other'],
  ['@hapi/hapi', 'hapi'],
];
const GENERIC_MIDDLEWARE = /^(express\.(json|urlencoded|static|raw|text)|cors|helmet|morgan|compression|cookieParser|bodyParser\.\w+|session|passport\.(initialize|session)|rateLimit|serveStatic|favicon|logger|pinoHttp|methodOverride|express-session)$/;

const SQL_DRIVERS: [string, string][] = [
  ['better-sqlite3', 'better-sqlite3'],
  ['node:sqlite', 'node:sqlite'],
  ['sqlite3', 'sqlite3'],
  ['sqlite', 'sqlite'],
  ['pg', 'pg'],
  ['pg-promise', 'pg'],
  ['postgres', 'postgres'],
  ['@neondatabase/serverless', 'postgres'],
  ['@vercel/postgres', 'postgres'],
  ['mysql2', 'mysql2'],
  ['mysql', 'mysql'],
  ['knex', 'knex'],
  ['@prisma/client', 'prisma'],
  ['mongoose', 'mongoose'],
  ['mongodb', 'mongodb'],
  ['sequelize', 'sequelize'],
  ['typeorm', 'typeorm'],
];

const PRISMA_READ = new Set(['findMany', 'findUnique', 'findFirst', 'findUniqueOrThrow', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy']);
const PRISMA_WRITE = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']);
const MONGOOSE_STRONG = new Set(['find', 'findOne', 'findById', 'findByIdAndUpdate', 'findByIdAndDelete', 'findByIdAndRemove', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'insertMany', 'updateOne', 'updateMany', 'deleteOne', 'deleteMany', 'countDocuments', 'estimatedDocumentCount', 'aggregate', 'replaceOne', 'bulkWrite']);
const MONGO_WRITE = /^(insert|update|delete|replace|findOneAndUpdate|findOneAndDelete|findOneAndReplace|findByIdAndUpdate|findByIdAndDelete|findByIdAndRemove|bulkWrite|create|save|remove)/;
const REDIS_READ = new Set(['get', 'mget', 'hget', 'hgetall', 'hmget', 'exists', 'keys', 'scan', 'lrange', 'llen', 'smembers', 'sismember', 'scard', 'zrange', 'zrangebyscore', 'zscore', 'zcard', 'ttl', 'getex', 'hexists', 'hkeys', 'hvals', 'xread', 'xrange']);
const REDIS_WRITE = new Set(['set', 'setex', 'setnx', 'mset', 'del', 'unlink', 'hset', 'hmset', 'hdel', 'hincrby', 'incr', 'incrby', 'decr', 'decrby', 'expire', 'pexpire', 'sadd', 'srem', 'zadd', 'zrem', 'zincrby', 'xadd', 'append', 'getdel', 'flushall', 'flushdb', 'rpoplpush', 'lmove', 'ltrim', 'lrem', 'lset']);
const REDIS_PUSH = new Set(['lpush', 'rpush', 'lPush', 'rPush']);
const REDIS_POP = new Set(['blpop', 'brpop', 'lpop', 'rpop', 'blPop', 'brPop', 'lPop', 'rPop', 'brpoplpush', 'blmove']);
const FS_READ = new Set(['readFile', 'readFileSync', 'createReadStream', 'readdir', 'readdirSync', 'readJson', 'readJsonSync', 'readJSON', 'existsSync', 'stat', 'statSync', 'access', 'accessSync', 'opendir', 'readlink', 'pathExists']);
const FS_WRITE = new Set(['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'createWriteStream', 'mkdir', 'mkdirSync', 'unlink', 'unlinkSync', 'rm', 'rmSync', 'rmdir', 'rmdirSync', 'rename', 'renameSync', 'copyFile', 'copyFileSync', 'writeJson', 'writeJsonSync', 'outputFile', 'outputJson', 'ensureDir', 'remove', 'cp', 'cpSync', 'truncate']);
const AXIOS_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'request']);

interface UiExtra {
  label?: string | null;
  intrinsic?: boolean;
  componentName?: string | null;
}

/** Events that are never user actions: async completion, transport, process and stream signals. */
const NON_UI_EVENTS = new Set([
  'abort', 'message', 'messageerror', 'error', 'open', 'close', 'data', 'end', 'finish', 'exit', 'connect', 'connection', 'disconnect',
  'timeout', 'drain', 'readable', 'request', 'response', 'upgrade', 'listening', 'uncaughtException', 'unhandledRejection', 'beforeExit',
  'SIGINT', 'SIGTERM', 'SIGHUP', 'online', 'offline', 'storage', 'statechange', 'success', 'upgradeneeded', 'blocked', 'versionchange',
  'complete', 'progress', 'loadstart', 'loadend', 'readystatechange', 'icecandidate', 'track', 'datachannel', 'controllerchange',
  'updatefound', 'install', 'activate', 'fetch', 'push', 'sync', 'animationend', 'transitionend', 'animationstart', 'transitionstart',
]);
/** Page lifecycle events: a UI entry ("Load the page") only when registered on window/document. */
const PAGE_EVENTS = new Set(['load', 'DOMContentLoaded', 'beforeunload', 'unload', 'pagehide', 'pageshow', 'visibilitychange', 'hashchange', 'popstate', 'resize']);
/** Direct user-interaction events. */
const USER_EVENTS = new Set([
  'click', 'dblclick', 'submit', 'change', 'input', 'keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout',
  'mouseenter', 'mouseleave', 'pointerdown', 'pointerup', 'pointermove', 'touchstart', 'touchend', 'touchmove', 'focus', 'blur', 'focusin',
  'focusout', 'scroll', 'wheel', 'contextmenu', 'dragstart', 'drag', 'dragend', 'dragover', 'dragenter', 'dragleave', 'drop', 'paste', 'copy',
  'cut', 'select', 'reset', 'search', 'toggle',
]);
const NODE_BUILTIN_PKGS = new Set(['fs', 'path', 'http', 'https', 'http2', 'net', 'child_process', 'worker_threads', 'os', 'stream', 'zlib', 'cluster', 'dgram', 'tls', 'readline', 'events', 'crypto', 'url', 'util']);
/** React-style state setter: setOpen(...), setItems(...) */
const SETTER = /^set[A-Z]\w*$/;
const NAVIGATION = /^(navigate|redirect|goto)$|^(router|history|navigation|location|Router)\.|^window\.(location|history|open)\b/;
/** Calls rooted here are pure / local (no I/O): Math.max, JSON.parse, console.log, Number(x) ... */
const TRIVIAL_ROOTS = new Set([
  'Math', 'JSON', 'Number', 'String', 'Boolean', 'Object', 'Array', 'Date', 'console', 'Symbol', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'encodeURIComponent', 'decodeURIComponent', 'structuredClone', 'Set', 'Map', 'URLSearchParams', 'RegExp', 'Intl', 'setTimeout', 'clearTimeout',
  'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask',
]);
/** Methods that only compute values or touch the focused DOM node (no request, storage or navigation). */
const TRIVIAL_METHODS = new Set([
  'preventDefault', 'stopPropagation', 'stopImmediatePropagation', 'persist', 'focus', 'blur', 'select', 'scrollIntoView', 'scrollTo', 'toggle',
  'map', 'filter', 'reduce', 'find', 'findIndex', 'findLast', 'findLastIndex', 'some', 'every', 'includes', 'indexOf', 'slice', 'concat', 'join',
  'split', 'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'replace', 'replaceAll', 'sort', 'toSorted', 'reverse', 'toReversed',
  'flat', 'flatMap', 'at', 'keys', 'values', 'entries', 'toString', 'toFixed', 'startsWith', 'endsWith', 'padStart', 'padEnd', 'has', 'getTime',
  'toISOString', 'valueOf', 'localeCompare', 'charAt', 'substring', 'with', 'then', 'catch', 'finally',
]);

/**
 * Tidy a control label: collapse whitespace, drop empty brackets left by dynamic parts
 * (`Internal calls ({n})` -> "Internal calls") and edge punctuation/arrows; null when no word remains.
 */
function cleanLabel(raw: string, max: number): string | null {
  const r = raw.replace(/\s+/g, ' ').trim();
  if (/^[+-]?\d+$/.test(r)) return r; // "+1", "-5"
  const t = r
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(LABEL_EDGE, '')
    .replace(/\s+/g, ' ')
    .trim();
  return /\p{L}{2,}|\p{L}\p{N}|\p{N}\p{L}/u.test(t) ? collapse(t, max) : null;
}
const LABEL_EDGE = /^[\s·•←-↓‹›«»…–—:;,.!?|/*+=~^-]+|[\s·•←-↓‹›«»…–—:;,.!?|/*+=~^-]+$/g;

/** JSX tag that renders a DOM element directly: lowercase (`button`, `my-element`), `svg:rect`, or `motion.button`-style wrappers of an HTML tag. */
function isIntrinsicTag(tag: ts.JsxTagNameExpression): boolean {
  if (ts.isIdentifier(tag)) return /^[a-z]/.test(tag.text);
  if (ts.isJsxNamespacedName(tag)) return true;
  if (ts.isPropertyAccessExpression(tag)) return HTML_TAGS.has(tag.name.text);
  return false;
}

/** `req.url === '/x'`, `'/x' === req.url`, `pathname === '/x'` inside a node:http request handler. */
const MANUAL_URL = /\b(?:req|request)\.url\s*===?\s*['"`]([^'"`]+)['"`]|['"`]([^'"`]+)['"`]\s*===?\s*(?:req|request)\.url\b|\bpathname\s*===?\s*['"`]([^'"`]+)['"`]/;
const MANUAL_METHOD = /\b(?:req|request)\.method\s*===?\s*['"`]([A-Za-z]+)['"`]|['"`]([A-Za-z]+)['"`]\s*===?\s*(?:req|request)\.method\b/;

function methodOf(cond: string): string | null {
  const m = MANUAL_METHOD.exec(cond);
  return m ? (m[1] ?? m[2]).toUpperCase() : null;
}

/** Express/Fastify/... route registration info gathered for the post-pass. */
type RouteHandler = { fn?: ts.FunctionLikeDeclaration; ref?: string; text: string };

export class JsPatterns {
  private readonly origins = new Map<string, Origin>();
  /** router key -> middleware registered with R.use(mw) so far */
  private readonly routerMiddleware = new Map<string, string[]>();
  /** prepared statement variable path -> SQL + scope where it was prepared */
  private readonly preparedStmts = new Map<string, { sql: string; scope: SymbolInfo | null }>();
  /** consumer receiver path -> consume facts awaiting a handler (kafka run / consume) */
  private readonly consumerFacts = new Map<string, ParsedMessaging[]>();
  private readonly listenScopes = new Set<SymbolInfo>();
  private listenAtModule = false;
  private processArgvSeen = false;
  private sqlDriverCache: string | null | undefined;

  constructor(private readonly x: JsExtractor) {}

  // -------------------------------------------------------------------------
  // origins
  // -------------------------------------------------------------------------

  originOf(path: string | null): Origin | null {
    if (!path) return null;
    return this.origins.get(path) ?? null;
  }

  isRouterVar(name: string): boolean {
    const o = this.origins.get(name);
    return !!o && ROUTER_KINDS.has(o.kind);
  }

  /** Pre-populate package bindings from `require` declarations and compute variable origins. */
  prescanOrigins(): void {
    const decls: { key: string; init: ts.Expression }[] = [];
    const walk = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && n.initializer) {
        const init = unwrap(n.initializer);
        // external require bindings, so `const express = require('express')` is known before the walk
        let req: ts.CallExpression | null = null;
        if (ts.isCallExpression(init) && this.x.isRequireCall(init)) req = init;
        else if (ts.isPropertyAccessExpression(init) && ts.isCallExpression(unwrap(init.expression)) && this.x.isRequireCall(unwrap(init.expression) as ts.CallExpression)) req = unwrap(init.expression) as ts.CallExpression;
        if (req) {
          const spec = literalText(req.arguments[0]);
          if (spec) {
            const res = resolveJsSpecifier(this.x.ctx, this.x.path, spec);
            if (res.isExternal && res.packageName) {
              this.x.importedPkgs.add(res.packageName);
              const names = ts.isIdentifier(n.name) ? [n.name.text] : ts.isObjectBindingPattern(n.name) ? n.name.elements.map((e) => (ts.isIdentifier(e.name) ? e.name.text : '')).filter(Boolean) : [];
              for (const nm of names) this.x.localPkg.set(nm, res.packageName);
            }
          }
        }
        if (ts.isIdentifier(n.name)) decls.push({ key: n.name.text, init });
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const left = exprPath(n.left);
        if (/^(this\.)?[\w$]+$/.test(left)) decls.push({ key: left, init: unwrap(n.right) });
      } else if (ts.isPropertyDeclaration(n) && n.initializer && n.name && ts.isIdentifier(n.name)) {
        decls.push({ key: `this.${n.name.text}`, init: unwrap(n.initializer) });
      }
      ts.forEachChild(n, walk);
    };
    walk(this.x.sf);
    for (const d of decls) {
      const o = this.originOfExpr(d.init);
      if (o && !this.origins.has(d.key)) this.origins.set(d.key, o);
    }
    this.x.link.sqlDriver = this.fileSqlDriver();
    this.collectMongooseModels();
  }

  private originOfExpr(e0: ts.Expression): Origin | null {
    const e = unwrap(e0);
    if (ts.isNewExpression(e)) {
      const c = exprPath(e.expression);
      const parts = c.split('.');
      const pkg = this.x.pkgOf(parts[0]);
      const last = parts[parts.length - 1];
      const arg0 = e.arguments?.[0];
      if (pkg === 'better-sqlite3') return { kind: 'sql-db', detail: 'better-sqlite3' };
      if (pkg === 'node:sqlite' || last === 'DatabaseSync') return { kind: 'sql-db', detail: 'node:sqlite' };
      if (pkg === 'sqlite3') return { kind: 'sql-db', detail: 'sqlite3' };
      if (pkg === 'pg' || pkg === 'pg-pool') return { kind: 'sql-db', detail: 'pg' };
      if (pkg === '@prisma/client' || last === 'PrismaClient') return { kind: 'prisma' };
      if (pkg === 'mongodb' && last === 'MongoClient') return { kind: 'mongo-client' };
      if (pkg === 'ioredis') return { kind: 'redis', detail: 'ioredis' };
      if (pkg === 'kafkajs' && last === 'Kafka') return { kind: 'kafka' };
      if (last === 'EventEmitter') return { kind: 'emitter' };
      if ((pkg === 'bull' || pkg === 'bullmq' || pkg === 'bee-queue') && last !== 'Worker' && last !== 'QueueEvents') return { kind: 'queue', detail: `${pkg}|${literalText(arg0) ?? ''}` };
      if (pkg === 'agenda') return { kind: 'agenda' };
      if (pkg === 'commander' && last === 'Command') return { kind: 'commander' };
      if (pkg === 'koa' && last !== 'Router') return { kind: 'koa' };
      if (pkg === 'koa-router' || pkg === '@koa/router') return { kind: 'koa-router', detail: literalText(objProp(arg0, 'prefix') ?? undefined) ?? '' };
      if (pkg === 'hono' && last === 'Hono') return { kind: 'hono', detail: '' };
      if (pkg === '@anthropic-ai/sdk') return { kind: 'anthropic' };
      if (pkg === 'openai') return { kind: 'openai' };
      if (last === 'XMLHttpRequest') return { kind: 'xhr' };
      if (last === 'Map' || last === 'WeakMap' || last === 'Set' || last === 'WeakSet') return { kind: 'collection' };
      if (pkg === '@google-cloud/pubsub') return { kind: 'pubsub' };
      if (pkg && /sqs|aws-sdk/.test(pkg) && /SQS/.test(last)) return { kind: 'sqs' };
      if (last === 'WebSocketServer' || (pkg === 'ws' && last === 'Server')) return { kind: 'ws-server' };
      return null;
    }
    if (!ts.isCallExpression(e)) return null;
    const calleeE = unwrap(e.expression);
    // require('x')(...) and require('express').Router()
    if (ts.isCallExpression(calleeE) && this.x.isRequireCall(calleeE)) {
      const spec = literalText(calleeE.arguments[0]);
      const pkg = spec ? jsPackageName(spec) : null;
      if (pkg === 'express') return { kind: 'express-app' };
      if (pkg === 'fastify') return { kind: 'fastify' };
      if (pkg === 'knex') return { kind: 'knex' };
      if (pkg === 'socket.io') return { kind: 'socketio' };
      return null;
    }
    if (ts.isPropertyAccessExpression(calleeE) && ts.isCallExpression(unwrap(calleeE.expression)) && this.x.isRequireCall(unwrap(calleeE.expression) as ts.CallExpression)) {
      const spec = literalText((unwrap(calleeE.expression) as ts.CallExpression).arguments[0]);
      if (spec && jsPackageName(spec) === 'express' && calleeE.name.text === 'Router') return { kind: 'express-router' };
      return null;
    }
    // new Hono().basePath('/api')
    if (ts.isPropertyAccessExpression(calleeE) && calleeE.name.text === 'basePath') {
      const inner = this.originOfExpr(calleeE.expression);
      if (inner?.kind === 'hono') return { kind: 'hono', detail: literalText(e.arguments[0]) ?? '' };
    }
    const c = exprPath(calleeE);
    const parts = c.split('.');
    const root = parts[0];
    const last = parts[parts.length - 1];
    const pkg = this.x.pkgOf(root);
    const binding = this.x.link.bindings.get(root);
    const arg0 = e.arguments[0];
    if (pkg === 'express') {
      if (last === 'Router') return { kind: 'express-router' };
      if (parts.length === 1 && binding && binding.imported !== 'Router') return { kind: 'express-app' };
      if (parts.length === 1 && !binding) return { kind: 'express-app' };
    }
    if (pkg === 'fastify') return { kind: 'fastify' };
    if (pkg === 'hono' && last === 'basePath') return { kind: 'hono', detail: literalText(arg0) ?? '' };
    if (pkg === 'knex') return { kind: 'knex' };
    if (pkg === 'mongoose' && last === 'model') return { kind: 'mongoose-model', detail: literalText(arg0) };
    if (pkg === 'redis' && last === 'createClient') return { kind: 'redis', detail: 'redis' };
    if ((pkg === 'mysql' || pkg === 'mysql2') && /^create(Pool|Connection)$/.test(last)) return { kind: 'sql-db', detail: pkg };
    if (pkg === 'sqlite' && last === 'open') return { kind: 'sql-db', detail: 'sqlite' };
    if (pkg === 'postgres' || pkg === '@neondatabase/serverless') return { kind: 'sql-db', detail: 'postgres' };
    if (pkg === 'pg-promise') return { kind: 'sql-db', detail: 'pg' };
    if (pkg === 'amqplib' && last === 'connect') return { kind: 'amqp-conn' };
    if (last === 'createChannel' || last === 'createConfirmChannel') return { kind: 'amqp-channel' };
    const rootOrigin = this.origins.get(root);
    if (rootOrigin?.kind === 'kafka' && last === 'producer') return { kind: 'kafka-producer' };
    if (rootOrigin?.kind === 'kafka' && last === 'consumer') return { kind: 'kafka-consumer' };
    if (rootOrigin?.kind === 'hono' && last === 'basePath') return { kind: 'hono', detail: literalText(arg0) ?? '' };
    if (rootOrigin?.kind === 'express-app' && last === 'listen') return { kind: 'http-server' };
    if (rootOrigin?.kind === 'sql-db' && last === 'prepare') return { kind: 'prepared', detail: this.sqlText(arg0) };
    if (pkg === 'axios' && last === 'create') return { kind: 'axios-instance', detail: this.urlText(objProp(arg0, 'baseURL') ?? undefined) ?? '' };
    if (pkg === 'ky' && (last === 'create' || last === 'extend')) return { kind: 'ky-instance', detail: this.urlText(objProp(arg0, 'prefixUrl') ?? undefined) ?? '' };
    if (/(^|\.)querySelector(All)?$/.test(c) || /(^|\.)closest$/.test(c)) return { kind: 'element', detail: literalText(arg0) };
    if (/(^|\.)getElementById$/.test(c)) {
      const id = literalText(arg0);
      return { kind: 'element', detail: id ? `#${id}` : null };
    }
    if (/(^|\.)getElementsByClassName$/.test(c)) {
      const cls = literalText(arg0);
      return { kind: 'element', detail: cls ? `.${cls}` : null };
    }
    if ((pkg === 'node:http' || pkg === 'node:https' || pkg === 'node:http2') && /^create(Secure)?Server$/.test(last)) return { kind: 'http-server' };
    if (pkg === 'socket.io') return { kind: 'socketio' };
    if (pkg === 'bullmq' && last === 'Queue') return { kind: 'queue', detail: `bullmq|${literalText(arg0) ?? ''}` };
    if (pkg === 'bull' && parts.length === 1) return { kind: 'queue', detail: `bull|${literalText(arg0) ?? ''}` };
    if (pkg === '@supabase/supabase-js' && last === 'createClient') return { kind: 'supabase' };
    return null;
  }

  private fileSqlDriver(): string | null {
    if (this.sqlDriverCache !== undefined) return this.sqlDriverCache;
    let found: string | null = null;
    for (const [pkg, via] of SQL_DRIVERS) {
      if (this.x.importedPkgs.has(pkg) || (pkg === 'mysql2' && this.x.importedPkgs.has('mysql2/promise'))) {
        found = via;
        break;
      }
    }
    this.sqlDriverCache = found;
    return found;
  }

  private serverFramework(): string | null {
    for (const [pkg, fw] of SERVER_PKGS) if (this.x.importedPkgs.has(pkg)) return fw;
    return null;
  }

  // -------------------------------------------------------------------------
  // text rendering
  // -------------------------------------------------------------------------

  /**
   * URL/path-shaped text: literals as-is, templates keep `${expr}` placeholders,
   * '+' concatenation is normalised to template shape, known string constants are inlined.
   * Returns null when there is no literal part at all.
   */
  urlText(e: ts.Expression | undefined): string | null {
    if (!e) return null;
    const u = unwrap(e);
    const out = this.renderUrl(u);
    if (out === null) return null;
    return out.hasLiteral ? out.text : null;
  }

  private renderUrl(u: ts.Expression): { text: string; hasLiteral: boolean } | null {
    if (ts.isStringLiteral(u) || ts.isNoSubstitutionTemplateLiteral(u)) return { text: u.text, hasLiteral: true };
    if (ts.isTemplateExpression(u)) {
      let text = u.head.text;
      let hasLiteral = u.head.text.length > 0;
      for (const span of u.templateSpans) {
        const inner = unwrap(span.expression);
        const c = ts.isIdentifier(inner) ? this.x.stringConsts.get(inner.text) : undefined;
        if (c !== undefined) {
          text += c;
          hasLiteral = true;
        } else text += `\${${collapse(span.expression.getText(this.x.sf), 60)}}`;
        text += span.literal.text;
        if (span.literal.text) hasLiteral = true;
      }
      return { text, hasLiteral };
    }
    if (ts.isBinaryExpression(u) && u.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const l = this.renderUrl(unwrap(u.left)) ?? { text: `\${${collapse(u.left.getText(this.x.sf), 60)}}`, hasLiteral: false };
      const r = this.renderUrl(unwrap(u.right)) ?? { text: `\${${collapse(u.right.getText(this.x.sf), 60)}}`, hasLiteral: false };
      return { text: l.text + r.text, hasLiteral: l.hasLiteral || r.hasLiteral };
    }
    if (ts.isIdentifier(u)) {
      const c = this.x.stringConsts.get(u.text);
      if (c !== undefined) return { text: c, hasLiteral: true };
      return { text: `\${${u.text}}`, hasLiteral: false };
    }
    if (ts.isCallExpression(u)) {
      // path.join(__dirname, 'data', 'tasks.json') -> ${__dirname}/data/tasks.json
      const c = exprPath(u.expression);
      if (/^(path\.)?(join|resolve)$/.test(c) && u.arguments.length) {
        const parts = u.arguments.map((a) => this.renderUrl(unwrap(a)) ?? { text: `\${${collapse(a.getText(this.x.sf), 40)}}`, hasLiteral: false });
        return { text: parts.map((p) => p.text).join('/').replace(/\/{2,}/g, '/'), hasLiteral: parts.some((p) => p.hasLiteral) };
      }
      if (/^new URL$|^URL$/.test(c)) return null;
    }
    if (ts.isPropertyAccessExpression(u)) return { text: `\${${exprPath(u)}}`, hasLiteral: false };
    return null;
  }

  /** SQL text of an argument: literal, template (with ${} placeholders) or a known constant. */
  sqlText(e: ts.Expression | undefined): string | null {
    if (!e) return null;
    const u = unwrap(e);
    if (ts.isStringLiteral(u) || ts.isNoSubstitutionTemplateLiteral(u)) return u.text;
    if (ts.isTemplateExpression(u)) return this.urlText(u);
    if (ts.isIdentifier(u)) return this.x.stringConsts.get(u.text) ?? null;
    if (ts.isBinaryExpression(u)) return this.urlText(u);
    return null;
  }

  /** Per-call metadata kept for the post-pass (HTTP-wrapper propagation). */
  callArgsMeta(node: ts.CallExpression | ts.NewExpression): { argTexts?: (string | null)[]; methodLiteral?: string | null } {
    const args = node.arguments ?? [];
    if (!args.length) return {};
    const argTexts = args.slice(0, 3).map((a) => this.urlText(a));
    let methodLiteral: string | null = null;
    for (const a of args) {
      const m = literalText(objProp(a, 'method') ?? undefined);
      if (m) methodLiteral = m.toUpperCase();
    }
    if (argTexts.every((t) => t === null) && !methodLiteral) return {};
    return { argTexts, methodLiteral };
  }

  /** Readable label for an element receiver: '#task-form', 'document', 'form'. */
  private elementLabel(recv: ts.Expression): string {
    const u = unwrap(recv);
    if (ts.isIdentifier(u)) {
      const o = this.origins.get(u.text);
      if (o?.kind === 'element' && o.detail) return o.detail;
      return u.text;
    }
    if (ts.isPropertyAccessExpression(u) && u.expression.kind === ts.SyntaxKind.ThisKeyword) {
      const o = this.origins.get(`this.${u.name.text}`);
      if (o?.kind === 'element' && o.detail) return o.detail;
    }
    if (ts.isCallExpression(u)) {
      const c = exprPath(u.expression);
      const lit = literalText(u.arguments[0]);
      if (lit && /getElementById$/.test(c)) return `#${lit}`;
      if (lit && /querySelector(All)?$|^\$$|^jQuery$/.test(c)) return lit;
    }
    return collapse(u.getText(this.x.sf), 60);
  }

  // -------------------------------------------------------------------------
  // dispatch
  // -------------------------------------------------------------------------

  onCall(node: ts.CallExpression, callee: string, scope: Scope): void {
    const ex = unwrap(node.expression);
    if (ts.isPropertyAccessExpression(ex)) {
      const method = ex.name.text;
      const recv = ex.expression;
      this.routes(node, method, recv, scope);
      this.httpMember(node, callee, method, recv, scope);
      this.dataMember(node, callee, method, recv, scope);
      this.messagingMember(node, callee, method, recv, scope);
      this.aiMember(node, callee, method, recv, scope);
      this.jobsMember(node, callee, method, recv, scope);
      this.cliMember(node, method, recv, scope);
      this.uiMember(node, method, recv, scope);
      this.listen(node, method, recv, scope);
    } else if (ts.isIdentifier(ex)) {
      this.identifierCall(node, ex.text, scope);
    } else if (ts.isElementAccessExpression(ex) && !ts.isStringLiteralLike(ex.argumentExpression) && !ts.isNumericLiteral(ex.argumentExpression)) {
      this.x.pf.dynamic.push({ line: this.x.lineOf(node), description: `computed member call: ${collapse(ex.getText(this.x.sf), 80)}(...)` });
    } else if (ts.isCallExpression(ex)) {
      // require('debug')('x')(...) etc.: nothing to classify
    }
  }

  onNew(node: ts.NewExpression, callee: string, scope: Scope): void {
    const parts = callee.split('.');
    const pkg = this.x.pkgOf(parts[0]);
    const last = parts[parts.length - 1];
    const args = node.arguments ?? ts.factory.createNodeArray<ts.Expression>();
    const line = this.x.lineOf(node);
    if (last === 'Function' && parts.length === 1) {
      this.x.pf.dynamic.push({ line, description: 'new Function(...) builds code from strings at runtime' });
      return;
    }
    if ((pkg === 'cron' && last === 'CronJob') || last === 'CronJob') {
      const schedule = literalText(args[0]);
      const h = this.handlerOf(args[1], `cron ${schedule ?? ''} job`.replace(/\s+/g, ' '), 'function', scope);
      this.pushJob(schedule ?? 'cron', schedule, 'node-cron', h, line, scope);
      return;
    }
    if (pkg === 'bullmq' && last === 'Worker') {
      const q = literalText(args[0]);
      const h = this.handlerOf(args[1], `${q ?? 'queue'} worker processor`, 'function', scope);
      this.pushJob(q ?? 'bullmq worker', null, 'bullmq', h, line, scope);
      const fact: ParsedMessaging = { kind: 'consume', channel: q, via: 'bullmq', line, fromSymbolId: scope.sym?.id ?? null };
      this.x.pf.messaging.push(fact);
      this.applyHandlerToFact(fact, h);
      return;
    }
    if ((pkg && /sqs/.test(pkg)) || /^(SendMessage|SendMessageBatch|ReceiveMessage)Command$/.test(last)) {
      if (/^SendMessage(Batch)?Command$/.test(last)) this.pushMessaging('publish', this.urlText(objProp(args[0], 'QueueUrl') ?? undefined), 'sqs', line, scope);
      else if (last === 'ReceiveMessageCommand') this.pushMessaging('consume', this.urlText(objProp(args[0], 'QueueUrl') ?? undefined), 'sqs', line, scope);
    }
    if (pkg === 'kafkajs' || pkg === '@langchain/langgraph' || pkg === 'langchain') {
      // client construction: nothing to record beyond the call itself
    }
    if (pkg === '@langchain/anthropic' || pkg === '@langchain/openai') {
      this.x.pf.aiCalls.push({ provider: pkg.includes('anthropic') ? 'anthropic' : 'openai', operation: `${last} (client)`, line, fromSymbolId: scope.sym?.id ?? null });
    }
  }

  // -------------------------------------------------------------------------
  // routes
  // -------------------------------------------------------------------------

  private routeReceiver(recv: ts.Expression, node: ts.CallExpression): { framework: string; root: string } | null {
    const u = unwrap(recv);
    let root: string | null = null;
    if (ts.isIdentifier(u)) root = u.text;
    else if (ts.isPropertyAccessExpression(u) && u.expression.kind === ts.SyntaxKind.ThisKeyword) root = `this.${u.name.text}`;
    if (!root) return null;
    const origin = this.origins.get(root);
    if (origin && ROUTER_KINDS.has(origin.kind)) return { framework: this.frameworkOf(origin.kind), root };
    if (origin) return null; // known non-router receiver (database, map, http client ...)
    const bare = root.replace(/^this\./, '');
    const binding = this.x.link.bindings.get(bare);
    if (binding && binding.resolvedPath === null && this.x.pkgOf(bare)) return null; // external client library
    if (!ROUTER_NAME.test(bare)) return null;
    const fw = this.serverFramework();
    if (fw) return { framework: fw, root };
    const fn = node.arguments.find((a) => isFunctionLike(unwrap(a))) as ts.FunctionLikeDeclaration | undefined;
    if (fn) {
      const p = fn.parameters.map((x) => x.name.getText(this.x.sf));
      if (/^(req|request)$/.test(p[0] ?? '') && /^(res|reply|response|h)$/.test(p[1] ?? '')) return { framework: p[1] === 'reply' ? 'fastify' : 'express', root };
      if (/^(ctx|c|context)$/.test(p[0] ?? '') && p.length <= 2) return { framework: 'other', root };
    }
    if (/^(fastify|instance)$/.test(bare) && scope0(node)) return { framework: 'fastify', root };
    // Express-style registration on an app/router created by a factory we cannot identify (for example
    // `var express = require('../..')` inside the Express repository's own examples, or a wrapped app):
    // accept `<app>.get('/path', handlerRef, ...)` only when the path is a '/'-literal, every handler is a
    // function or a reference to one, and the same receiver is also configured like a server in this file
    // (`.use(` / `.listen(` / `.set(`). The framework is reported as 'express-like', never claimed as Express.
    const p0 = node.arguments[0] ? unwrap(node.arguments[0]) : null;
    const pathLiteral = !!p0 && (ts.isStringLiteral(p0) || ts.isNoSubstitutionTemplateLiteral(p0)) && p0.text.startsWith('/');
    const handlersOk =
      node.arguments.length >= 2 &&
      node.arguments.slice(1).every((a) => {
        const x = unwrap(a);
        return isFunctionLike(x) || ts.isIdentifier(x) || ts.isPropertyAccessExpression(x) || ts.isCallExpression(x);
      });
    if (pathLiteral && handlersOk && this.configuredLikeServer(bare)) return { framework: 'express-like', root };
    return null;
  }

  /** the receiver is configured like an HTTP server somewhere in this file: `<name>.use(`, `.listen(` or `.set(` */
  private configuredLikeServerMemo = new Map<string, boolean>();
  private configuredLikeServer(name: string): boolean {
    const memo = this.configuredLikeServerMemo.get(name);
    if (memo !== undefined) return memo;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const v = new RegExp(`(^|[^\\w$.])${escaped}\\s*\\.\\s*(use|listen|set)\\s*\\(`, 'm').test(this.x.sf.text);
    this.configuredLikeServerMemo.set(name, v);
    return v;
  }

  private frameworkOf(kind: string): string {
    if (kind.startsWith('express')) return 'express';
    if (kind.startsWith('koa')) return 'koa';
    if (kind === 'fastify' || kind === 'hono') return kind;
    return 'other';
  }

  private routerKey(root: string, scope: Scope): string {
    const bare = root.replace(/^this\./, '');
    if (!root.startsWith('this.') && this.x.link.moduleVars.has(bare) && !scope.params.has(bare)) return `${this.x.path}::${bare}`;
    return `${this.x.path}::${scope.sym?.qualifiedName ?? ''}::${root}`;
  }

  /** Effective handler of a route argument, unwrapping `asyncHandler(fn)`-style wrappers. */
  private handlerArg(a: ts.Expression): RouteHandler {
    let u = unwrap(a);
    const text = isFunctionLike(u) ? fnSummary(u) : collapse(u.getText(this.x.sf), 120);
    if (ts.isCallExpression(u) && u.arguments.length >= 1 && ts.isIdentifier(unwrap(u.expression)) && !GENERIC_MIDDLEWARE.test(exprPath(u.expression))) {
      const inner = unwrap(u.arguments[u.arguments.length - 1]);
      if (isFunctionLike(inner) || ts.isIdentifier(inner) || ts.isPropertyAccessExpression(inner)) u = inner;
    }
    if (isFunctionLike(u)) return { fn: u, text };
    if (ts.isIdentifier(u) || ts.isPropertyAccessExpression(u)) return { ref: exprPath(u), text };
    return { text };
  }

  private pathArg(a: ts.Expression | undefined): string | null {
    if (!a) return null;
    const u = unwrap(a);
    if (ts.isRegularExpressionLiteral(u)) return u.text;
    const t = this.urlText(u);
    if (t !== null) return t;
    if (ts.isArrayLiteralExpression(u)) {
      const items = u.elements.map((el) => this.urlText(el)).filter((x): x is string => !!x);
      return items.length ? items[0] : null;
    }
    return null;
  }

  private routes(node: ts.CallExpression, method: string, recv: ts.Expression, scope: Scope): void {
    const args = node.arguments;
    // app.route('/x').get(h).post(h2)
    if (ROUTE_METHODS.has(method) && ts.isCallExpression(unwrap(recv))) {
      let cur: ts.Expression = unwrap(recv);
      while (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(unwrap(cur.expression))) {
        const pa = unwrap(cur.expression) as ts.PropertyAccessExpression;
        if (pa.name.text === 'route' && cur.arguments.length === 1) {
          const rr = this.routeReceiver(pa.expression, node);
          const path = this.pathArg(cur.arguments[0]);
          if (rr && path !== null && args.length >= 1) this.addRoute(node, method, path, [...args], rr, scope);
          return;
        }
        if (!ROUTE_METHODS.has(pa.name.text)) return;
        cur = unwrap(pa.expression);
      }
      return;
    }
    if (ROUTE_METHODS.has(method) && args.length >= 2) {
      const rr = this.routeReceiver(recv, node);
      if (!rr) return;
      let pathIdx = 0;
      // koa-router named routes: router.get('name', '/path', handler)
      const first = literalText(args[0]);
      const second = literalText(args[1]);
      if (first !== null && !first.startsWith('/') && second !== null && second.startsWith('/') && args.length >= 3) pathIdx = 1;
      const path = this.pathArg(args[pathIdx]);
      if (path === null) return;
      const origin = this.origins.get(rr.root);
      if (!origin && !/^[/*]/.test(path) && !path.startsWith('^')) return;
      const handlers = [...args].slice(pathIdx + 1);
      if (!handlers.length) return;
      // a plain data argument (`api.post('/x', payload)`) is not a handler unless the receiver is a known router
      const last = unwrap(handlers[handlers.length - 1]);
      if (!origin && !(isFunctionLike(last) || ts.isIdentifier(last) || ts.isPropertyAccessExpression(last) || ts.isCallExpression(last))) return;
      this.addRoute(node, method, path, handlers, rr, scope);
      return;
    }
    if (method === 'use') this.routerUse(node, recv, scope);
    else if (method === 'route' && args.length === 2) {
      // Hono: app.route('/api', subApp)
      const rr = this.routeReceiver(recv, node);
      const prefix = this.pathArg(args[0]);
      if (rr && prefix !== null) this.addMount(rr.root, prefix, args[1], [], scope, rr.framework, node);
    } else if (method === 'route' && args.length === 1 && ts.isObjectLiteralExpression(unwrap(args[0]))) {
      // fastify.route({ method, url, handler }) / hapi server.route({ method, path, handler })
      const rr = this.routeReceiver(recv, node);
      if (!rr) return;
      const obj = args[0];
      const url = this.pathArg(objProp(obj, 'url') ?? objProp(obj, 'path') ?? undefined);
      const mExpr = objProp(obj, 'method');
      const handler = objProp(obj, 'handler');
      if (url === null || !handler) return;
      let methods: string[] = [];
      const mu = mExpr ? unwrap(mExpr) : null;
      if (mu && ts.isArrayLiteralExpression(mu)) methods = mu.elements.map((el) => literalText(el)).filter((x): x is string => !!x);
      else if (mu) methods = [literalText(mu) ?? 'ALL'];
      const mws = ['preHandler', 'onRequest', 'preValidation', 'preParsing'].map((k) => objProp(obj, k)).filter((v): v is ts.Expression => !!v);
      for (const m of methods.length ? methods : ['ALL']) this.addRoute(node, m.toLowerCase(), url, [...mws, handler], rr, scope);
    } else if (method === 'register' && args.length >= 1) {
      // fastify.register(plugin, { prefix })
      const rr = this.routeReceiver(recv, node);
      if (!rr || rr.framework !== 'fastify') return;
      const prefix = this.pathArg(objProp(args[1], 'prefix') ?? undefined) ?? '';
      this.addMount(rr.root, prefix, args[0], [], scope, 'fastify', node);
    } else if (method === 'setErrorHandler' && args.length >= 1) {
      const a = unwrap(args[0]);
      const sym = isFunctionLike(a) ? this.x.syntheticFor(a, 'error handler', 'function', scope) : null;
      this.x.pf.errorHandling.push({ symbolId: sym?.id ?? scope.sym?.id ?? `file:${this.x.path}`, kind: 'error-middleware', line: this.x.lineOf(node), text: collapse(`setErrorHandler(${isFunctionLike(a) ? fnSummary(a) : a.getText(this.x.sf)})`, 120) });
    }
  }

  private routerUse(node: ts.CallExpression, recv: ts.Expression, scope: Scope): void {
    const rr = this.routeReceiver(recv, node);
    if (!rr) return;
    const args = [...node.arguments];
    let prefix: string | null = null;
    if (args.length && this.pathArg(args[0]) !== null && !ts.isIdentifier(unwrap(args[0]))) prefix = this.pathArg(args.shift());
    const key = this.routerKey(rr.root, scope);
    const middlewares: string[] = [];
    const routerArgs: ts.Expression[] = [];
    for (const a of args) {
      const u = unwrap(a);
      if (isFunctionLike(u)) {
        const isErr = u.parameters.length === 4;
        const name = isErr ? 'error middleware' : prefix ? `use ${prefix} middleware` : `${rr.root.replace(/^this\./, '')}.use middleware`;
        const sym = this.x.syntheticFor(u, name, 'function', scope);
        if (!isErr) middlewares.push(sym.name);
        continue;
      }
      if (this.isRouterArg(u)) routerArgs.push(u);
      else middlewares.push(collapse(u.getText(this.x.sf), 60));
    }
    if (routerArgs.length) {
      const mw = middlewares.filter((m) => !GENERIC_MIDDLEWARE.test(m.replace(/\(.*$/, '')));
      for (const r of routerArgs) this.addMount(rr.root, prefix ?? '', r, mw, scope, rr.framework, node);
    } else if (prefix === null) {
      // router-level middleware applies to routes registered later on the same router
      const list = this.routerMiddleware.get(key) ?? [];
      for (const m of middlewares) if (!GENERIC_MIDDLEWARE.test(m.replace(/\(.*$/, ''))) list.push(m);
      this.routerMiddleware.set(key, list);
    }
  }

  /** Is an app.use(...) argument a router (mount) rather than a middleware function? */
  private isRouterArg(u: ts.Expression): boolean {
    if (ts.isIdentifier(u)) {
      const o = this.origins.get(u.text);
      if (o) return ROUTER_KINDS.has(o.kind);
      if (/router|routes|Router|Routes|api$|Api$|App$/.test(u.text)) return true;
      const b = this.x.link.bindings.get(u.text);
      // an imported internal module is a candidate mount; the post-pass decides
      if (b && b.resolvedPath) return !this.x.byQName.has(u.text) && !/auth|guard|valid|limit|log|error|cors|session|csrf|verify|require|protect|check/i.test(u.text);
      return false;
    }
    if (ts.isPropertyAccessExpression(u)) return /router|routes|Router|Routes|app$/.test(u.name.text);
    if (ts.isCallExpression(u)) {
      const c = exprPath(u.expression);
      if (this.x.isRequireCall(u)) return true;
      if (GENERIC_MIDDLEWARE.test(c)) return false;
      if (/\.(routes|middleware|allowedMethods)$/.test(c)) return /\.routes$|\.middleware$/.test(c);
      return /router|routes|Router|Routes/i.test(c);
    }
    return false;
  }

  private addMount(parentRoot: string, prefix: string, target: ts.Expression, middleware: string[], scope: Scope, framework: string, node: ts.Node): void {
    let u = unwrap(target);
    // koa: router.routes() / router.middleware()
    if (ts.isCallExpression(u) && /\.(routes|middleware)$/.test(exprPath(u.expression)) && u.arguments.length === 0) {
      u = unwrap((unwrap(u.expression) as ts.PropertyAccessExpression).expression);
    }
    const parentKey = this.routerKey(parentRoot, scope);
    const line = this.x.lineOf(node);
    let mt: import('./linkTypes.js').MountTarget | null = null;
    if (ts.isIdentifier(u)) {
      if (this.isRouterVar(u.text) && !this.x.link.bindings.has(u.text)) mt = { kind: 'router-key', key: this.routerKey(u.text, scope) };
      else mt = { kind: 'ref', expr: u.text, scope: scope.sym };
    } else if (ts.isPropertyAccessExpression(u)) mt = { kind: 'ref', expr: exprPath(u), scope: scope.sym };
    else if (ts.isCallExpression(u) && this.x.isRequireCall(u)) {
      const spec = literalText(u.arguments[0]);
      if (spec) mt = { kind: 'module', resolvedPath: resolveJsSpecifier(this.x.ctx, this.x.path, spec).resolvedPath };
    } else if (ts.isCallExpression(u) && unwrap(u.expression).kind === ts.SyntaxKind.ImportKeyword) {
      const spec = literalText(u.arguments[0]);
      if (spec) mt = { kind: 'module', resolvedPath: resolveJsSpecifier(this.x.ctx, this.x.path, spec).resolvedPath };
    } else if (ts.isCallExpression(u)) mt = { kind: 'ref', expr: exprPath(u.expression), scope: scope.sym }; // router factory
    else if (isFunctionLike(u)) {
      const sym = this.x.syntheticFor(u, `${framework} plugin${prefix ? ` ${prefix}` : ''}`, 'function', scope);
      mt = { kind: 'ref', expr: sym.qualifiedName, scope: null };
    }
    if (!mt) return;
    this.x.link.mounts.push({ parentKey, prefix, line, target: mt, middleware, framework });
  }

  private addRoute(node: ts.CallExpression, method: string, rawPath: string, handlerArgs: ts.Expression[], rr: { framework: string; root: string }, scope: Scope): void {
    const key = this.routerKey(rr.root, scope);
    const origin = this.origins.get(rr.root);
    const ownPrefix = origin && (origin.kind === 'koa-router' || origin.kind === 'hono') ? origin.detail ?? '' : '';
    const M = method === 'del' ? 'DELETE' : method.toUpperCase();
    const path = ownPrefix ? joinRoutePath(ownPrefix, rawPath) : rawPath;
    // fastify-style route options objects ({ schema, preHandler }) are not handlers
    const optionMw: string[] = [];
    const fnArgs = handlerArgs.filter((a) => {
      const u = unwrap(a);
      if (!ts.isObjectLiteralExpression(u)) return true;
      for (const k of ['onRequest', 'preValidation', 'preHandler', 'preParsing']) {
        const v = objProp(u, k);
        if (v) optionMw.push(collapse(v.getText(this.x.sf), 60));
      }
      return false;
    });
    if (!fnArgs.length) return;
    const handlers = fnArgs.map((a) => this.handlerArg(a));
    const main = handlers[handlers.length - 1];
    const middleware = [...(this.routerMiddleware.get(key) ?? []), ...optionMw];
    handlers.slice(0, -1).forEach((h, i) => {
      if (h.fn) middleware.push(this.x.syntheticFor(h.fn, `${M} ${path} middleware${i ? ` ${i + 1}` : ''}`, 'function', scope).name);
      else middleware.push(h.text);
    });
    const routerSym = this.x.byQName.get(rr.root.replace(/^this\./, ''));
    const route: ParsedRoute = {
      method: M,
      path,
      handlerSymbolId: null,
      handlerText: main.text,
      line: this.x.lineOf(node),
      framework: rr.framework,
      ...(routerSym && routerSym.kind === 'variable' ? { routerName: routerSym.id } : {}),
      middleware,
    };
    let synthetic: SymbolInfo | undefined;
    if (main.fn) {
      synthetic = this.x.syntheticFor(main.fn, `${M} ${path} handler`, 'route-handler', scope);
      route.handlerSymbolId = synthetic.id;
    } else if (main.ref) {
      this.x.link.pendingRefs.push({ target: route as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: main.ref, scope: scope.sym });
    }
    this.x.pf.routes.push(route);
    this.x.link.routes.push({ route, routerKey: key, rawPath, ownPrefix, scope: scope.sym, ...(synthetic ? { synthetic } : {}), ...(main.ref ? { handlerExpr: main.ref } : {}) });
  }

  /** Next.js app-router / pages-api and SvelteKit +server routes derived from the file path. */
  private fileRoutes(): void {
    const p = this.x.path;
    let m = /(?:^|\/)app\/(.*?)\/?route\.(?:ts|js|tsx|jsx|mjs)$/.exec(p);
    let framework = 'next';
    let routePath: string | null = null;
    let pagesApi = false;
    if (m) routePath = m[1];
    else if ((m = /(?:^|\/)pages\/(api\/.*?)\.(?:ts|js|tsx|jsx|mjs)$/.exec(p))) {
      routePath = m[1].replace(/\/index$/, '');
      pagesApi = true;
    } else if ((m = /(?:^|\/)src\/routes\/(.*?)\/?\+server\.(?:ts|js)$/.exec(p))) {
      routePath = m[1];
      framework = 'sveltekit';
    }
    if (routePath === null) return;
    const segs = routePath
      .split('/')
      .filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith('@'))
      .map((s) => s.replace(/^\[\[?\.\.\.(\w+)\]\]?$/, ':$1*').replace(/^\[(\w+)\]$/, ':$1'));
    const full = `/${segs.join('/')}`;
    const add = (method: string, sym: SymbolInfo | null | undefined, name: string, line: number) => {
      const route: ParsedRoute = { method, path: full, handlerSymbolId: sym?.id ?? null, handlerText: name, line, framework, middleware: [] };
      this.x.pf.routes.push(route);
      this.x.link.routes.push({ route, routerKey: `${p}::__file__`, rawPath: full, ownPrefix: '', scope: null });
    };
    if (pagesApi) {
      const local = this.x.link.defaultLocal ?? 'default';
      const sym = this.x.byQName.get(local) ?? this.x.byQName.get('default');
      const methods = new Set<string>();
      for (const mm of this.x.text.matchAll(/req\.method\s*===?\s*['"`](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)['"`]/g)) methods.add(mm[1]);
      for (const mm of this.x.text.matchAll(/case\s+['"`](GET|POST|PUT|PATCH|DELETE)['"`]\s*:/g)) methods.add(mm[1]);
      if (!methods.size) methods.add('ALL');
      for (const method of methods) add(method, sym, local, sym?.startLine ?? 1);
      return;
    }
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      const exp = this.x.link.exports.get(method);
      if (!exp) continue;
      const local = exp.local ?? method;
      const sym = this.x.byQName.get(local);
      add(method, sym, local, sym?.startLine ?? 1);
    }
  }

  // -------------------------------------------------------------------------
  // handlers / generic fact helpers
  // -------------------------------------------------------------------------

  /** Resolve a callback argument: inline functions get a synthetic symbol, references are resolved later. */
  private handlerOf(arg: ts.Expression | undefined, syntheticName: string, kind: SymbolInfo['kind'], scope: Scope): { id: string | null; ref?: string; text: string } {
    if (!arg) return { id: null, text: '' };
    const u = unwrap(arg);
    if (isFunctionLike(u)) {
      const sym = this.x.syntheticFor(u, syntheticName, kind, scope);
      return { id: sym.id, text: fnSummary(u) };
    }
    if (ts.isIdentifier(u) || ts.isPropertyAccessExpression(u)) return { id: null, ref: exprPath(u), text: exprPath(u) };
    return { id: null, text: collapse(u.getText(this.x.sf), 80) };
  }

  private pushJob(name: string, schedule: string | null, framework: string, h: { id: string | null; ref?: string }, line: number, scope: Scope): void {
    const job = { name, schedule, framework, handlerSymbolId: h.id, line };
    this.x.pf.jobs.push(job);
    if (!h.id && h.ref) this.x.link.pendingRefs.push({ target: job as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: h.ref, scope: scope.sym });
  }

  private pushMessaging(kind: 'publish' | 'consume', channel: string | null, via: string, line: number, scope: Scope, channelExpr?: ts.Expression): ParsedMessaging {
    const fact: ParsedMessaging = { kind, channel, via, line, fromSymbolId: scope.sym?.id ?? null };
    this.x.pf.messaging.push(fact);
    if (channel === null && channelExpr && ts.isIdentifier(unwrap(channelExpr))) {
      this.x.link.pendingConsts.push({ target: fact as unknown as Record<string, unknown>, field: 'channel', ident: (unwrap(channelExpr) as ts.Identifier).text });
    }
    return fact;
  }

  private applyHandlerToFact(fact: ParsedMessaging, h: { id: string | null; ref?: string }, scope?: Scope): void {
    if (h.id) fact.fromSymbolId = h.id;
    else if (h.ref) this.x.link.pendingRefs.push({ target: fact as unknown as Record<string, unknown>, field: 'fromSymbolId', expr: h.ref, scope: scope?.sym ?? null });
  }

  private pushData(kind: ParsedDataAccess['kind'], target: string | null, statement: string | null, via: string, node: ts.Node, scope: Scope, receiverRoot?: string | null): ParsedDataAccess {
    const fact: ParsedDataAccess = { kind, target, statement: statement ? collapse(statement, 120) : null, line: this.x.lineOf(node), via, fromSymbolId: scope.sym?.id ?? null };
    this.x.pf.dataAccess.push(fact);
    if (via === 'sql' && receiverRoot) this.x.link.pendingVia.push({ fact, receiverRoot });
    return fact;
  }

  private pushHttp(method: string | null, url: string | null, via: string, node: ts.Node, scope: Scope, urlExpr?: ts.Expression): ParsedHttpCall {
    const fact: ParsedHttpCall = { method, url, line: this.x.lineOf(node), via, fromSymbolId: scope.sym?.id ?? null };
    this.x.pf.httpCalls.push(fact);
    if (url === null && urlExpr && ts.isIdentifier(unwrap(urlExpr)) && !scope.params.has((unwrap(urlExpr) as ts.Identifier).text)) {
      this.x.link.pendingConsts.push({ target: fact as unknown as Record<string, unknown>, field: 'url', ident: (unwrap(urlExpr) as ts.Identifier).text });
    }
    if (url) {
      const host = /^https?:\/\/([^/]+)/i.exec(url)?.[1]?.toLowerCase() ?? '';
      if (host.includes('anthropic.com')) this.x.pf.aiCalls.push({ provider: 'anthropic', operation: `HTTP ${url.replace(/^https?:\/\/[^/]+/, '')}`, line: fact.line, fromSymbolId: fact.fromSymbolId });
      else if (host.includes('openai.com')) this.x.pf.aiCalls.push({ provider: 'openai', operation: `HTTP ${url.replace(/^https?:\/\/[^/]+/, '')}`, line: fact.line, fromSymbolId: fact.fromSymbolId });
    }
    if (urlExpr) this.maybeWrapper(urlExpr, method, via, scope, node);
    return fact;
  }

  /** A named function that fetches a URL built from its own parameter is an HTTP wrapper. */
  private maybeWrapper(urlExpr: ts.Expression, method: string | null, via: string, scope: Scope, node: ts.Node): void {
    if (!scope.sym || !scope.ownParams.length) return;
    const ids: string[] = [];
    const walk = (n: ts.Node): void => {
      if (ts.isIdentifier(n)) ids.push(n.text);
      ts.forEachChild(n, walk);
    };
    walk(urlExpr);
    const p = ids.find((i) => scope.ownParams.includes(i));
    if (!p) return;
    const rendered = this.renderUrl(unwrap(urlExpr));
    if (!rendered) return;
    const template = rendered.text.split(`\${${p}}`).join('\u0000');
    if (!template.includes('\u0000')) return;
    let methodFromArgs = false;
    if (ts.isCallExpression(node)) {
      const opt = node.arguments[1] ? unwrap(node.arguments[1]) : null;
      if (opt && ts.isIdentifier(opt) && scope.ownParams.includes(opt.text)) methodFromArgs = true;
      if (opt && ts.isObjectLiteralExpression(opt)) {
        for (const pr of opt.properties) {
          if (ts.isSpreadAssignment(pr) && ts.isIdentifier(unwrap(pr.expression)) && scope.ownParams.includes((unwrap(pr.expression) as ts.Identifier).text)) methodFromArgs = true;
          if (ts.isPropertyAssignment(pr) && propName(pr.name) === 'method' && !literalText(pr.initializer)) methodFromArgs = true;
          if (ts.isShorthandPropertyAssignment(pr) && pr.name.text === 'method') methodFromArgs = true;
        }
      }
    }
    if (this.x.link.httpWrappers.some((w) => w.symbol === scope.sym)) return;
    this.x.link.httpWrappers.push({ symbol: scope.sym, urlTemplate: template, urlParamIndex: scope.ownParams.indexOf(p), method, methodFromArgs, via });
  }

  // -------------------------------------------------------------------------
  // identifier calls: fetch(), axios(), eval(), setInterval(), knex('t'), generateText() ...
  // -------------------------------------------------------------------------

  private identifierCall(node: ts.CallExpression, name: string, scope: Scope): void {
    const args = node.arguments;
    const pkg = this.x.pkgOf(name);
    const line = this.x.lineOf(node);
    if (name === 'fetch' || pkg === 'node-fetch' || pkg === 'cross-fetch' || pkg === 'undici' && name === 'fetch') {
      if (scope.params.has('fetch')) return;
      const url = this.urlText(args[0]);
      let method: string | null = 'GET';
      if (args[1]) {
        const opt = unwrap(args[1]);
        if (ts.isObjectLiteralExpression(opt)) {
          const m = objProp(opt, 'method');
          method = m ? literalText(m)?.toUpperCase() ?? null : 'GET';
        } else method = null;
      }
      this.pushHttp(method, url, 'fetch', node, scope, args[0]);
      return;
    }
    if (pkg === 'axios' || pkg === 'ky' || pkg === 'got' || this.origins.get(name)?.kind === 'axios-instance') {
      const via = pkg === 'ky' ? 'ky' : pkg === 'got' ? 'got' : 'axios';
      const a0 = args[0] ? unwrap(args[0]) : undefined;
      if (a0 && ts.isObjectLiteralExpression(a0)) {
        this.pushHttp(literalText(objProp(a0, 'method') ?? undefined)?.toUpperCase() ?? 'GET', this.urlText(objProp(a0, 'url') ?? undefined), via, node, scope);
      } else {
        const m = literalText(objProp(args[1], 'method') ?? undefined);
        this.pushHttp(m ? m.toUpperCase() : 'GET', this.withBase(name, this.urlText(args[0])), via, node, scope, args[0]);
      }
      return;
    }
    if (name === 'eval') {
      this.x.pf.dynamic.push({ line, description: `eval(${collapse(args[0]?.getText(this.x.sf) ?? '', 60)}) executes code built at runtime` });
      return;
    }
    if (name === 'setInterval' && args.length >= 1) {
      const ms = args[1] ? (numericLiteral(args[1]) !== null ? `${numericLiteral(args[1])} ms` : collapse(args[1].getText(this.x.sf), 40)) : null;
      const h = this.handlerOf(args[0], `setInterval job${ms ? ` every ${ms}` : ''}`, 'function', scope);
      this.pushJob(h.ref ?? 'setInterval', ms ? `every ${ms}` : null, 'setInterval', h, line, scope);
      return;
    }
    if (this.origins.get(name)?.kind === 'knex' || (pkg === 'knex' && this.x.link.bindings.get(name)?.imported !== 'default')) {
      this.knexCall(node, name, scope);
      return;
    }
    if (pkg === 'ai' && /^(generateText|streamText|generateObject|streamObject|embed|embedMany)$/.test(name)) {
      const modelExpr = objProp(args[0], 'model');
      const mc = modelExpr ? exprPath(unwrap(modelExpr) as ts.Expression) : '';
      const mpkg = this.x.pkgOf(mc.split('(')[0].split('.')[0]) ?? '';
      const provider = /anthropic/.test(mpkg) || /anthropic/.test(mc) ? 'anthropic' : /openai/.test(mpkg) || /openai/.test(mc) ? 'openai' : /google/.test(mpkg) ? 'google' : 'other';
      this.x.pf.aiCalls.push({ provider, operation: name, line, fromSymbolId: scope.sym?.id ?? null });
      return;
    }
    if (pkg === 'node:fs' || pkg === 'fs-extra') {
      const imported = this.x.link.bindings.get(name)?.imported ?? name;
      this.fsCall(node, imported, scope);
      return;
    }
    if (pkg === 'node-schedule' && name === 'scheduleJob') this.cronCall(node, 'node-schedule', scope);
    if ((pkg === '@vercel/postgres' || pkg === 'postgres') && name === 'sql') return; // tagged templates handled elsewhere
  }

  private withBase(receiver: string, url: string | null): string | null {
    const o = this.origins.get(receiver);
    if (!url || !o || (o.kind !== 'axios-instance' && o.kind !== 'ky-instance') || !o.detail) return url;
    if (/^https?:\/\//i.test(url)) return url;
    return `${o.detail.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}`;
  }

  // -------------------------------------------------------------------------
  // HTTP clients
  // -------------------------------------------------------------------------

  private httpMember(node: ts.CallExpression, callee: string, method: string, recv: ts.Expression, scope: Scope): void {
    const root = rootIdent(recv);
    const recvPath = exprPath(recv);
    const pkg = this.x.pkgOf(root);
    const origin = this.originOf(recvPath) ?? this.originOf(root);
    const args = node.arguments;
    if ((pkg === 'axios' || origin?.kind === 'axios-instance') && AXIOS_METHODS.has(method) && recvPath === root) {
      if (method === 'request') {
        this.pushHttp(literalText(objProp(args[0], 'method') ?? undefined)?.toUpperCase() ?? 'GET', this.withBase(root ?? '', this.urlText(objProp(args[0], 'url') ?? undefined)), 'axios', node, scope);
      } else this.pushHttp(method.toUpperCase(), this.withBase(root ?? '', this.urlText(args[0])), 'axios', node, scope, args[0]);
      return;
    }
    if ((pkg === 'ky' || origin?.kind === 'ky-instance' || pkg === 'got' || pkg === 'superagent') && AXIOS_METHODS.has(method) && recvPath === root) {
      const via = pkg === 'got' ? 'got' : pkg === 'superagent' ? 'superagent' : 'ky';
      this.pushHttp(method.toUpperCase(), this.withBase(root ?? '', this.urlText(args[0])), via, node, scope, args[0]);
      return;
    }
    if ((root === '$' || root === 'jQuery') && recvPath === root) {
      if (method === 'ajax') {
        const o = args[0];
        const m = literalText(objProp(o, 'method') ?? objProp(o, 'type') ?? undefined);
        this.pushHttp(m ? m.toUpperCase() : 'GET', this.urlText(objProp(o, 'url') ?? undefined), 'jquery', node, scope);
      } else if (method === 'get' || method === 'getJSON' || method === 'post') {
        this.pushHttp(method === 'post' ? 'POST' : 'GET', this.urlText(args[0]), 'jquery', node, scope, args[0]);
      }
      return;
    }
    if (origin?.kind === 'xhr' && method === 'open' && args.length >= 2) {
      this.pushHttp(literalText(args[0])?.toUpperCase() ?? null, this.urlText(args[1]), 'xhr', node, scope, args[1]);
      return;
    }
    if ((pkg === 'node:http' || pkg === 'node:https' || pkg === 'node:http2') && /^create(Secure)?Server$/.test(method)) {
      const fnArg = [...args].reverse().find((a) => isFunctionLike(unwrap(a)));
      if (fnArg) this.x.syntheticFor(unwrap(fnArg), 'http request handler', 'route-handler', scope);
      return;
    }
    if ((pkg === 'node:http' || pkg === 'node:https') && (method === 'request' || method === 'get') && recvPath === root) {
      const a0 = args[0];
      const url = this.urlText(a0) ?? this.urlText(objProp(a0, 'path') ?? undefined);
      const m = literalText(objProp(a0, 'method') ?? objProp(args[1], 'method') ?? undefined);
      this.pushHttp(method === 'get' ? 'GET' : m?.toUpperCase() ?? 'GET', url, 'http', node, scope, a0);
      return;
    }
    if (/^(window|globalThis|self)\.fetch$/.test(callee)) {
      const opt = args[1] ? unwrap(args[1]) : null;
      const m = opt && ts.isObjectLiteralExpression(opt) ? literalText(objProp(opt, 'method') ?? undefined) : null;
      this.pushHttp(opt ? m?.toUpperCase() ?? (ts.isObjectLiteralExpression(opt) ? 'GET' : null) : 'GET', this.urlText(args[0]), 'fetch', node, scope, args[0]);
    }
  }

  // -------------------------------------------------------------------------
  // data access
  // -------------------------------------------------------------------------

  private sqlVia(root: string | null, recvPath: string): string {
    const o = this.originOf(recvPath) ?? this.originOf(root);
    if (o?.kind === 'sql-db' && o.detail) return o.detail;
    if (o?.kind === 'prisma') return 'prisma';
    if (o?.kind === 'knex') return 'knex';
    const d = this.fileSqlDriver();
    if (d && d !== 'mongoose' && d !== 'mongodb') return d;
    return 'sql';
  }

  private dataMember(node: ts.CallExpression, callee: string, method: string, recv: ts.Expression, scope: Scope): void {
    const args = node.arguments;
    const root = rootIdent(recv);
    const recvPath = exprPath(recv);
    const pkg = this.x.pkgOf(root);
    const origin = this.originOf(recvPath) ?? this.originOf(root);
    const recvU = unwrap(recv);

    // SQL-string methods: db.prepare('...'), pool.query('...'), db.exec('...'), db.run('...'), conn.execute('...')
    if (/^(prepare|exec|query|execute|run|all|get|each|raw|unsafe|queryRaw|executeRaw|none|one|many|any|oneOrNone|manyOrNone)$/.test(method)) {
      const sql = this.sqlText(args[0]);
      if (looksLikeSql(sql)) {
        const via = this.sqlVia(root, recvPath);
        for (const part of (sql as string).split(/;\s*(?=\S)/).slice(0, 1)) {
          const cls = classifySql(part);
          this.pushData(cls.kind, cls.table, sql, via, node, scope, root);
        }
        addEmbeddedTables(this.x, sql as string, this.x.lineOf(args[0]));
        return;
      }
      if (method === 'prepare' && origin?.kind === 'sql-db' && args[0]) {
        this.pushData('unknown', null, `prepare(${collapse(args[0].getText(this.x.sf), 60)})`, this.sqlVia(root, recvPath), node, scope, root);
        return;
      }
    }
    // prepared statement executed elsewhere: insertTask.run(...), stmts.insert.run(...), this.stmt.all()
    if (/^(run|all|get|iterate|pluck|raw|expand)$/.test(method) && !ts.isCallExpression(recvU)) {
      const prep = this.preparedStmts.get(recvPath);
      if (prep && prep.scope !== scope.sym) {
        const cls = classifySql(prep.sql);
        this.pushData(cls.kind, cls.table, prep.sql, this.sqlVia(root, recvPath), node, scope, root);
        return;
      }
    }
    // transactions
    if (method === 'transaction' || method === '$transaction') {
      const isDb = origin?.kind === 'sql-db' || origin?.kind === 'prisma' || origin?.kind === 'knex' || /^(db|database|conn|connection|sqlite|pool|client|prisma|knex|sequelize|tx|trx)$/i.test(root ?? '') || !!this.fileSqlDriver();
      if (isDb) {
        const via = method === '$transaction' ? 'prisma' : this.sqlVia(root, recvPath);
        const a0 = args[0] ? unwrap(args[0]) : null;
        // better-sqlite3: `const insertWithLog = db.transaction((t) => {...})` makes a callable named after the variable
        let decl: ts.Node = node;
        while (decl.parent && (ts.isParenthesizedExpression(decl.parent) || ts.isAwaitExpression(decl.parent))) decl = decl.parent;
        const varName = decl.parent && ts.isVariableDeclaration(decl.parent) && ts.isIdentifier(decl.parent.name) ? decl.parent.name.text : null;
        let body: SymbolInfo | null = null;
        if (a0 && isFunctionLike(a0) && varName) body = this.x.syntheticFor(a0, varName, 'function', scope, true);
        else if (a0 && isFunctionLike(a0) && !scope.sym) body = this.x.syntheticFor(a0, `${collapse(recvPath, 30)} transaction body`, 'function', scope);
        const fact = this.pushData('write', null, 'transaction', via, node, scope, root);
        if (body && varName) fact.fromSymbolId = body.id;
        return;
      }
    }
    // prisma.<model>.<op>
    const parts = callee.split('.');
    if (parts.length >= 3 && (PRISMA_READ.has(method) || PRISMA_WRITE.has(method))) {
      const clientPath = parts.slice(0, -2).join('.');
      const clientOrigin = this.originOf(clientPath) ?? this.originOf(parts[0]);
      if (clientOrigin?.kind === 'prisma' || /(^|\.)(prisma|db)$/i.test(clientPath) && this.x.importedPkgs.has('@prisma/client') || /(^|\.)prisma$/.test(clientPath)) {
        const model = parts[parts.length - 2];
        this.pushData(PRISMA_READ.has(method) ? 'read' : 'write', model, `${model}.${method}`, 'prisma', node, scope);
        return;
      }
    }
    // knex chains are recorded at the knex('table') call; schema builder
    if (origin?.kind === 'knex' && /^schema\./.test(callee.slice((root ?? '').length + 1))) {
      this.pushData('write', literalText(args[0]), callee.slice((root ?? '').length + 1), 'knex', node, scope);
      return;
    }
    // mongodb native: db.collection('tasks').find(...)
    if (ts.isCallExpression(recvU) && /(^|\.)collection$/.test(exprPath(recvU.expression)) && literalText(recvU.arguments[0])) {
      const coll = literalText(recvU.arguments[0]);
      this.pushData(MONGO_WRITE.test(method) ? 'write' : 'read', coll, `${coll}.${method}`, 'mongodb', node, scope);
      return;
    }
    // mongoose models. A capitalised receiver alone is not evidence: `GOALS.find((g) => ...)` on an
    // imported constant array is Array.prototype.find. Require positive Mongoose evidence: the receiver
    // was created by mongoose.model(), this file uses mongoose, or (checked in the post-pass) the
    // imported binding comes from a module that defines/uses mongoose models.
    if (ts.isIdentifier(recvU) && /^[A-Z]/.test(recvU.text)) {
      const name = recvU.text;
      const o = this.origins.get(name);
      const a0 = args[0] ? unwrap(args[0]) : undefined;
      const callbackArg = !!a0 && isFunctionLike(a0); // array methods take a callback; Mongoose queries take a filter
      if (!callbackArg && !this.isLocalLiteral(name)) {
        const isModel = o?.kind === 'mongoose-model';
        if (isModel && (MONGOOSE_STRONG.has(method) || /^(create|exists|where|find\w*)$/.test(method))) {
          this.pushData(MONGO_WRITE.test(method) ? 'write' : 'read', o?.detail ?? name, `${name}.${method}`, 'mongoose', node, scope);
          return;
        }
        if (!o && MONGOOSE_STRONG.has(method)) {
          const kind = MONGO_WRITE.test(method) ? 'write' : 'read';
          if (this.x.importedPkgs.has('mongoose')) {
            this.pushData(kind, name, `${name}.${method}`, 'mongoose', node, scope);
            return;
          }
          const binding = scope.params.has(name) ? undefined : this.x.link.bindings.get(name);
          if (binding?.resolvedPath) {
            // decided in the post-pass once the defining module is known (link.ts confirmModels)
            const fact: ParsedDataAccess = { kind, target: name, statement: `${name}.${method}`, line: this.x.lineOf(node), via: 'mongoose', fromSymbolId: scope.sym?.id ?? null };
            this.x.link.pendingModelFacts.push({ fact, local: name, method, callee });
            return;
          }
        }
      }
    }
    // redis / ioredis (also through multi()/pipeline() chains: redis.multi().hset(...).lpush(...))
    const base = this.redisBase(recv);
    if (base !== recv) {
      const bp = exprPath(base);
      const bo = this.originOf(bp) ?? this.originOf(rootIdent(base));
      const looksRedis = bo?.kind === 'redis' || /^(redis|redisClient|cache|cacheClient|client)$/i.test(bp.replace(/^this\./, ''));
      if (looksRedis && (this.x.importedPkgs.has('redis') || this.x.importedPkgs.has('ioredis') || bo?.kind === 'redis')) {
        this.redisOp(node, method, bo?.detail ?? (this.x.importedPkgs.has('ioredis') ? 'ioredis' : 'redis'), scope);
        return;
      }
    }
    const redisVia = origin?.kind === 'redis' ? origin.detail ?? 'redis' : (pkg === 'redis' || pkg === 'ioredis') ? pkg : (/^(redis|redisClient|cache|cacheClient)$/i.test(recvPath.replace(/^this\./, '')) && (this.x.importedPkgs.has('redis') || this.x.importedPkgs.has('ioredis'))) ? (this.x.importedPkgs.has('ioredis') ? 'ioredis' : 'redis') : null;
    if (redisVia && origin?.kind !== 'collection') {
      this.redisOp(node, method, redisVia, scope);
      return;
    }
    // fs / fs.promises
    if (pkg === 'node:fs' || pkg === 'fs-extra') {
      this.fsCall(node, method, scope);
      return;
    }
    // localStorage / sessionStorage
    if (/^(window\.)?(localStorage|sessionStorage)$/.test(recvPath)) {
      const kind = method === 'getItem' || method === 'key' ? 'read' : method === 'setItem' || method === 'removeItem' || method === 'clear' ? 'write' : null;
      if (kind) this.pushData(kind, this.urlText(args[0]), `${recvPath.replace(/^window\./, '')}.${method}`, 'localStorage', node, scope);
    }
  }

  private literalNames: Set<string> | null = null;

  /** Module-level names bound to an array/object literal or an enum (constants, never database models). */
  private isLocalLiteral(name: string): boolean {
    if (!this.literalNames) {
      const out = new Set<string>();
      for (const st of this.x.sf.statements) {
        if (ts.isEnumDeclaration(st)) out.add(st.name.text);
        if (!ts.isVariableStatement(st)) continue;
        for (const d of st.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || !d.initializer) continue;
          const init = unwrap(d.initializer);
          if (ts.isArrayLiteralExpression(init) || ts.isObjectLiteralExpression(init)) out.add(d.name.text);
          else if (ts.isCallExpression(init) && /^(Object\.freeze|Object\.fromEntries|Array\.from|Array\.of)$/.test(exprPath(init.expression))) out.add(d.name.text);
        }
      }
      this.literalNames = out;
    }
    return this.literalNames.has(name);
  }

  /** Local names bound to mongoose models (and 'default' when the default export is one), for the post-pass. */
  private collectMongooseModels(): void {
    const models = this.x.link.mongooseModels;
    for (const [k, o] of this.origins) if (o.kind === 'mongoose-model' && !k.startsWith('this.')) models.add(k);
    const isModel = (e: ts.Expression): boolean => this.originOfExpr(e)?.kind === 'mongoose-model';
    for (const st of this.x.sf.statements) {
      if (ts.isExportAssignment(st) && isModel(st.expression)) models.add('default');
      else if (ts.isExpressionStatement(st) && ts.isBinaryExpression(st.expression) && st.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const left = exprPath(st.expression.left);
        let right = unwrap(st.expression.right);
        while (ts.isBinaryExpression(right) && right.operatorToken.kind === ts.SyntaxKind.EqualsToken) right = unwrap(right.right);
        if (!isModel(right)) continue;
        if (left === 'module.exports') models.add('default');
        const m = /^(?:module\.)?exports\.([\w$]+)$/.exec(left);
        if (m) models.add(m[1]);
      }
    }
  }

  /** Strip redis command / multi() / pipeline() chain links to find the client expression. */
  private redisBase(recv: ts.Expression): ts.Expression {
    let cur = unwrap(recv);
    while (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(unwrap(cur.expression))) {
      const pa = unwrap(cur.expression) as ts.PropertyAccessExpression;
      const n = pa.name.text;
      const l = n.toLowerCase();
      if (!(n === 'multi' || n === 'pipeline' || REDIS_READ.has(l) || REDIS_WRITE.has(l) || REDIS_PUSH.has(n) || REDIS_POP.has(n))) break;
      cur = unwrap(pa.expression);
    }
    return cur;
  }

  private redisOp(node: ts.CallExpression, method: string, via: string, scope: Scope): void {
    const lower = method.toLowerCase();
    const a0 = node.arguments[0] ? unwrap(node.arguments[0]) : undefined;
    const key = a0 && ts.isArrayLiteralExpression(a0) ? this.urlText(a0.elements[0]) : this.urlText(a0);
    if (REDIS_READ.has(lower)) this.pushData('read', key, method, via, node, scope);
    else if (REDIS_WRITE.has(lower)) this.pushData('write', key, method, via, node, scope);
    else if (REDIS_PUSH.has(method)) {
      this.pushData('write', key, method, via, node, scope);
      this.x.link.redisLists.push({ op: 'push', key, line: this.x.lineOf(node), scope: scope.sym, via: 'redis' });
    } else if (REDIS_POP.has(method)) {
      this.pushData('read', key, method, via, node, scope);
      this.x.link.redisLists.push({ op: 'pop', key, line: this.x.lineOf(node), scope: scope.sym, via: 'redis' });
    }
  }

  /**
   * Plain node:http servers route by comparing req.method / req.url inside the request
   * handler: `if (req.method === 'GET' && req.url === '/notes') {...}` -> route GET /notes.
   */
  manualRoute(node: ts.IfStatement, scope: Scope): void {
    if (!scope.inFunction || !this.manualHttp(scope)) return;
    const cond = node.expression.getText(this.x.sf);
    const url = MANUAL_URL.exec(cond);
    if (!url) return;
    const path = url[1] ?? url[2] ?? url[3];
    const method = methodOf(cond);
    if (!method) {
      // `if (req.url === '/notes') { if (req.method === 'GET') {...} if (req.method === 'POST') {...} }`:
      // one route per method branch, each limited to its own body
      const inner = this.methodBranches(node.thenStatement);
      if (inner.length) {
        for (const b of inner) this.pushManualRoute(b.method, path, cond, b.node, b.body, scope);
        return;
      }
    }
    this.pushManualRoute(method ?? 'ALL', path, cond, node, node.thenStatement, scope);
  }

  /**
   * `switch (req.url)` / `switch (pathname)` / `switch (`${req.method} ${req.url}`)` dispatch:
   * each string case naming a path ('/notes' or 'GET /notes') becomes a route limited to the case body.
   */
  manualSwitchRoutes(node: ts.SwitchStatement, scope: Scope): void {
    if (!scope.inFunction || !this.manualHttp(scope)) return;
    const disc = node.expression.getText(this.x.sf);
    if (!/\b(?:req|request)\.url\b|\bpathname\b/.test(disc)) return;
    const methodInDisc = /\b(?:req|request)\.method\b/.test(disc);
    let pending: string[] = [];
    for (const clause of node.caseBlock.clauses) {
      const lit = ts.isCaseClause(clause) ? literalText(clause.expression) : null;
      if (lit !== null) pending.push(lit);
      if (!clause.statements.length) continue;
      const stmts = clause.statements;
      const body = { startLine: this.x.lineOf(stmts[0]), endLine: this.x.endLineOf(stmts[stmts.length - 1]) };
      for (const p of pending) {
        const mm = /^([A-Za-z]+)\s+(\/\S*)$/.exec(p);
        if (mm && methodInDisc) this.pushManualRouteRange(mm[1].toUpperCase(), mm[2], `case '${p}'`, clause, body, scope);
        else if (p.startsWith('/')) this.pushManualRouteRange('ALL', p, `case '${p}'`, clause, body, scope);
      }
      pending = [];
    }
  }

  private manualHttp(scope: Scope): boolean {
    return this.x.importedPkgs.has('node:http') || this.x.importedPkgs.has('node:https') || this.x.importedPkgs.has('node:http2') || scope.params.has('req') || scope.params.has('request');
  }

  /** Direct `if (req.method === 'X')` statements (and their else-if chains) inside a URL branch. */
  private methodBranches(body: ts.Statement): { method: string; node: ts.IfStatement; body: ts.Statement }[] {
    const stmts = ts.isBlock(body) ? body.statements : [body];
    const out: { method: string; node: ts.IfStatement; body: ts.Statement }[] = [];
    for (const st of stmts) {
      let cur: ts.Statement | undefined = st;
      while (cur && ts.isIfStatement(cur)) {
        const c = cur.expression.getText(this.x.sf);
        const m = MANUAL_URL.test(c) ? null : methodOf(c);
        if (!m) break;
        out.push({ method: m, node: cur, body: cur.thenStatement });
        cur = cur.elseStatement;
      }
    }
    return out;
  }

  private pushManualRoute(method: string, path: string, cond: string, node: ts.IfStatement, body: ts.Statement, scope: Scope): void {
    this.pushManualRouteRange(method, path, `if (${cond}) {…}`, node, this.x.stmtRange(body), scope);
  }

  private pushManualRouteRange(method: string, path: string, text: string, node: ts.Node, bodyRange: { startLine: number; endLine: number }, scope: Scope): void {
    const route: ParsedRoute = {
      method: method.toUpperCase(),
      path,
      handlerSymbolId: scope.sym?.id ?? null,
      handlerText: collapse(text, 120),
      line: this.x.lineOf(node),
      framework: 'http',
      middleware: [],
      // only this branch serves the route: flows must start and end inside it, not walk the whole request handler
      bodyRange,
    };
    this.x.pf.routes.push(route);
    this.x.link.routes.push({ route, routerKey: `${this.x.path}::__http__`, rawPath: path, ownPrefix: '', scope: scope.sym });
  }

  private fsCall(node: ts.CallExpression, method: string, scope: Scope): void {
    const kind = FS_READ.has(method) ? 'read' : FS_WRITE.has(method) ? 'write' : null;
    if (!kind) return;
    this.pushData(kind, this.urlText(node.arguments[0]), `fs.${method}`, 'fs', node, scope);
  }

  private knexCall(node: ts.CallExpression, name: string, scope: Scope): void {
    const table = literalText(node.arguments[0]);
    // walk up the method chain: knex('t').where(...).update(...)
    const ops: string[] = [];
    let cur: ts.Node = node;
    while (cur.parent && ts.isPropertyAccessExpression(cur.parent) && cur.parent.parent && ts.isCallExpression(cur.parent.parent)) {
      ops.push(cur.parent.name.text);
      cur = cur.parent.parent;
    }
    const write = ops.some((o) => /^(insert|update|del|delete|truncate|increment|decrement|upsert|merge|onConflict)$/.test(o));
    this.pushData(write ? 'write' : 'read', table, `${table ?? name}${ops.length ? `.${ops.join('.')}` : ''}`, 'knex', node, scope);
  }

  onTaggedTemplate(node: ts.TaggedTemplateExpression, scope: Scope): void {
    const tag = exprPath(node.tag);
    const tpl = node.template;
    const sql = ts.isNoSubstitutionTemplateLiteral(tpl) ? tpl.text : this.urlText(tpl as ts.TemplateExpression);
    if (!looksLikeSql(sql)) return;
    const last = tag.split('.').pop() ?? tag;
    if (!/^(sql|\$queryRaw|\$executeRaw|\$queryRawUnsafe|\$executeRawUnsafe|query|raw)$/.test(last)) return;
    const via = /\$(query|execute)Raw/.test(last) ? 'prisma' : this.sqlVia(rootIdent(node.tag), tag);
    const cls = classifySql(sql as string);
    this.pushData(cls.kind, cls.table, sql, via, node, scope, rootIdent(node.tag));
    addEmbeddedTables(this.x, sql as string, this.x.lineOf(tpl));
  }

  // -------------------------------------------------------------------------
  // messaging
  // -------------------------------------------------------------------------

  private messagingMember(node: ts.CallExpression, callee: string, method: string, recv: ts.Expression, scope: Scope): void {
    const args = node.arguments;
    const root = rootIdent(recv);
    const recvPath = exprPath(recv);
    const origin = this.originOf(recvPath) ?? this.originOf(root);
    const line = this.x.lineOf(node);
    const kafkaFile = this.x.importedPkgs.has('kafkajs');
    // kafkajs
    if ((origin?.kind === 'kafka-producer' || (kafkaFile && /producer/i.test(recvPath))) && (method === 'send' || method === 'sendBatch')) {
      const t = objProp(args[0], 'topic');
      this.pushMessaging('publish', this.urlText(t ?? undefined), 'kafka', line, scope, t ?? undefined);
      return;
    }
    if ((origin?.kind === 'kafka-consumer' || (kafkaFile && /consumer/i.test(recvPath))) && method === 'subscribe') {
      const t = objProp(args[0], 'topic');
      const topics = objProp(args[0], 'topics');
      const facts: ParsedMessaging[] = [];
      if (t) facts.push(this.pushMessaging('consume', this.urlText(t), 'kafka', line, scope, t));
      if (topics && ts.isArrayLiteralExpression(unwrap(topics))) for (const el of (unwrap(topics) as ts.ArrayLiteralExpression).elements) facts.push(this.pushMessaging('consume', this.urlText(el), 'kafka', line, scope, el));
      const list = this.consumerFacts.get(recvPath) ?? [];
      list.push(...facts);
      this.consumerFacts.set(recvPath, list);
      return;
    }
    if ((origin?.kind === 'kafka-consumer' || (kafkaFile && /consumer/i.test(recvPath))) && method === 'run') {
      const h = this.handlerOf(objProp(args[0], 'eachMessage') ?? objProp(args[0], 'eachBatch') ?? undefined, 'kafka consumer message handler', 'function', scope);
      const facts = this.consumerFacts.get(recvPath) ?? [];
      if (!facts.length) facts.push(this.pushMessaging('consume', null, 'kafka', line, scope));
      for (const f of facts) this.applyHandlerToFact(f, h, scope);
      return;
    }
    // amqplib
    const amqp = origin?.kind === 'amqp-channel' || (this.x.importedPkgs.has('amqplib') && /(channel|ch|chan)$/i.test(recvPath));
    if (amqp) {
      if (method === 'sendToQueue') this.pushMessaging('publish', this.urlText(args[0]), 'rabbitmq', line, scope, args[0]);
      else if (method === 'publish') {
        const ex = this.urlText(args[0]);
        const rk = this.urlText(args[1]);
        this.pushMessaging('publish', ex ? (rk ? `${ex}/${rk}` : ex) : rk, 'rabbitmq', line, scope);
      } else if (method === 'consume') {
        const q = this.urlText(args[0]);
        const fact = this.pushMessaging('consume', q, 'rabbitmq', line, scope, args[0]);
        this.applyHandlerToFact(fact, this.handlerOf(args[1], `${q ?? 'queue'} consumer handler`, 'function', scope), scope);
      }
      return;
    }
    // redis pub/sub
    const redis = origin?.kind === 'redis' || this.x.pkgOf(root) === 'redis' || this.x.pkgOf(root) === 'ioredis' || ((this.x.importedPkgs.has('redis') || this.x.importedPkgs.has('ioredis')) && /redis|pub|sub|client|cache/i.test(recvPath));
    if (redis && (method === 'publish' || method === 'subscribe' || method === 'pSubscribe' || method === 'psubscribe')) {
      const fact = this.pushMessaging(method === 'publish' ? 'publish' : 'consume', this.urlText(args[0]), 'redis', line, scope, args[0]);
      if (method !== 'publish' && args[1]) this.applyHandlerToFact(fact, this.handlerOf(args[1], `${fact.channel ?? 'redis'} subscriber`, 'function', scope), scope);
      return;
    }
    // bull / bullmq queues
    if (origin?.kind === 'queue') {
      const [qpkg, qname] = (origin.detail ?? '|').split('|');
      if (method === 'add' || method === 'addBulk') {
        this.pushMessaging('publish', qname || this.urlText(args[0]), qpkg || 'bull', line, scope);
        const repeat = objProp(args[2], 'repeat');
        const cron = literalText(objProp(repeat ?? undefined, 'cron') ?? objProp(repeat ?? undefined, 'pattern') ?? undefined);
        if (cron) this.pushJob(literalText(args[0]) ?? qname ?? 'repeatable job', cron, qpkg || 'bull', { id: null }, line, scope);
      } else if (method === 'process') {
        const fnArg = args[args.length - 1];
        const h = this.handlerOf(fnArg, `${qname || 'queue'} processor`, 'function', scope);
        this.pushJob(literalText(args[0]) ?? qname ?? 'queue processor', null, qpkg || 'bull', h, line, scope);
        this.applyHandlerToFact(this.pushMessaging('consume', qname || null, qpkg || 'bull', line, scope), h, scope);
      }
      return;
    }
    // Google Pub/Sub: pubsub.topic('x').publishMessage(...)
    if ((method === 'publish' || method === 'publishMessage' || method === 'publishJSON') && ts.isCallExpression(unwrap(recv)) && /(^|\.)topic$/.test(exprPath((unwrap(recv) as ts.CallExpression).expression))) {
      this.pushMessaging('publish', literalText((unwrap(recv) as ts.CallExpression).arguments[0]), 'pubsub', line, scope);
      return;
    }
    // SQS v2: sqs.sendMessage({ QueueUrl })
    if (origin?.kind === 'sqs' || (/sqs/i.test(recvPath) && /^(sendMessage|sendMessageBatch|receiveMessage)$/.test(method))) {
      if (/^sendMessage/.test(method)) this.pushMessaging('publish', this.urlText(objProp(args[0], 'QueueUrl') ?? undefined), 'sqs', line, scope);
      else if (method === 'receiveMessage') this.pushMessaging('consume', this.urlText(objProp(args[0], 'QueueUrl') ?? undefined), 'sqs', line, scope);
      return;
    }
    // EventEmitter
    const emitter = origin?.kind === 'emitter' || /^(emitter|events|eventBus|bus|eventEmitter|ee|hub|pubsub)$/i.test(recvPath.replace(/^this\./, '')) || (recvPath === 'this' && scope.cls && (this.x.link.classBases.get(scope.cls.qualifiedName) ?? []).some((b) => /EventEmitter$/.test(b)));
    if (emitter && (method === 'emit' || method === 'on' || method === 'once' || method === 'addListener')) {
      const ev = this.urlText(args[0]);
      if (ev === null && !args[0]) return;
      const fact = this.pushMessaging(method === 'emit' ? 'publish' : 'consume', ev, 'eventemitter', line, scope, args[0]);
      if (method !== 'emit') this.applyHandlerToFact(fact, this.handlerOf(args[1], `on ${ev ?? 'event'} handler`, 'function', scope), scope);
    }
    void callee;
  }

  // -------------------------------------------------------------------------
  // AI providers
  // -------------------------------------------------------------------------

  private aiMember(node: ts.CallExpression, callee: string, method: string, recv: ts.Expression, scope: Scope): void {
    const imports = this.x.importedPkgs;
    const root = rootIdent(recv);
    const origin = this.originOf(root);
    const line = this.x.lineOf(node);
    const push = (provider: string, operation: string) => this.x.pf.aiCalls.push({ provider, operation, line, fromSymbolId: scope.sym?.id ?? null });
    const hasAnthropic = imports.has('@anthropic-ai/sdk') || origin?.kind === 'anthropic' || /anthropic|claude/i.test(root ?? '');
    const hasOpenAI = imports.has('openai') || origin?.kind === 'openai' || /openai/i.test(root ?? '');
    const m = /(?:^|\.)((?:beta\.)?messages(?:\.batches)?\.(?:create|stream|countTokens|parse))$/.exec(callee);
    if (m && (hasAnthropic || !hasOpenAI)) {
      if (hasAnthropic) push('anthropic', m[1].replace(/^beta\./, ''));
      else if (hasOpenAI) push('openai', m[1]);
      return;
    }
    const o = /(?:^|\.)((?:beta\.)?(?:chat\.completions|completions|embeddings|responses|images|moderations|audio\.\w+)\.(?:create|parse|stream|generate))$/.exec(callee);
    if (o && (hasOpenAI || imports.has('groq-sdk') || imports.has('together-ai'))) {
      push(hasOpenAI ? 'openai' : 'other', o[1]);
      return;
    }
    const langchain = [...imports].some((p) => p === 'langchain' || p.startsWith('@langchain/'));
    if (langchain && /^(invoke|stream|batch|call|streamEvents)$/.test(method)) {
      push(imports.has('@langchain/langgraph') && /graph|app|workflow|agent/i.test(root ?? '') ? 'langgraph' : 'langchain', method);
      return;
    }
    if ((imports.has('@google/generative-ai') || imports.has('@google/genai')) && /^generateContent(Stream)?$|^embedContent$/.test(method)) {
      push('google', method);
      return;
    }
    if (imports.has('cohere-ai') && /^(chat|embed|rerank|generate)$/.test(method)) {
      push('cohere', method);
      return;
    }
    if (imports.has('@huggingface/inference') && /^(textGeneration|featureExtraction|chatCompletion|textClassification|summarization)$/.test(method)) push('huggingface', method);
  }

  // -------------------------------------------------------------------------
  // jobs
  // -------------------------------------------------------------------------

  private cronCall(node: ts.CallExpression, framework: string, scope: Scope): void {
    const args = node.arguments;
    // node-schedule scheduleJob(name?, rule, fn)
    const schedIdx = args.length >= 3 && literalText(args[1]) !== null ? 1 : 0;
    const schedule = this.urlText(args[schedIdx]) ?? (args[schedIdx] ? collapse(args[schedIdx].getText(this.x.sf), 60) : null);
    const h = this.handlerOf(args[schedIdx + 1], `cron ${schedule ?? ''} job`.replace(/\s+/g, ' ').trim(), 'function', scope);
    this.pushJob(schedIdx === 1 ? literalText(args[0]) ?? 'scheduled job' : h.ref ?? `cron ${schedule ?? ''}`.trim(), schedule, framework, h, this.x.lineOf(node), scope);
  }

  private jobsMember(node: ts.CallExpression, callee: string, method: string, recv: ts.Expression, scope: Scope): void {
    const root = rootIdent(recv);
    const pkg = this.x.pkgOf(root);
    const args = node.arguments;
    if ((pkg === 'node-cron' || (root === 'cron' && this.x.importedPkgs.has('node-cron'))) && method === 'schedule') {
      this.cronCall(node, 'node-cron', scope);
      return;
    }
    if (pkg === 'node-schedule' && method === 'scheduleJob') {
      this.cronCall(node, 'node-schedule', scope);
      return;
    }
    const origin = this.originOf(root);
    if (origin?.kind === 'agenda' || pkg === 'agenda') {
      if (method === 'define') {
        const name = literalText(args[0]);
        const h = this.handlerOf(args[args.length - 1], `agenda ${name ?? ''} job`.trim(), 'function', scope);
        this.pushJob(name ?? 'agenda job', null, 'agenda', h, this.x.lineOf(node), scope);
      } else if (method === 'every' || method === 'schedule') {
        const when = literalText(args[0]);
        const name = literalText(args[1]);
        const job = this.x.pf.jobs.find((j) => j.framework === 'agenda' && j.name === name);
        if (job) job.schedule = method === 'every' ? `every ${when}` : when;
        else this.pushJob(name ?? 'agenda job', method === 'every' ? `every ${when}` : when, 'agenda', { id: null }, this.x.lineOf(node), scope);
      }
    }
    void callee;
  }

  // -------------------------------------------------------------------------
  // CLI
  // -------------------------------------------------------------------------

  private cliMember(node: ts.CallExpression, method: string, recv: ts.Expression, scope: Scope): void {
    const imports = this.x.importedPkgs;
    const isCommander = imports.has('commander') || this.originOf(rootIdent(recv))?.kind === 'commander';
    const isYargs = imports.has('yargs');
    if (method === 'action' && (isCommander || imports.has('cac') || imports.has('sade'))) {
      // walk the chain down to `.command('name ...')`
      let cur: ts.Expression = unwrap(recv);
      let name: string | null = null;
      while (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(unwrap(cur.expression))) {
        const pa = unwrap(cur.expression) as ts.PropertyAccessExpression;
        if (pa.name.text === 'command') {
          name = (literalText(cur.arguments[0]) ?? '').split(/\s+/)[0] || null;
          break;
        }
        cur = unwrap(pa.expression);
      }
      const label = name ?? basename(this.x.path).replace(/\.[^.]+$/, '');
      const h = this.handlerOf(node.arguments[0], `command ${label} action`, 'function', scope);
      this.pushCli(label, isCommander ? 'commander' : imports.has('cac') ? 'cac' : 'sade', h, node, scope);
      return;
    }
    if (method === 'command' && isYargs) {
      const a0 = node.arguments[0] ? unwrap(node.arguments[0]) : null;
      if (a0 && ts.isObjectLiteralExpression(a0)) {
        const name = (literalText(objProp(a0, 'command') ?? undefined) ?? '').split(/\s+/)[0];
        if (name) this.pushCli(name, 'yargs', this.handlerOf(objProp(a0, 'handler') ?? undefined, `command ${name} handler`, 'function', scope), node, scope);
      } else {
        const name = (literalText(node.arguments[0]) ?? '').split(/\s+/)[0];
        const fnArg = [...node.arguments].reverse().find((a) => isFunctionLike(unwrap(a)) || ts.isIdentifier(unwrap(a)));
        if (name && node.arguments.length >= 2) this.pushCli(name, 'yargs', this.handlerOf(fnArg, `command ${name} handler`, 'function', scope), node, scope);
      }
    }
  }

  private pushCli(name: string, framework: string, h: { id: string | null; ref?: string }, node: ts.Node, scope: Scope): void {
    const cmd = { name, framework, handlerSymbolId: h.id, line: this.x.lineOf(node) };
    this.x.pf.cliCommands.push(cmd);
    if (!h.id && h.ref) this.x.link.pendingRefs.push({ target: cmd as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: h.ref, scope: scope.sym });
  }

  // -------------------------------------------------------------------------
  // UI handlers
  // -------------------------------------------------------------------------

  private pushUi(event: string, element: string | null, handlerArg: ts.Expression | undefined, node: ts.Node, scope: Scope, forceSynthetic = true, syntheticName?: string, extra: UiExtra = {}): void {
    const synName = syntheticName ?? `${element ?? ''} ${event} handler`.trim();
    let id: string | null = null;
    let text = '';
    let ref: string | undefined;
    if (handlerArg) {
      const u = unwrap(handlerArg);
      if (isFunctionLike(u)) {
        text = fnSummary(u);
        if (forceSynthetic || containsCall(u)) id = this.x.syntheticFor(u, synName, 'function', scope).id;
      } else if (ts.isIdentifier(u) || ts.isPropertyAccessExpression(u)) {
        ref = exprPath(u);
        text = ref;
      } else text = collapse(u.getText(this.x.sf), 80);
    }
    const ui: ParsedUiHandler = {
      event,
      element,
      handlerSymbolId: id,
      handlerText: text,
      line: this.x.lineOf(node),
      label: extra.label ?? null,
      intrinsic: extra.intrinsic ?? true,
      componentName: extra.componentName !== undefined ? extra.componentName : this.componentNameAt(node),
      significant: handlerArg ? this.handlerSignificant(handlerArg, node) : true,
    };
    this.x.pf.uiHandlers.push(ui);
    if (ref) this.x.link.pendingRefs.push({ target: ui as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: ref, scope: scope.sym });
  }

  /**
   * `x.addEventListener(ev, fn)` / `x.onev = fn` registered on something that is not a DOM node (an
   * AbortSignal, a socket, a worker, an emitter, `process`) is an internal/async handoff, not a user
   * action. The inline callback still gets its own symbol so its body is not read as part of the
   * enclosing function's sequence.
   */
  private internalListener(event: string, handlerArg: ts.Expression | undefined, scope: Scope): void {
    const u = handlerArg ? unwrap(handlerArg) : undefined;
    if (u && isFunctionLike(u)) this.x.syntheticFor(u, `on ${event} listener`, 'function', scope, true);
  }

  /** DOM-ness of an event-listener receiver: 'dom' (document, window, elements, refs), 'other' (signals, sockets, emitters...), 'unknown'. */
  private listenerTarget(recv: ts.Expression): 'dom' | 'other' | 'unknown' {
    const u = unwrap(recv);
    const p = exprPath(u);
    const last = p.split('.').pop() ?? p;
    const root = rootIdent(u);
    if (/^(window|document|document\.body|document\.documentElement|window\.document)$/.test(p)) return 'dom';
    // where the receiver was created wins over its name (`const source = document.querySelector('source')`)
    const origin = this.originOf(p);
    if (origin) return origin.kind === 'element' ? 'dom' : 'other';
    if (/signal$/i.test(last) || root === 'process' || /^(socket|ws|websocket|worker|port|channel|stream|emitter|events|eventSource|source|es|xhr|req|request|res|response|server|child|proc|subprocess|db|client|connection|conn|redis|bus|eventBus)$/i.test(last)) return 'other';
    if (ts.isCallExpression(u)) {
      const c = exprPath(u.expression);
      if (/(^|\.)(querySelector(All)?|getElementById|getElementsBy\w+|closest|createElement|item)$/.test(c) || /^(\$|jQuery)$/.test(c)) return 'dom';
    }
    if (/(^|\.)current$/.test(p) && p !== 'current') return 'dom'; // React ref
    if (/(^|\.)(target|currentTarget|srcElement|body|documentElement|parentElement|parentNode|firstElementChild|lastElementChild|nextElementSibling|previousElementSibling|ownerDocument|contentWindow|defaultView|shadowRoot|form)$/.test(p) && p.includes('.')) return 'dom';
    if (p === 'this') {
      const cls = this.x.link.classBases.get(this.enclosingClassName(recv) ?? '') ?? [];
      if (cls.some((b) => /(HTMLElement|LitElement|Element)$/.test(b))) return 'dom';
    }
    return 'unknown';
  }

  private enclosingClassName(n: ts.Node): string | null {
    for (let p: ts.Node | undefined = n.parent; p; p = p.parent) if (ts.isClassLike(p)) return p.name?.text ?? null;
    return null;
  }

  private browserishCache: boolean | undefined;

  /** The file reads like browser code (DOM globals or JSX) and imports no Node.js builtins. */
  private browserish(): boolean {
    if (this.browserishCache !== undefined) return this.browserishCache;
    const nodeImports = [...this.x.importedPkgs].some((p) => p.startsWith('node:') || NODE_BUILTIN_PKGS.has(p));
    const domRefs = /\b(document|window)\s*\.|\bquerySelector(All)?\s*\(|\bgetElementById\s*\(/.test(this.x.text) || /\.(tsx|jsx|vue|svelte|html?)$/i.test(this.x.path);
    this.browserishCache = domRefs && !nodeImports;
    return this.browserishCache;
  }

  /** Should a listener for `event` on `recv` be recorded as a UI handler (user action / page lifecycle)? */
  private isUiListener(event: string, recv: ts.Expression): boolean {
    if (NON_UI_EVENTS.has(event)) return false;
    const target = this.listenerTarget(recv);
    if (target === 'other') return false;
    if (PAGE_EVENTS.has(event)) {
      // page lifecycle (load, DOMContentLoaded, popstate ...) only on the page itself, not on an <img> or an XHR
      const p = exprPath(unwrap(recv));
      if (/^(window|document|document\.body|window\.document)$/.test(p)) return true;
      return /^(self|globalThis)$/.test(p) && this.browserish();
    }
    if (target === 'dom') return true;
    return this.browserish() || (USER_EVENTS.has(event) && ![...this.x.importedPkgs].some((p) => p.startsWith('node:') || NODE_BUILTIN_PKGS.has(p)));
  }

  private uiMember(node: ts.CallExpression, method: string, recv: ts.Expression, scope: Scope): void {
    const args = node.arguments;
    if (method === 'addEventListener' && args.length >= 2) {
      const ev = literalText(args[0]);
      if (!ev) return;
      if (this.isUiListener(ev, recv)) this.pushUi(ev, this.elementLabel(recv), args[1], node, scope, true, undefined, { intrinsic: true });
      else this.internalListener(ev, args[1], scope);
      return;
    }
    const u = unwrap(recv);
    const isJq = ts.isCallExpression(u) && /^(\$|jQuery)$/.test(exprPath(u.expression));
    if (isJq) {
      if (method === 'on' && args.length >= 2) {
        const ev = literalText(args[0]);
        if (ev) this.pushUi(ev, this.elementLabel(recv), args[args.length - 1], node, scope, true, undefined, { intrinsic: true });
      } else if (/^(click|submit|change|keyup|keydown|input|focus|blur|dblclick)$/.test(method) && args.length >= 1) {
        this.pushUi(method, this.elementLabel(recv), args[0], node, scope, true, undefined, { intrinsic: true });
      }
    }
  }

  onJsxAttribute(node: ts.JsxAttribute, scope: Scope): void {
    const name = ts.isIdentifier(node.name) ? node.name.text : node.name.getText(this.x.sf);
    if (!/^on[A-Z]/.test(name)) return;
    const init = node.initializer;
    if (!init || !ts.isJsxExpression(init) || !init.expression) return;
    const opening = node.parent?.parent;
    let tag: string | null = null;
    let intrinsic = false;
    if (opening && (ts.isJsxOpeningElement(opening) || ts.isJsxSelfClosingElement(opening))) {
      tag = opening.tagName.getText(this.x.sf);
      intrinsic = isIntrinsicTag(opening.tagName);
    }
    const owner = scope.sym?.name ?? '';
    const element = tag ? `<${tag}>` : null;
    const synName = `${owner ? `${owner} ` : ''}${element ?? ''} ${name} handler`.replace(/\s+/g, ' ').trim();
    const label = opening && (ts.isJsxOpeningElement(opening) || ts.isJsxSelfClosingElement(opening)) ? this.jsxLabel(opening, tag ?? '') : null;
    // inline JSX handlers only get a synthetic symbol when they do something (call a function)
    this.pushUi(name, element, init.expression, node, scope, false, synName, { intrinsic, label });
  }

  // ---- UI handler details: labels, owning component, significance ---------------------------

  /** Literal value of a JSX attribute (`title="Save"`, `aria-label={'Close'}`); null when computed. */
  private jsxAttr(el: ts.JsxOpeningElement | ts.JsxSelfClosingElement, attr: string): string | null {
    for (const p of el.attributes.properties) {
      if (!ts.isJsxAttribute(p) || p.name.getText(this.x.sf) !== attr || !p.initializer) continue;
      const i = p.initializer;
      const v = ts.isStringLiteral(i) ? i.text : ts.isJsxExpression(i) && i.expression ? literalText(i.expression) : null;
      return v === null ? null : cleanLabel(v, 80);
    }
    return null;
  }

  /** Visible text of a JSX element's children (text and string literals only); null when there is none or it is long. */
  private jsxText(el: ts.JsxElement, depth = 0): string | null {
    const raw = this.jsxRawText(el, depth);
    return raw.length > 60 ? null : cleanLabel(raw, 60);
  }

  private jsxRawText(el: ts.JsxElement, depth: number): string {
    const parts: string[] = [];
    for (const c of el.children) {
      if (ts.isJsxText(c)) parts.push(c.text);
      else if (ts.isJsxExpression(c) && c.expression) {
        const lit = literalText(c.expression);
        if (lit !== null) parts.push(lit);
      } else if (ts.isJsxElement(c) && depth < 3) {
        // a <label> wrapping a field: the field's own options are not part of the label
        if (/^(select|textarea|option|datalist)$/.test(c.openingElement.tagName.getText(this.x.sf))) continue;
        parts.push(this.jsxRawText(c, depth + 1));
      }
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  /** Text of a `<label>` element wrapping the control (`<label>Status <select .../></label>`). */
  private wrappingLabel(el: ts.JsxOpeningElement | ts.JsxSelfClosingElement): string | null {
    let p: ts.Node | undefined = ts.isJsxOpeningElement(el) ? el.parent.parent : el.parent;
    for (let i = 0; p && i < 6 && !ts.isFunctionLike(p); p = p.parent, i++) {
      if (ts.isJsxElement(p) && p.openingElement.tagName.getText(this.x.sf) === 'label') {
        const raw = this.jsxRawText(p, 0);
        return raw.length > 60 ? null : cleanLabel(raw, 60);
      }
    }
    return null;
  }

  /** Visible label of a control: its text, aria-label, title, placeholder, value, alt (for a form: its submit button's text). */
  private jsxLabel(el: ts.JsxOpeningElement | ts.JsxSelfClosingElement, tag: string): string | null {
    const attr = (a: string) => this.jsxAttr(el, a);
    const full = ts.isJsxOpeningElement(el) ? el.parent : null;
    if (tag === 'form' && full) {
      const submit = this.findSubmit(full);
      return attr('aria-label') ?? submit ?? attr('name') ?? attr('id');
    }
    const isField = /^(input|select|textarea)$/.test(tag);
    // a <select>'s children are its options, not its label
    const text = full && !isField ? this.jsxText(full) : null;
    const buttonInput = tag === 'input' && /^(submit|button|reset)$/i.test(attr('type') ?? '');
    return text ?? attr('aria-label') ?? attr('title') ?? attr('placeholder') ?? attr('label') ?? attr('alt') ?? (buttonInput ? attr('value') : null) ?? (isField ? this.wrappingLabel(el) ?? attr('name') ?? attr('id') : null);
  }

  /** Text of a form's submit control (first `<button>` without type="button", or `<input type="submit" value>`). */
  private findSubmit(form: ts.JsxElement): string | null {
    let found: string | null = null;
    const walk = (n: ts.Node): void => {
      if (found !== null) return;
      if (ts.isJsxElement(n) && n.openingElement.tagName.getText(this.x.sf) === 'button' && this.jsxAttr(n.openingElement, 'type') !== 'button') {
        found = this.jsxText(n) ?? this.jsxAttr(n.openingElement, 'aria-label');
        if (found !== null) return;
      }
      if (ts.isJsxSelfClosingElement(n) && n.tagName.getText(this.x.sf) === 'input' && this.jsxAttr(n, 'type') === 'submit') {
        found = this.jsxAttr(n, 'value');
        if (found !== null) return;
      }
      ts.forEachChild(n, walk);
    };
    ts.forEachChild(form, walk);
    return found;
  }

  /** Name of the nearest enclosing PascalCase function / class (the UI component), or the .vue/.svelte file name. */
  private componentNameAt(node: ts.Node): string | null {
    for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
      const n = this.nameOfFunctionOrClass(p);
      if (n && /^[A-Z]/.test(n)) return n;
    }
    const m = /([^/]+)\.(vue|svelte)$/i.exec(this.x.path);
    return m ? m[1] : null;
  }

  private nameOfFunctionOrClass(n: ts.Node): string | null {
    if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n) || ts.isFunctionExpression(n)) && n.name) return n.name.text;
    if (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isClassExpression(n)) {
      // const Foo = () => ..., const Foo = memo(() => ...), const Foo = forwardRef(function (...) {...})
      let e: ts.Node = n;
      while (e.parent && (ts.isParenthesizedExpression(e.parent) || ts.isAsExpression(e.parent) || ts.isSatisfiesExpression(e.parent) || (ts.isCallExpression(e.parent) && e.parent.arguments.includes(e as ts.Expression)))) e = e.parent;
      if (e.parent && ts.isVariableDeclaration(e.parent) && ts.isIdentifier(e.parent.name)) return e.parent.name.text;
    }
    return null;
  }

  /**
   * A handler is not significant when it provably only updates local UI state: React state setters,
   * preventDefault/focus-style DOM calls, pure builtins, and same-file functions that do only that.
   * Requests, storage, navigation, prop callbacks and anything unresolved keep it significant.
   */
  private handlerSignificant(handler: ts.Expression, at: ts.Node): boolean {
    return this.trivialHandler(handler, at, 0) !== true;
  }

  private trivialHandler(handler: ts.Expression, at: ts.Node, depth: number): boolean | null {
    if (depth > 3) return null;
    const u = unwrap(handler);
    if (isFunctionLike(u)) return this.trivialBody(u.body, at, depth);
    if (ts.isIdentifier(u)) {
      if (SETTER.test(u.text)) return true;
      const decl = this.localFunction(u.text, at);
      return decl ? this.trivialBody(decl, at, depth + 1) : null;
    }
    if (ts.isPropertyAccessExpression(u) && u.expression.kind === ts.SyntaxKind.ThisKeyword) {
      const decl = this.classMethod(u.name.text, at);
      return decl ? this.trivialBody(decl, at, depth + 1) : null;
    }
    return null;
  }

  private trivialBody(body: ts.Node, at: ts.Node, depth: number): boolean | null {
    if (depth > 3) return null; // deep (or mutually recursive) helpers: unknown, keep significant
    let verdict: boolean | null = true;
    const visit = (n: ts.Node): void => {
      if (verdict !== true) return;
      if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
        const r = this.trivialCall(n, at, depth);
        if (r !== true) {
          verdict = r === null ? false : r;
          return;
        }
      } else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const left = exprPath(n.left);
        if (/^(window\.)?location\b|^document\.(cookie|location)$|^(window\.)?(localStorage|sessionStorage)\b/.test(left)) {
          verdict = false; // navigation / persistent storage
          return;
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(body);
    return verdict;
  }

  private trivialCall(n: ts.CallExpression | ts.NewExpression, at: ts.Node, depth: number): boolean | null {
    const c = exprPath(n.expression);
    const segs = c.split('.');
    const root = segs[0];
    const last = segs[segs.length - 1];
    if (NAVIGATION.test(c)) return false;
    if (ts.isNewExpression(n)) return TRIVIAL_ROOTS.has(c) ? true : false;
    if (segs.length === 1 && SETTER.test(c)) return true; // React state setter
    if (c === 'this.setState' || c === 'this.forceUpdate') return true;
    if (TRIVIAL_ROOTS.has(root) && root !== c) return true; // Math.max, JSON.parse, console.log, Object.keys ...
    if (segs.length === 1 && TRIVIAL_ROOTS.has(root)) return true; // Number(x), String(x), parseInt(x)
    if (segs.length > 1 && TRIVIAL_METHODS.has(last) && !/^(window|document|localStorage|sessionStorage|navigator|history|location|router|api|client|db|store|socket|ws)$/.test(root)) return true;
    if (segs.length === 1) {
      const decl = this.localFunction(c, at);
      if (decl) return this.trivialBody(decl, at, depth + 1);
    }
    if (segs.length === 2 && root === 'this') {
      const decl = this.classMethod(last, at);
      if (decl) return this.trivialBody(decl, at, depth + 1);
    }
    return false;
  }

  /** Body of a function named `name` declared in an enclosing function body or at module level of this file. */
  private localFunction(name: string, at: ts.Node): ts.Node | null {
    const fromStatements = (stmts: readonly ts.Statement[]): ts.Node | null => {
      for (const st of stmts) {
        if (ts.isFunctionDeclaration(st) && st.name?.text === name && st.body) return st.body;
        if (ts.isVariableStatement(st)) {
          for (const d of st.declarationList.declarations) {
            if (!ts.isIdentifier(d.name) || d.name.text !== name || !d.initializer) continue;
            let init = unwrap(d.initializer);
            // useCallback(() => ..., deps)
            if (ts.isCallExpression(init) && /^(React\.)?(useCallback|useEvent|useEffectEvent)$/.test(exprPath(init.expression)) && init.arguments[0]) init = unwrap(init.arguments[0]);
            if (isFunctionLike(init)) return init.body;
          }
        }
      }
      return null;
    };
    for (let p: ts.Node | undefined = at.parent; p; p = p.parent) {
      if (ts.isBlock(p) || ts.isSourceFile(p)) {
        const hit = fromStatements(p.statements);
        if (hit) return hit;
      }
    }
    return null;
  }

  private classMethod(name: string, at: ts.Node): ts.Node | null {
    for (let p: ts.Node | undefined = at.parent; p; p = p.parent) {
      if (!ts.isClassLike(p)) continue;
      for (const m of p.members) {
        if (propName(m.name) !== name) continue;
        if (ts.isMethodDeclaration(m) && m.body) return m.body;
        if (ts.isPropertyDeclaration(m) && m.initializer && isFunctionLike(unwrap(m.initializer))) return (unwrap(m.initializer) as ts.ArrowFunction).body;
      }
      return null;
    }
    return null;
  }

  onAssignment(node: ts.BinaryExpression, left: string, right: ts.Expression, scope: Scope): void {
    const m = /^(.*)\.on([a-z]+)$/.exec(left);
    if (m && m[1] && (isFunctionLike(right) || ts.isIdentifier(right) || ts.isPropertyAccessExpression(right)) && /^(click|submit|change|input|load|keydown|keyup|keypress|mouseover|mouseout|focus|blur|dblclick|message|error|open|close|scroll|resize|hashchange|popstate|abort)$/.test(m[2])) {
      const recv = (node.left as ts.PropertyAccessExpression).expression;
      if (this.isUiListener(m[2], recv)) this.pushUi(m[2], this.elementLabel(recv), right, node, scope, true, undefined, { intrinsic: true });
      else this.internalListener(m[2], right, scope);
    }
    // this.insertStmt = db.prepare('...')
    if (ts.isCallExpression(right) && /\.prepare$/.test(exprPath(right.expression))) {
      const sql = this.sqlText(right.arguments[0]);
      if (sql && looksLikeSql(sql)) this.preparedStmts.set(left, { sql, scope: scope.sym });
    }
  }

  onVariable(decl: ts.VariableDeclaration, name: string, init: ts.Expression, scope: Scope): void {
    // prepared statements: const insert = db.prepare('INSERT ...'); const stmts = { insert: db.prepare(...) }
    if (ts.isCallExpression(init) && /\.prepare$/.test(exprPath(init.expression))) {
      const sql = this.sqlText(init.arguments[0]);
      if (sql && looksLikeSql(sql)) this.preparedStmts.set(name, { sql, scope: scope.sym });
    } else if (ts.isObjectLiteralExpression(init)) {
      for (const p of init.properties) {
        if (!ts.isPropertyAssignment(p)) continue;
        const pn = propName(p.name);
        const v = unwrap(p.initializer);
        if (pn && ts.isCallExpression(v) && /\.prepare$/.test(exprPath(v.expression))) {
          const sql = this.sqlText(v.arguments[0]);
          if (sql && looksLikeSql(sql)) this.preparedStmts.set(`${name}.${pn}`, { sql, scope: scope.sym });
        }
      }
    }
    void decl;
  }

  // -------------------------------------------------------------------------
  // env vars, process.argv
  // -------------------------------------------------------------------------

  onMemberAccess(node: ts.PropertyAccessExpression | ts.ElementAccessExpression, scope: Scope): void {
    const obj = exprPath(node.expression);
    if (obj === 'process.env' || obj === 'import.meta.env' || obj === 'Bun.env') {
      let name: string | null = null;
      if (ts.isPropertyAccessExpression(node)) name = node.name.text;
      else if (ts.isStringLiteralLike(node.argumentExpression)) name = node.argumentExpression.text;
      if (name) this.x.pf.envVars.push({ name, line: this.x.lineOf(node) });
      return;
    }
    if (ts.isPropertyAccessExpression(node) && exprPath(node) === 'process.argv' && !this.processArgvSeen) {
      this.processArgvSeen = true;
      if (!this.x.importedPkgs.has('commander') && !this.x.importedPkgs.has('yargs')) {
        this.x.pf.cliCommands.push({ name: basename(this.x.path).replace(/\.[^.]+$/, ''), framework: 'process.argv', handlerSymbolId: scope.sym?.id ?? null, line: this.x.lineOf(node) });
      }
    }
    if (ts.isCallExpression(node.parent) && node.parent.expression === node && exprPath(node) === 'Deno.env.get') {
      const n = literalText(node.parent.arguments[0]);
      if (n) this.x.pf.envVars.push({ name: n, line: this.x.lineOf(node) });
    }
  }

  // -------------------------------------------------------------------------
  // main-module detection
  // -------------------------------------------------------------------------

  private listen(node: ts.CallExpression, method: string, recv: ts.Expression, scope: Scope): void {
    if (method !== 'listen') return;
    const root = rootIdent(recv);
    const o = this.originOf(root);
    const isServer = (o && (ROUTER_KINDS.has(o.kind) || o.kind === 'http-server' || o.kind === 'socketio')) || /^(app|server|fastify|httpServer|srv)$/.test(root ?? '') || ts.isCallExpression(unwrap(recv));
    if (!isServer) return;
    if (!scope.inFunction) this.listenAtModule = true;
    else if (scope.sym) this.listenScopes.add(scope.sym);
  }

  listensAtModuleLevel(): boolean {
    if (this.listenAtModule) return true;
    if (!this.listenScopes.size) return false;
    // `async function start() { await app.listen(...) }  start();`
    const names = new Set([...this.listenScopes].map((s) => s.qualifiedName));
    return this.x.pf.calls.some((c) => c.fromSymbolId === null && names.has(c.callee.replace(/\(\.\.\.\)\..*$/, '')));
  }

  // -------------------------------------------------------------------------
  // misc
  // -------------------------------------------------------------------------

  /** First HTTP status code literal found in a branch body. */
  findStatusCode(node: ts.Node): number | null {
    let found: number | null = null;
    const walk = (n: ts.Node): void => {
      if (found !== null) return;
      if (ts.isCallExpression(n)) {
        const c = exprPath(n.expression);
        const last = c.split('.').pop() ?? '';
        if (/^(status|code|sendStatus|writeHead|redirect)$/.test(last)) {
          const v = numericLiteral(n.arguments[0]);
          if (isStatusCode(v)) found = v;
        } else if (/^(createError|httpError|HttpError|createHttpError|error)$/.test(last) || /^c\.(json|text|body)$/.test(c) || /^(send|respond|reply|json|fail|error)\w*$/i.test(last)) {
          for (const a of n.arguments) {
            const v = numericLiteral(a);
            if (isStatusCode(v)) {
              found = v;
              break;
            }
          }
        }
      } else if (ts.isNewExpression(n) && /Error$|Exception$/.test(exprPath(n.expression))) {
        for (const a of n.arguments ?? []) {
          const v = numericLiteral(a);
          if (isStatusCode(v)) {
            found = v;
            break;
          }
        }
      } else if (ts.isPropertyAssignment(n) && /^(status|statusCode)$/.test(propName(n.name) ?? '')) {
        const v = numericLiteral(n.initializer);
        if (isStatusCode(v)) found = v;
      }
      if (found === null) ts.forEachChild(n, walk);
    };
    walk(node);
    return found;
  }

  /** Called once after the walk. */
  finish(): void {
    this.fileRoutes();
  }
}

/** Helper used in routeReceiver: true when the call is inside a function (fastify plugin bodies). */
function scope0(node: ts.Node): boolean {
  let p: ts.Node | undefined = node.parent;
  while (p) {
    if (ts.isFunctionLike(p)) return true;
    p = p.parent;
  }
  return false;
}
