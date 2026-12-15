/**
 * Curated concepts: programming fundamentals (PLAN.md section 4, group "fundamentals").
 * General knowledge, labelled source 'curated'. Code samples are illustrative,
 * not taken from any analyzed project.
 */
import type { Concept } from '@codeatlas/shared';
import { md } from '../markdown.js';

const functionsAndCallStack: Concept = {
  id: 'concept:functions-and-call-stack',
  name: 'Functions and the call stack',
  aliases: ['call stack', 'functions', 'stack frame', 'stack trace', 'recursion', 'function call'],
  category: 'programming-fundamentals',
  summary:
    'A function is a named, reusable block of code with inputs and an output; the call stack is the runtime structure that tracks which functions are currently running and where each one must return.',
  depths: {
    0: md`
      Think of a function as a recipe card: "make the sauce" is written once and can be used in many dishes.
      When one recipe says "now make the sauce", you put the main recipe aside, follow the sauce card, then
      come back to exactly where you stopped. The call stack is the pile of recipe cards you have set aside,
      with the one you are working on right now on top.
    `,
    1: md`
      Almost every feature in an application is a **chain of function calls**: an HTTP route handler calls a
      service function, which calls a database helper, which returns a result back up the chain.
      When something fails, the error message usually comes with a **stack trace** — the list of functions
      that were active at that moment — which is the fastest way to see how the program got there.

      **How to spot it in a codebase**
      - JavaScript/TypeScript: \`function name(...)\`, arrow functions \`const f = (...) => ...\`, class methods.
      - Python: \`def name(...):\` and \`async def\`.
      - In a flow walkthrough, most steps are one function calling another.
      - Stack traces in logs or test output list frames from the innermost call outward.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~js
      function parseTask(body) {
        if (!body.title) throw new Error('title is required');
        return { title: body.title.trim(), done: false };
      }

      function createTask(body, repo) {
        const task = parseTask(body);   // call: a new frame is pushed
        return repo.insert(task);       // parseTask's frame is already gone
      }
      ~~~

      If \`parseTask\` throws, Node.js prints something like:

      ~~~text
      Error: title is required
          at parseTask (tasks.js:2:27)
          at createTask (tasks.js:7:16)
          at handler (routes.js:12:5)
      ~~~

      Read it top-down: the top frame is where the error was created, each following line is the caller
      of the line above. Practical habits: keep functions small enough to name precisely, return values
      instead of mutating arguments where you can, and remember that objects are passed by reference
      ("call by sharing") — a callee that mutates an object changes the caller's object too.
    `,
    3: md`
      Each call creates a **stack frame** (activation record) holding the arguments, local variables and
      the return address — where execution continues when the call finishes. Calling pushes a frame;
      returning pops it. Throwing an exception **unwinds** frames until a matching \`catch\`/\`except\`
      is found, running \`finally\` blocks on the way.

      Two important details in JavaScript and Python:
      - **Closures.** A function that references variables of an enclosing function keeps them alive in a
        heap-allocated environment (JS) or cell objects (Python), so they outlive the popped frame.
      - **Depth limits.** The stack has a bounded size. Unbounded recursion ends with
        \`RangeError: Maximum call stack size exceeded\` in V8 or \`RecursionError\` in CPython (whose default
        limit, see \`sys.getrecursionlimit()\`, is 1000 frames).

      Async functions complicate the picture: at an \`await\` the function's state is saved, its frame leaves
      the stack, and it is resumed later from the event loop. That is why async stack traces can look
      shorter than the logical chain of calls.
    `,
    4: md`
      The call stack is a **stack data structure** (last in, first out): the most recent call is always the
      first to return, which is exactly the nesting discipline of structured programming. Recursion maps onto
      mathematical induction — a base case plus a step that reduces the problem — and every recursive
      algorithm can be rewritten iteratively with an explicit stack.

      Related foundations: lexical scoping (which variables a function can see is decided by where it is
      written, not where it is called), the call graph (functions as nodes, calls as edges — what CodeAtlas
      draws at the symbol level), and tail calls (a call in tail position needs no new frame; ECMAScript 2015
      specifies proper tail calls but most engines, including V8, do not implement them, and CPython
      deliberately does not optimise tail calls).
    `,
    5: md`
      - **Granularity trade-off.** Many tiny functions improve naming and testability but scatter logic and
        make flows harder to follow; very long functions hide structure. Aim for functions that do one thing at
        one level of abstraction.
      - **Recursion vs iteration.** Recursion is clearer for tree-shaped data (ASTs, directory trees) but risks
        stack overflow on deep or adversarial inputs; convert to an explicit stack when depth is unbounded.
      - **Call overhead.** Negligible in JIT-compiled JavaScript (hot calls are often inlined) but measurable in
        CPython hot loops; vectorised or built-in functions avoid per-element calls.
      - **Observability.** Async boundaries, callbacks and \`setTimeout\` break the visible stack; V8's async stack
        traces recover \`await\` chains, but not callback-scheduled work. Structured logging with request ids
        complements stack traces.
      - **Purity.** Functions without side effects are easy to test, cache and parallelise; side effects should be
        pushed to the edges (I/O, persistence) where they can be controlled.
    `,
  },
  prerequisites: [],
  related: ['concept:data-structures', 'concept:error-handling', 'concept:asynchronous-programming', 'concept:modules-and-imports'],
  alternatives: [],
  misconceptions: [
    'Local variables always disappear when a function returns — not if a closure still references them.',
    'A stack trace is a history of everything that ran — it only shows the frames active at that moment.',
    'Passing an object to a function copies it — in JavaScript and Python the callee receives a reference to the same object.',
    'Recursion is always slower or worse than loops — it is often clearer; the real risk is unbounded depth.',
  ],
  tradeoffs: [
    'Small, well-named functions improve testability but add indirection when tracing a flow.',
    'Recursion expresses tree algorithms naturally but is limited by stack depth.',
    'Pure functions are easier to reason about; side effects are unavoidable at I/O boundaries.',
  ],
  failureModes: [
    'Stack overflow from unbounded or accidental infinite recursion.',
    'A callee mutating an argument object that the caller still relies on.',
    'Ignored return values (e.g. an error result or a promise that is never awaited).',
    'Very deep call chains that make debugging and stack traces hard to read.',
  ],
  references: [
    { title: 'MDN: Functions (JavaScript guide)', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Functions', kind: 'reference' },
    { title: 'MDN: Call stack (glossary)', url: 'https://developer.mozilla.org/en-US/docs/Glossary/Call_stack', kind: 'reference' },
    { title: 'Python tutorial: Defining functions', url: 'https://docs.python.org/3/tutorial/controlflow.html#defining-functions', kind: 'official' },
  ],
  checks: [
    {
      id: 'check:functions-and-call-stack:1',
      prompt: 'A Node.js error prints a stack trace with several "at ..." lines. What does the first "at" line usually tell you?',
      options: [
        'The function in which the error was created (the innermost active frame)',
        'The entry point of the program (e.g. index.js)',
        'The last function that returned successfully before the error',
        'The function that will handle (catch) the error',
      ],
      answerIndex: 0,
      explanation:
        'Stack traces list active frames from innermost to outermost. The first frame is where the Error object was created; each following line is the caller of the line above it.',
      depth: 1,
    },
    {
      id: 'check:functions-and-call-stack:2',
      prompt: 'Why can a JavaScript closure still read a local variable of its outer function after that outer function has returned?',
      options: [
        'Captured variables live in an environment object on the heap that the closure keeps referenced, so they survive the popped stack frame',
        'The engine keeps the outer function\'s stack frame on the stack until every closure is garbage-collected',
        'The variable is silently copied into a global variable when the outer function returns',
        'The outer function is re-executed each time the closure reads the variable',
      ],
      answerIndex: 0,
      explanation:
        'Frames are popped on return, but variables captured by a closure are stored in a heap-allocated environment record. As long as the closure is reachable, that environment stays alive.',
      depth: 3,
    },
  ],
  source: 'curated',
};

const modulesAndImports: Concept = {
  id: 'concept:modules-and-imports',
  name: 'Modules and imports',
  aliases: ['modules', 'imports', 'import', 'require', 'esm', 'commonjs', 'python packages', 'module resolution'],
  category: 'programming-fundamentals',
  summary:
    'Modules split a program into files with explicit public interfaces; imports declare which other modules or third-party packages a file depends on.',
  depths: {
    0: md`
      Imagine a big kitchen split into stations: bakery, grill, salads. Each station keeps its own tools and
      only hands out finished items. If the grill needs bread, it asks the bakery for "bread" by name.
      Modules are those stations, and an import is asking another station for something it offers.
    `,
    1: md`
      In an application, modules are usually files (or folders) and imports are the wires between them.
      The **import graph** is the skeleton of the architecture: it shows which parts depend on which, and
      CodeAtlas uses it to build component and dependency views.

      **How to spot it in a codebase**
      - JavaScript ES modules: \`import { x } from './db.js'\`, \`export function x\`.
      - CommonJS (older Node.js): \`const x = require('./db')\`, \`module.exports = ...\`.
      - Python: \`import os\`, \`from app.services import search\`, packages are folders.
      - Relative specifiers (\`./db\`) point inside the project; bare names (\`express\`, \`numpy\`) are packages
        declared in a manifest such as package.json or requirements.txt.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~js
      // math.js — an ES module with two named exports
      export const TAX = 0.2;
      export function withTax(price) { return price * (1 + TAX); }

      // cart.js
      import { withTax } from './math.js';
      export function total(items) {
        return items.reduce((sum, i) => sum + withTax(i.price), 0);
      }
      ~~~

      ~~~python
      # app/services/search.py
      from app.db import connect          # absolute import inside the package
      from .ranking import score          # relative import (same package)
      ~~~

      Practical points: named exports make dependencies explicit; a default export is one unnamed value per
      module; "side-effect imports" (\`import './polyfill.js'\`) run a module only for what it does on load.
      Keep each module focused, and avoid import cycles — they are a common source of \`undefined\` values
      and Python \`ImportError\`s.
    `,
    3: md`
      **Resolution and loading.** Node.js resolves relative paths against the importing file, and bare package
      names by walking up the directory tree looking in \`node_modules\`, honouring package.json \`exports\`
      and \`main\`. Python searches \`sys.path\` with finders and loaders; importing \`a.b\` executes
      \`a/__init__.py\` and then \`a/b.py\`.

      **Evaluated once, then cached.** Both runtimes cache modules (\`require.cache\`, the ES module map,
      Python's \`sys.modules\`), so a module's top-level code runs once per process and every importer shares
      the same instance — which is why module-level objects behave like singletons.

      **ESM vs CommonJS.** ES modules are linked statically before running (imports are hoisted and are
      *live bindings*; top-level \`await\` is allowed). CommonJS \`require\` is an ordinary synchronous function
      call returning the \`module.exports\` object at that moment.

      **Cycles.** When A imports B and B imports A, one of them sees the other *partially initialised*: in
      CommonJS an incomplete exports object, in ESM a binding that throws if accessed before initialisation,
      in Python an \`ImportError: cannot import name ... (most likely due to a circular import)\`.
    `,
    4: md`
      Modules implement **information hiding** (Parnas, 1972): each module hides a design decision behind an
      interface so that decision can change without rippling through the system. Good modular structure has
      high **cohesion** (things inside a module belong together) and low **coupling** (few, narrow
      dependencies between modules).

      The import relation forms a directed graph. Ideally it is acyclic (a DAG), which allows a topological
      evaluation order and clean layering; cycles indicate modules that cannot be understood or tested
      independently. Separation of concerns and layered architecture are built on top of this idea.
    `,
    5: md`
      - **Static analysability.** Literal ESM imports can be analysed and tree-shaken; dynamic \`import(expr)\`,
        computed \`require\` and \`importlib.import_module(name)\` cannot be resolved statically (CodeAtlas reports
        them as dynamic constructs).
      - **Interop.** Mixing ESM and CommonJS has edge cases (default export interop, \`__dirname\` absence in ESM,
        file extensions required in ESM specifiers under NodeNext resolution). Newer Node.js versions can
        \`require()\` synchronous ES modules, but older ones cannot.
      - **Import-time side effects** (connecting to a database at import) slow startup, complicate tests and create
        hidden ordering dependencies; prefer explicit initialisation.
      - **Barrel files** (\`index.ts\` re-exporting everything) simplify imports but can create cycles and defeat
        tree-shaking.
      - **Path aliases** (tsconfig \`paths\`, Python namespace tricks) shorten imports but need matching runtime or
        bundler configuration.
    `,
  },
  prerequisites: ['concept:functions-and-call-stack'],
  related: ['concept:separation-of-concerns', 'concept:package-management', 'concept:monorepos', 'concept:layered-architecture'],
  alternatives: [],
  misconceptions: [
    'Importing the same module from several files runs it several times — it is evaluated once and cached per process.',
    'ES modules and CommonJS are just different syntax — they differ in loading (static vs dynamic), timing and binding semantics.',
    'A Python directory is only importable if it has __init__.py — namespace packages (PEP 420) work without it.',
    'Relative imports are resolved against the current working directory — they are resolved against the importing file (JS) or package (Python).',
  ],
  tradeoffs: [
    'Fine-grained modules improve cohesion but increase the number of import edges to understand.',
    'Dynamic imports enable lazy loading and plugins but defeat static analysis and tree-shaking.',
    'Module-level singletons are convenient but make testing and configuration harder than explicit wiring.',
  ],
  failureModes: [
    'Circular imports producing undefined values or ImportError at startup.',
    'Import-time side effects (network or database connections) that break tests or slow startup.',
    'Resolving the wrong package version or file because of misconfigured paths or exports fields.',
    'Missing file extensions or wrong module type causing ESM/CommonJS loading errors.',
  ],
  references: [
    { title: 'MDN: JavaScript modules', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Modules', kind: 'reference' },
    { title: 'Node.js: ECMAScript modules', url: 'https://nodejs.org/api/esm.html', kind: 'official' },
    { title: 'Node.js: CommonJS modules', url: 'https://nodejs.org/api/modules.html', kind: 'official' },
    { title: 'Python: The import system', url: 'https://docs.python.org/3/reference/import.html', kind: 'official' },
  ],
  checks: [
    {
      id: 'check:modules-and-imports:1',
      prompt: 'Three files in the same Node.js process import ./config.js, whose top-level code logs "loaded". How many times is "loaded" printed?',
      options: ['Once', 'Three times', 'Four times (once more for the entry point)', 'It depends on import order and is unpredictable'],
      answerIndex: 0,
      explanation:
        'Modules are cached after their first evaluation. Later imports of the same resolved file receive the cached module instance, so top-level code runs once.',
      depth: 2,
    },
    {
      id: 'check:modules-and-imports:2',
      prompt: 'Python: a.py starts with `import b`; b.py starts with `from a import X`, where X is defined later in a.py. You run `python -c "import a"`. What happens?',
      options: [
        'ImportError: cannot import name X from partially initialized module a',
        'It works because Python resolves all names before running any module',
        'X is silently set to None in b',
        'Python detects the cycle and imports b first automatically, so it works',
      ],
      answerIndex: 0,
      explanation:
        'While a is still executing its first line it is registered in sys.modules but X does not exist yet. b then asks for a.X from this partially initialised module, which fails.',
      depth: 3,
    },
  ],
  source: 'curated',
};

const asynchronousProgramming: Concept = {
  id: 'concept:asynchronous-programming',
  name: 'Asynchronous programming',
  aliases: ['async', 'async/await', 'promises', 'futures', 'callbacks', 'asyncio', 'non-blocking io', 'concurrency'],
  category: 'programming-fundamentals',
  summary:
    'Writing code that starts slow operations (network, disk, timers) and continues with other work instead of blocking until they finish, using callbacks, promises/futures and async/await.',
  depths: {
    0: md`
      At a busy café you order, get a buzzer and sit down instead of standing at the counter. The barista
      keeps serving other people, and the buzzer tells you when your coffee is ready. Asynchronous code works
      the same way: it starts a slow task, gets a "buzzer" (a promise), and does something else meanwhile.
    `,
    1: md`
      Web servers spend most of their time **waiting** — for the database, for another API, for the disk.
      Asynchronous code lets one process handle many requests at once by not sitting idle during those waits.
      In the browser it keeps the page responsive while data loads.

      **How to spot it in a codebase**
      - \`async function\` / \`await\`, \`.then(...)\`, \`Promise.all\` in JavaScript.
      - \`async def\` / \`await\`, \`asyncio.gather\`, \`asyncio.run\` in Python.
      - Older Node.js style: callbacks with an error-first signature \`(err, data) => ...\`.
      - Flow steps that "hand off" work and continue later (CodeAtlas marks these as async).
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~js
      // Sequential: ~2 s if each call takes ~1 s
      const user = await getUser(id);
      const orders = await getOrders(id);

      // Concurrent: ~1 s — both requests are in flight together
      const [user2, orders2] = await Promise.all([getUser(id), getOrders(id)]);

      // Errors: a rejected promise throws at the await
      try {
        await saveOrder(order);
      } catch (err) {
        log.error('save failed', err);
      }
      ~~~

      ~~~python
      import asyncio

      async def main():
          user, orders = await asyncio.gather(get_user(1), get_orders(1))

      asyncio.run(main())
      ~~~

      Common bug: calling an async function **without** \`await\` returns a pending promise/coroutine; the work
      may not finish (or its error goes unhandled) before your code moves on.
    `,
    3: md`
      A **promise** (JS) or **future** (Python) is an object representing a result that is not available yet.
      It is a small state machine: *pending* → *fulfilled* or *rejected*. Callbacks registered with \`.then\`
      run later as **microtasks**.

      An \`async\` function is compiled into a resumable state machine (a coroutine). At each \`await\` of a
      pending promise it saves its local state, returns control to its caller (the stack unwinds), and is
      resumed by the event loop when the promise settles. Python coroutines work similarly: \`await\` yields to
      the asyncio event loop, which tracks tasks and resumes them when the awaited I/O is ready.

      Concurrency here is **cooperative and single-threaded**: tasks interleave only at \`await\` points.
      Waiting on I/O costs nothing, but CPU-heavy code between awaits blocks everything else.
    `,
    4: md`
      Two broad ways to handle many simultaneous operations:
      - **Preemptive threads**: the OS switches threads at any moment; needs locks for shared state.
      - **Cooperative scheduling** over non-blocking I/O: one thread, an event loop, and explicit yield points
        (\`await\`). The operating system notifies the loop when sockets are ready (epoll on Linux, kqueue on
        macOS/BSD, IOCP on Windows — the latter is completion-based).

      Async/await is syntax over **continuations**: the rest of the function after an \`await\` is packaged up and
      scheduled when the result arrives (continuation-passing style, made readable). Promises/futures come from
      1970s research on concurrent languages (futures, promises, eventual values). Understanding the scheduler
      itself is the subject of the **event loop** concept.
    `,
    5: md`
      - **Function colouring.** An async function can only be awaited from async code, so "async-ness" spreads up
        the call chain; plan boundaries (e.g. keep pure logic synchronous).
      - **Unbounded concurrency.** \`Promise.all(items.map(fetch))\` over 10 000 items can exhaust sockets or hit rate
        limits; bound it with a pool/semaphore (p-limit, \`asyncio.Semaphore\`).
      - **Cancellation and timeouts.** Promises are not cancellable by themselves; use \`AbortController\` or
        \`asyncio\` task cancellation and always set timeouts on network calls.
      - **Unhandled rejections.** Since Node.js 15 an unhandled promise rejection terminates the process by
        default; a forgotten \`await\` can therefore crash a server.
      - **Races without threads.** State read before an \`await\` may be stale after it (check-then-act bugs).
      - **CPU-bound work** belongs in worker threads/processes (\`worker_threads\`, \`multiprocessing\`,
        \`run_in_executor\`), not on the event loop.
    `,
  },
  prerequisites: ['concept:functions-and-call-stack'],
  related: ['concept:event-loop', 'concept:error-handling', 'concept:fetch-and-ajax', 'concept:queues-and-backpressure', 'concept:retries-and-backoff'],
  alternatives: [],
  misconceptions: [
    'async makes code run in parallel on another thread — it interleaves work on one thread unless you use workers.',
    'await blocks the whole program — it only suspends the current async function; other tasks keep running.',
    'A try/catch around a call catches its async errors even without await — the rejection happens later, outside the try block.',
    'Single-threaded code cannot have race conditions — interleaving at await points can still cause them.',
  ],
  tradeoffs: [
    'High I/O concurrency with little memory vs. complexity of async control flow and error handling.',
    'Sequential awaits are simpler to read; concurrent awaits (Promise.all/gather) are faster but need limits.',
    'Async code is poor at CPU-bound work, which blocks the event loop.',
  ],
  failureModes: [
    'Forgotten await: work silently not finished, or an unhandled rejection crashes the process.',
    'Event loop blocked by synchronous CPU work, making every request slow.',
    'Unbounded fan-out exhausting connections or tripping rate limits.',
    'Missing timeouts leaving requests hanging forever.',
  ],
  references: [
    { title: 'MDN: Using promises', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Using_promises', kind: 'reference' },
    { title: 'MDN: async function', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/async_function', kind: 'reference' },
    { title: 'Python: asyncio — Asynchronous I/O', url: 'https://docs.python.org/3/library/asyncio.html', kind: 'official' },
    { title: 'Python: Coroutines and tasks', url: 'https://docs.python.org/3/library/asyncio-task.html', kind: 'official' },
  ],
  checks: [
    {
      id: 'check:asynchronous-programming:1',
      prompt: 'getUser() and getOrders() are independent network calls that each take about 1 second. Which version finishes in about 1 second?',
      options: [
        'const [u, o] = await Promise.all([getUser(), getOrders()])',
        'const u = await getUser(); const o = await getOrders();',
        'for (const f of [getUser, getOrders]) { await f(); }',
        'None — JavaScript can only wait for one network call at a time',
      ],
      answerIndex: 0,
      explanation:
        'Promise.all starts both requests before waiting, so their waiting overlaps. Sequential awaits (including awaiting inside a loop) wait for the first call to finish before even starting the second, taking about 2 s.',
      depth: 2,
    },
    {
      id: 'check:asynchronous-programming:2',
      prompt: 'What happens when an async function reaches `await` on a promise that is still pending?',
      options: [
        'Its state is saved, it returns control to its caller (its frame leaves the stack), and it resumes later from a microtask once the promise settles',
        'The thread sleeps until the promise resolves, then continues',
        'A new operating-system thread is created to wait for the promise',
        'The function restarts from its first line when the promise resolves',
      ],
      answerIndex: 0,
      explanation:
        'An async function is a resumable state machine. Awaiting a pending promise suspends it without blocking the thread; the event loop resumes it when the promise is fulfilled or rejected.',
      depth: 3,
    },
  ],
  source: 'curated',
};

const eventLoop: Concept = {
  id: 'concept:event-loop',
  name: 'Event loop',
  aliases: ['event loop', 'microtasks', 'macrotasks', 'task queue', 'libuv', 'run to completion', 'process.nextTick'],
  category: 'programming-fundamentals',
  summary:
    'The scheduler at the heart of JavaScript runtimes and Python asyncio that repeatedly takes the next ready callback or task and runs it to completion on a single thread.',
  depths: {
    0: md`
      Picture a single waiter serving a whole restaurant. They take an order, pass it to the kitchen, and go
      serve another table instead of standing by the kitchen door. When a dish is ready they pick it up and
      deliver it. One person, many tables — as long as nobody keeps the waiter talking for ten minutes.
    `,
    1: md`
      In Node.js all JavaScript for all requests runs on **one thread** driven by the event loop. That makes
      I/O-heavy servers efficient, but it also means one slow synchronous loop (a big JSON parse, a heavy regex,
      a CPU-bound calculation) delays **every** other request. In the browser the same loop also handles
      rendering and user input, so long tasks freeze the page.

      **How to spot it in a codebase**
      - Scheduling primitives: \`setTimeout\`, \`setImmediate\`, \`process.nextTick\`, \`queueMicrotask\`.
      - Python: \`asyncio.run(...)\`, \`loop.run_until_complete\`, \`asyncio.get_running_loop()\`.
      - Symptoms in production: "event loop lag", slow responses under CPU load, browser "long task" warnings.
    `,
    2: md`
      **Illustrative example** (not from this project) — predict the output:

      ~~~js
      console.log('A');
      setTimeout(() => console.log('B'), 0);       // macrotask (timer)
      Promise.resolve().then(() => console.log('C')); // microtask
      console.log('D');
      // Output: A D C B
      ~~~

      Synchronous code runs to completion first (A, D). Then all queued **microtasks** run (C) before the loop
      moves on to the next **task** such as a timer (B).

      ~~~python
      import asyncio, time

      async def bad():
          time.sleep(1)           # blocks the whole event loop for 1 s
      async def good():
          await asyncio.sleep(1)  # yields; other tasks keep running
      ~~~
    `,
    3: md`
      **Browsers (HTML standard):** the loop takes one task from a task queue, runs it to completion, then drains
      the **microtask queue** (promise reactions, \`queueMicrotask\`), then may render, then repeats.

      **Node.js (libuv):** each iteration walks through phases — *timers* (\`setTimeout\`/\`setInterval\`),
      *pending callbacks*, *idle/prepare*, *poll* (wait for and run I/O callbacks), *check* (\`setImmediate\`),
      *close callbacks*. Between callbacks Node drains the \`process.nextTick\` queue first and then promise
      microtasks. File-system operations, \`dns.lookup\`, some crypto and zlib run on libuv's **thread pool**
      (4 threads by default, \`UV_THREADPOOL_SIZE\`); network sockets use OS readiness notifications instead.

      **Python asyncio:** the loop keeps a queue of ready callbacks and a selector for I/O. Each iteration computes
      how long it may sleep (next timer), waits on the selector, then runs ready callbacks; a \`Task\` advances its
      coroutine one step per callback until the next \`await\`.
    `,
    4: md`
      The event loop is an implementation of the **reactor pattern**: demultiplex I/O readiness events with
      \`select\`/\`poll\`/\`epoll\`/\`kqueue\` and dispatch them to handlers. (Windows IOCP follows the related
      **proactor** pattern, where the OS reports completed operations.) Handlers follow **run-to-completion**
      semantics: nothing else runs on that thread until the handler returns, which removes data races on shared
      memory but makes scheduling **cooperative**.

      Queueing theory explains the latency cliff: as loop utilisation approaches 100%, waiting time for each
      callback grows sharply, so tail latency explodes well before the CPU looks "full". Prerequisites:
      asynchronous programming and the call stack.
    `,
    5: md`
      - **Offload CPU work**: \`worker_threads\`, child processes, a job queue, or \`loop.run_in_executor\` in Python.
      - **Microtask starvation**: recursive \`process.nextTick\` or endless promise chains run before I/O and can
        starve the loop even though nothing "blocks".
      - **Ordering subtleties**: in Node's main module the order of \`setTimeout(fn, 0)\` vs \`setImmediate(fn)\` is
        not deterministic; inside an I/O callback \`setImmediate\` always fires first.
      - **Thread-pool saturation**: many concurrent \`fs\` or \`crypto.pbkdf2\` calls queue behind 4 libuv threads;
        raise \`UV_THREADPOOL_SIZE\` or limit concurrency.
      - **Measure it**: \`perf_hooks.monitorEventLoopDelay()\` and \`performance.eventLoopUtilization()\` in Node;
        asyncio debug mode logs callbacks slower than 100 ms by default.
      - **Alternatives**: thread-per-request servers (simpler blocking code, more memory), uvloop as a faster
        asyncio loop, or runtimes with preemptive green threads.
    `,
  },
  prerequisites: ['concept:asynchronous-programming', 'concept:functions-and-call-stack'],
  related: ['concept:nodejs-runtime', 'concept:queues-and-backpressure', 'concept:dom-and-events'],
  alternatives: [],
  misconceptions: [
    'setTimeout(fn, 0) runs fn immediately — it runs after the current task and all pending microtasks, possibly later.',
    'Node.js is completely single-threaded — JavaScript runs on one thread, but libuv uses a thread pool and the OS handles socket I/O.',
    'Promise callbacks are scheduled like timers — they are microtasks and run before the next timer or I/O callback.',
    'time.sleep() inside an async def is fine because the function is async — it blocks the entire asyncio loop.',
  ],
  tradeoffs: [
    'One thread with an event loop handles many concurrent I/O operations cheaply, but any CPU-heavy callback delays all others.',
    'Run-to-completion removes most locking, at the cost of cooperative (not preemptive) fairness.',
  ],
  failureModes: [
    'Event loop blocked by synchronous CPU work (large JSON, crypto, regex backtracking), causing latency spikes for all users.',
    'Microtask/nextTick starvation preventing I/O callbacks from running.',
    'libuv thread-pool saturation making file-system or DNS operations slow.',
    'Blocking calls (time.sleep, synchronous HTTP clients) inside asyncio coroutines.',
  ],
  references: [
    { title: 'Node.js: The event loop, timers, and process.nextTick()', url: 'https://nodejs.org/en/learn/asynchronous-work/event-loop-timers-and-nexttick', kind: 'official' },
    { title: 'Node.js: Don\'t block the event loop', url: 'https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop', kind: 'official' },
    { title: 'MDN: Using microtasks in JavaScript', url: 'https://developer.mozilla.org/en-US/docs/Web/API/HTML_DOM_API/Microtask_guide', kind: 'reference' },
    { title: 'Python: asyncio event loop', url: 'https://docs.python.org/3/library/asyncio-eventloop.html', kind: 'official' },
  ],
  checks: [
    {
      id: 'check:event-loop:1',
      prompt: "What does this print? console.log('A'); setTimeout(() => console.log('B'), 0); Promise.resolve().then(() => console.log('C')); console.log('D');",
      options: ['A D C B', 'A B C D', 'A C D B', 'A D B C'],
      answerIndex: 0,
      explanation:
        'Synchronous code runs first (A, D). After the current task, the microtask queue is drained (C, a promise reaction). Only then does the loop run the timer task (B).',
      depth: 2,
    },
    {
      id: 'check:event-loop:2',
      prompt: 'A Node.js server recursively schedules process.nextTick callbacks forever. Nothing is "blocking" in the usual sense, yet requests stop being served. Why?',
      options: [
        'The nextTick queue is drained completely before the loop continues, so the loop never reaches the poll phase to run I/O callbacks',
        'process.nextTick runs callbacks on the libuv thread pool, which becomes full',
        'nextTick callbacks are timers, and too many timers slow down the timers phase',
        'Node.js limits a process to 1000 nextTick callbacks and then pauses the server',
      ],
      answerIndex: 0,
      explanation:
        'Node processes the nextTick queue (and then promise microtasks) until it is empty before moving on. A queue that refills itself forever starves the I/O phases.',
      depth: 3,
    },
  ],
  source: 'curated',
};

const errorHandling: Concept = {
  id: 'concept:error-handling',
  name: 'Error handling',
  aliases: ['exceptions', 'try/catch', 'try/except', 'throw', 'raise', 'error middleware', 'exception handling'],
  category: 'programming-fundamentals',
  summary:
    'Detecting, signalling, propagating and recovering from failures — via exceptions (throw/raise with try/catch/except), error values, rejected promises and centralised error handlers.',
  depths: {
    0: md`
      A recipe might say: "If the milk smells sour, stop and tell the head chef." Instead of carrying on and
      serving a bad dish, the cook reports the problem to someone who can decide what to do — use other milk,
      change the menu, or apologise to the guest. Error handling is that "stop and report" plan in code.
    `,
    1: md`
      In applications, error handling decides what the user sees when something goes wrong: a clear
      "title is required" (400) for bad input, "not found" (404) for a missing record, and a generic
      500 response — plus a log entry for the developers — for unexpected failures. It also decides whether to
      retry, roll back a transaction or give up.

      **How to spot it in a codebase**
      - \`try { ... } catch (err) { ... }\`, \`throw new Error(...)\`, \`.catch(...)\` on promises (JS).
      - \`try: ... except SomeError as e: ...\`, \`raise\`, \`finally\` (Python).
      - Express error middleware with four parameters \`(err, req, res, next)\`; FastAPI exception handlers.
      - Custom error classes such as \`ValidationError\` or \`NotFoundError\`.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~js
      class NotFoundError extends Error {}

      app.get('/api/tasks/:id', async (req, res, next) => {
        try {
          const task = await repo.find(req.params.id);
          if (!task) throw new NotFoundError('task not found');
          res.json(task);
        } catch (err) {
          next(err); // hand over to the central error handler
        }
      });

      // Central error handler: recognised by its 4 parameters
      app.use((err, req, res, next) => {
        if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
        console.error(err);                       // log details for developers
        res.status(500).json({ error: 'Internal error' }); // no internals to users
      });
      ~~~

      ~~~python
      try:
          rows = db.execute(query, params)
      except sqlite3.OperationalError as exc:
          raise StorageError("query failed") from exc   # keep the cause
      finally:
          db.close()                                      # always runs
      ~~~
    `,
    3: md`
      Throwing creates an exception object and **unwinds the call stack** frame by frame until a matching
      handler is found; \`finally\` blocks (and Python context managers' \`__exit__\`) run during unwinding.
      In JavaScript the stack trace is captured when the \`Error\` object is constructed; in Python the
      traceback is built as the exception propagates.

      If nothing catches it, a process-level handler takes over: Node.js prints the error and exits
      (\`uncaughtException\`), browsers report to \`window.onerror\`, Python calls \`sys.excepthook\`.

      Asynchronous errors travel differently: a rejected promise propagates to whoever \`await\`s it; a rejection
      nobody handles triggers \`unhandledRejection\` (fatal by default since Node.js 15). Both languages support
      **chaining**: Python \`raise New(...) from exc\` sets \`__cause__\`; JavaScript \`new Error(msg, { cause })\`
      (ES2022).
    `,
    4: md`
      Two families of designs:
      - **Exceptions**: errors propagate implicitly up the stack; the happy path stays clean, but every call is
        a potential exit point.
      - **Errors as values**: functions return a result-or-error (Go's \`(value, err)\`, Rust's \`Result<T, E>\`);
        handling is explicit and visible in types, but more verbose.

      A useful taxonomy distinguishes **operational errors** (expected conditions such as invalid input, a timeout
      or a full disk — handle them) from **programmer errors** (bugs such as reading a property of undefined —
      fix them, and usually let the process fail fast and restart in a clean state). Total vs partial functions,
      checked vs unchecked exceptions (Java) and the fail-fast principle are the formal background.
    `,
    5: md`
      - **Where to catch**: handle errors where you can do something useful (retry, fallback, translate to an HTTP
        status); otherwise let them propagate to a boundary handler. Catch-all blocks deep in the code hide bugs.
      - **Log once** with context (request id, inputs summary) at the boundary; logging at every level creates noise.
      - **Do not leak internals**: stack traces and SQL errors in responses help attackers; return generic messages
        and keep details in logs.
      - **Retry only transient, idempotent operations** (with backoff); retrying a non-idempotent write can duplicate it.
      - **Python specifics**: a bare \`except:\` also catches \`KeyboardInterrupt\` and \`SystemExit\`; prefer
        \`except Exception\`. **Express specifics**: Express 4 does not route rejected promises from async handlers
        to error middleware automatically (call \`next(err)\`); Express 5 does.
      - **Unknown state**: after an unexpected exception mid-update, a crash-and-restart under a supervisor is often
        safer than continuing with possibly corrupted in-memory state.
    `,
  },
  prerequisites: ['concept:functions-and-call-stack'],
  related: ['concept:asynchronous-programming', 'concept:middleware', 'concept:logging-and-observability', 'concept:retries-and-backoff', 'concept:input-validation'],
  alternatives: [],
  misconceptions: [
    'A try/catch around code also catches errors from callbacks or un-awaited promises started inside it — those fail later, outside the try block.',
    'Catching every exception makes a program more robust — it usually hides bugs and leaves state inconsistent.',
    'finally only runs when no error occurred — it runs on success, on error and even on return.',
    'Sending the exception message and stack trace to the client is helpful debugging — it leaks internals and can aid attackers.',
  ],
  tradeoffs: [
    'Exceptions keep the happy path readable but make control flow implicit; error values are explicit but verbose.',
    'Central error handlers give consistent responses but can lose local context unless errors carry it.',
    'Failing fast exposes bugs early; recovering keeps availability but risks running with corrupted state.',
  ],
  failureModes: [
    'Swallowed exceptions (empty catch blocks) that hide failures.',
    'Unhandled promise rejections crashing a Node.js process.',
    'Error responses that leak stack traces, SQL or file paths.',
    'Missing cleanup (open connections, locks) because finally/context managers were not used.',
  ],
  references: [
    { title: 'MDN: Control flow and error handling', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Control_flow_and_error_handling', kind: 'reference' },
    { title: 'Python tutorial: Errors and exceptions', url: 'https://docs.python.org/3/tutorial/errors.html', kind: 'official' },
    { title: 'Express: Error handling', url: 'https://expressjs.com/en/guide/error-handling.html', kind: 'official' },
    { title: 'Node.js: Errors', url: 'https://nodejs.org/api/errors.html', kind: 'official' },
  ],
  checks: [
    {
      id: 'check:error-handling:1',
      prompt: 'An Express app registers app.use((err, req, res, next) => { ... }) after its routes. What is this function for?',
      options: [
        'It is the central error handler: errors passed to next(err) (or thrown synchronously in handlers) end up here to be turned into a response',
        'It runs before every route to validate the request body',
        'It only handles 404 Not Found responses for unknown URLs',
        'It is ignored because Express middleware may only take three parameters',
      ],
      answerIndex: 0,
      explanation:
        'Express recognises error-handling middleware by its four-parameter signature. It receives errors forwarded with next(err) or thrown synchronously in route handlers, and typically maps them to status codes.',
      depth: 1,
    },
    {
      id: 'check:error-handling:2',
      prompt: 'In Python, the body of f() is `try: return 1` followed by `finally: print("x")`. What happens when f() is called?',
      options: ['"x" is printed, then f returns 1', 'f returns 1 and "x" is never printed', '"x" is printed and f returns None', 'SyntaxError: return is not allowed inside try with finally'],
      answerIndex: 0,
      explanation:
        'finally always runs when leaving the try block, including via return. The return value 1 is kept unless the finally block itself returns or raises.',
      depth: 3,
    },
  ],
  source: 'curated',
};

const classesAndObjects: Concept = {
  id: 'concept:classes-and-objects',
  name: 'Classes and objects',
  aliases: ['oop', 'object-oriented programming', 'classes', 'objects', 'inheritance', 'prototype', 'methods', 'self', 'this'],
  category: 'programming-fundamentals',
  summary:
    'Objects bundle data (state) with the functions that operate on it (methods); classes are templates for creating objects that share behaviour.',
  depths: {
    0: md`
      A cookie cutter is a class; each cookie is an object. All cookies share the same shape, but each can have
      its own icing and sprinkles. You describe the shape once and stamp out as many cookies as you need.
    `,
    1: md`
      Applications use classes for things with both data and behaviour: a \`TaskService\` holding its repository,
      a \`User\` model, an API client keeping its base URL and credentials, custom \`Error\` types. Many modern
      JavaScript and Python codebases mix classes with plain functions and modules — both are normal.

      **How to spot it in a codebase**
      - \`class TaskService { constructor(repo) { this.repo = repo } }\` and \`new TaskService(repo)\` (JS/TS).
      - \`class TaskService:\` with \`def __init__(self, repo):\` and \`self.repo\` (Python).
      - \`extends\` / \`class Child(Parent)\` for inheritance; \`@dataclass\` for data holders.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~ts
      class Counter {
        #count = 0;                      // private field (truly private in JS)
        constructor(private readonly step = 1) {}
        increment(): number {
          this.#count += this.step;
          return this.#count;
        }
      }
      const c = new Counter(2);
      c.increment(); // 2
      ~~~

      ~~~python
      from dataclasses import dataclass

      @dataclass
      class Task:
          title: str
          done: bool = False

          def complete(self) -> None:
              self.done = True
      ~~~

      Prefer **composition** (an object holding collaborators) over deep **inheritance** chains: a
      \`TaskService\` that *has* a repository is easier to test and change than one that *is* a subclass of a
      database class.
    `,
    3: md`
      **JavaScript** classes are syntax over **prototypes**. Methods live once on \`ClassName.prototype\`; each
      instance links to it through its internal \`[[Prototype]]\`. Property lookup checks the instance, then walks
      the prototype chain. \`this\` is decided **by how a function is called**: \`obj.method()\` sets \`this\` to
      \`obj\`, but a detached \`const m = obj.method; m()\` leaves it \`undefined\` (class bodies are strict mode).
      Arrow functions and \`.bind\` fix \`this\`. \`#private\` fields are enforced by the engine.

      **Python** classes are objects too. Attribute lookup goes through the instance's \`__dict__\`, then the class
      and its bases in **MRO** order (C3 linearisation), with data descriptors (like \`property\`) taking precedence.
      Functions defined in a class become bound methods via the descriptor protocol, which is how \`self\` gets
      passed. \`@dataclass\` generates \`__init__\`, \`__repr__\` and \`__eq__\` from annotated fields.
    `,
    4: md`
      Core object-oriented ideas: **encapsulation** (hide state behind methods), **abstraction** (depend on what an
      object does, not how), **polymorphism** (one call, many implementations chosen at runtime — dynamic dispatch)
      and **inheritance** (reuse by subclassing). The **Liskov substitution principle** says a subtype must be usable
      wherever its base type is expected without surprising callers.

      Objects and closures are two encodings of the same idea — state plus behaviour — which is why JavaScript code
      often uses factory functions returning objects instead of classes. Design principles such as SOLID and
      "composition over inheritance" (Gang of Four, 1994) come from experience with large class hierarchies.
    `,
    5: md`
      - **Inheritance depth**: deep hierarchies create the fragile base class problem; favour composition and
        small interfaces.
      - **Shared mutable state**: objects passed around and mutated in place cause action-at-a-distance bugs;
        consider immutable data and explicit updates.
      - **Serialisation**: \`JSON.stringify\` drops prototypes and methods; data crossing process boundaries should be
        plain objects (DTOs), rehydrated deliberately.
      - **Performance**: V8 optimises objects with stable "shapes" (hidden classes) — adding properties in varying
        order de-optimises; Python \`__slots__\` cuts per-instance memory for many small objects.
      - **Classes vs functions**: in JavaScript/Python, modules plus functions are often simpler than single-method
        classes; use classes where state and invariants genuinely belong together.
    `,
  },
  prerequisites: ['concept:functions-and-call-stack'],
  related: ['concept:type-systems', 'concept:dependency-injection', 'concept:repository-pattern', 'concept:data-structures'],
  alternatives: [],
  misconceptions: [
    'JavaScript classes work like Java classes — they are built on prototypes and `this` depends on how a method is called.',
    'A leading underscore makes a Python attribute private — it is only a convention; double underscores merely mangle the name.',
    'Inheritance is the main way to reuse code — composition is usually more flexible.',
    'All code should live in classes to be "object-oriented" — plain functions and modules are idiomatic in JS and Python.',
  ],
  tradeoffs: [
    'Encapsulation protects invariants but can hide where state changes happen.',
    'Inheritance gives quick reuse but tight coupling; composition is more flexible but more wiring.',
    'Rich objects keep behaviour near data; plain data objects are easier to serialise and share.',
  ],
  failureModes: [
    'Losing `this` when passing a method as a callback (TypeError or wrong object).',
    'Fragile base classes where a parent change breaks subclasses.',
    'Shared mutable instances modified unexpectedly by distant code.',
    'Class instances sent through JSON losing their methods and types.',
  ],
  references: [
    { title: 'MDN: Classes', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Classes', kind: 'reference' },
    { title: 'MDN: Inheritance and the prototype chain', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Inheritance_and_the_prototype_chain', kind: 'reference' },
    { title: 'Python tutorial: Classes', url: 'https://docs.python.org/3/tutorial/classes.html', kind: 'official' },
    { title: 'Python: dataclasses', url: 'https://docs.python.org/3/library/dataclasses.html', kind: 'official' },
  ],
  checks: [
    {
      id: 'check:classes-and-objects:1',
      prompt: 'In a JavaScript class, `counter.increment()` works, but `const inc = counter.increment; inc();` throws "Cannot read properties of undefined". Why?',
      options: [
        '`this` is set by how a function is called; calling the detached function leaves `this` undefined in strict-mode class code',
        'Methods can only be called through the `new` operator',
        'Assigning a method to a variable creates a copy without access to private fields',
        'JavaScript garbage-collected the counter object after the assignment',
      ],
      answerIndex: 0,
      explanation:
        'Class bodies run in strict mode and `this` is bound at call time. `counter.increment()` passes counter as `this`; a plain `inc()` call passes undefined. Use an arrow function or `counter.increment.bind(counter)`.',
      depth: 2,
    },
    {
      id: 'check:classes-and-objects:2',
      prompt: 'Where is a method declared in a JavaScript `class` body stored?',
      options: [
        'Once, on the class\'s prototype object, shared by all instances through the prototype chain',
        'Copied onto every instance when `new` runs',
        'In a hidden global method table keyed by class name',
        'Only on the constructor function, as a static property',
      ],
      answerIndex: 0,
      explanation:
        'Class methods are defined on ClassName.prototype. Instances find them by walking the prototype chain, so there is one shared function rather than one copy per object.',
      depth: 3,
    },
  ],
  source: 'curated',
};

const typeSystems: Concept = {
  id: 'concept:type-systems',
  name: 'Type systems',
  aliases: ['types', 'static typing', 'dynamic typing', 'type checking', 'type hints', 'typescript types', 'generics', 'type annotations'],
  category: 'programming-fundamentals',
  summary:
    'Rules that classify values into types and check how they may be combined — statically before running (TypeScript, mypy) or dynamically at runtime (plain JavaScript and Python).',
  depths: {
    0: md`
      A shape-sorter toy only lets the square block through the square hole. A type checker is like checking the
      shapes before you even try: it tells you "this is a circle, it will not fit the square hole" while you are
      still writing the code, instead of when the program is already running.
    `,
    1: md`
      Types describe the shape of data moving through an application — a \`Task\` has a string \`title\` and a
      boolean \`done\`. In TypeScript projects, shared type definitions keep the frontend and backend in agreement;
      in Python, type hints document intent and let tools such as mypy or Pyright catch mistakes.

      **How to spot it in a codebase**
      - TypeScript: \`interface Task { ... }\`, \`type Status = 'open' | 'done'\`, annotations \`(id: string): Task\`,
        generics \`Array<Task>\`, a \`tsconfig.json\`.
      - Python: \`def get(id: int) -> Task:\`, \`from typing import ...\`, \`mypy.ini\` / \`[tool.mypy]\`.
      - Runtime schema libraries (zod, pydantic) that bridge types and real input validation.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~ts
      type Status = 'open' | 'done';
      interface Task { id: number; title: string; status: Status }

      function label(t: Task): string {
        if (t.status === 'done') return \`✓ \${t.title}\`;   // narrowing on a union
        return t.title;
      }

      label({ id: 1, title: 'Ship', status: 'closed' });
      //                                   ^ error: '"closed"' is not assignable to 'Status'
      ~~~

      ~~~python
      def total(prices: list[float]) -> float:
          return sum(prices)

      total(["1.5"])  # runs until sum() fails; mypy reports the bad argument before running
      ~~~

      Important: TypeScript types are **erased** when compiled and Python hints are **not enforced** at runtime.
      Data from outside (HTTP bodies, files, environment variables) must still be validated at runtime.
    `,
    3: md`
      **TypeScript** checks code with **structural typing**: a value is compatible with a type if it has the required
      members, regardless of its declared name. It **infers** types locally (\`let n = 1\` is a \`number\`; \`const n = 1\` gets the literal type \`1\`), **narrows**
      unions through control flow (\`typeof\`, \`in\`, equality checks on discriminant fields), and then **erases** all
      types — the emitted JavaScript contains none of them. \`any\` turns checking off; \`unknown\` forces a check
      before use.

      **Python** makes annotations available at runtime (e.g. through \`__annotations__\`; since Python 3.14 they are
      evaluated lazily) but the interpreter does not enforce them when running code.
      Static checkers analyse the source; at runtime every object still carries its concrete type, so Python is
      **dynamically but strongly typed**: \`"1" + 1\` raises \`TypeError\`, whereas JavaScript coerces it to \`"11"\`.
    `,
    4: md`
      Dimensions of type systems:
      - **Static vs dynamic** — when checking happens (compile time vs runtime).
      - **Nominal vs structural** — compatibility by declared name (Java, C#) vs by shape (TypeScript, Go interfaces,
        Python \`Protocol\`).
      - **Soundness** — a sound system never accepts a program that can violate its types at runtime. TypeScript is
        intentionally unsound in places (\`any\`, method parameter bivariance, unchecked index access by default) to
        stay practical.
      - **Inference** — from local inference (TypeScript) to whole-program Hindley–Milner inference (ML, Haskell).
      - **Polymorphism** — generics (parametric), subtyping and variance (covariant/contravariant positions).

      Union and intersection types and discriminated unions correspond to algebraic data types; the Curry–Howard
      correspondence connects types to logical propositions.
    `,
    5: md`
      - **Erasure gap**: types protect code you control, not data crossing boundaries; generate types from runtime
        schemas (zod \`z.infer\`, pydantic models, OpenAPI) to avoid drift between "what we check" and "what we
        assume".
      - **Gradual typing**: \`any\`/untyped modules leak unchecked values into typed code; strict compiler options
        (\`strict\`, \`noUncheckedIndexedAccess\`) close many holes at the cost of more annotations.
      - **Complexity budget**: advanced type-level programming (conditional and mapped types) can make errors cryptic
        and slow down compilation; prefer simple, explicit types at module boundaries.
      - **Refactoring payoff**: static types pay off most in large, long-lived codebases with many contributors; small
        scripts may not need them.
      - Types complement tests: they rule out classes of errors (wrong shapes) but not wrong behaviour.
    `,
  },
  prerequisites: [],
  related: ['concept:input-validation', 'concept:structured-outputs', 'concept:classes-and-objects', 'concept:json'],
  alternatives: [],
  misconceptions: [
    'TypeScript checks types while the program runs — types are erased; only the compiler checks them.',
    'Python type hints enforce types at runtime — the interpreter ignores them unless a library (e.g. pydantic) validates.',
    'Dynamically typed languages have no types — values still have types; checks just happen at runtime.',
    'A program that type-checks has no bugs — types rule out shape errors, not wrong logic.',
  ],
  tradeoffs: [
    'Static types catch errors early and aid refactoring, at the cost of annotations and compile steps.',
    'Strict settings close soundness holes but require more explicit code.',
    'Structural typing is flexible but can accept objects that merely look compatible.',
  ],
  failureModes: [
    'Trusting a TypeScript type for unvalidated external input (e.g. req.body) and crashing on bad data.',
    '`any` spreading through a codebase and silently disabling checks.',
    'Types drifting from the real API or database schema when maintained by hand.',
  ],
  references: [
    { title: 'TypeScript Handbook', url: 'https://www.typescriptlang.org/docs/handbook/intro.html', kind: 'official' },
    { title: 'Python: typing — Support for type hints', url: 'https://docs.python.org/3/library/typing.html', kind: 'official' },
    { title: 'mypy documentation', url: 'https://mypy.readthedocs.io/', kind: 'official' },
    { title: 'MDN: JavaScript data types and data structures', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Data_structures', kind: 'reference' },
  ],
  checks: [
    {
      id: 'check:type-systems:1',
      prompt: 'An Express route passes req.body to createTask(input: TaskInput), where TaskInput.title is a string. A client sends {"title": 42}. Without extra validation, what happens at runtime?',
      options: [
        'createTask runs with a number as title — TypeScript types were erased at compile time and do not check incoming data',
        'TypeScript rejects the request with a 400 error automatically',
        'Node.js converts 42 to "42" because of the type annotation',
        'The server refuses to start because req.body is not typed',
      ],
      answerIndex: 0,
      explanation:
        'Type annotations disappear in the emitted JavaScript. Runtime data from clients must be validated explicitly (e.g. with zod) — the compiler cannot see it.',
      depth: 2,
    },
    {
      id: 'check:type-systems:2',
      prompt: 'TypeScript: `const p3 = { x: 1, y: 2, z: 3 }; draw(p3);` where draw expects `{ x: number; y: number }`. Does it compile?',
      options: [
        'Yes — compatibility is structural, and p3 has at least the required members (excess-property checks apply only to fresh object literals)',
        'No — p3 has an extra property z, which is always an error',
        'No — p3 was not declared with the Point type name, and TypeScript is nominal',
        'Only if draw is declared with the `any` parameter type',
      ],
      answerIndex: 0,
      explanation:
        'TypeScript checks shapes, not names. Passing an object literal directly, draw({ x: 1, y: 2, z: 3 }), would trigger an excess-property error, but a variable with extra members is assignable.',
      depth: 4,
    },
  ],
  source: 'curated',
};

const dataStructures: Concept = {
  id: 'concept:data-structures',
  name: 'Data structures',
  aliases: ['hash map', 'dictionary', 'array', 'list', 'set', 'map', 'queue', 'stack', 'tree', 'heap', 'linked list'],
  category: 'programming-fundamentals',
  summary:
    'Ways of organising data in memory — arrays/lists, hash maps/dictionaries, sets, stacks, queues, heaps, trees and graphs — each making some operations cheap and others expensive.',
  depths: {
    0: md`
      A filing cabinet with labelled folders, a stack of plates, and a queue at a ticket counter all store things
      — but each makes a different job easy. Labels let you find one folder instantly; the stack gives you the top
      plate; the queue serves whoever came first. Data structures are these storage arrangements for data.
    `,
    1: md`
      Choosing the right structure is often the difference between a feature that is instant and one that slows
      down as data grows. Applications use maps for lookups and caches, sets for de-duplication, queues for
      background jobs, trees for nested data (the DOM, syntax trees, folders) and graphs for dependencies.

      **How to spot it in a codebase**
      - JavaScript: arrays \`[]\`, plain objects \`{}\`, \`new Map()\`, \`new Set()\`.
      - Python: \`list\`, \`dict\`, \`set\`, \`tuple\`, \`collections.deque\`, \`Counter\`, \`defaultdict\`, \`heapq\`.
      - Warning signs: \`array.find\`/\`includes\` inside loops, or \`array.shift()\` used as a queue on large arrays.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~js
      // De-duplicate and look up in O(1) average time instead of scanning arrays
      const seen = new Set();
      for (const e of events) {
        if (seen.has(e.id)) continue;   // Set membership: hash lookup
        seen.add(e.id);
        handle(e);
      }

      const usersById = new Map(users.map((u) => [u.id, u]));
      const owner = usersById.get(task.ownerId);   // instead of users.find(...)
      ~~~

      ~~~python
      from collections import deque, Counter
      jobs = deque()            # O(1) append/popleft; list.pop(0) is O(n)
      jobs.append("a"); jobs.popleft()
      Counter(["a", "b", "a"]).most_common(1)   # [('a', 2)]
      ~~~
    `,
    3: md`
      - **Arrays / Python lists** are contiguous dynamic arrays: O(1) index access; appends are amortised O(1)
        because capacity grows geometrically; inserting or removing at the front is O(n).
      - **Hash maps / dicts / sets** hash the key to a bucket index. Collisions are resolved by chaining or open
        addressing; when the load factor gets too high the table is resized and entries rehashed. Average lookups
        are O(1), worst case O(n). Python dicts keep insertion order (a language guarantee since 3.7); JavaScript
        \`Map\` iterates in insertion order too.
      - **Binary heaps** store a complete tree in an array: push/pop in O(log n), peek at the minimum in O(1) — the
        basis of priority queues (\`heapq\`).
      - **Balanced search trees** keep keys ordered with O(log n) operations (database indexes use B-trees).
      - **Linked lists** give O(1) insert/remove at a known node but O(n) access and poor cache locality.
    `,
    4: md`
      Separate the **abstract data type** (what operations exist: a queue offers enqueue/dequeue) from its
      **implementation** (array ring buffer, linked list). Costs are analysed asymptotically — see algorithmic
      complexity — including **amortised** analysis (the occasional expensive resize averaged over many cheap
      appends).

      Hashing relies on the assumption that keys spread uniformly across buckets; trees and graphs come from
      graph theory (a tree is a connected acyclic graph). Many algorithms are a data-structure choice in disguise:
      breadth-first search is "a queue of frontier nodes", Dijkstra's algorithm is "a priority queue of distances".
    `,
    5: md`
      - **Constants and locality** dominate at realistic sizes: scanning a small contiguous array can beat a hash
        lookup; linked lists lose to arrays on modern CPUs because of cache misses.
      - **Adversarial inputs**: crafted keys can force hash collisions (hash flooding); Python randomises string
        hashing per process (see \`PYTHONHASHSEED\`) partly for this reason.
      - **Objects vs Map in JS**: \`Map\` accepts any key type, has a \`size\`, and handles frequent insert/delete well;
        plain objects have prototype keys, string-only keys and special ordering for integer-like keys.
      - **Memory**: hash structures trade memory for speed; millions of small objects may call for typed arrays,
        columnar formats or \`__slots__\`.
      - **Persistent/immutable structures** simplify reasoning and undo, at some allocation cost.
    `,
  },
  prerequisites: [],
  related: ['concept:algorithmic-complexity', 'concept:graphs-and-graph-theory', 'concept:caching', 'concept:functions-and-call-stack'],
  alternatives: [],
  misconceptions: [
    'Hash map lookups are always O(1) — that is the average case; collisions and resizes make individual operations slower.',
    'Linked lists are faster than arrays for most workloads — cache misses usually make arrays faster.',
    'JavaScript objects and Maps are interchangeable — they differ in key types, ordering rules and performance under churn.',
    'Python lists are linked lists — they are dynamic arrays, so popping from the front is O(n).',
  ],
  tradeoffs: [
    'Hash maps trade memory for fast average lookups; ordered trees trade some speed for sorted iteration.',
    'Arrays have great locality but expensive middle insertions.',
    'Specialised structures (heaps, deques) are faster for their job but less general.',
  ],
  failureModes: [
    'Quadratic slowdowns from linear searches inside loops (array.find per item).',
    'Using array.shift()/list.pop(0) as a queue on large collections.',
    'Unbounded maps used as caches, growing until memory runs out.',
  ],
  references: [
    { title: 'Python tutorial: Data structures', url: 'https://docs.python.org/3/tutorial/datastructures.html', kind: 'official' },
    { title: 'Python: collections — Container datatypes', url: 'https://docs.python.org/3/library/collections.html', kind: 'official' },
    { title: 'MDN: Map', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map', kind: 'reference' },
    { title: 'Python Wiki: TimeComplexity', url: 'https://wiki.python.org/moin/TimeComplexity', kind: 'reference' },
  ],
  checks: [
    {
      id: 'check:data-structures:1',
      prompt: 'A pipeline must skip events whose id was already processed, across about one million ids. Which structure fits best for the "already seen?" check?',
      options: ['A Set / set of ids (average O(1) membership test)', 'An array searched with includes() / `in` on a list', 'A sorted array re-sorted after every insert', 'A string of ids joined by commas, searched with indexOf'],
      answerIndex: 0,
      explanation:
        'Hash sets answer membership in constant average time. Arrays and lists need a linear scan per check, which becomes quadratic over the whole stream.',
      depth: 2,
    },
    {
      id: 'check:data-structures:2',
      prompt: 'Why is appending to a dynamic array (JS array, Python list) amortised O(1) even though it sometimes copies every element?',
      options: [
        'Capacity grows geometrically, so copies are rare; the total copying cost over n appends is O(n)',
        'The runtime copies elements in a background thread, so the cost is not counted',
        'Arrays are linked lists internally, so appends never copy',
        'Copying is O(1) because memory is moved with a single instruction',
      ],
      answerIndex: 0,
      explanation:
        'When full, the array grows by a constant factor. Each element is copied only a bounded number of times on average, so n appends cost O(n) in total — O(1) amortised per append.',
      depth: 3,
    },
  ],
  source: 'curated',
};

const algorithmicComplexity: Concept = {
  id: 'concept:algorithmic-complexity',
  name: 'Algorithmic complexity',
  aliases: ['big-o', 'big o notation', 'time complexity', 'space complexity', 'asymptotic analysis', 'o(n)', 'n+1 queries'],
  category: 'programming-fundamentals',
  summary:
    'How an algorithm\'s running time and memory grow with input size, described with asymptotic notation such as O(1), O(log n), O(n), O(n log n) and O(n²).',
  depths: {
    0: md`
      To find a name in a phone book you could read every page from the start — or open it in the middle and keep
      halving. With a book twice as thick, the first way takes twice as long; the second needs just one more
      step. Complexity is about how much slower things get when there is more stuff.
    `,
    1: md`
      Complexity explains why a page is instant with 10 tasks but crawls with 100 000. In applications the usual
      culprits are nested loops over lists, searching arrays inside loops, sorting repeatedly, and the
      **N+1 query problem** (one database query per item instead of one query for all items).

      **How to spot it in a codebase**
      - A loop inside a loop over growing collections (O(n·m)).
      - \`.find\`, \`.includes\`, \`in list\` inside loops.
      - A database or HTTP call inside a loop.
      - Comments noting complexity, e.g. "O(n log n)".
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~js
      // O(n²): compares every pair
      function hasDuplicateSlow(ids) {
        for (let i = 0; i < ids.length; i++)
          for (let j = i + 1; j < ids.length; j++)
            if (ids[i] === ids[j]) return true;
        return false;
      }

      // O(n): one pass with a Set
      function hasDuplicate(ids) {
        const seen = new Set();
        for (const id of ids) {
          if (seen.has(id)) return true;
          seen.add(id);
        }
        return false;
      }
      ~~~

      N+1: \`for (const t of tasks) t.owner = await db.getUser(t.ownerId)\` makes one query per task; fetching all
      owners with one \`WHERE id IN (...)\` query (or a JOIN) makes it constant in the number of queries.
    `,
    3: md`
      Analysis counts basic operations as a function of input size n and keeps only the dominant term:
      \`3n² + 10n + 7\` grows like n², written O(n²). State which case you mean — best, average or worst —
      and remember **space** complexity (extra memory) as well as time.

      Typical shapes: O(1) hash lookup; O(log n) binary search (halve the range each step); O(n) one scan;
      O(n log n) efficient comparison sorting (merge sort: split in half, sort each, merge in linear time, giving
      the recurrence T(n) = 2T(n/2) + O(n)); O(n²) all pairs; O(2ⁿ) all subsets.

      **Amortised** cost averages occasional expensive steps (resizing an array) over many cheap ones.
    `,
    4: md`
      Formally, f(n) = O(g(n)) means there are constants c > 0 and n₀ such that f(n) ≤ c·g(n) for all n ≥ n₀ (an
      upper bound). Ω gives a lower bound and Θ a tight bound (both). The **master theorem** solves common
      divide-and-conquer recurrences such as T(n) = aT(n/b) + f(n).

      Some bounds are proven limits: any comparison-based sort needs Ω(n log n) comparisons in the worst case.
      Complexity classes (P, NP, NP-complete) classify whole problems rather than single algorithms.
      Prerequisite: data structures, since most complexity differences come from how data is organised.
    `,
    5: md`
      - **Constants matter at real sizes**: an O(n²) insertion sort beats O(n log n) merge sort on tiny inputs, which is
        why hybrid sorts (e.g. Timsort, on which Python's sort is based) switch strategies.
      - **Memory hierarchy**: cache misses and I/O often dominate; a database round trip (~milliseconds) dwarfs
        in-memory work (~nanoseconds per operation), so reducing queries usually beats micro-optimising loops.
      - **Adversarial worst cases**: regular expressions with catastrophic backtracking (ReDoS), hash flooding and
        quadratic parsers turn crafted input into denial of service.
      - **Time-space trade-offs**: indexes, caches and precomputed tables spend memory to save time.
      - **Measure**: complexity predicts growth, profiling finds the real bottleneck; look at p95/p99 latency, not only
        averages.
    `,
  },
  prerequisites: ['concept:data-structures'],
  related: ['concept:database-indexes', 'concept:caching', 'concept:approximate-nearest-neighbor'],
  alternatives: [],
  misconceptions: [
    'O(1) means fast — it means the cost does not grow with n; the constant can still be large.',
    'Big-O gives the exact running time — it describes the growth rate, ignoring constants and lower-order terms.',
    'An O(n log n) algorithm is always faster than an O(n²) one — for small n the constants can win.',
    'Big-O always refers to the worst case — it is just an upper bound; you must say which case you are bounding.',
  ],
  tradeoffs: [
    'Faster algorithms often need more memory (indexes, caches, hash tables).',
    'Simpler O(n²) code can be acceptable when n is guaranteed to stay small.',
  ],
  failureModes: [
    'N+1 queries making a page slower with every row.',
    'Nested loops over growing collections causing quadratic slowdowns in production data volumes.',
    'Catastrophic regex backtracking enabling denial-of-service inputs.',
  ],
  references: [
    { title: 'Wikipedia: Big O notation', url: 'https://en.wikipedia.org/wiki/Big_O_notation', kind: 'reference' },
    { title: 'Wikipedia: Analysis of algorithms', url: 'https://en.wikipedia.org/wiki/Analysis_of_algorithms', kind: 'reference' },
    { title: 'Python Wiki: TimeComplexity', url: 'https://wiki.python.org/moin/TimeComplexity', kind: 'reference' },
  ],
  checks: [
    {
      id: 'check:algorithmic-complexity:1',
      prompt: 'For each of n tasks, code runs users.find(u => u.id === task.ownerId) over m users. What is the complexity, and what is the usual fix?',
      options: [
        'O(n·m); build a Map from id to user once (O(m)) and look up each task in O(1), for O(n + m) overall',
        'O(n + m) already, because find stops at the first match',
        'O(log n); no fix needed',
        'O(n²) regardless of m; sort the tasks first',
      ],
      answerIndex: 0,
      explanation:
        'Each find may scan all m users, n times. Building an index (Map) once turns each lookup into an average O(1) hash lookup.',
      depth: 1,
    },
    {
      id: 'check:algorithmic-complexity:2',
      prompt: 'Merge sort\'s running time satisfies T(n) = 2T(n/2) + c·n. What does this solve to?',
      options: ['Θ(n log n)', 'Θ(n)', 'Θ(n²)', 'Θ(log n)'],
      answerIndex: 0,
      explanation:
        'There are log₂ n levels of splitting and each level does linear merging work in total, giving c·n·log n — the master theorem case where a = b = 2 and f(n) = Θ(n).',
      depth: 4,
    },
  ],
  source: 'curated',
};

export const fundamentalsConcepts: Concept[] = [
  functionsAndCallStack,
  modulesAndImports,
  asynchronousProgramming,
  eventLoop,
  errorHandling,
  classesAndObjects,
  typeSystems,
  dataStructures,
  algorithmicComplexity,
];
