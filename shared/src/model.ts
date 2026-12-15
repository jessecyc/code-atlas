/**
 * CodeAtlas shared domain model.
 *
 * This file is the single source of truth for entities exchanged between the
 * analysis pipeline, the HTTP API and the web UI. It mirrors BRD section 14
 * (conceptual information model). Keep it free of runtime dependencies.
 *
 * ID conventions (stable across revisions wherever the underlying thing still exists):
 *   sys:<slug>                A0 system boundary (one per project)
 *   actor:<slug>              A0 actor (user, operator, scheduler, ...)
 *   ext:<slug>                A0/A1 external system (black box)
 *   unit:<root-path|slug>     A1 executable/system unit (app, service, worker, CLI, database, ...)
 *   comp:<dir-path>           A2 component (logical module group)
 *   file:<path>               A3 implementation unit (file)
 *   sym:<path>#<qualified>    A4 symbol (function/class/method/route handler)
 *   store:<slug>              datastore / cache / queue
 *   ep:<kind>:<path>#<name>   entry point
 *   flow:<slug>               flow
 *   tech:<slug>               technology
 *   concept:<slug>            concept (library-wide, not project-specific)
 *   edge ids:                 <kind>|<source>|<target>
 */

// ---------------------------------------------------------------------------
// Evidence and provenance (BRD FR-04)
// ---------------------------------------------------------------------------

export type EvidenceStatus = 'source-confirmed' | 'runtime-observed' | 'inferred' | 'unknown';

/** How a fact was produced. */
export type ProvenanceMethod = 'deterministic' | 'heuristic' | 'ai' | 'user' | 'curated';

export type SourceRefKind = 'code' | 'config' | 'manifest' | 'test' | 'doc' | 'schema' | 'ci' | 'infra';

export interface SourceRef {
  revisionId: string;
  path: string;
  /** 1-based inclusive line range, when available */
  startLine?: number;
  endLine?: number;
  /** qualified symbol name, e.g. "TaskService.create" */
  symbol?: string;
  /** configuration key, e.g. "scripts.start" or "services.db.image" */
  configKey?: string;
  kind: SourceRefKind;
  /** set by validation: does the ref resolve against the snapshot it names? */
  status?: 'valid' | 'unavailable' | 'stale';
  note?: string;
}

export interface Evidence {
  status: EvidenceStatus;
  method: ProvenanceMethod;
  refs: SourceRef[];
  /** concise rationale, never hidden model reasoning */
  rationale?: string;
}

// ---------------------------------------------------------------------------
// Projects, revisions, jobs (BRD FR-01, FR-02, section 16)
// ---------------------------------------------------------------------------

export type SourceKind = 'github' | 'zip' | 'folder' | 'local-path' | 'demo';

export interface ProjectSource {
  kind: SourceKind;
  /** github URL (normalized https://github.com/owner/repo) */
  url?: string;
  /** requested branch/tag/sha */
  ref?: string;
  /** local filesystem path (local-path kind only, local mode only) */
  localPath?: string;
  /** demo id (demo kind only) */
  demoId?: string;
  /** original upload file name (zip) */
  fileName?: string;
  /** analyze only this sub-folder of the repository/folder (POSIX, relative to the root), e.g. "packages/api" */
  subdir?: string;
  /** github: the repository is private (imported with the user's read-only token) */
  private?: boolean;
  /** folder: the browser holds a granted directory handle for this project, so refresh can re-read it */
  grantedFolder?: boolean;
}

export type AnalysisStatus =
  | 'queued'
  | 'importing'
  | 'inventorying'
  | 'mapping'
  | 'enriching'
  | 'ready'
  | 'partial'
  | 'failed'
  | 'canceled'
  | 'stale';

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  source: ProjectSource;
  status: AnalysisStatus;
  activeRevisionId: string | null;
  latestJobId: string | null;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
  archived: boolean;
  isDemo: boolean;
  ignorePatterns: string[];
  /** consent for sending this project's source to an external AI provider */
  aiConsent: boolean;
  /** e.g. ["TypeScript", "Express", "SQLite"] */
  stackSummary: string[];
  /** learning progress summary 0..1 (demonstrated concepts / tracked concepts) */
  learningProgress: number;
  /** last viewed location inside the app (for "resume") */
  lastView: string | null;
}

