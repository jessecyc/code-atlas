/**
 * HTTP API contract between the CodeAtlas server and web client.
 * All endpoints are JSON under /api unless noted. Errors use ApiError.
 *
 * Revision-scoped endpoints take `:rev` which is a revision id or the literal "active".
 * Every project-scoped route MUST verify the project belongs to the caller's workspace
 * (single local workspace "local" in local mode) and that the revision belongs to the project.
 */

import type {
  AiSettings,
  AnalysisJob,
  Answer,
  AppSettings,
  ArchEdge,
  ArchNode,
  AskScope,
  Bookmark,
  CheckAnswer,
  CheckResult,
  Concept,
  ConceptInstance,
  CoverageLedger,
  DataModelFacts,
  DeploymentFacts,
  Depth,
  EntryPoint,
  ExplainSubject,
  ExplainVariant,
  Explanation,
  ExplanationStyle,
  Feedback,
  Flow,
  Goal,
  InventoryFile,
  LearnerProfile,
  LearningPath,
  LensAvailability,
  LensId,
  LessonProgress,
  MasteryRecord,
  NavTarget,
  Note,
  PracticeCheck,
  Project,
  ProjectOverview,
  Recommendation,
  Revision,
  RevisionDiff,
  SourceRef,
  SymbolInfo,
  TechnologyInstance,
  UiLanguage,
  UsageSummary,
} from './model.js';

export interface ApiError {
  error: {
    code: string;
    message: string;
    /** actionable recovery hint */
    recovery?: string;
    details?: unknown;
  };
}

// ---------------------------------------------------------------------------
// Health / meta
// ---------------------------------------------------------------------------

/** GET /api/health */
export interface HealthResponse {
  ok: true;
  version: string;
  analysisVersion: string;
  parsers: Record<string, { available: boolean; detail: string }>;
  ai: { enabled: boolean; configured: boolean; model: string };
  mode: 'local';
  /** hash of the folder this copy runs from; lets the starter recognise its own server */
  folderId?: string;
}

/** GET /api/demos */
export interface DemoInfo {
  id: string;
  name: string;
  description: string;
  archetype: string;
  fileCount: number;
  /** optional: selectable versions (refresh with { ref } to import another version) */
  versions?: { ref: string; label: string }[];
}

// ---------------------------------------------------------------------------
// Projects and import (FR-01, FR-02)
// ---------------------------------------------------------------------------

/** GET /api/projects?archived=true|false */
export interface ProjectListResponse {
  projects: ProjectSummary[];
}

export interface ProjectSummary extends Project {
  activeRevision: Revision | null;
  latestJob: AnalysisJob | null;
}

/**
 * POST /api/projects/import (application/json) for github | local-path | demo
 * POST /api/projects/import (multipart/form-data) for zip | folder:
 *   fields: kind ("zip" | "folder"), name?, ignorePatterns? (newline separated), aiConsent? ("true")
 *   zip: one file field "archive"
 *   folder: many file fields "files" whose filename is the relative path (webkitRelativePath)
 */
export interface ImportJsonRequest {
  kind: 'github' | 'local-path' | 'demo';
  /** github: any github.com repository URL, incl. /tree/<ref>/<sub/folder> and /blob/<ref>/<file> links */
  url?: string;
  ref?: string;
  path?: string;
  demoId?: string;
  name?: string;
  ignorePatterns?: string[];
  aiConsent?: boolean;
  /** analyze only this sub-folder (github / local-path); derived from a /tree/<ref>/<dir> URL when omitted */
  subdir?: string;
}

/** GET /api/github/status - whether a GitHub token is configured and whom it belongs to (never the token) */
export interface GitHubStatusResponse {
  configured: boolean;
  source: 'env' | 'settings' | 'none';
  /** verified against GitHub (GET /user) */
  login: string | null;
  /** problem verifying the token, with recovery text */
  error: { code: string; message: string; recovery?: string } | null;
}

