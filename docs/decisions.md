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
- **Why:** One set of shared types (`shared/src/*.ts`) keeps graph, flow, code and concept entities consistent (§13.3). TypeScript 7 (the native port) ships no JavaScript compiler API. 6.0.3 is the newest release that still provides `ts.createSourceFile`, which the JS/TS parser needs.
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
- **Changed on 2026-12-21 (D-020):** no explanations are composed without AI any more; the app shows facts and quotes, and evidence labels are gone.

## D-005 Python parsing runs CPython `ast` in a subprocess

- **Decision:** `python -I server/src/analysis/parsers/python_extract.py` receives file text on stdin. It only calls `ast.parse` and never imports or executes analyzed modules. If Python is unavailable, a labelled regex fallback runs and the coverage ledger records the reduced fidelity.
- **Security note:** `ast.parse` does not execute code. Isolated mode (`-I`) ignores environment variables and user site-packages, and does not add the script's directory to `sys.path`.

## D-006 Graph UI: React Flow + ELK (replaced by D-026)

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

## D-010 Concept library is curated, versioned with the code, and labelled "general knowledge" (ended with D-025)

- **Decision:** About 100 concepts with D0–D5 content, prerequisites, misconceptions, trade-offs, failure modes, references and checks live in `server/src/knowledge/concepts/*.ts`. Each project gets *instances* of a concept only when evidence exists (a technology that is actually used, or a code pattern), and an instance carries source references.
- **Why:** FR-11 requires separating general knowledge from repo-specific facts, and forbids claiming a capability just because a framework supports it. A curated library is reviewable and works offline. AI-generated concept cards for uncatalogued technologies are possible when AI is enabled, and are labelled `source: 'ai'`.

## D-011 Mastery is evidence-based and conservative (ended with D-025)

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
- **Changed on 2026-12-21 (D-020):** the checks are library questions and "in your own words"; the rules above stay, the screens only say "opened", "tried" and "know".

## D-012 Revisions are immutable snapshots; refresh creates a new revision

- **Decision:** Each import or refresh creates revision *N+1* with its own redacted files and bundle. Evidence references carry `revisionId`. Older revisions become `stale`, stay browsable via `?rev=`, and can be deleted. Analysis currently re-runs on refresh rather than reusing unchanged facts; this is fast at the supported scale and avoids mixing evidence across revisions (FR-17). Incremental reuse is a documented next step.

## D-013 Default AI model and cost controls

- **Decision:** Default model is `claude-opus-5-5`, configurable. Server-side refusal fallback is used if the installed SDK supports it. Structured outputs come with schema validation. Spend is estimated per call from token usage, enforced against a monthly cap, and there are no unbounded agent loops. Nothing is written by itself: every request to the provider follows a press or a question (D-025).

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

## D-020 Facts without AI, judgement only with AI

- **Decision:** Every sentence about a project is one of four kinds, and the page shows which: found in the code (with its place), the author's words (quoted, with their place), general knowledge from the curated library, or written by AI. Where a judgement would be needed, the page shows an "Available with AI" slot instead of a sentence put together by rules. The old summaries, "why it exists" texts, evidence labels (*source-confirmed*, *inferred*) and offline answers are gone.
- **Why:** The owner's test showed a README excerpt presented as "what this project is", which was wrong. A guess that looks like a fact costs more trust than an empty place that says why it's empty.
- **Consequences:**
  - An effect that happens only under a condition is worded as such ("Can contact …"), alternatives are shown as alternatives, and what is decided while running is "could not be followed".
  - What cannot be followed, and what is cut from a list, is said on the page. It is never dropped silently.
  - Ideas are claimed only with a place in the code; the evaluation's expectations were changed accordingly.
  - Focused flows, path finding, lesson paths, practice checks and recommendations were removed. They were built on inferred links or graded people on them.
- **Alternatives:** Keep the labels and explain them (tried; nobody reads a legend). Always require AI (excludes everyone without a key).

## D-021 Six pages, one dial, plain words (pages replaced by D-025)

- **Decision:** One page per question: Overview, Map, What it can do, Facts, Code, Learn, with Ask beside all of them. The levels A0–A4 and D0–D5 are gone from the screen; explanations have three levels with names. A test keeps internal words out of the visible texts, another keeps sizes and colours to the design tokens.
- **Why:** The owner found the codes unintuitive, and so did both newcomers who tried the app.
- **Trade-off:** The stored depths (1, 3, 5) and the graph levels remain inside, so old addresses and progress still work.

## D-022 A brief for other AI tools (replaced by D-027)

- **Decision:** CodeAtlas offers its facts as one text of at most 6,000 tokens to paste into any AI chat: parts and connections, ways in, settings, data, services, checks, each with its place. Values from the project are quoted on one line.
- **Why:** People will use general AI tools anyway. What those lack is a complete, checked inventory of the project; that is what CodeAtlas has.
- **Trade-off:** The limit means that long lists are shortened. The brief says what was left out.

## D-023 Copy before a database upgrade; old analyses are read again

