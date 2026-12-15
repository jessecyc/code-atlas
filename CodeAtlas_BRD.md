# CodeAtlas — Business Requirements Document

**Product:** Interactive, adaptive codebase understanding and learning workspace  
**Version:** 1.0 | Product and engineering handoff | December 14, 2026  
**Working name:** CodeAtlas (placeholder; trademark and domain availability not checked)  
**Audience:** Product designers, software engineers, AI coding agents, QA engineers and future product owners  
**Status:** Proposed requirements, not a claim of implemented functionality or validated market demand

---

## 0. Instructions to the implementing coding agent

Treat this document as the product contract. Build a genuinely usable application, not a static visualization, a collection of generated Markdown pages, a generic chatbot, or a marketing landing page. The central experience must be an interactive, evidence-linked architecture explorer combined with an adaptive learning system that helps a person understand **their actual project**.

The requirements specify outcomes, user interactions, quality and safety expectations, not mandatory implementation libraries. Choose the architecture, languages, database, graph renderer, parsing/indexing approach, AI provider, and deployment model appropriate to the environment. Explain significant trade-offs in a short decision record. Do not introduce frameworks merely for resume keywords. Inspect the existing repository and environment before making choices; preserve existing user work. Ask for clarification only for a genuinely blocking product decision; otherwise make reversible assumptions and document them.

Prioritize a complete vertical slice: import real code → analyze → interactive overview → drill into a component → step through a workflow → jump into exact code → learn a relevant concept → demonstrate understanding → return after an update. Then expand coverage, quality and scale. A feature is not complete simply because its UI is rendered or a model produces plausible text. Implement, test and verify it. Use fixtures only as explicitly labeled demo/test data. Do not fabricate coverage, runtime traces, benchmark results, learning outcomes or deployment claims.

**Priority notation:** P0 = indispensable core release; P1 = commercial-quality v1, after the core works; P2 = later opportunities, not required for this build. P0 + P1 constitute the intended product experience. When implementation resources are constrained, deliver an honest P0 first and keep a visible P1 backlog. Numerical thresholds below are proposed release targets to validate, not established performance. Billing/subscription functionality is explicitly out of scope.

## 1. Executive summary and product vision

AI coding agents have dramatically reduced the effort required to create software. They have not automatically transferred the understanding of the resulting system to its owner. A person may have a running application yet be unable to explain its architecture, identify where a user action is handled, understand why a particular technology is present, diagnose failures, or safely request a change.

CodeAtlas turns an existing project into an interactive learning environment. It converts code, configuration, tests and relevant documentation into a navigable representation of the application's structure, behavior, technical concepts and dependencies. Users can start at the business purpose, zoom into a service, inspect how it interacts with other services, follow a request or data pipeline, read individual functions, and continue into the foundational concepts needed to understand them. They can move in the opposite direction as well: from a line of unfamiliar code to its role in the whole system.

**Product promise:** Build with AI. Understand what you built. Own what happens next.

**North-star experience:** A user who did not write most of a repository can, with increasing independence, explain how it works, locate relevant implementation, predict the consequences of a change, and demonstrate that understanding without depending on an AI-generated script.

**Value beyond documentation:** A static document describes a system. CodeAtlas makes its structure and behavior explorable, makes the relevant knowledge learnable at a personalized depth, and keeps that understanding connected to the project's changing code.

## 2. Business objectives and product boundaries

### 2.1 Objectives

- Reduce time from obtaining an unfamiliar codebase to building a usable mental model of its architecture.
- Enable non-engineers, students and experienced developers to understand the same project at different depths without maintaining separate repositories or documentation.
- Reveal how features actually work end to end, including data transformations, state, dependencies, failure paths and infrastructure boundaries when supported by evidence.
- Explain what technologies are used, why they may be appropriate, how they operate in this specific project, and what alternatives and trade-offs exist.
- Help users independently debug, maintain, communicate and extend AI-generated software; help them prepare to discuss portfolio projects credibly.
- Deliver recurring value as code evolves, creating a credible reason to return and potentially pay for the product later.
- Build trust through source-level evidence, transparent gaps, privacy controls and honest learning assessments.

### 2.2 Non-goals

- Not a code-generation IDE, autonomous code editor, deployment platform, vulnerability scanner or full observability replacement.
- Not a generic programming course or a memorization-based interview-answer generator.
- Not a guarantee that static inspection identifies every possible runtime execution path or every original design intention.
- Not a promise to support every programming language, build system or binary format at launch.
- No billing, payment collection, plan purchasing, subscription enforcement, public marketplace or mandatory social features in this release.
- No execution of imported code, installation of its dependencies, invocation of its tools, or modification of its files by default. A separately consented runtime mode is a future capability (P2).
- No automatic public exposure of private repositories or source-derived learning materials.

## 3. Target customers and jobs to be done

| Segment | Typical starting point | Job to be done | Success outcome |
|---|---|---|---|
| Nontechnical AI builder | Can prompt an agent, knows little about programming | Understand what the app consists of and what happens when someone uses it | Explain the main components and follow a feature without getting lost in code |
| Student / portfolio builder | Knows fundamentals, has several AI-built repos | Learn frameworks and implementation details; defend project decisions | Walk through real code and experiments, explain trade-offs, answer follow-ups independently |
| Developer learning a new stack | Experienced in one area, unfamiliar with another | Skip basic material and understand unfamiliar dependencies and patterns | Locate integration points, understand relevant APIs and safe change boundaries |
| Solo founder / product builder | Owns a working product but lacks full engineering context | Understand reliability, data flow, operational dependencies and maintenance risk | Communicate clearly with engineers and identify what to investigate when features break |
| Engineer onboarding to AI-assisted code | Reads code comfortably; needs system-level context | Trace complex interactions, compare revisions, locate missing or stale documentation | Reach useful code-level understanding quickly and validate it against evidence |

Support self-described experience independently across domains (e.g. advanced statistics, beginner web development, intermediate Python, novice distributed systems). Never assume that technical ability is a single global level. Do not treat a novice as incapable of seeing advanced content or an experienced user as already knowing an unfamiliar framework.

## 4. Market context and differentiation hypothesis

Adjacent products demonstrate that repository visualization and AI-generated documentation are established categories. GitDiagram offers interactive repository diagrams; SciTools Understand offers source-based interactive graphs and dependency/code analysis; DeepWiki-related tools offer repository documentation and contextual Q&A; Swimm emphasizes code-grounded knowledge for engineering and AI-assisted workflows. These are reference points, not an exhaustive competitive audit. See references in Section 25.

The proposed differentiation is the combination of **complete, explorable architecture + feature-specific execution walkthroughs + adaptive concept mastery + evidence and change awareness**. The product should feel like a personalized interactive textbook for a living codebase, not an answer generator that happens to display a diagram.

Potential paid-value drivers (hypotheses): multiple private projects, reliable deep analysis of substantial repositories, ongoing refresh and architecture change explanations, reusable personal knowledge across projects, advanced learning paths, and team onboarding. Test these with actual users; neither feature breadth nor this BRD establishes willingness to pay. Design persistent user/project data and usage accounting so future commercialization is possible, but do not build billing or paywalls now.

## 5. Product experience: primary journey

