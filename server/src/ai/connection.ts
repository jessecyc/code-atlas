/**
 * "Test connection" (POST /api/settings/ai/test): ONE tiny request to the configured model with the stored
 * or environment key, using exactly the request shape of real calls (structured output, effort, refusal
 * fallback) so a key, model or feature problem shows up here first rather than in the middle of an
 * explanation. It sends a fixed one-line prompt - never repository content - so it needs only a key (not
 * the disclosure, the enable switch or project consent). It is billed (a fraction of a cent), metered like
 * any other AI call and counts toward the monthly spend cap. The key is never part of the result.
 */
import { z } from 'zod';
import type { AiTestResponse } from '@codeatlas/shared';
import type { AiRuntimeSettings, AiUsageRecord } from './index.js';
import { buildMessageParams, mapProviderError, meterMessage, zodJsonSchema, type MessagesTransport } from './anthropic.js';
import { AiUnavailableError } from './errors.js';
import { DEFAULT_MODEL_ID } from './pricing.js';
import { scrubSecrets } from './prompts.js';

export const TEST_PROMPT = 'Connection test from CodeAtlas. Reply with {"reply":"OK"}.';
const TEST_SYSTEM = 'You are a connectivity check. Answer with the requested JSON only.';
/** small, but leaves room for adaptive thinking (which cannot be turned off on Claude Opus 5.5) */
export const TEST_MAX_TOKENS = 512;
const testSchema = z.object({ reply: z.string() });

function failure(model: string, latencyMs: number | null, code: string, message: string, recovery?: string): AiTestResponse {
  return { ok: false, model, latencyMs, usage: null, error: { code, message: scrubSecrets(message), ...(recovery ? { recovery } : {}) } };
}

export async function testAiConnection(
  rt: AiRuntimeSettings,
  transport: MessagesTransport | null,
  onUsage: (u: AiUsageRecord) => void,
  opts: { signal?: AbortSignal; now?: () => number } = {},
): Promise<AiTestResponse> {
  const model = rt.model && rt.model.trim() ? rt.model.trim() : DEFAULT_MODEL_ID;
  const now = opts.now ?? (() => performance.now());
  if (!rt.apiKey || !rt.apiKey.trim() || !transport) {
    return failure(
      model,
      null,
      'no_key',
      'No Anthropic API key is configured.',
      'Paste a key in Settings > AI provider (step 1), or set ANTHROPIC_API_KEY in the environment or the .env file and restart CodeAtlas.',
    );
  }
  const cap = rt.monthlySpendCapUsd;
  if (cap != null && Number.isFinite(cap) && rt.monthSpendUsd >= cap) {
    return failure(
      model,
      null,
      'spend_cap',
      `The monthly AI spend cap ($${cap.toFixed(2)}) has been reached, so no request was sent.`,
      'Raise or remove the cap in Settings > AI provider, or wait until next month.',
    );
  }

  let params;
  try {
    params = buildMessageParams({ model, system: TEST_SYSTEM, user: TEST_PROMPT, jsonSchema: zodJsonSchema(testSchema), maxTokens: TEST_MAX_TOKENS, effort: 'low' });
  } catch (e) {
    return failure(model, null, 'unexpected', e instanceof Error ? e.message : 'The test request could not be prepared.');
  }

  const started = now();
  let msg;
  try {
    msg = await transport.create(params, opts.signal ? { signal: opts.signal } : undefined);
  } catch (e) {
    const err = mapProviderError(e, { model });
    const elapsed = Math.max(0, Math.round(now() - started));
    const d = err.detail;
    return failure(model, d?.code === 'timeout' ? elapsed : null, d?.code ?? reasonCode(err), d?.summary ?? err.message, d?.recovery);
  }
  const latencyMs = Math.max(0, Math.round(now() - started));

  // Any HTTP 200 proves the key, the model and the network path; meter it like every other call.
  const m = meterMessage(msg, model);
  try {
    onUsage({
      projectId: null,
      purpose: 'test',
      model: m.model,
      inputTokens: m.inputTokens,
      outputTokens: m.outputTokens,
      estimatedCostUsd: m.estimatedCostUsd,
      cacheHit: m.cacheReadTokens > 0,
      at: new Date().toISOString(),
    });
  } catch {
    /* metering must not break the test */
  }
  return {
    ok: true,
    model: m.model,
    latencyMs,
    usage: { inputTokens: m.inputTokens, outputTokens: m.outputTokens, estimatedCostUsd: m.estimatedCostUsd },
    error: null,
  };
}

function reasonCode(err: AiUnavailableError): string {
  return err.reason.replace(/-/g, '_');
}