/** GET /api/github/repos?q=&page= - repositories the user's token grants read access to (explicit selection) */
export interface GitHubRepoSummary {
  fullName: string;
  /** https://github.com/<owner>/<repo> */
  url: string;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  updatedAt: string | null;
}
export interface GitHubReposResponse {
  repos: GitHubRepoSummary[];
  /** more results exist than were returned */
  hasMore: boolean;
}

export interface ImportResponse {
  project: Project;
  revision: Revision | null;
  job: AnalysisJob;
}

/** GET /api/projects/:id */
export interface ProjectDetailResponse {
  project: Project;
  revisions: Revision[];
  activeRevision: Revision | null;
  latestJob: AnalysisJob | null;
}

/** PATCH /api/projects/:id */
export interface ProjectPatchRequest {
  name?: string;
  archived?: boolean;
  ignorePatterns?: string[];
  aiConsent?: boolean;
  lastView?: string;
}

/** DELETE /api/projects/:id -> DeleteResponse */
export interface DeleteResponse {
  deleted: true;
  /** what was removed */
  removed: string[];
  /** honest limitations, e.g. data previously sent to an AI provider */
  limitations: string[];
}

/** POST /api/projects/:id/refresh  { ref?: string } (multipart for zip/folder sources, same fields as import) */
export interface RefreshRequest {
  ref?: string;
  /** github: ignore the stored ref and use the repository's current default branch */
  useDefaultBranch?: boolean;
  /** github/local-path: change the analyzed sub-folder; null = whole repository/folder; omitted = keep */
  subdir?: string | null;
}

/** POST /api/settings/ai/test - one tiny request to the configured provider to verify key, model and network */
export interface AiTestResponse {
  ok: boolean;
  model: string;
  latencyMs: number | null;
  /** token usage and estimated cost of the test request (it is billed, tiny) */
  usage: { inputTokens: number; outputTokens: number; estimatedCostUsd: number } | null;
  error: { code: string; message: string; recovery?: string } | null;
}

/** GET /api/projects/:id/aliases -> AliasesResponse ; PUT /api/projects/:id/aliases/:nodeId AliasUpsert -> NodeAlias ; DELETE -> { ok: true } */
export interface AliasesResponse {
  aliases: import('./model.js').NodeAlias[];
}
export interface AliasUpsert {
  alias: string;
  note?: string | null;
}

/** GET /api/projects/:id/jobs/:jobId -> AnalysisJob
 *  POST /api/projects/:id/jobs/:jobId/cancel -> AnalysisJob
 *  POST /api/projects/:id/jobs/:jobId/retry -> ImportResponse */

/** DELETE /api/projects/:id/revisions/:revisionId -> DeleteResponse (cannot delete the only/active revision) */
/** POST /api/projects/:id/revisions/:revisionId/activate -> ProjectDetailResponse */

// ---------------------------------------------------------------------------
// Revision-scoped analysis (FR-03 .. FR-11)
// ---------------------------------------------------------------------------

/** GET /api/projects/:id/revisions/:rev/overview */
export interface OverviewResponse {
  project: Project;
  revision: Revision;
  overview: ProjectOverview;
  coverage: CoverageLedger;
  lenses: LensAvailability[];
  /** high-level counts */
  counts: { nodes: number; edges: number; flows: number; entryPoints: number; technologies: number; concepts: number; files: number; symbols: number };
  topTechnologies: TechnologyInstance[];
  flows: FlowSummary[];
  recommendations: Recommendation[];
  /** true when this revision is not the active (latest analyzed) one */
  isStale: boolean;
}

export interface FlowSummary {
  id: string;
  name: string;
  technicalName: string;
  category: Flow['category'];
  stepCount: number;
  status: Flow['status'];
  hasErrorPath: boolean;
  hasAsync: boolean;
  componentIds: string[];
}

/**
 * GET /api/projects/:id/revisions/:rev/architecture
 * Returns nodes at levels A0..A3 (files included, symbols excluded) and edges between them.
 * Symbols are fetched per file via /nodes/:nodeId.
 * For very large repos the server may omit A3 file nodes (filesOmitted=true) and
 * the client fetches children with ?parent=<nodeId>.
 */
