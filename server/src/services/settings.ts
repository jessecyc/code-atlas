/**
 * Application settings, the locally stored AI credential and GitHub token (both write-only from the API),
 * AI gating (enabled + credential + disclosure + project consent + spend cap), the AI connection test
 * and usage metering.
 *
 * Anthropic API key: stored in the local secrets table (key "anthropic_api_key", not encrypted) via
 * PUT /api/settings { ai: { apiKey } } (null or "" clears it). A stored key wins over ANTHROPIC_API_KEY
 * (environment or .env). "Save key and turn on AI" is one request: { ai: { apiKey, disclosureAccepted: true, enabled: true } }.
 *
 * When Anthropic refuses a request for a reason that stays (key rejected, billing, model not allowed or unknown),
 * the reason is remembered with a SHA-256 fingerprint of the key (never the key itself) and survives a restart, so
 * every page can say what is wrong. It is forgotten when a request succeeds, or when the key or the model changes.
 *
 * GitHub token (private repositories): stored in the local secrets table (key "github.token", not encrypted)
 * via PUT /api/settings { github: { token } } (null or "" clears it). A stored token wins over the
 * CODEATLAS_GITHUB_TOKEN environment variable, which is the fallback. The token itself is never returned,
 * logged or put in errors: only whether one is configured, where it comes from and the verified login.
 */
import { createHash } from 'node:crypto';
import type { AiAccessInfo, AiSettings, AiTestResponse, AppSettings, GitHubAccessSettings, Project, SettingsPatch, UsageSummary } from '@codeatlas/shared';
import { APP_VERSION } from '@codeatlas/shared';
import { aiBlockReason, createAiClientWithTransport, type AiClient, type AiRuntimeSettings, type AiUsageRecord } from '../ai/index.js';
import { describeAccess, lastingProblem, type ProviderProblem } from '../ai/access.js';
import { createSdkTransport, mapProviderError, type MessagesTransport } from '../ai/anthropic.js';
import { testAiConnection } from '../ai/connection.js';
import type { Repos } from '../db/index.js';
import { nowIso } from '../db/index.js';
import type { ServerOptions } from './types.js';

const SETTINGS_KEY = 'app';
const PROBLEM_KEY = 'ai.problem';
const API_KEY_SECRET = 'anthropic_api_key';
export const GITHUB_TOKEN_SECRET = 'github.token';

/** Defaults for a fresh install (existing installs keep the values they saved). */
export const DEFAULT_MONTHLY_SPEND_CAP_USD = 20;
export const DEFAULT_MAX_CALLS_PER_ANALYSIS = 50;
/** upper bound for the AI requests CodeAtlas may make by itself for one version of a project */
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

export interface AiAccess {
  /** null when AI may not be used; `info` says why and what helps */
  client: AiClient | null;
  /** the same answer the pages show */
  info: AiAccessInfo;
}

/** A refusal by Anthropic that stays until the key, the account or the model changes. */
interface RememberedProblem {
  kind: ProviderProblem;
  keyFingerprint: string;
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
  /** called after the AI settings were saved, so that what they no longer allow stops; set by the AI runner */
  onAiChanged: (() => void) | null = null;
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

  /** what Anthropic last objected to, if it still applies to the key and the model in use */
  private problem(): ProviderProblem | null {
    const seen = this.repos.system.getSetting<RememberedProblem | null>(PROBLEM_KEY, null);
    const key = this.credential().key;
    if (!seen || !key || seen.keyFingerprint !== keyFingerprint(key)) return null;
    const aboutModel = seen.kind === 'no-permission' || seen.kind === 'unknown-model';
    return aboutModel && seen.model !== this.stored().ai.model ? null : seen.kind;
  }

  /**
   * Can AI be used, and if not, what is the next step? Without a project: for the app as a whole.
   * `neededUsd` is what is about to be spent, so the monthly limit is not passed by a request that just fits in.
   */
  access(project: Pick<Project, 'aiConsent'> | null = null, neededUsd = 0): AiAccessInfo {
    const rt = this.runtime();
    return describeAccess({
      hasKey: rt.apiKey !== null,
      enabled: rt.enabled && rt.disclosureAccepted,
      allowed: project ? project.aiConsent : true,
      problem: this.problem(),
      model: rt.model,
      monthSpendUsd: rt.monthSpendUsd,
      capUsd: rt.monthlySpendCapUsd,
      neededUsd,
    });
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
        access: this.access(),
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
      if (rest.enabled && rest.provider === undefined) s.ai.provider = 'anthropic';
      s.ai.monthlySpendCapUsd = normalizeCap(s.ai.monthlySpendCapUsd, this.defaults().ai.monthlySpendCapUsd);
      s.ai.maxCallsPerAnalysis = normalizeMaxCalls(s.ai.maxCallsPerAnalysis, this.defaults().ai.maxCallsPerAnalysis);
      s.ai.model = typeof s.ai.model === 'string' && s.ai.model.trim() ? s.ai.model.trim() : this.defaults().ai.model;
      if (apiKey !== undefined) {
        const key = typeof apiKey === 'string' ? apiKey.trim() : '';
        this.repos.system.setSecret(API_KEY_SECRET, key ? key : null);
        // saving the key again is also a way to say "try it again"
        this.repos.system.setSetting(PROBLEM_KEY, null);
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
    if (patch.ai) this.onAiChanged?.();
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

  /** The AI client for a project, if AI may be used for it now. `onUsage` also hears about every billed answer. */
  aiForProject(project: Pick<Project, 'aiConsent'>, onUsage?: (u: AiUsageRecord) => void): AiAccess {
    const rt = this.runtime();
    const info = this.access(project);
    if (info.state === 'key-rejected' || aiBlockReason(rt, project.aiConsent) !== null) return { client: null, info };
    const record = (u: AiUsageRecord) => {
      this.recordUsage(u);
      onUsage?.(u);
    };
    return { client: createAiClientWithTransport(rt, record, this.watchedTransport(rt)), info };
  }

  /**
   * POST /api/settings/ai/test: one tiny billed request with the key in effect and the configured model.
   * Needs only a key and an unreached spend cap (no repository content is sent). The key is never part of the result.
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
    return testAiConnection(rt, transport, (u) => this.recordUsage(u), { signal });
  }

  /** The provider transport for `rt`, remembering what Anthropic objects to and forgetting it after a success. */
  private watchedTransport(rt: AiRuntimeSettings): MessagesTransport {
    const inner = this.aiTransportFactory(rt);
    return {
      create: async (params, options) => {
        try {
          const message = await inner.create(params, options);
          this.forgetProblem();
          return message;
        } catch (e) {
          this.rememberProblem(rt, e);
          throw e;
        }
      },
    };
  }

  private rememberProblem(rt: AiRuntimeSettings, error: unknown): void {
    const kind = isAuthFailure(error) ? 'key-rejected' : lastingProblem(mapProviderError(error, { model: rt.model }).detail?.code);
    if (!kind || !rt.apiKey) return;
    const problem: RememberedProblem = { kind, keyFingerprint: keyFingerprint(rt.apiKey), model: rt.model };
    this.repos.system.setSetting(PROBLEM_KEY, problem);
  }

  private forgetProblem(): void {
    if (!this.problem()) return;
    this.repos.system.setSetting(PROBLEM_KEY, null);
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
