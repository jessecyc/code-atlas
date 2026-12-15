/**
 * Curated concepts: software architecture (PLAN.md section 4, group "architecture").
 * General knowledge, labelled source 'curated'. Code samples are illustrative,
 * not taken from any analyzed project.
 */
import type { Concept } from '@codeatlas/shared';
import { md } from '../markdown.js';

const separationOfConcerns: Concept = {
  id: 'concept:separation-of-concerns',
  name: 'Separation of concerns',
  aliases: ['soc', 'single responsibility', 'single responsibility principle', 'srp', 'cohesion', 'modularity'],
  category: 'architecture',
  summary:
    'Designing software so that each part addresses one distinct concern — such as HTTP handling, business rules, persistence or presentation — keeping unrelated reasons for change apart.',
  depths: {
    0: md`
      In a restaurant, waiters take orders, cooks cook and cashiers handle payment. Each can get better at their
      job, or be replaced, without retraining the others. Software is easier to change when each part has one
      job in the same way.
    `,
    1: md`
      In an application this usually means route handlers deal with HTTP (parsing requests, status codes),
      services hold business rules, data-access code talks to the database, and UI code renders. When the
      database changes, you edit the data-access code; when a rule changes, you edit the service.

      **How to spot it in a codebase**
      - Folders such as \`routes/\`, \`controllers/\`, \`services/\`, \`db/\` or \`repositories/\`, \`components/\`.
      - Files whose imports stay within one concern (UI files do not import database drivers).
      - Smell: one function that parses the request, builds SQL, formats HTML and sends email.
    `,
    2: md`
      **Illustrative example** (not from this project) — the same endpoint before and after:

      ~~~js
      // Before: HTTP, validation, SQL and formatting mixed together
      app.post('/api/tasks', (req, res) => {
        if (!req.body.title) return res.status(400).send('title required');
        const info = db.prepare('INSERT INTO tasks (title) VALUES (?)').run(req.body.title);
        res.status(201).json({ id: info.lastInsertRowid, title: req.body.title });
      });

      // After: each concern in its own place
      app.post('/api/tasks', (req, res) => {          // HTTP concern
        const input = validateTask(req.body);         // validation concern
        const task = taskService.create(input);       // business concern
        res.status(201).json(task);
      });
      // taskService.create -> taskRepository.insert   // persistence concern
      ~~~

      The "after" version lets you test \`taskService.create\` without HTTP, and swap the SQL without touching
      the route.
    `,
    3: md`
      Separation is achieved through **boundaries with narrow interfaces**: modules that expose a few functions
      and hide their internals, plain data passed across boundaries (not database rows or HTTP request objects),
      and a consistent **dependency direction** so lower-level concerns never import higher-level ones.

      **Cross-cutting concerns** — logging, authentication, error handling, caching, transactions — touch many
      features. They are kept separate with mechanisms that wrap code instead of being copied into it:
      middleware pipelines, decorators, higher-order functions, dependency injection, or aspect-oriented hooks.
    `,
    4: md`
      Edsger Dijkstra coined "separation of concerns" (1974) for focusing on one aspect of a problem at a time.
      David Parnas' **information hiding** (1972) turned it into a modularisation criterion: put each design
      decision likely to change behind a module interface. Robert C. Martin's **single responsibility principle**
      rephrases it as "a module should have one reason to change". Structured metrics follow: **cohesion**
      (how related the contents of a module are) and **coupling** (how much modules depend on each other).
      Conway's law adds a social dimension: system boundaries tend to mirror team communication boundaries.
    `,
    5: md`
      - **Over-separation**: layers that only forward calls ("lasagna code") add indirection without isolating any
        real change; every feature then touches many files.
      - **Choosing the seam**: separating by technical role (controllers/services/repositories) vs by feature
        (tasks/, users/, billing/ — "vertical slices") — feature folders localise most changes; technical layers
        make shared policies easier. Many codebases combine both.
      - **Concerns that resist separation**: transactions spanning services, caching that must know data freshness,
        and performance work that needs to see across layers (N+1 queries hidden behind clean interfaces).
      - **Leaky boundaries**: passing ORM entities or request objects deep into business code re-couples concerns.
    `,
  },
  prerequisites: ['concept:modules-and-imports'],
  related: ['concept:layered-architecture', 'concept:middleware', 'concept:dependency-injection', 'concept:repository-pattern'],
  alternatives: [],
  misconceptions: [
    'Separation of concerns means more files and layers is always better — useless pass-through layers add cost without isolation.',
    'It is only about folder structure — it is about what each module knows and depends on, not where files live.',
    'Well-separated code never needs to change in several places — features cut across concerns; the goal is that each kind of change stays local.',
    'Having a separate frontend and backend is enough — each side can still mix concerns internally.',
  ],
  tradeoffs: [
    'Clear boundaries make change and testing easier but add indirection when reading a flow end to end.',
    'Organising by technical layer centralises policies; organising by feature localises changes.',
  ],
  failureModes: [
    'God functions or files that mix HTTP, business rules and SQL, so every change risks breaking unrelated behaviour.',
    'Pass-through layers that hide N+1 queries or duplicate validation.',
    'Leaky abstractions (ORM objects or request objects passed everywhere) that re-couple concerns.',
  ],
  references: [
    { title: 'Wikipedia: Separation of concerns', url: 'https://en.wikipedia.org/wiki/Separation_of_concerns', kind: 'reference' },
    { title: 'Martin Fowler: Presentation Domain Data Layering', url: 'https://martinfowler.com/bliki/PresentationDomainDataLayering.html', kind: 'reference' },
  ],
  checks: [
    {
      id: 'check:separation-of-concerns:1',
      prompt: 'Which situation most clearly signals poor separation of concerns?',
      options: [
        'Renaming a database column requires editing HTML templates, route handlers and SQL in the same few functions',
        'Adding a new page requires a new route and a new UI component',
        'A logging library is configured once at startup',
        'A service function is covered by unit tests',
      ],
      answerIndex: 0,
      explanation:
        'A storage detail (column name) rippling into presentation and HTTP code means those concerns are entangled. With separation, only the data-access code would change.',
      depth: 1,
    },
    {
      id: 'check:separation-of-concerns:2',
      prompt: 'Using the "one reason to change" view of the single responsibility principle, which module has two responsibilities?',
      options: [
        'A class that both calculates invoice tax rules and renders the invoice as a PDF',
        'A class that calculates invoice tax rules using several helper functions',
        'A module that renders invoices as PDF and as HTML through one template engine',
        'A repository that loads and saves invoices',
      ],
      answerIndex: 0,
      explanation:
        'Tax rules change when regulations change; PDF layout changes when design changes. Two independent reasons to change indicate two responsibilities.',
      depth: 4,
    },
  ],
  source: 'curated',
};

