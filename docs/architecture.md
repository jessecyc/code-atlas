# CodeAtlas architecture

How CodeAtlas itself is built: modules, analysis pipeline, data lifecycle, trust boundaries and UI navigation. Tip: add this repository to CodeAtlas (*Add a project, Folder*) to explore it with the product itself.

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
| Shared contract | `shared/src/model.ts`, `parsed.ts`, `api.ts`, `insight.ts`, `facts-text.ts` | Domain entities (BRD §14), parser facts, HTTP API types and path helpers. `insight.ts` is the contract of everything the pages show (about, map, doors, facts, reading, tour, AI texts); `facts-text.ts` words each fact once, for pages, answers, exports and the brief. |
| Ingestion (partial GitHub fetch: `github-partial.ts`) | `server/src/import/*` | **GitHub:** any github.com link → ref/sub-folder resolution → commit SHA → ZIP. A private repository downloads through the authenticated API zipball, with the token sent to `api.github.com` only (`github.ts`, `github-account.ts`). **Also:** ZIP (in-memory, validated), folder upload (incl. Chrome/Edge granted folders re-read by the browser), local path (lstat, no symlinks). **Controls:** sub-folder scoping (`subdir.ts`), limits, ignore rules applied while importing, SSRF guards (`net.ts`). |
| Inventory | `server/src/analysis/inventory*.ts` | Language and file-class classification, exclusions (secrets, binaries, build output, ignore rules), secret **redaction** that keeps line numbers stable, sha256 fingerprints. |
| Parsers | `server/src/analysis/parsers/*` | JS/TS via the TypeScript compiler API (syntax only). Python via `python -I python_extract.py` (stdlib `ast`; never imports analyzed code) with a labelled heuristic fallback. SQL DDL, notebooks (line-exact), manifests, Dockerfile/Compose/GitHub Actions (keys only, never values). Cross-file call resolution and route-mount composition. |
| Architecture build | `server/src/analysis/build*.ts` | A0 system/actors/externals, A1 units/stores, A2 components, A3 files, A4 significant symbols. Typed edges (imports, calls, http, reads/writes, publishes/consumes, invokes-ai, configures, deploys…) aggregated across levels. Entry points, technologies (declared vs used), what was read, the start map (`startmap.ts`), deployment and data-model facts, validation of every reference. |
| Flows | `server/src/analysis/flows*.ts` | Call-graph walker from significant entry points. Steps cover decisions with **branch arms** (if/else, switch, ternary from parser line ranges), **error paths** (exact try/catch regions, error middleware; the happy path never continues into a catch), data/HTTP/AI/messaging calls (transactions as one atomic step), client→server stitching via route matching (also through `XMLHttpRequest`), async hand-offs, Airflow and LangGraph structures, alternatives picked by a value, and explicit gaps. `outline.ts` turns the graph into the list of steps people read; `effects.ts` words what a door does and whether only under a condition. |
| Doors | `server/src/analysis/doors/*` | "What it can do": controls on screen, addresses, commands, notebooks and what happens by itself, named by their own words, merged when they do the same, ranked by how much they do. `twins.ts` recognises the same server written twice. |
| Facts | `server/src/analysis/facts/*` | How to start it, needs, ports, settings, data, services, AI use, libraries, shape, check-up, what it does on the computer (`before.ts`, `self-update.ts`, `tools.ts`). Every item carries its places; what cannot be read is recorded as a gap, never guessed. |
| Insight | `server/src/analysis/insight`, `server/src/insight/*` | Puts the parts together for the pages: Overview, map boxes, doors, the answers to the usual questions. |
| Queries | `server/src/analysis/query*.ts` | Read-side views: the detailed diagram and its children, lenses, search, file annotations, symbol detail, version diff, saved places that moved (`query/moved.ts`). |
| Knowledge | `server/src/knowledge/*` | About 100 curated ideas in three levels (in plain words, how it works, in depth; stored as depths 1, 3 and 5), with prerequisites, misunderstandings, questions and references. Catalog of ~400 packages. `detect/*` claims an idea for a project only with a place in its code. Library validation (no dangling ids or cycles). |
| AI | `server/src/ai/*` | **Anthropic client:** streaming `finalMessage`, structured JSON output, refusal and fallback handling, base URL pinned, typed error mapping with recovery text. **Gating:** key + agreement + on + permission for the project + monthly limit, checked before every request (`access`), with rejected-key memory. **Texts:** one slot per text (`slots/*`: project, part, door, explanation), written by a runner that survives restarts, stored in `ai_content` with the fingerprints of the files they came from; quotes are verified before storing. **Also:** connection test, pricing and metering, untrusted-content wrapping. |
| Configuration | `server/src/config.ts`, `server/src/env-file.ts` | Env + optional `.env` loading, limit parsing (`5MB`, `10m`, `unlimited`), safe defaults, start-up warnings |
| Own names | `server/src/db/workspace.ts`, `routes/workspace.ts`, `web/src/features/graph/OwnName.tsx` | Names a person gives to parts, stored per project and always shown as theirs |
| Explanations & Q&A | `server/src/explain/*` | Explanations of lines, steps, parts and connections and answers to free questions: AI only, with quotes and places checked. The usual questions are answered without AI in `server/src/insight/quick-answers.ts`. |
| Learning | `server/src/learning/*` | The guided tour (`tour.ts`), library questions and "in your own words" (`questions.ts`, `feedback.ts`), mastery state machine, spaced review, review flags after a new version. |
| Export | `server/src/export/*` | The brief for other AI tools (`brief.ts`, at most 6,000 tokens, every project value quoted on one line), Markdown/Mermaid/JSON reports, plus a final redaction pass. |
| API & persistence | `server/src/routes/*`, `db/*`, `jobs/*`, `services/*` | Fastify routes for every endpoint in `shared/src/api.ts`, zod validation, security guards, SQLite schema and migrations, job runner (queue, cancel, retry, restart recovery; reading runs in a worker thread with its own memory limit), bundle LRU cache, settings, privacy, telemetry, deletion. |
| Web | `web/src/*` | Shell, project layout, pages, and features: `overview`, `map`, `graph` (detailed diagram), `doors`, `flow` (steps), `facts`, `reading`, `code`, `learn`, `concept`, `ask`, `ai`, `saved`, `settings`, `import`, `help`, `project`. |
| Starter | `start-codeatlas.bat`, `scripts/launch.mjs` | One-step start for people without a terminal habit: check Node.js, install, build, start the server, wait for `/api/health`, open the browser. Plain Node.js, no packages (it runs before anything is installed). |

