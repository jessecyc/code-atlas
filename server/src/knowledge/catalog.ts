/**
 * What well-known npm and PyPI packages, Python standard library modules, Node.js built-ins, languages and
 * infrastructure formats are called, and what kind of thing each is. An unknown package gives null: callers then show it
 * by the name it has in the project.
 */
import type { TechCategory } from '@codeatlas/shared';

export interface CatalogEntry {
  /** canonical technology id, e.g. "tech:express" */
  id: string;
  name: string;
  category: TechCategory;
}

/** Internal seed format: compact, with the names under which the entry is found. */
interface Seed {
  slug: string;
  name: string;
  cat: TechCategory;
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

const LANGUAGE_SEEDS: Seed[] = [
  { slug: 'javascript', name: 'JavaScript', cat: 'language', langs: ['javascript', 'js', 'jsx', 'mjs', 'cjs', 'ecmascript'] },
  { slug: 'typescript', name: 'TypeScript', cat: 'language', npm: ['typescript'], langs: ['typescript', 'ts', 'tsx', 'mts', 'cts'] },
  { slug: 'python', name: 'Python', cat: 'language', langs: ['python', 'py', 'python3'] },
  { slug: 'sql', name: 'SQL', cat: 'language', langs: ['sql', 'plsql', 'pgsql', 'sqlite-sql'] },
  { slug: 'html', name: 'HTML', cat: 'language', langs: ['html', 'htm', 'xhtml'] },
  { slug: 'css', name: 'CSS', cat: 'language', langs: ['css', 'scss', 'sass', 'less'] },
  { slug: 'shell', name: 'Shell (Bash)', cat: 'language', langs: ['shell', 'bash', 'sh', 'zsh'] },
  { slug: 'powershell', name: 'PowerShell', cat: 'language', langs: ['powershell', 'ps1', 'pwsh'] },
  { slug: 'json', name: 'JSON', cat: 'language', langs: ['json', 'jsonc', 'json5'] },
  { slug: 'yaml', name: 'YAML', cat: 'language', langs: ['yaml', 'yml'] },
  { slug: 'toml', name: 'TOML', cat: 'language', langs: ['toml'] },
  { slug: 'markdown', name: 'Markdown', cat: 'language', langs: ['markdown', 'md', 'mdx'] },
  { slug: 'go', name: 'Go', cat: 'language', langs: ['go', 'golang'] },
  { slug: 'rust', name: 'Rust', cat: 'language', langs: ['rust', 'rs'] },
  { slug: 'java', name: 'Java', cat: 'language', langs: ['java'] },
  { slug: 'kotlin', name: 'Kotlin', cat: 'language', langs: ['kotlin', 'kt', 'kts'] },
  { slug: 'csharp', name: 'C#', cat: 'language', langs: ['csharp', 'c#', 'cs'] },
  { slug: 'c', name: 'C', cat: 'language', langs: ['c', 'h'] },
  { slug: 'cpp', name: 'C++', cat: 'language', langs: ['cpp', 'c++', 'cc', 'cxx', 'hpp'] },
  { slug: 'ruby', name: 'Ruby', cat: 'language', langs: ['ruby', 'rb'] },
  { slug: 'php', name: 'PHP', cat: 'language', langs: ['php'] },
  { slug: 'swift', name: 'Swift', cat: 'language', langs: ['swift'] },
  { slug: 'scala', name: 'Scala', cat: 'language', langs: ['scala'] },
  { slug: 'r', name: 'R', cat: 'language', langs: ['r'] },
  { slug: 'jupyter', name: 'Jupyter notebooks', cat: 'tool', pypi: ['jupyter', 'notebook', 'jupyterlab', 'ipykernel', 'ipython'], imports: ['IPython'], langs: ['jupyter', 'notebook', 'ipynb'] },
];

const INFRA_SEEDS: Seed[] = [
  { slug: 'docker', name: 'Docker', cat: 'infrastructure', langs: ['dockerfile', 'docker'] },
  { slug: 'docker-compose', name: 'Docker Compose', cat: 'infrastructure', langs: ['docker-compose', 'compose'] },
  { slug: 'kubernetes', name: 'Kubernetes', cat: 'infrastructure', langs: ['kubernetes', 'k8s'] },
  { slug: 'helm', name: 'Helm', cat: 'infrastructure', langs: ['helm'] },
  { slug: 'terraform', name: 'Terraform', cat: 'infrastructure', langs: ['terraform', 'hcl', 'tf'] },
  { slug: 'github-actions', name: 'GitHub Actions', cat: 'infrastructure', langs: ['github-actions', 'github-workflow'] },
  { slug: 'gitlab-ci', name: 'GitLab CI/CD', cat: 'infrastructure', langs: ['gitlab-ci'] },
  { slug: 'jenkins', name: 'Jenkins', cat: 'infrastructure', langs: ['jenkins', 'jenkinsfile'] },
  { slug: 'circleci', name: 'CircleCI', cat: 'infrastructure', langs: ['circleci'] },
  { slug: 'make', name: 'Make', cat: 'build', langs: ['makefile', 'make'] },
  { slug: 'nginx', name: 'nginx', cat: 'infrastructure', langs: ['nginx'] },
];

const NODE_BUILTINS = [
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto', 'dgram', 'diagnostics_channel',
  'dns', 'domain', 'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'inspector', 'module', 'net', 'os', 'path', 'perf_hooks',
  'process', 'punycode', 'querystring', 'readline', 'repl', 'stream', 'stream/promises', 'string_decoder', 'sys', 'timers',
  'timers/promises', 'tls', 'trace_events', 'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib', 'test', 'sqlite',
];

const NODE_SEEDS: Seed[] = [
  { slug: 'nodejs', name: 'Node.js', cat: 'framework', langs: ['node', 'nodejs'] },
  { slug: 'node-test', name: 'node:test', cat: 'testing' },
  { slug: 'node-sqlite', name: 'node:sqlite', cat: 'database' },
];

const NPM_SEEDS: Seed[] = [
  // --- web frameworks / servers
  { slug: 'express', name: 'Express', cat: 'framework', npm: ['express'] },
  { slug: 'fastify', name: 'Fastify', cat: 'framework', npm: ['fastify'] },
  { slug: 'koa', name: 'Koa', cat: 'framework', npm: ['koa'] },
  { slug: 'hapi', name: 'hapi', cat: 'framework', npm: ['@hapi/hapi', 'hapi'] },
  { slug: 'hono', name: 'Hono', cat: 'framework', npm: ['hono'] },
  { slug: 'nestjs', name: 'NestJS', cat: 'framework', npmScopes: ['@nestjs'] },
  { slug: 'nextjs', name: 'Next.js', cat: 'framework', npm: ['next'] },
  { slug: 'nuxt', name: 'Nuxt', cat: 'framework', npm: ['nuxt'] },
  { slug: 'sveltekit', name: 'SvelteKit', cat: 'framework', npm: ['@sveltejs/kit'] },
  { slug: 'remix', name: 'Remix', cat: 'framework', npmScopes: ['@remix-run'] },
  { slug: 'electron', name: 'Electron', cat: 'framework', npm: ['electron'] },
  { slug: 'socket-io', name: 'Socket.IO', cat: 'library', npm: ['socket.io', 'socket.io-client'] },
  { slug: 'ws', name: 'ws', cat: 'library', npm: ['ws'] },
  // --- express middleware ecosystem
  { slug: 'cors-middleware', name: 'cors (Express middleware)', cat: 'library', npm: ['cors'] },
  { slug: 'helmet', name: 'Helmet', cat: 'library', npm: ['helmet'] },
  { slug: 'morgan', name: 'morgan', cat: 'library', npm: ['morgan'] },
  { slug: 'body-parser', name: 'body-parser', cat: 'library', npm: ['body-parser'] },
  { slug: 'cookie-parser', name: 'cookie-parser', cat: 'library', npm: ['cookie-parser'] },
  { slug: 'express-session', name: 'express-session', cat: 'library', npm: ['express-session'] },
  { slug: 'express-rate-limit', name: 'express-rate-limit', cat: 'library', npm: ['express-rate-limit'] },
  { slug: 'compression', name: 'compression', cat: 'library', npm: ['compression'] },
  { slug: 'multer', name: 'Multer', cat: 'library', npm: ['multer'] },
  { slug: 'swagger', name: 'Swagger / OpenAPI tooling', cat: 'tool', npm: ['swagger-ui-express', 'swagger-jsdoc', '@fastify/swagger'] },
  // --- configuration
  { slug: 'dotenv', name: 'dotenv', cat: 'library', npm: ['dotenv'] },
  { slug: 'cross-env', name: 'cross-env', cat: 'tool', npm: ['cross-env'] },
  // --- validation
  { slug: 'zod', name: 'Zod', cat: 'library', npm: ['zod'] },
  { slug: 'joi', name: 'Joi', cat: 'library', npm: ['joi', '@hapi/joi'] },
  { slug: 'yup', name: 'Yup', cat: 'library', npm: ['yup'] },
  { slug: 'ajv', name: 'Ajv', cat: 'library', npm: ['ajv'] },
  { slug: 'express-validator', name: 'express-validator', cat: 'library', npm: ['express-validator'] },
  { slug: 'class-validator', name: 'class-validator', cat: 'library', npm: ['class-validator'] },
  { slug: 'valibot', name: 'Valibot', cat: 'library', npm: ['valibot'] },
  { slug: 'typebox', name: 'TypeBox', cat: 'library', npm: ['@sinclair/typebox'] },
  // --- databases / ORMs
  { slug: 'better-sqlite3', name: 'better-sqlite3', cat: 'database', npm: ['better-sqlite3'] },
  { slug: 'sqlite3', name: 'sqlite3 (Node.js)', cat: 'database', npm: ['sqlite3', 'sqlite'] },
  { slug: 'pg', name: 'node-postgres (pg)', cat: 'database', npm: ['pg', 'pg-pool'] },
  { slug: 'postgres-js', name: 'Postgres.js', cat: 'database', npm: ['postgres'] },
  { slug: 'mysql2', name: 'mysql2', cat: 'database', npm: ['mysql2'] },
  { slug: 'mysql', name: 'mysql (Node.js)', cat: 'database', npm: ['mysql'] },
  { slug: 'mssql', name: 'mssql', cat: 'database', npm: ['mssql', 'tedious'] },
  { slug: 'prisma', name: 'Prisma', cat: 'database', npm: ['prisma', '@prisma/client'] },
  { slug: 'sequelize', name: 'Sequelize', cat: 'database', npm: ['sequelize'] },
  { slug: 'typeorm', name: 'TypeORM', cat: 'database', npm: ['typeorm'] },
  { slug: 'drizzle-orm', name: 'Drizzle ORM', cat: 'database', npm: ['drizzle-orm', 'drizzle-kit'] },
  { slug: 'kysely', name: 'Kysely', cat: 'database', npm: ['kysely'] },
  { slug: 'knex', name: 'Knex.js', cat: 'database', npm: ['knex'] },
  { slug: 'mikro-orm', name: 'MikroORM', cat: 'database', npmScopes: ['@mikro-orm'] },
  { slug: 'mongoose', name: 'Mongoose', cat: 'database', npm: ['mongoose'] },
  { slug: 'mongodb', name: 'MongoDB driver', cat: 'database', npm: ['mongodb'], pypi: ['pymongo', 'motor'] },
  { slug: 'redis', name: 'Redis client', cat: 'database', npm: ['redis'], pypi: ['redis'] },
  { slug: 'ioredis', name: 'ioredis', cat: 'database', npm: ['ioredis'] },
  { slug: 'supabase', name: 'Supabase client', cat: 'database', npm: ['@supabase/supabase-js'], pypi: ['supabase'] },
  { slug: 'firebase', name: 'Firebase', cat: 'database', npm: ['firebase', 'firebase-admin'], pypi: ['firebase-admin'], imports: ['firebase_admin'] },
  { slug: 'neo4j', name: 'Neo4j driver', cat: 'database', npm: ['neo4j-driver'], pypi: ['neo4j'] },
  { slug: 'duckdb', name: 'DuckDB', cat: 'database', npm: ['duckdb', '@duckdb/node-api'], pypi: ['duckdb'] },
  { slug: 'elasticsearch', name: 'Elasticsearch client', cat: 'database', npm: ['@elastic/elasticsearch'], pypi: ['elasticsearch'] },
  { slug: 'opensearch', name: 'OpenSearch client', cat: 'database', npm: ['@opensearch-project/opensearch'], pypi: ['opensearch-py'], imports: ['opensearchpy'] },
  // --- queues / streaming / cloud
  { slug: 'kafkajs', name: 'KafkaJS', cat: 'library', npm: ['kafkajs'] },
  { slug: 'bullmq', name: 'BullMQ', cat: 'library', npm: ['bullmq'] },
  { slug: 'bull', name: 'Bull', cat: 'library', npm: ['bull'] },
  { slug: 'amqplib', name: 'amqplib', cat: 'library', npm: ['amqplib'] },
  { slug: 'nats', name: 'NATS client', cat: 'library', npm: ['nats'], pypi: ['nats-py'], imports: ['nats'] },
  { slug: 'aws-sdk-js', name: 'AWS SDK for JavaScript', cat: 'library', npm: ['aws-sdk'], npmScopes: ['@aws-sdk'] },
  { slug: 'google-cloud-node', name: 'Google Cloud client libraries (Node.js)', cat: 'library', npmScopes: ['@google-cloud'] },
  { slug: 'azure-sdk-js', name: 'Azure SDK for JavaScript', cat: 'library', npmScopes: ['@azure'] },
  { slug: 'rxjs', name: 'RxJS', cat: 'library', npm: ['rxjs'] },
  { slug: 'eventemitter3', name: 'EventEmitter3', cat: 'library', npm: ['eventemitter3'] },
  { slug: 'node-cron', name: 'node-cron', cat: 'library', npm: ['node-cron', 'cron'] },
  // --- React / frontend
  { slug: 'react', name: 'React', cat: 'framework', npm: ['react', 'react-dom'] },
  { slug: 'react-router', name: 'React Router', cat: 'library', npm: ['react-router', 'react-router-dom'] },
  { slug: 'tanstack-query', name: 'TanStack Query', cat: 'library', npm: ['@tanstack/react-query', 'react-query'] },
  { slug: 'swr', name: 'SWR', cat: 'library', npm: ['swr'] },
  { slug: 'redux', name: 'Redux', cat: 'library', npm: ['redux', 'react-redux'] },
  { slug: 'redux-toolkit', name: 'Redux Toolkit', cat: 'library', npm: ['@reduxjs/toolkit'] },
  { slug: 'zustand', name: 'Zustand', cat: 'library', npm: ['zustand'] },
  { slug: 'jotai', name: 'Jotai', cat: 'library', npm: ['jotai'] },
  { slug: 'mobx', name: 'MobX', cat: 'library', npm: ['mobx', 'mobx-react', 'mobx-react-lite'] },
  { slug: 'styled-components', name: 'styled-components', cat: 'library', npm: ['styled-components'] },
  { slug: 'emotion', name: 'Emotion', cat: 'library', npmScopes: ['@emotion'] },
  { slug: 'tailwindcss', name: 'Tailwind CSS', cat: 'library', npm: ['tailwindcss'] },
  { slug: 'mui', name: 'MUI (Material UI)', cat: 'library', npmScopes: ['@mui'] },
  { slug: 'chakra-ui', name: 'Chakra UI', cat: 'library', npmScopes: ['@chakra-ui'] },
  { slug: 'radix-ui', name: 'Radix UI', cat: 'library', npmScopes: ['@radix-ui'] },
  { slug: 'react-hook-form', name: 'React Hook Form', cat: 'library', npm: ['react-hook-form'] },
  { slug: 'formik', name: 'Formik', cat: 'library', npm: ['formik'] },
  { slug: 'react-flow', name: 'React Flow', cat: 'library', npm: ['@xyflow/react', 'reactflow'] },
  { slug: 'elkjs', name: 'ELK.js', cat: 'library', npm: ['elkjs'] },
  { slug: 'vue', name: 'Vue', cat: 'framework', npm: ['vue'] },
  { slug: 'vue-router', name: 'Vue Router', cat: 'library', npm: ['vue-router'] },
  { slug: 'pinia', name: 'Pinia', cat: 'library', npm: ['pinia'] },
  { slug: 'angular', name: 'Angular', cat: 'framework', npmScopes: ['@angular'] },
  { slug: 'svelte', name: 'Svelte', cat: 'framework', npm: ['svelte'] },
  { slug: 'solid', name: 'SolidJS', cat: 'framework', npm: ['solid-js'] },
  { slug: 'preact', name: 'Preact', cat: 'framework', npm: ['preact'] },
  { slug: 'jquery', name: 'jQuery', cat: 'library', npm: ['jquery'] },
  { slug: 'd3', name: 'D3', cat: 'library', npm: ['d3'] },
  { slug: 'chartjs', name: 'Chart.js', cat: 'library', npm: ['chart.js', 'react-chartjs-2'] },
  { slug: 'threejs', name: 'three.js', cat: 'library', npm: ['three'] },
  { slug: 'codemirror', name: 'CodeMirror', cat: 'library', npm: ['codemirror'], npmScopes: ['@codemirror'] },
  // --- HTTP clients / APIs
  { slug: 'axios', name: 'Axios', cat: 'library', npm: ['axios'] },
  { slug: 'node-fetch', name: 'node-fetch', cat: 'library', npm: ['node-fetch', 'cross-fetch', 'isomorphic-fetch'] },
  { slug: 'got', name: 'Got', cat: 'library', npm: ['got'] },
  { slug: 'ky', name: 'Ky', cat: 'library', npm: ['ky'] },
  { slug: 'superagent', name: 'SuperAgent', cat: 'library', npm: ['superagent'] },
  { slug: 'undici', name: 'undici', cat: 'library', npm: ['undici'] },
  { slug: 'graphql', name: 'GraphQL', cat: 'protocol', npm: ['graphql'], pypi: ['graphql-core', 'strawberry-graphql'], imports: ['graphql', 'strawberry'] },
  { slug: 'apollo', name: 'Apollo GraphQL', cat: 'library', npm: ['apollo-server', 'apollo-server-express'], npmScopes: ['@apollo'] },
  { slug: 'trpc', name: 'tRPC', cat: 'library', npmScopes: ['@trpc'] },
  { slug: 'grpc', name: 'gRPC', cat: 'protocol', npmScopes: ['@grpc'], pypi: ['grpcio', 'grpcio-tools'], imports: ['grpc'] },
  // --- testing
  { slug: 'jest', name: 'Jest', cat: 'testing', npm: ['jest', 'ts-jest', '@jest/globals'] },
  { slug: 'vitest', name: 'Vitest', cat: 'testing', npm: ['vitest'] },
  { slug: 'mocha', name: 'Mocha', cat: 'testing', npm: ['mocha'] },
  { slug: 'chai', name: 'Chai', cat: 'testing', npm: ['chai'] },
  { slug: 'ava', name: 'AVA', cat: 'testing', npm: ['ava'] },
  { slug: 'sinon', name: 'Sinon.JS', cat: 'testing', npm: ['sinon'] },
  { slug: 'supertest', name: 'SuperTest', cat: 'testing', npm: ['supertest'] },
  { slug: 'testing-library', name: 'Testing Library', cat: 'testing', npmScopes: ['@testing-library'] },
  { slug: 'cypress', name: 'Cypress', cat: 'testing', npm: ['cypress'] },
  { slug: 'playwright', name: 'Playwright', cat: 'testing', npm: ['playwright', '@playwright/test'], pypi: ['playwright'] },
  { slug: 'puppeteer', name: 'Puppeteer', cat: 'tool', npm: ['puppeteer', 'puppeteer-core'] },
  { slug: 'nock', name: 'Nock', cat: 'testing', npm: ['nock'] },
  { slug: 'msw', name: 'Mock Service Worker', cat: 'testing', npm: ['msw'] },
  { slug: 'istanbul', name: 'Istanbul / c8 coverage', cat: 'testing', npm: ['nyc', 'c8', '@vitest/coverage-v8', '@vitest/coverage-istanbul'] },
  // --- build tooling
  { slug: 'ts-node', name: 'ts-node', cat: 'build', npm: ['ts-node'] },
  { slug: 'tsx', name: 'tsx', cat: 'build', npm: ['tsx'] },
  { slug: 'esbuild', name: 'esbuild', cat: 'build', npm: ['esbuild'] },
  { slug: 'vite', name: 'Vite', cat: 'build', npm: ['vite', '@vitejs/plugin-react'] },
  { slug: 'webpack', name: 'webpack', cat: 'build', npm: ['webpack', 'webpack-cli', 'webpack-dev-server'] },
  { slug: 'rollup', name: 'Rollup', cat: 'build', npm: ['rollup'] },
  { slug: 'parcel', name: 'Parcel', cat: 'build', npm: ['parcel'] },
  { slug: 'babel', name: 'Babel', cat: 'build', npmScopes: ['@babel'] },
  { slug: 'swc', name: 'SWC', cat: 'build', npm: ['@swc/core'] },
  { slug: 'eslint', name: 'ESLint', cat: 'tool', npm: ['eslint'], npmScopes: ['@typescript-eslint'] },
  { slug: 'prettier', name: 'Prettier', cat: 'tool', npm: ['prettier'] },
  { slug: 'nodemon', name: 'nodemon', cat: 'tool', npm: ['nodemon'] },
  { slug: 'concurrently', name: 'concurrently', cat: 'tool', npm: ['concurrently', 'npm-run-all'] },
  { slug: 'pm2', name: 'PM2', cat: 'tool', npm: ['pm2'] },
  { slug: 'lerna', name: 'Lerna', cat: 'build', npm: ['lerna'] },
  { slug: 'nx', name: 'Nx', cat: 'build', npm: ['nx'], npmScopes: ['@nx', '@nrwl'] },
  { slug: 'turborepo', name: 'Turborepo', cat: 'build', npm: ['turbo'] },
  { slug: 'husky', name: 'Husky', cat: 'tool', npm: ['husky', 'lint-staged'] },
  // --- logging / observability
  { slug: 'winston', name: 'winston', cat: 'library', npm: ['winston'] },
  { slug: 'pino', name: 'Pino', cat: 'library', npm: ['pino', 'pino-http', 'pino-pretty'] },
  { slug: 'bunyan', name: 'Bunyan', cat: 'library', npm: ['bunyan'] },
  { slug: 'debug', name: 'debug', cat: 'library', npm: ['debug'] },
  { slug: 'sentry', name: 'Sentry SDK', cat: 'library', npmScopes: ['@sentry'], pypi: ['sentry-sdk'], imports: ['sentry_sdk'] },
  { slug: 'opentelemetry', name: 'OpenTelemetry', cat: 'library', npmScopes: ['@opentelemetry'], pypiPrefixes: ['opentelemetry-'], imports: ['opentelemetry'] },
  { slug: 'prometheus-client', name: 'Prometheus client', cat: 'library', npm: ['prom-client'], pypi: ['prometheus-client'] },
  // --- auth / security
  { slug: 'passport', name: 'Passport', cat: 'library', npm: ['passport', 'passport-local', 'passport-jwt'] },
  { slug: 'jsonwebtoken', name: 'jsonwebtoken', cat: 'library', npm: ['jsonwebtoken'] },
  { slug: 'jose', name: 'jose', cat: 'library', npm: ['jose'] },
  { slug: 'openid-client', name: 'openid-client', cat: 'library', npm: ['openid-client'] },
  { slug: 'bcrypt', name: 'bcrypt', cat: 'library', npm: ['bcrypt', 'bcryptjs'], pypi: ['bcrypt'] },
  { slug: 'argon2', name: 'Argon2', cat: 'library', npm: ['argon2'], pypi: ['argon2-cffi'], imports: ['argon2'] },
  { slug: 'authjs', name: 'Auth.js (NextAuth)', cat: 'library', npm: ['next-auth', '@auth/core'] },
  { slug: 'dompurify', name: 'DOMPurify', cat: 'library', npm: ['dompurify', 'isomorphic-dompurify'] },
  { slug: 'sanitize-html', name: 'sanitize-html', cat: 'library', npm: ['sanitize-html'] },
  // --- utilities
  { slug: 'lodash', name: 'Lodash', cat: 'library', npm: ['lodash', 'lodash-es', 'underscore'] },
  { slug: 'dayjs', name: 'Day.js', cat: 'library', npm: ['dayjs'] },
  { slug: 'moment', name: 'Moment.js', cat: 'library', npm: ['moment', 'moment-timezone'] },
  { slug: 'date-fns', name: 'date-fns', cat: 'library', npm: ['date-fns'] },
  { slug: 'uuid', name: 'uuid', cat: 'library', npm: ['uuid', 'nanoid'] },
  { slug: 'commander', name: 'Commander.js', cat: 'library', npm: ['commander'] },
  { slug: 'yargs', name: 'yargs', cat: 'library', npm: ['yargs'] },
  { slug: 'inquirer', name: 'Inquirer.js', cat: 'library', npm: ['inquirer', '@inquirer/prompts'] },
  { slug: 'chalk', name: 'chalk', cat: 'library', npm: ['chalk', 'ora', 'picocolors'] },
  { slug: 'p-retry', name: 'p-retry', cat: 'library', npm: ['p-retry'] },
  { slug: 'async-retry', name: 'async-retry', cat: 'library', npm: ['async-retry', 'retry'] },
  { slug: 'axios-retry', name: 'axios-retry', cat: 'library', npm: ['axios-retry'] },
  { slug: 'p-limit', name: 'p-limit', cat: 'library', npm: ['p-limit'] },
  { slug: 'p-queue', name: 'p-queue', cat: 'library', npm: ['p-queue'] },
  { slug: 'bottleneck', name: 'Bottleneck', cat: 'library', npm: ['bottleneck'] },
  { slug: 'lru-cache', name: 'lru-cache', cat: 'library', npm: ['lru-cache', 'quick-lru'] },
  { slug: 'node-cache', name: 'node-cache', cat: 'library', npm: ['node-cache', 'memory-cache'] },
  { slug: 'keyv', name: 'Keyv', cat: 'library', npm: ['keyv', 'cache-manager'] },
  { slug: 'cheerio', name: 'Cheerio', cat: 'library', npm: ['cheerio'] },
  { slug: 'jsdom', name: 'jsdom', cat: 'library', npm: ['jsdom', 'happy-dom'] },
  { slug: 'marked', name: 'Marked', cat: 'library', npm: ['marked', 'markdown-it', 'react-markdown'] },
  { slug: 'js-yaml', name: 'YAML parser (JS)', cat: 'library', npm: ['js-yaml', 'yaml'] },
  { slug: 'nodemailer', name: 'Nodemailer', cat: 'library', npm: ['nodemailer'] },
  { slug: 'stripe', name: 'Stripe SDK', cat: 'library', npm: ['stripe', '@stripe/stripe-js'], pypi: ['stripe'] },
  { slug: 'sharp', name: 'sharp', cat: 'library', npm: ['sharp'] },
];

const AI_SEEDS: Seed[] = [
  { slug: 'anthropic-sdk', name: 'Anthropic SDK', cat: 'ai', npm: ['@anthropic-ai/sdk'], pypi: ['anthropic'] },
  { slug: 'openai-sdk', name: 'OpenAI SDK', cat: 'ai', npm: ['openai'], pypi: ['openai'] },
  { slug: 'google-genai', name: 'Google Gen AI SDK', cat: 'ai', npm: ['@google/generative-ai', '@google/genai'], pypi: ['google-generativeai', 'google-genai'], imports: ['google.generativeai', 'google.genai'] },
  { slug: 'cohere', name: 'Cohere SDK', cat: 'ai', npm: ['cohere-ai'], pypi: ['cohere'] },
  { slug: 'mistral', name: 'Mistral AI SDK', cat: 'ai', npm: ['@mistralai/mistralai'], pypi: ['mistralai'] },
  { slug: 'ollama', name: 'Ollama client', cat: 'ai', npm: ['ollama'], pypi: ['ollama'] },
  { slug: 'vercel-ai-sdk', name: 'AI SDK (Vercel)', cat: 'ai', npm: ['ai'], npmScopes: ['@ai-sdk'] },
  { slug: 'langchain', name: 'LangChain', cat: 'ai', npm: ['langchain'], pypi: ['langchain', 'langchain-core', 'langchain-community', 'langchain-openai', 'langchain-anthropic', 'langchain-text-splitters'], imports: ['langchain', 'langchain_core', 'langchain_community', 'langchain_openai', 'langchain_anthropic', 'langchain_text_splitters'] },
  { slug: 'langchain-js', name: 'LangChain.js packages', cat: 'ai', npmScopes: ['@langchain'] },
  { slug: 'langgraph', name: 'LangGraph', cat: 'ai', npm: ['@langchain/langgraph'], pypi: ['langgraph'] },
  { slug: 'llama-index', name: 'LlamaIndex', cat: 'ai', pypi: ['llama-index', 'llama-index-core'], imports: ['llama_index'], npm: ['llamaindex'] },
  { slug: 'transformers', name: 'Hugging Face Transformers', cat: 'ai', pypi: ['transformers'] },
  { slug: 'transformers-js', name: 'Transformers.js', cat: 'ai', npm: ['@huggingface/transformers', '@xenova/transformers'] },
  { slug: 'huggingface-hub', name: 'Hugging Face Hub client', cat: 'ai', pypi: ['huggingface-hub'], npm: ['@huggingface/hub', '@huggingface/inference'] },
  { slug: 'hf-datasets', name: 'Hugging Face Datasets', cat: 'ai', pypi: ['datasets'] },
  { slug: 'sentence-transformers', name: 'Sentence Transformers', cat: 'ai', pypi: ['sentence-transformers'] },
  { slug: 'tiktoken', name: 'tiktoken', cat: 'ai', pypi: ['tiktoken'], npm: ['tiktoken', 'js-tiktoken'] },
  { slug: 'instructor', name: 'Instructor', cat: 'ai', pypi: ['instructor'] },
  { slug: 'dspy', name: 'DSPy', cat: 'ai', pypi: ['dspy', 'dspy-ai'] },
  { slug: 'ragas', name: 'Ragas', cat: 'ai', pypi: ['ragas'] },
  { slug: 'deepeval', name: 'DeepEval', cat: 'ai', pypi: ['deepeval'] },
  { slug: 'faiss', name: 'FAISS', cat: 'ai', pypi: ['faiss-cpu', 'faiss-gpu'], imports: ['faiss'] },
  { slug: 'chroma', name: 'Chroma', cat: 'ai', npm: ['chromadb'], pypi: ['chromadb'] },
  { slug: 'pinecone', name: 'Pinecone', cat: 'ai', npm: ['@pinecone-database/pinecone'], pypi: ['pinecone', 'pinecone-client'] },
  { slug: 'qdrant', name: 'Qdrant', cat: 'ai', npm: ['@qdrant/js-client-rest'], pypi: ['qdrant-client'] },
  { slug: 'weaviate', name: 'Weaviate', cat: 'ai', npm: ['weaviate-client', 'weaviate-ts-client'], pypi: ['weaviate-client'], imports: ['weaviate'] },
  { slug: 'milvus', name: 'Milvus', cat: 'ai', npm: ['@zilliz/milvus2-sdk-node'], pypi: ['pymilvus'] },
  { slug: 'lancedb', name: 'LanceDB', cat: 'ai', npm: ['@lancedb/lancedb', 'vectordb'], pypi: ['lancedb'] },
  { slug: 'pgvector', name: 'pgvector', cat: 'ai', npm: ['pgvector'], pypi: ['pgvector'] },
  { slug: 'hnswlib', name: 'hnswlib', cat: 'ai', npm: ['hnswlib-node'], pypi: ['hnswlib'] },
  { slug: 'annoy', name: 'Annoy', cat: 'ai', pypi: ['annoy'] },
  { slug: 'rank-bm25', name: 'rank_bm25', cat: 'ai', pypi: ['rank-bm25'] },
];

const PYPI_SEEDS: Seed[] = [
  // --- web
  { slug: 'fastapi', name: 'FastAPI', cat: 'framework', pypi: ['fastapi'] },
  { slug: 'flask', name: 'Flask', cat: 'framework', pypi: ['flask'] },
  { slug: 'django', name: 'Django', cat: 'framework', pypi: ['django'] },
  { slug: 'django-rest-framework', name: 'Django REST framework', cat: 'framework', pypi: ['djangorestframework'], imports: ['rest_framework'] },
  { slug: 'starlette', name: 'Starlette', cat: 'framework', pypi: ['starlette'] },
  { slug: 'uvicorn', name: 'Uvicorn', cat: 'tool', pypi: ['uvicorn'] },
  { slug: 'gunicorn', name: 'Gunicorn', cat: 'tool', pypi: ['gunicorn'] },
  { slug: 'aiohttp', name: 'aiohttp', cat: 'framework', pypi: ['aiohttp'] },
  { slug: 'tornado', name: 'Tornado', cat: 'framework', pypi: ['tornado'] },
  { slug: 'sanic', name: 'Sanic', cat: 'framework', pypi: ['sanic'] },
  { slug: 'flask-cors', name: 'Flask-CORS', cat: 'library', pypi: ['flask-cors'] },
  { slug: 'slowapi', name: 'SlowAPI', cat: 'library', pypi: ['slowapi'] },
  { slug: 'streamlit', name: 'Streamlit', cat: 'framework', pypi: ['streamlit'] },
  { slug: 'gradio', name: 'Gradio', cat: 'framework', pypi: ['gradio'] },
  { slug: 'jinja2', name: 'Jinja', cat: 'library', pypi: ['jinja2'] },
  { slug: 'websockets', name: 'websockets', cat: 'library', pypi: ['websockets'] },
  // --- validation / models
  { slug: 'pydantic', name: 'Pydantic', cat: 'library', pypi: ['pydantic'] },
  { slug: 'pydantic-settings', name: 'pydantic-settings', cat: 'library', pypi: ['pydantic-settings'] },
  { slug: 'marshmallow', name: 'marshmallow', cat: 'library', pypi: ['marshmallow'] },
  { slug: 'jsonschema', name: 'jsonschema (Python)', cat: 'library', pypi: ['jsonschema'] },
  { slug: 'attrs', name: 'attrs', cat: 'library', pypi: ['attrs'], imports: ['attr'] },
  // --- databases
  { slug: 'sqlalchemy', name: 'SQLAlchemy', cat: 'database', pypi: ['sqlalchemy'] },
  { slug: 'alembic', name: 'Alembic', cat: 'database', pypi: ['alembic'] },
  { slug: 'sqlmodel', name: 'SQLModel', cat: 'database', pypi: ['sqlmodel'] },
  { slug: 'peewee', name: 'peewee', cat: 'database', pypi: ['peewee'] },
  { slug: 'tortoise-orm', name: 'Tortoise ORM', cat: 'database', pypi: ['tortoise-orm'], imports: ['tortoise'] },
  { slug: 'psycopg2', name: 'psycopg2', cat: 'database', pypi: ['psycopg2', 'psycopg2-binary'] },
  { slug: 'psycopg', name: 'psycopg 3', cat: 'database', pypi: ['psycopg', 'psycopg-binary'] },
  { slug: 'asyncpg', name: 'asyncpg', cat: 'database', pypi: ['asyncpg'] },
  { slug: 'pymysql', name: 'PyMySQL', cat: 'database', pypi: ['pymysql'] },
  { slug: 'mysqlclient', name: 'mysqlclient', cat: 'database', pypi: ['mysqlclient'], imports: ['MySQLdb'] },
  { slug: 'aiosqlite', name: 'aiosqlite', cat: 'database', pypi: ['aiosqlite'] },
  // --- queues / streaming / cloud
  { slug: 'celery', name: 'Celery', cat: 'library', pypi: ['celery'] },
  { slug: 'rq', name: 'RQ (Redis Queue)', cat: 'library', pypi: ['rq'] },
  { slug: 'dramatiq', name: 'Dramatiq', cat: 'library', pypi: ['dramatiq'] },
  { slug: 'pika', name: 'Pika', cat: 'library', pypi: ['pika', 'aio-pika'] },
  { slug: 'kombu', name: 'Kombu', cat: 'library', pypi: ['kombu'] },
  { slug: 'kafka-python', name: 'kafka-python', cat: 'library', pypi: ['kafka-python', 'kafka-python-ng'], imports: ['kafka'] },
  { slug: 'confluent-kafka', name: 'confluent-kafka', cat: 'library', pypi: ['confluent-kafka'] },
  { slug: 'aiokafka', name: 'aiokafka', cat: 'library', pypi: ['aiokafka'] },
  { slug: 'faust', name: 'Faust', cat: 'library', pypi: ['faust-streaming', 'faust'], imports: ['faust'] },
  { slug: 'boto3', name: 'AWS SDK for Python (boto3)', cat: 'library', pypi: ['boto3', 'botocore', 'aioboto3'] },
  { slug: 'google-cloud-python', name: 'Google Cloud client libraries (Python)', cat: 'library', pypiPrefixes: ['google-cloud-'], imports: ['google.cloud'] },
  { slug: 'azure-sdk-python', name: 'Azure SDK for Python', cat: 'library', pypiPrefixes: ['azure-'], imports: ['azure'] },
  // --- HTTP
  { slug: 'requests', name: 'Requests', cat: 'library', pypi: ['requests'] },
  { slug: 'httpx', name: 'HTTPX', cat: 'library', pypi: ['httpx'] },
  { slug: 'urllib3', name: 'urllib3', cat: 'library', pypi: ['urllib3'] },
  // --- testing / quality
  { slug: 'pytest', name: 'pytest', cat: 'testing', pypi: ['pytest'] },
  { slug: 'pytest-mock', name: 'pytest-mock', cat: 'testing', pypi: ['pytest-mock'] },
  { slug: 'pytest-asyncio', name: 'pytest-asyncio', cat: 'testing', pypi: ['pytest-asyncio'] },
  { slug: 'coverage-py', name: 'Coverage.py', cat: 'testing', pypi: ['coverage', 'pytest-cov'] },
  { slug: 'hypothesis', name: 'Hypothesis', cat: 'testing', pypi: ['hypothesis'] },
  { slug: 'http-mocking-py', name: 'responses / respx', cat: 'testing', pypi: ['responses', 'respx', 'requests-mock'] },
  { slug: 'freezegun', name: 'FreezeGun', cat: 'testing', pypi: ['freezegun'] },
  { slug: 'tox', name: 'tox / nox', cat: 'tool', pypi: ['tox', 'nox'] },
  { slug: 'mypy', name: 'mypy', cat: 'tool', pypi: ['mypy'] },
  { slug: 'pyright', name: 'Pyright', cat: 'tool', pypi: ['pyright'], npm: ['pyright'] },
  { slug: 'ruff', name: 'Ruff', cat: 'tool', pypi: ['ruff'] },
  { slug: 'black', name: 'Black', cat: 'tool', pypi: ['black'] },
  { slug: 'flake8', name: 'Flake8', cat: 'tool', pypi: ['flake8'] },
  { slug: 'pylint', name: 'Pylint', cat: 'tool', pypi: ['pylint'] },
  { slug: 'isort', name: 'isort', cat: 'tool', pypi: ['isort'] },
  { slug: 'poetry', name: 'Poetry', cat: 'build', pypi: ['poetry', 'poetry-core'] },
  { slug: 'uv', name: 'uv', cat: 'build', pypi: ['uv'] },
  { slug: 'setuptools', name: 'setuptools', cat: 'build', pypi: ['setuptools', 'wheel', 'hatchling', 'flit-core'] },
  // --- logging / CLI / utilities
  { slug: 'structlog', name: 'structlog', cat: 'library', pypi: ['structlog'] },
  { slug: 'loguru', name: 'Loguru', cat: 'library', pypi: ['loguru'] },
  { slug: 'click', name: 'Click', cat: 'library', pypi: ['click'] },
  { slug: 'typer', name: 'Typer', cat: 'library', pypi: ['typer'] },
  { slug: 'rich', name: 'Rich', cat: 'library', pypi: ['rich'] },
  { slug: 'tqdm', name: 'tqdm', cat: 'library', pypi: ['tqdm'] },
  { slug: 'python-dotenv', name: 'python-dotenv', cat: 'library', pypi: ['python-dotenv'], imports: ['dotenv'] },
  { slug: 'pyyaml', name: 'PyYAML', cat: 'library', pypi: ['pyyaml'], imports: ['yaml'] },
  { slug: 'beautifulsoup4', name: 'Beautiful Soup', cat: 'library', pypi: ['beautifulsoup4'], imports: ['bs4'] },
  { slug: 'lxml', name: 'lxml', cat: 'library', pypi: ['lxml'] },
  { slug: 'scrapy', name: 'Scrapy', cat: 'framework', pypi: ['scrapy'] },
  { slug: 'selenium', name: 'Selenium', cat: 'tool', pypi: ['selenium'], npm: ['selenium-webdriver'] },
  { slug: 'pyjwt', name: 'PyJWT', cat: 'library', pypi: ['pyjwt'], imports: ['jwt'] },
  { slug: 'python-jose', name: 'python-jose', cat: 'library', pypi: ['python-jose'], imports: ['jose'] },
  { slug: 'passlib', name: 'Passlib', cat: 'library', pypi: ['passlib'] },
  { slug: 'authlib', name: 'Authlib', cat: 'library', pypi: ['authlib'] },
  { slug: 'cryptography', name: 'cryptography', cat: 'library', pypi: ['cryptography'] },
  { slug: 'bleach', name: 'Bleach', cat: 'library', pypi: ['bleach', 'nh3'] },
  { slug: 'tenacity', name: 'Tenacity', cat: 'library', pypi: ['tenacity'] },
  { slug: 'backoff', name: 'backoff', cat: 'library', pypi: ['backoff'] },
  { slug: 'cachetools', name: 'cachetools', cat: 'library', pypi: ['cachetools'] },
  { slug: 'diskcache', name: 'DiskCache', cat: 'library', pypi: ['diskcache'] },
  { slug: 'apscheduler', name: 'APScheduler', cat: 'library', pypi: ['apscheduler', 'schedule'] },
  { slug: 'pillow', name: 'Pillow', cat: 'library', pypi: ['pillow'], imports: ['PIL'] },
  { slug: 'opencv', name: 'OpenCV', cat: 'library', pypi: ['opencv-python', 'opencv-python-headless', 'opencv-contrib-python'], imports: ['cv2'] },
  { slug: 'python-dateutil', name: 'dateutil', cat: 'library', pypi: ['python-dateutil'], imports: ['dateutil'] },
  // --- data / ML / statistics
  { slug: 'numpy', name: 'NumPy', cat: 'library', pypi: ['numpy'] },
  { slug: 'pandas', name: 'pandas', cat: 'library', pypi: ['pandas'] },
  { slug: 'polars', name: 'Polars', cat: 'library', pypi: ['polars'], npm: ['nodejs-polars'] },
  { slug: 'scipy', name: 'SciPy', cat: 'library', pypi: ['scipy'] },
  { slug: 'statsmodels', name: 'statsmodels', cat: 'library', pypi: ['statsmodels'] },
  { slug: 'pingouin', name: 'Pingouin', cat: 'library', pypi: ['pingouin'] },
  { slug: 'pymc', name: 'PyMC', cat: 'library', pypi: ['pymc', 'pymc3'] },
  { slug: 'dowhy', name: 'DoWhy', cat: 'library', pypi: ['dowhy'] },
  { slug: 'econml', name: 'EconML', cat: 'library', pypi: ['econml'] },
  { slug: 'scikit-learn', name: 'scikit-learn', cat: 'library', pypi: ['scikit-learn', 'sklearn'], imports: ['sklearn'] },
  { slug: 'pytorch', name: 'PyTorch', cat: 'library', pypi: ['torch', 'torchvision', 'torchaudio'] },
  { slug: 'tensorflow', name: 'TensorFlow', cat: 'library', pypi: ['tensorflow', 'tensorflow-cpu'], npmScopes: ['@tensorflow'] },
  { slug: 'keras', name: 'Keras', cat: 'library', pypi: ['keras'] },
  { slug: 'xgboost', name: 'XGBoost', cat: 'library', pypi: ['xgboost'] },
  { slug: 'lightgbm', name: 'LightGBM', cat: 'library', pypi: ['lightgbm'] },
  { slug: 'catboost', name: 'CatBoost', cat: 'library', pypi: ['catboost'] },
  { slug: 'mlflow', name: 'MLflow', cat: 'tool', pypi: ['mlflow'] },
  { slug: 'wandb', name: 'Weights & Biases', cat: 'tool', pypi: ['wandb'] },
  { slug: 'matplotlib', name: 'Matplotlib', cat: 'library', pypi: ['matplotlib'] },
  { slug: 'seaborn', name: 'seaborn', cat: 'library', pypi: ['seaborn'] },
  { slug: 'plotly', name: 'Plotly', cat: 'library', pypi: ['plotly'] },
  { slug: 'pyspark', name: 'PySpark', cat: 'library', pypi: ['pyspark'] },
  { slug: 'airflow', name: 'Apache Airflow', cat: 'framework', pypi: ['apache-airflow'], imports: ['airflow'] },
  { slug: 'prefect', name: 'Prefect', cat: 'framework', pypi: ['prefect'] },
  { slug: 'dagster', name: 'Dagster', cat: 'framework', pypi: ['dagster'] },
  { slug: 'luigi', name: 'Luigi', cat: 'framework', pypi: ['luigi'] },
  { slug: 'dbt', name: 'dbt', cat: 'tool', pypi: ['dbt-core'], pypiPrefixes: ['dbt-'], imports: ['dbt'] },
  { slug: 'great-expectations', name: 'Great Expectations', cat: 'library', pypi: ['great-expectations'] },
  { slug: 'pyarrow', name: 'PyArrow', cat: 'library', pypi: ['pyarrow'] },
  { slug: 'dask', name: 'Dask', cat: 'library', pypi: ['dask'] },
  { slug: 'ray', name: 'Ray', cat: 'library', pypi: ['ray'] },
  { slug: 'apache-beam', name: 'Apache Beam', cat: 'framework', pypi: ['apache-beam'] },
  { slug: 'flink', name: 'Apache Flink (PyFlink)', cat: 'framework', pypi: ['apache-flink'], imports: ['pyflink'] },
  { slug: 'networkx', name: 'NetworkX', cat: 'library', pypi: ['networkx'] },
  { slug: 'nltk', name: 'NLTK', cat: 'library', pypi: ['nltk'] },
  { slug: 'spacy', name: 'spaCy', cat: 'library', pypi: ['spacy'] },
  { slug: 'gensim', name: 'Gensim', cat: 'library', pypi: ['gensim'] },
  { slug: 'sympy', name: 'SymPy', cat: 'library', pypi: ['sympy'] },
];

/** Python standard-library modules worth naming (lookup by import name). */
const PY_STDLIB_SEEDS: Seed[] = [
  { slug: 'python-asyncio', name: 'asyncio', cat: 'library', stdlib: ['asyncio'] },
  { slug: 'python-sqlite3', name: 'sqlite3 (Python)', cat: 'database', stdlib: ['sqlite3'] },
  { slug: 'python-logging', name: 'logging', cat: 'library', stdlib: ['logging'] },
  { slug: 'python-unittest', name: 'unittest', cat: 'testing', stdlib: ['unittest'] },
  { slug: 'python-unittest-mock', name: 'unittest.mock', cat: 'testing', stdlib: ['unittest.mock'] },
  { slug: 'python-argparse', name: 'argparse', cat: 'library', stdlib: ['argparse'] },
  { slug: 'python-json', name: 'json (Python)', cat: 'library', stdlib: ['json'] },
  { slug: 'python-typing', name: 'typing', cat: 'library', stdlib: ['typing', 'typing_extensions'] },
  { slug: 'python-dataclasses', name: 'dataclasses', cat: 'library', stdlib: ['dataclasses'] },
  { slug: 'python-collections', name: 'collections', cat: 'library', stdlib: ['collections'] },
  { slug: 'python-heapq', name: 'heapq', cat: 'library', stdlib: ['heapq', 'bisect'] },
  { slug: 'python-statistics', name: 'statistics', cat: 'library', stdlib: ['statistics'] },
  { slug: 'python-http-server', name: 'http.server', cat: 'library', stdlib: ['http.server', 'http'] },
  { slug: 'python-urllib', name: 'urllib', cat: 'library', stdlib: ['urllib.request', 'http.client'] },
  { slug: 'python-concurrent-futures', name: 'concurrent.futures', cat: 'library', stdlib: ['concurrent.futures', 'concurrent'] },
  { slug: 'python-queue', name: 'queue', cat: 'library', stdlib: ['queue'] },
  { slug: 'python-functools', name: 'functools', cat: 'library', stdlib: ['functools'] },
];

const ALL_SEEDS: Seed[] = [...LANGUAGE_SEEDS, ...INFRA_SEEDS, ...NODE_SEEDS, ...NPM_SEEDS, ...AI_SEEDS, ...PYPI_SEEDS, ...PY_STDLIB_SEEDS];

// ---------------------------------------------------------------------------
// Index construction (lazy)
// ---------------------------------------------------------------------------

interface CatalogIndex {
  byId: Map<string, CatalogEntry>;
  npm: Map<string, CatalogEntry>;
  npmScopes: Map<string, CatalogEntry>;
  pypi: Map<string, CatalogEntry>;
  pypiPrefixes: [string, CatalogEntry][];
  /** by the name in a Python import (exact case and lower-case keys) */
  pyImports: Map<string, CatalogEntry>;
  langs: Map<string, CatalogEntry>;
}

let index: CatalogIndex | null = null;

/** PEP 503 normalization of a distribution name. */
function normalizePypiName(name: string): string {
  return name.trim().toLowerCase().replace(/[-_.]+/g, '-');
}

function buildIndex(): CatalogIndex {
  const idx: CatalogIndex = {
    byId: new Map(),
    npm: new Map(),
    npmScopes: new Map(),
    pypi: new Map(),
    pypiPrefixes: [],
    pyImports: new Map(),
    langs: new Map(),
  };
  const addImport = (name: string, entry: CatalogEntry) => {
    if (!idx.pyImports.has(name)) idx.pyImports.set(name, entry);
    const lower = name.toLowerCase();
    if (!idx.pyImports.has(lower)) idx.pyImports.set(lower, entry);
  };

  for (const s of ALL_SEEDS) {
    const entry: CatalogEntry = { id: `tech:${s.slug}`, name: s.name, category: s.cat };
    if (idx.byId.has(entry.id)) throw new Error(`catalog: duplicate technology id ${entry.id}`);
    idx.byId.set(entry.id, entry);
    for (const n of s.npm ?? []) if (!idx.npm.has(n.toLowerCase())) idx.npm.set(n.toLowerCase(), entry);
    for (const sc of s.npmScopes ?? []) idx.npmScopes.set(sc.toLowerCase(), entry);
    // explicit import names first, so they win over names derived from distribution names
    for (const im of s.imports ?? []) addImport(im, entry);
    for (const m of s.stdlib ?? []) addImport(m, entry);
    for (const p of s.pypi ?? []) {
      const norm = normalizePypiName(p);
      if (!idx.pypi.has(norm)) idx.pypi.set(norm, entry);
      // default import name: distribution name with '-' -> '_'
      addImport(norm.replace(/-/g, '_'), entry);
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
// Lookups
// ---------------------------------------------------------------------------

const NODE_BUILTIN_SET = new Set(NODE_BUILTINS);

/** True for Node.js built-in module specifiers ("fs", "node:fs", "fs/promises"). */
function isNodeBuiltin(name: string): boolean {
  const n = name.trim().replace(/^node:/, '');
  return NODE_BUILTIN_SET.has(n) || NODE_BUILTIN_SET.has(n.split('/')[0]);
}

/** Bare npm package name of a specifier: "@scope/pkg/sub" -> "@scope/pkg", "pkg/sub" -> "pkg". */
function npmPackageName(specifier: string): string {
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
    if (hit) return hit;
  }
  if (dist) return dist;
  // 3) distribution prefixes ("google-cloud-storage")
  const norm = normalizePypiName(raw);
  for (const [prefix, entry] of idx.pypiPrefixes) if (norm.startsWith(prefix)) return entry;
  return null;
}

/** Look up a package / import name. Returns null for unknown packages (callers degrade gracefully). */
export function lookupPackage(ecosystem: 'npm' | 'pypi' | 'other', name: string): CatalogEntry | null {
  if (!name || typeof name !== 'string') return null;
  if (ecosystem === 'npm') return lookupNpm(name);
  if (ecosystem === 'pypi') return lookupPypi(name);
  return lookupNpm(name) ?? lookupPypi(name) ?? lookupLanguage(name);
}

/** Languages / infra detected from file types (e.g. "python", "dockerfile", "github-actions"). */
export function lookupLanguage(language: string): CatalogEntry | null {
  if (!language || typeof language !== 'string') return null;
  const key = language.trim().toLowerCase().replace(/^\./, '');
  return getIndex().langs.get(key) ?? null;
}