const layeredArchitecture: Concept = {
  id: 'concept:layered-architecture',
  name: 'Layered architecture',
  aliases: ['n-tier architecture', 'multitier architecture', 'layers', 'controller service repository', 'presentation domain data'],
  category: 'architecture',
  summary:
    'Organising an application into horizontal layers — typically interface/presentation, application/service, domain and data access — where each layer depends only on the layer(s) beneath it.',
  depths: {
    0: md`
      Think of an office building. Visitors talk to the reception desk on the ground floor; the people upstairs do
      the actual work; records are kept in the basement archive. Visitors never walk into the archive themselves —
      requests go down through the floors and answers come back up.
    `,
    1: md`
      A request typically enters at the top layer (a route or controller), which calls a service in the
      application/domain layer, which calls a repository or data-access module, which talks to the database.
      The result travels back up the same path. CodeAtlas colours nodes by layer so you can see this structure.

      **How to spot it in a codebase**
      - Directories such as \`routes/\` or \`controllers/\`, \`services/\`, \`repositories/\` or \`db/\`, \`models/\`.
      - Imports flowing one way: routes import services, services import repositories, never the reverse.
      - Flows whose steps go interface → logic → data and back.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~js
      // routes/tasks.js — interface layer: HTTP in, HTTP out
      router.post('/', async (req, res) => {
        const task = await taskService.create(req.body);
        res.status(201).json(task);
      });

      // services/taskService.js — application/domain layer: rules
      export async function create(input) {
        if (await taskRepo.existsWithTitle(input.title)) throw new ConflictError('duplicate title');
        return taskRepo.insert({ title: input.title, done: false });
      }

      // db/taskRepo.js — data layer: storage details only
      export function insert(task) {
        return db.prepare('INSERT INTO tasks (title, done) VALUES (?, ?)').run(task.title, 0);
      }
      ~~~
    `,
    3: md`
      - **Strict vs relaxed layering**: strict layers call only the layer directly below; relaxed layering allows
        skipping (a controller reading from a repository for a simple query). Relaxed is common but erodes rules.
      - **Data between layers**: either pass domain objects through, or map to layer-specific shapes (request DTOs,
        persistence rows). Mapping costs code but keeps layers independent.
      - **Error translation**: a database error becomes a domain error ("duplicate title") becomes an HTTP status
        (409) at the top — each layer speaks its own vocabulary.
      - **Transactions** are usually controlled in the service layer, which knows the unit of work.
      - **Enforcement**: lint rules (e.g. eslint-plugin-boundaries) or Python's import-linter can forbid upward
        imports.
    `,
    4: md`
      Layering is one of the oldest structuring ideas: Dijkstra's THE multiprogramming system (1968) was built as
      a hierarchy of layers, and network protocol stacks (the OSI and TCP/IP models) apply the same principle.
      Martin Fowler's *Patterns of Enterprise Application Architecture* (2002) popularised the
      presentation–domain–data split for business applications.

      The **dependency inversion principle** refines it: instead of the domain depending on the database layer,
      the domain defines interfaces (ports) that infrastructure implements. This leads to **hexagonal
      (ports and adapters)**, **onion** and **clean** architectures, where dependencies point inward towards the
      domain rather than downward towards the database.
    `,
    5: md`
      - **Layer vs tier**: layers are logical code organisation; tiers are physical deployment units (browser,
        API server, database server). A three-layer app can run as one process.
      - **Cost of change**: adding a field often touches every layer (DTO, service, repository, migration) — the
        price of isolation.
      - **Anaemic services**: services that only forward to repositories add ceremony without value; merge or
        let simple reads skip a layer deliberately.
      - **Leaky persistence**: lazy-loading ORM entities used in the presentation layer trigger queries during
        rendering.
      - **Alternatives**: vertical slices (organise by feature), hexagonal architecture (domain-centric), or
        event-driven designs where components react to events instead of calling down a stack.
    `,
  },
  prerequisites: ['concept:separation-of-concerns'],
  related: ['concept:repository-pattern', 'concept:client-server-model', 'concept:dependency-injection', 'concept:modules-and-imports'],
  alternatives: ['concept:event-driven-architecture'],
  misconceptions: [
    'Each layer must be a separate deployed service — layers are logical and usually live in one process; tiers are physical.',
    'Upper layers must know nothing about lower layers — they depend on lower layers\' interfaces; it is lower layers that must not depend upward.',
    'More layers always means better design — pass-through layers add cost without isolation.',
    'Layered architecture and MVC are the same — MVC structures the presentation layer; layering structures the whole application.',
  ],
  tradeoffs: [
    'Isolation of storage and HTTP details from business rules vs. extra code to pass data through each layer.',
    'Strict layering keeps dependencies clean but forces boilerplate for simple reads.',
  ],
  failureModes: [
    'Upward imports (data layer importing a route helper) creating cycles and hidden coupling.',
    'Business rules duplicated in controllers and services because the layer boundary is unclear.',
    'Lazy-loaded data accessed in the presentation layer causing N+1 queries.',
  ],
  references: [
    { title: 'Martin Fowler: Presentation Domain Data Layering', url: 'https://martinfowler.com/bliki/PresentationDomainDataLayering.html', kind: 'reference' },
    { title: 'Microsoft Learn: Common web application architectures', url: 'https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures', kind: 'reference' },
    { title: 'Wikipedia: Multitier architecture', url: 'https://en.wikipedia.org/wiki/Multitier_architecture', kind: 'reference' },
  ],
  checks: [
    {
      id: 'check:layered-architecture:1',
      prompt: 'In a routes → services → repositories application, where should the rule "a task title must be unique within a project" live?',
      options: [
        'In the service (application/domain) layer, which can ask the repository whether the title exists',
        'In the route handler, because it receives the request',
        'Only in the browser form, before the request is sent',
        'In the database driver configuration',
      ],
      answerIndex: 0,
      explanation:
        'Business rules belong to the service/domain layer so every entry point (HTTP, CLI, jobs) enforces them. A database unique constraint is a good extra safety net, but the rule itself is domain logic.',
      depth: 1,
    },
    {
      id: 'check:layered-architecture:2',
      prompt: 'What distinguishes a "layer" from a "tier"?',
      options: [
        'A layer is a logical grouping of code by responsibility; a tier is a physical deployment unit such as a separate server or process',
        'A tier is a layer that contains only database code',
        'They are synonyms; both mean a separate deployable service',
        'Layers are used in frontends, tiers only in backends',
      ],
      answerIndex: 0,
      explanation:
        'Several layers can run in one tier (process), and one layer can be spread over tiers. Confusing them leads to needless network hops when "layers" are deployed as services.',
      depth: 3,
    },
  ],
  source: 'curated',
};

