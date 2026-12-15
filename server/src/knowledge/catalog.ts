/**
 * Curated technology catalog: well-known npm / PyPI packages, Python standard
 * library modules, Node.js built-ins, languages and infrastructure formats.
 *
 * Design rules (BRD FR-11 / AC-07):
 *  - `conceptIds` lists only concepts that are INTRINSIC to using the
 *    technology (using Express means using the Express framework and HTTP),
 *    never capabilities the technology merely supports (LangGraph supports
 *    checkpointing, but a project only "has" checkpointing when code shows it).
 *    Capability concepts are detected from code evidence in detect.ts.
 *  - Only canonical concept ids (PLAN.md section 4) are allowed; the
 *    `CanonicalConceptSlug` type enforces this at compile time.
 *  - `docsUrl` is set only for official, long-stable documentation URLs;
 *    otherwise null (the UI then says no verified link is available).
 *  - Unknown packages return null. The catalog is an enhancement: callers must
 *    degrade gracefully (e.g. show the raw package name with no description).
 */
import type { TechCategory } from '@codeatlas/shared';
import type { CanonicalConceptSlug } from './validate.js';

export interface CatalogEntry {
  /** canonical technology id, e.g. "tech:express" */
  id: string;
  name: string;
  category: TechCategory;
  conceptIds: string[];
  /** official documentation URL (only well-known, stable URLs) */
  docsUrl: string | null;
  /** short "what it is" line */
  description: string;
}

/** Internal seed format: compact, with the names under which the entry is found. */
interface Seed {
  slug: string;
  name: string;
  cat: TechCategory;
  /** intrinsic canonical concept slugs */
  c: CanonicalConceptSlug[];
  docs: string | null;
  desc: string;
  /** exact npm package names */
  npm?: string[];
  /** npm scopes: every package in the scope maps to this entry (e.g. "@aws-sdk") */
  npmScopes?: string[];
  /** PyPI distribution names */
  pypi?: string[];
  /** PyPI distribution-name prefixes (e.g. "google-cloud-") */
  pypiPrefixes?: string[];
  /** Python import names (top-level or dotted) that differ from the distribution name */
  imports?: string[];
  /** Python standard-library module names (no distribution) */
  stdlib?: string[];
  /** language / file-format / infrastructure keys for lookupLanguage */
  langs?: string[];
}

// ---------------------------------------------------------------------------
// Seeds
// ---------------------------------------------------------------------------

const PY_DOC = (mod: string) => `https://docs.python.org/3/library/${mod}.html`;

