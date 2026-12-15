# Decision record

Short records of significant choices, written when they were made (BRD §0 asks for a short decision record).
Each entry says what was decided, the alternatives considered, the trade-off, and how reversible it is.

## D-001 Local-first web application (Node server on loopback + React SPA)

- **Decision:** Ship as a local web app. A Fastify server binds to `127.0.0.1` and serves the API plus the built React SPA. Data stays in a local `data/` directory.
- **Why:** The BRD calls for a desktop-first, web-style app that is private by default (§23). A loopback-only server gives a documented single-user trust boundary (§17) without auth infrastructure, and it allows reading a local folder directly.
- **Alternatives:** Electron desktop app (heavier, same UI); hosted multi-tenant SaaS (needs auth, tenancy isolation, hosted secrets — explicitly not claimed as secure until built and tested).
- **Reversible:** Yes. All data access is scoped by `workspace_id` + `project_id`, so a hosted, multi-user mode can add authentication without changing the data model.

## D-002 TypeScript end to end; TypeScript 6.0.3 pinned

- **Decision:** One language across shared contract, server and web. Pin `typescript@6.0.3`.
- **Why:** One set of shared types (`shared/src/*.ts`) keeps graph, flow, code, concept and lesson entities consistent (§13.3). TypeScript 7 (the native port) ships no JavaScript compiler API. 6.0.3 is the newest release that still provides `ts.createSourceFile`, which the JS/TS parser needs.
- **Reversible:** Yes. Move to TS 7 for type-checking once a compiler API is available, or swap the parser to another JS/TS parser.

## D-003 SQLite via `node:sqlite` (no native addon)

- **Decision:** Use the `node:sqlite` module that ships with Node (≥ 22.13). The analysis bundle for each revision is stored as gzipped JSON, and redacted file contents in a table.
- **Why:** No native compilation (better-sqlite3 needs prebuilt binaries per Node version). Transactions and simple relational scoping cover deletion, isolation and revision retention. The bundle is the unit of reuse and is always read whole, server-side, per revision. The server sends the browser bounded views (architecture without symbols, children on demand) rather than the whole bundle (§16).
- **Trade-off:** Very large repos produce large bundles in server memory. This is mitigated by import limits and an LRU cache of 4 revisions. A graph database or per-entity tables are an option if scale demands it.

## D-004 Deterministic extraction first; AI optional and validated

- **Decision:** Every structural fact (files, symbols, imports, calls, routes, data access, entry points, flows, technologies, coverage) comes from deterministic parsing.
  - JS/TS uses the TypeScript compiler API, syntax only.
  - Python uses CPython's `ast` in an isolated subprocess (`python -I`), parse only.
  - Manifests and config files use YAML/TOML parsers.

  AI is **off by default**. When enabled (Settings + disclosure + per-project consent + spend cap), it only adds clearly labelled summaries, explanations and answers.
  - Every AI citation is validated against the snapshot. Invalid citations are dropped and counted.
  - AI never upgrades an evidence status.
- **Why:** BRD FR-04 forbids an unvalidated free-form diagram from a single model response. Offline mode also delivers a working, credential-free demo (§22).
- **Alternatives:** tree-sitter WASM for both languages. That gives uniform grammars, but CPython `ast` and the TS compiler are the reference parsers for their languages.
- **Trade-off:** Without AI, explanations are composed from facts plus the curated concept library. They are accurate but less fluent, and the UI says so ("Offline mode").

## D-005 Python parsing runs CPython `ast` in a subprocess

- **Decision:** `python -I server/src/analysis/parsers/python_extract.py` receives file text on stdin. It only calls `ast.parse` and never imports or executes analyzed modules. If Python is unavailable, a labelled regex fallback runs and the coverage ledger records the reduced fidelity.
- **Security note:** `ast.parse` does not execute code. Isolated mode (`-I`) ignores environment variables and user site-packages, and does not add the script's directory to `sys.path`.

## D-006 Graph UI: React Flow + ELK

