/**
 * Curated concept cards: backend runtimes, frameworks and cross-cutting server concerns
 * (BRD FR-10 depth hierarchy, FR-11 concept cards).
 *
 * General knowledge only (source: 'curated'); project-specific roles come from ConceptInstances.
 * Authoring conventions are documented at the top of web.ts: escaped backticks inside template
 * literals, no `${` inside content, canonical ids only, prerequisites point to more basic concepts.
 */
import type { Concept } from '@codeatlas/shared';

export const backendConcepts: Concept[] = [
  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:nodejs-runtime',
    name: 'Node.js runtime',
    aliases: ['Node', 'Node.js', 'V8', 'libuv', 'npm scripts runtime', 'server-side JavaScript'],
    category: 'backend',
    summary: 'A JavaScript runtime built on V8 and libuv that runs JavaScript outside the browser with non-blocking, event-driven I/O.',
    depths: {
      0: `Node.js lets JavaScript, the language of web pages, run on an ordinary computer or server. Picture a restaurant with one very fast waiter: instead of standing at a table while the kitchen cooks, the waiter takes the order, moves on to other tables and comes back when the food is ready. That is how a single Node process can serve many users at once.`,
      1: `Node runs web backends, command-line tools, build tooling and scripts. Recognise it by:

- \`package.json\` (with \`"type": "module"\`, \`"main"\`, \`"bin"\`, \`"scripts"\`, \`"engines": { "node": ... }\`), \`node_modules/\`, \`.nvmrc\` or \`.node-version\`.
- Built-in imports such as \`node:fs\`, \`node:path\`, \`node:http\`, and globals \`process.env\`, \`process.argv\`.
- \`require(...)\` (CommonJS) versus \`import\` (ES modules).
- Entry scripts like \`server.js\` or \`src/index.ts\` started with \`node\`, \`tsx\` or \`ts-node\`.`,
      2: `Prefer asynchronous APIs in request paths: synchronous ones (\`readFileSync\`) block the whole process, which is fine at startup but harmful while serving requests. Module systems: ES modules (\`import\`, \`"type": "module"\`, \`.mjs\`) and CommonJS (\`require\`, \`.cjs\`).

Illustrative example:

\`\`\`ts
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 3000);

const server = createServer(async (_req, res) => {
  try {
    const body = await readFile(new URL('./hello.txt', import.meta.url), 'utf8'); // non-blocking
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(body);
  } catch {
    res.writeHead(500).end('internal error');
  }
});
server.listen(port, () => console.log('listening on ' + port));

// Let a process manager or orchestrator stop the server gracefully
process.on('SIGTERM', () => server.close(() => process.exit(0)));
\`\`\``,
      3: `Node combines **V8** (parses JavaScript, runs it as bytecode and JIT-compiles hot code), **libuv** (the event loop and asynchronous I/O) and C++ bindings for the standard library.

Each turn of the libuv event loop passes through phases: **timers** (\`setTimeout\`/\`setInterval\` callbacks), pending callbacks, **poll** (wait for I/O and run I/O callbacks), **check** (\`setImmediate\`), and close callbacks. After each callback Node drains the \`process.nextTick\` queue and the promise microtask queue.

- Network sockets use the operating system's non-blocking notification APIs (epoll, kqueue, IOCP), so thousands of connections need no extra threads.
- File system operations, \`dns.lookup\`, and some \`crypto\` and \`zlib\` work run on libuv's worker thread pool (4 threads by default, configurable with \`UV_THREADPOOL_SIZE\`).
- Your JavaScript runs on one main thread. CPU-heavy work blocks every request until it finishes. \`worker_threads\` provide extra JavaScript threads with separate heaps that communicate by messages or shared memory.`,
      4: `- **Event loop and asynchronous programming**: callbacks, promises and \`async\`/\`await\` let one thread interleave many waiting operations.
- **Non-blocking I/O vs threads**: the reactor pattern multiplexes I/O readiness on one thread instead of dedicating a blocked thread per connection.
- **Processes and threads**: isolation, memory sharing and scheduling by the OS.
- **Garbage collection**: V8 uses a generational collector; heap limits and allocation patterns affect pause times and memory.
- **Modules**: CommonJS wraps each file in a function and loads synchronously; ES modules are linked statically before evaluation.`,
      5: `- **Fit**: excellent for I/O-bound concurrency with low per-connection overhead; poor for CPU-bound work on the main thread (huge \`JSON.parse\` calls, image processing, synchronous crypto, catastrophic regular expressions). Offload to worker threads, separate services or native code.
- **Thread-pool saturation**: many concurrent file, DNS or crypto operations queue behind a small pool, which looks like mysterious latency.
- **Crashes**: modern Node versions terminate the process on an unhandled promise rejection by default; handle rejections and rely on a supervisor to restart.
- **Memory**: leaks via closures, global caches or listeners lead to long GC pauses and out-of-memory exits.
- **Scaling**: one process uses one core for JavaScript; scale out with multiple processes or container replicas.
- **Ecosystem**: ESM/CommonJS interop friction and very large dependency trees (a supply-chain concern).
- **When not to use**: heavy numeric or CPU-bound workloads, or hard real-time constraints, where compiled or specialised runtimes fit better.`,
    },
    prerequisites: ['concept:event-loop', 'concept:asynchronous-programming', 'concept:modules-and-imports'],
    related: ['concept:express-framework', 'concept:package-management', 'concept:cli-applications', 'concept:middleware'],
    alternatives: [],
    misconceptions: [
      'Node is single-threaded, so it can only do one thing at a time: JavaScript runs on one thread, but I/O proceeds concurrently in the OS and libuv\'s thread pool.',
      'async functions run on another thread: async code still runs on the main thread; only the waiting is handed off.',
      'Node is a framework or a language: it is a runtime; Express and others are frameworks running on it.',
      'setTimeout(fn, 0) runs fn immediately: it runs after the current code and queued microtasks, in a later timers phase.',
    ],
    tradeoffs: [
      'One language across frontend and backend simplifies teams and code sharing, but JavaScript\'s numeric and typing limits remain on the server.',
      'An event loop handles many connections cheaply, but a single blocking operation stalls every request in the process.',
      'A huge package ecosystem speeds development but enlarges the supply-chain attack surface.',
    ],
    failureModes: [
      'Event loop blocked by synchronous or CPU-heavy work, freezing all requests.',
      'Process crash on an unhandled promise rejection.',
      'Memory leak leading to out-of-memory termination.',
      'libuv thread-pool exhaustion causing slow file and crypto operations.',
      'Ignoring SIGTERM so deployments kill the process mid-request.',
    ],
    references: [
      { title: 'Node.js documentation', url: 'https://nodejs.org/en/docs', kind: 'official' },
      { title: 'Node.js: The Event Loop, Timers, and process.nextTick()', url: 'https://nodejs.org/en/learn/asynchronous-work/event-loop-timers-and-nexttick', kind: 'official' },
      { title: 'Node.js: Don\'t Block the Event Loop', url: 'https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:nodejs-runtime:1',
        prompt: 'Which file most reliably tells you that a repository is a Node.js project and how it is started?',
        options: ['requirements.txt', 'package.json, with its scripts, main/bin fields and dependencies', 'A Dockerfile', 'The README alone'],
        answerIndex: 1,
        explanation: 'package.json is the Node manifest: scripts show start/test commands, main/bin show entry points, and dependencies list packages. A Dockerfile or README may mention Node but is secondary evidence; requirements.txt belongs to Python.',
        depth: 1,
      },
      {
        id: 'check:nodejs-runtime:2',
        prompt: 'In a Node script: `setTimeout(() => console.log("timeout"), 0); Promise.resolve().then(() => console.log("promise")); console.log("sync");` What is printed, in order?',
        options: ['timeout, promise, sync', 'promise, sync, timeout', 'sync, timeout, promise', 'sync, promise, timeout'],
        answerIndex: 3,
        explanation: 'Synchronous code runs first. Promise callbacks are microtasks, drained as soon as the current stack empties. The timer callback waits for the timers phase of a later loop iteration, even with a 0 ms delay.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:express-framework',
    name: 'Express',
    aliases: ['Express.js', 'expressjs', 'express()', 'express.Router'],
    category: 'backend',
    summary: 'A minimal, unopinionated Node.js web framework built around routing and a chain of middleware functions.',
    depths: {
      0: `Express is a popular toolkit for building web servers in Node.js. Picture a mailroom: each incoming letter (a request) passes along a line of clerks who can stamp it, check it or answer it, and you decide which clerks stand in line and which addresses go to which desk.`,
      1: `Express is the HTTP layer of many Node backends: it defines routes, parses bodies, runs cross-cutting middleware (logging, auth, CORS) and sends responses. Recognise it by:

- \`import express from 'express'\` or \`require('express')\`, then \`const app = express()\`.
- \`app.use(...)\`, \`app.get('/path', handler)\`, \`express.Router()\` mounted with \`app.use('/api/tasks', router)\`.
- Handler signatures \`(req, res, next)\` and error handlers with four parameters \`(err, req, res, next)\`.
- \`app.listen(port)\`, and folders like \`routes/\`, \`controllers/\`, \`middleware/\`.`,
      2: `Illustrative example:

\`\`\`ts
import express, { type NextFunction, type Request, type Response } from 'express';

const app = express();
app.use(express.json({ limit: '100kb' }));       // parse JSON bodies and cap their size

const tasks = express.Router();
tasks.get('/:id', async (req, res) => {
  const task = await findTask(req.params.id);     // in Express 5 a rejected promise reaches the error handler
  if (!task) { res.status(404).json({ error: 'not found' }); return; }
  res.json(task);
});
app.use('/api/tasks', tasks);

// Error-handling middleware is recognised by its four parameters and registered last
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'internal error' });
});

app.listen(3000);
declare function findTask(id: string): Promise<object | undefined>;
\`\`\``,
      3: `\`app\` is itself a request-handler function that is passed to Node's \`http.createServer\`. Internally Express keeps an ordered **stack of layers**; each layer pairs a path matcher with a handler.

1. For each request Express walks the stack in registration order. If a layer's path (and, for routes, method) matches, it calls the handler with \`next\`.
2. \`next()\` continues to the next matching layer; \`next(err)\` skips ahead to the next error-handling layer (arity four); sending a response ends the chain, although code after \`res.send()\` still runs unless you return.
3. Routers are nested stacks mounted at a prefix, which is stripped from the URL seen inside the router. Path patterns are compiled to regular expressions.
4. If no layer responds, a final handler sends 404.

\`req\` and \`res\` are Node's IncomingMessage and ServerResponse with helper methods added. Express 5 forwards rejected promises from handlers to \`next(err)\`; in Express 4 an error thrown inside an async handler became an unhandled rejection unless handlers were wrapped.`,
      4: `- **HTTP request/response** and Node's \`http\` module, which Express wraps.
- **Middleware / chain of responsibility**: each function either handles the request or passes it on.
- **Routing as pattern matching** on method and path.
- **Error propagation** through a dedicated channel (\`next(err)\`) rather than exceptions alone.
- **The event loop**: handlers must not block, because all requests share one thread.`,
      5: `- **Unopinionated**: flexible with a huge ecosystem, but validation, structure, dependency injection and typing are up to you, so large codebases drift. Alternatives: Fastify (schema-based validation/serialisation, encapsulated plugins), NestJS (opinionated structure on top of Express or Fastify), Koa, Hono.
- **Ordering bugs**: auth registered after routes, body parsers after handlers, or the error handler not last.
- **Double responses**: continuing after \`res.json()\` produces "Cannot set headers after they are sent".
- **Security defaults**: add security headers (e.g. helmet), disable \`x-powered-by\`, set body limits, and configure \`trust proxy\` correctly behind a load balancer, or \`req.ip\` and \`req.protocol\` are wrong (breaking IP rate limiting and secure-cookie logic).
- **Query parsing**: depending on the configured query parser, \`req.query\` values can be arrays or nested objects (\`?id[]=1\`), so validate types instead of assuming strings.
- **When not to use**: when you want strong conventions out of the box, or schema-driven performance features.`,
    },
    prerequisites: ['concept:nodejs-runtime', 'concept:http', 'concept:middleware'],
    related: ['concept:rest-api', 'concept:input-validation', 'concept:error-handling', 'concept:cors', 'concept:logging-and-observability'],
    alternatives: ['concept:python-web-frameworks'],
    misconceptions: [
      'res.send() or res.json() stops the handler function: it only sends the response; code after it keeps running unless you return.',
      'Express validates request bodies: express.json() only parses JSON; validation needs a schema library or manual checks.',
      'Errors thrown in async handlers are always caught: Express 5 forwards rejected promises, but Express 4 needs wrappers or explicit next(err).',
      'Middleware order does not matter: layers run strictly in registration order for matching paths.',
    ],
    tradeoffs: [
      'Minimalism and flexibility versus inconsistent structure across large teams.',
      'A vast middleware ecosystem versus uneven quality and maintenance of third-party packages.',
      'Simple programming model versus fewer built-in performance and validation features than schema-driven frameworks.',
    ],
    failureModes: [
      '"Cannot set headers after they are sent" from responding twice.',
      'Unhandled async errors (Express 4) leaving requests hanging or crashing the process.',
      'Wrong trust proxy setting producing incorrect client IPs and protocols.',
      'Error handler registered before routes, so errors fall through to the default handler.',
      'Missing body size limits allowing memory exhaustion.',
    ],
    references: [
      { title: 'Express', url: 'https://expressjs.com/', kind: 'official' },
      { title: 'Express: Using middleware', url: 'https://expressjs.com/en/guide/using-middleware.html', kind: 'official' },
      { title: 'Express: Error handling', url: 'https://expressjs.com/en/guide/error-handling.html', kind: 'official' },
      { title: 'Express: Security best practices', url: 'https://expressjs.com/en/advanced/best-practice-security.html', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:express-framework:1',
        prompt: 'How does Express recognise error-handling middleware?',
        options: [
          'It must be named errorHandler',
          'It is registered with app.error()',
          'It declares four parameters: (err, req, res, next)',
          'It must be the first middleware registered',
        ],
        answerIndex: 2,
        explanation: 'Express inspects the function\'s arity: four parameters mark an error handler, which only runs after next(err) (or a forwarded rejection). It should be registered after the routes it protects.',
        depth: 2,
      },
      {
        id: 'check:express-framework:2',
        prompt: 'A handler calls `res.json(data)` and then, further down the same function, `res.status(500).send()`. What happens?',
        options: [
          'The client receives the 500 instead of the JSON',
          'The client receives the JSON, and the second call fails with "Cannot set headers after they are sent"',
          'Express merges both responses',
          'Nothing; the second call is silently ignored',
        ],
        answerIndex: 1,
        explanation: 'Sending a response does not stop the function. The first response is already on its way, so attempting to set a status and send again raises an error. Return immediately after responding.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:middleware',
    name: 'Middleware',
    aliases: ['middleware chain', 'request pipeline', 'interceptors', 'hooks', 'before_request', 'onion model'],
    category: 'backend',
    summary: 'Functions placed in a request pipeline that can inspect, transform, short-circuit or wrap requests and responses for cross-cutting concerns.',
    depths: {
      0: `Middleware is a series of checkpoints that every request passes through before it reaches the code that answers it, like airport security, passport control and the boarding gate. Each checkpoint can inspect, add a stamp, or turn the traveller away. It keeps common checks in one place instead of repeating them everywhere.`,
      1: `Middleware handles cross-cutting concerns: logging, request ids, authentication, CORS, body parsing, compression, rate limiting and error handling. Recognise it by:

- \`app.use(...)\` (Express), \`fastify.addHook('onRequest', ...)\`, Koa's \`async (ctx, next) => { ...; await next(); ... }\`.
- \`@app.middleware("http")\` or \`app.add_middleware(...)\` (FastAPI/Starlette), \`MIDDLEWARE = [...]\` in Django settings, \`@app.before_request\` (Flask).
- Files in \`middleware/\` or \`middlewares/\`; client-side equivalents such as Axios interceptors.`,
      2: `Illustrative example: Express.

\`\`\`ts
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

// Attach a request id and log one structured line per request when it finishes
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const id = randomUUID();
  const started = performance.now();
  res.setHeader('x-request-id', id);
  res.on('finish', () => {
    console.log(JSON.stringify({ id, method: req.method, path: req.path,
      status: res.statusCode, ms: Math.round(performance.now() - started) }));
  });
  next();                                  // forgetting this leaves the request hanging
}

// Short-circuit unauthenticated requests before they reach handlers
export function requireUser(req: Request, res: Response, next: NextFunction) {
  const user = verifySession(req.get('authorization'));   // real code verifies a token or session
  if (!user) { res.status(401).json({ error: 'unauthenticated' }); return; }
  res.locals.user = user;
  next();
}
// app.use(requestLogger); app.use('/api', requireUser, apiRouter);
declare function verifySession(header: string | undefined): { id: string } | null;
\`\`\`

FastAPI equivalent: \`@app.middleware("http")\` on \`async def timing(request, call_next)\`, which awaits \`call_next(request)\` and returns the response.`,
      3: `Two common shapes:

- **Linear chain** (Express/Connect): an array of functions. A dispatcher calls function *i* with a \`next\` that invokes function *i+1*. A function short-circuits by responding without calling \`next\`.
- **Onion / wrapping** (Koa, WSGI/ASGI, Django, many RPC interceptors): each middleware wraps the rest of the pipeline. Code before \`await next()\` runs on the way in; code after it runs on the way out in reverse order, so timing, error translation and response headers can be applied after the handler. In Python, a WSGI or ASGI middleware is literally an application object that wraps another application.

Errors propagate back through the stack, so a middleware can only catch errors raised by layers it wraps (or that come after it in a linear chain).`,
      4: `- **Higher-order functions and composition**: a pipeline is \`f(g(h(handler)))\`.
- **Design patterns**: Chain of Responsibility (pass along or handle) and Decorator (wrap behaviour around a call).
- **Separation of concerns**: keep transport-level policies out of business logic.
- **HTTP request lifecycle**: what is available before the body is read, and after the response is sent.`,
      5: `- **Order is semantics**: CORS must answer preflights before auth rejects them; size limits must run before parsing; the error handler goes last (linear) or outermost (onion).
- **Hidden control flow**: behaviour spread over global middleware makes it hard to see what applies to a route; prefer explicit route-level middleware for authorization.
- **Cost**: every global middleware runs on every request, including health checks and static files; scope by path.
- **Implicit coupling**: attaching data to shared request objects (\`req.user\`) creates invisible dependencies; type them explicitly.
- **Streaming**: post-processing middleware that buffers responses (body logging, some compression setups) breaks streaming and Server-Sent Events.
- **Authorization depth**: middleware sees the URL, not the loaded resource, so object-level checks still belong in handlers or services.
- **Alternatives**: route-level dependencies (FastAPI \`Depends\`), decorators, framework hooks, or an API gateway/sidecar for edge concerns.`,
    },
    prerequisites: ['concept:http', 'concept:functions-and-call-stack'],
    related: ['concept:express-framework', 'concept:python-web-frameworks', 'concept:authentication', 'concept:logging-and-observability', 'concept:cors', 'concept:separation-of-concerns', 'concept:input-validation'],
    alternatives: ['concept:dependency-injection'],
    misconceptions: [
      'Middleware runs after the route handler: it usually runs before it, and in onion-style stacks both before and after.',
      'Adding an auth middleware protects every endpoint: it only protects routes registered after it or mounted beneath it.',
      'The order of app.use calls does not matter: order determines which code sees, changes or rejects a request first.',
    ],
    tradeoffs: [
      'Central policies are consistent and reusable, but make per-route behaviour less visible.',
      'Global middleware is easy to add but adds latency to every request; scoped middleware is cheaper but easier to forget.',
      'Wrapping middleware can post-process responses, but may force buffering that defeats streaming.',
    ],
    failureModes: [
      'Forgetting to call next() (or respond), leaving requests hanging until timeout.',
      'Calling next() after responding, causing double responses.',
      'A middleware that catches errors and swallows them instead of re-throwing or forwarding.',
      'Auth middleware registered after the router it was meant to protect.',
      'A global JSON body parser interfering with file-upload or webhook-signature routes that need the raw body.',
    ],
    references: [
      { title: 'Express: Using middleware', url: 'https://expressjs.com/en/guide/using-middleware.html', kind: 'official' },
      { title: 'FastAPI: Middleware', url: 'https://fastapi.tiangolo.com/tutorial/middleware/', kind: 'official' },
      { title: 'Django: Middleware', url: 'https://docs.djangoproject.com/en/stable/topics/http/middleware/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:middleware:1',
        prompt: 'Some requests to an Express API never complete. The logging middleware runs, but no route handler executes. What is the most likely cause?',
        options: [
          'There are too many routes registered',
          'The JSON body parser is missing',
          'A middleware neither calls next() nor sends a response',
          'The network is dropping responses',
        ],
        answerIndex: 2,
        explanation: 'In a linear chain, control only moves forward when a middleware calls next(). If it neither does that nor responds, the request waits until a timeout. A missing body parser would make req.body undefined, not stall the chain.',
        depth: 1,
      },
      {
        id: 'check:middleware:2',
        prompt: 'In an onion-style stack A -> B -> handler (Koa or ASGI), where A and B each have code before and after `await next()`, what is the execution order?',
        options: [
          'A-before, B-before, handler, B-after, A-after',
          'A-before, A-after, B-before, B-after, handler',
          'handler, A, B',
          'B-before, A-before, handler, A-after, B-after',
        ],
        answerIndex: 0,
        explanation: 'Each layer wraps the layers inside it, so the way in runs outer to inner and the way out runs inner to outer, like nested function calls returning.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:input-validation',
    name: 'Input validation',
    aliases: ['validation', 'schema validation', 'Zod', 'Pydantic', 'Joi', 'JSON Schema', 'parse, don\'t validate', 'trust boundary'],
    category: 'backend',
    summary: 'Checking that data entering a program from outside has the expected type, shape and limits before it is used.',
    depths: {
      0: `Input validation means checking anything that comes from outside (forms, API requests, files) before trusting it, like a bouncer checking IDs at the door. If a field should be an age, the program makes sure it is a sensible number first. Bad input is turned away with a clear message instead of causing damage later.`,
      1: `Validation belongs at every trust boundary: HTTP handlers, CLI arguments, environment config, message consumers, file parsers and LLM outputs. Recognise it by:

- Schema libraries: \`z.object(...)\` (Zod), Joi, Yup, Ajv (JSON Schema), \`class-validator\` decorators, Pydantic \`BaseModel\` (FastAPI validates automatically), Django forms/serializers, marshmallow.
- Calls such as \`schema.parse(...)\`, \`safeParse(...)\`, \`.validate(...)\`.
- 400 or 422 responses with per-field error lists; folders like \`schemas/\`, \`validators/\`, \`dto/\`.`,
      2: `Illustrative example: Zod 4.

\`\`\`ts
import { z } from 'zod';

const CreateTask = z.strictObject({            // strict: unknown keys are rejected (blocks mass assignment)
  title: z.string().trim().min(1).max(200),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  dueDate: z.iso.date().optional(),            // 'YYYY-MM-DD'
});

app.post('/tasks', (req, res) => {
  const parsed = CreateTask.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'invalid input', issues: parsed.error.issues });
    return;
  }
  const input = parsed.data;  // typed and normalised; use this, never the raw req.body
  // ...
});
\`\`\`

Python equivalent: a Pydantic model such as \`class CreateTask(BaseModel)\` with \`title: str = Field(min_length=1, max_length=200)\`; FastAPI validates request bodies against it and returns 422 on failure.`,
      3: `A schema library compiles a declarative description into a validator that walks the input recursively, performing type checks, transformations (trim, coercion, defaults) and constraint checks (length, range, pattern, enum), and collects issues with their paths (for example \`["items", 3, "qty"]\`).

**Parse, don't validate**: the validator returns a new, typed value, so downstream code can only see checked data. Static types are derived from the same schema (\`z.infer<typeof CreateTask>\`, Pydantic annotations), keeping types and runtime checks in sync.

**Order matters**: decode and canonicalise first (URL-decoding, Unicode normalisation, path resolution), then validate, then use. Validating before canonicalisation lets encoded forms such as \`..%2f\` slip past checks that only look for \`../\`.`,
      4: `- **Trust boundaries and threat modelling**: anything from outside the process may be attacker-controlled.
- **Type systems**: static types such as TypeScript's are erased at runtime, so they cannot check incoming JSON.
- **Allowlists vs denylists**: specify what is permitted rather than trying to enumerate everything forbidden.
- **Formal languages**: regular expressions describe regular languages; nested structures need real parsers.
- **Fail closed**: reject on doubt rather than guessing.`,
      5: `- **Validation is not output encoding**: a valid string can still be dangerous in HTML, SQL or a shell. Use parameterised queries and context-aware escaping at the sink.
- **Allowlists** hold up; denylists ("block <script>") are routinely bypassed.
- **Client-side validation** improves UX only; the server must validate again.
- **Strictness vs evolution**: rejecting unknown fields catches mass assignment and typos but can break older or newer clients; tolerant readers ease evolution.
- **ReDoS**: backtracking regular expressions with nested quantifiers can take exponential time on crafted input and freeze a Node event loop. Bound input length and prefer safe patterns or linear-time engines.
- **Size and depth limits**: body size, array length, nesting depth, file size and real file type (inspect content, not just the extension).
- **Business rules** ("due date after start date", "user owns this project") need data access and belong in the service layer, not only in schemas.
- **Error messages** should help callers without echoing secrets or internal details.`,
    },
    prerequisites: ['concept:type-systems', 'concept:json'],
    related: ['concept:sql-injection', 'concept:cross-site-scripting', 'concept:structured-outputs', 'concept:rest-api', 'concept:error-handling', 'concept:middleware'],
    alternatives: [],
    misconceptions: [
      'TypeScript types validate API input: types are erased at runtime; request bodies need runtime validation.',
      'Escaping or stripping dangerous characters on input makes data safe everywhere: safety depends on where data is used, so encode or parameterise at each output.',
      'Frontend validation is enough: attackers call the API directly; the server must enforce every rule.',
      'A regex blocklist of dangerous words such as DROP TABLE prevents SQL injection: parameterised queries do; blocklists are bypassable.',
    ],
    tradeoffs: [
      'Strict schemas catch errors early but make API evolution harder than tolerant readers.',
      'Validating at the edge keeps core code simple, but business invariants still need checks deeper in the system.',
      'Rich, detailed error responses help clients but can leak information about internals.',
    ],
    failureModes: [
      'Mass assignment: extra fields such as role or isAdmin accepted and persisted.',
      'ReDoS from catastrophic regular expressions on attacker-controlled strings.',
      'Type confusion when query parameters arrive as arrays or objects instead of strings.',
      'Unbounded payloads exhausting memory.',
      'Validating the input but then using the raw object instead of the parsed result.',
    ],
    references: [
      { title: 'OWASP Input Validation Cheat Sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html', kind: 'reference' },
      { title: 'OWASP Mass Assignment Cheat Sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Mass_Assignment_Cheat_Sheet.html', kind: 'reference' },
      { title: 'Zod documentation', url: 'https://zod.dev/', kind: 'official' },
      { title: 'Pydantic documentation', url: 'https://docs.pydantic.dev/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:input-validation:1',
        prompt: 'A handler validates `req.body` with a schema, but then saves `req.body` itself rather than the parsed result. Why is that a problem?',
        options: [
          'It is slower but otherwise equivalent',
          'Schemas mutate req.body, so the data is corrupted',
          'Extra fields and un-normalised values bypass the schema (for example `role: "admin"`), so only the parsed output should be used',
          'It is not a problem as long as validation succeeded',
        ],
        answerIndex: 2,
        explanation: 'Many schemas strip unknown keys, trim strings and apply defaults only in their output. The raw object still contains whatever the client sent, including fields the schema never allowed.',
        depth: 2,
      },
      {
        id: 'check:input-validation:2',
        prompt: 'Which statement about input validation is correct?',
        options: [
          'Validating input once at the edge removes the need for parameterised queries and HTML escaping',
          'Validation reduces attack surface, but data must still be encoded or parameterised for each sink where it is used',
          'Denylists of dangerous strings are more secure than allowlists',
          'Client-side validation is sufficient when the site uses HTTPS',
        ],
        answerIndex: 1,
        explanation: 'Validation answers "is this the expected shape?"; it cannot know every context the data will reach. Injection is prevented at the sink (bound parameters, contextual encoding). Denylists and client-only checks are bypassable.',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:python-web-frameworks',
    name: 'Python web frameworks (Flask, Django, FastAPI)',
    aliases: ['Flask', 'Django', 'FastAPI', 'Starlette', 'WSGI', 'ASGI', 'uvicorn', 'gunicorn'],
    category: 'backend',
    summary: 'Python libraries that map HTTP requests to Python functions, built on the WSGI (synchronous) or ASGI (asynchronous) server interfaces.',
    depths: {
      0: `Python web frameworks are ready-made kits for building websites and APIs in Python, so you do not have to handle every detail of web traffic yourself. It is like renting a fully equipped kitchen: the stoves and fridges are already there, and you focus on the recipes. Popular ones are Flask, Django and FastAPI.`,
      1: `They form the HTTP layer of Python services, including many ML and AI APIs. Recognise them by:

- **Flask**: \`from flask import Flask\`, \`@app.route("/x")\`, \`@app.get(...)\`.
- **Django**: \`manage.py\`, \`settings.py\`, \`urls.py\`, \`views.py\`, \`models.py\`, apps folders, \`INSTALLED_APPS\`.
- **FastAPI**: \`from fastapi import FastAPI\`, \`@app.get("/items/{item_id}")\`, Pydantic models, \`Depends(...)\`.
- **Servers**: \`gunicorn\`, \`uvicorn main:app\`, \`hypercorn\` in a Procfile, Dockerfile \`CMD\` or scripts; dependencies in \`requirements.txt\` or \`pyproject.toml\`.`,
      2: `Illustrative example: FastAPI.

\`\`\`python
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI()

class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    done: bool = False

TASKS: dict[int, dict] = {}

@app.post("/tasks", status_code=201)
def create_task(task: TaskIn) -> dict:          # body validated by Pydantic; invalid input -> 422
    task_id = len(TASKS) + 1
    TASKS[task_id] = {"id": task_id, **task.model_dump()}
    return TASKS[task_id]

@app.get("/tasks/{task_id}")
def get_task(task_id: int) -> dict:             # path parameter converted to int
    if task_id not in TASKS:
        raise HTTPException(status_code=404, detail="task not found")
    return TASKS[task_id]

# run with: uvicorn main:app --reload
\`\`\`

The Flask equivalent uses \`@app.post("/tasks")\` with \`request.get_json()\` and manual or library-based validation.`,
      3: `Python servers and frameworks meet at a standard interface:

- **WSGI** (PEP 3333): the server calls \`app(environ, start_response)\` synchronously for each request. Concurrency comes from multiple worker processes and threads (e.g. Gunicorn workers).
- **ASGI**: an asynchronous callable \`app(scope, receive, send)\` driven by an event loop (e.g. uvicorn). One process can hold many concurrent connections, plus WebSockets and lifespan events.

On top of that: **Flask** (WSGI; Werkzeug routing; request data via context-local proxies such as \`request\`), **Django** (URL resolver, middleware stack, view, ORM; can run under WSGI or ASGI), and **FastAPI** (Starlette ASGI toolkit plus Pydantic: it inspects function signatures and type hints to parse path, query and body parameters, resolve dependencies, validate, and generate an OpenAPI schema). In FastAPI, \`async def\` endpoints run on the event loop, while plain \`def\` endpoints are run in a thread pool.`,
      4: `- **HTTP** semantics and routing.
- **Interface contracts**: WSGI/ASGI decouple servers from frameworks, just as a plug standard decouples appliances from sockets.
- **Concurrency models**: processes, threads, and asyncio's cooperative event loop, where tasks only switch at \`await\`.
- **The GIL**: in standard CPython builds only one thread executes Python bytecode at a time, so CPU-bound parallelism needs processes or native code.
- **Decorators and type hints**: frameworks read them at runtime to register routes and drive validation.`,
      5: `- **Flask**: small and flexible; you choose the ORM, validation and structure. Fine for small services; large apps need discipline.
- **Django**: batteries included (ORM, migrations, admin, auth, forms) with strong conventions; heavier, and async support has been added incrementally, with parts of the stack still synchronous.
- **FastAPI**: type-driven validation and automatic OpenAPI docs, async-native; but a blocking call inside an \`async def\` endpoint (\`time.sleep\`, a synchronous HTTP client or DB driver) freezes the event loop for every request on that worker.
- **CPU-bound work** (ML inference, large data processing) blocks workers; use process pools, task queues, or a separate inference service.
- **Deployment sizing**: workers times threads times memory per process; heavy imports slow cold starts.
- **Debug mode**: development servers and debug pages are not for production; an exposed interactive debugger can allow remote code execution.
- **When not to use**: very latency-sensitive or CPU-heavy request paths where compiled runtimes perform better.`,
    },
    prerequisites: ['concept:http', 'concept:asynchronous-programming', 'concept:modules-and-imports'],
    related: ['concept:rest-api', 'concept:middleware', 'concept:input-validation', 'concept:orm', 'concept:dependency-injection'],
    alternatives: ['concept:express-framework'],
    misconceptions: [
      'async def makes code run in parallel: asyncio is cooperative; tasks only switch at await points, and CPU work still runs one at a time.',
      'FastAPI is faster than Flask for everything: async helps with many concurrent I/O waits; blocking or CPU-bound code gains nothing.',
      'The built-in development server is fine for production: use a production WSGI/ASGI server and disable debug mode.',
      'Django is only for server-rendered monoliths: it is widely used for APIs (for example with Django REST Framework).',
    ],
    tradeoffs: [
      'Batteries-included frameworks speed up standard apps but impose conventions; micro-frameworks are flexible but leave more decisions to you.',
      'Async servers handle many concurrent connections per process but require the whole call stack to be non-blocking.',
      'Automatic validation and docs from type hints reduce boilerplate but tie API contracts to Python models.',
    ],
    failureModes: [
      'A blocking call inside an async endpoint stalling all requests on the worker.',
      'Debug mode or the development server exposed in production.',
      'Thread-unsafe module-level state shared across threaded workers.',
      'N+1 database queries in ORM-backed views.',
      'Workers killed by timeouts during long CPU-bound requests.',
    ],
    references: [
      { title: 'FastAPI documentation', url: 'https://fastapi.tiangolo.com/', kind: 'official' },
      { title: 'FastAPI: Concurrency and async / await', url: 'https://fastapi.tiangolo.com/async/', kind: 'official' },
      { title: 'Flask documentation', url: 'https://flask.palletsprojects.com/', kind: 'official' },
      { title: 'Django documentation', url: 'https://docs.djangoproject.com/', kind: 'official' },
      { title: 'PEP 3333: Python Web Server Gateway Interface', url: 'https://peps.python.org/pep-3333/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:python-web-frameworks:1',
        prompt: 'Which set of files most strongly indicates a Django project?',
        options: ['package.json and server.js', 'main.go and go.mod', 'pom.xml and Application.java', 'manage.py, settings.py and urls.py'],
        answerIndex: 3,
        explanation: 'manage.py (the management command entry point), settings.py and urls.py are Django conventions. The other sets belong to Node, Go and Java projects.',
        depth: 1,
      },
      {
        id: 'check:python-web-frameworks:2',
        prompt: 'A FastAPI `async def` endpoint calls `time.sleep(2)` (or a synchronous HTTP client). Under load, what happens?',
        options: [
          'Only that request waits; other requests are unaffected',
          'The event loop is blocked, so other requests on that worker stall too',
          'FastAPI automatically moves the call to a thread',
          'Python raises an error because sleep is not allowed in async functions',
        ],
        answerIndex: 1,
        explanation: 'Inside async def, nothing yields until an await; a blocking call holds the single event-loop thread. FastAPI runs plain def endpoints in a thread pool, but it cannot rescue blocking calls inside async def. Use async libraries, asyncio.sleep, or a plain def endpoint.',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:configuration-and-environment',
    name: 'Configuration and environment variables',
    aliases: ['config', 'environment variables', 'env vars', '.env', 'dotenv', 'settings', 'twelve-factor config', 'feature flags'],
    category: 'backend',
    summary: 'Keeping deployment-specific settings outside the code and supplying them at startup, typically through environment variables or config files.',
    depths: {
      0: `Configuration is the set of settings a program reads when it starts (which database to use, which port to listen on) kept outside the code so the same program can run in different places. It is like a travel adapter: the device stays the same, only the plug changes per country. The "environment" is where it runs: your laptop, a test server or production.`,
      1: `Configuration controls behaviour per deployment without code changes. Recognise it by:

- \`process.env.X\`, \`os.environ["X"]\`, \`os.getenv("X")\`.
- \`.env\` and \`.env.example\` files, \`dotenv\`, \`pydantic-settings\` \`BaseSettings\`.
- A \`config.ts\`, \`settings.py\` or \`config/\` module, YAML/TOML config files, CLI flags.
- Deployment wiring: \`environment:\` in Compose files, Kubernetes ConfigMaps, CI variables, \`NODE_ENV\`, \`DEBUG\`.

A healthy codebase reads and validates all configuration in one place at startup.`,
      2: `Illustrative example:

\`\`\`ts
import { z } from 'zod';

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

// Parse once at startup; fail fast with a clear message if misconfigured
export const config = Env.parse(process.env);
\`\`\`

Python equivalent with pydantic-settings:

\`\`\`python
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    database_url: str
    port: int = 8000

settings = Settings()   # reads environment variables (optionally a .env file)
\`\`\`

Commit a \`.env.example\` documenting keys with placeholder values; keep the real \`.env\` out of version control.`,
      3: `Environment variables are key-value **strings** that the operating system gives a process when it is created. A child process receives a copy of its parent's environment; changes made inside a running process affect only that process and children it starts afterwards, never its parent or siblings.

- Everything is a string, so \`"false"\` is truthy in JavaScript; code must parse numbers and booleans explicitly.
- A typical precedence order (highest first): command-line flags, environment variables, environment-specific config files, defaults in code.
- dotenv-style loaders read a file and set variables that are not already defined (by default they do not override the real environment).
- Containers and orchestrators inject variables or mount files when the process starts, so changes usually require a restart.`,
      4: `- **Separation of concerns**: code is identical across deployments; only configuration differs.
- **The Twelve-Factor App** principle "store config in the environment": one build artifact promoted through environments.
- **Processes and their environment block**: inheritance from parent to child.
- **Parsing and validation**: configuration is untrusted, stringly-typed input like any other.
- **Immutable infrastructure**: changing configuration means rolling out new processes rather than editing live ones.`,
      5: `- **Exposure**: environment variables are easy but flat and visible to the whole process tree (child processes, crash dumps, debug endpoints that print the environment). For secrets, mounted files with tight permissions or a secret manager reduce exposure.
- **Fail fast vs defaults**: silently defaulting a missing \`DATABASE_URL\` to a local database can point production somewhere wrong; required values should stop startup.
- **Combinatorial knobs**: every option multiplies untested combinations; feature flags need owners and removal dates.
- **Config drift** between staging and production causes "worked in staging" incidents; keep non-secret config in version control and diff environments.
- **Dynamic reload** avoids restarts but creates windows where part of the fleet runs old values.
- **Frontend builds**: variables exposed to client bundles (e.g. \`VITE_*\`, \`NEXT_PUBLIC_*\`) become public; never put secrets there.
- **When not to use env vars**: large structured config (use files), secrets at scale (secret managers), per-tenant settings (a database).`,
    },
    prerequisites: ['concept:separation-of-concerns'],
    related: ['concept:secrets-management', 'concept:containers', 'concept:ci-cd', 'concept:dependency-injection', 'concept:cli-applications'],
    alternatives: [],
    misconceptions: [
      'Values in a .env file are secure because .env is gitignored: they are still plaintext on disk and are easily copied into images, logs or backups.',
      'process.env.DEBUG === true works: environment values are always strings (or undefined).',
      'Changing an environment variable updates the running application: values are read at startup; a restart is usually needed.',
      'NODE_ENV=production is only a label: many libraries change behaviour (caching, error detail, performance) based on it.',
    ],
    tradeoffs: [
      'Environment variables are universal and simple, but flat, stringly-typed and broadly visible.',
      'Failing fast on missing config prevents silent misbehaviour but makes local setup stricter.',
      'Runtime-reloadable config avoids restarts but introduces consistency windows across instances.',
    ],
    failureModes: [
      'A missing variable read lazily, crashing in production at first use instead of at startup.',
      'Boolean parsing bugs such as treating "false" as true.',
      'A .env file with real credentials committed to version control.',
      'Staging configured with production endpoints, mutating real data during tests.',
      'A secret exposed through a client-side build variable.',
    ],
    references: [
      { title: 'The Twelve-Factor App: Config', url: 'https://12factor.net/config', kind: 'reference' },
      { title: 'Node.js: process.env', url: 'https://nodejs.org/api/process.html#processenv', kind: 'official' },
      { title: 'Pydantic: Settings Management', url: 'https://docs.pydantic.dev/latest/concepts/pydantic_settings/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:configuration-and-environment:1',
        prompt: 'The code `if (process.env.FEATURE_X) enableX()` enables the feature even though the deployment sets FEATURE_X=false. Why?',
        options: [
          'Environment variables cannot be read on some operating systems',
          'Environment values are strings, and "false" is a non-empty, truthy string',
          'dotenv failed to load the file',
          'process.env is cached from the previous deployment',
        ],
        answerIndex: 1,
        explanation: 'process.env only holds strings. Any non-empty string is truthy in JavaScript, so the value must be parsed explicitly (e.g. compare with "true" or use a schema with boolean parsing).',
        depth: 2,
      },
      {
        id: 'check:configuration-and-environment:2',
        prompt: 'A running Node process executes `process.env.PORT = "4000"`. Which processes see the new value?',
        options: [
          'All processes on the machine',
          'The parent shell that started the process',
          'None; process.env is read-only',
          'Only this process and any child processes it starts afterwards',
        ],
        answerIndex: 3,
        explanation: 'Each process has its own copy of the environment, inherited at creation. Changing it affects only that copy and future children; parents and already-running processes are unaffected.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:logging-and-observability',
    name: 'Logging and observability',
    aliases: ['logging', 'structured logging', 'metrics', 'tracing', 'distributed tracing', 'OpenTelemetry', 'monitoring', 'correlation id'],
    category: 'backend',
    summary: 'Emitting logs, metrics and traces so operators can understand a running system\'s behaviour and diagnose problems from the outside.',
    depths: {
      0: `Logging is a program keeping a diary of what it does, and observability is being able to answer "what is going on inside?" from the outside, like a car dashboard with warning lights, a speedometer and a trip recorder. When something breaks at 3 a.m., these records are how you find out what happened.`,
      1: `These signals are used to debug failures, monitor health and audit actions. Recognise them by:

- **Logs**: \`console.log\`, \`logger.info(...)\` (pino, winston), Fastify's \`request.log\`, Python \`logging.getLogger(__name__)\`, structlog; \`LOG_LEVEL\` settings.
- **Metrics**: \`prom-client\`, a \`/metrics\` endpoint, StatsD clients, counters and histograms.
- **Traces**: \`@opentelemetry/*\` packages, \`opentelemetry-instrumentation\`, span creation, \`traceparent\` headers.
- **Error reporting and health**: Sentry initialisation, \`/health\` and \`/ready\` endpoints, request or correlation ids.`,
      2: `Three complementary signals: **logs** (discrete events with context), **metrics** (numeric aggregates over time: counters, gauges, histograms), **traces** (the causal timeline of one request across services, made of spans). Levels from least to most severe: DEBUG, INFO, WARNING, ERROR, CRITICAL.

Illustrative example: Python, structured logs.

\`\`\`python
import json, logging, time, uuid

logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger("orders")

def handle(order_id: str) -> None:
    request_id = str(uuid.uuid4())
    started = time.perf_counter()
    try:
        process(order_id)
        log.info(json.dumps({"event": "order.processed", "order_id": order_id,
                             "request_id": request_id,
                             "ms": round((time.perf_counter() - started) * 1000)}))
    except Exception:
        log.exception("order.failed request_id=%s", request_id)   # includes the stack trace
        raise
\`\`\``,
      3: `- **Logging pipeline**: a logger creates a record (timestamp, level, message, fields), filters it by level, and hands it to handlers/transports that format it (text or JSON) and write it to stdout, files or the network. High-throughput loggers buffer or offload writes because a synchronous write per line is expensive.
- **Tracing**: each request gets a trace id; each unit of work is a span with its own id, parent id, start/end times and attributes. Context crosses process boundaries in headers (the W3C Trace Context \`traceparent\` header carries the trace id and parent span id) and flows within a process through async-context storage (\`AsyncLocalStorage\` in Node, \`contextvars\` in Python).
- **Metrics**: aggregated in-process (counter increments, histogram buckets) and either scraped periodically (pull, as Prometheus does) or pushed (e.g. over OTLP).
- **Sampling** decides which traces are kept, either at the start of a request (head-based) or after seeing it complete (tail-based).`,
      4: `- **Observability** comes from control theory: how well internal state can be inferred from external outputs.
- **Error handling**: deciding what to log, where (at boundaries) and how to avoid logging the same error many times.
- **Time and clocks**: clock skew across machines breaks naive ordering of events.
- **Statistics**: averages hide tail latency; percentiles need histograms or sketches, and percentiles cannot be averaged across instances.
- **Structured data**: JSON fields are queryable; free text is not.`,
      5: `- **Volume vs cost**: verbose logs are expensive to ship, store and search. Use levels, sampling and high-value events.
- **Cardinality**: metric labels with unbounded values (user id, raw URL with ids) create one time series per value and can overwhelm the metrics backend.
- **Sampling trade-offs**: head-based sampling is cheap but drops rare failures; tail-based keeps interesting traces but needs buffering infrastructure.
- **Sensitive data**: logs leak tokens, passwords and personal data; redact at the source, control access and retention.
- **Log injection**: untrusted input containing newlines can forge log lines; structured logging and encoding mitigate it.
- **Performance and resilience**: synchronous logging in hot paths adds latency; a full disk or a slow log sink must not take the application down.
- **Alerting**: alert on user-visible symptoms (error rate, latency objectives) rather than every internal cause, or alerts become noise.`,
    },
    prerequisites: ['concept:error-handling'],
    related: ['concept:middleware', 'concept:configuration-and-environment', 'concept:container-orchestration', 'concept:retries-and-backoff', 'concept:secrets-management'],
    alternatives: [],
    misconceptions: [
      'More logs means more observability: unstructured, uncorrelated logs make diagnosis harder; the right signals and correlation ids matter more than volume.',
      'Average latency is a good health indicator: averages hide the slow tail that users actually notice; track percentiles.',
      'Logging an error is the same as handling it: the program still has to recover, retry or propagate the failure.',
      'Tracing requires editing every function: auto-instrumentation covers common libraries; manual spans are added for important business steps.',
    ],
    tradeoffs: [
      'Rich detail speeds diagnosis but raises cost and the risk of leaking sensitive data.',
      'Sampling controls cost but may discard exactly the rare event you need.',
      'Vendor-neutral instrumentation (OpenTelemetry) avoids lock-in but needs collector and backend setup.',
    ],
    failureModes: [
      'Secrets or personal data written to logs and shipped to third parties.',
      'Metric cardinality explosion from unbounded label values.',
      'Missing correlation ids, making cross-service debugging guesswork.',
      'Log storms during incidents filling disks or throttling pipelines.',
      'Exceptions swallowed and logged only at DEBUG level, hiding real failures.',
    ],
    references: [
      { title: 'OpenTelemetry documentation', url: 'https://opentelemetry.io/docs/', kind: 'official' },
      { title: 'W3C Trace Context', url: 'https://www.w3.org/TR/trace-context/', kind: 'official' },
      { title: 'Python logging module', url: 'https://docs.python.org/3/library/logging.html', kind: 'official' },
      { title: 'OWASP Logging Cheat Sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:logging-and-observability:1',
        prompt: 'Which practice most helps you follow one user\'s failed request across three services?',
        options: [
          'Propagate a trace or correlation id and include it in every log line and span',
          'Switch every service to DEBUG logging',
          'Restart all three services',
          'Add an average-latency dashboard',
        ],
        answerIndex: 0,
        explanation: 'A shared id ties together events from different processes. More verbose logs without correlation only add noise, and averages describe populations, not individual requests.',
        depth: 1,
      },
      {
        id: 'check:logging-and-observability:2',
        prompt: 'Why is adding `userId` as a metric label (e.g. http_requests_total{userId="..."}) usually a bad idea?',
        options: [
          'Metric systems cannot store string labels',
          'It is slower than writing a log line',
          'It creates one time series per user, an unbounded cardinality that bloats memory and storage',
          'Labels are forbidden on counters',
        ],
        answerIndex: 2,
        explanation: 'Each distinct label combination is a separate series. Per-user labels grow without bound and can overload the metrics backend. Keep per-user detail in logs or traces, and keep metric labels low-cardinality.',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:caching',
    name: 'Caching',
    aliases: ['cache', 'memoization', 'cache-aside', 'TTL', 'LRU', 'HTTP caching', 'Cache-Control', 'Redis cache', 'CDN'],
    category: 'backend',
    summary: 'Keeping copies of expensive-to-get results closer to where they are needed, trading freshness and memory for speed and reduced load.',
    depths: {
      0: `A cache keeps a copy of something you needed recently close at hand so you do not have to fetch it from far away next time, like keeping your most-used spices on the counter instead of in the basement. It makes things faster, but the copy can go out of date if the original changes.`,
      1: `Caches reduce latency and load for repeated reads at many layers: browser and CDN (HTTP caching), application (in-memory maps, LRU caches, Redis or Memcached), database (buffer pools) and code (memoisation such as \`useMemo\` or \`functools.lru_cache\`). Recognise them by:

- \`redis\`/\`ioredis\` clients with \`get\`/\`set\` and expiry options; \`lru-cache\`; \`@lru_cache\`.
- \`Cache-Control\`, \`ETag\` and \`Last-Modified\` headers.
- Key builders like \`'user:' + id\`, and invalidation code (\`del\`, \`delete\`) after writes.`,
      2: `Illustrative example: cache-aside with a TTL.

\`\`\`ts
const cache = new Map<string, { value: unknown; expires: number }>();
const TTL_MS = 30_000;

async function getProject(id: string) {
  const key = 'project:' + id;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;     // hit

  const value = await db.findProject(id);                     // miss: go to the source of truth
  cache.set(key, { value, expires: Date.now() + TTL_MS });
  return value;
}

async function renameProject(id: string, name: string) {
  await db.updateProject(id, { name });
  cache.delete('project:' + id);                              // invalidate after the write
}
declare const db: { findProject(id: string): Promise<unknown>; updateProject(id: string, p: object): Promise<void> };
\`\`\`

HTTP equivalents: \`Cache-Control: public, max-age=60\` for shared caching, \`private\` for per-user responses, and \`ETag\` with \`If-None-Match\` for cheap revalidation (\`304 Not Modified\`).`,
      3: `**Patterns**: cache-aside (the application checks the cache, loads on a miss and populates it), read-through (the cache loads from the source itself), write-through (writes go to cache and store synchronously), write-behind (writes go to cache and are flushed later, risking loss).

**Eviction** when full: LRU (a hash map plus a doubly linked list gives O(1) lookups and updates), LFU, FIFO or random. **Expiry** by TTL is typically checked lazily on access plus periodic sweeps.

**HTTP caching** (RFC 9111): a stored response is fresh for \`max-age\`; once stale, the cache revalidates with a conditional request (\`If-None-Match\`, \`If-Modified-Since\`) and receives \`304\` if nothing changed.

**Keys** must include every input that affects the value: user, locale, query parameters, and headers listed in \`Vary\`.`,
      4: `- **Locality of reference**: recently or frequently used data tends to be used again (temporal locality), and neighbouring data tends to be used together (spatial locality).
- **Memory hierarchy**: CPU caches, RAM, SSD, network; each level is larger and slower.
- **Hash tables** and **linked lists** underpin most in-memory caches.
- **Consistency models**: a cache trades strong consistency for bounded staleness.
- **Expected cost**: average latency is roughly hit_rate x hit_cost + (1 - hit_rate) x miss_cost, so benefits depend on the hit rate.`,
      5: `- **Invalidation is the hard part**: with delete-after-write, a concurrent reader can repopulate the old value between the database update and the delete. Use short TTLs, versioned keys or delayed second deletes, and make the acceptable staleness explicit.
- **Stampede (thundering herd)**: when a hot key expires, many requests hit the database at once. Coalesce concurrent misses (single-flight), refresh early, jitter TTLs, or serve stale-while-revalidate.
- **Negative caching** of empty results or errors protects the source but can pin a transient failure.
- **Local vs shared**: per-process caches are fastest but inconsistent across replicas and lost on restart; shared caches add a network hop and a dependency. Plan for the cache being unavailable.
- **Data leaks**: personalised responses in shared or CDN caches (missing \`private\` or user in the key) can be served to other users.
- **Memory**: unbounded caches are memory leaks; always bound size or lifetime.
- **When not to cache**: data that must be strongly consistent (balances, permissions), data with little reuse, or when an index or query fix removes the slowness.`,
    },
    prerequisites: ['concept:data-structures', 'concept:algorithmic-complexity'],
    related: ['concept:key-value-stores', 'concept:http', 'concept:database-indexes', 'concept:react-hooks', 'concept:rate-limiting'],
    alternatives: ['concept:database-indexes'],
    misconceptions: [
      'A cache is a database: caches may evict entries at any time; do not keep the only copy of important data there.',
      'Adding a cache always makes things faster: with a low hit rate it adds latency, memory use and complexity.',
      'A TTL guarantees fresh data: data can be stale for up to the full TTL after the source changes.',
      'Cache-Control: no-cache means "do not cache": it means "revalidate before reuse"; no-store means do not store.',
    ],
    tradeoffs: [
      'Lower latency and load versus stale data and invalidation complexity.',
      'In-process caches are fastest but inconsistent across instances; shared caches are consistent across instances but add network hops and a failure point.',
      'Longer TTLs raise hit rates but lengthen staleness windows.',
    ],
    failureModes: [
      'Stale reads shortly after writes because of invalidation races.',
      'Cache stampede overloading the database when a hot key expires.',
      'Per-user data leaked through a shared cache.',
      'Cache outage cascading into database overload.',
      'Unbounded cache growth exhausting memory.',
    ],
    references: [
      { title: 'MDN: HTTP caching', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching', kind: 'reference' },
      { title: 'RFC 9111: HTTP Caching', url: 'https://www.rfc-editor.org/rfc/rfc9111', kind: 'official' },
      { title: 'Redis documentation', url: 'https://redis.io/docs/latest/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:caching:1',
        prompt: 'What does the response header `Cache-Control: no-cache` instruct a browser to do?',
        options: [
          'Store the response, but revalidate it with the server before each reuse',
          'Never store the response anywhere',
          'Cache it for zero seconds and then delete it',
          'Cache it only in memory, never on disk',
        ],
        answerIndex: 0,
        explanation: 'no-cache allows storage but forbids reuse without revalidation (e.g. a conditional request answered with 304). no-store is the directive that forbids storing the response.',
        depth: 2,
      },
      {
        id: 'check:caching:2',
        prompt: 'A popular item\'s cache entry expires and hundreds of concurrent requests all query the database for it, overloading it. What is this, and what is a good mitigation?',
        options: [
          'A memory leak; restart the cache',
          'Write-behind data loss; switch to write-through',
          'Cache penetration; buy a bigger database',
          'A cache stampede; coalesce concurrent misses into one load (single-flight) and add TTL jitter or stale-while-revalidate',
        ],
        answerIndex: 3,
        explanation: 'Many simultaneous misses for the same hot key is a stampede. Letting one request rebuild the value while others wait (or serve slightly stale data) removes the burst; jitter prevents many keys expiring together.',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:cli-applications',
    name: 'Command-line applications',
    aliases: ['CLI', 'command-line interface', 'argv', 'argparse', 'click', 'typer', 'commander', 'yargs', 'exit codes', 'stdin/stdout/stderr'],
    category: 'backend',
    summary: 'Programs driven by command-line arguments and standard streams that report success or failure through exit codes.',
    depths: {
      0: `A command-line application is a program you run by typing its name and some options into a terminal, like giving a precise instruction to an assistant: "copy these files, and do it quietly". It reads what you typed, does the job, prints the results and reports whether it succeeded.`,
      1: `CLIs power developer tools, scripts, batch jobs, admin tasks and data pipelines. Recognise them by:

- A shebang (\`#!/usr/bin/env node\`, \`#!/usr/bin/env python3\`), a \`"bin"\` field in \`package.json\`, or \`[project.scripts]\` in \`pyproject.toml\`.
- \`if __name__ == "__main__":\`, \`__main__.py\`, \`cli.ts\`, \`bin/\` and \`scripts/\` folders.
- Argument parsers: \`argparse\`, \`click\`, \`typer\`, \`commander\`, \`yargs\`, \`util.parseArgs\` from \`node:util\`; raw \`process.argv\` or \`sys.argv\`.
- Explicit exits: \`process.exit(1)\`, \`sys.exit(1)\`.`,
      2: `Illustrative example: Python argparse.

\`\`\`python
import argparse, json, sys

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="tasks", description="Count tasks in a JSON file")
    parser.add_argument("path", help="JSON file containing a list of tasks")
    parser.add_argument("--only-open", action="store_true", help="ignore completed tasks")
    args = parser.parse_args(argv)

    try:
        with open(args.path, encoding="utf-8") as f:
            tasks = json.load(f)
    except (OSError, json.JSONDecodeError) as e:
        print(f"tasks: cannot read {args.path}: {e}", file=sys.stderr)  # diagnostics -> stderr
        return 1                                                        # non-zero = failure
    if args.only_open:
        tasks = [t for t in tasks if not t.get("done")]
    print(len(tasks))                                                   # results -> stdout
    return 0

if __name__ == "__main__":
    sys.exit(main())
\`\`\``,
      3: `- **Argument handling**: on POSIX systems the shell performs word splitting, quoting, variable expansion and glob expansion before the program starts, then passes an array of strings (argv). On Windows the program receives a single command-line string that its runtime splits.
- **Process setup**: the OS starts the process with argv, an environment, a working directory and three open file descriptors: stdin (0), stdout (1) and stderr (2).
- **Parsing**: flags, options with values, positional arguments, and \`--\` to end option parsing.
- **Exit status**: 0 means success; non-zero means failure (2 is a common convention for usage errors). Shells, scripts and CI read it.
- **Signals**: Ctrl+C sends SIGINT, whose default action terminates the process; handle it to clean up temporary files or locks.
- **Pipes**: one process's stdout feeds another's stdin; writing to a closed pipe raises SIGPIPE/EPIPE. Programs can detect whether output is a terminal (isatty) to decide on colours or progress bars.`,
      4: `- **Processes, file descriptors and streams**: the operating-system primitives every CLI uses.
- **The Unix philosophy**: small composable tools communicating through text streams.
- **Conventions**: POSIX utility argument syntax and long GNU-style options.
- **Error handling and modules**: mapping failures to exit codes and messages.`,
      5: `- **Machine vs human output**: offer a \`--json\` mode, and keep stdout for data only (logs and progress go to stderr) so pipes work.
- **Exit codes are an API**: never exit 0 after a failure; CI and scripts depend on it.
- **Interactivity**: prompts break automation. Provide flags or environment overrides and detect non-TTY stdin.
- **Command injection**: passing user-controlled strings through a shell (\`shell=True\`, \`exec\` with a command string) lets input become commands; pass argument arrays instead.
- **Portability**: paths, quoting, line endings and signals differ on Windows.
- **Startup time** matters for frequently invoked tools; heavy imports add up.
- **Compatibility**: flags are a public interface; deprecate before removing.
- **When not to build a CLI**: rich interactive workflows or non-technical users (a GUI or web app fits better), or long-running services (run as a managed daemon).`,
    },
    prerequisites: ['concept:modules-and-imports', 'concept:error-handling'],
    related: ['concept:nodejs-runtime', 'concept:configuration-and-environment', 'concept:package-management', 'concept:ci-cd'],
    alternatives: [],
    misconceptions: [
      'Printing an error message is enough to signal failure: scripts and CI only see the exit code, which must be non-zero.',
      'A program receives "*.txt" and expands it itself: on POSIX shells the shell expands globs before the program starts (Windows shells generally do not).',
      'stdout and stderr are the same thing: they are separate streams, redirected and piped independently.',
    ],
    tradeoffs: [
      'Text output is easy for humans to read but brittle for machines; JSON output is robust for scripts but less readable.',
      'Interactive prompts are friendly for people but break automation.',
      'Many flags give flexibility but enlarge the compatibility surface you must maintain.',
    ],
    failureModes: [
      'Exiting with status 0 on error, so CI pipelines pass despite failures.',
      'Logs mixed into stdout corrupting piped JSON output.',
      'Command injection through shell-interpolated arguments.',
      'Hanging in CI while waiting for input on stdin.',
      'Unhandled SIGINT leaving temporary files or lock files behind.',
    ],
    references: [
      { title: 'Python argparse', url: 'https://docs.python.org/3/library/argparse.html', kind: 'official' },
      { title: 'Node.js util.parseArgs', url: 'https://nodejs.org/api/util.html#utilparseargsconfig', kind: 'official' },
      { title: 'Command Line Interface Guidelines', url: 'https://clig.dev/', kind: 'reference' },
      { title: 'Click documentation', url: 'https://click.palletsprojects.com/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:cli-applications:1',
        prompt: 'A CI step runs your CLI, which prints "Error: file not found", yet the CI step is marked as passed. What is wrong?',
        options: [
          'CI ignores everything written to stderr',
          'The message must be written in uppercase',
          'CI requires JSON output to detect errors',
          'The CLI exits with status 0; it must exit with a non-zero status on failure',
        ],
        answerIndex: 3,
        explanation: 'CI decides pass/fail from the process exit status, not from message text. Printing an error while returning 0 reports success.',
        depth: 1,
      },
      {
        id: 'check:cli-applications:2',
        prompt: 'A tool prints progress messages and its JSON result to stdout, so `tool --json | jq .` fails to parse. What is the best fix?',
        options: [
          'Write progress messages to stderr and keep stdout for the JSON data only',
          'Add a sleep before printing the JSON',
          'Run the tool with shell=True',
          'Print the JSON twice',
        ],
        answerIndex: 0,
        explanation: 'Pipes connect stdout only. Diagnostics belong on stderr, which still appears in the terminal but does not pollute the data stream consumed by the next program.',
        depth: 3,
      },
    ],
    source: 'curated',
  },
];
