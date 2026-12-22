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
const line = z.number().int().min(1).max(10_000_000);
const depth = z.number().int().min(0).max(5);

const explanationStyle = z.enum(['analogy', 'balanced', 'formal']);
const uiLanguage = z.enum(['en', 'zh-Hant']);
const variant = z.enum(['default', 'simpler', 'deeper', 'concrete', 'formal', 'shorter', 'math', 'line-by-line']);

const explainSubject = z.discriminatedUnion('type', [
  z.object({ type: z.literal('node'), nodeId: entityId }),
  z.object({ type: z.literal('edge'), edgeId: entityId }),
  z.object({ type: z.literal('flow-step'), flowId: entityId, stepId: entityId }),
  z.object({ type: z.literal('code'), path: filePath, startLine: line, endLine: line }),
]);

const askScope = z.discriminatedUnion('type', [
  z.object({ type: z.literal('project') }),
  z.object({ type: z.literal('node'), nodeId: entityId }),
  z.object({ type: z.literal('edge'), edgeId: entityId }),
  z.object({ type: z.literal('flow'), flowId: entityId, stepId: entityId.optional() }),
  z.object({ type: z.literal('code'), path: filePath, startLine: line.optional(), endLine: line.optional() }),
  // only in conversations of an earlier CodeAtlas
  z.object({ type: z.literal('concept'), conceptId: entityId }),
]);

/** git ref: branch / tag / sha - conservative charset, no whitespace, no "..", no leading "-" */
const gitRef = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._\/@+-]+$/, 'contains unsupported characters')
  .refine((r) => !r.startsWith('-') && !r.includes('..'), 'is not a valid ref');

const ignorePatterns = z.array(z.string().max(300)).max(200);

const projectName = z.string().trim().min(1).max(120);

/**
 * sub-folder to analyze (github / local-path); fully validated and normalized by import/subdir.ts
 * normalizeSubdir (POSIX, relative, no "..", no NUL / control characters). Empty = not set.
 */
const subdirInput = z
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
const internalUrl = z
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
  rewrite: z.boolean().optional(),
});

export const askBody = z.object({
  question: z.string().trim().min(1).max(2000),
  scope: askScope,
  depth: depth.optional(),
  variant: variant.optional(),
  conversationId: idParam.optional(),
});

export const profilePatch = z.object({
  globalDepth: depth.optional(),
  projectDepth: z.record(z.string().max(200), depth).optional(),
  style: explanationStyle.optional(),
  language: uiLanguage.optional(),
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