export interface ArchitectureResponse {
  revisionId: string;
  nodes: ArchNode[];
  edges: ArchEdge[];
  filesOmitted: boolean;
  /** node ids that are cross-cutting (auth, logging, config, tests) */
  crossCutting: string[];
}

/** GET /api/projects/:id/revisions/:rev/architecture/children?parent=<nodeId> */
export interface ChildrenResponse {
  parentId: string;
  nodes: ArchNode[];
  edges: ArchEdge[];
}

/** GET /api/projects/:id/revisions/:rev/lens/:lens */
export interface LensResponse {
  lens: LensId;
  applicable: boolean;
  reason?: string;
  nodes: ArchNode[];
  edges: ArchEdge[];
  /** lens-specific payloads */
  deployment?: DeploymentFacts;
  dataModel?: DataModelFacts;
  /** knowledge lens: concept nodes and their links */
  concepts?: { concept: ConceptSummary; nodeIds: string[]; mastery: MasteryRecord | null }[];
  notes: string[];
}

/** GET /api/projects/:id/revisions/:rev/nodes/:nodeId  (nodeId URL-encoded) */
export interface NodeDetailResponse {
  node: ArchNode;
  parent: ArchNode | null;
  /** breadcrumb from system root to this node */
  breadcrumb: { id: string; name: string; level: ArchNode['level'] }[];
  children: ArchNode[];
  incoming: { edge: ArchEdge; node: ArchNode }[];
  outgoing: { edge: ArchEdge; node: ArchNode }[];
  flows: FlowSummary[];
  technologies: TechnologyInstance[];
  concepts: ConceptSummary[];
  symbols: SymbolInfo[];
  entryPoints: EntryPoint[];
  tests: string[];
  /** inspector sections (FR-08); each may be 'unavailable' when evidence is lacking */
  sections: InspectorSection[];
  /** dependents (transitive, bounded) for impact analysis */
  impact: { nodeId: string; name: string; distance: number; via: string }[];
}

export interface InspectorSection {
  key:
    | 'what'
    | 'why'
    | 'where'
    | 'how'
    | 'relationships'
    | 'technologies'
    | 'risks'
    | 'change-impact'
    | 'verify'
    | 'learn-next';
  title: string;
  status: 'available' | 'unavailable' | 'not-applicable';
  /** reason when unavailable / not applicable */
  reason?: string;
  blocks: { type: import('./model.js').ClaimType; text: string; refs: SourceRef[] }[];
}

/** GET /api/projects/:id/revisions/:rev/edges/:edgeId */
export interface EdgeDetailResponse {
  edge: ArchEdge;
  source: ArchNode;
  target: ArchNode;
  /** underlying lower-level references (call sites, imports) */
  underlying: { description: string; ref: SourceRef }[];
  flows: FlowSummary[];
}

/** GET /api/projects/:id/revisions/:rev/path?from=<nodeId>&to=<nodeId> */
export interface PathResponse {
  found: boolean;
  nodeIds: string[];
  edgeIds: string[];
  message: string;
}

/** GET /api/projects/:id/revisions/:rev/search?q=...&types=node,file,symbol,technology,concept,flow&limit=30 */
export interface SearchResult {
  type: 'node' | 'file' | 'symbol' | 'technology' | 'concept' | 'flow' | 'entry-point';
  id: string;
  label: string;
  detail: string;
  target: NavTarget;
  score: number;
}
export interface SearchResponse {
  query: string;
  results: SearchResult[];
}

/** GET /api/projects/:id/revisions/:rev/flows */
export interface FlowListResponse {
  flows: FlowSummary[];
  entryPoints: EntryPoint[];
}

/** GET /api/projects/:id/revisions/:rev/flows/:flowId */
export interface FlowDetailResponse {
  flow: Flow;
  nodes: ArchNode[];
  edges: ArchEdge[];
}

/** POST /api/projects/:id/revisions/:rev/flows/focus  - user-specified start/end for focused flow analysis */
export interface FocusFlowRequest {
  startNodeId: string;
  endNodeId?: string;
  name?: string;
}

/** GET /api/projects/:id/revisions/:rev/files -> inventory */
export interface FilesResponse {
  files: InventoryFile[];
}