export interface Revision {
  id: string;
  projectId: string;
  /** 1, 2, 3 ... per project */
  number: number;
  label: string;
  commitSha: string | null;
  ref: string | null;
  /** sha256 over sorted (path, sha) pairs of eligible files */
  fingerprint: string;
  importedAt: string;
  analysisVersion: string;
  status: AnalysisStatus;
  isActive: boolean;
  fileCount: number;
  /** immutable external link base, e.g. https://github.com/o/r/blob/<sha>/ */
  sourceLinkBase: string | null;
}

export type JobStage = 'queued' | 'importing' | 'inventorying' | 'mapping' | 'enriching' | 'finalizing';

export interface JobProgress {
  /** truthful counts only; omit when not countable */
  done: number;
  total: number;
  unit: string;
}

export interface AnalysisIssue {
  id: string;
  severity: 'info' | 'warning' | 'error';
  stage: JobStage | 'analysis';
  code: string;
  message: string;
  /** actionable recovery step shown to the user */
  recovery?: string;
  path?: string;
}

export interface AnalysisJob {
  id: string;
  projectId: string;
  revisionId: string | null;
  status: AnalysisStatus;
  stage: JobStage;
  stagesDone: JobStage[];
  progress: JobProgress | null;
  message: string;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  issues: AnalysisIssue[];
  cancelRequested: boolean;
  /** recorded for reproducibility: analysis version, parser availability, AI model used (no secrets) */
  provenance: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Inventory and coverage (BRD FR-03)
// ---------------------------------------------------------------------------

export type FileClass =
  | 'source'
  | 'test'
  | 'config'
  | 'manifest'
  | 'lockfile'
  | 'doc'
  | 'schema'
  | 'ci'
  | 'infra'
  | 'generated'
  | 'vendored'
  | 'example'
  | 'notebook'
  | 'asset'
  | 'data'
  | 'other';

export type FileStatus = 'analyzed' | 'inventoried' | 'excluded' | 'unsupported' | 'error';

export interface InventoryFile {
  path: string;
  size: number;
  /** language id: typescript, javascript, python, sql, json, yaml, toml, markdown, dockerfile, shell, html, css, ... or null */
  language: string | null;
  fileClass: FileClass;
  status: FileStatus;
  /** why excluded / unsupported / error */
  reason?: string;
  /** number of secret-like values redacted from stored content */
  redactions: number;
  sha: string;
  lines: number;
  symbolCount: number;
  /** logical mapping: architecture node (component) this file belongs to */
  mappedNodeId: string | null;
  /** explicit auxiliary classification when not mapped to a component, e.g. "lockfile", "documentation" */
  auxiliary: string | null;
  /** documented unresolved status */
  unresolvedReason: string | null;
}

export interface Contradiction {
  id: string;
  /** what documentation claims */
  claim: string;
  claimRef: SourceRef;
  /** what source shows */
  finding: string;
  findingRefs: SourceRef[];
  severity: 'info' | 'warning';
}

export interface LanguageCoverage {
  language: string;
  files: number;
  analyzed: number;
  /** capability tier actually applied */
  capability: 'full' | 'symbols' | 'inventory';
}

export interface CoverageLedger {
  revisionId: string;
  totalFiles: number;
  eligibleFiles: number;
  analyzedFiles: number;
  inventoriedOnlyFiles: number;
  excludedFiles: number;
  unsupportedFiles: number;
  errorFiles: number;
  mappedFiles: number;
  auxiliaryFiles: number;
  unresolvedFiles: number;
  entryPoints: number;
  mappedEntryPoints: number;
  components: number;
  flows: number;
  mappedFlows: number;
  partialFlows: number;
  unresolvedReferences: number;
  dynamicConstructs: number;
  redactedValues: number;
  byLanguage: LanguageCoverage[];
  /** human-readable statements of important uncertainty */
  uncertainties: string[];
  contradictions: Contradiction[];
  /** e.g. { python: "ast", typescript: "typescript-compiler-api" } */
  parsers: Record<string, string>;
  limits: { maxFileBytes: number; maxTotalBytes: number; maxFiles: number; truncated: boolean };
}

// ---------------------------------------------------------------------------
// Symbols and parsed facts (deterministic extraction)
// ---------------------------------------------------------------------------

export type SymbolKind =
  | 'function'
  | 'class'
  | 'method'
  | 'variable'
  | 'constant'
  | 'interface'
  | 'type'
  | 'component'
  | 'route-handler'
  | 'module';

export interface SymbolInfo {
  /** sym:<path>#<qualifiedName> */
  id: string;
  name: string;
  qualifiedName: string;
  kind: SymbolKind;
  path: string;
  startLine: number;
  endLine: number;
  exported: boolean;
  signature?: string;
  /** first paragraph of docstring / JSDoc */
  doc?: string;
  parentId?: string;
  /** resolved callee symbol ids */
  calls: string[];
  /** unresolved callee expressions (text) */
  unresolvedCalls: string[];
  isAsync?: boolean;
}

// ---------------------------------------------------------------------------
// Architecture graph (BRD FR-05 .. FR-08)
// ---------------------------------------------------------------------------

export type ArchLevel = 'A0' | 'A1' | 'A2' | 'A3' | 'A4';

export type NodeKind =
  | 'system'
  | 'actor'
  | 'external'
  | 'client'
  | 'service'
  | 'worker'
  | 'cli'
  | 'library'
  | 'pipeline'
  | 'notebook'
  | 'datastore'
  | 'cache'
  | 'queue'
  | 'ai-service'
  | 'component'
  | 'crosscutting'
  | 'test-suite'
  | 'config'
  | 'deployment'
  | 'file'
  | 'class'
  | 'function'
  | 'endpoint'
  | 'job';

export type Layer =
  | 'actor'
  | 'interface'
  | 'application'
  | 'domain'
  | 'data'
  | 'ai'
  | 'infrastructure'
  | 'external'
  | 'crosscutting'
  | 'test'
  | 'tooling';

export interface ArchNode {
  id: string;
  kind: NodeKind;
  level: ArchLevel;
  name: string;
  /** primary navigational parent (containment) */
  parentId: string | null;
  /** additional legitimate parents/views (cross-cutting membership) */
  alsoIn: string[];
  layer: Layer;
  /** one-sentence role ("What is it?") */
  summary: string;
  /** documented purpose (from README/docstring) if any, labelled as documented */
  documented?: { text: string; ref: SourceRef };
  /** optional AI-written summary (only when AI enrichment ran); never replaces the deterministic summary or upgrades evidence */
  aiSummary?: { text: string; model: string; generatedAt: string; refs: SourceRef[] };
  tags: string[];
  /** technology ids used by this node */
  technologies: string[];
  /** concept ids relevant to this node */
  concepts: string[];
  /** files belonging to this node (for A1/A2/A3) */
  files: string[];
  /** symbol ids belonging to this node (A3 files) */
  symbols: string[];
  evidence: Evidence;
  /** 0..1 */
  confidence: number;
  /** number of direct children (for collapsed counts) */
  childCount: number;
  /** total descendant files (for collapsed counts) */
  fileCount: number;
  /** external system whose implementation is not in the snapshot */
  external: boolean;
  /** flow ids this node participates in */
  flows: string[];
  /** entry point ids hosted here */
  entryPoints: string[];
  /** test files that exercise this node, when detectable */
  tests: string[];
}

export type EdgeKind =
  | 'imports'
  | 'calls'
  | 'http'
  | 'reads'
  | 'writes'
  | 'publishes'
  | 'consumes'
  | 'renders'
  | 'configures'
  | 'depends-on'
  | 'tests'
  | 'deploys'
  | 'uses'
  | 'invokes-ai'
  | 'schedules'
  | 'interacts';

export interface ArchEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  label: string;
  /** what crosses the boundary and why */
  description: string;
  protocol?: string;
  /** data / payload description if known */
  data?: string;
  async: boolean;
  crossCutting: boolean;
  /** number of underlying source references aggregated in this edge */
  weight: number;
  evidence: Evidence;
  confidence: number;
  flows: string[];
  /** set when this edge is an aggregation of lower-level edges */
  aggregatedFrom?: number;
}

