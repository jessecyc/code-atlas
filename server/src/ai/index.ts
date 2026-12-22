/**
 * AI provider abstraction. External calls happen ONLY when: settings.ai.enabled,
 * a credential is configured, the disclosure was accepted, the project consented,
 * and the monthly spend cap is not exceeded. The answer every page shows is made in ./access.ts;
 * explanations and answers are written in ../explain, only when somebody asks for one.
 * (The explicit "Test connection" action in Settings needs only a key and an unreached cap: it sends a
 * fixed one-line prompt, never repository content - see ./connection.ts.)
 * Model output is untrusted: validated against schemas; citations validated against the snapshot.
 *
 * Provider: Anthropic Claude via @anthropic-ai/sdk (see ./anthropic.ts). Default model 'claude-opus-5-5'.
 */
import type { z } from 'zod';
import { AiUnavailableError } from './errors.js';
import { AnthropicAiClient, type MessagesTransport } from './anthropic.js';

export { AiUnavailableError } from './errors.js';
export { wrapUntrusted, scrubSecrets, SAFETY_PREAMBLE } from './prompts.js';
export { estimateCostUsd, priceFor } from './pricing.js';
export {
  mapProviderError,
  buildMessageParams,
  meterMessage,
  modelSupportsEffort,
  type MessagesTransport,
} from './anthropic.js';
export { testAiConnection } from './connection.js';

export interface AiUsageRecord {
  projectId: string | null;
  /** explain | ask | test; rows of an earlier CodeAtlas have more kinds */
  purpose: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  cacheHit: boolean;
  at: string;
}

export interface AiRuntimeSettings {
  enabled: boolean;
  model: string;
  apiKey: string | null;
  disclosureAccepted: boolean;
  monthlySpendCapUsd: number | null;
  /** spend so far this month (USD, estimated) */
  monthSpendUsd: number;
  requestTimeoutMs: number;
}

export interface AiRequest<T> {
  purpose: 'explain' | 'ask';
  projectId: string | null;
  /** stable instructions (cacheable) */
  system: string;
  /** user content; untrusted repository text MUST be wrapped with wrapUntrusted() */
  user: string;
  schema: z.ZodType<T>;
  /** output token ceiling, including adaptive thinking (default DEFAULT_MAX_TOKENS = 16,000) */
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface AiResult<T> {
  data: T;
  usage: AiUsageRecord;
}

export interface AiClient {
  readonly model: string;
  complete<T>(req: AiRequest<T>): Promise<AiResult<T>>;
}

/**
 * Null when AI may not be used (aiBlockReason tells why). That a project may use AI is checked by the callers; every
 * other gate (enabled, credential, disclosure, spend cap) is checked here.
 */
export function createAiClientWithTransport(
  settings: AiRuntimeSettings,
  onUsage: (u: AiUsageRecord) => void,
  transport: MessagesTransport,
): AiClient | null {
  if (aiBlockReason(settings, true) !== null) return null;
  return new AnthropicAiClient(settings, onUsage, transport);
}

/** Precedence: disabled -> no-credential -> no-disclosure -> no-consent -> spend-cap. */
export function aiBlockReason(settings: AiRuntimeSettings, projectConsent: boolean): AiUnavailableError['reason'] | null {
  if (!settings.enabled) return 'disabled';
  if (!settings.apiKey || !settings.apiKey.trim()) return 'no-credential';
  if (!settings.disclosureAccepted) return 'no-disclosure';
  if (!projectConsent) return 'no-consent';
  const cap = settings.monthlySpendCapUsd;
  if (cap != null && Number.isFinite(cap) && settings.monthSpendUsd >= cap) return 'spend-cap';
  return null;
}