- **Decision:** Before the first migration of an existing database, the server writes a full copy next to it and refuses to start if it cannot. Analyses carry a version; those of an older version are read again from the stored files when the project is opened, unless a person stopped that.
- **Why:** The new version removes tables and cannot be opened by the old one. People must be able to go back, and must not have to add their projects again.
- **Trade-off:** The copy needs as much space as the database, and it keeps projects that are deleted later. The app says both.
- **Changed on 2026-12-29:** the copy leaves out the API key and the GitHub token, so that a key removed in Settings is gone. Going back means entering them again.

## D-024 "Before you run it" shows facts and never judges (ended with D-025)

- **Decision:** A section lists what a project does on the computer (starts, installs, saves, deletes, sends, listens), secrets found in its files, and what its own security document says. Its first sentence says that CodeAtlas cannot tell whether a program is safe.
- **Why:** "Is it safe to run?" was the first question of a newcomer who got a project from a friend, and nothing answered it. A verdict would be a guess with consequences.

## D-025 For people who build with AI: four questions, four pages

- **Decision:** CodeAtlas is made for people who had an AI write their project and want to understand how it is put together. It has one page for each of their questions: Architecture (how is it built), Features (what runs when I press this), Files (what does this file do, and what breaks if it changes), Data (where is everything kept). Each is a drawing plus tables, and everything is linked. Overview, Map, What it can do, Facts, Learn, What changed, saved places, notes, reports and the library of ideas are gone, with the code behind them.
- **Why:** The owner tried the six pages of D-021 and found long lists of true but useless facts. A person who told an AI what to build already knows what the app is, what it needs and what it's called. What they lack is the picture in their head that comes from having written the code: which file does what, and what hangs on what. Accounts by people who build this way say the same: they think in features, can't find where something is, and lose track of their own project.
- **Consequences:**
  - The unit on screen is the file, not a "part" that the analysis made up. A file is something the person sees in their editor and can name to their AI.
  - What a file does is quoted from the first sentence at its top. AI tools usually write one. Without it, the page says what was found in the file.
  - Nothing is written by AI without a press. The summary that used to be written by itself has no page any more.
  - Notes, saved places and learning progress of earlier versions stay in the database, unused, so going back loses nothing.
  - Old addresses lead to the page that answers the same question now (`web/src/lib/oldAddresses.ts`).
- **Alternatives:** Keep the old pages behind a menu (the lists would still be the product). Ask AI to describe the architecture (needs a key, costs money, may be wrong; the connections are in the code anyway).

## D-026 Drawings are ordinary page elements with measured lines

- **Decision:** Cards are HTML in a CSS grid. Their places are measured and the lines are drawn in one SVG behind them (`web/src/features/blueprint/lines.tsx`). Lines run only through the free space between cards. The layout is fixed by meaning: layers from top to bottom on Architecture, layers from left to right and time from top to bottom on Features. React Flow and ELK are gone.
- **Why:** An automatic layout places boxes where they fit, so their position means nothing and changes from project to project. With fixed layers, "further down" always means "closer to the data". Real page elements keep text selectable, work with the keyboard and a screen reader, and fold into one column on a phone.
- **Rules that came out of trying it on real projects:** one feature is followed at a time, because all lines at once are a tangle; a way through more than eight files shows numbers without lines; a line never passes behind a card it has nothing to do with (tested for every pair of places).
- **Trade-off:** No free zooming and dragging. Folders with more than 14 files are folded until opened, and in a project with more than 80 files every folder is one card until it is opened.

## D-027 "Copy for your coding AI" instead of a brief of the whole project

- **Decision:** A feature and a file each have a button that copies a short text: the exact files and functions in order, and for a file everything that uses it, with a line to fill in what should change.
- **Why:** The brief of D-022 described the whole project to a chat. An AI that edits code has the project; what it lacks is where to begin and what else depends on the code it is about to change.

## D-028 The layer of a file comes from what is in it

- **Decision:** A file that runs in the browser is a screen or behind the screens. Any other file is placed by the first of these that applies: it starts the app, it answers addresses or commands, it asks an AI, most of its functions work with stored data, it contacts another service. Three or more users and hardly anything it uses itself make it a helper; the rest is logic. Names of folders and files only help where the code leaves it open, such as a folder of screens or of instructions for an AI. The page of the file says which reason applied.
- **Why:** Folder names differ from project to project, and in code written by AI they often don't match what is inside. What a file does can be read.
- **Trade-off:** A file that does everything (a whole app in one script) lands in one layer. That's worth seeing: it's how the project is built.

## D-029 What was not found is said, not left out

- **Decision:** A button stays in the list of features also when nothing behind it was found. If the way could not be followed to its end, the feature says where. An address without a caller is called "no caller found", not "unused". Different buttons are one feature only when they run the same code.
- **Why:** On 22 projects, four of them published ones, the most harmful mistakes were silent ones: a button that was missing, or two that were shown as one. Somebody who changes code with an AI relies on this list being complete.
- **Trade-off:** The list gets longer by buttons that only change the screen. They stand last, and the drawings and tables leave them out.

## D-030 CI reads a project on the oldest Node.js that is promised

- **Decision:** `scripts/smoke.mjs` starts CodeAtlas, reads the practice projects, asks for their pages and stops it. CI runs it with Node.js 22.13.0 and the current versions.
- **Why:** On several supported versions CodeAtlas started, but could read no project: the thread that reads could not load TypeScript, and one query failed. Types and a build cannot show that.