const repositoryPattern: Concept = {
  id: 'concept:repository-pattern',
  name: 'Repository pattern',
  aliases: ['repository', 'repositories', 'dao', 'data access object', 'data access layer', 'data mapper'],
  category: 'architecture',
  summary:
    'A data-access abstraction that offers collection-like methods (findById, list, save) for domain objects and hides how and where they are stored and queried.',
  depths: {
    0: md`
      A librarian fetches the book you ask for — "the one with this number" — without you knowing which shelf,
      floor or storage room it came from. If the library reorganises its shelves, you still ask the librarian
      the same way. A repository is that librarian for an application's data.
    `,
    1: md`
      Other parts of the application call a repository (\`taskRepository.findById(id)\`,
      \`taskRepository.create(task)\`) instead of writing SQL themselves. All queries for one kind of data live
      in one place, so changing the database schema, adding caching or switching databases mostly touches the
      repository. Tests can replace it with an in-memory fake.

      **How to spot it in a codebase**
      - Files or classes named \`*Repository\`, \`*Repo\`, \`*_repo\`, \`*Dao\`.
      - Methods named after intent: \`findById\`, \`listOpenTasks\`, \`save\`, \`delete\`.
      - SQL or ORM calls appear only inside these modules; services import them.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~ts
      interface Task { id: number; title: string; done: boolean }

      interface TaskRepository {
        findById(id: number): Task | null;
        create(title: string): Task;
      }

      // SQLite implementation (better-sqlite3 prepared statements)
      function sqliteTaskRepository(db: Database): TaskRepository {
        const byId = db.prepare('SELECT id, title, done FROM tasks WHERE id = ?');
        const insert = db.prepare('INSERT INTO tasks (title, done) VALUES (?, 0)');
        return {
          findById: (id) => {
            const row = byId.get(id) as { id: number; title: string; done: number } | undefined;
            return row ? { ...row, done: row.done === 1 } : null;   // row -> domain object
          },
          create: (title) => ({ id: Number(insert.run(title).lastInsertRowid), title, done: false }),
        };
      }

      // In tests: an in-memory fake with the same interface
      function fakeTaskRepository(): TaskRepository { /* Map-based implementation */ }
      ~~~
    `,
    3: md`
      A repository typically:
      - **maps** between storage rows/documents and domain objects (the *data mapper* role), converting types such
        as SQLite integers to booleans;
      - **encapsulates queries** behind intention-revealing methods, so callers never assemble SQL;
      - **participates in transactions** — either it receives a transaction/connection from the caller, or a
        *unit of work* coordinates several repositories so their changes commit or roll back together;
      - in ORM-based systems may sit on top of the ORM's session, which also provides an **identity map**
        (one in-memory object per database row within a session).
    `,
    4: md`
      The pattern is catalogued in Martin Fowler's *Patterns of Enterprise Application Architecture* (2002) next to
      **Data Mapper**, **Unit of Work**, **Identity Map** and the contrasting **Active Record** (objects that save
      themselves, as in Rails or Django models). Eric Evans' *Domain-Driven Design* (2003) refines it: one repository
      per **aggregate root**, giving the illusion of an in-memory collection of aggregates.

      Architecturally it applies the **dependency inversion principle**: the domain defines the repository interface
      it needs; infrastructure code implements it — the core of hexagonal (ports and adapters) designs.
    `,
    5: md`
      - **Abstraction over an ORM**: wrapping an ORM that already offers repository-like APIs can be redundant;
        add a repository when you need to hide query complexity or switch storage, not by default.
      - **Generic repositories** (\`Repository<T>\` with arbitrary filter objects) tend to leak query concerns to callers
        and become a worse query language; prefer specific methods per use case.
      - **Transaction boundaries**: separate repositories that each commit independently can leave partial updates;
        pass a shared transaction or use a unit of work.
      - **Performance**: callers looping over \`findById\` create N+1 queries; add batch methods (\`findByIds\`).
      - **Fakes drift**: in-memory fakes do not reproduce SQL semantics (constraints, collation, NULL handling);
        complement them with integration tests against a real database.
      - **Alternatives**: Active Record, query builders used directly from services, CQRS read models.
    `,
  },
  prerequisites: ['concept:layered-architecture', 'concept:classes-and-objects'],
  related: ['concept:database-transactions', 'concept:sql', 'concept:test-doubles', 'concept:dependency-injection', 'concept:separation-of-concerns'],
  alternatives: ['concept:orm'],
  misconceptions: [
    'A repository is just one wrapper per database table — it is shaped around domain objects and use cases (often one per aggregate).',
    'Using an ORM means you already use the repository pattern — an ORM is a mapping tool; repositories are an application boundary.',
    'Repositories make switching databases free — dialects, transactions and performance characteristics still leak.',
    'Business rules belong in the repository — repositories should only load and store; rules live in services or the domain.',
  ],
  tradeoffs: [
    'Centralised, testable data access vs. an extra abstraction layer to maintain.',
    'Specific query methods are clear but numerous; generic ones are flexible but leak query concerns.',
  ],
  failureModes: [
    'N+1 queries when callers loop over single-item repository methods.',
    'Partial writes when several repositories commit separately instead of sharing a transaction.',
    'In-memory fakes hiding bugs that only appear with real SQL constraints.',
  ],
  references: [
    { title: 'Martin Fowler: Repository (PoEAA catalog)', url: 'https://martinfowler.com/eaaCatalog/repository.html', kind: 'reference' },
    { title: 'Martin Fowler: Unit of Work (PoEAA catalog)', url: 'https://martinfowler.com/eaaCatalog/unitOfWork.html', kind: 'reference' },
    { title: 'Microsoft Learn: Designing the infrastructure persistence layer', url: 'https://learn.microsoft.com/en-us/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/infrastructure-persistence-layer-design', kind: 'reference' },
  ],
  checks: [
    {
      id: 'check:repository-pattern:1',
      prompt: 'What is the main benefit of routing all task SQL through a taskRepository module?',
      options: [
        'Callers depend on intent-revealing methods instead of SQL, so queries change in one place and tests can use a fake',
        'SQL runs faster when it is placed in a file named repository',
        'It removes the need for database transactions',
        'It guarantees the application can switch to any database without changes',
      ],
      answerIndex: 0,
      explanation:
        'A repository centralises data access and hides storage details. It does not make SQL faster or make database switches free, and transactions are still needed.',
      depth: 1,
    },
    {
      id: 'check:repository-pattern:2',
      prompt: 'Two repositories each open and commit their own transaction while handling one request. The second write fails, leaving the first committed. Which pattern addresses this?',
      options: [
        'A Unit of Work (or one shared transaction passed to both repositories) so the writes commit or roll back together',
        'Adding a cache in front of both repositories',
        'Making both repositories generic Repository<T> classes',
        'Retrying the second write until it succeeds',
      ],
      answerIndex: 0,
      explanation:
        'The writes belong to one business operation, so they need one transaction boundary. A unit of work coordinates repositories so all changes are committed atomically.',
      depth: 5,
    },
  ],
  source: 'curated',
};