/** GET /api/projects/:id/revisions/:rev/file?path=... */
export interface FileContentResponse {
  revisionId: string;
  path: string;
  file: InventoryFile;
  /** redacted content; null when unavailable (excluded/binary/too large) */
  content: string | null;
  unavailableReason?: string;
  language: string | null;
  symbols: SymbolInfo[];
  /** architecture nodes, flows and concepts referencing ranges of this file */
  annotations: CodeAnnotation[];
  /** immutable external link when known (GitHub commit) */
  externalUrl: string | null;
}

export interface CodeAnnotation {
  startLine: number;
  endLine: number;
  kind: 'node' | 'flow-step' | 'entry-point' | 'concept' | 'route' | 'data-access' | 'http-call' | 'ai-call';
  label: string;
  target: NavTarget;
}

/** GET /api/projects/:id/revisions/:rev/symbols/:symbolId */
export interface SymbolDetailResponse {
  symbol: SymbolInfo;
  callers: SymbolInfo[];
  callees: SymbolInfo[];
  unresolvedCalls: string[];
  nodeId: string | null;
  flows: FlowSummary[];
  imports: { specifier: string; resolvedPath: string | null }[];
}

/** GET /api/projects/:id/revisions/:rev/technologies */
export interface TechnologiesResponse {
  technologies: TechnologyInstance[];
}

/** GET /api/projects/:id/revisions/:rev/concepts */
export interface ProjectConceptsResponse {
  concepts: { concept: ConceptSummary; instance: ConceptInstance | null; mastery: MasteryRecord | null }[];
  /** prerequisite edges among listed + prerequisite concepts */
  graph: { from: string; to: string; kind: 'prerequisite' | 'related' | 'alternative' }[];
}

export interface ConceptSummary {
  id: string;
  name: string;
  category: Concept['category'];
  summary: string;
  prerequisites: string[];
}

/**
 * GET /api/concepts/:conceptId?project=<id>&rev=<rev>
 * Concept card: curated content + project instance (if project given) + mastery.
 */
export interface ConceptDetailResponse {
  concept: Concept;
  instance: ConceptInstance | null;
  mastery: MasteryRecord | null;
  /** effective default depth for this user/concept/project with the rule that decided it */
  effectiveDepth: { depth: Depth; decidedBy: 'concept-override' | 'project-override' | 'domain-override' | 'global' };
  prerequisites: ConceptSummary[];
  dependents: ConceptSummary[];
  related: ConceptSummary[];
  /** checks with answers removed */
  checks: PracticeCheck[];
}

/** GET /api/concepts?q= -> { concepts: ConceptSummary[] } */

/** GET /api/projects/:id/revisions/:rev/coverage */
export interface CoverageResponse {
  coverage: CoverageLedger;
  /** drillable lists */
  excluded: InventoryFile[];
  unsupported: InventoryFile[];
  errors: InventoryFile[];
  unresolved: InventoryFile[];
  unmappedEntryPoints: EntryPoint[];
  partialFlows: FlowSummary[];
  issues: import('./model.js').AnalysisIssue[];
}

/** POST /api/projects/:id/revisions/:rev/reanalyze { scope: { type: 'file', path } | { type: 'node', nodeId } | { type: 'flow', flowId } } -> AnalysisJob */
export interface ReanalyzeRequest {
  scope: { type: 'file'; path: string } | { type: 'node'; nodeId: string } | { type: 'flow'; flowId: string } | { type: 'all' };
}

// ---------------------------------------------------------------------------
// Explanations and Q&A (FR-15, FR-16)
// ---------------------------------------------------------------------------

/** POST /api/projects/:id/revisions/:rev/explain */
export interface ExplainRequest {
  subject: ExplainSubject;
  depth?: Depth;
  variant?: ExplainVariant;
  style?: ExplanationStyle;
  language?: UiLanguage;
}
export type ExplainResponse = Explanation;

/** POST /api/projects/:id/revisions/:rev/ask */
export interface AskRequest {
  question: string;
  scope: AskScope;
  depth?: Depth;
  variant?: ExplainVariant;
  conversationId?: string;
}
export type AskResponse = Answer & { conversationId: string };

