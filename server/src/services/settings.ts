/**
 * Application settings, the locally stored AI credential and GitHub token (both write-only from the API),
 * AI gating (enabled + credential + disclosure + project consent + spend cap), the AI connection test
 * and usage metering.
 *
 * Anthropic API key: stored in the local secrets table (key "anthropic_api_key", not encrypted) via
 * PUT /api/settings { ai: { apiKey } } (null or "" clears it). A stored key wins over ANTHROPIC_API_KEY
 * (environment or .env). When Anthropic rejects a key (HTTP 401) during any call, that key is remembered
 * as rejected in memory (a SHA-256 fingerprint, never the key) so later requests go straight to offline
 * mode with an exact note, until the key changes, a connection test succeeds or the server restarts.
 *
 * GitHub token (private repositories): stored in the local secrets table (key "github.token", not encrypted)
 * via PUT /api/settings { github: { token } } (null or "" clears it). A stored token wins over the
 * CODEATLAS_GITHUB_TOKEN environment variable, which is the fallback. The token itself is never returned,
 * logged or put in errors: only whether one is configured, where it comes from and the verified login.
 */
import { createHash } from 'node:crypto';
import type { AiSettings, AiTestResponse, AppSettings, GitHubAccessSettings, Project, SettingsPatch, UsageSummary } from '@codeatlas/shared';
import { APP_VERSION } from '@codeatlas/shared';
import { aiBlockReason, createAiClientWithTransport, type AiClient, type AiRuntimeSettings, type AiUnavailableError, type AiUsageRecord } from '../ai/index.js';
import { createSdkTransport, type MessagesTransport } from '../ai/anthropic.js';
import { testAiConnection } from '../ai/connection.js';
import type { Repos } from '../db/index.js';
import { nowIso } from '../db/index.js';
import type { ServerOptions } from './types.js';

const SETTINGS_KEY = 'app';
const API_KEY_SECRET = 'anthropic_api_key';
export const GITHUB_TOKEN_SECRET = 'github.token';

/** Defaults for a fresh install (existing installs keep the values they saved). */
export const DEFAULT_MONTHLY_SPEND_CAP_USD = 20;
export const DEFAULT_MAX_CALLS_PER_ANALYSIS = 50;
/** upper bound for AI enrichment calls during one analysis (each call summarises up to 5 components) */
export const MAX_CALLS_PER_ANALYSIS_LIMIT = 500;

export interface StoredSettings {
  ai: {
    enabled: boolean;
    provider: 'anthropic' | 'none';
    model: string;
    monthlySpendCapUsd: number | null;
    maxCallsPerAnalysis: number;
    disclosureAccepted: boolean;
  };
  theme: AppSettings['theme'];
  reducedMotion: boolean;
  /** login verified for the stored (settings) GitHub token; cleared whenever that token changes */
  github: { login: string | null };
}

export type AiBlockCode = AiUnavailableError['reason'];

/**
 * Why AI was not used, shown at the start of offline mode notes. The FIRST sentence of each text names
 * the exact missing gate and where to fix it (the explanation note keeps only that sentence).
 */
export const AI_BLOCK_TEXT: Record<AiBlockCode | 'module-unavailable', string> = {
  disabled: 'AI assistance is turned off (Settings > AI provider). Content is composed offline from analysis facts and the curated concept library.',
  'no-credential': 'AI is enabled but no Anthropic API key is configured (Settings > AI provider, or ANTHROPIC_API_KEY in the environment or .env file).',
  'key-rejected':
    'The configured API key was rejected by Anthropic (HTTP 401); replace it in Settings > AI provider and use Test connection. Offline mode is used until then.',
  'no-disclosure': 'The AI data-handling disclosure has not been accepted yet (Settings > AI provider).',
  'no-consent': "This project has not been allowed to send source excerpts to the AI provider (project Workspace > Project settings > Allow AI explanations).",
  'spend-cap': 'The monthly AI spend cap has been reached (Settings > AI provider). Offline mode is used until next month or until the cap is raised or removed.',
  'rate-limited': 'The AI provider rate-limited the request; offline mode was used instead. Wait a minute and try again.',
  overloaded: 'The AI provider is temporarily overloaded; offline mode was used instead. Try again in a few minutes.',
  'provider-error': 'The AI provider returned an error; offline mode was used instead.',
  timeout: 'The AI provider did not respond in time; offline mode was used instead.',
  'invalid-output': 'The AI provider returned output that failed validation; offline mode was used instead.',
  refusal: 'The AI provider declined the request; offline mode was used instead.',
  'module-unavailable': 'The AI provider integration is not available in this build; offline mode is used.',
};