const dependencyInjection: Concept = {
  id: 'concept:dependency-injection',
  name: 'Dependency injection',
  aliases: ['di', 'inversion of control', 'ioc', 'di container', 'constructor injection', 'composition root', 'depends'],
  category: 'architecture',
  summary:
    'Giving a component its collaborators (database, HTTP client, clock, logger) from the outside — through parameters, constructors or a container — instead of having it create or import them itself.',
  depths: {
    0: md`
      A chef who is handed ingredients by the kitchen manager can cook with whatever arrives — fresh produce on a
      normal day, cheap practice ingredients during training. A chef who insists on shopping personally can only
      ever use that one shop. Dependency injection means handing components what they need.
    `,
    1: md`
      In an application, DI shows up wherever things are **wired together** at startup: \`createApp({ db, cache })\`,
      a service constructed with its repository, FastAPI routes declaring \`Depends(get_db)\`, NestJS providers.
      It makes components easy to test (pass a fake) and easy to reconfigure (pass a different implementation).

      **How to spot it in a codebase**
      - Constructors or factory functions that receive collaborators as parameters.
      - A **composition root** (often \`index.js\`/\`main.py\`/\`app.ts\`) where objects are created and connected.
      - Framework markers: \`Depends(...)\` (FastAPI), \`@Injectable()\` (NestJS, Angular), container \`register/resolve\`.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~ts
      class TaskService {
        constructor(
          private readonly repo: TaskRepository,
          private readonly now: () => Date = () => new Date(),
        ) {}
        create(title: string) {
          return this.repo.create({ title, createdAt: this.now() });
        }
      }

      // Composition root (production wiring)
      const service = new TaskService(sqliteTaskRepository(db));

      // Test wiring: fake repository and a fixed clock
      const testService = new TaskService(fakeRepo, () => new Date('2024-01-01'));
      ~~~

      ~~~python
      from fastapi import Depends, FastAPI
      app = FastAPI()

      def get_db():
          db = SessionLocal()
          try:
              yield db            # injected per request
          finally:
              db.close()          # cleanup after the response

      @app.get("/tasks")
      def list_tasks(db = Depends(get_db)):
          return db.query(Task).all()
      ~~~
    `,
    3: md`
      **Manual ("pure") DI**: the composition root calls constructors in dependency order and passes results along.
      Simple, explicit and fully traceable.

      **Containers** keep a registry of *providers* keyed by a token or type. Resolving a component recursively
      resolves its constructor's dependencies and applies a **lifetime**: *singleton* (one instance per app),
      *scoped* (one per request) or *transient* (new each time). TypeScript containers often read constructor
      parameter types from decorator metadata (\`emitDecoratorMetadata\`); NestJS builds a module graph this way.

      **FastAPI** inspects function signatures, calls each \`Depends\` provider per request (caching a provider's
      result within the same request by default), and runs the code after \`yield\` for cleanup when the response
      is done.
    `,
    4: md`
      DI is a form of **inversion of control**: the framework or composition root, not the component, decides which
      collaborator is used. It implements the **dependency inversion principle** — high-level policy depends on
      abstractions (interfaces), and low-level details are plugged in from outside. Martin Fowler's 2004 article
      named the pattern and contrasted it with the **service locator**, where components pull dependencies from a
      global registry.

      In functional style DI is simply **parameterisation**: pass functions or closures as arguments
      (higher-order functions), or partially apply them.
    `,
    5: md`
      - **Traceability**: container "magic" (decorators, reflection, auto-wiring) hides which implementation runs;
        static analysers such as CodeAtlas may only see an interface call and must mark the target as unresolved.
      - **Lifetime bugs**: a singleton holding a request-scoped dependency (a *captive dependency*) keeps using stale
        state, e.g. the first request's database session.
      - **Over-abstraction**: interfaces with a single implementation and deep container configuration can cost more
        than they save in small codebases; plain function parameters go a long way.
      - **Module-level singletons** (\`import db from './db'\`) are the common alternative in JavaScript/Python — simple,
        but tests then rely on module mocking (\`jest.mock\`, \`monkeypatch\`).
      - **Startup cost and errors**: container resolution failures appear at runtime rather than compile time.
    `,
  },
  prerequisites: ['concept:classes-and-objects', 'concept:separation-of-concerns'],
  related: ['concept:test-doubles', 'concept:repository-pattern', 'concept:layered-architecture', 'concept:configuration-and-environment'],
  alternatives: [],
  misconceptions: [
    'Dependency injection requires a framework or container — passing collaborators as parameters is already DI.',
    'DI is only useful for testing — it also controls configuration, lifetimes and swapping implementations.',
    'A service locator is the same thing as DI — a locator lets components pull dependencies from a global registry, hiding them.',
    'Every class needs an interface to use DI — injecting concrete implementations is fine when only one exists.',
  ],
  tradeoffs: [
    'Explicit wiring improves testability and flexibility but adds parameters and setup code.',
    'Containers reduce wiring boilerplate but make control flow harder to trace.',
  ],
  failureModes: [
    'Captive dependencies: long-lived objects holding short-lived (per-request) ones.',
    'Runtime resolution errors from missing or circular provider registrations.',
    'Hidden global state when a service locator or module singletons are used instead of injection.',
  ],
  references: [
    { title: 'Martin Fowler: Inversion of Control Containers and the Dependency Injection pattern', url: 'https://martinfowler.com/articles/injection.html', kind: 'reference' },
    { title: 'FastAPI: Dependencies', url: 'https://fastapi.tiangolo.com/tutorial/dependencies/', kind: 'official' },
    { title: 'NestJS: Providers', url: 'https://docs.nestjs.com/providers', kind: 'official' },
  ],
  checks: [
    {
      id: 'check:dependency-injection:1',
      prompt: 'Which TaskService uses dependency injection?',
      options: [
        'class TaskService { constructor(repo) { this.repo = repo } }',
        'class TaskService { repo = new SqliteTaskRepository() }',
        'class TaskService { get repo() { return globalThis.repo } }',
        'class TaskService { constructor() { this.repo = require("./sqliteRepo") } }',
      ],
      answerIndex: 0,
      explanation:
        'Only the first receives its collaborator from the outside. The others create or fetch the dependency themselves, so callers and tests cannot substitute it.',
      depth: 2,
    },
    {
      id: 'check:dependency-injection:2',
      prompt: 'A singleton service is constructed once at startup and receives a request-scoped database session. What goes wrong?',
      options: [
        'It keeps using the first session for every later request (stale or shared state) — a captive dependency',
        'Nothing; the container automatically swaps in a new session per request',
        'The service is re-created for every request, wasting memory',
        'The database rejects the session because singletons cannot hold connections',
      ],
      answerIndex: 0,
      explanation:
        'Lifetimes must nest: a longer-lived object must not capture a shorter-lived one. Inject a factory or a scoped provider instead.',
      depth: 5,
    },
  ],
  source: 'curated',
};

