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
  Depth,
  EntryPoint,
  ExplainSubject,
  ExplainVariant,
  Explanation,
  ExplanationStyle,
  Flow,
  InventoryFile,
  LearnerProfile,
  NavTarget,
  Project,
  Revision,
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
  /** the active version was read by an older CodeAtlas; reading it again gives better facts */
  analysisOutdated?: boolean;
}

/**
 * POST /api/projects/import (application/json) for github | local-path | demo
 * POST /api/projects/import (multipart/form-data) for zip | folder:
 *   fields: kind ("zip" | "folder"), name?, ignorePatterns? (newline separated), aiConsent? ("true")
 *   zip: one file field "archive"
 *   folder: many file fields "files" whose filename is the relative path (webkitRelativePath)
 *           leftOut? = JSON list of { path, size, reason: 'too-large' | 'unreadable' | 'limit' }: files the browser did not
 *           send, with the same kind of path, so that the project can say what is missing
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
  /** as in ProjectSummary; false after reading it again failed, so that a page never asks for it in a loop */
  analysisOutdated?: boolean;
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

/** GET /api/projects/:id/jobs/:jobId -> AnalysisJob
 *  POST /api/projects/:id/jobs/:jobId/cancel -> AnalysisJob
 *  POST /api/projects/:id/jobs/:jobId/retry -> ImportResponse */

/** DELETE /api/projects/:id/revisions/:revisionId -> DeleteResponse (cannot delete the only/active revision) */
/** POST /api/projects/:id/revisions/:revisionId/activate -> ProjectDetailResponse */

// ---------------------------------------------------------------------------
// Revision-scoped analysis (FR-03 .. FR-07)
// ---------------------------------------------------------------------------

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
  symbols: SymbolInfo[];
  entryPoints: EntryPoint[];
  tests: string[];
  /** dependents (transitive, bounded) for impact analysis */
  impact: { nodeId: string; name: string; distance: number; via: string }[];
}

/** GET /api/projects/:id/revisions/:rev/search?q=...&types=node,file,symbol,technology,flow,entry-point,door,text&limit=30 */
export interface SearchResult {
  type: 'node' | 'file' | 'symbol' | 'technology' | 'flow' | 'entry-point' | 'text' | 'door';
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
  /** architecture nodes, flows and connections referencing ranges of this file */
  annotations: CodeAnnotation[];
  /** immutable external link when known (GitHub commit) */
  externalUrl: string | null;
}

export interface CodeAnnotation {
  startLine: number;
  endLine: number;
  kind: 'node' | 'flow-step' | 'entry-point' | 'route' | 'data-access' | 'http-call' | 'ai-call';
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
  /** write it again although there is an explanation of the same code; it replaces that one */
  rewrite?: boolean;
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

/** GET /api/projects/:id/conversations */
export interface ConversationListResponse {
  conversations: ConversationSummary[];
  /** answers an earlier CodeAtlas put together without AI: they are not shown */
  earlierAnswers: number;
}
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
// Settings and usage (sections 16, 17)
// ---------------------------------------------------------------------------

/** GET /api/profile -> LearnerProfile ; PUT /api/profile (partial) -> LearnerProfile */
export type ProfilePatch = Partial<Omit<LearnerProfile, 'updatedAt'>>;

/** GET /api/settings -> AppSettings ; PUT /api/settings (partial) -> AppSettings */
export interface SettingsPatch {
  ai?: Partial<Omit<AiSettings, 'credentialConfigured' | 'credentialSource' | 'access'>> & {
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
  /** full copies of the database made before CodeAtlas upgraded it, in the data folder */
  upgradeCopies: string[];
  stored: { projects: number; revisions: number; files: number; notes: number; conversations: number; aiTexts: number };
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
  node: (id: string, rev: string, nodeId: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/nodes/${enc(nodeId)}`,
  search: (id: string, rev: string, q: string, types?: string) =>
    `/api/projects/${enc(id)}/revisions/${enc(rev)}/search?q=${enc(q)}${types ? `&types=${enc(types)}` : ''}`,
  files: (id: string, rev = 'active') => `/api/projects/${enc(id)}/revisions/${enc(rev)}/files`,
  file: (id: string, rev: string, path: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/file?path=${enc(path)}`,
  symbol: (id: string, rev: string, symbolId: string) =>
    `/api/projects/${enc(id)}/revisions/${enc(rev)}/symbols/${enc(symbolId)}`,
  reanalyze: (id: string, rev: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/reanalyze`,
  explain: (id: string, rev: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/explain`,
  ask: (id: string, rev: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}/ask`,
  conversations: (id: string) => `/api/projects/${enc(id)}/conversations`,
  conversation: (id: string, cid: string) => `/api/projects/${enc(id)}/conversations/${enc(cid)}`,
  profile: () => '/api/profile',
  settings: () => '/api/settings',
  aiTest: () => '/api/settings/ai/test',
  githubStatus: () => '/api/github/status',
  githubRepos: (q = '', page = 1) => `/api/github/repos?page=${page}${q ? `&q=${enc(q)}` : ''}`,
  usage: () => '/api/usage',
  privacy: () => '/api/privacy',
};

function enc(s: string): string {
  return encodeURIComponent(s);
}