// ---------------------------------------------------------------------------
// Entry points and flows (BRD FR-09)
// ---------------------------------------------------------------------------

export type EntryPointKind =
  | 'http-route'
  | 'ui-event'
  | 'cli'
  | 'main'
  | 'script'
  | 'job'
  | 'event-consumer'
  | 'notebook'
  | 'test'
  | 'library-export';

export interface EntryPoint {
  id: string;
  kind: EntryPointKind;
  name: string;
  /** e.g. "POST /api/tasks" */
  method?: string;
  route?: string;
  ref: SourceRef;
  /** node hosting the entry point (usually a file or symbol node) */
  nodeId: string;
  /** significant entry points must be mapped or carry unmappedReason */
  significant: boolean;
  flowId: string | null;
  unmappedReason: string | null;
}

export type FlowStepKind =
  | 'trigger'
  | 'call'
  | 'request'
  | 'validate'
  | 'decision'
  | 'transform'
  | 'read'
  | 'write'
  | 'return'
  | 'error'
  | 'async-handoff'
  | 'render'
  | 'external-call'
  | 'loop'
  | 'unresolved';

export interface FlowTransition {
  stepId: string;
  kind: 'normal' | 'branch' | 'error' | 'async' | 'loop';
  /** branch condition as written in source, when known */
  condition?: string;
}

