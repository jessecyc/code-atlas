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
  ParsedCliCommand,
  ParsedDataAccess,
  ParsedHttpCall,
  ParsedMessaging,
  ParsedRoute,
  SymbolInfo,
} from '@codeatlas/shared';
import { aiOperation, isAiFunction } from './aiProviders.js';
import { basename, collapse, isStatusCode, joinRoutePath } from './common.js';
import { withBase } from './requests.js';
import { JsStores } from './jsStores.js';
import { jsPackageName, resolveJsSpecifier } from './resolve.js';
import { classifySql, looksLikeSql } from './sql.js';
import { addEmbeddedTables, type JsExtractor } from './typescript.js';
import {
  exprPath,
  fnSummary,
  isFunctionLike,
  literalText,
  numericLiteral,
  objProp,
  parameterDefault,
  propName,
  rootIdent,
  unwrap,
  type Scope,
} from './tsUtil.js';

interface Origin {
  kind: string;
  detail?: string | null;
  /** library of a model, when it is not Mongoose */
  via?: string;
}

/** where Supabase answers for a function: https://<project>.supabase.co/functions/v1/<name> */
const EDGE_ADDRESS = '/functions/v1';
/** a router that is exported without a name */
const DEFAULT_ROUTER = '(default)';
/** what a router hands back when these are called is the router itself */
const KEEPS_ROUTER = /^(use|get|post|put|patch|delete|all|options|head|on)$/;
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
/** calls on a model that other classes have too: they count only when the class is known to be one */
const MODEL_CALL = /^(create|exists|where|distinct|find\w*|bulkCreate|destroy|update|upsert|count)$/;
const MODEL_WRITE = /^(insert|update|delete|replace|findOneAnd(Update|Delete|Replace)|findByIdAnd(Update|Delete|Remove)|findOrCreate|bulkWrite|bulkCreate|create|save|remove|destroy|upsert|increment|decrement)/;
const REDIS_READ = new Set(['get', 'mget', 'hget', 'hgetall', 'hmget', 'exists', 'keys', 'scan', 'lrange', 'llen', 'smembers', 'sismember', 'scard', 'zrange', 'zrangebyscore', 'zscore', 'zcard', 'ttl', 'getex', 'hexists', 'hkeys', 'hvals', 'xread', 'xrange']);
const REDIS_WRITE = new Set(['set', 'setex', 'setnx', 'mset', 'del', 'unlink', 'hset', 'hmset', 'hdel', 'hincrby', 'incr', 'incrby', 'decr', 'decrby', 'expire', 'pexpire', 'sadd', 'srem', 'zadd', 'zrem', 'zincrby', 'xadd', 'append', 'getdel', 'flushall', 'flushdb', 'rpoplpush', 'lmove', 'ltrim', 'lrem', 'lset']);
const REDIS_PUSH = new Set(['lpush', 'rpush', 'lPush', 'rPush']);
const REDIS_POP = new Set(['blpop', 'brpop', 'lpop', 'rpop', 'blPop', 'brPop', 'lPop', 'rPop', 'brpoplpush', 'blmove']);
const FS_READ = new Set(['readFile', 'readFileSync', 'createReadStream', 'readdir', 'readdirSync', 'readJson', 'readJsonSync', 'readJSON', 'existsSync', 'stat', 'statSync', 'access', 'accessSync', 'opendir', 'readlink', 'pathExists']);
const FS_WRITE = new Set(['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'createWriteStream', 'mkdir', 'mkdirSync', 'unlink', 'unlinkSync', 'rm', 'rmSync', 'rmdir', 'rmdirSync', 'rename', 'renameSync', 'copyFile', 'copyFileSync', 'writeJson', 'writeJsonSync', 'outputFile', 'outputJson', 'ensureDir', 'remove', 'cp', 'cpSync', 'truncate']);
const AXIOS_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'request']);

