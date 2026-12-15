# Requirements traceability matrix

Maps BRD functional requirements (FR) and acceptance criteria (AC) to implementation, tests and verified evidence.

**Status:**
- ✅ implemented and verified (tests and/or browser/API verification)
- 🟡 implemented, partially verified or with known limitations
- ⏳ not implemented (deferred)

Server paths are relative to `server/src/`; web paths to `web/src/`. The test files and the evaluation named here are kept by the maintainer and are not part of the public repository (decision D-019).

## Functional requirements

| ID | Requirement (short) | Pri | Status | Implementation | Tests / verification |
|---|---|---|---|---|---|
| FR-01 | Project workspace: library, create/reopen/rename/archive/delete with derived data, isolation, active revision visible, real demo | P0 | ✅ | `routes/projects.ts`, `db/projects.ts`, `services/deletion.ts`, `jobs/demos.ts`, `pages/LibraryPage.tsx`, `layout/ProjectLayout.tsx` | `api.test.ts`, `db.test.ts`, `e2e-demo.test.ts`; browser: library → demo → resume |
| FR-02 | Import: public GitHub + ref, ZIP, folder; read-only; validation; ignore rules; secret exclusion; monorepos; cancel/retry; recovery messages | P0 | ✅ | `import/*`, `analysis/inventory*`, `jobs/*`, `pages/ImportPage.tsx` | `ingest.test.ts` (116), `inventory.test.ts`, `jobs.test.ts`; live GitHub check (octocat/Hello-World) by the ingest agent |
| FR-02 | Private GitHub import (authenticated, minimal permissions, explicit repository selection), convenient local folder refresh, branch/snapshot comparison | P1 | ✅ | Read-only token (Settings → GitHub access or `CODEATLAS_GITHUB_TOKEN`), `GET /api/github/status`, repository picker (`GET /api/github/repos`), private zipball download; any github.com link incl. `/tree/<ref>/<folder>` sub-folder scoping; Chrome/Edge granted-folder picker with one-click re-read on refresh (`folderAccess.ts`); revision comparison (Changes) | `github-access.test.ts` (56), `folderAccess.test.ts` (23), `githubUrl.test.ts` (82); live: octocat/Hello-World and `expressjs/express/tree/master/examples/route-separation` imported + refreshed through the UI |
| FR-03 | Inventory & coverage ledger: every eligible file mapped/auxiliary/unresolved; entry points mapped or reasoned; contradictions; focused reanalysis | P0 | ✅ | `analysis/build/coverage.ts`, `contradictions.ts`, `query/coverage.ts`, `pages/CoveragePage.tsx` | `build.test.ts`; evaluation: 0 unclassified files and 0 unaccounted entry points on all 7 fixtures |
| FR-04 | Analysis quality contract: deterministic facts, evidence statuses, provenance, reference validation | P0 | ✅ | `analysis/build/validate.ts`; evidence on every node/edge/flow/step/technology/instance | Evaluation: 100% of citations valid on all fixtures, 0 dangling edges |
| FR-05 | Layered navigable architecture A0–A4, typed nodes/edges, externals as black boxes, cross-cutting | P0 | ✅ | `analysis/build/*`, `query/architecture.ts` | `build.test.ts`; evaluation (critical components 100%) |
| FR-06 | Graph interactions: pan/zoom/fit/minimap, select, expand, breadcrumbs, search, filters, path, focus/impact, stable ids, keyboard, table equivalent | P0 | ✅ | `features/graph/*`, `pages/ExplorerPage.tsx` | `model.test.ts`, `layout.test.ts`; browser |
| FR-06 | Notes, aliases, pin/focus, saved views, corrections | P1 | ✅ | Notes, bookmarks (saved views via URL), feedback, focus modes, **user aliases** (`/api/projects/:id/aliases`, `features/graph/aliases.tsx`; shown as user annotations, never changing generated facts) | `aliases.test.ts`; API check |
| FR-07 | Lenses: system, flow, data, dependency, knowledge (P0); deployment (config at P0); schema, state, change (P1) | P0/P1 | ✅ / 🟡 | `query/lens.ts`, `features/graph/LensPanel.tsx`; change lens = Changes page | `query.test.ts`; state lens is limited to decision structures |
| FR-08 | Component/edge inspector: 10 sections, unavailable when no evidence | P0 | ✅ | `explain/inspector.ts`, `features/graph/Inspector.tsx` | `explain.test.ts`; browser |
| FR-09 | Flow explorer: discovery from routes/UI/CLI/jobs/consumers/notebooks; branching; errors; async; stepper; source jump; gaps; focused flows | P0 | ✅ | `analysis/flows/*`, `query/focus.ts`, `features/flow/*` | `flows.test.ts`; evaluation flow recall; browser |
| FR-09 | Compare flows, normal vs error comparison, input/output evolution | P1 | ✅ / 🟡 | **Compare** mode in the Flow lab: two flows, or a flow vs its error scenario, aligned by component with only-in-A/B labels, stores, externals and a summary. Input/output shape evolution with sample values ⏳ | flow model tests |
| FR-10 | Independent depth D0–D5; variants; per-term expansion; prerequisite recursion with loop guard | P0 | ✅ | `explain/*`, `knowledge/concepts/*`, `features/concept/ConceptDrawer.tsx` | `explain.test.ts`, concept shape tests; browser (D0 vs D4) |
| FR-11 | Technology & concept library: declared vs used, evidence-backed instances, concept graph, references, checks | P0 | ✅ | `knowledge/*`, `analysis/build/technologies.ts`, `pages/KnowledgePage.tsx` | `knowledge.test.ts` (full library validation), `concepts-*.test.ts`; evaluation |
| FR-11 | Cross-project reuse of general concept mastery | P1 | 🟡 | General concept mastery is stored without a project (shared across projects); no dedicated cross-project review UI | `learning.test.ts` |
| FR-12 | Learner profile: onboarding (skippable), global/domain/project/concept depth precedence, familiarity, reset | P0 | ✅ | `routes/learning.ts` (profile), `explain/depth.ts`, `features/project/ProfileForm.tsx` | `explain.test.ts` (precedence), `api.test.ts` |
| FR-12 | Multilingual explanations (English + Traditional Chinese) | P1 | ⏳ | Language preference stored; offline content is English only; AI mode can answer in zh-Hant | — |
| FR-13 | Guided learning paths for each goal, project-specific, skip/reorder/resume | P0/P1 | ✅ | `learning/paths.ts`, `pages/LearnPage.tsx` | `learning.test.ts`; browser |
| FR-14 | Practice checks (6 kinds), feedback, mastery states, no mastery from opening | P0 (basic) | ✅ | `learning/checks.ts`, `grading.ts`, `mastery.ts`, `features/learn/CheckRunner.tsx` | `learning.test.ts` |
| FR-14 | Spaced review, personal knowledge gaps, cross-project review | P1 | ✅ / 🟡 | **Spaced review** (1→3→7→14→30→60 days; a miss resets), `dueForReview`, a Review tab with snooze/turn-off, needs-review flags after refresh. General concept mastery is shared across projects; no dedicated cross-project review screen | `review-schedule.test.ts`, learning tests |
| FR-15 | Code explorer: tree, highlighting, search, exact ranges, reverse links, callers/callees, explain selection | P0 | ✅ | `features/code/*`, `query/annotations.ts`, `query/graph.ts` | `codeModel.test.ts`; browser |
| FR-15 | Diffs across revisions, notes anchored to symbols | P1 | ✅ | Changes page file diff, notes with targets | browser |
| FR-16 | Ask: scoped, evidence-labelled, admits unknown, ignores repo instructions | P0 | ✅ (offline) / 🟡 (AI) | `explain/qa.ts` (incl. whole-project questions such as "What does this app do?"), `ai/*`, `features/ask/AskDrawer.tsx` | `qa.test.ts`, `ai.test.ts` (fake transport). The AI path has not been run against the live API (no credentials). |
| FR-16 | Persistent scoped conversations, history | P1 | ✅ | `routes/learning.ts`/workspace conversations, `AskDrawer` history | `api.test.ts` |
| FR-17 | Refresh creates a new revision; stale labels; no mixed-revision evidence | P0 | ✅ | `jobs/analyze.ts`, revisions routes | `e2e-demo.test.ts`; browser (v1 → v2) |
| FR-17 | Revision diff, impact, review flags, renames | P1 | ✅ | `query/diff.ts`, `learning/mastery.ts`, `pages/ChangesPage.tsx` | `query.test.ts`, `learning.test.ts`; browser |
| FR-18 | Bookmarks, resume, notes, Markdown export with revision and limitations | P0 | ✅ | `routes/workspace.ts`, `export/*`, `pages/WorkspacePage.tsx`, `ExportDialog.tsx` | `export.test.ts`, `api.test.ts` |
| FR-18 | Graph export (Mermaid ✅, **SVG/PNG ✅**), structured JSON export ✅, sharing ⏳ (public sharing is P2) | P1 | ✅ / 🟡 | `export/mermaid.ts`, `features/graph/ExportMapMenu.tsx` (vector SVG built from layout positions, PNG via canvas) | `export.test.ts`, SVG builder tests |