export interface FlowStep {
  id: string;
  /** display order in the primary path; branch-only steps continue numbering */
  index: number;
  title: string;
  description: string;
  kind: FlowStepKind;
  /** node performing this step (symbol, file or component) */
  nodeId: string;
  /** component-level node for canvas highlighting */
  componentId: string | null;
  fromNodeId?: string;
  edgeId?: string;
  ref?: SourceRef;
  inputs?: string;
  outputs?: string;
  stateChanges?: string;
  /** illustrative only - never presented as actual data */
  example?: { input?: string; output?: string };
  next: FlowTransition[];
  /** ids of steps that can be expanded inside this step (internal calls) */
  substeps: string[];
  /** true when this step only exists inside an expanded parent */
  isSubstep: boolean;
  concepts: string[];
  evidence: Evidence;
}

export interface Flow {
  id: string;
  /** business-facing name, e.g. "Create a task" */
  name: string;
  purpose: string;
  /** technical name, e.g. "POST /api/tasks" */
  technicalName: string;
  category: 'user-action' | 'api' | 'cli' | 'job' | 'pipeline' | 'event' | 'startup' | 'test' | 'other';
  trigger: { kind: EntryPointKind; description: string; ref?: SourceRef };
  entryPointId: string | null;
  actors: string[];
  preconditions: string[];
  /** node ids participating, in order of first appearance */
  participants: string[];
  /** component ids participating (for canvas highlight) */
  componentIds: string[];
  steps: FlowStep[];
  startStepId: string;
  evidence: Evidence;
  status: 'mapped' | 'partial';
  /** explicit gaps: unresolved dynamic dispatch, unavailable branches, external black boxes */
  gaps: string[];
  hasErrorPath: boolean;
  hasAsync: boolean;
}

// ---------------------------------------------------------------------------
// Technologies and concepts (BRD FR-11)
// ---------------------------------------------------------------------------

export type TechCategory =
  | 'language'
  | 'framework'
  | 'library'
  | 'database'
  | 'infrastructure'
  | 'tool'
  | 'protocol'
  | 'ai'
  | 'testing'
  | 'build'
  | 'pattern';

export type DependencyScope = 'runtime' | 'build' | 'test' | 'dev' | 'unknown';

export interface TechnologyInstance {
  id: string;
  name: string;
  category: TechCategory;
  version: string | null;
  /** listed in a manifest */
  declared: boolean;
  /** actually referenced from analyzed source */
  used: boolean;
  scope: DependencyScope;
  declaredIn: SourceRef[];
  usageSites: SourceRef[];
  nodeIds: string[];
  conceptIds: string[];
  /** documented reason it was chosen, if any (README etc.) */
  documentedRationale?: { text: string; ref: SourceRef };
  /** "declared but not referenced", "referenced but not declared", ... */
  notes: string[];
}

