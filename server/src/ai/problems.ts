/** What a failed request means for a run: wait and try again, give up on this text, or stop everything. */
import { lastingProblem } from './access.js';
import { AiUnavailableError } from './errors.js';

export interface WritingProblem {
  kind: 'temporary' | 'this-text' | 'lasting';
  /** shown next to the text that could not be written */
  error: { code: string; message: string; recovery: string };
}

const TEMPORARY = new Set(['rate_limited', 'overloaded', 'timeout', 'network', 'provider_error']);

const UNUSABLE = { message: 'The AI answer was incomplete.', recovery: 'Try again.' };
const TOO_LARGE = { message: 'This is too large for one request to this model.', recovery: 'Choose a model that takes longer texts in Settings.' };
/** the provider's own messages are about questions in a chat; these are about a text on a page */
const WORDS: Record<string, { message: string; recovery: string }> = {
  refusal: { message: 'The AI model declined to write this.', recovery: 'Try again, or choose another model in Settings.' },
  max_tokens: UNUSABLE,
  empty_answer: UNUSABLE,
  invalid_json: UNUSABLE,
  schema_mismatch: UNUSABLE,
  context_window: TOO_LARGE,
  too_large: TOO_LARGE,
  rate_limited: { message: 'Anthropic is limiting how much you can send right now.', recovery: 'Wait a minute and try again.' },
  overloaded: { message: 'Anthropic has too much to do right now.', recovery: 'Try again in a few minutes.' },
  timeout: { message: 'Anthropic took too long to answer.', recovery: 'Try again.' },
  network: { message: 'Anthropic could not be reached.', recovery: 'Check your internet connection and try again.' },
  provider_error: { message: 'Something went wrong at Anthropic.', recovery: 'Try again in a moment.' },
};

export function describeProblem(error: unknown): WritingProblem {
  const detail = error instanceof AiUnavailableError ? error.detail : null;
  if (!detail) return { kind: 'this-text', error: { code: 'unexpected', message: 'The text could not be written.', recovery: 'Try again.' } };
  const words = WORDS[detail.code] ?? { message: detail.summary, recovery: detail.recovery };
  const kind = lastingProblem(detail.code) || detail.code === 'spend_cap' ? 'lasting' : TEMPORARY.has(detail.code) ? 'temporary' : 'this-text';
  return { kind, error: { code: detail.code, ...words } };
}
