/** Zod schemas for untrusted request params, queries and bodies (mirrors shared/src/api.ts + model.ts). */
import { z } from 'zod';

export const idParam = z.string().min(1).max(200);
/** node/edge/flow/symbol ids can be long (paths + qualified names) */
export const entityId = z.string().min(1).max(2000);
export const filePath = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.includes('\u0000'), 'must not contain NUL');
export const line = z.number().int().min(1).max(10_000_000);
export const depth = z.number().int().min(0).max(5);

export const lensId = z.enum(['system', 'flow', 'data', 'dependency', 'deployment', 'schema', 'state', 'knowledge', 'change']);
export const goal = z.enum(['understand-app', 'learn-stack', 'trace-feature', 'maintain-debug', 'explain-project', 'prepare-change']);
export const familiarity = z.enum(['none', 'some', 'comfortable', 'expert']);
export const explanationStyle = z.enum(['analogy', 'balanced', 'formal']);
export const uiLanguage = z.enum(['en', 'zh-Hant']);
export const variant = z.enum(['default', 'simpler', 'deeper', 'concrete', 'formal', 'shorter', 'math', 'line-by-line']);
export const conceptCategory = z.enum([
  'language',
  'web',
  'backend',
  'frontend',
  'data',
  'database',
  'ai-ml',
  'statistics',
  'distributed-systems',
  'devops',
  'security',
  'testing',
  'programming-fundamentals',
  'math',
  'architecture',
]);
export const masteryState = z.enum(['not-explored', 'explored', 'self-reported', 'practiced', 'demonstrated', 'needs-review']);

export const navTarget = z.discriminatedUnion('type', [
  z.object({ type: z.literal('node'), nodeId: entityId, lens: lensId.optional() }),
  z.object({ type: z.literal('edge'), edgeId: entityId }),
  z.object({ type: z.literal('flow'), flowId: entityId, stepId: entityId.optional() }),
  z.object({ type: z.literal('code'), path: filePath, startLine: line.optional(), endLine: line.optional() }),
  z.object({ type: z.literal('concept'), conceptId: entityId, depth: depth.optional() }),
  z.object({ type: z.literal('lesson'), pathId: entityId, lessonId: entityId }),
  z.object({ type: z.literal('coverage'), section: z.string().max(100).optional() }),
  z.object({ type: z.literal('home') }),
]);

export const explainSubject = z.discriminatedUnion('type', [
  z.object({ type: z.literal('node'), nodeId: entityId }),
  z.object({ type: z.literal('edge'), edgeId: entityId }),
  z.object({ type: z.literal('flow-step'), flowId: entityId, stepId: entityId }),
  z.object({ type: z.literal('code'), path: filePath, startLine: line, endLine: line }),
  z.object({ type: z.literal('concept'), conceptId: entityId }),
]);

export const askScope = z.discriminatedUnion('type', [
  z.object({ type: z.literal('project') }),
  z.object({ type: z.literal('node'), nodeId: entityId }),
  z.object({ type: z.literal('edge'), edgeId: entityId }),
  z.object({ type: z.literal('flow'), flowId: entityId, stepId: entityId.optional() }),
  z.object({ type: z.literal('code'), path: filePath, startLine: line.optional(), endLine: line.optional() }),
  z.object({ type: z.literal('concept'), conceptId: entityId }),
  z.object({ type: z.literal('lesson'), pathId: entityId, lessonId: entityId }),
]);

/** git ref: branch / tag / sha - conservative charset, no whitespace, no "..", no leading "-" */
export const gitRef = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._\/@+-]+$/, 'contains unsupported characters')
  .refine((r) => !r.startsWith('-') && !r.includes('..'), 'is not a valid ref');

export const ignorePatterns = z.array(z.string().max(300)).max(200);

export const projectName = z.string().trim().min(1).max(120);

/**
 * sub-folder to analyze (github / local-path); fully validated and normalized by import/subdir.ts
 * normalizeSubdir (POSIX, relative, no "..", no NUL / control characters). Empty = not set.
 */
export const subdirInput = z
  .string()
  .max(500)
  .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), 'must not contain control characters');

export const importJson = z.object({
  kind: z.enum(['github', 'local-path', 'demo']),
  /** any accepted github.com link (incl. /tree/<ref>/<folder>, /blob/<ref>/<file>, git@github.com:o/r.git) */
  url: z.string().min(1).max(2048).optional(),
  ref: gitRef.optional(),
  path: z.string().min(1).max(1000).optional(),
  demoId: z.string().min(1).max(64).optional(),
  name: projectName.optional(),
  ignorePatterns: ignorePatterns.optional(),
  aiConsent: z.boolean().optional(),
  subdir: subdirInput.optional(),
});

/** POST /api/projects/:id/refresh (JSON) - RefreshRequest */
export const refreshJson = z.object({
  ref: gitRef.optional(),
  /** github: ignore the stored ref and follow the repository's current default branch */
  useDefaultBranch: z.boolean().optional(),
  /** github / local-path: change the analyzed sub-folder; null or "" = the whole repository / folder; omitted = keep */
  subdir: subdirInput.nullable().optional(),
});

/** app-internal URL (relative path) - rejects absolute / protocol-relative / scripted URLs */
export const internalUrl = z
  .string()
  .min(1)
  .max(2000)
  .refine((u) => u.startsWith('/') && !u.startsWith('//') && !u.includes('\\') && !/[\u0000-\u001f]/.test(u), 'must be an app-internal path starting with "/"');

