/**
 * Estimated AI cost (BRD section 16: usage visibility and optional spend cap).
 * Prices are USD per million tokens (input / output) for first-party Anthropic API usage.
 * Unknown models are priced at the highest current Opus-tier rate so estimates err on the high side.
 * These are ESTIMATES for the in-app meter, not an invoice: the Claude Console is the source of truth.
 */

export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
}

export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  // models offered in Settings
  'claude-opus-5-5': { inputPerMTok: 4, outputPerMTok: 20 },
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10 },
  'claude-haiku-5-5': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
  // other current models (free-text model ids, and server-side refusal fallbacks)
  'claude-fable-5-2': { inputPerMTok: 8, outputPerMTok: 40 },
  'claude-fable-5-1': { inputPerMTok: 10, outputPerMTok: 50 },
  'claude-fable-5': { inputPerMTok: 10, outputPerMTok: 50 },
  'claude-opus-5': { inputPerMTok: 5, outputPerMTok: 25 },
  'claude-opus-4-8': { inputPerMTok: 5, outputPerMTok: 25 },
  'claude-opus-4-7': { inputPerMTok: 5, outputPerMTok: 25 },
  'claude-opus-4-6': { inputPerMTok: 5, outputPerMTok: 25 },
  'claude-sonnet-5': { inputPerMTok: 2, outputPerMTok: 10 },
  'claude-sonnet-4-6': { inputPerMTok: 3, outputPerMTok: 15 },
  'claude-haiku-4-5': { inputPerMTok: 1, outputPerMTok: 5 },
};

export const DEFAULT_MODEL_ID = 'claude-opus-5-5';
/** price used for models not in the table (errs on the high side for the spend cap) */
const UNKNOWN_MODEL_PRICE: ModelPrice = { inputPerMTok: 5, outputPerMTok: 25 };

/** Cache reads are billed at a fraction of the input price, cache writes at a premium. */
const CACHE_READ_MULTIPLIER = 0.1;
const CACHE_WRITE_MULTIPLIER = 1.25;

export function priceFor(model: string): ModelPrice & { known: boolean } {
  const id = String(model ?? '').trim();
  const exact = MODEL_PRICES[id] ?? MODEL_PRICES[id.replace(/-\d{8}$/, '')];
  if (exact) return { ...exact, known: true };
  return { ...UNKNOWN_MODEL_PRICE, known: false };
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
}

/** Estimated USD cost, rounded to 6 decimals (micro-dollars). */
export function estimateCostUsd(model: string, usage: TokenUsage): number {
  const p = priceFor(model);
  const input = Math.max(0, usage.inputTokens || 0);
  const output = Math.max(0, usage.outputTokens || 0);
  const cacheRead = Math.max(0, usage.cacheReadInputTokens || 0);
  const cacheWrite = Math.max(0, usage.cacheCreationInputTokens || 0);
  const cost =
    (input * p.inputPerMTok +
      cacheRead * p.inputPerMTok * CACHE_READ_MULTIPLIER +
      cacheWrite * p.inputPerMTok * CACHE_WRITE_MULTIPLIER +
      output * p.outputPerMTok) /
    1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

/** Letters of other scripts take about one token each; English text and code take one for every three to four. */
const CHARS_PER_TOKEN = 3.5;

/** Rough size of a text before it is sent, on the high side. */
export function estimateTokens(text: string): number {
  const wide = text.match(/[^\x00-\x7f]/g)?.length ?? 0;
  return Math.ceil(wide + (text.length - wide) / CHARS_PER_TOKEN);
}