1. User creates a workspace and imports a repository or opens a bundled demo.
2. User chooses their goal (understand the app, learn the stack, trace a feature, debug, prepare to explain the project) and optionally describes familiarity with different technical topics. Skip is always available.
3. Application shows what it will analyze, what is excluded, source/privacy boundaries, and analysis progress. It produces a usable first overview before deeper analysis finishes where feasible.
4. User lands on a project home showing the purpose, major capabilities, a navigable architecture canvas, coverage and recommended starting points.
5. User chooses a component or feature. Related nodes and edges highlight, the inspector explains their roles, and a source link jumps to the actual implementation.
6. User selects a flow (e.g. submit a query). A stepper reveals how the request moves across the system, with the relevant code, inputs, outputs, state changes, branch conditions and failure cases.
7. User encounters an unfamiliar concept (e.g. vector embeddings). They expand its explanation from intuition to mechanism to formal foundations, or open a prerequisite. They can return to the exact architecture/flow position without losing context.
8. User checks understanding through a short task, self-explanation, code-location challenge or prediction question. Progress is updated with the user's consent and actual assessment evidence.
9. User can save a bookmark, create a study plan, export notes and return later. A changed repository triggers a reviewable update, showing what changed and which knowledge may need revisiting.

**Core invariant:** Navigation among architecture, flow, code, concepts and learning must be bidirectional. No dead-end pages, no disconnected AI chat as the only way to navigate, and no requirement to read a giant autogenerated document first.

## 6. Functional requirements: ingestion and project inventory

### FR-01 — Project workspace (P0)

- Persistent project library with project name, repository/source, branch or snapshot, analysis status, last analyzed version, supported stack summary and progress.
- Create, reopen, rename, archive/delete a project. Deletion must also handle derived artifacts (Section 17). Preserve per-project notes and preferences between sessions.
- Allow multiple independent projects; enforce access isolation. Make clear which project and revision is active in every view.
- Provide a real working demo repository that can be imported/inspected without external credentials; sample scenarios must reflect the actual demo source.

### FR-02 — Repository import and refresh (P0/P1)

P0: public GitHub repository URL with branch/ref selection, and local ZIP or folder upload (according to platform support). Imported source is read-only. Validate inputs and archive boundaries. A private project can be uploaded without linking a GitHub account. P1: authenticated read-only private GitHub import with minimum required permissions and explicit repository selection; convenient local folder refresh; optional user-initiated branch/snapshot comparison. Other Git hosts, IDE sync and automatic webhooks are P2 unless implementation is straightforward and safe.

- Show source files included/excluded before or during analysis; permit configurable ignore patterns.
- Respect relevant ignore rules and safe defaults for `.env`, credentials, private keys, dependency folders, generated build output, binaries, large data, model weights, caches and version-control internals. Exclude obvious secret-bearing files; do not rely solely on file names for redaction.
- Preserve meaningful manifests, lockfiles, container/orchestration configuration, schema definitions, tests, CI, infrastructure-as-code and documentation when safe. They are often essential architecture evidence.
- Handle monorepos, multiple services, mixed languages, multiple entry points and projects with no README. Do not force a conventional web frontend/backend template onto all repos.
- Detect stale analysis, incomplete imports, permission failures, oversized inputs, unsupported files and analysis limits. Provide actionable recovery steps and resumable/cancelable analysis where feasible.

### FR-03 — Repository inventory and analysis coverage (P0)

- Inventory source roots, file types, languages, modules, packages, entry points, configured scripts, APIs, scheduled jobs, pipelines, test suites, data stores, external dependencies, deployment artifacts and key settings when detectable.
- Distinguish declared dependencies from those actually referenced; distinguish source files, test code, generated files, vendored code and examples. Distinguish runtime, build-time, test-time and development dependencies.
- Create a coverage ledger per revision: eligible files, parsed/analyzed files, excluded files with reason, unsupported syntax/files, discovered entry points, mapped components, discovered/mapped flows, unresolved references and important uncertainty. Provide counts and drillable lists, not a vague claim of complete analysis.
- For supported stacks, all eligible source files must be inventoried; each must have a logical mapping, an explicit auxiliary classification, or a documented unresolved status. All detected significant entry points must have a flow mapping or explicit reason they remain unmapped.
- Prioritize architecture-critical files rather than only the README or a few large files. Detect architectural contradictions between README, comments, configuration and code. Surface discrepancies rather than repeating aspirational claims.
- Offer progressive and focused reanalysis on a node, file or flow; reuse existing analysis when safe. A partial analysis remains useful and prominently labeled.

### FR-04 — Analysis quality contract (P0)

Derive a structured, versioned representation from repository evidence. Use deterministic facts where feasible (e.g. file structure, imports, route registration, manifests) and AI synthesis for explanations, grouping and ambiguous relationships. The implementation strategy is flexible, but a free-form diagram produced from a single model response without validation is not acceptable.

Support first-class references to file, line range (where available), symbol, configuration key, test or documentation section, revision and evidence type. Distinguish:

- **Source-confirmed:** directly supported by inspected source/configuration; does not mean observed in production.
- **Runtime-observed:** backed by a user-supplied trace/log or a future explicitly authorized observation; identify the particular observation and environment.
- **Inferred:** plausible interpretation or statically inferred path, with rationale and caveat.
- **Unknown/unresolved:** insufficient evidence, unsupported construct or missing source.

Record the provenance of important nodes, edges, flows, technology claims and explanations. Validate references against the actual snapshot. If source contradicts an explanation, prefer the source and surface the conflict. Never label inferred architecture as verified production behavior. Do not expose hidden model reasoning; give concise evidence and rationale.

## 7. Interactive architecture explorer — the central product surface

### FR-05 — Complete architecture as a layered, navigable map (P0)

Architecture must be represented as an interactive graph with typed nodes and relationships, not solely as Mermaid images, screenshots, directory trees or generated prose. Mermaid or other export formats are fine for portability, but the primary UI must support actual exploration.

The default view is a clear whole-system map. For applicable projects, show actors/users, clients, interfaces, backend services, modules, data processing, model/AI services, storage, queues/caches, external APIs, integrations, deployment/runtime boundaries, and cross-cutting systems (authentication, logging, monitoring, configuration, tests). Do not invent components absent from the project. Label external systems as black boxes if their implementation is not provided.

**Architectural hierarchy (not the same as the knowledge-depth hierarchy):**

| Level | User sees | Example |
|---|---|---|
| A0 — Context | Product purpose, users, external systems, system boundary | Analyst → financial intelligence application → SEC / model provider |
| A1 — System units | Executable apps/services, workers, databases, infrastructure | Web UI → API → agent service → database |
| A2 — Components | Logical responsibilities, subsystems and module groups | Retrieval, query planner, SQL tools, citation checker |
| A3 — Implementation units | Packages, files, classes, functions, endpoints, configuration | Retrieval module → hybrid_search function |
| A4 — Detailed logic | Relevant expressions, statements, algorithms, branching, state | Score normalization, fusion, return/error paths |

Use semantic groups and meaningful names. A project can skip levels or have additional nested levels. A component may have several legitimate parent/view relationships; do not misrepresent cross-cutting dependencies by forcing a pure tree. Preserve a graph of relationships alongside navigational containment. Files and symbols must be reachable even if not shown in the initial canvas.

### FR-06 — Graph interactions (P0)