export type Depth = 0 | 1 | 2 | 3 | 4 | 5;

export const DEPTH_LABELS: Record<Depth, string> = {
  0: 'D0 Intuition',
  1: 'D1 Role in this project',
  2: 'D2 Practical implementation',
  3: 'D3 Mechanism',
  4: 'D4 Foundations',
  5: 'D5 Expert trade-offs',
};

export type ConceptCategory =
  | 'language'
  | 'web'
  | 'backend'
  | 'frontend'
  | 'data'
  | 'database'
  | 'ai-ml'
  | 'statistics'
  | 'distributed-systems'
  | 'devops'
  | 'security'
  | 'testing'
  | 'programming-fundamentals'
  | 'math'
  | 'architecture';

export interface ConceptReference {
  title: string;
  url: string;
  /** official docs vs other reliable reference */
  kind: 'official' | 'reference';
}

export interface Concept {
  id: string;
  name: string;
  aliases: string[];
  category: ConceptCategory;
  /** one-line definition */
  summary: string;
  /** general-knowledge depth content (markdown). Missing depth => not meaningful (see depthNotes) */
  depths: Partial<Record<Depth, string>>;
  /** explanation when a depth is not meaningful for this concept */
  depthNotes?: Partial<Record<Depth, string>>;
  prerequisites: string[];
  related: string[];
  alternatives: string[];
  misconceptions: string[];
  tradeoffs: string[];
  failureModes: string[];
  references: ConceptReference[];
  /** curated multiple-choice checks, general knowledge */
  checks: ConceptCheck[];
  source: 'curated' | 'ai';
}

export interface ConceptCheck {
  id: string;
  prompt: string;
  options: string[];
  /** index into options */
  answerIndex: number;
  explanation: string;
  depth: Depth;
}

/** Project-specific application of a concept */
export interface ConceptInstance {
  conceptId: string;
  revisionId: string;
  /** how this concept appears in this project (repo-specific, evidence-backed) */
  role: string;
  nodeIds: string[];
  technologyIds: string[];
  refs: SourceRef[];
  evidence: Evidence;
}

// ---------------------------------------------------------------------------
// Overview and lenses
// ---------------------------------------------------------------------------

export interface ProjectOverview {
  revisionId: string;
  /** plain-language purpose */
  purpose: string;
  purposeEvidence: Evidence;
  capabilities: { name: string; flowId: string | null; evidence: Evidence }[];
  archetype: string[];
  stack: string[];
  recommendedStart: { label: string; reason: string; target: NavTarget }[];
  readmePath: string | null;
}

export type LensId =
  | 'system'
  | 'flow'
  | 'data'
  | 'dependency'
  | 'deployment'
  | 'schema'
  | 'state'
  | 'knowledge'
  | 'change';

export interface LensAvailability {
  lens: LensId;
  applicable: boolean;
  /** why not applicable / limited */
  reason?: string;
  priority: 'P0' | 'P1';
}

// ---------------------------------------------------------------------------
// The full analysis result for one revision
// ---------------------------------------------------------------------------

export interface AnalysisBundle {
  analysisVersion: string;
  revisionId: string;
  projectName: string;
  inventory: InventoryFile[];
  symbols: SymbolInfo[];
  nodes: ArchNode[];
  edges: ArchEdge[];
  entryPoints: EntryPoint[];
  flows: Flow[];
  technologies: TechnologyInstance[];
  conceptInstances: ConceptInstance[];
  coverage: CoverageLedger;
  overview: ProjectOverview;
  lenses: LensAvailability[];
  issues: AnalysisIssue[];
  /** deployment/runtime configuration facts (Dockerfile, compose, CI) */
  deployment: DeploymentFacts;
  /** data model facts (SQL tables, ORM models) */
  dataModel: DataModelFacts;
}

export interface DeploymentFacts {
  units: {
    id: string;
    name: string;
    kind: 'container' | 'compose-service' | 'ci-job' | 'process' | 'scheduled-job' | 'serverless' | 'other';
    image?: string;
    ports: string[];
    env: string[];
    dependsOn: string[];
    ref: SourceRef;
    /** configuration only - not observed deployment */
    note: string;
  }[];
}