/** `req.url === '/x'`, `'/x' === req.url`, `pathname === '/x'` inside a node:http request handler. */
const MANUAL_URL = /\b(?:req|request)\.url\s*===?\s*['"`]([^'"`]+)['"`]|['"`]([^'"`]+)['"`]\s*===?\s*(?:req|request)\.url\b|(?<!location\.)\bpathname\s*===?\s*['"`]([^'"`]+)['"`]|(\/\^(?:[^/\\]|\\.)+\/[a-z]*)\.test\((?:\w+\.)?pathname\)/;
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

  private readonly stores: JsStores;

  constructor(private readonly x: JsExtractor) {
    this.stores = new JsStores(x);
  }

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
      this.stores.onDeclaration(d.key, d.init);
    }
    this.x.link.sqlDriver = this.fileSqlDriver();
    this.collectMongooseModels();
  }

  private originOfExpr(e0: ts.Expression): Origin | null {
    const e = unwrap(e0);
    // one made before, else a new one: mongoose.models.User || mongoose.model('User', schema)
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.BarBarToken || e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) {
      return this.originOfExpr(e.right) ?? this.originOfExpr(e.left);
    }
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
    // Router().use(tags).use(articles)
    if (ts.isPropertyAccessExpression(calleeE) && KEEPS_ROUTER.test(calleeE.name.text) && !ts.isIdentifier(unwrap(calleeE.expression))) {
      const inner = this.originOfExpr(calleeE.expression);
      if (inner && ROUTER_KINDS.has(inner.kind)) return inner;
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
    if (last === 'define' && parts.length > 1 && literalText(arg0) && (this.x.importedPkgs.has('sequelize') || /(^|\.)sequelize$/.test(parts.slice(0, -1).join('.')))) return { kind: 'mongoose-model', detail: literalText(arg0), via: 'sequelize' };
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
    if (c === 'document.createElement') return { kind: 'element', detail: literalText(arg0) ? `<${literalText(arg0)}>` : null };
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

  // -------------------------------------------------------------------------
  // dispatch
  // -------------------------------------------------------------------------

  onCall(node: ts.CallExpression, callee: string, scope: Scope): void {
    const ex = unwrap(node.expression);
    this.stores.onCall(node, callee, scope);
    this.edgeFunction(node, callee, scope);
    if (ts.isPropertyAccessExpression(ex)) {
      const method = ex.name.text;
      const recv = ex.expression;
      this.routes(node, method, recv, scope);
      this.httpMember(node, callee, method, recv, scope);
      this.dataMember(node, callee, method, recv, scope);
      this.messagingMember(node, callee, method, recv, scope);
      this.aiMember(node, callee, scope);
      this.jobsMember(node, callee, method, recv, scope);
      this.cliMember(node, method, recv, scope);
      this.x.controls.onMemberCall(node, method, recv, scope);
      this.listen(method, recv, scope);
      const page = /^(render|view)$/.test(method) && /^(res|reply|response|ctx)$/.test(exprPath(recv)) ? literalText(node.arguments[0]) : null;
      if (page) this.x.link.templates.push({ name: page, line: this.x.lineOf(node), scope: scope.sym });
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
  }

  // -------------------------------------------------------------------------
  // routes
  // -------------------------------------------------------------------------

  private routeReceiver(recv: ts.Expression, node: ts.CallExpression): { framework: string; root: string } | null {
    const u = unwrap(recv);
    let root: string | null = null;
    if (ts.isIdentifier(u)) root = u.text;
    else if (ts.isPropertyAccessExpression(u) && u.expression.kind === ts.SyntaxKind.ThisKeyword) root = `this.${u.name.text}`;
    const chained = root ? null : this.chainedRouter(u);
    if (chained) return chained;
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

  /** `const api = Router().use(tags).use(articles)`, `export default new Hono().get("/", list)` */
  private chainedRouter(e: ts.Expression): { framework: string; root: string } | null {
    const origin = ts.isCallExpression(e) || ts.isNewExpression(e) ? this.originOfExpr(e) : null;
    if (!origin || !ROUTER_KINDS.has(origin.kind)) return null;
    let at: ts.Node = e;
    while (ts.isPropertyAccessExpression(at.parent) || ts.isCallExpression(at.parent) || ts.isParenthesizedExpression(at.parent)) at = at.parent;
    const holder = at.parent;
    const root = ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name) ? holder.name.text : ts.isExportAssignment(holder) ? DEFAULT_ROUTER : null;
    return root ? { framework: this.frameworkOf(origin.kind), root } : null;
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
    if (root === DEFAULT_ROUTER) return `${this.x.path}::${root}`;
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
      if (/router|routes|Router|Routes|api$|Api$|App$|[cC]ontroller$/.test(u.text)) return true;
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
    this.x.link.mounts.push({ parentKey, prefix, line, target: mt, middleware: [...(this.routerMiddleware.get(parentKey) ?? []), ...middleware], framework });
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
    const shared = this.routerMiddleware.get(key) ?? [];
    const middleware = [...shared, ...optionMw];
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
      ...(shared.length ? { sharedMiddleware: shared.length } : {}),
    };
    let synthetic: SymbolInfo | undefined;
    if (main.fn) {
      synthetic = this.x.syntheticFor(main.fn, `${M} ${path} handler`, 'route-handler', scope);
      route.handlerSymbolId = synthetic.id;
    } else if (main.ref) {
      this.x.link.pendingRefs.push({ target: route as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: main.ref, scope: scope.sym });
    }
    this.x.pf.routes.push(route);
    const sends = main.fn ? this.x.answers.sentFile(main.fn) : null;
    this.x.link.routes.push({ route, routerKey: key, rawPath, ownPrefix, scope: scope.sym, ...(synthetic ? { synthetic } : {}), ...(main.ref ? { handlerExpr: main.ref } : {}), ...(sends ? { sends } : {}) });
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

  /** Record a request. The method is final text, an expression, or read from an options object (GET when it has none). */
  private pushHttp(via: string, node: ts.Node, scope: Scope, r: { url?: ts.Expression; method?: ts.Expression | string; options?: ts.Expression; base?: string; client?: string }): void {
    const base = r.base ?? '';
    const fact: ParsedHttpCall = {
      method: typeof r.method === 'string' ? r.method : null,
      url: withBase(base, this.urlText(r.url)),
      line: this.x.lineOf(node),
      via,
      fromSymbolId: scope.sym?.id ?? null,
    };
    if (!r.client) this.x.pf.httpCalls.push(fact);
    const read = (e: ts.Expression) => this.x.values.read(e, scope.sym);
    this.x.link.requests.push({
      fact,
      address: this.x.values.read(r.url, scope.sym),
      base,
      method: r.method && typeof r.method !== 'string' ? read(r.method) : null,
      options: r.options ? read(r.options) : null,
      scope: scope.sym,
      ...(r.client ? { client: r.client } : {}),
    });
  }

  // -------------------------------------------------------------------------
  // identifier calls: fetch(), axios(), eval(), setInterval(), knex('t'), generateText() ...
  // -------------------------------------------------------------------------

  private identifierCall(node: ts.CallExpression, name: string, scope: Scope): void {
    const args = node.arguments;
    const pkg = this.x.pkgOf(name);
    const line = this.x.lineOf(node);
    if (this.isFetch(node, name, pkg, scope)) {
      this.pushHttp('fetch', node, scope, args[1] ? { url: args[0], options: args[1] } : { url: args[0], method: 'GET' });
      return;
    }
    if (pkg === 'axios' || pkg === 'ky' || pkg === 'got' || this.origins.get(name)?.kind === 'axios-instance') {
      const via = pkg === 'ky' ? 'ky' : pkg === 'got' ? 'got' : 'axios';
      const base = this.baseOf(name);
      const a0 = args[0] ? unwrap(args[0]) : undefined;
      if (a0 && ts.isObjectLiteralExpression(a0)) this.pushHttp(via, node, scope, { url: objProp(a0, 'url') ?? undefined, options: a0, base });
      else this.pushHttp(via, node, scope, args[1] ? { url: a0, options: args[1], base } : { url: a0, method: 'GET', base });
      return;
    }
    if (name === 'eval') {
      this.x.pf.dynamic.push({ line, description: `eval(${collapse(args[0]?.getText(this.x.sf) ?? '', 60)}) executes code built at runtime` });
      return;
    }
    if (name === 'setInterval' && args.length >= 1) {
      const ms = args[1] ? (numericLiteral(args[1]) !== null ? `${numericLiteral(args[1])} ms` : collapse(args[1].getText(this.x.sf), 40)) : null;
      const h = this.handlerOf(args[0], `setInterval job${ms ? ` every ${ms}` : ''}`, 'function', scope);
      this.pushJob(h.ref ?? 'setInterval', ms ? `every ${ms}` : null, 'timer', h, line, scope);
      return;
    }
    if (this.origins.get(name)?.kind === 'knex' || (pkg === 'knex' && this.x.link.bindings.get(name)?.imported !== 'default')) {
      this.knexCall(node, name, scope);
      return;
    }
    if (pkg && isAiFunction(pkg, name)) {
      this.pushAi(node, name, name, name, scope);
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

  /** The global fetch, one from a fetch package, or a parameter that is the global fetch unless a test replaces it. */
  private isFetch(node: ts.CallExpression, name: string, pkg: string | null, scope: Scope): boolean {
    if (pkg) return pkg === 'node-fetch' || pkg === 'cross-fetch' || (pkg === 'undici' && name === 'fetch');
    if (!scope.params.has(name)) return name === 'fetch';
    const def = parameterDefault(node, name);
    return !!def && /^(globalThis\.)?fetch$/.test(exprPath(def));
  }

  /** Address every request of an axios / ky instance starts with. */
  private baseOf(receiver: string | null): string {
    const o = receiver ? this.origins.get(receiver) : undefined;
    return (o?.kind === 'axios-instance' || o?.kind === 'ky-instance') && o.detail ? o.detail : '';
  }

  // -------------------------------------------------------------------------
  // HTTP clients
  // -------------------------------------------------------------------------

  /**
   * A Supabase function: the folder gives the address, `Deno.serve(handler)` (formerly `serve(handler)`) the code.
   * A screen starts it with `supabase.functions.invoke('name')`. In many apps made with AI, these hold the calls to the AI.
   */
  private edgeFunction(node: ts.CallExpression, callee: string, scope: Scope): void {
    if (callee.endsWith('.functions.invoke')) {
      this.pushHttp('supabase', node, scope, { url: node.arguments[0], method: 'POST', base: EDGE_ADDRESS });
      return;
    }
    const name = /(?:^|\/)supabase\/functions\/([^_/][^/]*)\/[^/]+\.[jt]sx?$/.exec(this.x.path)?.[1];
    const handlers = node.arguments.filter((a) => !/\.fetch$/.test(exprPath(unwrap(a)))); // `Deno.serve(app.fetch)`: the app has its own addresses
    if (!name || !handlers.length || !(callee === 'Deno.serve' || (callee === 'serve' && /deno\.land\/std|@std\/http/.test(this.x.link.bindings.get('serve')?.specifier ?? '')))) return;
    this.addRoute(node, 'all', `${EDGE_ADDRESS}/${name}`, handlers, { framework: 'supabase', root: DEFAULT_ROUTER }, scope);
  }

  private httpMember(node: ts.CallExpression, callee: string, method: string, recv: ts.Expression, scope: Scope): void {
    const root = rootIdent(recv);
    const recvPath = exprPath(recv);
    const pkg = this.x.pkgOf(root);
    const origin = this.originOf(recvPath) ?? this.originOf(root);
    const args = node.arguments;
    if ((pkg === 'axios' || origin?.kind === 'axios-instance') && AXIOS_METHODS.has(method) && recvPath === root) {
      const base = this.baseOf(root);
      if (method === 'request') this.pushHttp('axios', node, scope, { url: objProp(args[0], 'url') ?? undefined, options: args[0], base });
      else this.pushHttp('axios', node, scope, { url: args[0], method: method.toUpperCase(), base });
      return;
    }
    if ((pkg === 'ky' || origin?.kind === 'ky-instance' || pkg === 'got' || pkg === 'superagent') && AXIOS_METHODS.has(method) && recvPath === root) {
      const via = pkg === 'got' ? 'got' : pkg === 'superagent' ? 'superagent' : 'ky';
      this.pushHttp(via, node, scope, { url: args[0], method: method.toUpperCase(), base: this.baseOf(root) });
      return;
    }
    if ((root === '$' || root === 'jQuery') && recvPath === root) {
      if (method === 'ajax') {
        const o = args[0];
        this.pushHttp('jquery', node, scope, { url: objProp(o, 'url') ?? undefined, method: objProp(o, 'method') ?? objProp(o, 'type') ?? 'GET' });
      } else if (method === 'get' || method === 'getJSON' || method === 'post') {
        this.pushHttp('jquery', node, scope, { url: args[0], method: method === 'post' ? 'POST' : 'GET' });
      }
      return;
    }
    if (origin?.kind === 'xhr' && method === 'open' && args.length >= 2) {
      this.pushHttp('xhr', node, scope, { url: args[1], method: args[0] });
      return;
    }
    if ((pkg === 'node:http' || pkg === 'node:https' || pkg === 'node:http2') && /^create(Secure)?Server$/.test(method)) {
      const fnArg = [...args].reverse().find((a) => isFunctionLike(unwrap(a)));
      if (fnArg) this.x.syntheticFor(unwrap(fnArg), 'http request handler', 'route-handler', scope);
      return;
    }
    if ((pkg === 'node:http' || pkg === 'node:https') && (method === 'request' || method === 'get') && recvPath === root) {
      const [a0, a1] = args;
      const url = objProp(a0, 'path') ?? a0;
      const verb = method === 'get' ? 'GET' : objProp(a0, 'method') ?? objProp(a1, 'method') ?? 'GET';
      this.pushHttp('http', node, scope, { url, method: verb });
      return;
    }
    if (/^(get|post|put|patch|delete|head)$/.test(method) && args.length && !pkg && !origin && !(root && scope.params.has(root)) && !isFunctionLike(unwrap(args[args.length - 1]))) {
      // an axios / ky instance of another file: import { http } from './http'; http.get('/tasks')
      this.pushHttp('axios', node, scope, { url: args[0], method: method.toUpperCase(), client: recvPath });
      return;
    }
    if (/^(window|globalThis|self)\.fetch$/.test(callee)) {
      this.pushHttp('fetch', node, scope, args[1] ? { url: args[0], options: args[1] } : { url: args[0], method: 'GET' });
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
      const a0 = args[0] ? unwrap(args[0]) : null;
      // a browser database takes the names of its stores: db.transaction(['handles'], 'readwrite')
      const browserDb = !!a0 && (ts.isStringLiteralLike(a0) || (ts.isArrayLiteralExpression(a0) && a0.elements.some((e) => ts.isStringLiteralLike(e))));
      if (!browserDb) {
        const known = origin?.kind === 'sql-db' || origin?.kind === 'prisma' || origin?.kind === 'knex' || !!this.fileSqlDriver();
        const via = method === '$transaction' ? 'prisma' : this.sqlVia(root, recvPath);
        // better-sqlite3: `const insertWithLog = db.transaction((t) => {...})` makes a callable named after the variable
        let decl: ts.Node = node;
        while (decl.parent && (ts.isParenthesizedExpression(decl.parent) || ts.isAwaitExpression(decl.parent))) decl = decl.parent;
        const varName = decl.parent && ts.isVariableDeclaration(decl.parent) && ts.isIdentifier(decl.parent.name) ? decl.parent.name.text : null;
        let body: SymbolInfo | null = null;
        if (a0 && isFunctionLike(a0) && varName) body = this.x.syntheticFor(a0, varName, 'function', scope, true);
        else if (a0 && isFunctionLike(a0) && !scope.sym) body = this.x.syntheticFor(a0, `${collapse(recvPath, 30)} transaction body`, 'function', scope);
        const fact = this.pushData('write', null, 'transaction', via, node, scope, root);
        if (body && varName) fact.fromSymbolId = body.id;
        if (!known) this.x.link.pendingTransactions.push(fact);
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
    // a row of a model: goal.save(), goal.remove()
    const model = ts.isIdentifier(recvU) ? this.stores.modelOfRow(recvU.text, method) : null;
    if (model) this.modelCall(node, callee, model, method, scope);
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
        if (isModel && (MONGOOSE_STRONG.has(method) || MODEL_CALL.test(method))) {
          this.pushData(MODEL_WRITE.test(method) ? 'write' : 'read', o?.detail ?? name, `${name}.${method}`, o?.via ?? 'mongoose', node, scope);
          return;
        }
        if (!o && MODEL_CALL.test(method) && !MONGOOSE_STRONG.has(method) && !this.x.importedPkgs.has('mongoose')) {
          this.modelCall(node, callee, name, method, scope);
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

  /** `Goal.create(...)` or `goal.save()`: kept when `Goal` is a model, which another file may say */
  private modelCall(node: ts.CallExpression, callee: string, model: string, method: string, scope: Scope): void {
    const fact: ParsedDataAccess = { kind: MODEL_WRITE.test(method) ? 'write' : 'read', target: model, statement: `${model}.${method}`, line: this.x.lineOf(node), via: 'mongoose', fromSymbolId: scope.sym?.id ?? null };
    const origin = this.origins.get(model);
    if (origin?.kind === 'mongoose-model') this.x.pf.dataAccess.push({ ...fact, target: origin.detail ?? model, via: origin.via ?? fact.via });
    else if (!scope.params.has(model) && this.x.link.bindings.get(model)?.resolvedPath) this.x.link.pendingModelFacts.push({ fact, local: model, method, callee, onlyModels: true });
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
    const cond = node.expression.getText(this.x.sf);
    const path = this.manualPath(cond, scope);
    if (path === null) return;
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

  private manualPath(cond: string, scope: Scope): string | null {
    const url = scope.inFunction && this.manualHttp(scope) ? MANUAL_URL.exec(cond) : null;
    return url ? url[1] ?? url[2] ?? url[3] ?? url[4] : null;
  }

  /** `const route = request.method === "POST" && url.pathname === "/v1/messages" ? "messages" : null`: answered further down. */
  manualChoice(node: ts.ConditionalExpression, scope: Scope): void {
    const cond = node.condition.getText(this.x.sf);
    const path = this.manualPath(cond, scope);
    if (path !== null) this.pushManualRouteRange(methodOf(cond) ?? 'ALL', path, cond, node.condition, null, scope);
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

  private pushManualRouteRange(method: string, path: string, text: string, node: ts.Node, bodyRange: { startLine: number; endLine: number } | null, scope: Scope): void {
    const route: ParsedRoute = {
      method: method.toUpperCase(),
      path,
      handlerSymbolId: scope.sym?.id ?? null,
      handlerText: collapse(text, 120),
      line: this.x.lineOf(node),
      framework: 'http',
      middleware: [],
      // only this branch serves the route: flows must start and end inside it, not walk the whole request handler
      ...(bodyRange ? { bodyRange } : {}),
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

  /** A call shaped like a request to a model; the post-pass keeps it when the receiver comes from a provider's package. */
  private aiMember(node: ts.CallExpression, callee: string, scope: Scope): void {
    const operation = aiOperation(callee);
    if (operation) this.pushAi(node, callee, callee.slice(0, -operation.length - 1), operation, scope);
  }

  private pushAi(node: ts.CallExpression, callee: string, receiver: string, operation: string, scope: Scope): void {
    const options = node.arguments.map((a) => unwrap(a)).find((a) => ts.isObjectLiteralExpression(a) || ts.isIdentifier(a));
    const model = objProp(options, 'model');
    this.x.link.aiSites.push({ line: this.x.lineOf(node), operation, receiver, callee, model: model ? this.x.values.read(model, scope.sym) : this.x.values.read(options, scope.sym), scope: scope.sym });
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
      let help: ts.Expression | undefined;
      while (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(unwrap(cur.expression))) {
        const pa = unwrap(cur.expression) as ts.PropertyAccessExpression;
        if (pa.name.text === 'description' || pa.name.text === 'describe') help = cur.arguments[0];
        if (pa.name.text === 'command') {
          name = (literalText(cur.arguments[0]) ?? '').split(/\s+/)[0] || null;
          help ??= cur.arguments[1];
          break;
        }
        cur = unwrap(pa.expression);
      }
      const label = name ?? basename(this.x.path).replace(/\.[^.]+$/, '');
      const h = this.handlerOf(node.arguments[0], `command ${label} action`, 'function', scope);
      this.pushCli(label, isCommander ? 'commander' : imports.has('cac') ? 'cac' : 'sade', h, node, scope, help);
      return;
    }
    if (method === 'command' && isYargs) {
      const a0 = node.arguments[0] ? unwrap(node.arguments[0]) : null;
      if (a0 && ts.isObjectLiteralExpression(a0)) {
        const name = (literalText(objProp(a0, 'command') ?? undefined) ?? '').split(/\s+/)[0];
        if (name) this.pushCli(name, 'yargs', this.handlerOf(objProp(a0, 'handler') ?? undefined, `command ${name} handler`, 'function', scope), node, scope, objProp(a0, 'describe') ?? objProp(a0, 'desc') ?? undefined);
      } else {
        const name = (literalText(node.arguments[0]) ?? '').split(/\s+/)[0];
        const fnArg = [...node.arguments].reverse().find((a) => isFunctionLike(unwrap(a)) || ts.isIdentifier(unwrap(a)));
        if (name && node.arguments.length >= 2) this.pushCli(name, 'yargs', this.handlerOf(fnArg, `command ${name} handler`, 'function', scope), node, scope, node.arguments[1]);
      }
    }
  }

  private pushCli(name: string, framework: string, h: { id: string | null; ref?: string }, node: ts.Node, scope: Scope, helpExpr?: ts.Expression): void {
    const help = literalText(helpExpr);
    const cmd: ParsedCliCommand = { name, framework, handlerSymbolId: h.id, line: this.x.lineOf(node), ...(help && helpExpr ? { help, helpLine: this.x.lineOf(helpExpr) } : {}) };
    this.x.pf.cliCommands.push(cmd);
    if (!h.id && h.ref) this.x.link.pendingRefs.push({ target: cmd as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: h.ref, scope: scope.sym });
  }

  onAssignment(node: ts.BinaryExpression, left: string, right: ts.Expression, scope: Scope): void {
    this.x.controls.onAssignment(node, left, right, scope);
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

  private listen(method: string, recv: ts.Expression, scope: Scope): void {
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
