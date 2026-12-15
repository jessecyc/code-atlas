/**
 * AI availability / failure reasons. Kept in its own module so the provider implementation
 * and the public `ai/index.ts` can share the class without a runtime import cycle.
 *
 * Every message here is written for the learner: it says what happened and, for provider failures,
 * what to do about it in the same sentence (the explanation/answer "mode note" quotes the message
 * verbatim). Messages never contain the API key, prompt text or repository content.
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

/** Plain-language explanation of why AI was not used (for honest mode notes; never contains secrets). */
export function describeAiReason(reason: string | null | undefined): string {
  switch (reason) {
    case 'disabled':
      return 'AI is disabled in Settings';
    case 'no-credential':
      return 'no AI provider credential is configured';
    case 'key-rejected':
      return 'Anthropic rejected the configured API key (replace it in Settings > AI provider)';
    case 'no-disclosure':
      return 'the AI data-handling disclosure has not been accepted in Settings';
    case 'no-consent':
      return 'this project has not been given consent to send source excerpts to an AI provider';
    case 'spend-cap':
      return 'the monthly AI spend cap has been reached';
    case 'rate-limited':
      return 'the AI provider rate-limited the request';
    case 'overloaded':
      return 'the AI provider is temporarily overloaded';
    case 'provider-error':
      return 'the AI provider returned an error';
    case 'timeout':
      return 'the AI request timed out';
    case 'invalid-output':
      return 'the AI response did not match the expected format';
    case 'refusal':
      return 'the AI model declined the request';
    case null:
    case undefined:
    case '':
      return 'AI is not available';
    default:
      return reason;
  }
}