## Cross-cutting sections

| Section | Status | Notes |
|---|---|---|
| §11 UI/UX: screens, layout, states, themes, responsive | ✅ / 🟡 | All 10 primary screens. Light/dark themes. Responsive layouts. Review fixes for contrast and mobile are listed in PROGRESS.md. |
| §11.3 / WCAG 2.2 AA | 🟡 | Keyboard paths, text equivalents, labels and reduced motion are implemented. No formal accessibility audit was performed. |
| §13 Fidelity (complete ≠ omniscient, rubric, consistency) | ✅ | Coverage ledger, validation, evidence labels |
| §15 Language support & targets | 🟡 | Capability matrix published. Timing measured only on small sample projects. |
| §16 Reliability & resources | ✅ | Job lifecycle, cancel/retry, restart recovery, limits, caches, spend cap |
| §17 Security & privacy | ✅ (local) | See security-privacy.md; no hosted/multi-user mode |
| §18 Business metrics | 🟡 | Privacy-preserving telemetry events only. No user study (requires real users). |

## Acceptance criteria

| AC | Release test | Status | Evidence |
|---|---|---|---|
| AC-01 | Import real repo and demo | ✅ | `e2e-demo.test.ts`; live GitHub imports (repository, sub-folder link, refresh) in the browser; demos |
| AC-02 | Whole-system map, no fabricated components, valid evidence | ✅ | Evaluation: critical components 100%, false claims 0, citations 100% valid |
| AC-03 | Deep navigation with reverse links and context-preserving back | ✅ | Browser: overview → component → file → symbol; code → node/flow links; overlays keep the view |
| AC-04 | Interactive graph incl. accessible equivalent | ✅ | Explorer tests + browser |
| AC-05 | Flow playback per core fixture with branches, error/async, source jump | ✅ | Evaluation flows; browser |
| AC-06 | Adaptive depth novice vs advanced, override & reset | ✅ | Concept and explain tests; browser |
| AC-07 | Technology fidelity: declared-only vs used | ✅ | Evaluation: declared-only 100% detected |
| AC-08 | Code-grounded Q&A, unknown acknowledged, malicious instruction ignored | ✅ (offline) | `qa.test.ts`; review findings fixed (see PROGRESS.md) |
| AC-09 | Learning continuity; opening ≠ mastery | ✅ | `learning.test.ts`; browser |
| AC-10 | Refresh: new revision, stale labelled, no mixed evidence; P1 diff | ✅ | `e2e-demo.test.ts`; browser |
| AC-11 | Security: secrets, malicious archives/URLs/content, isolation, unsafe rendering | ✅ | `ingest`, `inventory`, `api`, `security.review` tests; adversarial fixture (0 leaks) |
| AC-12 | Resilience: provider outage, malformed outputs, cancel, retry, unsupported files, partial | ✅ | `ai.test.ts`, `jobs.test.ts`, partial states in the UI |
| AC-13 | Reproducibility: documented setup, demo, tests, config, no secrets | ✅ | README (written for non-technical readers), one-step starter (`start-codeatlas.bat`, `scripts/launch.mjs`), installation.md, `.env.example` |
| AC-14 | Evidence and quality report | ✅ | Evaluation over sample projects, kept by the maintainer (D-019) |
| AC-15 | Commercial-quality usability with varied users | ⏳ | Requires a real user study (BRD §18) |