export const projectPatch = z.object({
  name: projectName.optional(),
  archived: z.boolean().optional(),
  ignorePatterns: ignorePatterns.optional(),
  aiConsent: z.boolean().optional(),
  lastView: internalUrl.nullable().optional(),
});

export const reanalyzeBody = z.object({
  scope: z.discriminatedUnion('type', [
    z.object({ type: z.literal('file'), path: filePath }),
    z.object({ type: z.literal('node'), nodeId: entityId }),
    z.object({ type: z.literal('flow'), flowId: entityId }),
    z.object({ type: z.literal('all') }),
  ]),
});

export const explainBody = z.object({
  subject: explainSubject,
  depth: depth.optional(),
  variant: variant.optional(),
  style: explanationStyle.optional(),
  language: uiLanguage.optional(),
});

export const askBody = z.object({
  question: z.string().trim().min(1).max(2000),
  scope: askScope,
  depth: depth.optional(),
  variant: variant.optional(),
  conversationId: idParam.optional(),
});

export const focusFlowBody = z.object({
  startNodeId: entityId,
  endNodeId: entityId.optional(),
  name: z.string().trim().min(1).max(200).optional(),
});

const depthRecord = z.record(z.string().max(200), depth);

export const profilePatch = z.object({
  goals: z.array(goal).max(10).optional(),
  globalDepth: depth.optional(),
  domainDepth: z.partialRecord(conceptCategory, depth).optional(),
  conceptDepth: depthRecord.optional(),
  projectDepth: depthRecord.optional(),
  familiarity: z.record(z.string().max(200), familiarity).optional(),
  comfortWithCode: familiarity.optional(),
  comfortWithMath: familiarity.optional(),
  style: explanationStyle.optional(),
  language: uiLanguage.optional(),
  studyMinutesPerWeek: z.number().int().min(0).max(10_000).nullable().optional(),
  onboardingSkipped: z.boolean().optional(),
  onboardingCompleted: z.boolean().optional(),
});

export const createPathBody = z.object({ goal });

export const pathOrderBody = z.object({ lessonIds: z.array(entityId).max(500) });

export const lessonProgressBody = z.object({
  pathId: entityId,
  lessonId: entityId,
  status: z.enum(['not-started', 'in-progress', 'completed', 'skipped']),
});

export const checkAnswerBody = z.object({
  optionIndex: z.number().int().min(0).max(100).optional(),
  order: z.array(entityId).max(200).optional(),
  location: z.object({ path: filePath, line }).optional(),
  text: z.string().max(10_000).optional(),
  rubricCovered: z.array(z.number().int().min(0).max(100)).max(100).optional(),
});

export const progressUpdateBody = z
  .object({
    action: z.enum(['explored', 'self-reported', 'reset', 'correct']),
    state: masteryState.optional(),
    note: z.string().max(1000).optional(),
  })
  .refine((b) => b.action !== 'correct' || b.state !== undefined, { message: 'state is required when action is "correct"', path: ['state'] });

export const bookmarkBody = z.object({
  label: z.string().trim().min(1).max(200),
  target: navTarget,
  url: internalUrl,
});

export const noteBody = z.object({
  target: navTarget.nullable(),
  body: z.string().trim().min(1).max(20_000),
});

export const noteUpdateBody = z.object({
  target: navTarget.nullable().optional(),
  body: z.string().trim().min(1).max(20_000).optional(),
});

export const feedbackBody = z.object({
  target: navTarget.nullable(),
  kind: z.enum(['inaccurate', 'missing', 'confusing', 'reanalyze', 'other']),
  message: z.string().trim().min(1).max(5000),
  sourcePointer: z
    .object({ path: filePath, startLine: line.optional(), endLine: line.optional() })
    .nullable()
    .optional(),
});

export const exportBody = z.object({
  sections: z.array(z.enum(['overview', 'architecture', 'flows', 'concepts', 'notes', 'progress', 'coverage'])).min(1).max(7),
  includeSnippets: z.boolean(),
  format: z.enum(['markdown', 'json', 'mermaid']),
  revision: z.string().min(1).max(200).optional(),
});

export const settingsPatch = z.object({
  ai: z
    .object({
      enabled: z.boolean().optional(),
      provider: z.enum(['anthropic', 'none']).optional(),
      model: z
        .string()
        .min(1)
        .max(100)
        .regex(/^[A-Za-z0-9._:\[\]-]+$/, 'is not a valid model id')
        .optional(),
      monthlySpendCapUsd: z.number().min(0).max(100_000).nullable().optional(),
      maxCallsPerAnalysis: z.number().int().min(0).max(1000).optional(),
      disclosureAccepted: z.boolean().optional(),
      apiKey: z
        .string()
        .max(500)
        .regex(/^[\x21-\x7e]*$/, 'must not contain spaces or non-printable characters')
        .nullable()
        .optional(),
    })
    .optional(),
  theme: z.enum(['system', 'light', 'dark']).optional(),
  reducedMotion: z.boolean().optional(),
  github: z
    .object({
      /** write-only read-only GitHub token; null or "" clears it. Printable ASCII only (safe in an HTTP header). */
      token: z
        .string()
        .trim()
        .max(255)
        .regex(/^[\x21-\x7e]*$/, 'must not contain spaces or non-printable characters')
        .nullable()
        .optional(),
    })
    .optional(),
});

/** GET /api/github/repos?q=&page= */
export const githubReposQuery = z.object({
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).max(100).optional(),
});

export const boolQuery = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true'));
