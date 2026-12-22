# CodeAtlas — Implementation Plan

Product contract: [`CodeAtlas_BRD.md`](CodeAtlas_BRD.md). This plan records how it is being built.
Decisions and their trade-offs live in [`docs/decisions.md`](docs/decisions.md).

## 1. Stack (summary — see decisions)

| Concern | Choice |
|---|---|
| Delivery | Local-first web app: Node.js server bound to 127.0.0.1 + React SPA (desktop-first, responsive) |
| Language | TypeScript everywhere (TypeScript **6.0.3**, the last release with a JS compiler API) |
| Server | Fastify 5, Zod validation, `node:sqlite` (built into Node ≥ 22.13) |
| Storage | One SQLite DB in `data/` (projects, revisions, redacted file contents, analysis bundles as JSON, questions and answers) |
| JS/TS parsing | TypeScript compiler API (`ts.createSourceFile`, syntax only — no type-check, no execution) |
| Python parsing | CPython `ast` module in a subprocess, **parse-only** (never imports/executes analyzed code); simple fallback, said on the page |
| Drawings | HTML cards in a CSS grid with measured SVG lines, no library (D-026) |
| Code UI | CodeMirror 6, read-only |
| AI | Optional Anthropic Claude (`@anthropic-ai/sdk`, default model `claude-opus-5-5`), **off by default**; without it the app shows what is in the code, and quotes (D-020) |
| Tests | Vitest (unit + integration), evaluation script over reviewed fixtures |

## 2. Repository layout and module ownership

```
shared/src/model.ts      domain entities (BRD §14)
shared/src/parsed.ts     parser → builder intermediate facts
shared/src/api.ts        HTTP API contract + path helpers
shared/src/insight.ts    contract of what is found in a project; facts-text.ts words each fact once
shared/src/blueprint.ts  contract of the four pages: layers, files, connections, features, data
server/src/config.ts     env config + limits
server/src/import/*      GitHub/ZIP/folder/local-path ingestion
server/src/analysis/inventory*    classification, exclusion, secret redaction
server/src/analysis/parsers/*     TS/JS + Python + manifests/config/SQL/notebooks
server/src/analysis/build*        graph, entry points, start map, what was read
server/src/analysis/flows*        steps from the call graph; outline and effects
server/src/analysis/doors/*       everything that sets something off: controls, addresses, commands, timers
server/src/analysis/facts/*       settings, data, services, start, checks, ...
server/src/insight/blueprint/*    the four pages: layers, what files do, connections, features file by file, data
server/src/insight/*              the steps behind a feature, the project card
server/src/knowledge/*            package catalog: names and kinds of libraries
server/src/ai/*                   access, what a request is written from, verification, usage/cost
server/src/explain/*              explanations and free questions (AI only)
server/src/db/*, routes/*, jobs/*, services/*, index.ts  persistence, API, job runner
web/src/layout/*, pages/*, components/*, styles/*        shell, pages, design system
web/src/features/blueprint/*      the drawings and tables of the four pages
web/src/features/*                code, ask, import, settings, help, ...
scripts/*                starter, checks, secret scan
demo/*, fixtures/*       practice projects + evaluation fixtures with ground truth
```

## 3. Pipeline

`import (RawSnapshot)` → `buildInventory` (classify, exclude, redact) → `parseAll` (deterministic facts) →
`buildAnalysis` (components A1/A2, files A3, symbols A4, edges, entry points, flows, technologies, coverage, overview, lenses) →
insight (about, start map, doors, facts, reading) → `validateBundle` (every SourceRef resolves or is flagged; no dangling edges) → persist. The blueprint of the four pages is worked out from this when it is asked for.

Job states: queued → importing → inventorying → mapping → enriching → ready | failed | canceled; older revisions become `stale`.

## 4. Demos and fixtures

- `demo/<id>/demo.json` — `{ id, name, description, archetype, versions: [{ ref, dir, label }] }`; each version dir is a real source tree. Importing a demo uses the first version; refreshing with `ref` imports another version (Scenario E).
- `fixtures/<id>/repo/` + `fixtures/<id>/ground-truth.json` — reviewed expectations for evaluation (schema in `docs/evaluation.md`).
- Demo `taskboard` (full-stack JS, v1 → v2 adds a cache layer) doubles as the primary fixture (`demo/taskboard/ground-truth.v1.json`, `ground-truth.v2.json`).

## 5. Phases

1. **Foundation (done by orchestrator):** contracts, stubs, scaffolding, design tokens, plan.
2. **Parallel build:** module agents implement their areas against the contracts with unit tests.
3. **Integration:** wire end to end, typecheck, run demo import, fix.
4. **Verification:** evaluation over fixtures, security tests, browser walkthrough of the vertical slice, adversarial review.
5. **Docs:** README, architecture, security/privacy, capability matrix, evaluation results, traceability, user guide, progress.
6. **Redesign (December 2026):** facts without AI, six pages in plain words, brief for other AI tools; reviewed by newcomers, a developer, an accuracy audit and a code review (D-020 to D-024, see PROGRESS.md).
7. **For people who build with AI (December 2026):** four pages about how a project is put together, each a drawing with tables; everything else removed (D-025 to D-028).
