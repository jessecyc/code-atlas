# CodeAtlas — Implementation Plan

Product contract: [`CodeAtlas_BRD.md`](CodeAtlas_BRD.md). This plan records how it is being built.
Decisions and their trade-offs live in [`docs/decisions.md`](docs/decisions.md).

## 1. Stack (summary — see decisions)

| Concern | Choice |
|---|---|
| Delivery | Local-first web app: Node.js server bound to 127.0.0.1 + React SPA (desktop-first, responsive) |
| Language | TypeScript everywhere (TypeScript **6.0.3**, the last release with a JS compiler API) |
| Server | Fastify 5, Zod validation, `node:sqlite` (built into Node ≥ 22.13) |
| Storage | One SQLite DB in `data/` (projects, revisions, redacted file contents, analysis bundles as JSON, learning state) |
| JS/TS parsing | TypeScript compiler API (`ts.createSourceFile`, syntax only — no type-check, no execution) |
| Python parsing | CPython `ast` module in a subprocess, **parse-only** (never imports/executes analyzed code); regex fallback flagged in coverage |
| Graph UI | React Flow (`@xyflow/react`) + ELK layered layout (`elkjs`) |
| Code UI | CodeMirror 6, read-only |
| AI | Optional Anthropic Claude (`@anthropic-ai/sdk`, default model `claude-opus-5-5`), **off by default**; offline mode composes answers from analysis facts + curated concept library, always labelled |
| Tests | Vitest (unit + integration), evaluation script over reviewed fixtures |

## 2. Repository layout and module ownership

```
shared/src/model.ts      domain entities (BRD §14)              [contract — orchestrator]
shared/src/parsed.ts     parser → builder intermediate facts      [contract — orchestrator]
shared/src/api.ts        HTTP API contract + path helpers         [contract — orchestrator]
server/src/config.ts     env config + limits                      [orchestrator]
server/src/import/*      GitHub/ZIP/folder/local-path ingestion   [ingest]
server/src/analysis/inventory.ts  classification, exclusion, secret redaction [ingest]
server/src/analysis/parsers/*     TS/JS + Python + manifests/config/SQL/notebooks [parsers]
server/src/analysis/build.ts, pipeline.ts, query.ts (+ helpers in analysis/*) [architecture]
server/src/knowledge/index.ts, catalog.ts, detect.ts, concepts/{fundamentals,architecture}.ts [knowledge-core]
server/src/knowledge/concepts/{web,backend,database,devops,security,testing}.ts [knowledge-web]
server/src/knowledge/concepts/{ai-ml,data,statistics,math,distributed}.ts    [knowledge-ai]
server/src/ai/*          provider, enrichment, usage/cost          [ai-explain]
server/src/explain/*     explanations, inspector sections, Q&A    [ai-explain]
server/src/learning/*    paths, checks, grading, mastery           [learning-export]
server/src/export/*      Markdown/Mermaid/JSON export              [learning-export]
server/src/db/*, routes/*, jobs/*, index.ts  Fastify app, persistence, job runner [server-api]
web/src/layout/*, pages/{Library,Import,ProjectHome,Coverage,Changes,Workspace,Settings,Help,NotFound}Page.tsx, features/project/*, styles/app.css [web-shell]
web/src/pages/ExplorerPage.tsx, features/graph/*  [web-explorer]
web/src/pages/{FlowLab,Code,Knowledge,Learn}Page.tsx, features/{flow,code,concept,ask,learn}/* [web-learn]
demo/*, fixtures/*       demo repos + evaluation fixtures with ground truth [demo-fixtures]
```

Stubs with exact signatures exist for every server module. **Keep exported signatures**; add internal files freely inside your own directory.

## 3. Pipeline

`import (RawSnapshot)` → `buildInventory` (classify, exclude, redact) → `parseAll` (deterministic facts) →
`buildAnalysis` (components A1/A2, files A3, symbols A4, edges, entry points, flows, technologies, coverage, overview, lenses) →
`detectConceptInstances` → optional `enrich` (AI, bounded, validated) → `validateBundle` (every SourceRef resolves or is flagged; no dangling edges) → persist.

Job states: queued → importing → inventorying → mapping → enriching → ready | partial | failed | canceled; older revisions become `stale`.

## 4. Canonical concept ids (all `concept:<slug>`)

Cross-file prerequisites/related/alternatives MUST use only ids from this list.

- **fundamentals** (knowledge-core): functions-and-call-stack, modules-and-imports, asynchronous-programming, event-loop, error-handling, classes-and-objects, type-systems, data-structures, algorithmic-complexity
- **architecture** (knowledge-core): layered-architecture, separation-of-concerns, repository-pattern, dependency-injection, event-driven-architecture, monorepos, client-server-model
- **web** (knowledge-web): http, rest-api, json, dom-and-events, fetch-and-ajax, single-page-applications, react-components, react-hooks, cors
- **backend** (knowledge-web): nodejs-runtime, express-framework, middleware, input-validation, python-web-frameworks, configuration-and-environment, logging-and-observability, caching, cli-applications
- **database** (knowledge-web): relational-databases, sql, database-transactions, database-indexes, orm, sqlite, key-value-stores
- **devops** (knowledge-web): containers, container-orchestration, ci-cd, package-management
- **security** (knowledge-web): authentication, authorization, secrets-management, sql-injection, cross-site-scripting, prompt-injection
- **testing** (knowledge-web): unit-testing, integration-testing, test-doubles
- **ai-ml** (knowledge-ai): large-language-models, prompt-engineering, tool-calling, structured-outputs, ai-agents, agent-orchestration-graphs, embeddings, vector-search, approximate-nearest-neighbor, retrieval-augmented-generation, text-chunking, lexical-search-bm25, hybrid-search, reciprocal-rank-fusion, reranking, llm-evaluation, machine-learning-basics, train-validation-test-split, overfitting-and-regularization, two-tower-retrieval, ranking-metrics
- **data** (knowledge-ai): etl-pipelines, batch-vs-streaming, message-brokers, event-time-and-watermarks, idempotency-and-deduplication, data-lineage, dataframes, workflow-orchestration, checkpointing-and-recovery
- **statistics** (knowledge-ai): probability-basics, descriptive-statistics, hypothesis-testing, p-values, confidence-intervals, ab-testing, variance-reduction-cuped, linear-regression, causal-inference
- **math** (knowledge-ai): vectors, dot-product, cosine-similarity, matrices, graphs-and-graph-theory
- **distributed** (knowledge-ai): retries-and-backoff, rate-limiting, queues-and-backpressure

## 5. Demos and fixtures

- `demo/<id>/demo.json` — `{ id, name, description, archetype, versions: [{ ref, dir, label }] }`; each version dir is a real source tree. Importing a demo uses the first version; refreshing with `ref` imports another version (Scenario E).
- `fixtures/<id>/repo/` + `fixtures/<id>/ground-truth.json` — reviewed expectations for evaluation (schema in `docs/evaluation.md`).
- Demo `taskboard` (full-stack JS, v1 → v2 adds a cache layer) doubles as the primary fixture (`demo/taskboard/ground-truth.v1.json`, `ground-truth.v2.json`).

## 6. Phases

1. **Foundation (done by orchestrator):** contracts, stubs, scaffolding, design tokens, plan.
2. **Parallel build:** module agents implement their areas against the contracts with unit tests.
3. **Integration:** wire end to end, typecheck, run demo import, fix.
4. **Verification:** evaluation over fixtures, security tests, browser walkthrough of the vertical slice, adversarial review.
5. **Docs:** README, architecture, security/privacy, capability matrix, evaluation results, traceability, user guide, progress.
