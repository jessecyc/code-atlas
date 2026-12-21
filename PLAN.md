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
| Python parsing | CPython `ast` module in a subprocess, **parse-only** (never imports/executes analyzed code); simple fallback, said on the page |
| Graph UI | React Flow (`@xyflow/react`) + ELK layered layout (`elkjs`) |
| Code UI | CodeMirror 6, read-only |
| AI | Optional Anthropic Claude (`@anthropic-ai/sdk`, default model `claude-opus-5-5`), **off by default**; without it the app shows facts, quotes and the curated library only (D-020) |
| Tests | Vitest (unit + integration), evaluation script over reviewed fixtures |

## 2. Repository layout and module ownership

```
shared/src/model.ts      domain entities (BRD §14)
shared/src/parsed.ts     parser → builder intermediate facts
shared/src/api.ts        HTTP API contract + path helpers
shared/src/insight.ts    contract of everything the pages show; facts-text.ts words each fact once
server/src/config.ts     env config + limits
server/src/import/*      GitHub/ZIP/folder/local-path ingestion
server/src/analysis/inventory*    classification, exclusion, secret redaction
server/src/analysis/parsers/*     TS/JS + Python + manifests/config/SQL/notebooks
server/src/analysis/build*        graph, entry points, start map, what was read
server/src/analysis/flows*        steps from the call graph; outline and effects
server/src/analysis/doors/*       "What it can do"
server/src/analysis/facts/*       settings, data, services, start, checks, ...
server/src/insight/*              answers for the pages (Overview, map boxes, doors, usual questions)
server/src/knowledge/*            curated ideas, package catalog, detection with proof
server/src/ai/*                   access, texts (slots), runner, verification, usage/cost
server/src/explain/*              explanations and free questions (AI only)
server/src/learning/*             tour, questions, mastery, review
server/src/export/*               brief, Markdown/Mermaid/JSON
server/src/db/*, routes/*, jobs/*, services/*, index.ts  persistence, API, job runner
web/src/layout/*, pages/*, components/*, styles/*        shell, pages, design system
web/src/features/*                one folder per page or panel
scripts/*                starter, checks, secret scan
demo/*, fixtures/*       practice projects + evaluation fixtures with ground truth
```

## 3. Pipeline

`import (RawSnapshot)` → `buildInventory` (classify, exclude, redact) → `parseAll` (deterministic facts) →
`buildAnalysis` (components A1/A2, files A3, symbols A4, edges, entry points, flows, technologies, coverage, overview, lenses) →
`detectConceptInstances` → insight (about, start map, doors, facts, reading) → `validateBundle` (every SourceRef resolves or is flagged; no dangling edges) → persist. AI texts are written later, on their own (D-020).

Job states: queued → importing → inventorying → mapping → enriching → ready | failed | canceled; older revisions become `stale`.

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
6. **Redesign (December 2026):** facts without AI, six pages in plain words, brief for other AI tools; reviewed by newcomers, a developer, an accuracy audit and a code review (D-020 to D-024, see PROGRESS.md).