const eventDrivenArchitecture: Concept = {
  id: 'concept:event-driven-architecture',
  name: 'Event-driven architecture',
  aliases: ['events', 'pub/sub', 'publish subscribe', 'observer pattern', 'event emitter', 'event bus', 'eda', 'domain events'],
  category: 'architecture',
  summary:
    'An architectural style in which components communicate by publishing and reacting to events — records that something happened — instead of calling each other directly.',
  depths: {
    0: md`
      When the school bell rings, every class knows it is time to change rooms. The bell does not phone each
      teacher; it just rings, and whoever cares reacts. In event-driven software, a part of the program "rings a
      bell" (publishes an event) and any interested parts react on their own.
    `,
    1: md`
      Events decouple the part that does something ("task created") from the parts that follow up (write an
      activity log, invalidate a cache, send a notification). New reactions can be added without changing the
      producer. At larger scale, events flow through **message brokers** (Kafka, RabbitMQ, cloud queues) between
      services, enabling background processing and buffering.

      **How to spot it in a codebase**
      - \`emitter.emit('task.created', task)\` and \`emitter.on('task.created', ...)\` (Node.js EventEmitter).
      - \`publish\`/\`subscribe\`, \`producer.send\`/\`consumer.run\`, topic or queue names, handlers named \`on*\`/\`handle*\`.
      - Webhook endpoints; DOM events are the same idea inside the browser.
      - In a flow, an asynchronous hand-off where the call graph stops and a consumer starts elsewhere.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~js
      import { EventEmitter } from 'node:events';
      export const taskEvents = new EventEmitter();

      // producer
      function createTask(input) {
        const task = repo.insert(input);
        taskEvents.emit('task.created', task);   // fire and forget (in-process)
        return task;
      }

      // independent consumers
      taskEvents.on('task.created', (task) => activityLog.record('created', task.id));
      taskEvents.on('task.created', () => cache.invalidate('tasks:list'));
      ~~~

      With a broker the shape is the same, but the event is serialised (usually JSON) and sent to a topic or queue,
      and consumers run in other processes that may be offline for a while.
    `,
    3: md`
      **In-process** (Node.js \`EventEmitter\`): the emitter keeps an array of listeners per event name;
      \`emit\` calls them **synchronously, in registration order**, on the caller's stack. An \`'error'\` event with
      no listener throws.

      **Brokers**: producers append messages to a topic/queue; consumers pull or are pushed messages and
      **acknowledge** them. Kafka keeps an ordered log per **partition**, and consumer groups share partitions so each
      message is processed by one member of the group; ordering is guaranteed only within a partition. Delivery
      semantics are typically **at-least-once** (redelivery after failures) or at-most-once; "exactly-once" needs
      cooperation from the consumer (idempotency, transactional offsets). Failed messages go to retry topics or
      **dead-letter queues**.
    `,
    4: md`
      Foundations: the **Observer** pattern (Gang of Four, 1994) and **publish–subscribe** messaging. Martin Fowler
      distinguishes several meanings of "event-driven": *event notification* (just "something happened"),
      *event-carried state transfer* (the event contains the data), *event sourcing* (the event log is the source of
      truth and state is derived by replaying it) and *CQRS*. Distributed event systems give up immediate
      consistency for **eventual consistency**; reasoning about them uses ideas such as causal ordering and
      idempotent message handling.
    `,
    5: md`
      - **Traceability**: there is no call stack across an event boundary; correlation ids and tracing are needed to
        follow a request (static tools show the hand-off as an async edge).
      - **Duplicates and ordering**: at-least-once delivery means consumers must be **idempotent**; cross-partition
        ordering is not guaranteed.
      - **Schema evolution**: events are a public contract; version them and keep consumers tolerant to new fields.
      - **Backpressure**: slow consumers build lag; monitor queue depth and consumer lag.
      - **Choreography vs orchestration**: many services reacting to each other's events can become hard to reason
        about; an orchestrator (workflow engine) makes multi-step processes explicit.
      - **When not to use**: simple request/response features where the caller needs the result immediately are
        clearer as direct calls.
    `,
  },
  prerequisites: ['concept:asynchronous-programming', 'concept:separation-of-concerns'],
  related: ['concept:message-brokers', 'concept:idempotency-and-deduplication', 'concept:queues-and-backpressure', 'concept:dom-and-events', 'concept:batch-vs-streaming'],
  alternatives: ['concept:layered-architecture'],
  misconceptions: [
    'Events are always asynchronous — Node.js EventEmitter calls listeners synchronously during emit().',
    'A message broker guarantees exactly-once processing — most deliver at least once, so consumers must be idempotent.',
    'Event-driven systems are automatically decoupled — producers and consumers are still coupled through event schemas and expectations.',
    'Events and commands are the same — an event states a past fact ("task created"); a command requests an action ("create task").',
  ],
  tradeoffs: [
    'Loose coupling and easy extension vs. harder end-to-end tracing and debugging.',
    'Buffering and resilience through brokers vs. eventual consistency and operational overhead.',
  ],
  failureModes: [
    'Duplicate processing after redelivery when handlers are not idempotent.',
    'Lost events when publishing is not atomic with the database write (consider an outbox).',
    'Unbounded consumer lag or poison messages blocking a queue.',
    'An EventEmitter "error" event without a listener crashing the process.',
  ],
  references: [
    { title: 'Node.js: Events', url: 'https://nodejs.org/api/events.html', kind: 'official' },
    { title: 'Martin Fowler: What do you mean by "Event-Driven"?', url: 'https://martinfowler.com/articles/201701-event-driven.html', kind: 'reference' },
    { title: 'Apache Kafka documentation', url: 'https://kafka.apache.org/documentation/', kind: 'official' },
  ],
  checks: [
    {
      id: 'check:event-driven-architecture:1',
      prompt: "Node.js: emitter.on('x', () => console.log('B')); console.log('A'); emitter.emit('x'); console.log('C'); — what is printed?",
      options: ['A B C', 'A C B', 'B A C', 'A C, and B only if the event loop is idle'],
      answerIndex: 0,
      explanation:
        'EventEmitter.emit calls listeners synchronously in registration order, so B is printed during emit(), before C.',
      depth: 3,
    },
    {
      id: 'check:event-driven-architecture:2',
      prompt: 'A consumer receives messages with at-least-once delivery. What property must its handler have to keep data correct?',
      options: [
        'Idempotency — processing the same message twice must have the same effect as processing it once',
        'Statelessness — it must never write to a database',
        'Synchronous execution — it must finish before the next message is published',
        'Strong typing — messages must be TypeScript interfaces',
      ],
      answerIndex: 0,
      explanation:
        'At-least-once delivery means duplicates happen after timeouts and retries. Idempotent handlers (e.g. de-duplicating by message id) keep results correct.',
      depth: 5,
    },
  ],
  source: 'curated',
};

