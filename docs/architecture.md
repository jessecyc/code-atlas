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
| Shared contract | `shared/src/model.ts`, `parsed.ts`, `api.ts`, `insight.ts`, `blueprint.ts`, `facts-text.ts` | Domain entities (BRD §14), parser facts, HTTP API types and path helpers. `blueprint.ts` is the contract of the four pages: layers, files, links, features, stored data. `insight.ts` is the contract of what the analysis collects (about, doors, facts, reading). |
| Ingestion (partial GitHub fetch: `github-partial.ts`) | `server/src/import/*` | **GitHub:** any github.com link → ref/sub-folder resolution → commit SHA → ZIP. A private repository downloads through the authenticated API zipball, with the token sent to `api.github.com` only (`github.ts`, `github-account.ts`). **Also:** ZIP (in-memory, validated), folder upload (incl. Chrome/Edge granted folders re-read by the browser), local path (lstat, no symlinks). **Controls:** sub-folder scoping (`subdir.ts`), limits, ignore rules applied while importing, SSRF guards (`net.ts`). |
| Inventory | `server/src/analysis/inventory*.ts` | Language and file-class classification, exclusions (secrets, binaries, build output, ignore rules), secret **redaction** that keeps line numbers stable, sha256 fingerprints. |
| Parsers | `server/src/analysis/parsers/*` | JS/TS via the TypeScript compiler API (syntax only). Python via `python -I python_extract.py` (stdlib `ast`; never imports analyzed code) with a labelled heuristic fallback. SQL DDL, notebooks (line-exact), manifests, Dockerfile/Compose/GitHub Actions (keys only, never values). Cross-file call resolution and route-mount composition. |
| Architecture build | `server/src/analysis/build*.ts` | A0 system/actors/externals, A1 units/stores, A2 components, A3 files, A4 significant symbols. Typed edges (imports, calls, http, reads/writes, publishes/consumes, invokes-ai, configures, deploys…) aggregated across levels. Entry points, technologies (declared vs used), what was read, the start map (`startmap.ts`), deployment and data-model facts, validation of every reference. |
| Flows | `server/src/analysis/flows*.ts` | Call-graph walker from significant entry points. Steps cover decisions with **branch arms** (if/else, switch, ternary from parser line ranges), **error paths** (exact try/catch regions, error middleware; the happy path never continues into a catch), data/HTTP/AI/messaging calls (transactions as one atomic step), client→server stitching via route matching (also through `XMLHttpRequest`), async hand-offs, Airflow and LangGraph structures, alternatives picked by a value, and explicit gaps. `outline.ts` turns the graph into the list of steps people read; `effects.ts` words what a door does and whether only under a condition. |
| Doors | `server/src/analysis/doors/*` | Everything that sets something off: controls on screen, addresses, commands, notebooks and what happens by itself, named by their own words, merged when they do the same. They become the features. `twins.ts` recognises the same server written twice. |
| Facts | `server/src/analysis/facts/*` | How to start it, needs, ports, settings, data, services, AI use, libraries, shape, check-up, what it does on the computer (`before.ts`, `self-update.ts`, `tools.ts`). Every item carries its places; what cannot be read is recorded as a gap, never guessed. |
| **Blueprint** | `server/src/insight/blueprint/*` | What the four pages show, worked out from the stored analysis when it is asked for (30 to 80 ms) and kept in memory per version. `facts.ts`: index of functions, connections between files with the functions and addresses behind them. `layers.ts`: the layer of each file and why, what it does. `features.ts`: a feature as an ordered way through files and functions. `index.ts`: stored data with writers and readers, relations between tables, one file with everything a change can reach, files that are not drawn and why. |
| Insight | `server/src/analysis/insight`, `server/src/insight/doors.ts`, `home.ts` | Collects about, doors, facts and reading at the end of an analysis; the steps behind one door; the project card and good files to open first. |
| Queries | `server/src/analysis/query*.ts` | Read-side views: search, what the Code page says about a file, one function with its callers, what changed between two readings (for stored questions whose place moved). |
| Catalog | `server/src/knowledge/catalog.ts` | Names and kinds of about 400 packages and of languages. |
| AI | `server/src/ai/*` | **Anthropic client:** streaming `finalMessage`, structured JSON output, refusal and fallback handling, base URL pinned, typed error mapping with recovery text. **Gating:** key + agreement + on + permission for the project + monthly limit, checked before every request (`access.ts`), with rejected-key memory. **What a request is written from:** `context.ts`, `files.ts`, `material.ts`; every quote is checked (`claims.ts`, `quotes.ts`). **Also:** connection test, pricing and metering, untrusted-content wrapping. Nothing here starts by itself. |
| Configuration | `server/src/config.ts`, `server/src/env-file.ts` | Env + optional `.env` loading, limit parsing (`5MB`, `10m`, `unlimited`), safe defaults, start-up warnings |
| Explanations & Q&A | `server/src/explain/*`, `routes/ask.ts` | Explanations of files, lines, steps and connections, and answers to questions: AI only, on request, with quotes and places checked, stored with the fingerprints of the files they came from. |
| API & persistence | `server/src/routes/*`, `db/*`, `jobs/*`, `services/*` | Fastify routes for every endpoint in `shared/src/api.ts`, zod validation, security guards, SQLite schema and migrations, job runner (queue, cancel, retry, restart recovery; reading runs in a worker thread with its own memory limit), bundle LRU cache, settings, privacy, telemetry, deletion. |
| Web | `web/src/*` | Shell, project layout, pages, and features: `blueprint` (the drawings and tables of the four pages), `code`, `ask`, `ai`, `import`, `reading`, `project`, `overview` (first page), `settings`, `help`. |
| Starter | `start-codeatlas.bat`, `scripts/launch.mjs` | One-step start for people without a terminal habit: check Node.js, install, build, start the server, wait for `/api/health`, open the browser. Plain Node.js, no packages (it runs before anything is installed). |