export interface DataModelFacts {
  entities: {
    id: string;
    name: string;
    kind: 'table' | 'model' | 'schema' | 'document' | 'dataframe';
    fields: { name: string; type?: string; key?: 'primary' | 'foreign'; references?: string }[];
    ref: SourceRef;
  }[];
  relations: { from: string; to: string; label: string; ref?: SourceRef }[];
}

// ---------------------------------------------------------------------------
// Navigation targets (used by recommendations, Q&A jumps, lessons, bookmarks)
// ---------------------------------------------------------------------------

export type NavTarget =
  | { type: 'node'; nodeId: string; lens?: LensId }
  | { type: 'edge'; edgeId: string }
  | { type: 'flow'; flowId: string; stepId?: string }
  | { type: 'code'; path: string; startLine?: number; endLine?: number }
  | { type: 'concept'; conceptId: string; depth?: Depth }
  | { type: 'lesson'; pathId: string; lessonId: string }
  | { type: 'coverage'; section?: string }
  | { type: 'home' };

// ---------------------------------------------------------------------------
// Learner profile, learning, mastery (BRD FR-12 .. FR-14)
// ---------------------------------------------------------------------------

export type Goal = 'understand-app' | 'learn-stack' | 'trace-feature' | 'maintain-debug' | 'explain-project' | 'prepare-change';

export type Familiarity = 'none' | 'some' | 'comfortable' | 'expert';

export type ExplanationStyle = 'analogy' | 'balanced' | 'formal';

export type UiLanguage = 'en' | 'zh-Hant';

export interface LearnerProfile {
  goals: Goal[];
  /** global starting depth */
  globalDepth: Depth;
  /** domain (ConceptCategory) -> depth override */
  domainDepth: Partial<Record<ConceptCategory, Depth>>;
  /** concept id -> depth override (highest precedence after per-explanation choice) */
  conceptDepth: Record<string, Depth>;
  /** project id -> depth override */
  projectDepth: Record<string, Depth>;
  /** self-reported familiarity by topic (concept category or concept id) */
  familiarity: Record<string, Familiarity>;
  comfortWithCode: Familiarity;
  comfortWithMath: Familiarity;
  style: ExplanationStyle;
  language: UiLanguage;
  studyMinutesPerWeek: number | null;
  onboardingSkipped: boolean;
  onboardingCompleted: boolean;
  updatedAt: string;
}

export type MasteryState = 'not-explored' | 'explored' | 'self-reported' | 'practiced' | 'demonstrated' | 'needs-review';

export interface MasteryRecord {
  /** concept id or "project:<projectId>:<nodeId|flowId>" for project-specific mastery */
  subjectId: string;
  projectId: string | null;
  state: MasteryState;
  /** human-readable assessment basis: "Correct answers on 2 deterministic checks" */
  basis: string;
  attempts: number;
  correct: number;
  updatedAt: string;
  /** revision the evidence belongs to (project-specific mastery) */
  revisionId: string | null;
  /** spaced review: when this subject is next due for a short review (ISO), null when not scheduled */
  nextReviewAt?: string | null;
  /** spaced review: current interval in days (grows after successful reviews) */
  reviewIntervalDays?: number | null;
}

/** A user-defined display name for an architecture node (never changes code or generated facts). */
export interface NodeAlias {
  projectId: string;
  nodeId: string;
  alias: string;
  /** optional user note explaining the alias */
  note: string | null;
  createdAt: string;
  updatedAt: string;
  /** always 'user' — aliases are user annotations, distinct from generated/source facts */
  author: 'user';
}

export type CheckKind = 'multiple-choice' | 'locate-code' | 'order-steps' | 'predict' | 'self-explain' | 'identify-component';

/** Client-visible check (answer never included) */
export interface PracticeCheck {
  id: string;
  kind: CheckKind;
  prompt: string;
  options?: string[];
  /** order-steps: items to arrange (shuffled) */
  items?: { id: string; label: string }[];
  /** self-explain rubric points the user checks themselves against */
  rubric?: string[];
  hints: string[];
  conceptId?: string;
  nodeId?: string;
  flowId?: string;
  /** evaluation method disclosed to the user */
  evaluation: 'deterministic' | 'rubric-self-assessed' | 'ai-graded';
  depth: Depth;
}