/** GET /api/projects/:id/conversations -> { conversations: ConversationSummary[] } */
export interface ConversationSummary {
  id: string;
  title: string;
  scope: AskScope;
  revisionId: string;
  messageCount: number;
  updatedAt: string;
  stale: boolean;
}
/** GET /api/projects/:id/conversations/:cid -> { conversation: ConversationSummary, answers: Answer[] } */

// ---------------------------------------------------------------------------
// Learning (FR-12 .. FR-14)
// ---------------------------------------------------------------------------

/** GET /api/profile -> LearnerProfile ; PUT /api/profile (partial) -> LearnerProfile ; POST /api/profile/reset -> LearnerProfile */
export type ProfilePatch = Partial<Omit<LearnerProfile, 'updatedAt'>>;

/** GET /api/projects/:id/learning/paths -> { paths: LearningPath[], progress: LessonProgress[] } */
export interface LearningPathsResponse {
  paths: LearningPath[];
  progress: LessonProgress[];
}

/** POST /api/projects/:id/learning/paths { goal } -> LearningPath (generated for active revision) */
export interface CreatePathRequest {
  goal: Goal;
}

/** PUT /api/projects/:id/learning/progress { pathId, lessonId, status } -> LessonProgress */
export type LessonProgressUpdate = Pick<LessonProgress, 'pathId' | 'lessonId' | 'status'>;

/** PUT /api/projects/:id/learning/paths/:pathId/order { lessonIds: string[] } -> LearningPath (reorder/skip) */

/** GET /api/projects/:id/checks?subject=<conceptId|nodeId|flowId>&limit= -> { checks: PracticeCheck[] } */
export interface ChecksResponse {
  checks: PracticeCheck[];
}

/** POST /api/projects/:id/checks/:checkId/attempt  CheckAnswer -> CheckResult */
export type AttemptRequest = CheckAnswer;
export type AttemptResponse = CheckResult;

/** GET /api/projects/:id/progress -> { mastery: MasteryRecord[], recommendations: Recommendation[] } */
export interface ProgressResponse {
  mastery: MasteryRecord[];
  recommendations: Recommendation[];
  summary: { tracked: number; explored: number; practiced: number; demonstrated: number; needsReview: number };
  /** spaced review: practiced/demonstrated subjects whose nextReviewAt has passed (oldest first) */
  dueForReview?: MasteryRecord[];
}

/**
 * POST /api/projects/:id/progress/:subjectId { action: 'explored' | 'self-reported' | 'reset' | 'correct' , state? }
 * 'explored' is recorded when the user opens content; it never upgrades to practiced/demonstrated.
 * 'correct' lets the user correct a mistaken state downward/upward with an audit basis.
 */
export interface ProgressUpdateRequest {
  action: 'explored' | 'self-reported' | 'reset' | 'correct';
  state?: MasteryRecord['state'];
  note?: string;
}

/** POST /api/recommendations/:id/dismiss -> { ok: true } */

// ---------------------------------------------------------------------------
// Personal workspace (FR-18)
// ---------------------------------------------------------------------------

/** GET/POST /api/projects/:id/bookmarks ; DELETE /api/projects/:id/bookmarks/:bid */
export interface BookmarkCreate {
  label: string;
  target: NavTarget;
  url: string;
}
/** GET/POST /api/projects/:id/notes ; PUT/DELETE /api/projects/:id/notes/:nid */
export interface NoteCreate {
  target: NavTarget | null;
  body: string;
}

/** POST /api/projects/:id/feedback -> Feedback ; GET /api/projects/:id/feedback -> { feedback: Feedback[] } */
export interface FeedbackCreate {
  target: NavTarget | null;
  kind: Feedback['kind'];
  message: string;
  sourcePointer?: Feedback['sourcePointer'];
}