## 3. Analysis pipeline and job lifecycle

```
queued → importing → inventorying → mapping (parse + build + flows) → enriching (facts, checks) → ready
                                                                                                   ↘ failed | canceled
previous active revision → stale (kept as an older version)
```

1. **Import** produces a `RawSnapshot`: bytes in memory, plus skip reasons for pruned, too-large or symlinked entries. Ignore rules are applied **while importing**: safe build-output defaults, `.gitignore`, `.codeatlasignore` and the project's patterns. Ignored folders are never read or counted against limits. Optionally, the snapshot is scoped to a sub-folder.
2. **Inventory** classifies every file and excludes or redacts secrets. Eligible text files keep their redacted content.
3. **Parse** extracts deterministic per-file facts (`ParsedFile`) and manifests.
4. **Build** produces the graph, entry points, technologies and what was read, then **flows**.
5. **Insight** collects about, start map, doors, facts and the reading report. If the facts cannot be collected, the reading fails with the reason, and the version read before stays.
6. **Validation**: every `SourceRef` is checked against the snapshot (`valid` or `unavailable`); dangling edges are dropped and reported.
7. **Persist:** redacted files, the analysis in gzipped parts and the job status are written in one transaction. What could not be read is listed with one of the reasons of `IncompleteReason`; there is no "partial" state.

The analysis carries `ANALYSIS_VERSION`. A project read by an older one is read again from its stored files when it is opened. A person can stop that; it is then not started again by itself.

Progress reports only counts the pipeline actually has, such as files parsed out of total. There are no invented percentages.

## 4. Data model and lifecycle

SQLite tables (`server/src/db/schema.ts`):

| Group | Tables |
|---|---|
| Projects & analysis | `workspaces`, `projects`, `revisions`, `files` (redacted content per revision), `analyses` and `analysis_parts` (gzipped parts of the `AnalysisBundle` per revision), `jobs` |
| AI | `ai_content` (explanations, and texts of earlier versions), `ai_usage`; `ai_runs` is kept but no longer written |
| Reader | `profile` (how explanations are written); `mastery`, `attempts`, `learning_paths` and `lesson_progress` are kept from earlier versions |
| Questions | `conversations`, `answers`; `bookmarks`, `notes`, `feedback` and `node_aliases` are kept from earlier versions |
| System | `settings`, `secrets`, `events` |

The format of the database is `user_version` (6). Migrations run at start-up in one transaction each. Before the first one, a copy without the saved keys is written next to the database (`VACUUM INTO codeatlas.before-format-<n>.db`); if that fails, nothing is changed and the server does not start. A database of a newer format is refused.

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

- **Four questions, four pages:** Architecture (`/p/:id`), Features (`/features`), Files (`/files`), Data (`/data`), and Ask as a panel on all of them (D-025). Code (`/code`) is where every name and line leads.
- **Every view is a URL:** the feature that is followed (`?feature=`), the chosen file (`?file=`, `?path=`), one feature (`?id=`), the version of the project (`?rev=`) and of a server written twice (`?v=`). `web/src/lib/nav.ts` maps targets to addresses; addresses of earlier versions redirect (`lib/oldAddresses.ts`).
- **Drawings** are page elements in a CSS grid with measured lines (`features/blueprint/lines.tsx`, D-026). Below each is a table with the same information.
- **Width:** the pages follow their own width, not that of the window, because Ask takes a part of it. On a phone a feature is one column.
- **Words:** `web/src/lib/visibleText.test.ts` (one of the tests the maintainer keeps, D-019) keeps internal words (levels, node, partial, inferred, …) out of the pages.

## 7. Performance notes (measured)

- Small sample projects (15–35 files) are read in under a second on the test machine; projects of 130–340 files in a few seconds.
- A folder of 14,353 files (212 MB) took 9.5 minutes, with a peak of 4.5 GB of memory. Afterwards every request of the pages was answered in at most about a second, most in under 0.3 s.
- The blueprint of a project with 313 code files and 1,215 connections is answered in under 0.1 s (381 KB before compression).
- An LRU cache keeps the 4 most recent revision bundles in memory, indexed.