export interface CheckAnswer {
  /** multiple-choice / predict / identify-component: option index */
  optionIndex?: number;
  /** order-steps: ordered item ids */
  order?: string[];
  /** locate-code: chosen location */
  location?: { path: string; line: number };
  /** self-explain: free text + rubric points the user claims to have covered */
  text?: string;
  rubricCovered?: number[];
}

export interface CheckResult {
  checkId: string;
  correct: boolean | null;
  /** null for ungraded/self-assessed */
  score: number | null;
  feedback: string;
  /** misconception correction, if any */
  misconception?: string;
  evidence: SourceRef[];
  evaluation: PracticeCheck['evaluation'];
  /** disclosed uncertainty for AI/rubric grading */
  uncertainty?: string;
  mastery: MasteryRecord | null;
}

export interface Lesson {
  id: string;
  title: string;
  objective: string;
  /** clearly approximate */
  estimatedMinutes: number;
  kind: 'tour' | 'component' | 'flow' | 'concept' | 'practice' | 'debug' | 'change';
  prerequisites: string[];
  /** markdown body: explanation + example (illustrative examples labelled) */
  body: string;
  targets: NavTarget[];
  evidence: SourceRef[];
  checkIds: string[];
  conceptIds: string[];
}

export interface LearningPath {
  id: string;
  projectId: string;
  revisionId: string;
  goal: Goal;
  title: string;
  description: string;
  lessons: Lesson[];
  generatedBy: 'deterministic' | 'ai';
  /** why lessons were included/skipped (e.g. "Skipped HTTP basics: you marked web as comfortable") */
  rationale: string[];
  createdAt: string;
}

export interface LessonProgress {
  pathId: string;
  lessonId: string;
  status: 'not-started' | 'in-progress' | 'completed' | 'skipped';
  updatedAt: string;
}

export interface Recommendation {
  id: string;
  label: string;
  reason: string;
  target: NavTarget;
  dismissible: boolean;
}

// ---------------------------------------------------------------------------
// Explanations and Q&A (BRD FR-15, FR-16)
// ---------------------------------------------------------------------------

export type ClaimType = 'repo-fact' | 'general' | 'inference' | 'unknown' | 'documented' | 'illustrative';

export interface AnswerBlock {
  type: ClaimType;
  /** markdown text (rendered without raw HTML) */
  text: string;
  refs: SourceRef[];
}

export type ExplainSubject =
  | { type: 'node'; nodeId: string }
  | { type: 'edge'; edgeId: string }
  | { type: 'flow-step'; flowId: string; stepId: string }
  | { type: 'code'; path: string; startLine: number; endLine: number }
  | { type: 'concept'; conceptId: string };

export type ExplainVariant = 'default' | 'simpler' | 'deeper' | 'concrete' | 'formal' | 'shorter' | 'math' | 'line-by-line';

export interface Explanation {
  subject: ExplainSubject;
  depth: Depth;
  variant: ExplainVariant;
  language: UiLanguage;
  title: string;
  blocks: AnswerBlock[];
  /** navigation jumps relevant to this explanation */
  jumps: { label: string; target: NavTarget }[];
  /** prerequisite concepts to open */
  prerequisites: string[];
  /** 'ai' when a model produced it; 'offline' when composed from analysis facts and curated content */
  mode: 'ai' | 'offline';
  /** honest note about mode, e.g. "Composed from static analysis facts; no AI model was used." */
  modeNote: string;
  cached: boolean;
  revisionId: string;
  generatedAt: string;
  /** citations that failed validation were removed; count disclosed */
  droppedCitations: number;
}

export type AskScope =
  | { type: 'project' }
  | { type: 'node'; nodeId: string }
  | { type: 'edge'; edgeId: string }
  | { type: 'flow'; flowId: string; stepId?: string }
  | { type: 'code'; path: string; startLine?: number; endLine?: number }
  | { type: 'concept'; conceptId: string }
  | { type: 'lesson'; pathId: string; lessonId: string };

