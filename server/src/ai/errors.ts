/**
 * AI availability / failure reasons. Kept in its own module so the provider implementation
 * and the public `ai/index.ts` can share the class without a runtime import cycle.
 *
 * Messages never contain the API key, prompt text or repository content. What a reader sees is in ./problems.ts.
 */

export type AiUnavailableReason =
  | 'disabled'
  | 'no-credential'
  /** the provider rejected the configured key (HTTP 401) */
  | 'key-rejected'
  | 'no-consent'
  | 'no-disclosure'
  | 'spend-cap'
  /** HTTP 429 from the provider (after the SDK's own retries) */
  | 'rate-limited'
  /** HTTP 529/503 or an overloaded_error event from the provider */
  | 'overloaded'
  | 'provider-error'
  | 'timeout'
  | 'invalid-output'
  | 'refusal';

/** Machine-readable detail of a provider failure (used by the connection test and the Settings UI). */
export interface AiErrorDetail {
  /** stable snake_case code, e.g. invalid_key, rate_limited, model_not_found */
  code: string;
  /** what happened (one sentence, no recovery) */
  summary: string;
  /** what the user can do about it */
  recovery: string;
  /** HTTP status from the provider, when there was one */
  status?: number;
}

export class AiUnavailableError extends Error {
  public reason: AiUnavailableReason;
  public detail: AiErrorDetail | null;

  constructor(reason: AiUnavailableReason, message: string, detail: AiErrorDetail | null = null) {
    super(message);
    this.name = 'AiUnavailableError';
    this.reason = reason;
    this.detail = detail;
  }
}