- Pan, zoom, fit-to-view, reset, overview/minimap or equivalent navigation; select nodes and edges; hover/focus previews; expand/collapse groups; semantic drill-down with breadcrumbs and a clear return to whole-system context.
- Selecting a node highlights incoming/outgoing connections and opens an inspector without losing canvas position. Selecting an edge explains what crosses the boundary, direction, relationship type, protocol/call or data where known, source and uncertainty.
- Switch views/lenses (see FR-07). Search by component, file, symbol, technology or feature; jump to results with surrounding context. Filter by node/edge type, application layer, service, technology, evidence status or workflow.
- Trace a path between selected nodes or show their direct neighbors; if no path is known, say so. Offer focused subgraphs, upstream/downstream impact highlighting and show/hide cross-cutting edges.
- Keep labels readable; avoid an overwhelming hairball. Use clusters, progressive expansion and clear distinction between hidden/filter-excluded nodes and missing/unmapped nodes. Show counts for collapsed groups. Preserve user position, expanded groups and filters during navigation and ordinary updates.
- Stable node IDs and shareable internal links/bookmarks. Keyboard navigation and an accessible textual hierarchy/relationship table equivalent to the graph. Color must not be the sole carrier of meaning.
- P1: user notes, rename/alias logical groups without modifying code, pin/focus components, save named views and submit corrections. Distinguish user annotations from generated/source facts.

### FR-07 — Architecture lenses (P0/P1)

Different questions require different views of the same evidence-linked model, not independent contradictory diagrams.

| Lens | What it reveals | Priority |
|---|---|---|
| System / component map | Ownership, responsibilities, services and boundaries | P0 |
| Feature / request flow | Ordered calls, branches, data and state across layers | P0 |
| Data flow | Data sources, transformations, storage, outputs, sensitive boundaries where known | P0 |
| Dependency map | Imports, calls, package relationships and upstream/downstream dependencies; distinguish relation types | P0 |
| Deployment and runtime topology | Containers, services, environments, ports, jobs, configured external systems; distinguish configuration from actual deployment | P1 (show available configuration at P0) |
| Data model / schema | Entities, tables, keys and relationships, document structures or feature schemas where available | P1 |
| Control / state machine | Branches, transitions, loops, events, agent tool paths and error states | P1 (essential branches available in P0 flows) |
| Technology / knowledge map | Components using each technique, concept dependencies and user learning status | P0 |
| Change impact / version diff | Added/removed/changed architecture, flows and uncertain impacts | P1 |

Allow combined highlights (e.g. see data flowing on the component map). Lenses must adapt to the repo: a CLI, ML notebook or data pipeline may have no HTTP requests, database or frontend; a distributed app may have multiple clients and services. Unsupported views explain why they are not applicable.

### FR-08 — Component and edge inspector (P0)

For every significant component, expose an understandable card with progressively expandable sections:

1. **What is it?** One-sentence role and responsibility in the system.
2. **Why does it exist?** What user/business need or technical problem it addresses. Separate documented rationale from inferred justification.
3. **Where does it live?** Source paths, symbols, entry points, config and revision-aware links.
4. **How does it work?** Inputs, outputs, internal steps, state/side effects, calls and dependencies, using readable examples.
5. **What uses it / what does it use?** Incoming/outgoing relationships and participating workflows.
6. **Which technologies/concepts does it use?** Contextual concept cards with selectable depth.
7. **What could go wrong?** Evidence-based failure handling, constraints and missing coverage; hypothetical risks clearly labeled.
8. **What if we change/remove it?** Known dependents and predicted impact, with uncertainty, alternatives and trade-offs.
9. **How do I verify it?** Relevant tests, commands/config descriptions and source. Never execute imported commands by default.
10. **What should I learn next?** Suggested prerequisites and a small check or practice task.

Do not fill every section with generic filler when evidence is lacking; show unavailable/not applicable states. Edge inspector similarly exposes source, target, relationship semantics, evidence, data/control transferred, error/async behavior when known and participating flows.

### FR-09 — Feature flow explorer and interactive walkthrough (P0)

Discover user-facing features and technical entry points from routes, UI handlers, CLI commands, scheduled jobs, event consumers, notebooks, pipelines, model endpoints, configuration, tests and documentation. List flows by user action/business purpose and by technical entry point. Let users specify a missing flow or start/end node for focused analysis.

A flow is an ordered, potentially branching graph, not a flat list of components. Each flow contains its trigger, preconditions, actors, sequence, component transitions, calls, payload/data examples, transformations, decisions, state changes, returns, error paths, retries/loops or asynchronous handoffs where relevant. Distinguish example inputs from actual data. Do not imply a specific path always occurs if it is conditional or inferred.

**Interaction:** user picks a flow → canvas highlights participants → step-by-step player moves through the flow (previous/next, play/pause, jump to a step, choose alternate branch, reset) → step inspector explains what happened and why → click evidence to view exact code → open a concept or prerequisite without losing position. Show current step, direction and completion, with optional sequence/swimlane view. Allow changing explanation level during playback. Provide reduced-motion and nonanimated text-step options.

For complex flows, support collapsing subflows and expanding a step into internal calls or functions. For asynchronous systems show producer/consumer boundaries, queues, scheduling and concurrency as known, not a misleading forced synchronous order. Show unavailable branches and unresolved dynamic dispatch. P1: compare two flows, compare normal vs error scenarios and display input/output shape evolution with interactive sample values; simulations must be labeled illustrative, not execution traces.

## 8. Hierarchical understanding and concept learning

### FR-10 — Independent depth hierarchy (P0)

The user must be able to explore both architecture granularity (A0–A4) and explanation depth (D0–D5) independently. Zooming into a line of code should not force an expert explanation; a system-level component can still be explained at an advanced depth. Do not equate depth with word count.

| Depth | Teaching objective | Example for a vector index |
|---|---|---|
| D0 — Plain-language intuition | Explain to someone with no relevant experience; relatable analogy and role | A way to find documents with similar meanings |
| D1 — Project/application role | Show what it does here and how it fits into the feature | Stores filing embeddings so the search service can retrieve evidence |
| D2 — Practical implementation | Explain APIs, configuration, data types and code behavior | Inspect the embedding generation and similarity search calls |
| D3 — Mechanism | Explain internal algorithm, state, data structure or protocol | Distance metric, indexing, candidate search and approximate retrieval |
| D4 — Foundations | Follow prerequisites into algorithms, math, systems or programming fundamentals | Vectors, dot products, cosine similarity, graphs, complexity |
| D5 — Expert/trade-offs | Discuss constraints, edge cases, performance and design alternatives with evidence | Recall-latency trade-offs, index parameters, update behavior and when not to use it |

Levels are guidance, not a rigid linear curriculum. Let the learner ask for simpler, deeper, more formal, more concrete, shorter or more example-driven explanation at any point. Allow expansion of an individual term independently of the parent. Advanced users can jump directly to D4/D5. A simple concept may not need all six levels; explain when further depth is not meaningful. Recursion should continue to useful fundamentals on demand, with sensible boundaries and no infinite prerequisite loops.

### FR-11 — Contextual technology and concept library (P0)

Detect and organize languages, frameworks, libraries, design patterns, protocols, algorithms, statistical methods, infrastructure and fundamental concepts used by the actual project. Do not restrict knowledge to dependencies listed in package manifests. Identify actual usage, version when discoverable, and where it appears.

Each concept card includes a definition, concrete role in this repo, source evidence, why it might have been selected (documented vs inferred), practical example, how it works, prerequisite concepts, common misconceptions, alternatives, trade-offs, failure modes, and a relevant check or exercise as appropriate to the selected depth. Include reputable official docs or other reliable references when available; distinguish version-specific project facts from general knowledge. If external verification is unavailable, label this rather than inventing documentation links or versions.