## 3. Analysis pipeline and job lifecycle

```
queued → importing → inventorying → mapping (parse + build + flows) → enriching (ideas, facts, checks) → ready
                                                                                                   ↘ failed | canceled
previous active revision → stale (kept as an older version)
```

1. **Import** produces a `RawSnapshot`: bytes in memory, plus skip reasons for pruned, too-large or symlinked entries. Ignore rules are applied **while importing**: safe build-output defaults, `.gitignore`, `.codeatlasignore` and the project's patterns. Ignored folders are never read or counted against limits. Optionally, the snapshot is scoped to a sub-folder.
2. **Inventory** classifies every file and excludes or redacts secrets. Eligible text files keep their redacted content.
3. **Parse** extracts deterministic per-file facts (`ParsedFile`) and manifests.
4. **Build** produces the graph, entry points, technologies and what was read, then **flows**.
5. **Ideas** are claimed only with a place in the code; a technology that is declared but never used claims none.
6. **Insight** collects about, start map, doors, facts and the reading report. If the facts cannot be collected, the reading fails with the reason, and the version read before stays.
7. **Validation**: every `SourceRef` is checked against the snapshot (`valid` or `unavailable`); dangling edges are dropped and reported.
8. **Persist:** redacted files, the analysis in gzipped parts and the job status are written in one transaction. What could not be read is listed with one of the reasons of `IncompleteReason`; there is no "partial" state. If a version existed before, progress on ideas whose code changed is marked for review.

The analysis carries `ANALYSIS_VERSION`. A project read by an older one is read again from its stored files when it is opened. A person can stop that; it is then not started again by itself.

Progress reports only counts the pipeline actually has, such as files parsed out of total. There are no invented percentages.

