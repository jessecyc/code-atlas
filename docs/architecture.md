# CodeAtlas architecture

How CodeAtlas itself is built: modules, analysis pipeline, data lifecycle, trust boundaries and UI navigation. Tip: import this repository into CodeAtlas (*Import → Local folder*) to explore it with the product itself.

## 1. System context

```
            ┌─────────────────────────── your computer ───────────────────────────┐
  Browser ──┤  React SPA (web/dist)  ──HTTP (loopback)──▶  Fastify server :4317    │
            │                                             │   ├─ SQLite data/       │
            │                                             │   ├─ python -I (ast,    │
            │                                             │   │   parse-only)       │
            └─────────────────────────────────────────────┼───┼─────────────────────┘
                                                          │   └─▶ GitHub (HTTPS, allowlisted hosts; import only)
                                                          └─────▶ Anthropic API (optional; off by default; consented)
```

- **Actors:** a single local user.
- **External systems:** GitHub (download only) and, optionally, Anthropic.
- **Never:** imported code is never executed, installed or modified.

## 2. Modules

| Module | Path | Responsibility |
|---|---|---|
| Shared contract | `shared/src/model.ts`, `parsed.ts`, `api.ts` | Domain entities (BRD §14), parser facts, HTTP API types and path helpers. Single source of truth for server and web. |
| Ingestion (partial GitHub fetch: `github-partial.ts`) | `server/src/import/*` | **GitHub:** any github.com link → ref/sub-folder resolution → commit SHA → ZIP. A private repository downloads through the authenticated API zipball, with the token sent to `api.github.com` only (`github.ts`, `github-account.ts`). **Also:** ZIP (in-memory, validated), folder upload (incl. Chrome/Edge granted folders re-read by the browser), local path (lstat, no symlinks). **Controls:** sub-folder scoping (`subdir.ts`), limits, ignore rules applied while importing, SSRF guards (`net.ts`). |
| Inventory | `server/src/analysis/inventory*.ts` | Language and file-class classification, exclusions (secrets, binaries, build output, ignore rules), secret **redaction** that keeps line numbers stable, sha256 fingerprints. |
| Parsers | `server/src/analysis/parsers/*` | JS/TS via the TypeScript compiler API (syntax only). Python via `python -I python_extract.py` (stdlib `ast`; never imports analyzed code) with a labelled heuristic fallback. SQL DDL, notebooks (line-exact), manifests, Dockerfile/Compose/GitHub Actions (keys only, never values). Cross-file call resolution and route-mount composition. |
| Architecture build | `server/src/analysis/build*.ts` | A0 system/actors/externals, A1 units/stores, A2 components, A3 files, A4 significant symbols. Typed edges (imports, calls, http, reads/writes, publishes/consumes, invokes-ai, configures, deploys…) aggregated across levels. Entry points, technologies (declared vs used), coverage ledger, contradictions, overview, lens availability, deployment and data-model facts, validation of every reference. |
| Flows | `server/src/analysis/flows*.ts` | Call-graph walker from significant entry points. Steps cover decisions with **branch arms** (if/else, switch, ternary from parser line ranges), **error paths** (exact try/catch regions, error middleware; the happy path never continues into a catch), data/HTTP/AI/messaging calls (transactions as one atomic step), client→server stitching via route matching, async hand-offs, Airflow and LangGraph structures, and explicit gaps. Stable business names. One step-numbering rule (position on the default walk). Bounded at depth 6 and 60 steps. |
| Queries | `server/src/analysis/query*.ts` | Read-side views: architecture (no symbols), children, lenses, path finding, impact, search, file annotations, symbol detail, coverage detail, revision diff, focused flows. |
| Knowledge | `server/src/knowledge/*` | ~100 curated concepts with D0–D5 content, prerequisites, misconceptions, trade-offs, failure modes, references and checks. Catalog of ~400 packages. Evidence-backed project concept detection. Library validation (no dangling ids or cycles). |
| AI | `server/src/ai/*` | **Anthropic client:** streaming `finalMessage`, structured JSON output, refusal and fallback handling, base URL pinned, typed error mapping with recovery text. **Gating:** enabled + key + disclosure + consent + spend cap, with rejected-key memory. **Also:** connection test (`connection.ts`, `POST /api/settings/ai/test`), pricing/usage metering, untrusted-content wrapping, bounded enrichment. |
| Configuration | `server/src/config.ts`, `server/src/env-file.ts` | Env + optional `.env` loading, limit parsing (`5MB`, `10m`, `unlimited`), safe defaults, start-up warnings |
| Aliases | `server/src/db/workspace.ts`, `routes/workspace.ts`, `web/src/features/graph/aliases.tsx` | User display names for architecture nodes, stored per project and shown as user annotations |
| Explanations & Q&A | `server/src/explain/*` | Offline composition per subject and depth (node, edge, flow step, code range, concept), the ten FR-08 inspector sections, an intent-based offline Q&A engine, AI composition with citation validation, explanation cache. |
| Learning | `server/src/learning/*` | Goal-specific paths, deterministic checks (6 kinds), grading, mastery state machine, recommendations, review flags after refresh. |
| Export | `server/src/export/*` | Markdown/Mermaid/JSON exports with revision, coverage and limitations, plus a final redaction pass. |
| API & persistence | `server/src/routes/*`, `db/*`, `jobs/*`, `services/*` | Fastify routes for every endpoint in `shared/src/api.ts`, zod validation, security guards, SQLite schema and migrations, job runner (queue, cancel, retry, restart recovery), bundle LRU cache, settings, privacy, telemetry, deletion. |
| Web | `web/src/*` | Shell, project layout, pages, and features: `graph` (explorer), `flow`, `code`, `concept`, `ask`, `learn`, `project`. |
| Starter | `start-codeatlas.bat`, `scripts/launch.mjs` | One-step start for people without a terminal habit: check Node.js, install, build, start the server, wait for `/api/health`, open the browser. Plain Node.js, no packages (it runs before anything is installed). |