export interface Answer {
  id: string;
  question: string;
  scope: AskScope;
  depth: Depth;
  blocks: AnswerBlock[];
  jumps: { label: string; target: NavTarget }[];
  followUps: string[];
  mode: 'ai' | 'offline';
  modeNote: string;
  /** true when the snapshot does not contain enough evidence */
  undetermined: boolean;
  revisionId: string;
  createdAt: string;
  droppedCitations: number;
}

// ---------------------------------------------------------------------------
// Personal workspace (BRD FR-18)
// ---------------------------------------------------------------------------

export interface Bookmark {
  id: string;
  projectId: string;
  revisionId: string;
  label: string;
  target: NavTarget;
  /** app-internal URL to restore the exact view */
  url: string;
  createdAt: string;
  /** computed: target no longer exists in the active revision */
  stale?: boolean;
}

export interface Note {
  id: string;
  projectId: string;
  revisionId: string;
  target: NavTarget | null;
  body: string;
  createdAt: string;
  updatedAt: string;
  stale?: boolean;
  /** user annotation, never mixed with generated facts */
  author: 'user';
}

export interface Feedback {
  id: string;
  projectId: string;
  revisionId: string;
  target: NavTarget | null;
  kind: 'inaccurate' | 'missing' | 'confusing' | 'reanalyze' | 'other';
  message: string;
  sourcePointer: { path: string; startLine?: number; endLine?: number } | null;
  status: 'open' | 'reviewed' | 'resolved';
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Revision diff (BRD FR-17, P1)
// ---------------------------------------------------------------------------

export interface RevisionDiff {
  projectId: string;
  fromRevisionId: string;
  toRevisionId: string;
  files: { added: string[]; removed: string[]; changed: string[] };
  nodes: { added: string[]; removed: string[]; changed: string[] };
  edges: { added: string[]; removed: string[] };
  flows: { added: string[]; removed: string[]; changed: string[] };
  technologies: { added: string[]; removed: string[] };
  entryPoints: { added: string[]; removed: string[] };
  /** concepts newly relevant in the new revision */
  newConcepts: string[];
  /** mastery records flagged needs-review because linked entities changed */
  reviewFlags: { subjectId: string; reason: string }[];
  /** possible renames (uncertain) */
  possibleRenames: { from: string; to: string; similarity: number }[];
  summary: string[];
}

// ---------------------------------------------------------------------------
// Settings, AI provider, usage (BRD sections 16, 17)
// ---------------------------------------------------------------------------

export interface AiSettings {
  /** master switch; external calls only when enabled AND configured AND project consented */
  enabled: boolean;
  provider: 'anthropic' | 'none';
  model: string;
  /** whether a credential is available (never the credential itself) */
  credentialConfigured: boolean;
  /** where the credential comes from */
  credentialSource: 'env' | 'settings' | 'none';
  /** USD cap for estimated spend per calendar month; null = no cap (still metered) */
  monthlySpendCapUsd: number | null;
  /** max AI calls during one analysis job */
  maxCallsPerAnalysis: number;
  /** user acknowledged the data-handling disclosure */
  disclosureAccepted: boolean;
}

export interface UsageSummary {
  month: string;
  aiCalls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  capUsd: number | null;
  byProject: { projectId: string; name: string; calls: number; estimatedCostUsd: number }[];
  cacheHits: number;
}

/** GitHub access for private repositories (read-only token supplied by the user) */
export interface GitHubAccessSettings {
  /** a token is available (never the token itself) */
  tokenConfigured: boolean;
  tokenSource: 'env' | 'settings' | 'none';
  /** GitHub login the token belongs to, when last verified */
  login: string | null;
}

export interface AppSettings {
  ai: AiSettings;
  /** optional for backwards compatibility with older servers */
  github?: GitHubAccessSettings;
  /** effective import limits of this server (so clients can apply the same limits before uploading) */
  limits?: { maxFiles: number; maxTotalBytes: number; maxFileBytes: number; maxUploadBytes: number; maxArchiveEntries: number };
  theme: 'system' | 'light' | 'dark';
  reducedMotion: boolean;
  /** local mode allows importing from a server-side filesystem path */
  allowLocalPathImport: boolean;
  dataDir: string;
  version: string;
}