## 4. Data model and lifecycle

SQLite tables (`server/src/db/schema.ts`):

| Group | Tables |
|---|---|
| Projects & analysis | `workspaces`, `projects`, `revisions`, `files` (redacted content per revision), `analyses` and `analysis_parts` (gzipped parts of the `AnalysisBundle` per revision), `jobs` |
| AI | `ai_content` (texts with fingerprints and quotes), `ai_runs`, `ai_usage` |
| Learning | `profile`, `mastery`, `attempts`, `learning_paths` and `lesson_progress` (hold the tour) |
| Personal workspace | `bookmarks`, `notes`, `feedback`, `conversations`, `answers` |
| System | `settings`, `secrets`, `events` |

The format of the database is `user_version` (6). Migrations run at start-up in one transaction each. Before the first one, a full copy is written next to the database (`VACUUM INTO codeatlas.before-format-<n>.db`); if that fails, nothing is changed and the server does not start. A database of a newer format is refused.

- **Revisions are immutable snapshots.** Every `SourceRef` carries `revisionId`. Older revisions stay browsable (`?rev=`) and can be deleted.
- **Deleting a project** removes all derived rows and retained uploads, and reports limitations (for example, data already sent to an AI provider).
- **AI texts** belong to the project and the code they were written from. They are kept across versions, marked when that code changed, and never deleted by the app.

## 5. Trust boundaries (summary — see security-privacy.md)

| Boundary | Control |
|---|---|
| Repository content → CodeAtlas | Treated as untrusted data. Never executed. Parsed only by syntax parsers. Rendered with no raw HTML. Prompt-wrapped as untrusted when AI is used. |
| Network → server | Bound to loopback. The `Host` header must be loopback (anti-DNS-rebinding). Cross-site non-GET requests are refused. CSP and security headers are set. |
| Server → internet | GitHub hosts only, HTTPS, DNS-pinned private-address checks, bounded redirects. Anthropic only when every AI gate is satisfied. |
| Model output → UI/storage | Schema-validated. Quotes and places are checked against the snapshot. Links are defanged. Always marked as AI, never mixed into facts. |

## 6. UI navigation model

- **Six questions, six pages:** Overview (`/p/:id`), Map (`/explore`), What it can do (`/flows`), Facts (`/facts`), Code (`/code`), Learn (`/learn`), and Ask as a panel on all of them. Saved places, What changed and Project settings are in the menu behind the project's name.
- **Every location is a URL.** `web/src/lib/nav.ts` maps each `NavTarget` to a stable address, so back and forward restore the context. Addresses of earlier versions redirect (`/coverage` → Facts, `/knowledge` → Learn, `/workspace` → Saved).
- **Overlays preserve the view.** The idea panel (`?concept=`) and Ask (`?ask=1`) open on top of the current page.
- **One dial.** Explanations have three levels: in plain words, how it works, in depth.
- **The basis is always visible.** A fact ends in its place; the author's words are marked as such; AI text is marked; judgement without AI is an "Available with AI" slot. `web/src/lib/visibleText.test.ts` keeps internal words (levels, node, partial, inferred, …) out of the pages.
- **Accessible equivalents.** The map as a list and the steps as a list carry the same information as the pictures.

## 7. Performance notes (measured)

- Small sample projects (15–35 files) are read in under a second on the test machine; projects of 130–340 files in a few seconds.
- A folder of 14,353 files (212 MB) took 9.5 minutes, with a peak of 4.5 GB of memory. Afterwards every request of the pages was answered in at most about a second, most in under 0.3 s.
- For the detailed diagram, the server sends a bounded, slimmed graph without symbols (heaviest first; `CODEATLAS_MAP_MAX_NODES`, `CODEATLAS_MAP_MAX_EDGES`).
  - Per-node arrays are trimmed: no symbols, flows, entry points or tests; component file lists are capped at 50.
  - Omissions set `filesOmitted`, and deeper levels load on demand through `/architecture/children`.
- The diagram draws at most about 220 boxes and 450 connections, closing groups beyond that.
- An LRU cache keeps the 4 most recent revision bundles in memory, indexed.
