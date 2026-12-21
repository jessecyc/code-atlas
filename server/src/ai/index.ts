/**
 * AI provider abstraction. External calls happen ONLY when: settings.ai.enabled,
 * a credential is configured, the disclosure was accepted, the project consented,
 * and the monthly spend cap is not exceeded. The answer every page shows is made in ./access.ts;
 * texts about a project are written by ./runner.ts.
 * (The explicit "Test connection" action in Settings needs only a key and an unreached cap: it sends a
 * fixed one-line prompt, never repository content - see ./connection.ts.)
 * Model output is untrusted: validated against schemas; citations validated against the snapshot.
 *
 * Provider: Anthropic Claude via @anthropic-ai/sdk (see ./anthropic.ts). Default model 'claude-opus-5-5'.
 */
import type { AiSlotKind } from '@codeatlas/shared';
import type { z } from 'zod';
import { AiUnavailableError } from './errors.js';
import { AnthropicAiClient, createSdkTransport, type MessagesTransport } from './anthropic.js';

export { AiUnavailableError, type AiUnavailableReason, type AiErrorDetail } from './errors.js';
export { wrapUntrusted, scrubSecrets, SAFETY_PREAMBLE, UNTRUSTED_TAG } from './prompts.js';
export { estimateCostUsd, priceFor, MODEL_PRICES, DEFAULT_MODEL_ID } from './pricing.js';
export {
  mapProviderError,
  createSdkTransport,
  buildMessageParams,
  meterMessage,
  modelSupportsEffort,
  DEFAULT_MAX_TOKENS,
  type MessagesTransport,
} from './anthropic.js';
export { testAiConnection, TEST_PROMPT } from './connection.js';

export interface AiUsageRecord {
  projectId: string | null;
  /** explain | ask | project | part | door | grade | lesson | test */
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
  purpose: 'explain' | 'ask' | 'grade' | AiSlotKind;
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
 * Returns null when AI may not be used (reason available via aiBlockReason).
 * Project consent is per project and is checked by callers (pass `projectConsent` to aiBlockReason);
 * every other gate (enabled, credential, disclosure, spend cap) is checked here.
 */
export function createAiClient(settings: AiRuntimeSettings, onUsage: (u: AiUsageRecord) => void): AiClient | null {
  if (aiBlockReason(settings, true) !== null) return null;
  return new AnthropicAiClient(settings, onUsage, createSdkTransport(settings));
}

/** Same gates as createAiClient, with an injected transport (tests, alternative transports). */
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
