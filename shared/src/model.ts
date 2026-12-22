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
  /** notebooks: the cell and the line inside it, which is what the reader sees in Jupyter */
  cell?: number;
  cellLine?: number;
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
  /** when its stored result was written; changes when the version is read again, so it belongs in every cache key */
  analyzedAt?: string | null;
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
  tags: string[];
  /** technology ids used by this node */
  technologies: string[];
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
  /** position of the fact it was made from in its list of the file (routes, uiHandlers, cliCommands, jobs): two controls can share a line */
  factIndex?: number;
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
  evidence: Evidence;
}

export type FlowGapKind =
  | 'display-limit'
  | 'same-line-branches'
  | 'shared-handler'
  | 'callback-param'
  | 'runtime-url'
  | 'ambiguous-call'
  | 'dynamic-dispatch'
  | 'unresolved-call'
  | 'no-server-match'
  | 'missing-definition';
export interface FlowGap {
  kind: FlowGapKind;
  text: string;
  ref?: SourceRef;
}
/** gaps that mean a step of the code is missing; the others describe the drawing or name what the caller decides */
export const FLOW_GAP_MISSING: ReadonlySet<FlowGapKind> = new Set<FlowGapKind>(['runtime-url', 'ambiguous-call', 'dynamic-dispatch', 'unresolved-call', 'no-server-match', 'missing-definition']);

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
  /** 'partial' only when a step is missing (see FLOW_GAP_MISSING), never because of a note about the drawing */
  status: 'mapped' | 'partial';
  /** explicit gaps: unresolved dynamic dispatch, unavailable branches, external black boxes */
  gaps: string[];
  /** the same gaps with their kind and place */
  gapDetails?: FlowGap[];
  /** the same walk as a plain list, in the words of "What it can do"; not limited in length */
  outline?: { steps: import('./insight.js').DoorStep[]; helperSteps: number };
  hasErrorPath: boolean;
  hasAsync: boolean;
}

// ---------------------------------------------------------------------------
// Technologies (BRD FR-11)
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
  /** "declared but not referenced", "referenced but not declared", ... */
  notes: string[];
}

export type Depth = 0 | 1 | 2 | 3 | 4 | 5;

// ---------------------------------------------------------------------------
// Overview and lenses
// ---------------------------------------------------------------------------

export interface ProjectOverview {
  revisionId: string;
  /** the one-line description the author wrote in a package file; '' when there is none */
  purpose: string;
  stack: string[];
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
  coverage: CoverageLedger;
  overview: ProjectOverview;
  lenses: LensAvailability[];
  issues: AnalysisIssue[];
  /** deployment/runtime configuration facts (Dockerfile, compose, CI) */
  deployment: DeploymentFacts;
  /** data model facts (SQL tables, ORM models) */
  dataModel: DataModelFacts;
  /** plain-facts surfaces (insight.ts); absent in results stored by CodeAtlas before analysis version 2 */
  insight?: {
    about: import('./insight.js').ProjectAbout;
    map: import('./insight.js').StartMap;
    doors: import('./insight.js').Door[];
    twins: import('./insight.js').TwinServers[];
    facts: import('./insight.js').ProjectFacts;
    reading: import('./insight.js').ReadingReport;
    /** per file: kind, how it was read, one fact line */
    files: import('./insight.js').ReadingResponse['files'];
  };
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
// Navigation targets (used by search results, answers, and what was kept with an earlier CodeAtlas)
// ---------------------------------------------------------------------------

export type NavTarget =
  | { type: 'node'; nodeId: string; lens?: LensId }
  | { type: 'edge'; edgeId: string }
  | { type: 'flow'; flowId: string; stepId?: string }
  | { type: 'code'; path: string; startLine?: number; endLine?: number }
  | { type: 'concept'; conceptId: string; depth?: Depth }
  | { type: 'coverage'; section?: string }
  | { type: 'home' };

// ---------------------------------------------------------------------------
// How texts are written for the reader (BRD FR-12)
// ---------------------------------------------------------------------------

export type ExplanationStyle = 'analogy' | 'balanced' | 'formal';

export type UiLanguage = 'en' | 'zh-Hant';

/** An older CodeAtlas stored more about the reader (goals, familiarity, depths per topic); those values stay in the database, unread. */
export interface LearnerProfile {
  /** global starting depth */
  globalDepth: Depth;
  /** project id -> depth override */
  projectDepth: Record<string, Depth>;
  style: ExplanationStyle;
  language: UiLanguage;
  updatedAt: string;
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
  | { type: 'code'; path: string; startLine: number; endLine: number };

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
  /** 'offline': kept from an earlier CodeAtlas, put together without a model */
  mode: 'ai' | 'offline';
  /** which model wrote it, and whether the code has changed since */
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
  /** only in conversations of an earlier CodeAtlas */
  | { type: 'concept'; conceptId: string };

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
  /** user acknowledged the data-handling disclosure */
  disclosureAccepted: boolean;
  /** can AI be used, and what is the next step (for the app as a whole; a project's own answer is in AiStateResponse) */
  access?: import('./insight.js').AiAccessInfo;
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