/** POST /api/projects/:id/export -> text/markdown attachment (or JSON {markdown, includesSnippets}) */
export interface ExportRequest {
  sections: ('overview' | 'architecture' | 'flows' | 'concepts' | 'notes' | 'progress' | 'coverage')[];
  includeSnippets: boolean;
  format: 'markdown' | 'json' | 'mermaid';
  revision?: string;
}
export interface ExportResponse {
  fileName: string;
  mimeType: string;
  content: string;
  includesSnippets: boolean;
  revisionId: string;
}

// ---------------------------------------------------------------------------
// Changes (FR-17)
// ---------------------------------------------------------------------------

/** GET /api/projects/:id/diff?from=<revisionId>&to=<revisionId> -> RevisionDiff */
export type DiffResponse = RevisionDiff;

/** GET /api/projects/:id/diff/file?from=&to=&path= -> { path, before: string|null, after: string|null } */
export interface FileDiffResponse {
  path: string;
  before: string | null;
  after: string | null;
}

// ---------------------------------------------------------------------------
// Settings and usage (sections 16, 17)
// ---------------------------------------------------------------------------

/** GET /api/settings -> AppSettings ; PUT /api/settings (partial) -> AppSettings */
export interface SettingsPatch {
  ai?: Partial<Omit<AiSettings, 'credentialConfigured' | 'credentialSource'>> & {
    /** write-only; stored locally, never returned */
    apiKey?: string | null;
  };
  theme?: AppSettings['theme'];
  reducedMotion?: boolean;
  /** write-only GitHub token for private repositories (null clears it); stored locally, never returned */
  github?: { token?: string | null };
}

/** GET /api/usage -> UsageSummary */
export type UsageResponse = UsageSummary;

/** GET /api/privacy -> data handling description (markdown) and current data inventory */
export interface PrivacyResponse {
  markdown: string;
  dataDir: string;
  stored: { projects: number; revisions: number; files: number; notes: number; conversations: number; cachedExplanations: number };
  externalCalls: { enabled: boolean; provider: string; model: string; sentDataDescription: string };
}

// ---------------------------------------------------------------------------
// Endpoint path helpers (used by the web client)
// ---------------------------------------------------------------------------