- **Decision:** `@xyflow/react` for the interactive canvas, with nodes rendered as accessible HTML; `elkjs` for layered, hierarchical layout of compound groups.
- **Why:** Gives pan/zoom/minimap/selection, custom HTML nodes (focusable, labelled) and ELK's `INCLUDE_CHILDREN` hierarchy handling for expandable units → components → files. A table/tree text equivalent is rendered from the same data (FR-06 accessibility).
- **Alternatives:** Cytoscape.js (strong compound graphs, canvas-rendered so weaker accessibility); Mermaid (export only — the BRD rejects static diagrams as the primary UI).

## D-007 Read-only code viewer: CodeMirror 6

- **Why:** Lightweight, supports large files, line decorations for evidence ranges and gutter markers, and has search built in. Monaco is much heavier and not needed for read-only viewing.

## D-008 Ingestion keeps archives in memory and never follows symlinks

- **Decision:** ZIP entries are validated (no absolute paths, no `..`, no drive letters, no symlinks) and read into memory buffers under limits for file count, per-file bytes, total bytes and compression ratio. GitHub downloads go only to allowlisted hosts over HTTPS, with private-address checks and manual redirect handling. Imported code is never executed.
- **Why:** Prevents path traversal, archive bombs, symlink escape and SSRF (§17). No extracted file is ever written to disk at a path taken from the archive.

## D-009 Secrets: exclude secret files, redact secret values, keep line numbers stable

- **Decision:** Known secret-bearing files are excluded (`.env`, keys, credential JSON) and private-key blocks exclude the whole file. Token- and password-like values are replaced in place with `[REDACTED:<type>]` without changing line counts, so citations stay valid. Redaction happens before storage, indexing or any AI transmission. Exports run a second redaction pass.
- **Honesty:** Detection is pattern-based and never guaranteed (§17). Users can add ignore patterns, and the UI states this.

## D-010 Concept library is curated, versioned with the code, and labelled "general knowledge"

- **Decision:** About 100 concepts with D0–D5 content, prerequisites, misconceptions, trade-offs, failure modes, references and checks live in `server/src/knowledge/concepts/*.ts`. Each project gets *instances* of a concept only when evidence exists (a technology that is actually used, or a code pattern), and an instance carries source references.
- **Why:** FR-11 requires separating general knowledge from repo-specific facts, and forbids claiming a capability just because a framework supports it. A curated library is reviewable and works offline. AI-generated concept cards for uncatalogued technologies are possible when AI is enabled, and are labelled `source: 'ai'`.

## D-011 Mastery is evidence-based and conservative

- **Decision:**
  - Opening content only marks a subject *explored*.
  - *Practiced* requires a graded attempt.
  - *Demonstrated* requires at least **two different checks answered correctly on the first try**. Retrying a check, or getting it right after a miss, counts only as practice.
  - Self-explanations (rubric, ≥ 50%) and AI-graded work cap at *practiced*.
  - Missing a check after *demonstrated* gives *needs review*; recovering takes two new first-try checks.
  - Users may lower a state or mark *self-reported*, but cannot grant *practiced/demonstrated* without check evidence. The basis records the correction.
  - After a refresh, project-specific mastery becomes *needs review* when its entities changed (including steps inside changed flows); general concept mastery is kept.
  - The per-check evidence is stored server-side only.
- **Why:** FR-14 and AC-09 say opening a page must not count as mastery, and completion must be kept distinct from verified understanding.

## D-012 Revisions are immutable snapshots; refresh creates a new revision

- **Decision:** Each import or refresh creates revision *N+1* with its own redacted files and bundle. Evidence references carry `revisionId`. Older revisions become `stale`, stay browsable via `?rev=`, and can be deleted. Analysis currently re-runs on refresh rather than reusing unchanged facts; this is fast at the supported scale and avoids mixing evidence across revisions (FR-17). Incremental reuse is a documented next step.

## D-013 Default AI model and cost controls

- **Decision:** Default model is `claude-opus-5-5`, configurable. Server-side refusal fallback is used if the installed SDK supports it. Structured outputs come with schema validation. Spend is estimated per call from token usage, enforced against a monthly cap, and the number of calls per analysis is bounded. There are no unbounded agent loops.

## D-014 Generous, configurable limits; security guards are not "limits"

