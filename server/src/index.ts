/**
 * CodeAtlas HTTP server entry point.
 *   buildApp(opts) - assemble the Fastify app (used by tests; nothing listens until .listen()).
 *   start()        - build + listen on config.host:config.port (default 127.0.0.1:4317), graceful shutdown.
 *
 * Trust boundary: single-user local tool. Bound to loopback by default; when bound to any other interface
 * a warning is logged and server-side folder-path import is disabled.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { LogController, type FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
// config.ts loads the optional .env file (repository root, or CODEATLAS_ENV_FILE) before it reads any setting
import { config, configWarnings, dotEnv, type ImportLimits } from './config.js';
import { createRepos, nowIso, openDatabase } from './db/index.js';
import { createJobExecutor } from './jobs/analyze.js';
import { removeOldDownloads } from './import/downloads.js';
import { inProcess, inThread } from './jobs/analysis-thread.js';
import { JobRunner } from './jobs/runner.js';
import { cleanUpAfterRestart } from './jobs/service.js';
import { uploadsRoot } from './jobs/uploads.js';
import { closeToOthers } from './private-files.js';
import { errorBody, registerErrorHandling } from './routes/errors.js';
import { registerAnalysisPreload } from './routes/helpers.js';
import { registerRoutes } from './routes/index.js';
import { isLoopbackHostname, registerSecurity } from './routes/security.js';
import { MAX_LEFT_OUT_CHARS, UPLOAD_FIELDS } from './routes/upload.js';
import { BundleCache } from './services/bundles.js';
import { SettingsService } from './services/settings.js';
import { errorCode } from './services/telemetry.js';
import type { AppContext, ServerOptions } from './services/types.js';

declare module 'fastify' {
  interface FastifyInstance {
    codeatlas: AppContext;
  }
}

export interface BuildOptions {
  /** data directory holding codeatlas.db and uploads/ (default config.dataDir, i.e. CODEATLAS_DATA_DIR or ./data) */
  dataDir?: string;
  host?: string;
  port?: number;
  demoDir?: string;
  /** built SPA directory; null disables static serving */
  webDist?: string | null;
  /** local-path import switch (still disabled automatically when host is not loopback) */
  allowLocalPathImport?: boolean;
  limits?: Partial<ImportLimits>;
  /** AI credential from the environment (default: process.env.ANTHROPIC_API_KEY) */
  envApiKey?: string | null;
  githubToken?: string;
  logger?: boolean | { level?: string };
  /** run analysis jobs (default true). Tests may disable to inspect queued state. */
  runJobs?: boolean;
  /** read projects in a thread of their own (default). Tests that replace parts of the analysis need them in this one. */
  analysisThread?: boolean;
}