const monorepos: Concept = {
  id: 'concept:monorepos',
  name: 'Monorepos',
  aliases: ['monorepo', 'workspaces', 'npm workspaces', 'multi-package repository', 'nx', 'turborepo', 'lerna'],
  category: 'architecture',
  summary:
    'A single version-controlled repository containing several distinct projects or packages (for example a server, a web client and a shared library), usually linked with workspace tooling.',
  depths: {
    0: md`
      Instead of keeping a separate binder for each family member, you keep one big binder with tabbed sections.
      Everything is in one place and you can update several sections at once — but each section is still its own
      thing with its own contents.
    `,
    1: md`
      Monorepos let a frontend, a backend and shared code evolve together: one change can update an API and every
      caller in a single commit, and shared type definitions keep both sides in agreement. Each package still has
      its own dependencies and build.

      **How to spot it in a codebase**
      - A root \`package.json\` with a \`"workspaces"\` field, or \`pnpm-workspace.yaml\`.
      - Tooling files: \`nx.json\`, \`turbo.json\`, \`lerna.json\`; Python: several \`pyproject.toml\` files or a
        \`[tool.uv.workspace]\` table.
      - Folders like \`packages/\`, \`apps/\`, \`libs/\`, each with its own manifest.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~json
      {
        "name": "acme",
        "private": true,
        "workspaces": ["shared", "server", "web"],
        "scripts": { "test": "npm test --workspaces --if-present" }
      }
      ~~~

      ~~~ts
      // server/src/routes.ts — importing the workspace package by its name
      import type { Task } from '@acme/shared';
      ~~~

      Useful commands: \`npm install\` at the root installs every workspace; \`npm run build -w web\` runs a script in
      one workspace; \`npm run test --workspaces\` runs it in all of them.
    `,
    3: md`
      **Linking**: the package manager installs each workspace package into the root \`node_modules\` as a symlink to
      its folder, so \`import '@acme/shared'\` resolves to local source without publishing. Common dependencies are
      **hoisted** to the root \`node_modules\`; one lockfile pins the whole graph. pnpm instead uses a content-addressed
      store plus strict per-package \`node_modules\` folders.

      **Task orchestration**: tools such as Nx and Turborepo read package dependencies to build a **task graph**,
      run tasks in topological order with parallelism, and **cache** outputs keyed by input hashes so unchanged
      packages are skipped ("affected" builds). TypeScript **project references** give incremental type-checking
      across packages.
    `,
    4: md`
      Underneath is a **dependency graph** between packages; build ordering is a topological sort, and cycles
      between packages are errors. Version policy is a design choice: a *single version policy* (one version of each
      third-party dependency across the repo, as practised at Google) vs independent versions per package.
      Monorepos pair naturally with trunk-based development and atomic cross-cutting changes. Note that a monorepo
      is a *source-code organisation*, independent of whether the system is deployed as a monolith or as services.
    `,
    5: md`
      - **Scale**: very large repositories need sparse checkouts, partial clones and build caching to stay fast.
      - **CI time**: run only affected packages; otherwise every commit builds everything.
      - **Phantom dependencies**: with hoisting, a package can import a dependency it never declared because another
        workspace pulled it in; it breaks when published or when hoisting changes (pnpm's strict layout prevents this).
      - **Ownership**: clear boundaries (CODEOWNERS, lint rules on cross-package imports) prevent everything from
        depending on everything.
      - **Releases**: publishing many packages needs versioning tooling (changesets, Lerna); applications that are
        only deployed may not need versions at all.
      - **Alternative**: polyrepos give stronger isolation and independent tooling, at the cost of cross-repo changes
        and version coordination.
    `,
  },
  prerequisites: ['concept:modules-and-imports'],
  related: ['concept:package-management', 'concept:ci-cd', 'concept:graphs-and-graph-theory', 'concept:separation-of-concerns'],
  alternatives: [],
  misconceptions: [
    'A monorepo is the same as a monolith — a monorepo can contain many independently deployed services.',
    'A monorepo forces every package to use the same dependency versions — that is a policy choice, not a requirement.',
    'Monorepos only make sense at Google scale — small full-stack projects benefit from shared code and atomic changes.',
    'Workspaces publish packages automatically — they only link local packages; publishing is a separate step.',
  ],
  tradeoffs: [
    'Atomic cross-package changes and shared tooling vs. larger repository, slower CI without caching and blurred ownership.',
    'Hoisted dependencies save disk and install time but allow undeclared (phantom) dependencies.',
  ],
  failureModes: [
    'Phantom dependencies that break when a package is built or published on its own.',
    'Circular dependencies between workspace packages.',
    'CI that rebuilds and retests every package on every change.',
  ],
  references: [
    { title: 'npm Docs: workspaces', url: 'https://docs.npmjs.com/cli/using-npm/workspaces', kind: 'official' },
    { title: 'pnpm: Workspace', url: 'https://pnpm.io/workspaces', kind: 'official' },
    { title: 'TypeScript: Project references', url: 'https://www.typescriptlang.org/docs/handbook/project-references.html', kind: 'official' },
  ],
  checks: [
    {
      id: 'check:monorepos:1',
      prompt: 'Which file most directly shows that a JavaScript repository is set up as an npm workspaces monorepo?',
      options: [
        'A root package.json with a "workspaces" field listing package folders',
        'A .gitignore that ignores node_modules',
        'A README describing the frontend and backend',
        'A Dockerfile in the repository root',
      ],
      answerIndex: 0,
      explanation:
        'The "workspaces" field tells npm which folders are packages to link and install together. The other files can exist in any repository.',
      depth: 1,
    },
    {
      id: 'check:monorepos:2',
      prompt: 'In a hoisted workspace, server/ imports "lodash" without listing it in server/package.json, and it works locally. What is this, and why is it risky?',
      options: [
        'A phantom dependency: it resolves only because another workspace\'s lodash was hoisted to the root node_modules, so it can break when installed or published separately',
        'A peer dependency: npm installs it automatically for every workspace, so there is no risk',
        'A dev dependency: it is only used during tests',
        'A circular dependency between server and the root package',
      ],
      answerIndex: 0,
      explanation:
        'Hoisting makes undeclared packages reachable through parent node_modules folders. The import works by accident; declare the dependency in the package that uses it.',
      depth: 3,
    },
  ],
  source: 'curated',
};