- **Decision:** Size and time budgets default to generous values: 5 MB per file, 1 GB per import, 100,000 files, 2 GB uploads, 10-minute downloads, 15-minute parsing. Each can be set to `unlimited` through the environment or `.env`.
  - **Payload bounds:** first map 1,500 nodes / 4,000 edges; flows 80 steps / depth 8. Both are configurable, and the rest loads on demand.
  - **AI defaults:** $20 monthly cap (or *No monthly cap*), 50 calls per analysis.
  - **Not overridable:** security controls are kept even under `unlimited` — path validation, symlink refusal, the zip-bomb compression-ratio guard (configurable but never unlimited), the streamed-size check and the SSRF allowlist.
- **Why:** The owner asked to remove limits as far as possible. Budgets protect resources, which the user may trade off; the guards protect against hostile input.

## D-015 Optional `.env` file loaded by the server

- **Decision:** `config.ts` loads a repo-root `.env` with `process.loadEnvFile` before reading any variable. Variables already in the environment win. `CODEATLAS_ENV_FILE` selects another file; `none` disables loading. The Vite dev proxy reads the same file for the port.
- **Why:** It gives a simple, git-ignored place for the API key and GitHub token, and no extra dependency.

## D-016 GitHub sub-folders are fetched file by file when small

- **Decision:** For a sub-folder import:
  1. List the tree through the API.
  2. If the folder has ≤ 3,000 files and the listing is not truncated, fetch only those files: public repositories from `raw.githubusercontent.com` without the token, private repositories through the API blobs endpoint.
  3. Otherwise, or on any failure, fall back to the archive.
- **Why:** Monorepos can exceed the archive download budget even when the folder of interest is small.

## D-017 Publishing as a public GitHub repository

- **Decision:**
  - **CI:** typecheck, build, secret scan, `npm audit`, with read-only permissions (tests ran here until D-019).
  - **Security workflows:** CodeQL (advanced setup), Dependabot.
  - **Secret scanning:** test files build fake token shapes by concatenation; a guard test forbids new token-shaped literals. (An exception for the fake secrets in `fixtures/` was removed with D-019.)
  - **License:** MIT, chosen by the owner on 2026-12-15. Dependencies are permissive except `elkjs` (EPL-2.0), which is used unmodified as an npm dependency; distributing a built `web/dist` requires its notice.

## D-018 One-step starter and a README for non-technical readers

- **Decision:**
  - `start-codeatlas.bat` (double-click, Windows) and `scripts/launch.mjs` (all systems) check Node.js, install, build, start the server and open the browser. They use plain Node.js with no packages, because they run before anything is installed.
  - Reinstalling is decided by a stamp: hash of `package-lock.json` plus the folder, because npm links the workspaces by absolute path on Windows and a moved folder breaks them. Rebuilding is decided by a content hash, because file times are unreliable after unpacking a ZIP.
  - One starter per folder, claimed through a named pipe (Windows) or a socket file (macOS/Linux). The operating system releases it when the process ends, so a closed window leaves no stale lock. A PID file was rejected: PIDs get reused.
  - `/api/health` reports `folderId`, a hash of the folder, so the starter can tell its own server from another copy.
  - The server checks that the port is free before it opens the database. Otherwise a second start marked the running server's analysis as interrupted.
  - The README is written for someone who has never coded. Technical reference moved to the linked docs.
- **Why:** The owner asked for instructions that a person with no technical experience can follow. Three typed commands, and PowerShell blocking `npm`, were the largest obstacles.
- **Trade-off:** Node.js still has to be installed by hand. A packaged installer would remove that step but needs code signing and a release process.

## D-019 Tests and test data are not published

- **Decision:** `fixtures/`, the test folders, `*.test.ts`, the evaluation and its reports are git-ignored and stay on the maintainer's computer. `npm run check` runs the tests when they are present and says so when they are not. The demo apps in `demo/` stay published, with the few test files of their own: they are the practice projects, and CodeAtlas shows those files as part of the example.
- **Why:** The owner wants the repository to hold only what people need to download. It also removes the fake secrets that GitHub's push protection stopped.
- **Trade-off:** CI on GitHub no longer runs the tests, contributors cannot run them, and git no longer backs them up. They need a separate backup.