const LANGUAGE_SEEDS: Seed[] = [
  { slug: 'javascript', name: 'JavaScript', cat: 'language', c: [], docs: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript', desc: 'Dynamically typed language of the web, also used on servers via Node.js.', langs: ['javascript', 'js', 'jsx', 'mjs', 'cjs', 'ecmascript'] },
  { slug: 'typescript', name: 'TypeScript', cat: 'language', c: ['type-systems'], docs: 'https://www.typescriptlang.org/docs/', desc: 'JavaScript with a static type system; types are checked by tsc and erased at runtime.', npm: ['typescript'], langs: ['typescript', 'ts', 'tsx', 'mts', 'cts'] },
  { slug: 'python', name: 'Python', cat: 'language', c: [], docs: 'https://docs.python.org/3/', desc: 'General-purpose dynamically typed language popular for web backends, data and ML.', langs: ['python', 'py', 'python3'] },
  { slug: 'sql', name: 'SQL', cat: 'language', c: ['sql', 'relational-databases'], docs: null, desc: 'Declarative language for querying and changing relational databases.', langs: ['sql', 'plsql', 'pgsql', 'sqlite-sql'] },
  { slug: 'html', name: 'HTML', cat: 'language', c: [], docs: 'https://developer.mozilla.org/en-US/docs/Web/HTML', desc: 'Markup language describing the structure of web pages.', langs: ['html', 'htm', 'xhtml'] },
  { slug: 'css', name: 'CSS', cat: 'language', c: [], docs: 'https://developer.mozilla.org/en-US/docs/Web/CSS', desc: 'Style sheet language for presenting HTML documents.', langs: ['css', 'scss', 'sass', 'less'] },
  { slug: 'shell', name: 'Shell (Bash)', cat: 'language', c: [], docs: 'https://www.gnu.org/software/bash/manual/', desc: 'Unix shell scripting language used for automation scripts.', langs: ['shell', 'bash', 'sh', 'zsh'] },
  { slug: 'powershell', name: 'PowerShell', cat: 'language', c: [], docs: 'https://learn.microsoft.com/en-us/powershell/', desc: 'Windows/.NET shell and scripting language.', langs: ['powershell', 'ps1', 'pwsh'] },
  { slug: 'json', name: 'JSON', cat: 'language', c: ['json'], docs: 'https://www.json.org/', desc: 'Lightweight text format for structured data.', langs: ['json', 'jsonc', 'json5'] },
  { slug: 'yaml', name: 'YAML', cat: 'language', c: [], docs: 'https://yaml.org/', desc: 'Human-friendly data serialization format common in configuration files.', langs: ['yaml', 'yml'] },
  { slug: 'toml', name: 'TOML', cat: 'language', c: [], docs: 'https://toml.io/', desc: 'Minimal configuration file format (pyproject.toml, Cargo.toml).', langs: ['toml'] },
  { slug: 'markdown', name: 'Markdown', cat: 'language', c: [], docs: 'https://commonmark.org/', desc: 'Lightweight markup for documentation (README files).', langs: ['markdown', 'md', 'mdx'] },
  { slug: 'go', name: 'Go', cat: 'language', c: [], docs: 'https://go.dev/doc/', desc: 'Statically typed compiled language with built-in concurrency.', langs: ['go', 'golang'] },
  { slug: 'rust', name: 'Rust', cat: 'language', c: [], docs: 'https://doc.rust-lang.org/', desc: 'Systems language with memory safety enforced by the compiler.', langs: ['rust', 'rs'] },
  { slug: 'java', name: 'Java', cat: 'language', c: [], docs: 'https://docs.oracle.com/en/java/', desc: 'Statically typed object-oriented language running on the JVM.', langs: ['java'] },
  { slug: 'kotlin', name: 'Kotlin', cat: 'language', c: [], docs: 'https://kotlinlang.org/docs/home.html', desc: 'Statically typed JVM language, common for Android.', langs: ['kotlin', 'kt', 'kts'] },
  { slug: 'csharp', name: 'C#', cat: 'language', c: [], docs: 'https://learn.microsoft.com/en-us/dotnet/csharp/', desc: 'Statically typed object-oriented language for .NET.', langs: ['csharp', 'c#', 'cs'] },
  { slug: 'c', name: 'C', cat: 'language', c: [], docs: null, desc: 'Low-level systems programming language.', langs: ['c', 'h'] },
  { slug: 'cpp', name: 'C++', cat: 'language', c: [], docs: null, desc: 'Systems language extending C with classes, templates and more.', langs: ['cpp', 'c++', 'cc', 'cxx', 'hpp'] },
  { slug: 'ruby', name: 'Ruby', cat: 'language', c: [], docs: 'https://www.ruby-lang.org/en/documentation/', desc: 'Dynamic object-oriented language (Rails).', langs: ['ruby', 'rb'] },
  { slug: 'php', name: 'PHP', cat: 'language', c: [], docs: 'https://www.php.net/docs.php', desc: 'Server-side scripting language for the web.', langs: ['php'] },
  { slug: 'swift', name: 'Swift', cat: 'language', c: [], docs: 'https://www.swift.org/documentation/', desc: 'Apple platforms language with static typing.', langs: ['swift'] },
  { slug: 'scala', name: 'Scala', cat: 'language', c: [], docs: 'https://docs.scala-lang.org/', desc: 'JVM language mixing object-oriented and functional programming (Spark).', langs: ['scala'] },
  { slug: 'r', name: 'R', cat: 'language', c: [], docs: 'https://www.r-project.org/', desc: 'Language and environment for statistical computing.', langs: ['r'] },
  { slug: 'jupyter', name: 'Jupyter notebooks', cat: 'tool', c: [], docs: 'https://docs.jupyter.org/', desc: 'Interactive notebooks mixing code cells, outputs and prose.', pypi: ['jupyter', 'notebook', 'jupyterlab', 'ipykernel', 'ipython'], imports: ['IPython'], langs: ['jupyter', 'notebook', 'ipynb'] },
];

const INFRA_SEEDS: Seed[] = [
  { slug: 'docker', name: 'Docker', cat: 'infrastructure', c: ['containers'], docs: 'https://docs.docker.com/', desc: 'Builds and runs applications in containers described by a Dockerfile.', langs: ['dockerfile', 'docker'] },
  { slug: 'docker-compose', name: 'Docker Compose', cat: 'infrastructure', c: ['containers', 'container-orchestration'], docs: 'https://docs.docker.com/compose/', desc: 'Defines and runs multi-container applications from a compose YAML file.', langs: ['docker-compose', 'compose'] },
  { slug: 'kubernetes', name: 'Kubernetes', cat: 'infrastructure', c: ['containers', 'container-orchestration'], docs: 'https://kubernetes.io/docs/home/', desc: 'Container orchestration platform driven by declarative manifests.', langs: ['kubernetes', 'k8s'] },
  { slug: 'helm', name: 'Helm', cat: 'infrastructure', c: ['container-orchestration'], docs: 'https://helm.sh/docs/', desc: 'Package manager for Kubernetes manifests (charts).', langs: ['helm'] },
  { slug: 'terraform', name: 'Terraform', cat: 'infrastructure', c: [], docs: 'https://developer.hashicorp.com/terraform/docs', desc: 'Infrastructure-as-code tool using HCL configuration.', langs: ['terraform', 'hcl', 'tf'] },
  { slug: 'github-actions', name: 'GitHub Actions', cat: 'infrastructure', c: ['ci-cd'], docs: 'https://docs.github.com/en/actions', desc: 'CI/CD workflows defined in .github/workflows/*.yml.', langs: ['github-actions', 'github-workflow'] },
  { slug: 'gitlab-ci', name: 'GitLab CI/CD', cat: 'infrastructure', c: ['ci-cd'], docs: null, desc: 'CI/CD pipelines defined in .gitlab-ci.yml.', langs: ['gitlab-ci'] },
  { slug: 'jenkins', name: 'Jenkins', cat: 'infrastructure', c: ['ci-cd'], docs: 'https://www.jenkins.io/doc/', desc: 'Automation server; pipelines defined in a Jenkinsfile.', langs: ['jenkins', 'jenkinsfile'] },
  { slug: 'circleci', name: 'CircleCI', cat: 'infrastructure', c: ['ci-cd'], docs: 'https://circleci.com/docs/', desc: 'Hosted CI/CD configured in .circleci/config.yml.', langs: ['circleci'] },
  { slug: 'make', name: 'Make', cat: 'build', c: [], docs: 'https://www.gnu.org/software/make/manual/', desc: 'Build automation tool driven by a Makefile.', langs: ['makefile', 'make'] },
  { slug: 'nginx', name: 'nginx', cat: 'infrastructure', c: ['http'], docs: 'https://nginx.org/en/docs/', desc: 'Web server and reverse proxy.', langs: ['nginx'] },
];

const NODE_BUILTINS = [
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto', 'dgram', 'diagnostics_channel',
  'dns', 'domain', 'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'inspector', 'module', 'net', 'os', 'path', 'perf_hooks',
  'process', 'punycode', 'querystring', 'readline', 'repl', 'stream', 'stream/promises', 'string_decoder', 'sys', 'timers',
  'timers/promises', 'tls', 'trace_events', 'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib', 'test', 'sqlite',
];

const NODE_SEEDS: Seed[] = [
  { slug: 'nodejs', name: 'Node.js', cat: 'framework', c: ['nodejs-runtime'], docs: 'https://nodejs.org/api/', desc: 'JavaScript runtime built on V8 with an event loop and non-blocking I/O (built-in modules).', langs: ['node', 'nodejs'] },
  { slug: 'node-test', name: 'node:test', cat: 'testing', c: ['unit-testing', 'nodejs-runtime'], docs: 'https://nodejs.org/api/test.html', desc: 'Built-in Node.js test runner.' },
  { slug: 'node-sqlite', name: 'node:sqlite', cat: 'database', c: ['sqlite', 'sql', 'relational-databases', 'nodejs-runtime'], docs: 'https://nodejs.org/api/sqlite.html', desc: 'Built-in synchronous SQLite module of Node.js.' },
];

const NPM_SEEDS: Seed[] = [
  // --- web frameworks / servers
  { slug: 'express', name: 'Express', cat: 'framework', c: ['express-framework', 'nodejs-runtime', 'http'], docs: 'https://expressjs.com/', desc: 'Minimal HTTP server framework for Node.js built around routing and middleware.', npm: ['express'] },
  { slug: 'fastify', name: 'Fastify', cat: 'framework', c: ['nodejs-runtime', 'http'], docs: 'https://fastify.dev/', desc: 'Fast, schema-oriented HTTP server framework for Node.js with a plugin system.', npm: ['fastify'] },
  { slug: 'koa', name: 'Koa', cat: 'framework', c: ['nodejs-runtime', 'http', 'middleware'], docs: 'https://koajs.com/', desc: 'Small Node.js web framework built on async middleware composition.', npm: ['koa'] },
  { slug: 'hapi', name: 'hapi', cat: 'framework', c: ['nodejs-runtime', 'http'], docs: 'https://hapi.dev/', desc: 'Configuration-centric HTTP server framework for Node.js.', npm: ['@hapi/hapi', 'hapi'] },
  { slug: 'hono', name: 'Hono', cat: 'framework', c: ['http'], docs: 'https://hono.dev/', desc: 'Small web framework built on Web Standards for Node, Deno, Bun and edge runtimes.', npm: ['hono'] },
  { slug: 'nestjs', name: 'NestJS', cat: 'framework', c: ['nodejs-runtime', 'http', 'dependency-injection'], docs: 'https://docs.nestjs.com/', desc: 'Opinionated Node.js server framework organised around modules, providers and dependency injection.', npmScopes: ['@nestjs'] },
  { slug: 'nextjs', name: 'Next.js', cat: 'framework', c: ['react-components', 'http'], docs: 'https://nextjs.org/docs', desc: 'React framework with file-based routing, server rendering and API routes.', npm: ['next'] },
  { slug: 'nuxt', name: 'Nuxt', cat: 'framework', c: [], docs: 'https://nuxt.com/docs', desc: 'Vue meta-framework with server rendering and file-based routing.', npm: ['nuxt'] },
  { slug: 'sveltekit', name: 'SvelteKit', cat: 'framework', c: [], docs: 'https://svelte.dev/docs/kit', desc: 'Svelte application framework with routing and server rendering.', npm: ['@sveltejs/kit'] },
  { slug: 'remix', name: 'Remix', cat: 'framework', c: ['react-components', 'http'], docs: null, desc: 'Full-stack React framework centred on web-standard requests and nested routes.', npmScopes: ['@remix-run'] },
  { slug: 'electron', name: 'Electron', cat: 'framework', c: ['nodejs-runtime'], docs: 'https://www.electronjs.org/docs/latest', desc: 'Desktop applications built with Chromium and Node.js.', npm: ['electron'] },
  { slug: 'socket-io', name: 'Socket.IO', cat: 'library', c: ['event-driven-architecture', 'http'], docs: 'https://socket.io/docs/v4/', desc: 'Real-time, bidirectional event-based communication over WebSocket (with fallbacks).', npm: ['socket.io', 'socket.io-client'] },
  { slug: 'ws', name: 'ws', cat: 'library', c: ['http', 'event-driven-architecture'], docs: 'https://github.com/websockets/ws', desc: 'WebSocket client and server implementation for Node.js.', npm: ['ws'] },
  // --- express middleware ecosystem
  { slug: 'cors-middleware', name: 'cors (Express middleware)', cat: 'library', c: ['cors', 'middleware'], docs: 'https://github.com/expressjs/cors', desc: 'Express/Connect middleware that sets CORS response headers.', npm: ['cors'] },
  { slug: 'helmet', name: 'Helmet', cat: 'library', c: ['middleware', 'http'], docs: 'https://helmetjs.github.io/', desc: 'Express middleware that sets security-related HTTP response headers.', npm: ['helmet'] },
  { slug: 'morgan', name: 'morgan', cat: 'library', c: ['logging-and-observability', 'middleware'], docs: 'https://github.com/expressjs/morgan', desc: 'HTTP request logging middleware for Express.', npm: ['morgan'] },
  { slug: 'body-parser', name: 'body-parser', cat: 'library', c: ['middleware', 'json'], docs: 'https://github.com/expressjs/body-parser', desc: 'Express middleware that parses request bodies (JSON, urlencoded, raw).', npm: ['body-parser'] },
  { slug: 'cookie-parser', name: 'cookie-parser', cat: 'library', c: ['middleware', 'http'], docs: 'https://github.com/expressjs/cookie-parser', desc: 'Express middleware that parses the Cookie header.', npm: ['cookie-parser'] },
  { slug: 'express-session', name: 'express-session', cat: 'library', c: ['middleware'], docs: 'https://github.com/expressjs/session', desc: 'Server-side session middleware for Express.', npm: ['express-session'] },
  { slug: 'express-rate-limit', name: 'express-rate-limit', cat: 'library', c: ['rate-limiting', 'middleware'], docs: 'https://github.com/express-rate-limit/express-rate-limit', desc: 'Basic rate-limiting middleware for Express.', npm: ['express-rate-limit'] },
  { slug: 'compression', name: 'compression', cat: 'library', c: ['middleware', 'http'], docs: 'https://github.com/expressjs/compression', desc: 'Express middleware that compresses HTTP responses.', npm: ['compression'] },
  { slug: 'multer', name: 'Multer', cat: 'library', c: ['middleware', 'http'], docs: 'https://github.com/expressjs/multer', desc: 'Express middleware for multipart/form-data (file uploads).', npm: ['multer'] },
  { slug: 'swagger', name: 'Swagger / OpenAPI tooling', cat: 'tool', c: ['rest-api'], docs: null, desc: 'Generates or serves OpenAPI documentation for an HTTP API.', npm: ['swagger-ui-express', 'swagger-jsdoc', '@fastify/swagger'] },
  // --- configuration
  { slug: 'dotenv', name: 'dotenv', cat: 'library', c: ['configuration-and-environment'], docs: 'https://github.com/motdotla/dotenv', desc: 'Loads environment variables from a .env file into process.env.', npm: ['dotenv'] },
  { slug: 'cross-env', name: 'cross-env', cat: 'tool', c: ['configuration-and-environment'], docs: 'https://github.com/kentcdodds/cross-env', desc: 'Sets environment variables in npm scripts across platforms.', npm: ['cross-env'] },
  // --- validation
  { slug: 'zod', name: 'Zod', cat: 'library', c: ['input-validation', 'type-systems'], docs: 'https://zod.dev/', desc: 'TypeScript-first schema declaration and runtime validation library.', npm: ['zod'] },
  { slug: 'joi', name: 'Joi', cat: 'library', c: ['input-validation'], docs: 'https://joi.dev/', desc: 'Schema description language and data validator for JavaScript.', npm: ['joi', '@hapi/joi'] },
  { slug: 'yup', name: 'Yup', cat: 'library', c: ['input-validation'], docs: 'https://github.com/jquense/yup', desc: 'Schema builder for runtime value parsing and validation.', npm: ['yup'] },
  { slug: 'ajv', name: 'Ajv', cat: 'library', c: ['input-validation', 'json'], docs: 'https://ajv.js.org/', desc: 'JSON Schema validator for JavaScript.', npm: ['ajv'] },
  { slug: 'express-validator', name: 'express-validator', cat: 'library', c: ['input-validation', 'middleware'], docs: 'https://express-validator.github.io/docs/', desc: 'Validation and sanitization middleware for Express.', npm: ['express-validator'] },
  { slug: 'class-validator', name: 'class-validator', cat: 'library', c: ['input-validation'], docs: 'https://github.com/typestack/class-validator', desc: 'Decorator-based validation of class instances.', npm: ['class-validator'] },
  { slug: 'valibot', name: 'Valibot', cat: 'library', c: ['input-validation'], docs: 'https://valibot.dev/', desc: 'Modular schema validation library for TypeScript.', npm: ['valibot'] },
  { slug: 'typebox', name: 'TypeBox', cat: 'library', c: ['input-validation', 'json'], docs: 'https://github.com/sinclairzx81/typebox', desc: 'JSON Schema type builder with static TypeScript inference.', npm: ['@sinclair/typebox'] },
  // --- databases / ORMs
  { slug: 'better-sqlite3', name: 'better-sqlite3', cat: 'database', c: ['sqlite', 'sql', 'relational-databases'], docs: 'https://github.com/WiseLibs/better-sqlite3', desc: 'Synchronous SQLite driver for Node.js.', npm: ['better-sqlite3'] },
  { slug: 'sqlite3', name: 'sqlite3 (Node.js)', cat: 'database', c: ['sqlite', 'sql', 'relational-databases'], docs: 'https://github.com/TryGhost/node-sqlite3', desc: 'Asynchronous, callback-based SQLite driver for Node.js (and the "sqlite" promise wrapper).', npm: ['sqlite3', 'sqlite'] },
  { slug: 'pg', name: 'node-postgres (pg)', cat: 'database', c: ['relational-databases', 'sql'], docs: 'https://node-postgres.com/', desc: 'PostgreSQL client for Node.js.', npm: ['pg', 'pg-pool'] },
  { slug: 'postgres-js', name: 'Postgres.js', cat: 'database', c: ['relational-databases', 'sql'], docs: 'https://github.com/porsager/postgres', desc: 'PostgreSQL client for Node.js using tagged-template queries.', npm: ['postgres'] },
  { slug: 'mysql2', name: 'mysql2', cat: 'database', c: ['relational-databases', 'sql'], docs: 'https://github.com/sidorares/node-mysql2', desc: 'MySQL client for Node.js with prepared statements and promises.', npm: ['mysql2'] },
  { slug: 'mysql', name: 'mysql (Node.js)', cat: 'database', c: ['relational-databases', 'sql'], docs: 'https://github.com/mysqljs/mysql', desc: 'Older MySQL client for Node.js.', npm: ['mysql'] },
  { slug: 'mssql', name: 'mssql', cat: 'database', c: ['relational-databases', 'sql'], docs: 'https://github.com/tediousjs/node-mssql', desc: 'Microsoft SQL Server client for Node.js.', npm: ['mssql', 'tedious'] },
  { slug: 'prisma', name: 'Prisma', cat: 'database', c: ['orm', 'relational-databases'], docs: 'https://www.prisma.io/docs', desc: 'Type-safe ORM for Node.js/TypeScript driven by a schema file.', npm: ['prisma', '@prisma/client'] },
  { slug: 'sequelize', name: 'Sequelize', cat: 'database', c: ['orm', 'relational-databases'], docs: 'https://sequelize.org/', desc: 'Promise-based ORM for Node.js.', npm: ['sequelize'] },
  { slug: 'typeorm', name: 'TypeORM', cat: 'database', c: ['orm', 'relational-databases'], docs: 'https://typeorm.io/', desc: 'Decorator-based ORM for TypeScript and JavaScript.', npm: ['typeorm'] },
  { slug: 'drizzle-orm', name: 'Drizzle ORM', cat: 'database', c: ['orm', 'sql', 'relational-databases'], docs: 'https://orm.drizzle.team/', desc: 'Lightweight SQL-like TypeScript ORM.', npm: ['drizzle-orm', 'drizzle-kit'] },
  { slug: 'kysely', name: 'Kysely', cat: 'database', c: ['sql', 'relational-databases'], docs: 'https://kysely.dev/', desc: 'Type-safe SQL query builder for TypeScript.', npm: ['kysely'] },
  { slug: 'knex', name: 'Knex.js', cat: 'database', c: ['sql', 'relational-databases'], docs: 'https://knexjs.org/', desc: 'SQL query builder and migration tool for Node.js.', npm: ['knex'] },
  { slug: 'mikro-orm', name: 'MikroORM', cat: 'database', c: ['orm', 'relational-databases'], docs: 'https://mikro-orm.io/', desc: 'TypeScript ORM based on Data Mapper, Unit of Work and Identity Map.', npmScopes: ['@mikro-orm'] },
  { slug: 'mongoose', name: 'Mongoose', cat: 'database', c: [], docs: 'https://mongoosejs.com/docs/', desc: 'MongoDB object-document mapper (ODM) for Node.js.', npm: ['mongoose'] },
  { slug: 'mongodb', name: 'MongoDB driver', cat: 'database', c: [], docs: null, desc: 'Official MongoDB driver (document database client).', npm: ['mongodb'], pypi: ['pymongo', 'motor'] },
  { slug: 'redis', name: 'Redis client', cat: 'database', c: ['key-value-stores'], docs: 'https://redis.io/docs/', desc: 'Client for Redis, an in-memory key-value data store.', npm: ['redis'], pypi: ['redis'] },
  { slug: 'ioredis', name: 'ioredis', cat: 'database', c: ['key-value-stores'], docs: 'https://github.com/redis/ioredis', desc: 'Full-featured Redis client for Node.js.', npm: ['ioredis'] },
  { slug: 'supabase', name: 'Supabase client', cat: 'database', c: ['relational-databases'], docs: 'https://supabase.com/docs', desc: 'Client for Supabase (hosted Postgres with auth and storage).', npm: ['@supabase/supabase-js'], pypi: ['supabase'] },
  { slug: 'firebase', name: 'Firebase', cat: 'database', c: [], docs: 'https://firebase.google.com/docs', desc: 'Google app platform SDK (Firestore, auth, hosting).', npm: ['firebase', 'firebase-admin'], pypi: ['firebase-admin'], imports: ['firebase_admin'] },
  { slug: 'neo4j', name: 'Neo4j driver', cat: 'database', c: ['graphs-and-graph-theory'], docs: 'https://neo4j.com/docs/', desc: 'Client for the Neo4j graph database.', npm: ['neo4j-driver'], pypi: ['neo4j'] },
  { slug: 'duckdb', name: 'DuckDB', cat: 'database', c: ['sql', 'relational-databases'], docs: 'https://duckdb.org/docs/', desc: 'In-process analytical SQL database.', npm: ['duckdb', '@duckdb/node-api'], pypi: ['duckdb'] },
  { slug: 'elasticsearch', name: 'Elasticsearch client', cat: 'database', c: [], docs: null, desc: 'Client for Elasticsearch (search and analytics engine).', npm: ['@elastic/elasticsearch'], pypi: ['elasticsearch'] },
  { slug: 'opensearch', name: 'OpenSearch client', cat: 'database', c: [], docs: null, desc: 'Client for OpenSearch (search and analytics engine).', npm: ['@opensearch-project/opensearch'], pypi: ['opensearch-py'], imports: ['opensearchpy'] },
  // --- queues / streaming / cloud
  { slug: 'kafkajs', name: 'KafkaJS', cat: 'library', c: ['message-brokers'], docs: 'https://kafka.js.org/', desc: 'Apache Kafka client for Node.js.', npm: ['kafkajs'] },
  { slug: 'bullmq', name: 'BullMQ', cat: 'library', c: ['queues-and-backpressure'], docs: 'https://docs.bullmq.io/', desc: 'Redis-backed job queue for Node.js.', npm: ['bullmq'] },
  { slug: 'bull', name: 'Bull', cat: 'library', c: ['queues-and-backpressure'], docs: 'https://github.com/OptimalBits/bull', desc: 'Redis-backed job queue for Node.js (predecessor of BullMQ).', npm: ['bull'] },
  { slug: 'amqplib', name: 'amqplib', cat: 'library', c: ['message-brokers'], docs: 'https://amqp-node.github.io/amqplib/', desc: 'AMQP 0-9-1 (RabbitMQ) client for Node.js.', npm: ['amqplib'] },
  { slug: 'nats', name: 'NATS client', cat: 'library', c: ['message-brokers'], docs: 'https://docs.nats.io/', desc: 'Client for the NATS messaging system.', npm: ['nats'], pypi: ['nats-py'], imports: ['nats'] },
  { slug: 'aws-sdk-js', name: 'AWS SDK for JavaScript', cat: 'library', c: [], docs: 'https://docs.aws.amazon.com/sdk-for-javascript/', desc: 'Clients for Amazon Web Services APIs.', npm: ['aws-sdk'], npmScopes: ['@aws-sdk'] },
  { slug: 'google-cloud-node', name: 'Google Cloud client libraries (Node.js)', cat: 'library', c: [], docs: 'https://cloud.google.com/nodejs/docs', desc: 'Clients for Google Cloud services.', npmScopes: ['@google-cloud'] },
  { slug: 'azure-sdk-js', name: 'Azure SDK for JavaScript', cat: 'library', c: [], docs: 'https://learn.microsoft.com/en-us/azure/developer/javascript/', desc: 'Clients for Microsoft Azure services.', npmScopes: ['@azure'] },
  { slug: 'rxjs', name: 'RxJS', cat: 'library', c: ['event-driven-architecture', 'asynchronous-programming'], docs: 'https://rxjs.dev/', desc: 'Reactive programming with observable event streams.', npm: ['rxjs'] },
  { slug: 'eventemitter3', name: 'EventEmitter3', cat: 'library', c: ['event-driven-architecture'], docs: 'https://github.com/primus/eventemitter3', desc: 'Fast EventEmitter implementation for Node.js and browsers.', npm: ['eventemitter3'] },
  { slug: 'node-cron', name: 'node-cron', cat: 'library', c: [], docs: null, desc: 'Cron-syntax task scheduler for Node.js.', npm: ['node-cron', 'cron'] },
  // --- React / frontend
  { slug: 'react', name: 'React', cat: 'framework', c: ['react-components'], docs: 'https://react.dev/', desc: 'Library for building user interfaces from components.', npm: ['react', 'react-dom'] },
  { slug: 'react-router', name: 'React Router', cat: 'library', c: ['single-page-applications'], docs: 'https://reactrouter.com/', desc: 'Client-side routing for React applications.', npm: ['react-router', 'react-router-dom'] },
  { slug: 'tanstack-query', name: 'TanStack Query', cat: 'library', c: ['fetch-and-ajax', 'caching', 'react-hooks'], docs: 'https://tanstack.com/query/latest', desc: 'Server-state fetching and caching with React hooks (useQuery).', npm: ['@tanstack/react-query', 'react-query'] },
  { slug: 'swr', name: 'SWR', cat: 'library', c: ['fetch-and-ajax', 'caching', 'react-hooks'], docs: 'https://swr.vercel.app/', desc: 'React hooks for data fetching with stale-while-revalidate caching.', npm: ['swr'] },
  { slug: 'redux', name: 'Redux', cat: 'library', c: [], docs: 'https://redux.js.org/', desc: 'Predictable global state container for JavaScript apps.', npm: ['redux', 'react-redux'] },
  { slug: 'redux-toolkit', name: 'Redux Toolkit', cat: 'library', c: [], docs: 'https://redux-toolkit.js.org/', desc: 'Official, batteries-included toolset for Redux.', npm: ['@reduxjs/toolkit'] },
  { slug: 'zustand', name: 'Zustand', cat: 'library', c: ['react-hooks'], docs: 'https://github.com/pmndrs/zustand', desc: 'Small hook-based state management for React.', npm: ['zustand'] },
  { slug: 'jotai', name: 'Jotai', cat: 'library', c: ['react-hooks'], docs: 'https://jotai.org/', desc: 'Atomic state management for React via hooks.', npm: ['jotai'] },
  { slug: 'mobx', name: 'MobX', cat: 'library', c: [], docs: 'https://mobx.js.org/', desc: 'Observable-based state management.', npm: ['mobx', 'mobx-react', 'mobx-react-lite'] },
  { slug: 'styled-components', name: 'styled-components', cat: 'library', c: ['react-components'], docs: 'https://styled-components.com/', desc: 'CSS-in-JS styling for React components.', npm: ['styled-components'] },
  { slug: 'emotion', name: 'Emotion', cat: 'library', c: [], docs: 'https://emotion.sh/docs/introduction', desc: 'CSS-in-JS library.', npmScopes: ['@emotion'] },
  { slug: 'tailwindcss', name: 'Tailwind CSS', cat: 'library', c: [], docs: 'https://tailwindcss.com/docs', desc: 'Utility-first CSS framework.', npm: ['tailwindcss'] },
  { slug: 'mui', name: 'MUI (Material UI)', cat: 'library', c: ['react-components'], docs: 'https://mui.com/', desc: 'React component library implementing Material Design.', npmScopes: ['@mui'] },
  { slug: 'chakra-ui', name: 'Chakra UI', cat: 'library', c: ['react-components'], docs: 'https://chakra-ui.com/', desc: 'Accessible React component library.', npmScopes: ['@chakra-ui'] },
  { slug: 'radix-ui', name: 'Radix UI', cat: 'library', c: ['react-components'], docs: 'https://www.radix-ui.com/', desc: 'Unstyled, accessible React UI primitives.', npmScopes: ['@radix-ui'] },
  { slug: 'react-hook-form', name: 'React Hook Form', cat: 'library', c: ['react-hooks', 'input-validation'], docs: 'https://react-hook-form.com/', desc: 'Form state and validation for React via hooks.', npm: ['react-hook-form'] },
  { slug: 'formik', name: 'Formik', cat: 'library', c: ['input-validation'], docs: 'https://formik.org/', desc: 'Form state management for React.', npm: ['formik'] },
  { slug: 'react-flow', name: 'React Flow', cat: 'library', c: ['react-components', 'graphs-and-graph-theory'], docs: 'https://reactflow.dev/', desc: 'React library for node-and-edge graph editors and diagrams.', npm: ['@xyflow/react', 'reactflow'] },
  { slug: 'elkjs', name: 'ELK.js', cat: 'library', c: ['graphs-and-graph-theory'], docs: 'https://github.com/kieler/elkjs', desc: 'Eclipse Layout Kernel automatic graph layout in JavaScript.', npm: ['elkjs'] },
  { slug: 'vue', name: 'Vue', cat: 'framework', c: [], docs: 'https://vuejs.org/', desc: 'Progressive framework for building user interfaces.', npm: ['vue'] },
  { slug: 'vue-router', name: 'Vue Router', cat: 'library', c: ['single-page-applications'], docs: 'https://router.vuejs.org/', desc: 'Client-side routing for Vue applications.', npm: ['vue-router'] },
  { slug: 'pinia', name: 'Pinia', cat: 'library', c: [], docs: 'https://pinia.vuejs.org/', desc: 'State management for Vue.', npm: ['pinia'] },
  { slug: 'angular', name: 'Angular', cat: 'framework', c: ['dependency-injection', 'single-page-applications'], docs: 'https://angular.dev/', desc: 'Component framework with built-in dependency injection and routing.', npmScopes: ['@angular'] },
  { slug: 'svelte', name: 'Svelte', cat: 'framework', c: [], docs: 'https://svelte.dev/', desc: 'Compiler-based UI framework.', npm: ['svelte'] },
  { slug: 'solid', name: 'SolidJS', cat: 'framework', c: [], docs: null, desc: 'Reactive UI library with fine-grained signals.', npm: ['solid-js'] },
  { slug: 'preact', name: 'Preact', cat: 'framework', c: ['react-components'], docs: 'https://preactjs.com/', desc: 'Small React-compatible UI library.', npm: ['preact'] },
  { slug: 'jquery', name: 'jQuery', cat: 'library', c: ['dom-and-events'], docs: 'https://api.jquery.com/', desc: 'DOM manipulation, events and AJAX helper library.', npm: ['jquery'] },
  { slug: 'd3', name: 'D3', cat: 'library', c: [], docs: 'https://d3js.org/', desc: 'Data-driven document manipulation and visualization.', npm: ['d3'] },
  { slug: 'chartjs', name: 'Chart.js', cat: 'library', c: [], docs: 'https://www.chartjs.org/docs/', desc: 'Canvas-based charting library.', npm: ['chart.js', 'react-chartjs-2'] },
  { slug: 'threejs', name: 'three.js', cat: 'library', c: [], docs: 'https://threejs.org/docs/', desc: '3D graphics library for WebGL.', npm: ['three'] },
  { slug: 'codemirror', name: 'CodeMirror', cat: 'library', c: [], docs: 'https://codemirror.net/', desc: 'In-browser code editor component.', npm: ['codemirror'], npmScopes: ['@codemirror'] },
  // --- HTTP clients / APIs
  { slug: 'axios', name: 'Axios', cat: 'library', c: ['fetch-and-ajax', 'http'], docs: 'https://axios-http.com/', desc: 'Promise-based HTTP client for browsers and Node.js.', npm: ['axios'] },
  { slug: 'node-fetch', name: 'node-fetch', cat: 'library', c: ['fetch-and-ajax', 'http'], docs: 'https://github.com/node-fetch/node-fetch', desc: 'Fetch API implementation for older Node.js versions.', npm: ['node-fetch', 'cross-fetch', 'isomorphic-fetch'] },
  { slug: 'got', name: 'Got', cat: 'library', c: ['http'], docs: 'https://github.com/sindresorhus/got', desc: 'HTTP request library for Node.js.', npm: ['got'] },
  { slug: 'ky', name: 'Ky', cat: 'library', c: ['fetch-and-ajax', 'http'], docs: 'https://github.com/sindresorhus/ky', desc: 'Tiny HTTP client based on the Fetch API.', npm: ['ky'] },
  { slug: 'superagent', name: 'SuperAgent', cat: 'library', c: ['http'], docs: 'https://github.com/ladjs/superagent', desc: 'HTTP client for Node.js and browsers.', npm: ['superagent'] },
  { slug: 'undici', name: 'undici', cat: 'library', c: ['http'], docs: 'https://github.com/nodejs/undici', desc: 'HTTP/1.1 client written for Node.js (powers built-in fetch).', npm: ['undici'] },
  { slug: 'graphql', name: 'GraphQL', cat: 'protocol', c: ['http'], docs: 'https://graphql.org/', desc: 'Query language and runtime for APIs.', npm: ['graphql'], pypi: ['graphql-core', 'strawberry-graphql'], imports: ['graphql', 'strawberry'] },
  { slug: 'apollo', name: 'Apollo GraphQL', cat: 'library', c: ['http'], docs: 'https://www.apollographql.com/docs/', desc: 'GraphQL client and server libraries.', npm: ['apollo-server', 'apollo-server-express'], npmScopes: ['@apollo'] },
  { slug: 'trpc', name: 'tRPC', cat: 'library', c: ['client-server-model', 'type-systems'], docs: 'https://trpc.io/', desc: 'End-to-end type-safe remote procedure calls for TypeScript.', npmScopes: ['@trpc'] },
  { slug: 'grpc', name: 'gRPC', cat: 'protocol', c: ['client-server-model'], docs: 'https://grpc.io/docs/', desc: 'High-performance RPC framework using Protocol Buffers.', npmScopes: ['@grpc'], pypi: ['grpcio', 'grpcio-tools'], imports: ['grpc'] },
  // --- testing
  { slug: 'jest', name: 'Jest', cat: 'testing', c: ['unit-testing'], docs: 'https://jestjs.io/', desc: 'JavaScript test runner with assertions and built-in mocking.', npm: ['jest', 'ts-jest', '@jest/globals'] },
  { slug: 'vitest', name: 'Vitest', cat: 'testing', c: ['unit-testing'], docs: 'https://vitest.dev/', desc: 'Vite-native test runner with a Jest-compatible API.', npm: ['vitest'] },
  { slug: 'mocha', name: 'Mocha', cat: 'testing', c: ['unit-testing'], docs: 'https://mochajs.org/', desc: 'JavaScript test framework for Node.js and browsers.', npm: ['mocha'] },
  { slug: 'chai', name: 'Chai', cat: 'testing', c: ['unit-testing'], docs: 'https://www.chaijs.com/', desc: 'Assertion library (should/expect/assert).', npm: ['chai'] },
  { slug: 'ava', name: 'AVA', cat: 'testing', c: ['unit-testing'], docs: 'https://github.com/avajs/ava', desc: 'Concurrent test runner for Node.js.', npm: ['ava'] },
  { slug: 'sinon', name: 'Sinon.JS', cat: 'testing', c: ['test-doubles'], docs: 'https://sinonjs.org/', desc: 'Standalone spies, stubs and mocks for JavaScript.', npm: ['sinon'] },
  { slug: 'supertest', name: 'SuperTest', cat: 'testing', c: ['integration-testing', 'http'], docs: 'https://github.com/ladjs/supertest', desc: 'HTTP assertions against an in-process server (often Express).', npm: ['supertest'] },
  { slug: 'testing-library', name: 'Testing Library', cat: 'testing', c: ['unit-testing'], docs: 'https://testing-library.com/', desc: 'User-centric DOM/component testing utilities.', npmScopes: ['@testing-library'] },
  { slug: 'cypress', name: 'Cypress', cat: 'testing', c: ['integration-testing'], docs: 'https://docs.cypress.io/', desc: 'End-to-end browser testing framework.', npm: ['cypress'] },
  { slug: 'playwright', name: 'Playwright', cat: 'testing', c: ['integration-testing'], docs: 'https://playwright.dev/', desc: 'Cross-browser automation and end-to-end testing.', npm: ['playwright', '@playwright/test'], pypi: ['playwright'] },
  { slug: 'puppeteer', name: 'Puppeteer', cat: 'tool', c: [], docs: 'https://pptr.dev/', desc: 'Headless Chrome automation API.', npm: ['puppeteer', 'puppeteer-core'] },
  { slug: 'nock', name: 'Nock', cat: 'testing', c: ['test-doubles', 'http'], docs: 'https://github.com/nock/nock', desc: 'HTTP server mocking for Node.js tests.', npm: ['nock'] },
  { slug: 'msw', name: 'Mock Service Worker', cat: 'testing', c: ['test-doubles', 'fetch-and-ajax'], docs: 'https://mswjs.io/', desc: 'API mocking by intercepting network requests.', npm: ['msw'] },
  { slug: 'istanbul', name: 'Istanbul / c8 coverage', cat: 'testing', c: ['unit-testing'], docs: null, desc: 'Code-coverage reporting for JavaScript test runs.', npm: ['nyc', 'c8', '@vitest/coverage-v8', '@vitest/coverage-istanbul'] },
  // --- build tooling
  { slug: 'ts-node', name: 'ts-node', cat: 'build', c: ['type-systems'], docs: null, desc: 'Runs TypeScript directly on Node.js.', npm: ['ts-node'] },
  { slug: 'tsx', name: 'tsx', cat: 'build', c: ['type-systems'], docs: null, desc: 'Runs TypeScript/ESM files on Node.js via esbuild.', npm: ['tsx'] },
  { slug: 'esbuild', name: 'esbuild', cat: 'build', c: [], docs: 'https://esbuild.github.io/', desc: 'Very fast JavaScript/TypeScript bundler and minifier.', npm: ['esbuild'] },
  { slug: 'vite', name: 'Vite', cat: 'build', c: [], docs: 'https://vite.dev/', desc: 'Frontend dev server and build tool.', npm: ['vite', '@vitejs/plugin-react'] },
  { slug: 'webpack', name: 'webpack', cat: 'build', c: [], docs: 'https://webpack.js.org/', desc: 'Module bundler for JavaScript applications.', npm: ['webpack', 'webpack-cli', 'webpack-dev-server'] },
  { slug: 'rollup', name: 'Rollup', cat: 'build', c: [], docs: 'https://rollupjs.org/', desc: 'ES module bundler.', npm: ['rollup'] },
  { slug: 'parcel', name: 'Parcel', cat: 'build', c: [], docs: 'https://parceljs.org/', desc: 'Zero-configuration web bundler.', npm: ['parcel'] },
  { slug: 'babel', name: 'Babel', cat: 'build', c: [], docs: 'https://babeljs.io/', desc: 'JavaScript compiler/transpiler.', npmScopes: ['@babel'] },
  { slug: 'swc', name: 'SWC', cat: 'build', c: [], docs: 'https://swc.rs/', desc: 'Rust-based JavaScript/TypeScript compiler.', npm: ['@swc/core'] },
  { slug: 'eslint', name: 'ESLint', cat: 'tool', c: [], docs: 'https://eslint.org/', desc: 'Pluggable JavaScript/TypeScript linter.', npm: ['eslint'], npmScopes: ['@typescript-eslint'] },
  { slug: 'prettier', name: 'Prettier', cat: 'tool', c: [], docs: 'https://prettier.io/', desc: 'Opinionated code formatter.', npm: ['prettier'] },
  { slug: 'nodemon', name: 'nodemon', cat: 'tool', c: ['nodejs-runtime'], docs: 'https://nodemon.io/', desc: 'Restarts a Node.js app when files change (development).', npm: ['nodemon'] },
  { slug: 'concurrently', name: 'concurrently', cat: 'tool', c: [], docs: 'https://github.com/open-cli-tools/concurrently', desc: 'Runs several commands in parallel (npm scripts).', npm: ['concurrently', 'npm-run-all'] },
  { slug: 'pm2', name: 'PM2', cat: 'tool', c: ['nodejs-runtime'], docs: 'https://pm2.keymetrics.io/', desc: 'Production process manager for Node.js.', npm: ['pm2'] },
  { slug: 'lerna', name: 'Lerna', cat: 'build', c: ['monorepos'], docs: 'https://lerna.js.org/', desc: 'Tool for managing and publishing multi-package repositories.', npm: ['lerna'] },
  { slug: 'nx', name: 'Nx', cat: 'build', c: ['monorepos'], docs: 'https://nx.dev/', desc: 'Monorepo build system with task graph and caching.', npm: ['nx'], npmScopes: ['@nx', '@nrwl'] },
  { slug: 'turborepo', name: 'Turborepo', cat: 'build', c: ['monorepos'], docs: null, desc: 'Monorepo task runner with caching.', npm: ['turbo'] },
  { slug: 'husky', name: 'Husky', cat: 'tool', c: [], docs: 'https://typicode.github.io/husky/', desc: 'Git hooks manager.', npm: ['husky', 'lint-staged'] },
  // --- logging / observability
  { slug: 'winston', name: 'winston', cat: 'library', c: ['logging-and-observability'], docs: 'https://github.com/winstonjs/winston', desc: 'Multi-transport logging library for Node.js.', npm: ['winston'] },
  { slug: 'pino', name: 'Pino', cat: 'library', c: ['logging-and-observability'], docs: 'https://getpino.io/', desc: 'Low-overhead structured JSON logger for Node.js.', npm: ['pino', 'pino-http', 'pino-pretty'] },
  { slug: 'bunyan', name: 'Bunyan', cat: 'library', c: ['logging-and-observability'], docs: 'https://github.com/trentm/node-bunyan', desc: 'JSON logging library for Node.js.', npm: ['bunyan'] },
  { slug: 'debug', name: 'debug', cat: 'library', c: ['logging-and-observability'], docs: 'https://github.com/debug-js/debug', desc: 'Namespaced debug logging toggled by the DEBUG environment variable.', npm: ['debug'] },
  { slug: 'sentry', name: 'Sentry SDK', cat: 'library', c: ['logging-and-observability', 'error-handling'], docs: 'https://docs.sentry.io/', desc: 'Error and performance monitoring client.', npmScopes: ['@sentry'], pypi: ['sentry-sdk'], imports: ['sentry_sdk'] },
  { slug: 'opentelemetry', name: 'OpenTelemetry', cat: 'library', c: ['logging-and-observability'], docs: 'https://opentelemetry.io/docs/', desc: 'Vendor-neutral tracing, metrics and logs instrumentation.', npmScopes: ['@opentelemetry'], pypiPrefixes: ['opentelemetry-'], imports: ['opentelemetry'] },
  { slug: 'prometheus-client', name: 'Prometheus client', cat: 'library', c: ['logging-and-observability'], docs: 'https://prometheus.io/docs/introduction/overview/', desc: 'Exposes application metrics for Prometheus scraping.', npm: ['prom-client'], pypi: ['prometheus-client'] },
  // --- auth / security
  { slug: 'passport', name: 'Passport', cat: 'library', c: ['authentication', 'middleware'], docs: 'https://www.passportjs.org/', desc: 'Authentication middleware for Node.js with pluggable strategies.', npm: ['passport', 'passport-local', 'passport-jwt'] },
  { slug: 'jsonwebtoken', name: 'jsonwebtoken', cat: 'library', c: ['authentication'], docs: 'https://github.com/auth0/node-jsonwebtoken', desc: 'JSON Web Token signing and verification for Node.js.', npm: ['jsonwebtoken'] },
  { slug: 'jose', name: 'jose', cat: 'library', c: ['authentication'], docs: 'https://github.com/panva/jose', desc: 'JWT/JWS/JWE implementation for JavaScript runtimes.', npm: ['jose'] },
  { slug: 'openid-client', name: 'openid-client', cat: 'library', c: ['authentication'], docs: 'https://github.com/panva/openid-client', desc: 'OAuth 2.0 / OpenID Connect client.', npm: ['openid-client'] },
  { slug: 'bcrypt', name: 'bcrypt', cat: 'library', c: ['authentication'], docs: null, desc: 'Password hashing with the bcrypt algorithm.', npm: ['bcrypt', 'bcryptjs'], pypi: ['bcrypt'] },
  { slug: 'argon2', name: 'Argon2', cat: 'library', c: ['authentication'], docs: null, desc: 'Password hashing with the Argon2 algorithm.', npm: ['argon2'], pypi: ['argon2-cffi'], imports: ['argon2'] },
  { slug: 'authjs', name: 'Auth.js (NextAuth)', cat: 'library', c: ['authentication'], docs: 'https://authjs.dev/', desc: 'Authentication library for web frameworks (formerly NextAuth.js).', npm: ['next-auth', '@auth/core'] },
  { slug: 'dompurify', name: 'DOMPurify', cat: 'library', c: ['cross-site-scripting'], docs: 'https://github.com/cure53/DOMPurify', desc: 'XSS sanitizer for HTML.', npm: ['dompurify', 'isomorphic-dompurify'] },
  { slug: 'sanitize-html', name: 'sanitize-html', cat: 'library', c: ['cross-site-scripting'], docs: 'https://github.com/apostrophecms/sanitize-html', desc: 'HTML sanitizer with an allow-list of tags and attributes.', npm: ['sanitize-html'] },
  // --- utilities
  { slug: 'lodash', name: 'Lodash', cat: 'library', c: [], docs: 'https://lodash.com/docs/', desc: 'General-purpose utility functions for JavaScript.', npm: ['lodash', 'lodash-es', 'underscore'] },
  { slug: 'dayjs', name: 'Day.js', cat: 'library', c: [], docs: 'https://day.js.org/', desc: 'Small date manipulation library.', npm: ['dayjs'] },
  { slug: 'moment', name: 'Moment.js', cat: 'library', c: [], docs: 'https://momentjs.com/docs/', desc: 'Legacy date/time library (in maintenance mode).', npm: ['moment', 'moment-timezone'] },
  { slug: 'date-fns', name: 'date-fns', cat: 'library', c: [], docs: 'https://date-fns.org/', desc: 'Modular date utility functions.', npm: ['date-fns'] },
  { slug: 'uuid', name: 'uuid', cat: 'library', c: [], docs: 'https://github.com/uuidjs/uuid', desc: 'RFC-compliant UUID generation.', npm: ['uuid', 'nanoid'] },
  { slug: 'commander', name: 'Commander.js', cat: 'library', c: ['cli-applications'], docs: 'https://github.com/tj/commander.js', desc: 'Command-line argument parsing for Node.js.', npm: ['commander'] },
  { slug: 'yargs', name: 'yargs', cat: 'library', c: ['cli-applications'], docs: 'https://yargs.js.org/', desc: 'Command-line argument parser for Node.js.', npm: ['yargs'] },
  { slug: 'inquirer', name: 'Inquirer.js', cat: 'library', c: ['cli-applications'], docs: 'https://github.com/SBoudrias/Inquirer.js', desc: 'Interactive command-line prompts.', npm: ['inquirer', '@inquirer/prompts'] },
  { slug: 'chalk', name: 'chalk', cat: 'library', c: ['cli-applications'], docs: 'https://github.com/chalk/chalk', desc: 'Terminal string styling.', npm: ['chalk', 'ora', 'picocolors'] },
  { slug: 'p-retry', name: 'p-retry', cat: 'library', c: ['retries-and-backoff'], docs: 'https://github.com/sindresorhus/p-retry', desc: 'Retries a promise-returning function with exponential backoff.', npm: ['p-retry'] },
  { slug: 'async-retry', name: 'async-retry', cat: 'library', c: ['retries-and-backoff'], docs: 'https://github.com/vercel/async-retry', desc: 'Retrying of async functions with backoff.', npm: ['async-retry', 'retry'] },
  { slug: 'axios-retry', name: 'axios-retry', cat: 'library', c: ['retries-and-backoff', 'http'], docs: 'https://github.com/softonic/axios-retry', desc: 'Automatic retries for axios requests.', npm: ['axios-retry'] },
  { slug: 'p-limit', name: 'p-limit', cat: 'library', c: ['asynchronous-programming', 'queues-and-backpressure'], docs: 'https://github.com/sindresorhus/p-limit', desc: 'Limits how many promise-returning functions run concurrently.', npm: ['p-limit'] },
  { slug: 'p-queue', name: 'p-queue', cat: 'library', c: ['queues-and-backpressure', 'asynchronous-programming'], docs: 'https://github.com/sindresorhus/p-queue', desc: 'Promise queue with concurrency control.', npm: ['p-queue'] },
  { slug: 'bottleneck', name: 'Bottleneck', cat: 'library', c: ['rate-limiting'], docs: 'https://github.com/SGrondin/bottleneck', desc: 'Task scheduler and rate limiter.', npm: ['bottleneck'] },
  { slug: 'lru-cache', name: 'lru-cache', cat: 'library', c: ['caching', 'data-structures'], docs: 'https://github.com/isaacs/node-lru-cache', desc: 'Least-recently-used in-memory cache for Node.js.', npm: ['lru-cache', 'quick-lru'] },
  { slug: 'node-cache', name: 'node-cache', cat: 'library', c: ['caching'], docs: 'https://github.com/node-cache/node-cache', desc: 'Simple in-memory cache with TTL for Node.js.', npm: ['node-cache', 'memory-cache'] },
  { slug: 'keyv', name: 'Keyv', cat: 'library', c: ['caching', 'key-value-stores'], docs: 'https://github.com/jaredwray/keyv', desc: 'Key-value storage with TTL and pluggable backends.', npm: ['keyv', 'cache-manager'] },
  { slug: 'cheerio', name: 'Cheerio', cat: 'library', c: [], docs: 'https://cheerio.js.org/', desc: 'Server-side HTML parsing with a jQuery-like API.', npm: ['cheerio'] },
  { slug: 'jsdom', name: 'jsdom', cat: 'library', c: ['dom-and-events'], docs: 'https://github.com/jsdom/jsdom', desc: 'JavaScript implementation of the DOM for Node.js (often in tests).', npm: ['jsdom', 'happy-dom'] },
  { slug: 'marked', name: 'Marked', cat: 'library', c: [], docs: 'https://marked.js.org/', desc: 'Markdown parser and compiler.', npm: ['marked', 'markdown-it', 'react-markdown'] },
  { slug: 'js-yaml', name: 'YAML parser (JS)', cat: 'library', c: [], docs: null, desc: 'YAML parsing/serialization for JavaScript.', npm: ['js-yaml', 'yaml'] },
  { slug: 'nodemailer', name: 'Nodemailer', cat: 'library', c: [], docs: 'https://nodemailer.com/', desc: 'Sends email from Node.js.', npm: ['nodemailer'] },
  { slug: 'stripe', name: 'Stripe SDK', cat: 'library', c: [], docs: 'https://docs.stripe.com/', desc: 'Client for the Stripe payments API.', npm: ['stripe', '@stripe/stripe-js'], pypi: ['stripe'] },
  { slug: 'sharp', name: 'sharp', cat: 'library', c: [], docs: 'https://sharp.pixelplumbing.com/', desc: 'High-performance image processing for Node.js.', npm: ['sharp'] },
];

const AI_SEEDS: Seed[] = [
  { slug: 'anthropic-sdk', name: 'Anthropic SDK', cat: 'ai', c: ['large-language-models'], docs: 'https://docs.anthropic.com/', desc: 'Official client for the Anthropic Claude API.', npm: ['@anthropic-ai/sdk'], pypi: ['anthropic'] },
  { slug: 'openai-sdk', name: 'OpenAI SDK', cat: 'ai', c: ['large-language-models'], docs: 'https://platform.openai.com/docs', desc: 'Official client for the OpenAI API.', npm: ['openai'], pypi: ['openai'] },
  { slug: 'google-genai', name: 'Google Gen AI SDK', cat: 'ai', c: ['large-language-models'], docs: 'https://ai.google.dev/', desc: 'Client for Google Gemini models.', npm: ['@google/generative-ai', '@google/genai'], pypi: ['google-generativeai', 'google-genai'], imports: ['google.generativeai', 'google.genai'] },
  { slug: 'cohere', name: 'Cohere SDK', cat: 'ai', c: ['large-language-models'], docs: 'https://docs.cohere.com/', desc: 'Client for Cohere language, embedding and rerank models.', npm: ['cohere-ai'], pypi: ['cohere'] },
  { slug: 'mistral', name: 'Mistral AI SDK', cat: 'ai', c: ['large-language-models'], docs: 'https://docs.mistral.ai/', desc: 'Client for Mistral AI models.', npm: ['@mistralai/mistralai'], pypi: ['mistralai'] },
  { slug: 'ollama', name: 'Ollama client', cat: 'ai', c: ['large-language-models'], docs: 'https://github.com/ollama/ollama', desc: 'Client for locally served open models via Ollama.', npm: ['ollama'], pypi: ['ollama'] },
  { slug: 'vercel-ai-sdk', name: 'AI SDK (Vercel)', cat: 'ai', c: ['large-language-models'], docs: null, desc: 'TypeScript toolkit for calling LLM providers and streaming responses.', npm: ['ai'], npmScopes: ['@ai-sdk'] },
  { slug: 'langchain', name: 'LangChain', cat: 'ai', c: ['large-language-models'], docs: null, desc: 'Framework of composable components for LLM applications.', npm: ['langchain'], pypi: ['langchain', 'langchain-core', 'langchain-community', 'langchain-openai', 'langchain-anthropic', 'langchain-text-splitters'], imports: ['langchain', 'langchain_core', 'langchain_community', 'langchain_openai', 'langchain_anthropic', 'langchain_text_splitters'] },
  { slug: 'langchain-js', name: 'LangChain.js packages', cat: 'ai', c: ['large-language-models'], docs: null, desc: 'Scoped LangChain.js integration packages.', npmScopes: ['@langchain'] },
  { slug: 'langgraph', name: 'LangGraph', cat: 'ai', c: ['agent-orchestration-graphs'], docs: null, desc: 'Library for stateful, graph-structured LLM agent workflows (nodes, edges, conditional transitions).', npm: ['@langchain/langgraph'], pypi: ['langgraph'] },
  { slug: 'llama-index', name: 'LlamaIndex', cat: 'ai', c: ['large-language-models'], docs: null, desc: 'Data framework for connecting LLMs to external data (indexing and retrieval).', pypi: ['llama-index', 'llama-index-core'], imports: ['llama_index'], npm: ['llamaindex'] },
  { slug: 'transformers', name: 'Hugging Face Transformers', cat: 'ai', c: ['machine-learning-basics'], docs: 'https://huggingface.co/docs/transformers', desc: 'Pretrained transformer models for text, vision and audio.', pypi: ['transformers'] },
  { slug: 'transformers-js', name: 'Transformers.js', cat: 'ai', c: ['machine-learning-basics'], docs: 'https://huggingface.co/docs/transformers.js', desc: 'Runs Hugging Face models in JavaScript (browser/Node).', npm: ['@huggingface/transformers', '@xenova/transformers'] },
  { slug: 'huggingface-hub', name: 'Hugging Face Hub client', cat: 'ai', c: [], docs: 'https://huggingface.co/docs/huggingface_hub', desc: 'Downloads and uploads models/datasets on the Hugging Face Hub.', pypi: ['huggingface-hub'], npm: ['@huggingface/hub', '@huggingface/inference'] },
  { slug: 'hf-datasets', name: 'Hugging Face Datasets', cat: 'ai', c: [], docs: 'https://huggingface.co/docs/datasets', desc: 'Dataset loading and processing library.', pypi: ['datasets'] },
  { slug: 'sentence-transformers', name: 'Sentence Transformers', cat: 'ai', c: ['embeddings'], docs: 'https://www.sbert.net/', desc: 'Computes dense text embeddings with pretrained models.', pypi: ['sentence-transformers'] },
  { slug: 'tiktoken', name: 'tiktoken', cat: 'ai', c: ['large-language-models'], docs: 'https://github.com/openai/tiktoken', desc: 'BPE tokenizer used to count tokens for OpenAI models.', pypi: ['tiktoken'], npm: ['tiktoken', 'js-tiktoken'] },
  { slug: 'instructor', name: 'Instructor', cat: 'ai', c: ['structured-outputs', 'large-language-models'], docs: null, desc: 'Structured (schema-validated) outputs from LLMs.', pypi: ['instructor'] },
  { slug: 'dspy', name: 'DSPy', cat: 'ai', c: ['prompt-engineering', 'large-language-models'], docs: null, desc: 'Framework for programming (and optimizing) LLM prompts as modules.', pypi: ['dspy', 'dspy-ai'] },
  { slug: 'ragas', name: 'Ragas', cat: 'ai', c: ['llm-evaluation'], docs: 'https://docs.ragas.io/', desc: 'Evaluation metrics for retrieval-augmented generation pipelines.', pypi: ['ragas'] },
  { slug: 'deepeval', name: 'DeepEval', cat: 'ai', c: ['llm-evaluation'], docs: null, desc: 'Unit-test style evaluation framework for LLM outputs.', pypi: ['deepeval'] },
  { slug: 'faiss', name: 'FAISS', cat: 'ai', c: ['vector-search'], docs: 'https://github.com/facebookresearch/faiss', desc: 'Library for efficient similarity search over dense vectors (exact and approximate indexes).', pypi: ['faiss-cpu', 'faiss-gpu'], imports: ['faiss'] },
  { slug: 'chroma', name: 'Chroma', cat: 'ai', c: ['vector-search'], docs: 'https://docs.trychroma.com/', desc: 'Open-source embedding / vector database.', npm: ['chromadb'], pypi: ['chromadb'] },
  { slug: 'pinecone', name: 'Pinecone', cat: 'ai', c: ['vector-search'], docs: 'https://docs.pinecone.io/', desc: 'Managed vector database client.', npm: ['@pinecone-database/pinecone'], pypi: ['pinecone', 'pinecone-client'] },
  { slug: 'qdrant', name: 'Qdrant', cat: 'ai', c: ['vector-search'], docs: 'https://qdrant.tech/documentation/', desc: 'Vector similarity search engine client.', npm: ['@qdrant/js-client-rest'], pypi: ['qdrant-client'] },
  { slug: 'weaviate', name: 'Weaviate', cat: 'ai', c: ['vector-search'], docs: null, desc: 'Vector database client.', npm: ['weaviate-client', 'weaviate-ts-client'], pypi: ['weaviate-client'], imports: ['weaviate'] },
  { slug: 'milvus', name: 'Milvus', cat: 'ai', c: ['vector-search'], docs: 'https://milvus.io/docs', desc: 'Vector database client.', npm: ['@zilliz/milvus2-sdk-node'], pypi: ['pymilvus'] },
  { slug: 'lancedb', name: 'LanceDB', cat: 'ai', c: ['vector-search'], docs: null, desc: 'Embedded vector database.', npm: ['@lancedb/lancedb', 'vectordb'], pypi: ['lancedb'] },
  { slug: 'pgvector', name: 'pgvector', cat: 'ai', c: ['vector-search', 'relational-databases'], docs: 'https://github.com/pgvector/pgvector', desc: 'Vector similarity search inside PostgreSQL.', npm: ['pgvector'], pypi: ['pgvector'] },
  { slug: 'hnswlib', name: 'hnswlib', cat: 'ai', c: ['approximate-nearest-neighbor', 'vector-search'], docs: 'https://github.com/nmslib/hnswlib', desc: 'HNSW approximate nearest-neighbour index.', npm: ['hnswlib-node'], pypi: ['hnswlib'] },
  { slug: 'annoy', name: 'Annoy', cat: 'ai', c: ['approximate-nearest-neighbor', 'vector-search'], docs: 'https://github.com/spotify/annoy', desc: 'Approximate nearest neighbours using random projection trees.', pypi: ['annoy'] },
  { slug: 'rank-bm25', name: 'rank_bm25', cat: 'ai', c: ['lexical-search-bm25'], docs: 'https://github.com/dorianbrown/rank_bm25', desc: 'BM25 ranking functions for lexical search.', pypi: ['rank-bm25'] },
];

const PYPI_SEEDS: Seed[] = [
  // --- web
  { slug: 'fastapi', name: 'FastAPI', cat: 'framework', c: ['python-web-frameworks', 'http'], docs: 'https://fastapi.tiangolo.com/', desc: 'Async Python web framework using type hints and Pydantic for validation.', pypi: ['fastapi'] },
  { slug: 'flask', name: 'Flask', cat: 'framework', c: ['python-web-frameworks', 'http'], docs: 'https://flask.palletsprojects.com/', desc: 'Lightweight WSGI web framework for Python.', pypi: ['flask'] },
  { slug: 'django', name: 'Django', cat: 'framework', c: ['python-web-frameworks', 'http'], docs: 'https://docs.djangoproject.com/', desc: 'Batteries-included Python web framework (ORM, admin, auth).', pypi: ['django'] },
  { slug: 'django-rest-framework', name: 'Django REST framework', cat: 'framework', c: ['python-web-frameworks', 'rest-api'], docs: 'https://www.django-rest-framework.org/', desc: 'Toolkit for building REST APIs on Django.', pypi: ['djangorestframework'], imports: ['rest_framework'] },
  { slug: 'starlette', name: 'Starlette', cat: 'framework', c: ['python-web-frameworks', 'http', 'asynchronous-programming'], docs: 'https://www.starlette.io/', desc: 'Lightweight ASGI framework/toolkit (underpins FastAPI).', pypi: ['starlette'] },
  { slug: 'uvicorn', name: 'Uvicorn', cat: 'tool', c: ['http', 'asynchronous-programming'], docs: 'https://www.uvicorn.org/', desc: 'ASGI web server for Python.', pypi: ['uvicorn'] },
  { slug: 'gunicorn', name: 'Gunicorn', cat: 'tool', c: ['http'], docs: 'https://docs.gunicorn.org/', desc: 'Pre-fork WSGI HTTP server for Python.', pypi: ['gunicorn'] },
  { slug: 'aiohttp', name: 'aiohttp', cat: 'framework', c: ['http', 'asynchronous-programming'], docs: 'https://docs.aiohttp.org/', desc: 'Async HTTP client/server for asyncio.', pypi: ['aiohttp'] },
  { slug: 'tornado', name: 'Tornado', cat: 'framework', c: ['python-web-frameworks', 'asynchronous-programming'], docs: 'https://www.tornadoweb.org/', desc: 'Async Python web framework and networking library.', pypi: ['tornado'] },
  { slug: 'sanic', name: 'Sanic', cat: 'framework', c: ['python-web-frameworks', 'asynchronous-programming'], docs: null, desc: 'Async Python web server and framework.', pypi: ['sanic'] },
  { slug: 'flask-cors', name: 'Flask-CORS', cat: 'library', c: ['cors'], docs: null, desc: 'CORS handling for Flask.', pypi: ['flask-cors'] },
  { slug: 'slowapi', name: 'SlowAPI', cat: 'library', c: ['rate-limiting'], docs: null, desc: 'Rate limiting for Starlette/FastAPI.', pypi: ['slowapi'] },
  { slug: 'streamlit', name: 'Streamlit', cat: 'framework', c: [], docs: 'https://docs.streamlit.io/', desc: 'Turns Python scripts into interactive data apps.', pypi: ['streamlit'] },
  { slug: 'gradio', name: 'Gradio', cat: 'framework', c: [], docs: 'https://www.gradio.app/docs', desc: 'Quick web UIs for ML models.', pypi: ['gradio'] },
  { slug: 'jinja2', name: 'Jinja', cat: 'library', c: [], docs: 'https://jinja.palletsprojects.com/', desc: 'Template engine for Python.', pypi: ['jinja2'] },
  { slug: 'websockets', name: 'websockets', cat: 'library', c: ['asynchronous-programming'], docs: 'https://websockets.readthedocs.io/', desc: 'WebSocket servers and clients on asyncio.', pypi: ['websockets'] },
  // --- validation / models
  { slug: 'pydantic', name: 'Pydantic', cat: 'library', c: ['input-validation', 'type-systems'], docs: 'https://docs.pydantic.dev/', desc: 'Data validation using Python type hints.', pypi: ['pydantic'] },
  { slug: 'pydantic-settings', name: 'pydantic-settings', cat: 'library', c: ['configuration-and-environment'], docs: 'https://docs.pydantic.dev/latest/concepts/pydantic_settings/', desc: 'Settings management from environment variables with Pydantic.', pypi: ['pydantic-settings'] },
  { slug: 'marshmallow', name: 'marshmallow', cat: 'library', c: ['input-validation'], docs: 'https://marshmallow.readthedocs.io/', desc: 'Object serialization and validation for Python.', pypi: ['marshmallow'] },
  { slug: 'jsonschema', name: 'jsonschema (Python)', cat: 'library', c: ['input-validation', 'json'], docs: 'https://python-jsonschema.readthedocs.io/', desc: 'JSON Schema validation for Python.', pypi: ['jsonschema'] },
  { slug: 'attrs', name: 'attrs', cat: 'library', c: ['classes-and-objects'], docs: 'https://www.attrs.org/', desc: 'Declarative classes without boilerplate.', pypi: ['attrs'], imports: ['attr'] },
  // --- databases
  { slug: 'sqlalchemy', name: 'SQLAlchemy', cat: 'database', c: ['sql', 'relational-databases'], docs: 'https://docs.sqlalchemy.org/', desc: 'Python SQL toolkit (Core) and ORM.', pypi: ['sqlalchemy'] },
  { slug: 'alembic', name: 'Alembic', cat: 'database', c: ['relational-databases'], docs: 'https://alembic.sqlalchemy.org/', desc: 'Database schema migrations for SQLAlchemy.', pypi: ['alembic'] },
  { slug: 'sqlmodel', name: 'SQLModel', cat: 'database', c: ['orm', 'relational-databases'], docs: 'https://sqlmodel.tiangolo.com/', desc: 'ORM combining SQLAlchemy and Pydantic models.', pypi: ['sqlmodel'] },
  { slug: 'peewee', name: 'peewee', cat: 'database', c: ['orm', 'relational-databases'], docs: 'https://docs.peewee-orm.com/', desc: 'Small expressive Python ORM.', pypi: ['peewee'] },
  { slug: 'tortoise-orm', name: 'Tortoise ORM', cat: 'database', c: ['orm', 'relational-databases', 'asynchronous-programming'], docs: null, desc: 'Async ORM for Python.', pypi: ['tortoise-orm'], imports: ['tortoise'] },
  { slug: 'psycopg2', name: 'psycopg2', cat: 'database', c: ['relational-databases', 'sql'], docs: 'https://www.psycopg.org/docs/', desc: 'PostgreSQL adapter for Python.', pypi: ['psycopg2', 'psycopg2-binary'] },
  { slug: 'psycopg', name: 'psycopg 3', cat: 'database', c: ['relational-databases', 'sql'], docs: 'https://www.psycopg.org/psycopg3/docs/', desc: 'Modern PostgreSQL adapter for Python.', pypi: ['psycopg', 'psycopg-binary'] },
  { slug: 'asyncpg', name: 'asyncpg', cat: 'database', c: ['relational-databases', 'sql', 'asynchronous-programming'], docs: 'https://magicstack.github.io/asyncpg/', desc: 'Async PostgreSQL client for asyncio.', pypi: ['asyncpg'] },
  { slug: 'pymysql', name: 'PyMySQL', cat: 'database', c: ['relational-databases', 'sql'], docs: 'https://pymysql.readthedocs.io/', desc: 'Pure-Python MySQL client.', pypi: ['pymysql'] },
  { slug: 'mysqlclient', name: 'mysqlclient', cat: 'database', c: ['relational-databases', 'sql'], docs: null, desc: 'MySQL client (MySQLdb) for Python.', pypi: ['mysqlclient'], imports: ['MySQLdb'] },
  { slug: 'aiosqlite', name: 'aiosqlite', cat: 'database', c: ['sqlite', 'sql', 'relational-databases', 'asynchronous-programming'], docs: null, desc: 'Async bridge to the sqlite3 module.', pypi: ['aiosqlite'] },
  // --- queues / streaming / cloud
  { slug: 'celery', name: 'Celery', cat: 'library', c: ['queues-and-backpressure'], docs: 'https://docs.celeryq.dev/', desc: 'Distributed task queue for Python.', pypi: ['celery'] },
  { slug: 'rq', name: 'RQ (Redis Queue)', cat: 'library', c: ['queues-and-backpressure'], docs: 'https://python-rq.org/', desc: 'Simple Redis-backed job queue for Python.', pypi: ['rq'] },
  { slug: 'dramatiq', name: 'Dramatiq', cat: 'library', c: ['queues-and-backpressure'], docs: 'https://dramatiq.io/', desc: 'Background task processing for Python.', pypi: ['dramatiq'] },
  { slug: 'pika', name: 'Pika', cat: 'library', c: ['message-brokers'], docs: 'https://pika.readthedocs.io/', desc: 'RabbitMQ (AMQP 0-9-1) client for Python.', pypi: ['pika', 'aio-pika'] },
  { slug: 'kombu', name: 'Kombu', cat: 'library', c: ['message-brokers'], docs: null, desc: 'Messaging library used by Celery.', pypi: ['kombu'] },
  { slug: 'kafka-python', name: 'kafka-python', cat: 'library', c: ['message-brokers'], docs: 'https://kafka-python.readthedocs.io/', desc: 'Apache Kafka client for Python.', pypi: ['kafka-python', 'kafka-python-ng'], imports: ['kafka'] },
  { slug: 'confluent-kafka', name: 'confluent-kafka', cat: 'library', c: ['message-brokers'], docs: null, desc: 'Confluent Apache Kafka client for Python (librdkafka).', pypi: ['confluent-kafka'] },
  { slug: 'aiokafka', name: 'aiokafka', cat: 'library', c: ['message-brokers', 'asynchronous-programming'], docs: 'https://aiokafka.readthedocs.io/', desc: 'Asyncio Apache Kafka client.', pypi: ['aiokafka'] },
  { slug: 'faust', name: 'Faust', cat: 'library', c: ['message-brokers', 'batch-vs-streaming'], docs: null, desc: 'Python stream processing library on Kafka.', pypi: ['faust-streaming', 'faust'], imports: ['faust'] },
  { slug: 'boto3', name: 'AWS SDK for Python (boto3)', cat: 'library', c: [], docs: 'https://boto3.amazonaws.com/v1/documentation/api/latest/index.html', desc: 'Clients for Amazon Web Services APIs.', pypi: ['boto3', 'botocore', 'aioboto3'] },
  { slug: 'google-cloud-python', name: 'Google Cloud client libraries (Python)', cat: 'library', c: [], docs: 'https://cloud.google.com/python/docs/reference', desc: 'Clients for Google Cloud services.', pypiPrefixes: ['google-cloud-'], imports: ['google.cloud'] },
  { slug: 'azure-sdk-python', name: 'Azure SDK for Python', cat: 'library', c: [], docs: 'https://learn.microsoft.com/en-us/azure/developer/python/', desc: 'Clients for Microsoft Azure services.', pypiPrefixes: ['azure-'], imports: ['azure'] },
  // --- HTTP
  { slug: 'requests', name: 'Requests', cat: 'library', c: ['http'], docs: 'https://requests.readthedocs.io/', desc: 'Simple synchronous HTTP client for Python.', pypi: ['requests'] },
  { slug: 'httpx', name: 'HTTPX', cat: 'library', c: ['http'], docs: 'https://www.python-httpx.org/', desc: 'Sync and async HTTP client for Python.', pypi: ['httpx'] },
  { slug: 'urllib3', name: 'urllib3', cat: 'library', c: ['http'], docs: 'https://urllib3.readthedocs.io/', desc: 'Low-level HTTP client with connection pooling.', pypi: ['urllib3'] },
  // --- testing / quality
  { slug: 'pytest', name: 'pytest', cat: 'testing', c: ['unit-testing'], docs: 'https://docs.pytest.org/', desc: 'Python testing framework with fixtures and plain assert statements.', pypi: ['pytest'] },
  { slug: 'pytest-mock', name: 'pytest-mock', cat: 'testing', c: ['test-doubles'], docs: null, desc: 'mocker fixture wrapping unittest.mock for pytest.', pypi: ['pytest-mock'] },
  { slug: 'pytest-asyncio', name: 'pytest-asyncio', cat: 'testing', c: ['unit-testing', 'asynchronous-programming'], docs: null, desc: 'pytest support for asyncio coroutines.', pypi: ['pytest-asyncio'] },
  { slug: 'coverage-py', name: 'Coverage.py', cat: 'testing', c: ['unit-testing'], docs: 'https://coverage.readthedocs.io/', desc: 'Code coverage measurement for Python.', pypi: ['coverage', 'pytest-cov'] },
  { slug: 'hypothesis', name: 'Hypothesis', cat: 'testing', c: ['unit-testing'], docs: 'https://hypothesis.readthedocs.io/', desc: 'Property-based testing for Python.', pypi: ['hypothesis'] },
  { slug: 'http-mocking-py', name: 'responses / respx', cat: 'testing', c: ['test-doubles', 'http'], docs: null, desc: 'Mocks HTTP calls made by requests/httpx in tests.', pypi: ['responses', 'respx', 'requests-mock'] },
  { slug: 'freezegun', name: 'FreezeGun', cat: 'testing', c: ['test-doubles'], docs: null, desc: 'Freezes time in Python tests.', pypi: ['freezegun'] },
  { slug: 'tox', name: 'tox / nox', cat: 'tool', c: [], docs: null, desc: 'Automates testing across Python environments.', pypi: ['tox', 'nox'] },
  { slug: 'mypy', name: 'mypy', cat: 'tool', c: ['type-systems'], docs: 'https://mypy.readthedocs.io/', desc: 'Static type checker for Python.', pypi: ['mypy'] },
  { slug: 'pyright', name: 'Pyright', cat: 'tool', c: ['type-systems'], docs: 'https://microsoft.github.io/pyright/', desc: 'Static type checker for Python.', pypi: ['pyright'], npm: ['pyright'] },
  { slug: 'ruff', name: 'Ruff', cat: 'tool', c: [], docs: 'https://docs.astral.sh/ruff/', desc: 'Fast Python linter and formatter.', pypi: ['ruff'] },
  { slug: 'black', name: 'Black', cat: 'tool', c: [], docs: 'https://black.readthedocs.io/', desc: 'Python code formatter.', pypi: ['black'] },
  { slug: 'flake8', name: 'Flake8', cat: 'tool', c: [], docs: 'https://flake8.pycqa.org/', desc: 'Python style and error linter.', pypi: ['flake8'] },
  { slug: 'pylint', name: 'Pylint', cat: 'tool', c: [], docs: 'https://pylint.readthedocs.io/', desc: 'Python static analysis linter.', pypi: ['pylint'] },
  { slug: 'isort', name: 'isort', cat: 'tool', c: [], docs: 'https://pycqa.github.io/isort/', desc: 'Sorts Python imports.', pypi: ['isort'] },
  { slug: 'poetry', name: 'Poetry', cat: 'build', c: ['package-management'], docs: 'https://python-poetry.org/docs/', desc: 'Python dependency management and packaging.', pypi: ['poetry', 'poetry-core'] },
  { slug: 'uv', name: 'uv', cat: 'build', c: ['package-management'], docs: 'https://docs.astral.sh/uv/', desc: 'Fast Python package and project manager.', pypi: ['uv'] },
  { slug: 'setuptools', name: 'setuptools', cat: 'build', c: ['package-management'], docs: 'https://setuptools.pypa.io/', desc: 'Python packaging and distribution tooling.', pypi: ['setuptools', 'wheel', 'hatchling', 'flit-core'] },
  // --- logging / CLI / utilities
  { slug: 'structlog', name: 'structlog', cat: 'library', c: ['logging-and-observability'], docs: 'https://www.structlog.org/', desc: 'Structured logging for Python.', pypi: ['structlog'] },
  { slug: 'loguru', name: 'Loguru', cat: 'library', c: ['logging-and-observability'], docs: 'https://loguru.readthedocs.io/', desc: 'Simplified Python logging.', pypi: ['loguru'] },
  { slug: 'click', name: 'Click', cat: 'library', c: ['cli-applications'], docs: 'https://click.palletsprojects.com/', desc: 'Composable command-line interfaces for Python.', pypi: ['click'] },
  { slug: 'typer', name: 'Typer', cat: 'library', c: ['cli-applications'], docs: 'https://typer.tiangolo.com/', desc: 'CLI framework based on Python type hints.', pypi: ['typer'] },
  { slug: 'rich', name: 'Rich', cat: 'library', c: ['cli-applications'], docs: 'https://rich.readthedocs.io/', desc: 'Rich text and formatting in the terminal.', pypi: ['rich'] },
  { slug: 'tqdm', name: 'tqdm', cat: 'library', c: [], docs: 'https://tqdm.github.io/', desc: 'Progress bars for loops and CLIs.', pypi: ['tqdm'] },
  { slug: 'python-dotenv', name: 'python-dotenv', cat: 'library', c: ['configuration-and-environment'], docs: 'https://github.com/theskumar/python-dotenv', desc: 'Loads environment variables from a .env file.', pypi: ['python-dotenv'], imports: ['dotenv'] },
  { slug: 'pyyaml', name: 'PyYAML', cat: 'library', c: [], docs: 'https://pyyaml.org/', desc: 'YAML parser and emitter for Python.', pypi: ['pyyaml'], imports: ['yaml'] },
  { slug: 'beautifulsoup4', name: 'Beautiful Soup', cat: 'library', c: [], docs: 'https://www.crummy.com/software/BeautifulSoup/bs4/doc/', desc: 'HTML/XML parsing for scraping.', pypi: ['beautifulsoup4'], imports: ['bs4'] },
  { slug: 'lxml', name: 'lxml', cat: 'library', c: [], docs: 'https://lxml.de/', desc: 'Fast XML and HTML processing.', pypi: ['lxml'] },
  { slug: 'scrapy', name: 'Scrapy', cat: 'framework', c: [], docs: 'https://docs.scrapy.org/', desc: 'Web crawling and scraping framework.', pypi: ['scrapy'] },
  { slug: 'selenium', name: 'Selenium', cat: 'tool', c: [], docs: 'https://www.selenium.dev/documentation/', desc: 'Browser automation (testing and scraping).', pypi: ['selenium'], npm: ['selenium-webdriver'] },
  { slug: 'pyjwt', name: 'PyJWT', cat: 'library', c: ['authentication'], docs: 'https://pyjwt.readthedocs.io/', desc: 'JSON Web Token encoding/decoding for Python.', pypi: ['pyjwt'], imports: ['jwt'] },
  { slug: 'python-jose', name: 'python-jose', cat: 'library', c: ['authentication'], docs: null, desc: 'JOSE/JWT implementation for Python.', pypi: ['python-jose'], imports: ['jose'] },
  { slug: 'passlib', name: 'Passlib', cat: 'library', c: ['authentication'], docs: 'https://passlib.readthedocs.io/', desc: 'Password hashing library for Python.', pypi: ['passlib'] },
  { slug: 'authlib', name: 'Authlib', cat: 'library', c: ['authentication'], docs: 'https://docs.authlib.org/', desc: 'OAuth and OpenID Connect library for Python.', pypi: ['authlib'] },
  { slug: 'cryptography', name: 'cryptography', cat: 'library', c: [], docs: 'https://cryptography.io/', desc: 'Cryptographic recipes and primitives for Python.', pypi: ['cryptography'] },
  { slug: 'bleach', name: 'Bleach', cat: 'library', c: ['cross-site-scripting'], docs: 'https://bleach.readthedocs.io/', desc: 'Allow-list based HTML sanitizer.', pypi: ['bleach', 'nh3'] },
  { slug: 'tenacity', name: 'Tenacity', cat: 'library', c: ['retries-and-backoff'], docs: 'https://tenacity.readthedocs.io/', desc: 'General-purpose retrying library with backoff strategies.', pypi: ['tenacity'] },
  { slug: 'backoff', name: 'backoff', cat: 'library', c: ['retries-and-backoff'], docs: 'https://github.com/litl/backoff', desc: 'Function decorators for retrying with backoff.', pypi: ['backoff'] },
  { slug: 'cachetools', name: 'cachetools', cat: 'library', c: ['caching'], docs: 'https://cachetools.readthedocs.io/', desc: 'Memoizing collections and decorators (LRU, TTL caches).', pypi: ['cachetools'] },
  { slug: 'diskcache', name: 'DiskCache', cat: 'library', c: ['caching'], docs: 'https://grantjenks.com/docs/diskcache/', desc: 'Disk-backed cache for Python.', pypi: ['diskcache'] },
  { slug: 'apscheduler', name: 'APScheduler', cat: 'library', c: [], docs: 'https://apscheduler.readthedocs.io/', desc: 'In-process job scheduler for Python.', pypi: ['apscheduler', 'schedule'] },
  { slug: 'pillow', name: 'Pillow', cat: 'library', c: [], docs: 'https://pillow.readthedocs.io/', desc: 'Image processing library (PIL fork).', pypi: ['pillow'], imports: ['PIL'] },
  { slug: 'opencv', name: 'OpenCV', cat: 'library', c: [], docs: 'https://docs.opencv.org/', desc: 'Computer vision library.', pypi: ['opencv-python', 'opencv-python-headless', 'opencv-contrib-python'], imports: ['cv2'] },
  { slug: 'python-dateutil', name: 'dateutil', cat: 'library', c: [], docs: 'https://dateutil.readthedocs.io/', desc: 'Extensions to the datetime module.', pypi: ['python-dateutil'], imports: ['dateutil'] },
  // --- data / ML / statistics
  { slug: 'numpy', name: 'NumPy', cat: 'library', c: ['vectors', 'matrices'], docs: 'https://numpy.org/doc/', desc: 'N-dimensional arrays and numerical computing for Python.', pypi: ['numpy'] },
  { slug: 'pandas', name: 'pandas', cat: 'library', c: ['dataframes'], docs: 'https://pandas.pydata.org/docs/', desc: 'DataFrame-based data analysis and manipulation.', pypi: ['pandas'] },
  { slug: 'polars', name: 'Polars', cat: 'library', c: ['dataframes'], docs: 'https://docs.pola.rs/', desc: 'Fast DataFrame library with a lazy query engine.', pypi: ['polars'], npm: ['nodejs-polars'] },
  { slug: 'scipy', name: 'SciPy', cat: 'library', c: [], docs: 'https://docs.scipy.org/doc/scipy/', desc: 'Scientific computing: optimization, statistics, linear algebra.', pypi: ['scipy'] },
  { slug: 'statsmodels', name: 'statsmodels', cat: 'library', c: [], docs: 'https://www.statsmodels.org/', desc: 'Statistical models, tests and data exploration.', pypi: ['statsmodels'] },
  { slug: 'pingouin', name: 'Pingouin', cat: 'library', c: ['hypothesis-testing'], docs: 'https://pingouin-stats.org/', desc: 'Statistical tests in Python built on pandas.', pypi: ['pingouin'] },
  { slug: 'pymc', name: 'PyMC', cat: 'library', c: ['probability-basics'], docs: 'https://www.pymc.io/', desc: 'Probabilistic programming and Bayesian modelling.', pypi: ['pymc', 'pymc3'] },
  { slug: 'dowhy', name: 'DoWhy', cat: 'library', c: ['causal-inference'], docs: 'https://www.pywhy.org/dowhy/', desc: 'Causal inference library (model, identify, estimate, refute).', pypi: ['dowhy'] },
  { slug: 'econml', name: 'EconML', cat: 'library', c: ['causal-inference'], docs: null, desc: 'Heterogeneous treatment effect estimation.', pypi: ['econml'] },
  { slug: 'scikit-learn', name: 'scikit-learn', cat: 'library', c: ['machine-learning-basics'], docs: 'https://scikit-learn.org/stable/', desc: 'Classical machine learning: models, preprocessing, model selection, metrics.', pypi: ['scikit-learn', 'sklearn'], imports: ['sklearn'] },
  { slug: 'pytorch', name: 'PyTorch', cat: 'library', c: ['machine-learning-basics'], docs: 'https://pytorch.org/docs/stable/', desc: 'Deep learning framework with tensors and autograd.', pypi: ['torch', 'torchvision', 'torchaudio'] },
  { slug: 'tensorflow', name: 'TensorFlow', cat: 'library', c: ['machine-learning-basics'], docs: 'https://www.tensorflow.org/', desc: 'End-to-end machine learning platform.', pypi: ['tensorflow', 'tensorflow-cpu'], npmScopes: ['@tensorflow'] },
  { slug: 'keras', name: 'Keras', cat: 'library', c: ['machine-learning-basics'], docs: 'https://keras.io/', desc: 'High-level deep learning API.', pypi: ['keras'] },
  { slug: 'xgboost', name: 'XGBoost', cat: 'library', c: ['machine-learning-basics'], docs: 'https://xgboost.readthedocs.io/', desc: 'Gradient-boosted decision trees.', pypi: ['xgboost'] },
  { slug: 'lightgbm', name: 'LightGBM', cat: 'library', c: ['machine-learning-basics'], docs: 'https://lightgbm.readthedocs.io/', desc: 'Fast gradient-boosting framework.', pypi: ['lightgbm'] },
  { slug: 'catboost', name: 'CatBoost', cat: 'library', c: ['machine-learning-basics'], docs: null, desc: 'Gradient boosting with categorical feature support.', pypi: ['catboost'] },
  { slug: 'mlflow', name: 'MLflow', cat: 'tool', c: [], docs: 'https://mlflow.org/docs/latest/', desc: 'Experiment tracking, model registry and deployment tooling.', pypi: ['mlflow'] },
  { slug: 'wandb', name: 'Weights & Biases', cat: 'tool', c: [], docs: 'https://docs.wandb.ai/', desc: 'Experiment tracking and visualization.', pypi: ['wandb'] },
  { slug: 'matplotlib', name: 'Matplotlib', cat: 'library', c: [], docs: 'https://matplotlib.org/', desc: 'Plotting library for Python.', pypi: ['matplotlib'] },
  { slug: 'seaborn', name: 'seaborn', cat: 'library', c: [], docs: 'https://seaborn.pydata.org/', desc: 'Statistical data visualization on Matplotlib.', pypi: ['seaborn'] },
  { slug: 'plotly', name: 'Plotly', cat: 'library', c: [], docs: 'https://plotly.com/python/', desc: 'Interactive charts for Python.', pypi: ['plotly'] },
  { slug: 'pyspark', name: 'PySpark', cat: 'library', c: ['dataframes'], docs: 'https://spark.apache.org/docs/latest/api/python/', desc: 'Python API for Apache Spark distributed processing.', pypi: ['pyspark'] },
  { slug: 'airflow', name: 'Apache Airflow', cat: 'framework', c: ['workflow-orchestration'], docs: 'https://airflow.apache.org/docs/', desc: 'Workflow orchestration with Python-defined DAGs.', pypi: ['apache-airflow'], imports: ['airflow'] },
  { slug: 'prefect', name: 'Prefect', cat: 'framework', c: ['workflow-orchestration'], docs: 'https://docs.prefect.io/', desc: 'Python workflow orchestration (flows and tasks).', pypi: ['prefect'] },
  { slug: 'dagster', name: 'Dagster', cat: 'framework', c: ['workflow-orchestration'], docs: 'https://docs.dagster.io/', desc: 'Asset-oriented data orchestration.', pypi: ['dagster'] },
  { slug: 'luigi', name: 'Luigi', cat: 'framework', c: ['workflow-orchestration'], docs: 'https://luigi.readthedocs.io/', desc: 'Batch job pipelines with dependency resolution.', pypi: ['luigi'] },
  { slug: 'dbt', name: 'dbt', cat: 'tool', c: ['sql', 'data-lineage', 'etl-pipelines'], docs: 'https://docs.getdbt.com/', desc: 'SQL-based data transformation with model dependencies (ref) and lineage.', pypi: ['dbt-core'], pypiPrefixes: ['dbt-'], imports: ['dbt'] },
  { slug: 'great-expectations', name: 'Great Expectations', cat: 'library', c: [], docs: 'https://docs.greatexpectations.io/', desc: 'Data quality validation (expectations).', pypi: ['great-expectations'] },
  { slug: 'pyarrow', name: 'PyArrow', cat: 'library', c: [], docs: 'https://arrow.apache.org/docs/python/', desc: 'Apache Arrow columnar memory format and Parquet I/O.', pypi: ['pyarrow'] },
  { slug: 'dask', name: 'Dask', cat: 'library', c: ['dataframes'], docs: 'https://docs.dask.org/', desc: 'Parallel computing with pandas-like DataFrames.', pypi: ['dask'] },
  { slug: 'ray', name: 'Ray', cat: 'library', c: [], docs: 'https://docs.ray.io/', desc: 'Distributed computing framework for Python/ML.', pypi: ['ray'] },
  { slug: 'apache-beam', name: 'Apache Beam', cat: 'framework', c: ['batch-vs-streaming', 'etl-pipelines'], docs: 'https://beam.apache.org/documentation/', desc: 'Unified batch and streaming pipeline model.', pypi: ['apache-beam'] },
  { slug: 'flink', name: 'Apache Flink (PyFlink)', cat: 'framework', c: ['batch-vs-streaming'], docs: 'https://nightlies.apache.org/flink/flink-docs-stable/', desc: 'Stateful stream processing engine.', pypi: ['apache-flink'], imports: ['pyflink'] },
  { slug: 'networkx', name: 'NetworkX', cat: 'library', c: ['graphs-and-graph-theory'], docs: 'https://networkx.org/documentation/stable/', desc: 'Graph data structures and algorithms in Python.', pypi: ['networkx'] },
  { slug: 'nltk', name: 'NLTK', cat: 'library', c: [], docs: 'https://www.nltk.org/', desc: 'Natural language processing toolkit.', pypi: ['nltk'] },
  { slug: 'spacy', name: 'spaCy', cat: 'library', c: [], docs: 'https://spacy.io/', desc: 'Industrial-strength NLP library.', pypi: ['spacy'] },
  { slug: 'gensim', name: 'Gensim', cat: 'library', c: ['embeddings'], docs: 'https://radimrehurek.com/gensim/', desc: 'Topic modelling and word embeddings (word2vec).', pypi: ['gensim'] },
  { slug: 'sympy', name: 'SymPy', cat: 'library', c: [], docs: 'https://docs.sympy.org/', desc: 'Symbolic mathematics.', pypi: ['sympy'] },
];

/** Python standard-library modules with concept value (lookup by import name). */
const PY_STDLIB_SEEDS: Seed[] = [
  { slug: 'python-asyncio', name: 'asyncio', cat: 'library', c: ['asynchronous-programming', 'event-loop'], docs: PY_DOC('asyncio'), desc: 'Python standard library for async I/O with an event loop and coroutines.', stdlib: ['asyncio'] },
  { slug: 'python-sqlite3', name: 'sqlite3 (Python)', cat: 'database', c: ['sqlite', 'sql', 'relational-databases'], docs: PY_DOC('sqlite3'), desc: 'Python standard-library interface to SQLite.', stdlib: ['sqlite3'] },
  { slug: 'python-logging', name: 'logging', cat: 'library', c: ['logging-and-observability'], docs: PY_DOC('logging'), desc: 'Python standard-library logging framework.', stdlib: ['logging'] },
  { slug: 'python-unittest', name: 'unittest', cat: 'testing', c: ['unit-testing'], docs: PY_DOC('unittest'), desc: 'Python standard-library xUnit-style testing framework.', stdlib: ['unittest'] },
  { slug: 'python-unittest-mock', name: 'unittest.mock', cat: 'testing', c: ['test-doubles'], docs: PY_DOC('unittest.mock'), desc: 'Mock objects and patching for Python tests.', stdlib: ['unittest.mock'] },
  { slug: 'python-argparse', name: 'argparse', cat: 'library', c: ['cli-applications'], docs: PY_DOC('argparse'), desc: 'Python standard-library command-line parsing.', stdlib: ['argparse'] },
  { slug: 'python-json', name: 'json (Python)', cat: 'library', c: ['json'], docs: PY_DOC('json'), desc: 'Python standard-library JSON encoder/decoder.', stdlib: ['json'] },
  { slug: 'python-typing', name: 'typing', cat: 'library', c: ['type-systems'], docs: PY_DOC('typing'), desc: 'Support for type hints.', stdlib: ['typing', 'typing_extensions'] },
  { slug: 'python-dataclasses', name: 'dataclasses', cat: 'library', c: ['classes-and-objects'], docs: PY_DOC('dataclasses'), desc: 'Generates boilerplate for classes that mainly hold data.', stdlib: ['dataclasses'] },
  { slug: 'python-collections', name: 'collections', cat: 'library', c: ['data-structures'], docs: PY_DOC('collections'), desc: 'Specialized containers: deque, Counter, defaultdict, OrderedDict.', stdlib: ['collections'] },
  { slug: 'python-heapq', name: 'heapq', cat: 'library', c: ['data-structures'], docs: PY_DOC('heapq'), desc: 'Binary-heap priority queue algorithms.', stdlib: ['heapq', 'bisect'] },
  { slug: 'python-statistics', name: 'statistics', cat: 'library', c: ['descriptive-statistics'], docs: PY_DOC('statistics'), desc: 'Basic descriptive statistics functions.', stdlib: ['statistics'] },
  { slug: 'python-http-server', name: 'http.server', cat: 'library', c: ['http'], docs: PY_DOC('http.server'), desc: 'Basic HTTP server classes in the standard library.', stdlib: ['http.server', 'http'] },
  { slug: 'python-urllib', name: 'urllib', cat: 'library', c: ['http'], docs: PY_DOC('urllib'), desc: 'URL handling and a basic HTTP client.', stdlib: ['urllib', 'urllib.request', 'http.client'] },
  { slug: 'python-concurrent-futures', name: 'concurrent.futures', cat: 'library', c: ['asynchronous-programming'], docs: PY_DOC('concurrent.futures'), desc: 'Thread and process pool executors with futures.', stdlib: ['concurrent.futures', 'concurrent'] },
  { slug: 'python-queue', name: 'queue', cat: 'library', c: ['queues-and-backpressure'], docs: PY_DOC('queue'), desc: 'Synchronized (optionally bounded) queues for threads.', stdlib: ['queue'] },
  { slug: 'python-functools', name: 'functools', cat: 'library', c: [], docs: PY_DOC('functools'), desc: 'Higher-order functions and caching decorators (lru_cache).', stdlib: ['functools'] },
];

/**
 * Python standard-library top-level module names (subset covering common use).
 * Used to tell "stdlib import" from "third-party import that should be declared".
 */
const PY_STDLIB_NAMES = new Set([
  'abc', 'argparse', 'array', 'ast', 'asyncio', 'atexit', 'base64', 'binascii', 'bisect', 'builtins', 'bz2', 'calendar', 'cmath',
  'cmd', 'codecs', 'collections', 'colorsys', 'concurrent', 'configparser', 'contextlib', 'contextvars', 'copy', 'copyreg', 'csv',
  'ctypes', 'curses', 'dataclasses', 'datetime', 'dbm', 'decimal', 'difflib', 'dis', 'doctest', 'email', 'encodings', 'enum',
  'errno', 'faulthandler', 'fcntl', 'filecmp', 'fileinput', 'fnmatch', 'fractions', 'ftplib', 'functools', 'gc', 'getopt',
  'getpass', 'gettext', 'glob', 'graphlib', 'gzip', 'hashlib', 'heapq', 'hmac', 'html', 'http', 'imaplib', 'importlib', 'inspect',
  'io', 'ipaddress', 'itertools', 'json', 'keyword', 'linecache', 'locale', 'logging', 'lzma', 'mailbox', 'marshal', 'math',
  'mimetypes', 'mmap', 'multiprocessing', 'netrc', 'numbers', 'operator', 'optparse', 'os', 'pathlib', 'pdb', 'pickle', 'pkgutil',
  'platform', 'plistlib', 'poplib', 'posixpath', 'pprint', 'profile', 'pstats', 'pty', 'pwd', 'py_compile', 'queue', 'quopri',
  'random', 're', 'readline', 'reprlib', 'resource', 'runpy', 'sched', 'secrets', 'select', 'selectors', 'shelve', 'shlex',
  'shutil', 'signal', 'site', 'smtplib', 'socket', 'socketserver', 'sqlite3', 'ssl', 'stat', 'statistics', 'string', 'stringprep',
  'struct', 'subprocess', 'symtable', 'sys', 'sysconfig', 'syslog', 'tarfile', 'tempfile', 'termios', 'textwrap', 'threading',
  'time', 'timeit', 'tkinter', 'token', 'tokenize', 'tomllib', 'trace', 'traceback', 'tracemalloc', 'tty', 'turtle', 'types',
  'typing', 'unicodedata', 'unittest', 'urllib', 'uuid', 'venv', 'warnings', 'wave', 'weakref', 'webbrowser', 'winreg', 'wsgiref',
  'xml', 'xmlrpc', 'zipapp', 'zipfile', 'zipimport', 'zlib', 'zoneinfo', '__future__',
]);

const ALL_SEEDS: Seed[] = [...LANGUAGE_SEEDS, ...INFRA_SEEDS, ...NODE_SEEDS, ...NPM_SEEDS, ...AI_SEEDS, ...PYPI_SEEDS, ...PY_STDLIB_SEEDS];

// ---------------------------------------------------------------------------
// Index construction (lazy)
// ---------------------------------------------------------------------------

interface CatalogIndex {
  entries: CatalogEntry[];
  byId: Map<string, CatalogEntry>;
  npm: Map<string, CatalogEntry>;
  npmScopes: Map<string, CatalogEntry>;
  pypi: Map<string, CatalogEntry>;
  pypiPrefixes: [string, CatalogEntry][];
  /** python import name -> { entry, distribution } (exact case and lower-case keys) */
  pyImports: Map<string, { entry: CatalogEntry; dist: string | null }>;
  langs: Map<string, CatalogEntry>;
}

let index: CatalogIndex | null = null;

/** PEP 503 normalization of a distribution name. */
export function normalizePypiName(name: string): string {
  return name.trim().toLowerCase().replace(/[-_.]+/g, '-');
}

function toEntry(s: Seed): CatalogEntry {
  return {
    id: `tech:${s.slug}`,
    name: s.name,
    category: s.cat,
    conceptIds: s.c.map((slug) => `concept:${slug}`),
    docsUrl: s.docs,
    description: s.desc,
  };
}

function buildIndex(): CatalogIndex {
  const idx: CatalogIndex = {
    entries: [],
    byId: new Map(),
    npm: new Map(),
    npmScopes: new Map(),
    pypi: new Map(),
    pypiPrefixes: [],
    pyImports: new Map(),
    langs: new Map(),
  };
  const addImport = (name: string, entry: CatalogEntry, dist: string | null) => {
    if (!idx.pyImports.has(name)) idx.pyImports.set(name, { entry, dist });
    const lower = name.toLowerCase();
    if (!idx.pyImports.has(lower)) idx.pyImports.set(lower, { entry, dist });
  };

  for (const s of ALL_SEEDS) {
    const entry = toEntry(s);
    if (idx.byId.has(entry.id)) throw new Error(`catalog: duplicate technology id ${entry.id}`);
    idx.entries.push(entry);
    idx.byId.set(entry.id, entry);
    for (const n of s.npm ?? []) if (!idx.npm.has(n.toLowerCase())) idx.npm.set(n.toLowerCase(), entry);
    for (const sc of s.npmScopes ?? []) idx.npmScopes.set(sc.toLowerCase(), entry);
    // explicit import names first, so they win over names derived from distribution names
    const firstDist = s.pypi?.[0] ?? null;
    for (const im of s.imports ?? []) addImport(im, entry, firstDist);
    for (const m of s.stdlib ?? []) addImport(m, entry, null);
    for (const p of s.pypi ?? []) {
      const norm = normalizePypiName(p);
      if (!idx.pypi.has(norm)) idx.pypi.set(norm, entry);
      // default import name: distribution name with '-' -> '_'
      addImport(norm.replace(/-/g, '_'), entry, p);
    }
    for (const pre of s.pypiPrefixes ?? []) idx.pypiPrefixes.push([normalizePypiName(pre), entry]);
    for (const l of s.langs ?? []) idx.langs.set(l.toLowerCase(), entry);
  }
  return idx;
}

function getIndex(): CatalogIndex {
  if (!index) index = buildIndex();
  return index;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** All catalog entries (stable order). */
export function listCatalog(): CatalogEntry[] {
  return [...getIndex().entries];
}

export function getCatalogEntry(id: string): CatalogEntry | null {
  return getIndex().byId.get(id) ?? null;
}

const NODE_BUILTIN_SET = new Set(NODE_BUILTINS);

/** True for Node.js built-in module specifiers ("fs", "node:fs", "fs/promises"). */
export function isNodeBuiltin(name: string): boolean {
  const n = name.trim().replace(/^node:/, '');
  return NODE_BUILTIN_SET.has(n) || NODE_BUILTIN_SET.has(n.split('/')[0]);
}

/** True for Python standard-library modules (by top-level import name). */
export function isPythonStdlib(importName: string): boolean {
  return PY_STDLIB_NAMES.has(importName.trim().split('.')[0]);
}

/** Bare npm package name of a specifier: "@scope/pkg/sub" -> "@scope/pkg", "pkg/sub" -> "pkg". */
export function npmPackageName(specifier: string): string {
  const s = specifier.trim();
  const parts = s.split('/');
  return s.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function lookupNpm(name: string): CatalogEntry | null {
  const idx = getIndex();
  const raw = name.trim().toLowerCase();
  if (!raw) return null;
  if (raw.startsWith('node:')) {
    const mod = raw.slice(5);
    if (mod === 'test') return idx.byId.get('tech:node-test') ?? null;
    if (mod === 'sqlite') return idx.byId.get('tech:node-sqlite') ?? null;
    return idx.byId.get('tech:nodejs') ?? null;
  }
  const direct = idx.npm.get(raw) ?? idx.npm.get(npmPackageName(raw));
  if (direct) return direct;
  if (raw.startsWith('@')) {
    if (raw.startsWith('@types/')) return null; // type definitions only
    const scoped = idx.npmScopes.get(raw.split('/')[0]);
    if (scoped) return scoped;
  }
  // bare built-in names ("fs", "path") — only after real packages were checked
  if (isNodeBuiltin(raw) && raw !== 'test' && raw !== 'sqlite') return idx.byId.get('tech:nodejs') ?? null;
  return null;
}

function lookupPypi(name: string): CatalogEntry | null {
  const idx = getIndex();
  const raw = name.trim();
  if (!raw) return null;
  // 1) distribution name
  const dist = idx.pypi.get(normalizePypiName(raw));
  if (dist && !raw.includes('.')) return dist;
  // 2) import name, longest dotted prefix first ("google.cloud.storage" -> "google.cloud")
  const parts = raw.split('.');
  for (let i = parts.length; i >= 1; i--) {
    const key = parts.slice(0, i).join('.');
    const hit = idx.pyImports.get(key) ?? idx.pyImports.get(key.toLowerCase());
    if (hit) return hit.entry;
  }
  if (dist) return dist;
  // 3) distribution prefixes ("google-cloud-storage")
  const norm = normalizePypiName(raw);
  for (const [prefix, entry] of idx.pypiPrefixes) if (norm.startsWith(prefix)) return entry;
  return null;
}

/** Look up a package / import name. Returns null for unknown packages (callers degrade gracefully). */
export function lookupCatalogPackage(ecosystem: 'npm' | 'pypi' | 'other', name: string): CatalogEntry | null {
  if (!name || typeof name !== 'string') return null;
  if (ecosystem === 'npm') return lookupNpm(name);
  if (ecosystem === 'pypi') return lookupPypi(name);
  return lookupNpm(name) ?? lookupPypi(name) ?? lookupCatalogLanguage(name);
}

/**
 * Map a Python import name to its PyPI distribution name ("sklearn" -> "scikit-learn",
 * "bs4" -> "beautifulsoup4"). Returns null for standard-library modules and unknown names.
 */
export function pythonImportToDistribution(importName: string): string | null {
  const idx = getIndex();
  const parts = importName.trim().split('.');
  for (let i = parts.length; i >= 1; i--) {
    const key = parts.slice(0, i).join('.');
    const hit = idx.pyImports.get(key) ?? idx.pyImports.get(key.toLowerCase());
    if (hit) return hit.dist;
  }
  return null;
}

/** Languages / infra detected from file types (e.g. "python", "dockerfile", "github-actions"). */
export function lookupCatalogLanguage(language: string): CatalogEntry | null {
  if (!language || typeof language !== 'string') return null;
  const key = language.trim().toLowerCase().replace(/^\./, '');
  return getIndex().langs.get(key) ?? null;
}