export const api = {
  health: () => '/api/health',
  demos: () => '/api/demos',
  projects: () => '/api/projects',
  importProject: () => '/api/projects/import',
  project: (id: string) => `/api/projects/${enc(id)}`,
  refresh: (id: string) => `/api/projects/${enc(id)}/refresh`,
  job: (id: string, jobId: string) => `/api/projects/${enc(id)}/jobs/${enc(jobId)}`,
  cancelJob: (id: string, jobId: string) => `/api/projects/${enc(id)}/jobs/${enc(jobId)}/cancel`,
  retryJob: (id: string, jobId: string) => `/api/projects/${enc(id)}/jobs/${enc(jobId)}/retry`,
  revision: (id: string, rev: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}`,
  activateRevision: (id: string, rev: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/activate`,
  overview: (id: string, rev = 'active') => `/api/projects/${enc(id)}/revisions/${enc(rev)}/overview`,
  architecture: (id: string, rev = 'active') => `/api/projects/${enc(id)}/revisions/${enc(rev)}/architecture`,
  children: (id: string, rev: string, parent: string) =>
    `/api/projects/${enc(id)}/revisions/${enc(rev)}/architecture/children?parent=${enc(parent)}`,
  lens: (id: string, rev: string, lens: LensId) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/lens/${enc(lens)}`,
  node: (id: string, rev: string, nodeId: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/nodes/${enc(nodeId)}`,
  edge: (id: string, rev: string, edgeId: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/edges/${enc(edgeId)}`,
  path: (id: string, rev: string, from: string, to: string) =>
    `/api/projects/${enc(id)}/revisions/${enc(rev)}/path?from=${enc(from)}&to=${enc(to)}`,
  search: (id: string, rev: string, q: string, types?: string) =>
    `/api/projects/${enc(id)}/revisions/${enc(rev)}/search?q=${enc(q)}${types ? `&types=${enc(types)}` : ''}`,
  flows: (id: string, rev = 'active') => `/api/projects/${enc(id)}/revisions/${enc(rev)}/flows`,
  flow: (id: string, rev: string, flowId: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/flows/${enc(flowId)}`,
  focusFlow: (id: string, rev: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/flows/focus`,
  files: (id: string, rev = 'active') => `/api/projects/${enc(id)}/revisions/${enc(rev)}/files`,
  file: (id: string, rev: string, path: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/file?path=${enc(path)}`,
  symbol: (id: string, rev: string, symbolId: string) =>
    `/api/projects/${enc(id)}/revisions/${enc(rev)}/symbols/${enc(symbolId)}`,
  technologies: (id: string, rev = 'active') => `/api/projects/${enc(id)}/revisions/${enc(rev)}/technologies`,
  projectConcepts: (id: string, rev = 'active') => `/api/projects/${enc(id)}/revisions/${enc(rev)}/concepts`,
  coverage: (id: string, rev = 'active') => `/api/projects/${enc(id)}/revisions/${enc(rev)}/coverage`,
  reanalyze: (id: string, rev: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/reanalyze`,
  explain: (id: string, rev: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/explain`,
  ask: (id: string, rev: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/ask`,
  conversations: (id: string) => `/api/projects/${enc(id)}/conversations`,
  conversation: (id: string, cid: string) => `/api/projects/${enc(id)}/conversations/${enc(cid)}`,
  concept: (conceptId: string, projectId?: string, rev = 'active') =>
    `/api/concepts/${enc(conceptId)}${projectId ? `?project=${enc(projectId)}&rev=${enc(rev)}` : ''}`,
  concepts: (q = '') => `/api/concepts${q ? `?q=${enc(q)}` : ''}`,
  profile: () => '/api/profile',
  resetProfile: () => '/api/profile/reset',
  learningPaths: (id: string) => `/api/projects/${enc(id)}/learning/paths`,
  pathOrder: (id: string, pathId: string) => `/api/projects/${enc(id)}/learning/paths/${enc(pathId)}/order`,
  lessonProgress: (id: string) => `/api/projects/${enc(id)}/learning/progress`,
  checks: (id: string, subject?: string) => `/api/projects/${enc(id)}/checks${subject ? `?subject=${enc(subject)}` : ''}`,
  attempt: (id: string, checkId: string) => `/api/projects/${enc(id)}/checks/${enc(checkId)}/attempt`,
  progress: (id: string) => `/api/projects/${enc(id)}/progress`,
  progressSubject: (id: string, subjectId: string) => `/api/projects/${enc(id)}/progress/${enc(subjectId)}`,
  dismissRecommendation: (recId: string) => `/api/recommendations/${enc(recId)}/dismiss`,
  bookmarks: (id: string) => `/api/projects/${enc(id)}/bookmarks`,
  bookmark: (id: string, bid: string) => `/api/projects/${enc(id)}/bookmarks/${enc(bid)}`,
  notes: (id: string) => `/api/projects/${enc(id)}/notes`,
  note: (id: string, nid: string) => `/api/projects/${enc(id)}/notes/${enc(nid)}`,
  feedback: (id: string) => `/api/projects/${enc(id)}/feedback`,
  exportProject: (id: string) => `/api/projects/${enc(id)}/export`,
  diff: (id: string, from: string, to: string) => `/api/projects/${enc(id)}/diff?from=${enc(from)}&to=${enc(to)}`,
  fileDiff: (id: string, from: string, to: string, path: string) =>
    `/api/projects/${enc(id)}/diff/file?from=${enc(from)}&to=${enc(to)}&path=${enc(path)}`,
  settings: () => '/api/settings',
  aiTest: () => '/api/settings/ai/test',
  aliases: (id: string) => `/api/projects/${enc(id)}/aliases`,
  alias: (id: string, nodeId: string) => `/api/projects/${enc(id)}/aliases/${enc(nodeId)}`,
  githubStatus: () => '/api/github/status',
  githubRepos: (q = '', page = 1) => `/api/github/repos?page=${page}${q ? `&q=${enc(q)}` : ''}`,
  usage: () => '/api/usage',
  privacy: () => '/api/privacy',
};

function enc(s: string): string {
  return encodeURIComponent(s);
}