export interface AiAccess {
  client: AiClient | null;
  /** human-readable reason when client is null */
  reason: string | null;
  code: AiBlockCode | 'module-unavailable' | null;
  model: string;
}

/** Creates the provider transport for a runtime configuration (replaceable in tests: no network). */
export type AiTransportFactory = (rt: AiRuntimeSettings) => MessagesTransport;

function keyFingerprint(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

function isAuthFailure(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  const reason = (e as { reason?: unknown } | null)?.reason;
  return status === 401 || reason === 'key-rejected';
}

function normalizeCap(v: unknown, fallback: number | null): number | null {
  if (v === null) return null;
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
  return fallback;
}

function normalizeMaxCalls(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(MAX_CALLS_PER_ANALYSIS_LIMIT, Math.max(0, Math.floor(v)));
}

export class SettingsService {
  /** login verified for the environment GitHub token (memory only: the environment can change between runs) */
  private envGitHubLogin: string | null = null;
  /** SHA-256 fingerprint of an API key Anthropic rejected with HTTP 401 (memory only; never the key) */
  private rejectedKey: string | null = null;
  /** provider transport factory; tests replace it with a fake (no network) */
  aiTransportFactory: AiTransportFactory = (rt) => createSdkTransport(rt);

  constructor(
    private readonly repos: Repos,
    private readonly opts: ServerOptions,
  ) {}

  defaults(): StoredSettings {
    return {
      ai: {
        enabled: false,
        provider: 'anthropic',
        model: this.opts.aiDefaultModel,
        monthlySpendCapUsd: DEFAULT_MONTHLY_SPEND_CAP_USD,
        maxCallsPerAnalysis: DEFAULT_MAX_CALLS_PER_ANALYSIS,
        disclosureAccepted: false,
      },
      theme: 'system',
      reducedMotion: false,
      github: { login: null },
    };
  }

  stored(): StoredSettings {
    const d = this.defaults();
    const s = this.repos.system.getSetting<Partial<StoredSettings>>(SETTINGS_KEY, {});
    const ai = { ...d.ai, ...(s.ai ?? {}) };
    ai.monthlySpendCapUsd = normalizeCap(ai.monthlySpendCapUsd, d.ai.monthlySpendCapUsd);
    ai.maxCallsPerAnalysis = normalizeMaxCalls(ai.maxCallsPerAnalysis, d.ai.maxCallsPerAnalysis);
    ai.model = typeof ai.model === 'string' && ai.model.trim() ? ai.model.trim() : d.ai.model;
    return {
      ai,
      theme: s.theme ?? d.theme,
      reducedMotion: s.reducedMotion ?? d.reducedMotion,
      github: { login: typeof s.github?.login === 'string' ? s.github.login : null },
    };
  }

  /** which GitHub token is in effect (stored token wins over env) - the token itself never leaves the server */
  githubCredential(): { token: string | null; source: GitHubAccessSettings['tokenSource'] } {
    const stored = this.repos.system.getSecret(GITHUB_TOKEN_SECRET);
    if (stored) return { token: stored, source: 'settings' };
    if (this.opts.githubToken) return { token: this.opts.githubToken, source: 'env' };
    return { token: null, source: 'none' };
  }

  /** GitHub access state for AppSettings (never the token) */
  githubSettings(): GitHubAccessSettings {
    const cred = this.githubCredential();
    const login = cred.source === 'settings' ? this.stored().github.login : cred.source === 'env' ? this.envGitHubLogin : null;
    return { tokenConfigured: cred.token !== null, tokenSource: cred.source, login };
  }

  /**
   * Remember (or forget, with null) the login verified for the token in effect. Ignored when the token
   * changed while GitHub was being asked.
   */
  rememberGitHubLogin(verifiedToken: string, login: string | null): void {
    const cred = this.githubCredential();
    if (cred.token !== verifiedToken) return;
    if (cred.source === 'env') {
      this.envGitHubLogin = login;
      return;
    }
    const s = this.stored();
    if (s.github.login === login) return;
    s.github = { login };
    this.repos.system.setSetting(SETTINGS_KEY, s);
  }

  /** which credential is in effect (stored key wins over env) - the key itself never leaves the server */
  credential(): { key: string | null; source: AiSettings['credentialSource'] } {
    const stored = this.repos.system.getSecret(API_KEY_SECRET);
    if (stored && stored.trim()) return { key: stored.trim(), source: 'settings' };
    const env = this.opts.envApiKey?.trim();
    if (env) return { key: env, source: 'env' };
    return { key: null, source: 'none' };
  }

  /** true when Anthropic rejected the key currently in effect (HTTP 401) and nothing has changed since */
  keyRejected(): boolean {
    const key = this.credential().key;
    return Boolean(key && this.rejectedKey && this.rejectedKey === keyFingerprint(key));
  }

  get(): AppSettings {
    const s = this.stored();
    const cred = this.credential();
    const l = this.opts.limits;
    return {
      ai: {
        enabled: s.ai.enabled,
        provider: s.ai.provider,
        model: s.ai.model,
        credentialConfigured: cred.key !== null,
        credentialSource: cred.source,
        monthlySpendCapUsd: s.ai.monthlySpendCapUsd,
        maxCallsPerAnalysis: s.ai.maxCallsPerAnalysis,
        disclosureAccepted: s.ai.disclosureAccepted,
      },
      github: this.githubSettings(),
      limits: {
        maxFiles: l.maxFiles,
        maxTotalBytes: l.maxTotalBytes,
        maxFileBytes: l.maxFileBytes,
        maxUploadBytes: l.maxUploadBytes,
        maxArchiveEntries: l.maxArchiveEntries,
      },
      theme: s.theme,
      reducedMotion: s.reducedMotion,
      allowLocalPathImport: this.opts.allowLocalPathImport,
      dataDir: this.opts.dataDir,
      version: APP_VERSION,
    };
  }

  update(patch: SettingsPatch): AppSettings {
    const s = this.stored();
    if (patch.ai) {
      const { apiKey, ...rest } = patch.ai;
      for (const [k, v] of Object.entries(rest)) {
        if (v !== undefined) (s.ai as Record<string, unknown>)[k] = v;
      }
      s.ai.monthlySpendCapUsd = normalizeCap(s.ai.monthlySpendCapUsd, this.defaults().ai.monthlySpendCapUsd);
      s.ai.maxCallsPerAnalysis = normalizeMaxCalls(s.ai.maxCallsPerAnalysis, this.defaults().ai.maxCallsPerAnalysis);
      s.ai.model = typeof s.ai.model === 'string' && s.ai.model.trim() ? s.ai.model.trim() : this.defaults().ai.model;
      if (apiKey !== undefined) {
        const key = typeof apiKey === 'string' ? apiKey.trim() : '';
        this.repos.system.setSecret(API_KEY_SECRET, key ? key : null);
      }
    }
    if (patch.github && patch.github.token !== undefined) {
      const token = typeof patch.github.token === 'string' ? patch.github.token.trim() : '';
      this.repos.system.setSecret(GITHUB_TOKEN_SECRET, token ? token : null);
      // a verified login belonged to the previous token
      s.github = { login: null };
    }
    if (patch.theme !== undefined) s.theme = patch.theme;
    if (patch.reducedMotion !== undefined) s.reducedMotion = patch.reducedMotion;
    this.repos.system.setSetting(SETTINGS_KEY, s);
    return this.get();
  }

  runtime(): AiRuntimeSettings {
    const s = this.stored();
    return {
      enabled: s.ai.enabled && s.ai.provider !== 'none',
      model: s.ai.model,
      apiKey: this.credential().key,
      disclosureAccepted: s.ai.disclosureAccepted,
      monthlySpendCapUsd: s.ai.monthlySpendCapUsd,
      monthSpendUsd: this.repos.system.monthSpendUsd(),
      requestTimeoutMs: this.opts.aiRequestTimeoutMs,
    };
  }

  /** true when AI could be used for a consenting project (global gates only) */
  aiGloballyAvailable(): boolean {
    const rt = this.runtime();
    return localBlockReason(rt, true) === null && !this.keyRejected();
  }

  /** Resolve the AI client for a project, or null with an honest reason (offline mode). */
  aiForProject(project: Pick<Project, 'aiConsent'>): AiAccess {
    const rt = this.runtime();
    if (!rt.enabled) return { client: null, code: 'disabled', reason: AI_BLOCK_TEXT.disabled, model: rt.model };
    let code: AiBlockCode | null;
    try {
      code = aiBlockReason(rt, project.aiConsent);
    } catch {
      code = localBlockReason(rt, project.aiConsent);
    }
    if (!code && this.keyRejected()) code = 'key-rejected';
    if (code) return { client: null, code, reason: AI_BLOCK_TEXT[code] ?? code, model: rt.model };
    try {
      const client = createAiClientWithTransport(rt, (u) => this.recordUsage(u), this.watchedTransport(rt));
      if (!client) {
        const c = localBlockReason(rt, project.aiConsent) ?? 'module-unavailable';
        return { client: null, code: c, reason: AI_BLOCK_TEXT[c], model: rt.model };
      }
      return { client, code: null, reason: null, model: client.model || rt.model };
    } catch {
      return { client: null, code: 'module-unavailable', reason: AI_BLOCK_TEXT['module-unavailable'], model: rt.model };
    }
  }

  /**
   * POST /api/settings/ai/test: one tiny billed request with the key in effect and the configured model.
   * Needs only a key and an unreached spend cap (no repository content is sent). A success clears a
   * remembered key rejection; a 401 records one. The key is never part of the result.
   */
  async testAi(signal?: AbortSignal): Promise<AiTestResponse> {
    const rt = this.runtime();
    let transport: MessagesTransport | null = null;
    if (rt.apiKey) {
      try {
        transport = this.watchedTransport(rt);
      } catch {
        transport = null;
      }
    }
    const res = await testAiConnection(rt, transport, (u) => this.recordUsage(u), { signal });
    if (res.ok && rt.apiKey && this.rejectedKey === keyFingerprint(rt.apiKey)) this.rejectedKey = null;
    return res;
  }

  /** The provider transport for `rt`, noting an HTTP 401 against the key it was created with. */
  private watchedTransport(rt: AiRuntimeSettings): MessagesTransport {
    const inner = this.aiTransportFactory(rt);
    const fingerprint = rt.apiKey ? keyFingerprint(rt.apiKey) : null;
    return {
      create: async (params, options) => {
        try {
          return await inner.create(params, options);
        } catch (e) {
          if (fingerprint && isAuthFailure(e)) this.rejectedKey = fingerprint;
          throw e;
        }
      },
    };
  }

  recordUsage(u: AiUsageRecord): void {
    try {
      this.repos.system.recordUsage({
        projectId: u.projectId,
        purpose: u.purpose,
        model: u.model,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        estimatedCostUsd: u.estimatedCostUsd,
        cacheHit: u.cacheHit,
        at: u.at || nowIso(),
      });
    } catch {
      /* metering must never break a request */
    }
  }

  usage(): UsageSummary {
    const month = nowIso().slice(0, 7);
    const totals = this.repos.system.usageTotals(month);
    const byProject = this.repos.system.usageByProject(month).map((r) => ({
      projectId: r.projectId ?? 'unlinked',
      name: r.name ?? (r.projectId ? 'Deleted project' : 'Connection tests, deleted or unlinked projects'),
      calls: r.calls,
      estimatedCostUsd: round4(r.cost),
    }));
    const explanationCacheHits = this.repos.system.countEvents('explain.cache-hit', month);
    return {
      month,
      // every ai_usage row is a provider call; cacheHit there means a provider prompt-cache read
      aiCalls: totals.calls,
      inputTokens: totals.inputTokens,
      outputTokens: totals.outputTokens,
      estimatedCostUsd: round4(totals.cost),
      capUsd: this.stored().ai.monthlySpendCapUsd,
      byProject,
      // explanation-cache hits (no provider call) + provider prompt-cache reads
      cacheHits: totals.cacheHits + explanationCacheHits,
    };
  }
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

/** Same gate order as the AI module documents; used when that module is unavailable. */
export function localBlockReason(rt: AiRuntimeSettings, projectConsent: boolean): AiBlockCode | null {
  if (!rt.enabled) return 'disabled';
  if (!rt.apiKey) return 'no-credential';
  if (!rt.disclosureAccepted) return 'no-disclosure';
  if (!projectConsent) return 'no-consent';
  if (rt.monthlySpendCapUsd !== null && rt.monthSpendUsd >= rt.monthlySpendCapUsd) return 'spend-cap';
  return null;
}