export async function buildApp(opts: BuildOptions = {}): Promise<FastifyInstance> {
  const host = opts.host ?? config.host;
  const loopback = isLoopbackHostname(host);
  const configuredLocalPath = opts.allowLocalPathImport ?? config.allowLocalPathImport;
  const dataDir = opts.dataDir ?? config.dataDir;
  const serverOpts: ServerOptions = {
    dataDir,
    host,
    port: opts.port ?? config.port,
    demoDir: opts.demoDir ?? config.demoDir,
    webDist: opts.webDist === undefined ? config.webDist : opts.webDist,
    loopback,
    allowLocalPathImport: configuredLocalPath && loopback,
    localPathDisabledReason: !loopback
      ? `The server is bound to ${host} (not loopback), so importing server-side folders is disabled. Upload a folder or ZIP instead.`
      : !configuredLocalPath
        ? 'Local folder import is turned off (CODEATLAS_ALLOW_LOCAL_PATH=false). Upload a folder or ZIP instead.'
        : null,
    limits: { ...config.limits, ...(opts.limits ?? {}) },
    envApiKey: opts.envApiKey === undefined ? process.env.ANTHROPIC_API_KEY || null : opts.envApiKey,
    githubToken: opts.githubToken ?? config.githubToken,
    aiDefaultModel: config.ai.defaultModel,
    aiRequestTimeoutMs: config.ai.requestTimeoutMs,
  };

  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 1_048_576,
    routerOptions: { maxParamLength: 2048 },
    // request lines are logged by our own onResponse hook (method, route pattern, status - never query values or bodies)
    logController: new LogController({ disableRequestLogging: true }),
  });

  const db = openDatabase(dataDir, {
    onUpgradeCopy: ({ file, from, to }) => app.log.info({ copy: file }, `The database was copied before its upgrade from format ${from} to ${to}. The copy is at ${file}`),
    onCopyKeepsKeys: (file) =>
      app.log.warn({ file }, `This copy of the database from before an upgrade may still hold a key that was saved in Settings: ${file}. Delete it if you do not need it.`),
  });
  closeToOthers(uploadsRoot(dataDir));
  const repos = createRepos(db);
  const settings = new SettingsService(repos, serverOpts);
  const bundles = new BundleCache(repos, 4);
  const runner = new JobRunner((err, jobId) => app.log.error({ jobId, code: errorCode(err) }, 'job executor crashed'));
  const ctx: AppContext = { opts: serverOpts, repos, bundles, settings, runner, log: app.log };
  app.decorate('codeatlas', ctx);

  if (!loopback) {
    app.log.warn(
      { host },
      'CodeAtlas is bound to a non-loopback interface. It is a single-user local tool without authentication; anyone who can reach this address can use it. Server-side folder import is disabled.',
    );
  }

  await removeOldDownloads();
  const recovered = await cleanUpAfterRestart(ctx);
  if (recovered) app.log.warn({ count: recovered }, 'marked interrupted analysis jobs as failed (retry available)');
  try {
    repos.system.pruneEvents(90);
  } catch {
    /* best effort */
  }

  registerSecurity(app, serverOpts);
  registerErrorHandling(app);
  registerAnalysisPreload(app, ctx);

  await app.register(multipart, {
    limits: {
      fileSize: serverOpts.limits.maxUploadBytes,
      files: serverOpts.limits.maxFiles,
      fields: UPLOAD_FIELDS.size,
      // only the list of left-out files can be this long; every other field is refused beyond 32,000 characters
      fieldSize: MAX_LEFT_OUT_CHARS,
      parts: serverOpts.limits.maxFiles + 25,
      headerPairs: 200,
    },
  });

  registerRoutes(app, ctx);

  const webDist = serverOpts.webDist;
  const hasWeb = Boolean(webDist && fs.existsSync(path.join(webDist, 'index.html')));
  if (hasWeb && webDist) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
      wildcard: true,
      index: ['index.html'],
      setHeaders(res, filePath) {
        const p = filePath.replace(/\\/g, '/');
        res.header('Cache-Control', p.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }

  const indexHtmlPath = hasWeb && webDist ? path.join(webDist, 'index.html') : null;
  app.setNotFoundHandler(async (req, reply) => {
    const url = req.url.split('?')[0];
    if (url === '/api' || url.startsWith('/api/')) {
      return reply.status(404).send(errorBody('not_found', 'Unknown API route.', 'Check the endpoint path; see shared/src/api.ts for the API contract.'));
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && indexHtmlPath && !/\.[A-Za-z0-9]{1,8}$/.test(url)) {
      // SPA fallback: client-side routes are served index.html
      const html = await fs.promises.readFile(indexHtmlPath!);
      return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(html);
    }
    return reply
      .status(404)
      .send(
        errorBody(
          'not_found',
          'Not found.',
          hasWeb ? undefined : 'The web UI is not built. Run "npm run build" (then restart) or use the development server ("npm run dev").',
        ),
      );
  });

  app.addHook('onResponse', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    req.log.info({ method: req.method, route: req.routeOptions?.url ?? 'unmatched', status: reply.statusCode, ms: Math.round(reply.elapsedTime) }, 'request');
  });

  app.addHook('onClose', async () => {
    const pending = await runner.stop();
    const message = 'CodeAtlas was closed before this project was read. Choose "Try again" to read it.';
    for (const jobId of pending) {
      try {
        repos.jobs.update(jobId, { status: 'failed', finishedAt: nowIso(), error: message, message });
      } catch {
        /* ignore */
      }
    }
    bundles.clear();
    db.close();
  });

  const threaded = opts.analysisThread ?? !process.env.VITEST;
  if (opts.runJobs !== false) runner.setExecutor(createJobExecutor(ctx, threaded ? inThread(db.file) : inProcess(repos.projects)));
  return app;
}

/**
 * Fail before the database is opened when the port is taken. Otherwise a second start would mark the running
 * server's analysis jobs as interrupted (recoverInterruptedJobs) and only then notice the first one.
 */
export async function assertPortFree(host: string, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen({ host, port }, () => probe.close(() => resolve()));
  });
}

/** time for answers that are being sent when CodeAtlas is stopped, and for everything that has to be put away */
const LAST_ANSWERS_MS = 1000;
const CLOSE_WITHIN_MS = 5000;

export async function start(): Promise<FastifyInstance> {
  await assertPortFree(config.host, config.port);
  const app = await buildApp({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
  // .env summary: the file and counts only - never variable values
  if (dotEnv.loaded) {
    app.log.info({ envFile: dotEnv.path, variables: dotEnv.variables, alreadySetInEnvironment: dotEnv.alreadySet }, 'loaded settings from .env');
  } else if (dotEnv.error) {
    app.log.warn({ envFile: dotEnv.path }, dotEnv.error);
  }
  for (const warning of configWarnings) app.log.warn(warning);
  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'shutting down');
    // An answer that is still being made (AI can take minutes) must not keep CodeAtlas open.
    setTimeout(() => app.server.closeAllConnections(), LAST_ANSWERS_MS).unref();
    setTimeout(() => process.exit(0), CLOSE_WITHIN_MS).unref();
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  // SIGHUP: the window was closed. All of them can arrive twice: from the terminal, and passed on by the starter.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => void shutdown(signal));
  await app.listen({ host: app.codeatlas.opts.host, port: app.codeatlas.opts.port });
  app.log.info(
    { url: `http://${app.codeatlas.opts.host.includes(':') ? `[${app.codeatlas.opts.host}]` : app.codeatlas.opts.host}:${app.codeatlas.opts.port}`, dataDir: app.codeatlas.opts.dataDir },
    'CodeAtlas server ready',
  );
  return app;
}

function isMainModule(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  const self = fileURLToPath(import.meta.url);
  const a = path.resolve(argv1);
  return process.platform === 'win32' ? a.toLowerCase() === self.toLowerCase() : a === self;
}

if (isMainModule()) {
  start().catch((err: unknown) => {
    console.error('CodeAtlas failed to start:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
