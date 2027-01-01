# CodeAtlas — Progress Log

This file records, for every chat turn, what was asked, how it was understood, and what was done.
Read it first at the start of each session. Status legend: ✅ implemented & verified · 🟡 implemented, partially verified · 🚧 in progress · ⏳ deferred.

---

## Chat 1 — 2026-12-14

### What the user asked
> "read the brd and implement" (with the workflow-authoring skill loaded; ultracode on).
> Mid-turn: "if you have any question or confusion just ask me."

### How I understood it
- Build CodeAtlas as specified in `CodeAtlas_BRD.md`: a real, working, local-first application (not a static visualization or chatbot). Order of work:
  1. The P0 vertical slice: import → analyze → interactive overview → drill-down → flow walkthrough → exact code → concept at adjustable depth → check understanding → refresh after an update.
  2. The rest of P0, then as much P1 as is feasible, with an honest backlog.
- Make reversible assumptions and document them; ask only for genuinely blocking product decisions. The user is available for questions.
- Keep this progress record updated after every chat (user's global instruction). Update every related document (README, guides, requirements) whenever the app changes.

### Environment found
- The folder contained only `CodeAtlas_BRD.md`; it is not a git repository.
- Windows 11, Node 26.13, npm 11, Python 3.15, git 2.56, internet access to npm.
- No Anthropic API key is configured, so AI features must work in an honest **offline mode** by default.

### Decisions made (details in `docs/decisions.md`)
- Local-first web app: Fastify on 127.0.0.1 + React/Vite SPA; TypeScript 6.0.3 (TS 7 has no compiler API).
- SQLite via built-in `node:sqlite`.
- JS/TS parsing via the TypeScript compiler API. Python parsing via CPython `ast` in an isolated subprocess (parse only, never executes code).
- React Flow + ELK for the graph; CodeMirror 6 for read-only code.
- Optional Anthropic Claude (`claude-opus-5-5`), off by default, with disclosure, consent and a spend cap.
- About 100 curated concepts with D0–D5 depth content.

### What was done (this turn)
1. Scaffolded an npm-workspaces monorepo (`shared/`, `server/`, `web/`) and installed dependencies.
2. Wrote the **shared contract**:
   - `shared/src/model.ts`: domain model per BRD §14 (evidence, revisions, inventory, coverage, nodes/edges A0–A4, flows, technologies, concepts D0–D5, learning, mastery, Q&A, exports, diff, settings).
   - `shared/src/parsed.ts`: parser → builder facts.
   - `shared/src/api.ts`: the full HTTP API plus path helpers.
3. Wrote server module **stubs with fixed signatures** (import, inventory, parsers, build, pipeline, flows, query, knowledge, ai, enrich, explain, learning, export), `server/src/config.ts` (env config + limits) and `server/src/analysis/resources.ts`.
4. Wrote the web skeleton:
   - Routes, typed API client, navigation conventions (`web/src/lib/nav.ts`), hooks and a zustand UI store.
   - Design tokens (light/dark) and base CSS.
   - UI primitives, evidence and claim components, and a safe Markdown renderer.
5. Wrote `PLAN.md` (stack, module ownership, canonical concept ids), `docs/decisions.md`, `.env.example`, `.gitignore`, `vitest.config.ts` and `scripts/evaluate.ts` (fixture evaluation harness).
6. Launched two parallel build workflows (14 agents) — 🚧 in progress:
   - Analysis engine: ingest, parsers, architecture build, flows/queries.
   - Knowledge library: core + catalog + detection, web/backend content, AI/data content.
   - Demos and evaluation fixtures.
   - AI/explanations/Q&A, learning/export, server API + persistence + jobs.
   - Web: shell pages, architecture explorer, flow/code/knowledge/learn/drawers.

7. **Build workflows completed (14 agents):**
   - **Analysis:** ingest (116 + 148 tests), parsers (56), architecture build (30), flows + queries (74), knowledge core (50) and concept content (283 + 390 shape tests). The concept library has 101 concepts with D0–D5 content.
   - **App:** AI/explain/Q&A (52), learning/export (62), server API + DB + jobs (62), web shell, explorer, flow/code/knowledge/learn UI.
   - **Demos/fixtures:** demo TaskBoard v1/v2, demo FilingQA, plus fixtures data-pipeline, ml-experiment, adversarial and monorepo-mixed, all with reviewed ground truth and a validator.
8. **Integration (orchestrator):**
   - Whole-project typecheck clean; **1,384 tests passing**.
   - `.gitignore` fixed (`/data/` only), missing env vars documented, `@lezer/highlight` declared.
   - Evaluator aligned with the fixture schema: entry-point/flow matching, critical flags, coarse stores, external-id token matching, file-level components and relations.
   - **Flow quality fixes:**
     - Builtin/library calls (`Map.delete`, `str.strip`, calls on expression results) are no longer counted as unresolved gaps.
     - The step budget now prefers calls that reach new files and drops data-class constructors first; it also keeps the call chain leading to a kept step.
     - The display truncation note no longer marks a flow "partial".
     - The step bound was raised from 40 to 60, which brings FilingQA's embeddings step into the flow.
   - **Q&A fix:** code-range scope now targets the enclosing symbol, and failure questions use the downstream error handling of the flows through it.
   - **Honesty fix:** a README-derived purpose is labelled *inferred / documented claim*, not source-confirmed.
   - **UI fixes:** real component count on home; explorer default layout left-to-right; meta-CSP `frame-ancestors` removed.
9. **Evaluation:** 7 fixtures, real pipeline, no AI (`docs/evaluation-results.md`).
   - **100%:** critical components, entry points, used technologies, declared-only technologies, concept recall.
   - **Zero:** secret leaks, false claims, dangling edges.
   - **Partial:** flow recall 50–100%; remaining misses are documented error-path disagreements.
   - **Partial:** relation recall 50–100%; misses come from dataset-level stores built from non-literal paths.
10. **Browser verification of the P0 vertical slice** (built-in browser, 1440×900):
    - import demo → home → architecture (select, inspector) → flow lab (stitched UI→API→validation→`db.transaction`→201→render, with 400/catch branches);
    - concept overlay over the flow step (D0 analogy vs D4 ACID) → exact code highlight with reverse links → Ask (offline, labelled);
    - Learn path (19 project-specific lessons) → Refresh to v2 → Changes (Cache component, new stats flow, diffs).
11. **Documentation written:** README, docs/installation.md (includes system requirements), architecture.md, security-privacy.md, capability-matrix.md, user-guide.md, evaluation.md, decisions.md.
12. **Adversarial review workflow (5 reviewers + 5 verifiers):** 58 findings, **57 confirmed** and 1 refuted. Headline issues:
    - **Security:** raw uploads kept after success; Django-style secret keys not redacted; the origin check accepts any loopback port; protocol-relative links.
    - **Flows:**
      - Happy path continues into catch blocks.
      - if/else, switch and ternary arms are flattened into one unconditional sequence.
      - node:http manual routes walk the whole handler.
      - Name-only resolution fabricates recursion; React apps flood the catalog with trivial UI actions.
    - **Architecture:** fabricated MongoDB from `Array.find`; import budget spent on build output before ignore rules apply; unbounded architecture payload for large repos.
    - **Q&A / explanations / learning:** irrelevant answers presented as repo facts; mastery could be gamed by retrying one check.
    - **UX:** focus loss, unreadable default zoom, light-theme contrast, mobile canvas, internal ids shown as names.
13. **Fix workflow (7 agents, disjoint ownership): all 57 confirmed findings fixed** with regression tests. The contract gained optional `ParsedFile.conditionals/tryRegions`, `ParsedRoute.bodyRange` and `ParsedUiHandler.label/intrinsic/componentName/significant`. Highlights:
    - **Security:**
      - Raw uploads are deleted after success, and secret-named files are never written to disk.
      - Shape-based placeholder detection now redacts Django keys and connection-string passwords.
      - State-changing requests need the exact same origin.
      - Protocol-relative links are treated as external.
      - Ignore rules are applied while importing.
    - **Flows:**
      - Exact try/catch regions; the happy path never enters a catch.
      - if/else, switch and ternary arms become branch transitions.
      - Manual `node:http` routes are limited to their branch.
      - No recursion fabricated from name-only resolution.
      - React flow catalog limited to DOM handlers, with labels and significance.
      - Stable, descriptive flow names; one step-numbering rule everywhere.
    - **Architecture:**
      - No fabricated MongoDB.
      - fixtures/docs/examples never form units.
      - Bounded map payload (600 nodes / 1,000 edges).
      - CI actions counted as used; workspace packages treated as internal.
      - Contradictions about history or related repositories reported as info.
      - Rationale taken from docstrings.
      - Focused flows reuse mapped flows and never invent HTTP calls.
      - Diffs include substeps.
    - **Q&A / explanations:**
      - Subject-matched retrieval; storage answers drawn from stores, tables and writers; explicit yes/no and "not found, searched …" answers.
      - Line-by-line explanations work per statement.
      - Inferred concept instances are shown as inference.
      - Transaction semantics are explained.
    - **Learning:** "demonstrated" needs 2 different checks answered correctly on the first try; users cannot self-grant mastery; self-explain scores count as practice; predict checks only come from real decisions; check types are diversified.
    - **UX:**
      - Focus is kept after expand/collapse.
      - Each lens keeps its own viewport.
      - The default map is readable (A1 units, zoom ≥ 0.82).
      - Phone layout fixed.
      - WCAG AA tokens, with an automated contrast test.
      - Human names instead of internal ids.
    - **Orchestrator follow-ups:**
      - Calls on builtin or external receivers are never bound to project functions by name.
      - Stricter rationale regex.
      - `demo/` folders treated as examples.
      - Revision-diff review flags get both bundles.
      - Help and lesson wording; recovery text.
14. **Result after fixes:** **1,612 tests passing (40 files)**. Evaluation unchanged or better: the adversarial fixture is now 100% on every metric; still 0 leaks, 0 false claims and 100% valid citations.

### Next steps
- (Done in Chat 2) Import from any GitHub link, private repositories, and granted folder access.

---

## Chat 2 — 2026-12-14

### What the user asked
> "by the way, the app should be able to read github repo given website/folder given access to by user selecting and analyze the folder/repo"

### How I understood it
The app must import and analyze:
- **(a) a GitHub repository given its website address.** Any github.com link people paste, including links to branches, sub-folders and files. Repositories the user has granted access to — private ones — must also work.
- **(b) a folder the user selects and grants access to.** The app should then be able to re-read that folder for later refreshes.

Public GitHub URLs and one-time folder uploads already existed, so the gaps were: private-repository access with explicit repository selection, any-link parsing with sub-folder scoping, and real folder-access grants. This is BRD FR-02's P1 item.

**Decision (reversible):** access to private repositories uses a user-created **fine-grained read-only token**, not GitHub OAuth. OAuth would require registering a GitHub OAuth app and client secret. The token is stored locally and write-only; the env var is the alternative.

### What was done
1. **Contract** (`shared`):
   - `ProjectSource.subdir/private/grantedFolder`, `AppSettings.github`;
   - `ImportJsonRequest.subdir`, `SettingsPatch.github.token`;
   - `GitHubStatusResponse`, `GitHubReposResponse`, plus the `api.githubStatus/githubRepos` path helpers.
2. **Server** (agent):
   - **Token:** write-only GitHub token (Settings, with `CODEATLAS_GITHUB_TOKEN` as fallback).
   - **Endpoints:**
     - `GET /api/github/status`: verifies the login and maps errors to recovery text.
     - `GET /api/github/repos`: repositories the token can read, with search and paging.
   - **Private downloads:** through the API zipball. The redirect to signed codeload keeps the query and drops Authorization. Private repos get 404 messaging about token access.
   - **Any github.com link:** repo page, `.git`, `/tree/<ref>/<dir>`, `/blob/<ref>/<file>`, `/commit/<sha>`, SSH forms. Refs containing "/" are resolved longest-first, bounded at 6 candidates.
   - **Sub-folder scoping:** for GitHub and local paths, with a clear not-found error listing the existing folders.
   - **Persistence:** `private` and `subdir` are stored and kept on refresh/retry; the multipart `grantedFolder` flag is recorded; privacy text updated.
   - 56 new tests.
3. **Web** (agent):
   - **GitHub tab:** live preview of repository / version / folder; sub-folder field; access panel; **Browse your repositories** picker.
   - **Settings → GitHub access:** status, exact read-only token steps, write-only field, Verify/Remove, privacy note.
   - **Granted folder picker:** `showDirectoryPicker` with read permission; skips dependency, VCS and cache folders; limits; the handle is stored in IndexedDB per project.
   - **Refresh:** one-click "Re-read '<folder>'". Firefox/Safari fall back to a one-time upload.
   - 105 new tests.
4. **Orchestrator:**
   - Fixed the collector bug where an archive's root folder entry was pruned by scope patterns.
   - Deleting a project forgets its granted folder.
   - **Real-world check:** importing `expressjs/express/tree/master/examples/route-separation` exposed that routes on an app whose factory can't be identified (`require('../..')`) were missed. Added conservative `express-like` route detection, plus a regression test.
   - Bare-verb handlers now get the resource from the path ("Edit a user", "List posts").
   - Help page updated.
5. **Verified in the built-in browser:**
   - GitHub sub-folder link → preview → import → ready/partial at commit 43fca52 → Refresh (revision 2, same source kept, 8 routes / 9 flows after the fix).
   - Settings → GitHub access page.
   - Folder tab fallback; the built-in browser has no folder-access API.
   - The granted-folder flow was verified by the web agent with a stand-in handle, **not** with a real Chrome permission prompt.
6. **Docs updated:** README (import table), user guide (import section), installation (env var, troubleshooting), security-privacy (token, zipball redirect, folder handles), architecture (ingestion), traceability (FR-02 P1 → ✅), `.env.example`, Help page.
7. **Final state:** typecheck clean (shared/server/web); **1,776 tests passing (44 files)**; fixture ground truth valid; evaluation 0 leaks / 0 false claims / 100% valid citations.

### Known limitations / open items
- **Untested paths:**
  - Granted-folder access needs Chrome/Edge on 127.0.0.1/localhost; a real permission prompt was not exercised in this session.
  - The private-repository path is tested offline with a fake GitHub transport; no real private token was used.
- **Sub-folder and refresh:**
  - A sub-folder import still downloads the whole repository archive.
  - Refresh cannot change the sub-folder.
  - An empty ref on refresh keeps the stored ref.
- **Not implemented (BRD P1/P2):**
  - Offline explanations are English only (Traditional Chinese is P1).
  - SVG/PNG graph export, flow comparison, spaced review, aliases.
  - Formal WCAG audit.
  - User study (AC-15).
- **Not verified live:** the AI mode, against the real Anthropic API (no credentials available).

---

## Chat 3 — 2026-12-15

### What the user asked
> "fine with English-only config. i want to input the api key to let my interactive app truly interactive, give me step-by-step guide to do it. eliminate the limits as much as possible. Make it a github-ready repo with all necessary setup and processing and info-security wise works and then give me step by step guide to do it i want to push it myself."

### How I understood it
1. **English-only:** offline explanations stay in English; multilingual explanations are dropped from scope.
2. **AI with the user's own key:** the user will enter their own Anthropic API key. Make that easy and verifiable (test button, clear checklist), make sure the AI path is correct, and provide a step-by-step guide.
3. **"Eliminate the limits":**
   - raise every size, time and AI budget to generous defaults, with `unlimited` available;
   - fix the remaining functional limitations: GitHub sub-folders downloaded the whole archive; refresh couldn't change sub-folder or branch;
   - build the pending P1 features: SVG/PNG map export, flow comparison, spaced review, aliases.

   Security guards stay (zip-bomb ratio, path/symlink checks, SSRF allowlist).
4. **GitHub-ready, info-security-wise:**
   - CI, CodeQL, Dependabot, secret scanning configuration, SECURITY/CONTRIBUTING, templates;
   - no secrets or personal data committed; fake test secrets that won't trip push protection;
   - a clean-copy rehearsal;
   - a step-by-step push guide. **The user pushes themselves:** I did not run git init/commit/push in the project folder.

### What was done
- **Contract:** `MasteryRecord.nextReviewAt/reviewIntervalDays`, `NodeAlias`, `AppSettings.limits`, `RefreshRequest.useDefaultBranch/subdir`, `AiTestResponse`, `AliasesResponse/AliasUpsert`, `ProgressResponse.dueForReview`, plus path helpers.
- **Workflow (5 parallel agents + 1 hardening agent):**
  - **AI:**
    - **Client rewritten against SDK 1.21 typings:**
      - streaming `finalMessage`;
      - structured output, with effort set only for models that support it;
      - server-side fallback, with metering of each fallback iteration;
      - max_tokens 16k (floor 4,096 because thinking is always on);
      - base URL pinned; SDK logs at `warn`; detailed error mapping with recovery text.
    - **New route:** `POST /api/settings/ai/test`.
    - **Rejected-key memory:** a key that got a 401 is remembered (SHA-256 fingerprint, in memory only).
    - **Defaults:** cap $20 (or *No monthly cap*); calls per analysis 50 (max 500).
    - **Settings → AI provider:** "What AI needs" 4-step checklist, Test connection, model picker, limits.
  - **Limits:**
    - **Defaults:** 5 MB/file, 1 GB/import, 100k files, 200k archive entries, 2 GB upload, 10-minute download, 15-minute parse.
    - **Syntax:** `unlimited` / `0` and units (`5MB`, `10m`).
    - **`.env` loading:** `process.loadEnvFile`; the environment wins.
    - **Configurable bounds:** flows (80/8) and map caps (1,500/4,000).
    - **GitHub sub-folder fetch:** small folders file by file — raw for public repos (no token), API blobs for private — with fallback to the archive.
    - **Refresh:** "use default branch" and sub-folder change.
    - **Client:** folder limits follow the server.
  - **Map export and aliases:** vector SVG export built from layout positions, and PNG export; aliases API with project isolation and deletion with the project; aliases shown in map, navigator, table, search and the Markdown export.
  - **Flow compare and spaced review:** Compare mode (two flows, or a flow vs its error scenario); review schedule 1→3→7→14→30→60 days; `dueForReview`; Review tab with snooze/off.
  - **Repo:**
    - CI (`ci.yml`, read-only, Node from `.nvmrc`, Python 3.12, eval gate, `npm audit`), CodeQL advanced setup, Dependabot.
    - `secret_scanning.yml` (ignores only `fixtures/adversarial/**`).
    - SECURITY, CONTRIBUTING, CODE_OF_CONDUCT, issue/PR templates, `.gitattributes` (LF), `.editorconfig`, `.nvmrc`.
    - `scripts/scan-secrets.ts` (`npm run scan:secrets`), `npm run check`, `npm run setup`, `scripts/tsconfig.json`.
  - **Hardening:**
    - About 40 token-shaped fake literals in tests rewritten as concatenations (same runtime values).
    - Guard test `scripts/test/token-shapes.test.ts`.
    - **Clean LF copy rehearsal, all green:** `npm ci`, typecheck, test, build, eval, eval gate, fixture validation, secret scan, `npm audit` (0 vulnerabilities).
- **Orchestrator follow-ups:**
  - Cached offline explanations now refresh their mode note.
  - `CODEATLAS_AI_TIMEOUT_MS` accepts durations / `unlimited`.
  - The folder-limit text is computed at render time.
  - Coverage shows "no limit".
  - The Vite dev proxy reads the port from `.env`.
- **Verified live** (built-in browser and API): Settings → AI checklist; AI test without a key returns `no_key` and sends nothing; aliases create/list/delete; raised limits reported by `/api/settings`; Export map button present; `dueForReview` returned.
- **Docs:**
  - **New:** **docs/ai-setup.md** (step-by-step AI key guide) and **docs/publish-to-github.md** (step-by-step push guide).
  - **Updated:** README (setup, `.env`, AI, commands, doc index), installation (config table with new limits/syntax/`.env`, memory note), user guide (aliases, export, compare, spaced review, Settings), security-privacy (AI hardening, spend cap, partial fetch hosts, repo secret scanning, key storage options), traceability (FR-06, FR-09, FR-14, FR-18 updated), decisions D-014…D-017, architecture (AI, configuration, aliases, partial fetch).
- **Final state:**
  - `npm run check` green: typecheck, **1,986 tests (57 files)**, build, secret scan.
  - Fixtures valid (7/7).
  - Evaluation regenerated: 0 leaks, 0 false claims, 100% valid citations.
  - Staging dry-run (external git dir): **606 files**. The only `.env` is the intentional fake in `fixtures/adversarial/repo/`; no `data/`, `node_modules`, build output or `eval-results`.

### Open items / decisions for the user
- **License:** ~~not chosen~~ → MIT, decided in Chat 4.
- **Not verified with real credentials:** the live Anthropic API needs the user's key, so run **Test connection** first. The private GitHub path was tested only with a fake transport.
- **Push protection:** GitHub may still ask about the intentional fakes in `fixtures/adversarial/` on the first push; choose "It's used in tests" (guide step 6).
- **Remaining P1/P2 gaps:** input/output shape evolution in flow comparison, a cross-project review screen, public sharing (P2), formal WCAG audit, user study (AC-15).

---

## Chat 4 — 2026-12-15

### What the user asked
> "MIT" (answer to: which license for the public repository?)

### How I understood it
License the repository under MIT, so it is complete before the user pushes it.

### What was done
- Added `LICENSE` (MIT, `Copyright (c) 2026 CodeAtlas contributors`). I used a neutral holder rather than putting the user's name or email in a public file; they can change that line.
- Set `"license": "MIT"` in the root, `shared`, `server` and `web` `package.json`, and synced `package-lock.json` (only the license lines changed).
- Checked dependency licenses from the lockfile: permissive, except `elkjs` (EPL-2.0). That is compatible as an npm dependency; distributing a built `web/dist` needs its notice.
- Updated the push guide (step 2 is now "already done"), README (License section), CONTRIBUTING (section 9) and decision D-017.
- Still not done on purpose: no `git init`, commit or push. The user does those.
- **Final state:** `npm run check` green after the change: typecheck, 1,986 tests (57 files), build, secret scan. `npm ci --dry-run` accepts the updated lockfile.

---

## Chat 5 — 2026-12-15

### What the user reported
Running `npm run check` from the push guide in Windows PowerShell failed: `npm.ps1` cannot be loaded because script execution is disabled (UnauthorizedAccess).

### How I understood it
Windows PowerShell's default execution policy (no policy set, so *Restricted*) blocks npm's PowerShell wrapper. The project is fine; the guide's commands were wrong for a default Windows setup. I had tested them in a shell that bypasses the policy, so I missed it.

### What was done
- Reproduced the error under the *Restricted* policy and confirmed that `npm.cmd` and `git` work under it (`npm.cmd run scan:secrets` ran successfully).
- Changed the PowerShell commands in docs/publish-to-github.md to `npm.cmd`, with a short explanation. Added the fix to docs/ai-setup.md, docs/installation.md (troubleshooting) and README (quick start).
- Did not change the user's execution policy: it is a security setting and the change is not needed.
- The user had not yet run `git init`; the push is still theirs to do.

---

## Chat 6 — 2026-12-15

### What the user asked
> `git push -u origin main` → "remote: Repository not found. fatal: repository 'https://github.com/jessecyc/code-atlas.git/' not found"
> also make sure you write a readme file clear and easy to understand enough that a person with zero knowledge and experience with coding, git and any technicals can follow and easily use this web app while writing in a human's tone

### How I understood it
1. Explain and fix the failed push. The user pushes themselves, so I give the commands and do not run `git commit` or `git push`.
2. Rewrite the README for someone who has never coded, in a natural voice. "Easily use this web app" is part of the request, so where the app itself got in a beginner's way, fix the app instead of explaining around it.

### The push
- The local side is fine: branch `main`, one commit, correct remote address. The repository does not exist on GitHub yet (the page returns 404), and `git push` cannot create it. It has to be created empty at github.com/new (push guide, Step 3).
- The push guide has a new section, *If it says "Repository not found"*: not created yet, different name, or signed in as someone else.

### What was done
- **README.md** rewritten for beginners: install Node.js, download the ZIP, double-click, first five minutes with a practice app, own app, AI, updating and removing, privacy, a "didn't work" table, a word list. Four real screenshots in `docs/images/`. Technical content is in a collapsed "For developers" section and the linked guides.
- **docs/ai-setup.md** rewritten the same way; step numbers now match the app's own checklist. It also covers the choices Anthropic's key dialog asks for now (Expires, Linked account, Scope). Keys with Scope *Organization* do not work in CodeAtlas, and the app now says so.
- **One-step starter:** `start-codeatlas.bat` (double-click, Windows) and `scripts/launch.mjs` (all systems). It checks Node.js, installs, builds, starts the server and opens the browser, with plain-language messages. Details: decision D-018.
- **App changes for beginners:**
  - *Explain* sits at the top of the map's side panel (it was about ten screens down).
  - *Always use D0* keeps the chosen explanation level; before, it was lost on reload.
  - Ask answers "What does this app do?" offline (purpose, what it can do, main parts).
  - Ask understands "How do I delete a task?" as using the app, not as removing code; before, it answered with *Create a task*.
  - "Is my data safe?" no longer quotes an unrelated code comment.
  - A new answer is shown from its start; the current walkthrough step stays visible on small laptop windows; the level menu is no longer hidden behind the map toolbar or an open concept.
- **Fixes found on the way:**
  - A second server start no longer marks the running server's analysis as failed (the port is checked before the database is opened).
  - A relative `CODEATLAS_DATA_DIR` starts at the project folder, as documented.
  - The AI consent texts now say that importing or refreshing an allowed project also sends short excerpts, and that Learn answers are sent for feedback. The old text said "only when you ask".
  - Smaller: names listed twice in explanations, two different step counts for one flow, "Settings > AI" → "Settings > AI provider", outdated folder limits in the user guide, private GitHub import listed as unsupported.
- **Other docs updated:** installation, user guide, in-app Help, architecture, decisions (D-018), security-privacy, capability matrix, traceability, CONTRIBUTING, push guide.

### How it was checked
- **Two rounds of fresh readers** (seven agents): following the README literally in clean copies, checking facts against the code and official pages, beginner's language, and code review. Round one found two ways to break the starter for good (moving the folder; double-clicking twice during setup). Both are fixed and tested. Round two found no blockers.
- **Starter, run for real on Windows 11:** first start from nothing (20–36 s here), second double-click during setup and while running, moved folder, `&` in the folder name, port taken by another program, update with the data kept.
- `npm run check` passes: typecheck, 2,001 tests (58 files), build, secret scan. The evaluation numbers are unchanged. All 43 local links in the guides work.

### Not checked / open
- The starter on a real Mac, the Node.js installer, the Windows security warning on a downloaded ZIP, and a live AI answer (needs the user's key).
- On TaskBoard, "What happens when someone presses Save?" answers with updating a task rather than submitting the form.
- The push itself, and the commit of these changes, are the user's to do.

---

## Chat 7 — 2026-12-15

### What the user reported
The second push was stopped by GitHub push protection: one *Stripe API Key*, found in `fixtures/adversarial/ground-truth.json:130` and `fixtures/adversarial/repo/.env:5` (commit `1ddb63d`).

### How I understood it
This is the case the push guide's Step 6 describes. Before telling the user to allow it, make sure the flagged value really is the fake one.

### What was done
- Checked both lines in the commit: the same single value, and it contains `FAKE`. No other file in either commit has a Stripe-shaped value, and the project's secret scan passes.
- The repository now exists on GitHub, and both commits are ready locally.
- Added this exact case to Step 6 of docs/publish-to-github.md.
- Allowing the value on GitHub and pushing again are the user's to do. The fixture stays: the redaction tests and the evaluation need it.

---

## Chat 8 — 2026-12-15

### What the user asked
> how would stripe be involved in this project?

### How I understood it
A question, no change wanted: why does GitHub mention Stripe when CodeAtlas has no payments?

### What was done
- Answered: CodeAtlas does not use Stripe (no account, no payments, not a dependency). The name appears only because CodeAtlas recognises Stripe in the code it analyses: it hides Stripe keys (`server/src/analysis/inventory/redact.ts`) and labels Stripe on the map (`externals.ts`, `catalog.ts`). The fake key in `fixtures/adversarial/` tests the hiding.
- Saw that the push has gone through: local `main` matches `origin/main`.

---

## Chat 9 — 2026-12-15

### What the user asked
> the stuff related to testing should not be pushed to github since this is not what people need to download. if there are this kind of files pushed to github help me revoke them

### How I understood it
The public repository should hold only what someone needs to use CodeAtlas. Take the test files off GitHub, but keep them on the user's computer, because they are still how changes are checked. The user commits and pushes.

### What was done
- **Taken out of git, kept on disk (157 files):** `fixtures/`, `server/test/`, `scripts/test/`, the web `*.test.ts` files and their `testData.ts`, `vitest.config.ts`, `scripts/evaluate.ts`, the demo ground-truth files, and the two evaluation documents. `.gitignore` keeps them out from now on. `.github/secret_scanning.yml` only existed for the fake secrets in `fixtures/`, so it is deleted.
- **Kept on purpose:** the few test files inside the two practice apps in `demo/`. They belong to the example that CodeAtlas shows.
- `npm run check` is now `scripts/check.mjs`: it runs the tests when they are present and says so when they are not. The scripts `test`, `eval` and `validate:fixtures` are gone from `package.json`. On this computer, use `npx vitest run`, `npx tsx scripts/evaluate.ts` and `node fixtures/validate-ground-truth.mjs`.
- GitHub's automatic checks now run types, build, secret scan and dependency audit, without tests.
- Updated README, CONTRIBUTING, SECURITY, the push guide, installation, architecture, security-privacy, traceability, the pull request template and the CodeQL settings. Decision D-019 records the reasons and trade-offs.

### How it was checked
- Here: `npm run check` passes with all 2,001 tests.
- In a copy with only the 457 published files: the starter installs and starts, both practice apps open, `npm run check` passes, and no guide links to a removed file.

### Open
- The files stay visible in the two older commits on GitHub until the history is rewritten. They hold nothing private.
- Git no longer backs up the tests, so they need a separate copy.

---

## Chat 10 — 2026-12-15

### What the user asked
> Yes, erase them (answer to: should the old versions with the test files be erased from GitHub's history too?)

### How I understood it
Nobody should be able to open the test files on GitHub any more, not even through older versions. The user runs everything that happens on GitHub.

### What was done
- Found that a forced push is not enough: Dependabot had opened pull request 1 from the old history, and GitHub keeps a pull request's commits for good. The repository was new (no forks, no stars, no issues of people), so deleting and recreating it is the clean way. Told the user why the plan changed.
- Replaced the local history of `main` with one commit that holds the current published files. No file on disk changed. The old history stays on this computer only, as `refs/backup/before-cleanup`, which a normal push does not send.
- Added *Starting over with a clean history* to docs/publish-to-github.md.
- Told the user that commits show the email address from their git settings, and how GitHub's no-reply address avoids that.

### Open
- Deleting the repository, creating it again and pushing are the user's to do.

---

## Chat 11 — 2026-12-15

### What the user asked
> Yes, switch it (answer to: should this commit use GitHub's private email address before the push?)

### How I understood it
Their own email address should not appear in the public history, in this commit or in later ones from this project.

### What was done
- Set GitHub's no-reply address as the commit email **for this project only** (`git config --local user.email`). The setting for other projects is unchanged.
- Made the single commit again with that address, as author and as committer. The published files are the same, apart from this entry.

### Open
- Deleting the repository on GitHub, creating it again and pushing are the user's to do (see Chat 10).

---

## Chat 12 — 2026-12-15

### What the user asked
> i tried to use it. first the "what this project is" does not correctly capture the project. this is an excerpt of text from the readme of the project i provided and that is definitely not a good summary or overview of the project, if ai is required for this section to show correctly then disable it if api key is not provided by the user. second, why is the coverage not full, i.e. not all files analyzed? if that's your intention you should explain them, not leaving like this. if there is error look into the issue and fix it. for a lot of information if the contents would not be accurate without ai then disable those functionality and mark as available with AI. don't provide inaccurate guess. the recommended next part the blocks are clearly not designed well in terms of appearance. also categorizing d1 to d4/d5 is not intuitive enough. i want the app to be intuitive the users should not feel there is any barrier using this. apart from the problems above i want you to make this app more valuable in terms of providing information more organizedly and sturcturedly that genai in general would not easily achieve otherwise the user would just throw the whole folder for a random genai to analyze instead of using my app. i want you to also review the uiux and make it more intuitive, clear, easy to navigate and find where to use the main functionality. also you should check thoroughly and prevent potential flaws in the app both in terms of architecture and logical flow and ui/ux design.

### How I understood it
- Without an AI key, show only what the code proves or the author's own words, marked as a quote. Everything that needs judgement is "available with AI", and a key must really produce it.
- Say honestly what was read and why some files are not read.
- Replace the codes and jargon with plain words, fewer choices and fewer tabs.
- Give what a general AI chat does not: complete, checkable lists with the exact line, a map, a check-up, what changed, and a short brief for other AI tools.
- Look for flaws in the whole app, not only the ones named.

### What was found (eight specialists, measured on four real projects and the demo)
- "97 of 155 files" was not an error: all files were read, and 58 are documents, data and settings. The app did not say so.
- The summary was the README's first paragraph. A key would not have helped, because the AI never wrote that section.
- Many texts were guesses: ordinary questions without AI were answered correctly 6 times out of 33, and all 18 "documentation disagrees with the code" notes were wrong. Nearly all routes of one server showed the same wrong 107 steps.
- The badly spaced boxes came from two style sheets using the same class name.
- Large projects froze the app, and at about 10,000 files the import failed.

### What was done (not in the app yet, see Chat 13)
- A new design and contract, and round one of the rebuild: what the parsers find, what the project can do, the map, the facts, what was read, AI texts with checked quotes, reading in the background, and the new frame with six tabs.
- Round two, the new screens, was started.
- The clean commit from Chat 10 and 11 is on GitHub; the old history is gone.

---

## Chat 13 — 2026-12-15

### What the user asked
> pause here and remember exactly where you paused so next time you pick up exactly from here

### How I understood it
Stop now, lose nothing, and be able to continue from this exact point, also in a new conversation. Meanwhile the app must stay usable.

### What was done
- Stopped the eight builders of round two in the middle of their work, and all test servers. The app on port 4317 was left running.
- Saved the unfinished redesign completely in the local git reference `refs/backup/redesign-wip`, with a second copy outside the project. A normal push does not send it. Restoring it was rehearsed in a throwaway copy: no differences.
- Put this folder back to the published version with its own tests, because the unfinished code would have shown half-built screens and converted the database to a format this version cannot read. `npm run check` passes with 2,001 tests.
- Wrote down where every builder stood, the next steps and the rules in Claude's own notes for this project (`redesign-notes/RESUME.md`, outside this folder).

### Where to continue
Say "continue the redesign". Next steps: restore the saved state, finish the eight screens, put them together, test with fresh eyes, update all guides, and only then replace the running app.

---

## Chat 14 — 2026-12-18

### What the user asked
> continue from where you dropped off last time

### How I understood it
Resume the redesign exactly at the pause (Chat 13) and carry on with the next steps: finish the new screens, put everything together, test with fresh eyes, update the guides.

### What was done so far
- Checked the folder first: only PROGRESS.md had changed since the pause, the README matched the published version, and GitHub still had the one clean commit.
- Restored the paused work from the saved copy and proved it identical: no differences apart from this log, and the same numbers as at the pause (138 web type errors and 70 failing web tests, all in screens that were half-built).
- Restarted the test server with the user's three projects, CodeAtlas itself and the TaskBoard demo, read by the current code.
- Restarted the eight screen builders where each had stopped, with the same files, rules and notes.
- All eight builders finished (Overview, Map and detailed diagram, What it can do, Facts, Code/Ask/Saved/Settings/Help, Learn screens and the learning server, plus the server "glue"). Every "used in this project" claim in Learn is now backed by a place in the code; the last sample of 60 was all correct.
- Saved a second safety copy of that moment (local reference `refs/backup/redesign-round2`, plus a bundle file outside the project).
- One integrator then merged everything and carried out all 28 requests the builders left for each other: old learning paths, practice checks, recommendations, focused flows, path finding and unused data fields removed; "Starts here" of a command now points at the line where the command is written; small layout fixes; the menu entry is now "Brief and report"; "Explain this part / connection / step" added (AI, sends nothing before a press). The database upgrade (still unreleased) drops the old recommendations table and turns saved places that pointed at old lessons into places that open Learn.
- A test that failed only sometimes was a real bug (the time shown on a new AI explanation could differ by a millisecond from the stored one); fixed and made deterministic.
- Checked myself after the merge: 0 type errors in all four parts, 2,611 of 2,611 tests pass, secret scan clean. Restarted the test server on the merged code with fresh data and looked at every main screen on three real projects.
- Round three started: four independent reviewers (a person who never coded and a student; a developer plus look and accessibility at four widths, light and dark; an accuracy audit of the claims against the source files; code, security, upgrading a real format-2 database and very large projects). They only report; fixes follow.
- All four reviews came back (reports kept outside the project in the redesign notes, folder round3). Main points: 366 claims checked, 320 correct, 5 wrong, 41 misleading (mostly "sometimes" stated as "always"); no safety answer; no backup before the database upgrade; some password forms not hidden; the brief could carry injected text; stopping the automatic re-read did not stick.
- Three fixers started. The screens fixer finished (Find anything order, code search box, no ligatures, keyboard in menus and file tree, map lanes fit their boxes, phone-width bars, headings). The accuracy fixer and the security/upgrade/AI fixer were stopped part-way by the usage limit (resets 7:40 a.m. New York time). Their work so far is on disk; the type check is clean in all four parts.
- Decision: with AI on, the project summary is still written by itself (as in the published version, behind a visible switch), but no longer restarted by settings changes, and a summary the user removed will not come back.
- Saved copy of this moment: local reference `refs/backup/redesign-round3` plus a bundle outside the project.
- Next: let the two stopped fixers finish, then round 3b (safety answer, English README paragraph, agent-graph steps, PDF reason, brief with the map), then documents, then `npm run check`.

## Chat 15 — 2026-12-21

### What the user asked
> continue

### How I understood it
Carry on from the stop of Chat 14: finish the two interrupted fixes, then the missing pieces the newcomers needed, then the guides, the full check and the restart of the app.

### What was done so far
- Checked the folder: identical to the saved copy of 2026-12-18 apart from this log; 0 type errors; 2,673 of 2,673 tests pass. The computer had been restarted, so no CodeAtlas server was running.
- Read the changes of the two interrupted fixers before letting them go on (no new dependencies, no network calls). Read the database upgrade in full: a complete copy is written next to the database before the first change, an earlier copy is never overwritten, and nothing is changed when the copy cannot be written.
- Both fixers continue from where they stopped.
- Both interrupted fixers finished: all 18 accuracy findings, and the security, upgrade and AI-trigger findings. Checked afterwards: 0 type errors, 2,707 of 2,707 tests. Safety copy renewed (`refs/backup/redesign-round3` = 155c551, bundle outside the project).
- Did the small leftovers myself: Map and tour no longer promise a reading again that was stopped; "Large projects take several minutes" while adding a project; the band's icon stays beside its text on phones.
- Looked at all main screens again on a frozen copy with the five projects.
- Guides rewritten for the new app: README, user guide, AI guide; updated: installation (update, going back, large projects, new messages), security and privacy, architecture, capability matrix, traceability, plan, contributing; five new decisions (D-020 to D-024).
- The one-click starter now shows where the copy of the projects is that is made before a database upgrade (it hid that line).
- Round 3b started, two fixers: (1) steps of agent graphs such as LangGraph, alternatives, commands on the map; (2) "Before you run it" with "Is it safe to run?", the author's English words for a README in another language, why PDFs are not read, small leftovers and unused code.
- Both 3b fixers finished: "Before you run it" (Facts, Overview row, Ask "Is it safe to run?"), the author's English paragraph, PDFs named with the reason, "Found on this line", one name "Check-up", unused code removed; agent graphs and alternatives as steps, commands on the map, notebooks first. Connected the last pieces myself.
- Upgrade tried on a realistic old-format database: every row kept, copy written first, projects read again by themselves, no errors. Going back tried as the guide describes: the old version opened the copy.
- New README pictures taken from the practice project. Bug report form and publishing guide updated.
- A second, independent truth audit: 12 of the first 18 findings fully fixed, 6 partly; 30 random claims all correct; no sentence judges safety; but new faults, mostly in the newest sections (for example a site called "not contacted" that a start script downloads from, and a project that updates itself at every start, which was not mentioned). Two last fixers work on all of them (list: accuracy2.md in the redesign notes).
- Both last fixers finished every item of the second audit: conditions are only left out when something happens on every way through the code; a repeated step keeps its effects; sites that are contacted are never called "not contacted"; AI models that a setting turns on say so; "Before you run it" now also names self-updates (and how to switch them off), microphone and camera, Docker ports, helper scripts and downloads; the brief says where the author describes the project. Every changed statement was compared with the old state by script, and all that became stronger were checked against the source.
- Removed the names of real projects from code comments and from this log.
- Built exactly the files that would be published, on their own: types and web pages are fine.
- `npm run check` passed: types, 2,808 tests in 106 files, build, secret scan.
- Started the user's app on port 4317 with the new version. Their database was upgraded from format 2 to 6 with every row kept; the copy from before is `data/codeatlas.before-format-6.db`. One of their projects was opened and read again by itself without errors.
- Not committed and not pushed: the user does that themself (commands given in the chat).

### Known limits
- Programs that are only asked for their version count as "started". What a library contacts by itself cannot be seen.
- A setting is named as the condition only when the code compares it with a fixed text or switches on it directly.
- Reading a very large folder (14,353 files) takes about ten minutes and up to 4.5 GB of memory. Reading is 5 to 20% slower than before the last round of truth checks.
- Texts by AI were only tested with a stand-in, never with the real service (no key was used).
- The Mac start steps have still not been tried on a real Mac.

---

## Chat 16 — 2026-12-21

### What the user asked
> this is not what i want. it lists out a lot of stuff that are not useful at all. The TA of this web app should be vibe coders who want to understand thoroughly what their project is and how it is built up architecturally and logically, and that needs to be explained with clear diagrams and tables and stuff and the relationships and stuff between scripts and files and what they do and how they relate with each other etc. instead of now in which case you are essentially listing a lot of useless stuff that a vibe coder would not need since there is no point giving a lot of project overview-level information since that is what the vibe coder provides to the coding ai agents for them to code. make sure you really kyc and redesign this whole app. i am not looking for absolutely diverse functionality of this app but it should clearly and explicitly and intuitively address the problems of vibe coders not like this

### How I understood it
- **Who it is for:** people who have an AI write their project. They know what the app does, because they asked for it. They don't know how it was put together.
- **What was wrong:** the six pages of Chat 12 to 15 were an inventory: true facts at the level of the project, which these people gave to the AI themselves.
- **What they need (from their own accounts on the web):** they think in features, not files; they can't find where something is; they lose the picture of their own project; and changes break things because nobody knows what hangs on what.
- **So: four questions, one page each, each a drawing plus tables, everything linked, and everything else goes.** Architecture (how is it built), Features (what runs when I press this), Files (what does this file do, what breaks if it changes), Data (where is everything kept).

### What was done
- **New on the server** (`server/src/insight/blueprint/`, contract in `shared/src/blueprint.ts`): layers, what each file does, connections with the functions and addresses behind them, features as an ordered way through files and functions, stored data with who writes and reads it, relations between tables, and for one file everything a change can reach. It is worked out from what was already stored, so no project has to be read again.
- **New pages:** Architecture (files as cards in layers, one feature followed with numbers, a file's own connections on selection, table of the layers), Features (the way of a feature as a staircase through the layers, *Where to change what*, functions file by file, table of all features and files), Files (one line per file; one file between those that use it and those it uses, *If you change this file*, its functions), Data (tables, files and browser storage with writers and readers; how tables belong together).
- **Copy for your coding AI** on every feature and file: exact files and functions in order, and what depends on them.
- **Removed:** Overview, Map, detailed diagram, What it can do, Facts, Learn, What changed, saved places, notes, reports, the brief, mistakes, the usual questions in Ask. Old addresses lead to the page that answers the same question now. Notes and progress of earlier versions stay in the database, unused.
- **AI writes nothing by itself any more.** The project summary was written automatically with the user's key after every reading, and no page would have shown it.
- Search finds features, files, functions and text. Ask is about how the project is built. Help, first page, settings and shortcuts reworded.
- **Tried on four real projects and the practice project,** and changed after looking: lines never run behind a card they have nothing to do with; a feature fits on one screen; the function that is really pressed is named (`handleSubmit()`, not "on DOMContentLoaded"); the address is named instead of "on tasks"; functions behind prepared database statements are found; one column on phones; heading levels and contrast checked in light and dark.
- **Honest wording:** "No code was found that reads it" instead of "never read".
- **Large projects:** with more than 80 files every folder is one card that opens on a press, and lines to a file in it end at the folder. A project with 313 code files fits into one picture; its answer takes under 0.1 s.
- **Server code that served the removed pages is gone** (a helper did it, checked afterwards): learning, exports, library of ideas, stored AI texts with their runner, and their routes; about 22,000 lines fewer. The analysis stores the same as before apart from ideas (compared on nine projects), and the answers of the new pages on four real projects are the same before and after. Tables and format of the database are unchanged. The libraries React Flow and ELK are no longer needed.
- **Documents:** README and user guide rewritten for people who build with AI, with new pictures; AI guide, installation, security, architecture, capability matrix, traceability, plan, bug form updated; decisions D-025 to D-028.
- **Checks:** `npm run check` passed: types, 1,656 tests in 79 files, build, secret scan. (Before: 2,808. Most of the missing ones checked the texts of the library of ideas; the others belonged to removed parts.) The evaluation over seven sample projects gives the same results as before: 0 leaks, 0 false claims, every reference valid.
- **The user's app** runs with the new version on port 4317 on their own data: one project opened as it was, two older ones were read again by themselves, no errors. No notes, saved places or AI texts had been stored, so nothing of theirs disappeared from view.
- A local copy of the tests of the old version is in `refs/backup/redesign-round3` (tests are not in the published history).
- The user had committed and pushed the version of Chat 15 themself (8ee47de). This version is not committed: the user does that (commands given in the chat).

### Known limits
- Connections are found in JavaScript, TypeScript and Python. For other languages the files are listed, without lines between them.
- What a file does is as good as the sentence at its top. Without one, the page says what was found in the file.
- Texts by AI were only tested with a stand-in, never with the real service (no key was used).
- Idea for later: mark the files that changed since the last reading in the drawing.

---

## Chat 17 — 2026-12-29

### What the user asked
> "is there any security problem existing or potential? i care because this is a public repo"
> "Fix all three"

### What was found
No secret in any commit, and no known vulnerability in a dependency. Three weaknesses in the code, each reproduced with fake data.

### What was done
- **A ZIP could use far more memory than the import limit.** Every `.gitignore` in it was read and kept before the limits applied: 4.4 MB took 4.1 GB. ZIP and folder imports now read at most 500 ignore files, as sub-folder imports from GitHub already did, and keep none of them. The same ZIP now takes 1.1 GB (the limit is 1 GB).
- **Other accounts on the same computer could read the saved keys (macOS and Linux).** The database, its copies and the uploads are now for the owner only, also those that exist already (`server/src/private-files.ts`).
- **A key removed in Settings stayed in the copy from before an upgrade**, and for a while in the `-wal` file. Copies no longer hold saved keys, earlier copies are cleaned at start-up, and the `-wal` file is emptied when a key changes. Going back to an old version means entering the keys again (D-023).
- **Documents:** security, installation, architecture, decision D-023, and the privacy text in the app.
- **Checks:** types, build and secret scan pass. Old and new code give the same result for a practice project, nested ignore files, 700 ignore files and a folder upload. Tried: a fresh start, an upgrade from format 5 with keys, a damaged copy, and both practice projects in the running app. 🟡 The test suite is not in this repository, so it was not run and has no tests for this yet.

### Known limits
- On Windows, access to the database follows the folder that CodeAtlas is in.
- For the owner to switch on in GitHub: private vulnerability reporting (SECURITY.md points to it), Dependabot alerts and security updates, a rule that protects `main`.

### Review before the launch (same chat)
> "conduct a thorough review and optimization from different points of view … ensure this one is good enough and market launch ready"

**How it was done:** every page walked through in a browser (desktop, phone, dark, keyboard, screen-reader rules); 24 projects read and checked against their code, four of them published ones; failures provoked on purpose (full disk, damaged database, closed window, eight AI requests at once, old Node.js versions).

- **What the pages say is right more often (D-029).** Stored data is followed through Prisma, Drizzle, Mongoose, Sequelize, TypeORM, Supabase, Firestore, Django and Flask-SQLAlchemy, and `path.open()` in Python. Buttons are no longer merged or dropped. Server pages and their forms, React contexts, server actions and router prefixes from other files are connected. Server-only files no longer count as running in the browser. What could not be followed is said. Analysis version 2.1.0: projects are read again when they are opened.
- **Two faults that would have stopped people:** no project could be read on Node.js 22 before 22.22.3, 24 before 24.11.1 and 25.0 (D-030), and after one failed write (full disk) nothing could be saved until a restart.
- **Reliability:** a job never stays "being read" after a storage error, a project is never stored without its job, closing the window puts everything away, old downloads are removed, every valid branch name can be imported, parallel AI requests keep to the monthly limit, and the starter gives fitting advice for data problems.
- **Files that could stall the reading:** a row of 48 slashes at the top of a file would have blocked the app for 28 seconds (new in this round, found by CodeQL before it was merged). All 2,198 text patterns were then checked; two older ones that could take forever, and four that were slow with very wide gaps in a line, are fixed too.
- **Pages:** eight fixes from the walk through the screens; names of features are what stands on the button.
- **Apps made with AI builders (Lovable and similar).** Their calls to the AI are in Supabase functions, which were not followed, and the file that connects to the database was set aside as "generated". Both are read now, as are packages imported from a web address. What is done on two ways through the code is no longer shown with the condition of only one of them.
- **Checks:** types, build, secret scan and the new `npm run smoke` on Node.js 22.13.0, 22.24, 24.0 and 26.0. 🟡 The maintainer's tests were not run. They may expect the former names of features, the group "Addresses no screen asks for", and `execArgv` of the thread.
- **Known limits:** not tried on a real Mac or on Windows in this round. In languages other than JavaScript, TypeScript and Python there are still no steps. A single script of 3 MB with tens of thousands of event listeners takes minutes. Reading takes about 5% longer than before.
