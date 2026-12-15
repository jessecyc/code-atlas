/**
 * Curated concept cards: automated testing (BRD FR-10 depth hierarchy, FR-11 concept cards).
 *
 * General knowledge only (source: 'curated'); project-specific roles come from ConceptInstances.
 * Authoring conventions are documented at the top of web.ts: escaped backticks inside template
 * literals, no `${` inside content, canonical ids only, prerequisites point to more basic concepts.
 */
import type { Concept } from '@codeatlas/shared';

export const testingConcepts: Concept[] = [
  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:unit-testing',
    name: 'Unit testing',
    aliases: ['unit tests', 'Vitest', 'Jest', 'pytest', 'unittest', 'node:test', 'assertions', 'test runner', 'code coverage'],
    category: 'testing',
    summary: 'Automated checks that exercise a small piece of code in isolation and assert that it behaves as specified.',
    depths: {
      0: `A unit test is a small automatic check that one piece of a program does what it should, like testing a single light switch before wiring the whole house. You give the piece a known input and confirm it produces the expected result. Because hundreds of them run in seconds, you find out quickly when a change breaks something.`,
      1: `Unit tests guard the behaviour of functions and classes, give fast feedback during development and in CI, and document intended behaviour by example. Recognise them by:

- File names: \`*.test.ts\`, \`*.spec.js\`, \`__tests__/\`, \`test_*.py\`, \`*_test.py\`, \`tests/\` folders.
- APIs: \`describe\`/\`it\`/\`test\`/\`expect\` (Vitest, Jest, Mocha), \`assert\` (node:test, unittest), plain \`assert\` in pytest functions named \`test_...\`.
- Setup helpers: \`beforeEach\`, \`@pytest.fixture\`; configuration such as \`vitest.config.ts\`, \`jest.config.js\`, \`pytest.ini\` or \`[tool.pytest.ini_options]\`; an \`npm test\` script.`,
      2: `Structure each test as **Arrange, Act, Assert**, and test behaviour through the public interface.

Illustrative example: Vitest.

\`\`\`ts
import { describe, expect, it } from 'vitest';

export function slugify(title: string): string {
  return title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

describe('slugify', () => {
  it('lowercases and joins words with dashes', () => {
    expect(slugify('Hello World')).toBe('hello-world');
  });

  it('drops leading and trailing punctuation', () => {
    expect(slugify('  Hello, World!  ')).toBe('hello-world');
  });

  it.each([['', ''], ['---', '']])('returns an empty slug for %j', (input, expected) => {
    expect(slugify(input)).toBe(expected);
  });
});
\`\`\`

The pytest equivalent is a plain function: \`def test_slugify(): assert slugify("Hello World") == "hello-world"\`.`,
      3: `- **Discovery**: the runner finds test files by naming conventions or configuration and loads them. Vitest typically runs files in isolated workers with their own module graphs; pytest collects test functions, classes and parametrised cases.
- **Execution**: setup hooks and fixtures run, then each test body. An assertion is just a function that throws an error carrying expected and actual values, which the runner catches and records as a failure with a diff.
- **Async tests** return promises the runner awaits; **fake timers** replace clock functions so time-dependent code runs instantly and deterministically.
- **Reporting**: pass, fail and skip results are aggregated; a non-zero exit code signals failure to CI.
- **Coverage**: tools instrument code (V8's built-in coverage or source instrumentation in JavaScript; tracing in Python's coverage.py) to record which lines and branches executed.`,
      4: `- **Specifications**: preconditions, postconditions and invariants define what "correct" means.
- **Determinism and pure functions**: the same input should give the same output, or a test cannot be trusted.
- **Test design techniques**: equivalence partitioning (one case per class of inputs) and boundary-value analysis (edges such as empty, zero, maximum).
- **The test oracle problem**: you need an independent way to know the right answer.
- **Seams and dependency injection**: how a unit is isolated from slow or non-deterministic collaborators.`,
      5: `- **What counts as a unit**: "solitary" tests isolate a class with test doubles; "sociable" tests use real collaborators. Sociable tests need fewer mocks and catch more wiring bugs; solitary tests pinpoint failures.
- **Implementation coupling**: tests that check private methods or exact internal calls break on harmless refactors; test observable behaviour.
- **Coverage is not correctness**: it shows what ran, not what was verified. Mutation testing (deliberately introducing bugs to see whether tests fail) measures assertion strength.
- **Flakiness** comes from time, randomness, test order, shared global state and real network calls; flaky tests destroy trust in the suite.
- **Property-based testing** (e.g. fast-check, Hypothesis) generates many inputs and finds edge cases example-based tests miss.
- **Snapshot tests** are cheap to write but easy to approve without reading.
- **Limits**: unit tests cannot find integration bugs such as wrong SQL, misconfigured wiring or contract mismatches.
- **Cost**: tests are code to maintain; tests for trivial code add little value.`,
    },
    prerequisites: ['concept:functions-and-call-stack'],
    related: ['concept:test-doubles', 'concept:integration-testing', 'concept:ci-cd', 'concept:dependency-injection', 'concept:error-handling'],
    alternatives: ['concept:integration-testing'],
    misconceptions: [
      'High coverage means the code is correct: coverage measures execution, not whether assertions check the right outcomes.',
      'Unit tests must mock every dependency: mocking value objects and pure collaborators adds coupling without benefit.',
      'Tests that pass locally are deterministic: hidden dependencies on time, order or environment often surface only in CI.',
      'Unit tests make integration tests unnecessary: they cannot detect mismatches between real components.',
    ],
    tradeoffs: [
      'Fast, precise feedback versus blindness to integration problems.',
      'Heavy isolation pinpoints failures but couples tests to implementation details.',
      'More tests catch more regressions but add maintenance cost and slow the suite.',
    ],
    failureModes: [
      'Flaky tests that fail intermittently and get ignored.',
      'Brittle tests that break on every refactor.',
      'Tests without meaningful assertions that pass regardless of behaviour.',
      'Order-dependent tests sharing global state.',
      'Slow "unit" tests that secretly hit the network or a real database.',
    ],
    references: [
      { title: 'Vitest documentation', url: 'https://vitest.dev/', kind: 'official' },
      { title: 'pytest documentation', url: 'https://docs.pytest.org/', kind: 'official' },
      { title: 'Node.js test runner (node:test)', url: 'https://nodejs.org/api/test.html', kind: 'official' },
      { title: 'Martin Fowler: Unit Test', url: 'https://martinfowler.com/bliki/UnitTest.html', kind: 'reference' },
      { title: 'The Practical Test Pyramid', url: 'https://martinfowler.com/articles/practical-test-pyramid.html', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:unit-testing:1',
        prompt: 'Which file is most likely a unit test in a JavaScript/TypeScript project?',
        options: ['src/server.ts', 'package-lock.json', 'src/utils/slugify.test.ts', '.github/workflows/ci.yml'],
        answerIndex: 2,
        explanation: 'The .test.ts suffix next to the code under test is the common convention picked up by Vitest and Jest. The workflow file may run tests, but does not contain them.',
        depth: 1,
      },
      {
        id: 'check:unit-testing:2',
        prompt: 'A project reports 100% line coverage, yet bugs keep shipping. What is the most likely explanation?',
        options: [
          'The coverage tool is broken',
          'Coverage only shows which lines ran, not whether assertions check the right outcomes; weak assertions and missing edge cases go unnoticed',
          'The tests run too quickly to catch bugs',
          'The project needs more mocks',
        ],
        answerIndex: 1,
        explanation: 'A test can execute every line while asserting almost nothing. Stronger assertions, boundary cases, property-based tests and mutation testing reveal whether tests would actually fail on wrong behaviour.',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:integration-testing',
    name: 'Integration testing',
    aliases: ['integration tests', 'API tests', 'supertest', 'TestClient', 'Testcontainers', 'component tests', 'contract tests'],
    category: 'testing',
    summary: 'Tests that exercise several real components together (for example routes, services and a database) to verify they work as a whole.',
    depths: {
      0: `Integration tests check that pieces work together, not just on their own, like testing that the light switch, the wiring and the bulb actually light the room together. They catch problems that only appear when parts connect, such as the right plug in the wrong socket.`,
      1: `Integration tests verify routes plus database, services plus queues, module wiring and configuration. Recognise them by:

- Locations and names: \`tests/integration/\`, \`*.int.test.ts\`, sometimes \`*.e2e.ts\` (end-to-end tests are broader still).
- In-process HTTP helpers: \`supertest(app)\`, Fastify \`app.inject(...)\`, FastAPI/Starlette \`TestClient(app)\`, Django \`TestCase\` with its test database.
- Real dependencies in setup: Testcontainers, docker-compose test services, CI \`services:\` blocks (e.g. a PostgreSQL container), migrations run in \`beforeAll\`.`,
      2: `Illustrative example: Fastify \`inject\` against the real app with an isolated in-memory database.

\`\`\`ts
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';            // real routes, validation and data layer

let app: Awaited<ReturnType<typeof buildApp>>;
beforeAll(async () => {
  app = await buildApp({ databasePath: ':memory:' }); // fresh database for this test file
});
afterAll(async () => { await app.close(); });

it('creates a task and reads it back', async () => {
  const created = await app.inject({ method: 'POST', url: '/api/tasks', payload: { title: 'Ship it' } });
  expect(created.statusCode).toBe(201);
  const { id } = created.json();

  const fetched = await app.inject({ method: 'GET', url: '/api/tasks/' + id });
  expect(fetched.json()).toMatchObject({ id, title: 'Ship it' });
});
\`\`\`

Python equivalent: \`client = TestClient(app)\` then \`client.post("/tasks", json={"title": "Ship it"})\`.`,
      3: `The test boots part of the real system: the application object with its router, middleware, validation and data layer.

- **Transport**: either in-process (Fastify's \`inject\` simulates an HTTP request without opening a socket; Starlette's TestClient calls the ASGI app directly) or a real port.
- **Dependencies** are real (e.g. a database container started for the run: Testcontainers starts it, waits for readiness, exposes a mapped port and removes it afterwards), substituted locally (an in-memory SQLite database for an app that uses PostgreSQL, with lower fidelity), or faked at the network edge (libraries that intercept outgoing HTTP).
- **Isolation strategies**: a fresh database per test file, a transaction rolled back after each test, or truncating tables between tests; unique data per test allows parallel runs.
- **Asynchronous effects** (queues, background jobs) are verified by polling for an expected state with a timeout, not by fixed sleeps.`,
      4: `- **Unit testing**: integration tests build on the same runners, assertions and design principles.
- **Interfaces and contracts** between components: what each side expects of the other.
- **HTTP and databases**: the most common integration boundaries.
- **Isolation and determinism**: shared state makes tests order-dependent.
- **Test portfolio models**: the test pyramid (many unit tests, fewer integration tests, few end-to-end tests) and its critiques that favour more integration tests for typical web apps.`,
      5: `- **Fidelity vs speed**: real dependencies catch real bugs (dialect differences, constraints, serialisation) but are slower and need infrastructure; in-memory substitutes are fast but can pass while production fails.
- **Transaction rollback isolation** is fast but hides commit-time behaviour (deferred constraints, triggers, separate connections not seeing uncommitted data).
- **Shared test databases** cause order-dependent failures and break parallelism.
- **Third-party APIs**: calling real services is slow and flaky; prefer sandbox environments sparingly, recorded responses, or consumer-driven contract tests.
- **Diagnosis**: failures are less localised than in unit tests; good assertion messages and captured logs matter.
- **Scope creep**: keep integration tests focused on boundaries; full user journeys belong in a small end-to-end suite.`,
    },
    prerequisites: ['concept:unit-testing'],
    related: ['concept:test-doubles', 'concept:ci-cd', 'concept:containers', 'concept:database-transactions', 'concept:rest-api', 'concept:sqlite'],
    alternatives: ['concept:unit-testing'],
    misconceptions: [
      'Integration tests and end-to-end tests are the same: integration tests target a few connected components; end-to-end tests drive the whole deployed system, usually through its UI.',
      'If all unit tests pass, the components will work together: interface mismatches and configuration errors only appear when parts run together.',
      'An in-memory database fully represents the production database: types, constraints, locking and SQL dialects differ.',
      'Integration tests are inevitably slow and flaky: in-process HTTP, container reuse and good isolation make them fast and reliable.',
    ],
    tradeoffs: [
      'Higher confidence in real behaviour versus slower runs and more setup.',
      'Real dependencies maximise fidelity; substitutes maximise speed and simplicity.',
      'Broad scenarios catch more issues but make failures harder to localise.',
    ],
    failureModes: [
      'Order-dependent failures caused by leftover data from earlier tests.',
      'Flaky timing from fixed sleeps instead of polling with timeouts.',
      'Tests passing against SQLite while production fails on PostgreSQL.',
      'Leaked ports, containers or temporary files exhausting CI resources.',
      'Tests hitting real third-party services and getting rate-limited.',
    ],
    references: [
      { title: 'Martin Fowler: Integration Test', url: 'https://martinfowler.com/bliki/IntegrationTest.html', kind: 'reference' },
      { title: 'The Practical Test Pyramid', url: 'https://martinfowler.com/articles/practical-test-pyramid.html', kind: 'reference' },
      { title: 'Testcontainers', url: 'https://testcontainers.com/', kind: 'official' },
      { title: 'FastAPI: Testing', url: 'https://fastapi.tiangolo.com/tutorial/testing/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:integration-testing:1',
        prompt: 'Which bug is an integration test most likely to catch that unit tests with mocked repositories would miss?',
        options: [
          'An off-by-one error in a pure helper function',
          'A typo in a code comment',
          'A slow CSS animation',
          'A SQL query that still references a column renamed in the latest migration',
        ],
        answerIndex: 3,
        explanation: 'A mocked repository returns whatever the test says, so the stale SQL never runs. Only a test that executes the real query against the migrated schema can fail on it. Pure helpers are already well covered by unit tests.',
        depth: 1,
      },
      {
        id: 'check:integration-testing:2',
        prompt: 'An application runs on PostgreSQL in production, but its integration tests use in-memory SQLite. What is the main risk?',
        options: [
          'None, because SQL is standardised',
          'Dialect and behaviour differences (types, constraints, locking, functions) let tests pass while production fails',
          'SQLite is always slower than PostgreSQL',
          'SQLite cannot run in CI environments',
        ],
        answerIndex: 1,
        explanation: 'Engines differ in typing, constraint enforcement, concurrency and SQL features. Tests against a substitute validate the substitute. Run at least part of the suite against the production engine (e.g. in a container).',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:test-doubles',
    name: 'Test doubles (mocks, stubs, fakes, spies)',
    aliases: ['mocks', 'stubs', 'fakes', 'spies', 'dummies', 'mocking', 'vi.mock', 'jest.mock', 'unittest.mock', 'monkeypatch'],
    category: 'testing',
    summary: 'Stand-in objects used in tests in place of real collaborators to control inputs, observe interactions or avoid slow and side-effecting dependencies.',
    depths: {
      0: `A test double is a stand-in used during testing, like a crash-test dummy instead of a real driver, or a stunt double in a film. It lets you test one part of a program without calling the real payment service, sending real emails or waiting for the real clock.`,
      1: `Test doubles isolate the code under test from slow, non-deterministic or side-effecting collaborators: network calls, time, randomness, email, payments. Recognise them by:

- JavaScript: \`vi.fn()\`, \`vi.mock('./mailer')\`, \`vi.spyOn(obj, 'method')\`, \`vi.useFakeTimers()\`, \`jest.fn()\`/\`jest.mock\`, \`sinon.stub\`.
- Python: \`unittest.mock.Mock\`/\`MagicMock\`, \`patch(...)\`, pytest's \`monkeypatch\`, the \`mocker\` fixture.
- Hand-written fakes such as \`InMemoryTaskRepository\` or \`FakeClock\`.
- HTTP interception libraries (msw, nock, responses, respx).`,
      2: `Illustrative example: Vitest, passing doubles in through parameters.

\`\`\`ts
import { expect, it, vi } from 'vitest';

interface Mailer { send(to: string, subject: string): Promise<void> }
interface Clock { now(): Date }

async function remindOverdue(tasks: { owner: string; due: Date }[], mailer: Mailer, clock: Clock) {
  for (const t of tasks) if (t.due < clock.now()) await mailer.send(t.owner, 'Task overdue');
}

it('emails owners of overdue tasks only', async () => {
  const mailer = { send: vi.fn().mockResolvedValue(undefined) };  // mock: records calls for verification
  const clock: Clock = { now: () => new Date('2025-01-10') };        // stub: returns a canned answer

  await remindOverdue(
    [{ owner: 'a@example.test', due: new Date('2025-01-01') },
     { owner: 'b@example.test', due: new Date('2025-02-01') }],
    mailer, clock,
  );

  expect(mailer.send).toHaveBeenCalledTimes(1);
  expect(mailer.send).toHaveBeenCalledWith('a@example.test', 'Task overdue');
});
\`\`\`

In Python, \`with patch("app.report.send") as send:\` replaces a name for the duration of the block; patch the name where the code under test looks it up.`,
      3: `Gerard Meszaros' taxonomy:

- **Dummy**: passed to satisfy a signature, never used.
- **Stub**: returns canned answers.
- **Spy**: records how it was called (possibly delegating to the real implementation).
- **Mock**: pre-programmed with expected calls, which the test verifies.
- **Fake**: a working, simplified implementation (an in-memory repository, a fake clock).

How doubles get installed:

- **Dependency injection**: pass the double in; explicit and simple.
- **Module mocking**: Vitest and Jest hoist \`vi.mock\`/\`jest.mock\` above imports and swap the module in the module registry, so every importer receives the mock.
- **Monkey-patching**: \`unittest.mock.patch\` replaces an attribute in a specific namespace for the duration of a test, which is why you must patch the name where it is looked up, not where it was defined.
- **Network interception**: libraries hook the HTTP client or \`fetch\` to return prepared responses.
- **Fake timers** replace \`setTimeout\`, \`Date\` and friends with a clock the test advances manually.`,
      4: `- **Dependency injection and interfaces**: seams where a collaborator can be substituted.
- **State verification vs behaviour verification**: checking the resulting state versus checking which calls were made (the distinction in Martin Fowler's "Mocks Aren't Stubs").
- **Determinism**: controlling time, randomness and I/O makes tests repeatable.
- **Module systems**: how imports are resolved and cached determines how module-level mocking works.
- **Unit testing**: doubles exist to make units testable in isolation.`,
      5: `- **Over-mocking** couples tests to implementation: verifying exact call sequences makes refactors break tests even when behaviour is unchanged. Prefer state verification, and fakes for collaborators you own.
- **Drift**: a double can accept calls the real dependency would reject. Mitigate with typed doubles, contract tests, or "verified fakes" that run the same test suite as the real implementation.
- **"Don't mock what you don't own"**: wrap third-party SDKs in your own small adapter, mock the adapter in unit tests, and cover the adapter with integration tests.
- **Module-level mocking** is convenient but implicit: hoisting surprises and state leaking between tests; reset and restore mocks after each test.
- **Fakes** cost effort up front but pay off when reused across many tests.
- **Python patch targets**: patching the defining module instead of the using module silently leaves the real dependency in place.
- **When not to use doubles**: for value objects and pure functions, and in tests whose purpose is to verify the real dependency (such as SQL against a database).`,
    },
    prerequisites: ['concept:unit-testing', 'concept:dependency-injection'],
    related: ['concept:integration-testing', 'concept:modules-and-imports', 'concept:classes-and-objects'],
    alternatives: ['concept:integration-testing'],
    misconceptions: [
      'Every test double is a mock: stubs, spies, fakes and dummies serve different purposes; only mocks verify expected interactions.',
      'More mocks make tests better because they are more isolated: excessive mocking tests the implementation\'s wiring rather than its behaviour.',
      'patch("module.func") replaces the function everywhere: it only rebinds the name in that one namespace.',
      'A passing test with mocked dependencies proves the integration works: it only proves the code works against the double.',
    ],
    tradeoffs: [
      'Doubles make tests fast and deterministic but can drift from the real dependency.',
      'Mocks verify interactions precisely but couple tests to implementation; fakes support state verification but take effort to build.',
      'Module-level mocking needs no design changes but is implicit; dependency injection is explicit but requires designing seams.',
    ],
    failureModes: [
      'Mocks that do not match the real API, so tests pass while production fails.',
      'Mocks leaking between tests because they were not reset or restored.',
      'Tests that only assert that mocks were called, never checking outcomes.',
      'Patching the wrong import path in Python, leaving the real dependency active.',
      'Fake timers left enabled, causing later tests to hang.',
    ],
    references: [
      { title: 'Martin Fowler: Test Double', url: 'https://martinfowler.com/bliki/TestDouble.html', kind: 'reference' },
      { title: 'Martin Fowler: Mocks Aren\'t Stubs', url: 'https://martinfowler.com/articles/mocksArentStubs.html', kind: 'reference' },
      { title: 'Vitest: Mocking', url: 'https://vitest.dev/guide/mocking', kind: 'official' },
      { title: 'Python unittest.mock', url: 'https://docs.python.org/3/library/unittest.mock.html', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:test-doubles:1',
        prompt: 'Module app/report.py does `from app.mailer import send` and calls `send(...)`. In a test, which patch replaces the call made by report?',
        options: ['patch("app.mailer.send")', 'patch("send")', 'patch("app.report.send")', 'patch("mailer")'],
        answerIndex: 2,
        explanation: 'The from-import copies a reference into app.report\'s namespace, and report looks up send there. Patching app.mailer.send changes the original module but not report\'s existing reference.',
        depth: 2,
      },
      {
        id: 'check:test-doubles:2',
        prompt: 'What distinguishes a fake from a mock?',
        options: [
          'A fake is a working simplified implementation (such as an in-memory repository); a mock is pre-programmed with expected calls that the test verifies',
          'Nothing; the terms are interchangeable',
          'Fakes are only used for databases',
          'Mocks can never return values',
        ],
        answerIndex: 0,
        explanation: 'Fakes support state verification (check what is stored afterwards); mocks support behaviour verification (check which calls happened). Mocks can return values, and fakes can stand in for any collaborator, not just databases.',
        depth: 3,
      },
    ],
    source: 'curated',
  },
];