const clientServerModel: Concept = {
  id: 'concept:client-server-model',
  name: 'Client-server model',
  aliases: ['client server', 'client/server', 'request response', 'frontend backend', 'request-response model'],
  category: 'architecture',
  summary:
    'A division of work in which clients (browsers, mobile apps, CLIs, other services) send requests and servers process them and send back responses, usually over a network protocol such as HTTP.',
  depths: {
    0: md`
      In a restaurant, customers (clients) order from the menu and the kitchen (server) prepares the food and sends
      it back. Customers never walk into the kitchen; they only see the menu and what arrives at the table. Many
      customers can be served by one kitchen.
    `,
    1: md`
      A typical web application has a client (the code running in the browser) that calls a server (the backend
      API), which in turn is a client of other servers — the database, an AI provider, a payment API. Knowing which
      side a piece of code runs on tells you what it can trust and what it can access.

      **How to spot it in a codebase**
      - Client side: \`fetch('/api/tasks')\`, axios, \`requests.get(...)\`, SDK clients for external services.
      - Server side: route definitions (\`app.get(...)\`, \`@app.post(...)\`), \`listen(port)\`, \`uvicorn\` startup.
      - Configuration of base URLs and ports connecting the two.
    `,
    2: md`
      **Illustrative example** (not from this project):

      ~~~js
      // server.js (Node.js + Express)
      app.get('/api/tasks', (req, res) => {
        res.json(repo.listTasks());          // response: 200 + JSON body
      });
      app.listen(3000);

      // client (browser)
      const res = await fetch('/api/tasks');
      if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
      const tasks = await res.json();
      ~~~

      Each request is independent: the server does not remember earlier requests unless state is stored somewhere
      (database, session store) and identified by something the client sends (a cookie or token).
    `,
    3: md`
      A request on a new connection goes through several steps: **DNS** resolves the host name to an IP address;
      a **TCP** connection is established (three-way handshake) — or QUIC over UDP for HTTP/3; for HTTPS a
      **TLS handshake** negotiates encryption and verifies the server certificate; then the HTTP request is sent
      and the response read. Connections are reused (keep-alive, HTTP/2 multiplexing) to avoid repeating handshakes.

      The server accepts connections on a listening socket and handles many clients concurrently — via an event
      loop (Node.js, asyncio), threads or worker processes. Clients must handle slow or failed servers with
      **timeouts**, retries (for safe operations) and clear error states.
    `,
    4: md`
      Foundations: the layered networking stack (IP for addressing and routing, TCP for reliable ordered byte
      streams, TLS for confidentiality and integrity, HTTP for request/response semantics). Roy Fielding's REST
      dissertation (2000) describes client-server as one of the constraints of the Web's architecture, together with
      statelessness, caching and a uniform interface. Alternatives in distributed systems include peer-to-peer
      (no fixed roles) and publish–subscribe (no direct request/response). The "fallacies of distributed computing"
      (the network is reliable, latency is zero, ...) list the assumptions client-server code must not make.
    `,
    5: md`
      - **Trust boundary**: never trust the client. Validation, authorisation and pricing must happen on the server,
        because anyone can send requests directly (curl, scripts).
      - **Latency**: chatty APIs (many small requests) suffer from round-trip time; batch endpoints, caching and
        rendering on the server (SSR) reduce round trips.
      - **Thin vs thick clients**: logic on the client gives responsiveness and offline capability; logic on the
        server gives control, security and easier updates.
      - **Server push**: WebSockets and Server-Sent Events let servers push updates instead of clients polling.
      - **Evolution**: clients and servers deploy independently, so APIs need versioning or backward-compatible
        changes.
    `,
  },
  prerequisites: [],
  related: ['concept:http', 'concept:rest-api', 'concept:fetch-and-ajax', 'concept:single-page-applications', 'concept:layered-architecture'],
  alternatives: ['concept:event-driven-architecture'],
  misconceptions: [
    'Client and server must run on different machines — they are roles; both can run on localhost.',
    'Validating input in the browser is enough — clients can be bypassed, so the server must validate too.',
    'A server is never a client — backends routinely call databases and other APIs as clients.',
    'HTTP keeps a session open between requests — HTTP is stateless; sessions are built on top with cookies or tokens.',
  ],
  tradeoffs: [
    'Centralised logic and data on the server (control, security) vs. responsiveness of logic on the client.',
    'Many small requests (simple APIs) vs. fewer larger ones (lower latency, more complex endpoints).',
  ],
  failureModes: [
    'Security checks done only on the client and bypassed by direct requests.',
    'Missing timeouts making clients hang when a server is slow.',
    'Breaking API changes deployed to the server before clients are updated.',
  ],
  references: [
    { title: 'MDN: An overview of HTTP', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview', kind: 'reference' },
    { title: 'Wikipedia: Client–server model', url: 'https://en.wikipedia.org/wiki/Client%E2%80%93server_model', kind: 'reference' },
    { title: 'Roy Fielding: Architectural Styles (Chapter 5: REST)', url: 'https://ics.uci.edu/~fielding/pubs/dissertation/rest_arch_style.htm', kind: 'reference' },
  ],
  checks: [
    {
      id: 'check:client-server-model:1',
      prompt: 'A browser form checks that a task title is not empty before calling POST /api/tasks. Should the server also check it?',
      options: [
        'Yes — anyone can send requests directly to the server, bypassing the browser code',
        'No — the browser check already guarantees valid data',
        'Only if the server is written in a statically typed language',
        'Only when the request comes from a mobile app',
      ],
      answerIndex: 0,
      explanation:
        'The client is outside the server\'s control. Client-side validation improves user experience; server-side validation protects the data.',
      depth: 1,
    },
    {
      id: 'check:client-server-model:2',
      prompt: 'Before the first byte of an HTTPS request is sent on a brand-new connection, what normally happens, in order?',
      options: [
        'DNS resolution, TCP handshake, then TLS handshake',
        'TLS handshake, DNS resolution, then TCP handshake',
        'TCP handshake only — HTTPS encryption is negotiated inside the HTTP request',
        'Nothing — HTTP requests are sent immediately and the connection is set up afterwards',
      ],
      answerIndex: 0,
      explanation:
        'The client must find the server\'s address (DNS), open a reliable connection (TCP), and agree on encryption and verify the certificate (TLS) before sending HTTP. HTTP/3 replaces TCP+TLS with QUIC, which combines the handshakes.',
      depth: 3,
    },
  ],
  source: 'curated',
};

export const architectureConcepts: Concept[] = [
  layeredArchitecture,
  separationOfConcerns,
  repositoryPattern,
  dependencyInjection,
  eventDrivenArchitecture,
  monorepos,
  clientServerModel,
];