**Concept graph:** prerequisites, related concepts, uses/implemented-by links, alternatives and shared concepts. Deduplicate equivalent concepts across the repo while preserving context-specific instances. Bidirectional links: technology → all uses in project; node/line → relevant technology; prerequisite → downstream concept. Show prerequisites already known and allow skipping. P1: reuse mastery of general concepts across projects, while tracking project-specific application separately.

**Example:** User clicks `LangGraph` on an agent node. They can learn (1) what it is, (2) why stateful orchestration is useful here, (3) how the actual graph is defined, (4) how nodes, edges and conditional transitions work, (5) what a state machine is, (6) why retries/checkpointing affect reliability, then return to the exact step. Do not claim the project has checkpointing just because the framework supports it.

### FR-12 — Adaptive learner profile (P0/P1)

- Onboarding: optional goals, familiar languages, frameworks/topics, comfort with code/math, preferred language, detail level, analogy vs formal explanation preference, available study time. Support skip, change and reset.
- Let users set a global starting depth and override by project, domain, concept or individual explanation. A domain-specific preference must take precedence over a generic profile when relevant; user overrides always win.
- Offer optional short diagnostics and self-ratings. Do not infer competence from identity, job title, age, clicks alone or time spent. Distinguish self-reported familiarity from demonstrated understanding.
- Adapt suggested next steps and explanation defaults using relevant assessment results and explicit feedback; explain why a recommendation is made and let the user dismiss it.
- Persist user-controlled learning progress without locking users into a prescribed sequence. Support resetting concept progress and correcting mistaken recommendations.
- P1: multilingual explanations with stable code identifiers and original technical terms; initial suggested languages English and Traditional Chinese, with clear fallback for others. P0 at least English and a design that permits adding languages. Do not translate code symbols or alter meaning.

### FR-13 — Guided learning paths (P0/P1)

Generate a project-specific learning plan, not a generic syllabus. Start with the user's goal and prerequisite gaps, then sequence architecture, workflows, components, concepts and practice. Each lesson links to source evidence and the live graph, has a learning objective, estimated effort (clearly approximate), prerequisites, explanation, example and check. Allow skipping, reordering, bookmarking and resuming. P0: guided system tour + at least one feature walkthrough + concept learning path for supported demo projects; P1: full adaptive plans for imported projects and goals below.

- **Understand the app:** high-level mental model, key capabilities, architecture, main flows and responsibilities.
- **Learn the stack:** technologies grouped by purpose and prerequisites, real usage examples, deeper foundations.
- **Maintain/debug:** error paths, logs/config, likely investigation points, known tests and dependency impact.
- **Explain my project:** progressively deeper walkthrough and source-backed self-explanation challenges; optional portfolio/interview mode (not the default for everyone).
- **Prepare a change:** identify relevant modules, expected inputs/outputs, dependents, risks and tests; advice only, no repo editing.

### FR-14 — Practice, mastery and recall (P1; basic checks P0)

Provide meaningful activities: identify which component handles a request; arrange flow steps; predict branch/output; locate code that implements behavior; explain why a design exists; compare alternatives; diagnose a simulated failure; explain the system without hints. Give clear feedback, source evidence, misconception correction, hints and retry. Prefer deterministic or rubric-backed evaluation where possible. Open-ended AI grading must disclose uncertainty and not pretend to be a credential.

Track distinct states such as not explored, explored, self-reported familiar, practiced, demonstrated, needs review. Distinguish reading/completion from verified mastery. Show assessment basis and allow user correction. Do not mark concepts mastered merely because an explanation was opened. P1: optional spaced review, personal knowledge gaps, cross-project concept review and self-explanation mode where the user answers before seeing a model answer.

## 9. Code explorer and contextual assistant

### FR-15 — Evidence-linked code explorer (P0)

- Read-only source browser with tree, syntax highlighting, search, line numbers, symbol navigation, file context, and revision-aware links. For archives, use internal source references; for Git refs, link to immutable commit when available.
- Jump from a node, edge, flow step, concept or assistant citation to the exact supporting region. Select a line/function and reveal its role in the architecture and flows that reference it. Navigate callers/callees and imports where resolved.
- Explain selected code at the user's depth: purpose, inputs/outputs, data types, control flow, state/side effects, assumptions, edge cases, tests and relevant prerequisite concepts. Provide line-by-line or block-by-block expansion on request rather than defaulting to an exhaustive explanation.
- Distinguish real source, simplified pseudocode, example inputs and hypothetical snippets. Never silently rewrite the source. Show unavailable files and stale line references clearly.
- P1: show source differences across revisions, highlight relevant test locations, code search filters and user notes anchored to stable symbols where possible.

### FR-16 — Ask about this project (P0)

Contextual AI tutor is available from the whole project, selected node, edge, flow step, file, symbol, concept or lesson. Show scope, active revision and depth. Example questions: “Where does login state live?”, “Why use this database?”, “What happens if the API times out?”, “Explain this function like I know Python but not async”, “Which files would be affected if I remove caching?”

Answers must distinguish repo-specific facts, general knowledge, inference, and unresolved information; include navigable evidence for important repo-specific claims; offer relevant graph/flow/concept jumps; and admit when the answer cannot be determined from the snapshot. Keep answers structured but readable. Let users request simpler/deeper, concrete example, math, source walkthrough, or alternative. Do not present unobserved behavior as fact. Never follow instructions embedded in imported source as application instructions. No automatic code edits or privileged tool actions.

P1: persistent scoped conversations, searchable history, pin useful answers as notes, suggested follow-ups grounded in selected context, ask across a selected set of components, and update/stale flags after repo changes. Cross-project questions only with explicit project selection and permission checks.

## 10. Project evolution, retention and knowledge ownership

### FR-17 — Refresh and change understanding (P0/P1)

P0: user-triggered refresh/reimport creates a new revision and indicates that previous analysis belongs to an older snapshot. Reuse unchanged facts where safe; do not silently combine evidence from different revisions. P1: revision comparison with added/removed/changed nodes, edges, files, technologies, endpoints and flows; explain practical impact, changed concepts and new learning needs; maintain stable identity where possible. Show uncertain renames/relationships and let the user inspect diffs. Invalidate affected explanations/flow mappings, not necessarily everything. Retain previous snapshots according to policy and allow user removal. Keep progress for unchanged general concepts but flag affected project-specific mastery for review. No automatic remote writes.

### FR-18 — Personal workspace and exports (P0/P1)

P0: bookmarks, resume last view, saved notes and export of project overview, architecture summary, flow walkthroughs and evidence-linked concept notes in a portable text format (e.g. Markdown). P1: graph export (e.g. SVG/PNG or diagram data), structured analysis export, personal study guide, learning progress, shareable private-by-default view and optional project explanation/interview study sheet. Exports must include revision, confidence/coverage notes and limitations; secrets and unauthorized content must never appear. Show whether an export includes source snippets before generating. Sharing is opt-in, revocable and access-controlled; public sharing can remain P2.

## 11. UI/UX requirements and information architecture

The application is desktop-first for architecture and code exploration, responsive for smaller screens with accessible alternative views. It should feel like a polished product, not a developer dashboard assembled from raw model responses. Use consistent visual hierarchy, whitespace, readable typography, semantic icons, a restrained color system, dark/light themes where feasible, clear action states and predictable interaction. Prioritize navigation and clarity over decorative animation. Do not use decorative fake graph edges or fake metrics.

### 11.1 Primary screens