## 3. Analysis pipeline and job lifecycle

```
queued → importing → inventorying → mapping (parse + build + flows) → enriching (concepts, optional AI) → ready | partial
                                                                                                    ↘ failed | canceled
previous active revision → stale
```

1. **Import** produces a `RawSnapshot`: bytes in memory, plus skip reasons for pruned, too-large or symlinked entries. Ignore rules are applied **while importing**: safe build-output defaults, `.gitignore`, `.codeatlasignore` and the project's patterns. Ignored folders are never read or counted against limits. Optionally, the snapshot is scoped to a sub-folder.
2. **Inventory** classifies every file and excludes or redacts secrets. Eligible text files keep their redacted content.
3. **Parse** extracts deterministic per-file facts (`ParsedFile`) and manifests.
4. **Build** produces the graph, entry points, technologies, coverage and overview, then **flows**.
5. **Concept detection** creates instances only with source evidence; a technology that is declared but never used produces none.
6. **Optional AI enrichment** is bounded and validated. It writes only `aiSummary`, never evidence.
7. **Validation**: every `SourceRef` is checked against the snapshot (`valid` or `unavailable`); dangling edges are dropped and reported.
8. **Persist:** redacted files, the gzipped bundle and job status are written in one transaction. The revision becomes `ready`, or `partial` when there are parse errors, truncation, partial flows or unmapped significant entry points. If a previous revision exists, a diff is computed and project-specific mastery on changed entities is flagged *needs review*.

Progress reports only counts the pipeline actually has, such as files parsed out of total. There are no invented percentages.

## 4. Data model and lifecycle

SQLite tables (`server/src/db/schema.ts`):

| Group | Tables |
|---|---|
| Projects & analysis | `workspaces`, `projects`, `revisions`, `files` (redacted content per revision), `analyses` (gzipped `AnalysisBundle` per revision), `jobs` |
| Learning | `profile`, `mastery`, `attempts`, `learning_paths`, `lesson_progress`, `dismissed_recommendations` |
| Personal workspace | `bookmarks`, `notes`, `feedback`, `conversations`, `answers` |
| Caches & system | `explanation_cache`, `settings`, `secrets`, `ai_usage`, `events` |

- **Revisions are immutable snapshots.** Every `SourceRef` carries `revisionId`. Older revisions stay browsable (`?rev=`) and can be deleted.
- **Deleting a project** removes all derived rows and retained uploads, and reports limitations (for example, data already sent to an AI provider).
- **Explanations** are cached per project, revision, subject, depth, variant, language, style and mode.

## 5. Trust boundaries (summary — see security-privacy.md)

| Boundary | Control |
|---|---|
| Repository content → CodeAtlas | Treated as untrusted data. Never executed. Parsed only by syntax parsers. Rendered with no raw HTML. Prompt-wrapped as untrusted when AI is used. |
| Network → server | Bound to loopback. The `Host` header must be loopback (anti-DNS-rebinding). Cross-site non-GET requests are refused. CSP and security headers are set. |
| Server → internet | GitHub hosts only, HTTPS, DNS-pinned private-address checks, bounded redirects. Anthropic only when every AI gate is satisfied. |
| Model output → UI/storage | Schema-validated. Citations are validated against the snapshot. Links are defanged. Evidence status is never upgraded. |

## 6. UI navigation model

- **Every location is a URL.** `web/src/lib/nav.ts` maps each `NavTarget` (node, edge, flow step, code range, concept, lesson, coverage) to a stable in-app URL, so browser back and forward restore context.
- **Overlays preserve the underlying view.** The concept drawer (`?concept=&cdepth=`) and the Ask drawer open on top of the current page, so closing them returns to the exact architecture, flow or code position.
- **Two independent axes.**
  - *Architecture level* (A0–A4, what is visible) is set in the explorer toolbar.
  - *Explanation depth* (D0–D5, how it is explained) has a session default in the top bar and per-explanation overrides.
- **Bidirectional links.**
  - Node/edge/flow step → code (evidence links).
  - Code lines → architecture nodes and flow steps ("What references these lines").
  - Technology → usage sites.
  - Concept → project instances.
  - Lesson → graph, flow, code and concept targets.
- **Accessible equivalents.** The explorer's table view (tree + relationships table) and the Flow lab's text mode carry the same information as the visual canvases.

## 7. Performance notes (measured)

- Small sample projects (15–35 files) analyze in roughly 0.1–0.5 s, cold, on the test machine.
- The server sends a bounded, slimmed map without symbols, capped at 600 nodes and 1,000 edges (heaviest first).
  - Per-node arrays are trimmed: no symbols, flows, entry points or tests; component file lists are capped at 50.
  - Omissions set `filesOmitted`, and deeper levels load on demand through `/architecture/children`.
  - Node and edge detail endpoints return everything.
- The explorer draws at most about 220 nodes and 450 edges, force-collapsing groups beyond that.
- An LRU cache keeps the 4 most recent revision bundles in memory, indexed.