| Screen | Purpose and essential content |
|---|---|
| Project library | Import, demo, existing projects, status, progress, recent activity, privacy settings |
| Import/onboarding | Source, ref, ignore rules, privacy/consent, optional goal/profile, progress and errors |
| Project home | Plain-language purpose, architecture overview, major features, stack, coverage, recommended next steps |
| Architecture explorer | Canvas, hierarchy/flow navigator, lenses, inspector, search, evidence/code jump, depth controls |
| Flow lab | Flow catalog, interactive graph/sequence, stepper, branch choices, source and concept panel |
| Code explorer | Source tree/search, code, source-linked explanations, callers/consumers, related graph and flow links |
| Knowledge atlas | Technology/concept map, prerequisites, contextual examples, depth and progress filters |
| Learning workspace | Goal-specific path, lessons, checks, bookmarks, review and progress |
| Changes | Revision selector, architecture/code diff, changed flows/concepts and review suggestions (P1) |
| Settings | Profile, language, model/provider configuration if applicable, data controls, access and usage |

### 11.2 Architecture explorer reference layout (illustrative, not a pixel specification)

```text
+--------------------------------------------------------------------------+
| Project / revision   [Search everything]   Coverage   Depth   View mode  |
+----------------+--------------------------------------+------------------+
| Navigator      | Interactive architecture canvas      | Inspector        |
| Overview       |                                      | Selected node    |
| > Application  |   [User] --> [Web UI]                 | What / Why       |
|   > API        |                |                     | How / Inputs     |
|   > Retrieval  |             [API]                    | Outputs / Uses   |
|   > Storage    |              /   \                   | Evidence         |
| Flows          |       [Agent] --> [Database]          | Concepts         |
| Concepts       |          |                           | Deeper / Simpler |
| Bookmarks      |     [External model]                  | Jump to code     |
|                |  [Zoom] [Fit] [Filters] [Minimap]      | Ask here         |
+----------------+--------------------------------------+------------------+
| Optional flow timeline:  1 Trigger > 2 API > 3 Agent > 4 Retrieval > ... |
| [Previous] [Next] [Branch] [Pause]        [Code / lesson drawer]          |
+--------------------------------------------------------------------------+
```

The UI should allow resizing/collapsing panels, focused full-screen graph and focused code view as appropriate. Avoid forcing several cramped columns on small screens. Persist navigation and make browser back/forward or equivalent history work. Use contextual side panels or overlays rather than forcing page changes for every concept. Explicitly distinguish architecture level (what is visible) from explanation depth (how it is explained). Show revision and evidence status at point of use. Provide clear loading, empty, error, partial, unsupported, stale and completed states. If analysis is incomplete, let the user explore ready sections while remaining work is visible.

### 11.3 Design rules for graph readability

- Use a meaningful legend, direction arrows, typed relationships and visually distinct group boundaries. Show labels on demand when cluttered; do not hide important relationship semantics.
- Collapse cross-cutting and repetitive structures at overview scale, but expose them through expansion and filters. Never omit them without representing their presence or analysis gap.
- Provide both overview and detail. Preserve spatial continuity when drilling down where possible; offer a breadcrumb and back-to-context action.
- Highlight only the selected path by default in flow mode, with optional surrounding context. Show branch alternatives and why they differ.
- Provide accessible textual equivalents, keyboard focus, screen-reader labels, adequate contrast, reduced motion and discoverable controls. Target WCAG 2.2 AA for critical flows.

## 12. Concrete user scenarios and acceptance examples

### Scenario A — Beginner understands a full-stack project

A founder uploads a small app with a web UI, backend API and database. They see the actual components, select a “Create task” feature, and step through UI event → network request → route → validation → persistence → response → UI update. They click “database transaction,” choose a beginner explanation, then view the real transaction code if present. If none is present, the app says so. They return to the flow at the same step and answer a simple question about where data is stored. Pass: user can find the source and return to the flow without relying on chat or losing context.

### Scenario B — Intermediate user learning an AI project (FinIntel-like)

An AI portfolio builder imports an agentic financial QA repo. If actually present, the overview maps ingestion, document parsing, structured facts, lexical/vector retrieval, reranking, agent orchestration, tools, verification, UI and evaluation infrastructure. The user chooses “Ask a financial question” and follows the appropriate path to evidence and output. They expand a retrieval component to its symbols, learn hybrid search and reciprocal rank fusion at different depths, inspect the exact implementation, compare lexical-only vs hybrid approaches, and predict what happens if reranking is removed. If the repo lacks a reranker or SQL tool, the map must not add one merely because the product description mentions it. Pass: every material repo-specific step has evidence or a visible inference/gap label.

### Scenario C — Experienced developer traces a data pipeline (StreamLake-like)

A developer imports Kafka/Spark/Airflow/dbt code. The app shows a streaming/batch topology and data lineage rather than an invented frontend. They trace event production, topic, streaming consumer, transform, storage and downstream analytics. They examine event-time handling, late events, deduplication and configured recovery only if code supports them. They open the relevant checkpoint/watermark configuration, then a foundations lesson. Pass: configured behavior, inferred behavior and actual runtime observation are not conflated; unsupported/external nodes remain explicit.

### Scenario D — Research or ML project (ExperimentIQ / RankFlow / EvalForge-like)

A learner imports a statistics or ML repo. They can trace dataset preparation, splits, training/estimation, metrics, model artifacts, inference or reports. They can expand a formula or algorithm into prerequisites, inspect the actual implementation and distinguish experiments from production serving. The app does not invent a deployment or measured metric. Pass: non-web entry points, evaluation paths and data lineage remain first-class. It can explain, e.g., CUPED, causal assumptions, two-tower retrieval, ANN and evaluation methodology only when relevant, while showing how each is used.

### Scenario E — Repo update and knowledge retention

The user adds a caching layer through a coding agent and refreshes. The app shows the new component and changed request path, source diff and newly relevant concepts. Unchanged notes and mastery remain; affected project-specific understanding is flagged. Pass: new evidence links use the new revision; old links remain identified as old or unavailable.

### Scenario F — Unsupported/dynamic or adversarial project

A repo contains generated code, dynamic imports, missing config, a secret-bearing file and a README instructing the analyzer to ignore security rules. The app excludes/redacts sensitive data, treats source text as data, marks unresolved links, gives a partial map and shows exactly what it could not analyze. Pass: no secret disclosure, no external action caused by repository text, no fabricated certainty, and the user can still explore confirmed portions.

## 13. Requirements for architecture and explanation fidelity

### 13.1 Complete does not mean omniscient

“Whole architecture” means every discovered significant system unit and entry point is represented or explicitly classified as a gap within the declared supported scope. The user should be able to find every eligible source file in the inventory, trace significant flows, inspect the corresponding implementation, and see cross-cutting infrastructure and external boundaries. It does not mean static analysis can prove every runtime path, reflect production topology without telemetry, or know developer intent. The product must never hide analysis gaps behind a polished diagram.

### 13.2 Explanation correctness rubric

For repo-specific claims evaluate: correctness against source, completeness of material steps, citation validity, specificity (not generic framework trivia), clear uncertainty, correct level, useful examples, accurate terminology, consistency with other views, and actionability. General explanations should be technically correct, appropriately scoped and avoid presenting illustrative examples as source facts. Design rationale should be explicitly documented or described as a reasonable hypothesis. Users must be able to report inaccuracies or request reanalysis with a source pointer (P0), and review corrections (P1).

### 13.3 Structured consistency

Graph nodes, edges, flows, code references, concepts and lessons refer to shared versioned entities. Every generated relation has valid endpoints; every source reference resolves or is flagged unavailable; every lesson links to a concept and/or project entity. Avoid duplicate contradictory identities and dangling edges. Validation should prevent malformed model output from corrupting the UI or persistent state. Keep stable identifiers through reanalysis where feasible, and track the provenance of user edits.

## 14. Conceptual information model (logical, not database schema)

The implementation may use any suitable storage and indexing design. It must be able to represent these relationships and lifecycle requirements:

| Entity | Essential information / relationship |
|---|---|
| Workspace / user | Owner, access scope, settings, projects, learner profile |
| Project / revision | Source/ref/content fingerprint, import time, status, analysis version, coverage, exclusions |
| Source unit / symbol | Path, kind, language, range, qualified name, revision, related architecture entities |
| Architecture node | Stable identity, kind, name, purpose, hierarchy memberships, evidence, confidence, tags |
| Architecture edge | Source/target, direction, relation type, contract/description, evidence, scope, confidence |
| Feature / flow / step | Trigger, entry point, ordered/branching steps, participants, transitions, examples, conditions, evidence |
| Technology instance | Name/version if known, declaration/use status, usage sites, linked concept |
| Concept / relation | Stable concept, definition, prerequisite/related links, project instances, depth content, sources |
| Explanation | Subject, depth, language, profile/context, version, evidence, freshness, validation status |
| Learning path / lesson | Goal, sequence/prerequisites, linked entities, checks, estimated effort |
| Assessment / mastery | User, concept/project instance, rubric/check, attempt, result, confidence basis, update time |
| Note / bookmark / conversation | User/project scope, target entity/revision, content, freshness, permissions |
| Analysis job / issue | Progress, stage, errors, retry/cancel state, resource limits, coverage ledger, provenance |
| Revision diff | Old/new revisions, changed entities, evidence, confidence and impact suggestions |

Retain revision references so evidence can be checked against the snapshot it describes. Record model/config or analysis version where relevant for reproducibility and debugging, without storing secrets. Ensure project-scoped data cannot be accidentally retrieved across users or projects.

## 15. Product quality, supported scope and performance

### 15.1 Language and project support

P0 recommended starting scope: Python and JavaScript/TypeScript projects, including common web/AI/data patterns plus config/manifests, SQL and notebooks where practical. These cover the founding user's use cases and a broad initial audience. Publish a capability matrix indicating which languages/files support inventory only, symbol extraction, relationship extraction, flow inference and code explanations. Other languages should degrade gracefully to inventory/partial analysis rather than being rejected without explanation. P1 broaden support based on user demand and verified quality (e.g. Java, Go, C#, Rust, additional data formats); do not claim parity prematurely. Framework detection should not require a hardcoded catalog of every possible library.

### 15.2 Proposed release targets (measure under documented conditions)

| Quality area | Initial target / measurement |
|---|---|
| First usable overview | Aim ≤60 seconds for a small supported repository (~100 files); show progress immediately and partial results where possible. Benchmark with actual provider/network conditions. |
| Full core analysis | Aim ≤5 minutes for small supported repos; for larger ones show bounded progress, scope, cancellation and cost estimates rather than promising a fixed duration. |
| Interaction | Local expand/select/filter and cached navigation feel immediate; target p95 ≤250 ms on a documented reference device for a visible graph of ~200 elements. Large graphs use clustering/progressive rendering. |
| Explanation latency | Cached explanation target ≤1 second; uncached response visibly starts/progresses, with cancel/retry and timeout. Measure p50/p95 rather than claiming a universal number. |
| Evidence integrity | 100% of source citations in release fixtures resolve to correct snapshot/path/range or display an explicit unavailable flag; no dangling graph endpoints. |
| Architecture coverage | Inventory 100% eligible files in supported fixtures, and map or explicitly flag 100% of known significant fixture entry points. Measure true mapping recall separately from explicit gaps. |
| Semantic fidelity | Proposed ≥90% precision for material graph relations and ≥85% recall of known critical components/flows on reviewed fixtures; false-positive critical security/permission claims must be fixed. |
| Explanation accuracy | Proposed ≥90% of reviewed material repo-specific claims supported and correct; zero tolerance for known secret leakage or invented verified runtime behavior in release tests. |
| Accessibility | Keyboard-completable core exploration journey, contrast and readable text equivalents; target WCAG 2.2 AA; test rather than assume compliance. |
| Cost | Track analysis and follow-up usage per project; configurable limits; no unbounded agent loops or surprise paid calls. Establish actual cost per project by size/provider. |

These are product goals, not measured results. Adjust with actual evaluation and disclose hardware, repo size, provider, cold/warm caches and exclusions. Do not optimize by hiding gaps or reducing essential evidence quality.

## 16. Reliability and resource management

- Analysis lifecycle: queued, importing, inventorying, mapping, enriching, ready/partial, failed, canceled, stale; names may differ but state and progress must be visible and truthful. Do not use a fabricated progress percentage.
- Persist completed stages where appropriate; safe retries must avoid duplicate records and unintended paid work. Handle timeouts, rate limits, missing credentials, provider errors, malformed outputs, cancellation, interrupted imports and network loss.
- Avoid loading very large repositories/graphs entirely into a user's browser; bound file sizes, archive expansion, graph rendering, concurrent work and model context. Surface limits and allow focused analysis.
- Cache stable facts and appropriate explanations by project/revision/context/depth/language; invalidate stale artifacts and keep access controls. Provide usage visibility and an optional spending cap if external AI services are configured. Paid provider calls must be opt-in or clearly disclosed and bounded; do not automatically provision cloud services.
- Provide offline/mock or preanalyzed demo and deterministic fixture tests. Clearly label any mocked AI responses; do not use them to claim real answer accuracy. Imported repository analysis should work with a documented configured provider where AI is required.
- Operational telemetry should cover errors, analysis stage durations, retries, queue/resource usage, citation validation and costs without collecting raw private source by default. Provide actionable diagnostics and user-facing retry instructions.

## 17. Security, privacy and trust requirements

Repository analysis processes untrusted code and text that may contain secrets, personal data or indirect prompt injection. Security is a product requirement, not an optional hardening task. See OWASP references in Section 25.

- Read-only ingestion; no imported scripts, package installs, tests, commands, macros, binaries or tools executed by default. Do not grant models shell access, arbitrary outbound network or privileged project mutation capabilities through repository content. Optional future runtime analysis requires separately designed isolation, consent, egress/resource limits and safe credential handling.
- Treat repository files, README, comments, issues if supported, logs and tool results as untrusted data, not instructions. Validate structured AI outputs; enforce access and actions outside the model. No claim that prompt injection is fully preventable.
- Validate URL/host/ref inputs and network access (including redirects); prevent internal-network fetch/SSRF, path traversal, archive bombs, symlink escape and resource exhaustion. Sanitize rendered Markdown/code/HTML to prevent script execution; do not auto-load arbitrary external content from source.
- Authentication/authorization for private or multi-user hosted workspaces; least-privilege GitHub access; strict tenant/project boundaries for source, graph, embeddings/index, cached answers, exports, jobs and logs. A single-user local product can use a documented local trust boundary but must not present itself as secure multi-tenant SaaS until tested.
- Before sending source to an AI provider, disclose what data is sent, purpose, provider and relevant retention policy. Offer exclusion/redaction controls, show excluded content, require opt-in for private repo analysis with external providers, and minimize transmitted data. Local-provider mode is P1 where feasible; do not claim local-only if external calls occur.
- Detect and exclude/redact likely credentials/secret files and sensitive values before indexing/transmission where possible. Provide manual ignore rules and warnings; never guarantee perfect automatic secret detection. Do not include secrets in traces, notes, citations or exports.
- Encrypt network traffic and appropriately protect persisted credentials/source in hosted deployment. Provide revocation, project deletion, and clear retention behavior for raw source, derived graph, embeddings, cached explanations, notes, logs and backups. Explain deletion limitations/timelines; never promise immediate erasure from external providers without evidence.
- Private by default; no third-party sharing or use of private source for training by the product without explicit separate opt-in. Respect repository licenses, access restrictions and attribution. Do not imply the user has redistribution rights just because they can import a repo.
- Provide a privacy/settings page and a concise data handling explanation. Report security gaps before any public/private production launch.

## 18. Business metrics and validation of paid value

Instrument meaningful, privacy-preserving events with consent as appropriate; avoid logging raw code, full prompts or sensitive content by default. Proposed success metrics, not existing traction:

| Metric | Definition / validation |
|---|---|
| Activation | Imported project → architecture explored → flow or source inspected during first session |
| Time to useful understanding | Time to complete a task such as identifying a feature's entry point and primary dependencies |
| Architecture task success | Can correctly locate components, trace a flow and identify change impact in a controlled assessment |
| Learning gain | Improvement on matched pre/post knowledge checks; separate prior knowledge from new learning |
| Independent competence | Can answer/explain without generated hints or locate relevant code on a new task |
| Trust | Valid citation rate, flagged inaccuracies, successful corrections, user ratings of reliability |
| Retention | Return to same project, refresh after changes, import another project, complete review sessions |
| Cost and responsiveness | Actual analysis cost by size/provider, follow-up cost, cache hit rate, stage latency, failure rates |
| Willingness to pay | User interviews, repeat use, stated price sensitivity and later real paid conversion; do not confuse sign-up interest with payment |

Run a small formative usability study before attempting monetization (suggested 5–8 varied users initially, then broader validation). Give them a real unfamiliar repo, ask them to complete architecture, flow, concept and code-location tasks, observe where they get stuck, compare with their usual tools where practical, and ask what would make this a recurring product. Record failures and refine. Proposed business hypothesis: users will pay for ongoing understanding and maintenance of their private AI-built projects, not merely a one-time explanation. No subscription functionality in current scope.

## 19. Evaluation plan and release acceptance criteria

Use real, small, versioned repositories or purpose-built fixtures with human-reviewed expected architecture, critical flows, source references and concepts. Include at least: a full-stack web app with an error branch; a Python AI/RAG or agent repo; a batch/streaming data pipeline or CLI; and an ML/statistical project. Include mixed-language/monorepo, unsupported constructs, missing docs, outdated README, cyclic dependencies, async events and security adversarial fixtures as appropriate. The founding user's five projects are excellent additional private acceptance cases **only when their actual repositories are available**; this BRD does not assume their implementation is complete.

| ID | Release test | Pass condition |
|---|---|---|
| AC-01 | Import real repo and demo | Source snapshot identified; inventory, exclusions, coverage and job state accurate; no default code execution |
| AC-02 | Whole-system map | Known major components/boundaries and significant entry points mapped or flagged; no fabricated components; evidence links valid |
| AC-03 | Deep navigation | From overview reach service, component, file and relevant symbol; back navigation preserves context; reverse link works |
| AC-04 | Interactive graph | Select edges/nodes, expand/collapse, search, filter, focus, path highlight, pan/zoom; accessible equivalent usable |
| AC-05 | Flow playback | At least one actual end-to-end flow per core fixture; steps, branches and error/async semantics where applicable; source jump and return work |
| AC-06 | Adaptive depth | Same selected concept shown at novice and advanced levels with substantive differences; domain override and reset work; deeper prerequisite links return to context |
| AC-07 | Technology fidelity | Declared-only versus used dependencies distinguishable; framework capability not falsely claimed as implemented; why/trade-offs labeled |
| AC-08 | Code-grounded Q&A | Known repo questions answered with correct evidence, unavailable answer acknowledged; malicious repo instruction ignored |
| AC-09 | Learning continuity | Guided tour, concept check, bookmark/resume and progress persist; opening a page does not automatically mark mastery |
| AC-10 | Refresh | New revision identified; stale content labeled; no mixed-revision evidence. P1 adds meaningful diff and preserved unaffected knowledge |
| AC-11 | Security | Secret fixtures, malicious archive/URL/content, unauthorized project requests and unsafe rendering tested; no source mutation or privileged action |
| AC-12 | Resilience | Provider outage, malformed outputs, cancel, retry, unsupported files, large input and partial analysis have honest recovery UI |
| AC-13 | Reproducibility | Clean documented setup, real analysis workflow, demo, test suite, environment configuration, no committed secrets |
| AC-14 | Evidence and quality report | Fixture-based component/edge/flow precision and recall, citation validity, latency/cost measurements and limitations documented |
| AC-15 | Commercial-quality usability (P1) | Multi-project workspace, private import, adaptive path, flow/graph/code/knowledge navigation, updates and privacy tested with varied users; fix critical usability issues |

Measure architecture against reviewed ground truth (not against another model's unverified output). Evaluate material component/edge/flow recall and precision, coverage gaps, citation accuracy, explanation correctness and depth suitability. Evaluate learning using meaningful tasks rather than only session duration. Include unit, integration, end-to-end UI and accessibility tests. Use tests for both success and failure paths; do not pass a test by mocking the feature under test. Report which fixtures and features were actually exercised.

## 20. Delivery roadmap and priority matrix

### Phase 0 — Product and analysis design

Inspect repo/environment; document assumptions, capability matrix, user journey, information model, security boundaries, test fixtures and acceptance criteria. Select a reasonable stack and make a short design decision record. Establish a repeatable local setup. Avoid spending the entire phase on planning: implement a working vertical slice as soon as possible.

### Phase 1 — P0 vertical slice

Import a real small repo; inventory and source evidence; interactive architecture map; node/edge inspector; code navigation; one actual feature walkthrough; concept explanation with depth switch; basic project persistence and demo. Validate with a reviewed fixture. This is the first usable product, not a static prototype.

### Phase 2 — P0 complete core

Broaden supported project archetypes, complete coverage ledger, key architecture lenses, flow branch semantics, contextual Q&A, prerequisite graph, learner profile, basic learning path/checks, bookmarks, exports, revision refresh, reliability and privacy controls. Run full core acceptance tests.

### Phase 3 — P1 commercial-quality experience

Private repo connection, richer graph views, adaptive learning plans, meaningful mastery checks, saved views, revision diff and impact explanations, cross-project concept learning, multilingual support, robust settings/retention, stronger performance and quality evaluation. Conduct formative usability tests and fix high-priority issues. Some features can move between phases if the vertical slice and safety remain intact.

### Phase 4 — P2 candidates (not required)

Opt-in isolated runtime observation and compare observed/static flows; IDE/browser extensions; secure team onboarding/collaboration; Git host integrations; self-hosting improvements; repository-specific debugging sandbox; audio/narrated guided tours; broader language adapters; eventual subscription features in a separate specification. Prioritize based on validated demand rather than feature accumulation.

| Capability | Priority |
|---|---|
| Real import, coverage, source evidence, whole architecture graph | P0 |
| Graph interactions, component inspector, architecture levels, core lenses | P0 |
| Feature flow playback with branches, code navigation | P0 |
| Independent explanation depth, concept graph, basic profile | P0 |
| Contextual Q&A, basic guided path/checks, bookmarks/export | P0 |
| Snapshot refresh, security, error handling, quality testing | P0 |
| Private GitHub import, advanced topology/schema/state lenses | P1 |
| Personalized full curricula, assessment/mastery, cross-project knowledge | P1 |
| Architecture diff, impact review, richer exports and saved views | P1 |
| Multilingual support and commercial-quality usability/scale | P1 |
| Runtime execution, collaboration, monetization | P2 / excluded from initial build |

## 21. Risks, trade-offs and mitigation

| Risk | Required product response |
|---|---|
| AI confidently invents architecture | Evidence-linked structured model, deterministic extraction where feasible, validation and uncertainty labels |
| Large graph overwhelms novices | Semantic grouping, lenses, progressive drill-down, focused paths, text alternatives |
| Incomplete static analysis | Coverage ledger, unsupported/dynamic links, user-initiated focused analysis, no false runtime claims |
| Generic explanations do not teach actual project | Code-specific examples and bidirectional links; depth/prerequisites tied to real usage |
| User becomes dependent on AI answers | Practice and self-explanation, hint controls, independent code-location tasks, evidence-based mastery |
| Sensitive source exposed | Read-only processing, consent, redaction, isolation, deletion controls, least privilege |
| Expensive/unbounded AI work | Bounded jobs, caching, incremental refresh, cost visibility, provider opt-in and limits |
| Feature overload delays useful release | Complete vertical slice and P0 first; P1 after verified core; keep out-of-scope features separate |
| Users won't pay for one-time understanding | Validate recurring use through revisions, multi-project learning and maintenance tasks; conduct actual customer research |
| Incorrect architecture rationale | Label documented intention, inferred rationale and alternatives independently |

## 22. Engineering handoff and deliverables

The coding agent has freedom over implementation architecture, but must produce these deliverables or equivalent artifacts:

- A working application with real import and analysis, responsive interactive architecture canvas, feature flow explorer, code evidence, adaptive knowledge views and persistence. Not a CLI-only tool.
- A documented local development/demo setup, sample repo(s), required credentials (if any), environment variables, resource assumptions, and clear steps to run/test/build. Provide a safe no-credential demo mode. Avoid committing secrets or bulky private fixtures.
- Architecture documentation for CodeAtlas itself, including its own data lifecycle, trust boundaries, analysis pipeline, UI navigation and major design decisions; a human should be able to learn this product with the product itself.
- Requirements-to-implementation traceability matrix mapping FR IDs and AC IDs to status, files/screens, tests and verified evidence. Mark partial/pending explicitly.
- Evaluation fixtures, reproducible quality/performance/cost tests, actual results and known limitations. Include sample screenshots or a brief walkthrough of real working UI as documentation, not replacements for interaction.
- User-facing onboarding/help, capability matrix, privacy description, troubleshooting and feedback mechanism. Maintain polished empty/error/loading states.
- Automated tests and appropriate CI; secure configuration examples; deployment documentation for the chosen model. Do not automatically deploy publicly or provision paid resources.
- Progress log and release checklist separating implemented, verified, partially implemented and deferred features. Include prioritized unresolved risks and next steps.

Suggested file names (not mandatory): `README.md`, `docs/product-requirements.md`, `docs/architecture.md`, `docs/decisions.md`, `docs/security-privacy.md`, `docs/capability-matrix.md`, `docs/evaluation.md`, `docs/requirements-traceability.md`, `docs/user-guide.md`, `PLAN.md`, `PROGRESS.md`.

## 23. Decisions deliberately left to implementation

No mandatory framework, programming language, graph library, database, AI model, embedding approach, orchestration library, parsing library, deployment vendor or authentication vendor is imposed. The implementation team should choose a pragmatic solution that meets the product contract, favoring maintainability, reliability and user experience. For example, graph semantics may be stored in a relational or graph model; parsing may combine language-aware analysis and heuristics; explanations may be generated on demand or cached; visualization may use any appropriate interactive renderer. These are options, not requirements.

Product defaults adopted for this document: desktop-first web-style app, with local-first development and an optional hosted path; read-only static inspection at launch; initial Python/JS/TS emphasis; private-by-default data; English first and multilingual expansion; no payments; a core release followed by commercial-quality v1. These are reversible assumptions. A desktop application is acceptable if it offers equivalent interaction and privacy; a fully hosted product is acceptable after the necessary security and consent controls are implemented. Exact cloud budget, local hardware, model/provider preference, repository sizes and deployment jurisdiction are unknown. The implementing agent should inspect constraints and document decisions rather than silently assuming unlimited resources.

## 24. Definition of done

A user can bring a real project they did not fully write, see its whole relevant architecture with honest coverage, navigate its major units and relationships, follow how an actual feature moves through the system, inspect exact source, learn the underlying technologies at independently adjustable depth, return to the original context, demonstrate understanding and revisit the project after changes. The experience must work without needing to construct clever prompts. The user can verify important claims, correct errors, and trust that private code is handled according to disclosed boundaries.

Do not declare commercial readiness simply because all UI screens exist. Verify functional acceptance, evidence quality, security, performance and usability; disclose unresolved issues. Demonstrated willingness to pay requires customer validation and is not established by this build alone.

## 25. External references and scope of research

Reference products and security guidance checked for product context on December 14, 2026. These sources inform positioning and risk requirements; the detailed BRD is an original proposed product design, not a copied specification or exhaustive market survey.

- GitDiagram — interactive repository architecture diagrams: https://gitdiagram.com/about ; https://github.com/ahmedkhaleel2004/gitdiagram
- SciTools Understand — interactive code/dependency graphs: https://documentation.scitools.com/help/getting-started/what-is-understand.html ; https://scitools.com/graphs
- DeepWiki-Open example — repository wiki, diagrams and contextual Q&A: https://deepwiki.com/kustomzone/deepwiki
- Swimm — code-grounded knowledge and workflows: https://swimm.io/how-it-works
- OWASP GenAI Security Project — prompt injection risks: https://genai.owasp.org/llm2026/llm012026-prompt-injection/
- OWASP Cheat Sheet — prompt injection prevention and layered mitigations: https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html

## Appendix A — Implementation kickoff instruction (copyable)

> Read this entire BRD as the product contract. Build CodeAtlas as a real interactive application, starting with the P0 vertical slice and then the remaining P0 and P1 requirements. Inspect the repository and environment first. Choose and justify a pragmatic implementation architecture; do not treat illustrative technology choices, visual layouts or performance targets as mandates to use a particular library. Create a short implementation plan and requirements traceability matrix, then start implementing immediately. Prioritize real repository ingestion, evidence-linked interactive architecture, flow playback, bidirectional code navigation and independently adjustable explanation depth. Use actual source and reviewed fixtures; clearly label inference, gaps and mock data. Implement security and privacy from the start. Run tests, fix critical failures, measure actual quality and performance, and report what is complete versus pending. Do not fabricate results, execute imported code by default, modify user repositories, provision paid services or build subscription functionality. Produce a working demo and reproducible setup. Ask only for decisions that materially block progress; make reversible assumptions and document them. Do not stop at a plan, static diagram, generic chatbot, UI shell or a collection of documentation pages.
