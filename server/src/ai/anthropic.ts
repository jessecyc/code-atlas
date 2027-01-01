/**
 * Anthropic Claude provider for the AiClient abstraction (checked against the installed
 * @anthropic-ai/sdk typings: `beta.messages` MessageCreateParams / BetaMessage / BetaUsage).
 *
 * Request shape (one function, `buildMessageParams`, shared by real calls and the connection test):
 * - `model`, `max_tokens` (default 16,000: adaptive thinking tokens count toward it), `system`
 *   (stable safety preamble + task instructions), one `user` message (untrusted content already wrapped);
 * - structured JSON output via `output_config.format` (JSON schema derived from the caller's Zod schema
 *   with the SDK's own converter), validated again locally with `schema.safeParse`;
 * - `output_config.effort: "medium"` only for models that accept the effort parameter;
 * - server-side refusal fallback (`betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`);
 *   on models without fallbacks the request simply runs on the requested model;
 * - no `thinking` field (current models run adaptive thinking by default; Claude Opus 5.5 rejects
 *   `disabled` and `budget_tokens`), no temperature/top_p/top_k, no assistant prefill.
 *
 * Response handling: `stop_reason` is checked BEFORE any parsing (refusal, max_tokens, context window);
 * thinking blocks (empty text by default) and `fallback` marker blocks are skipped; only `text` blocks
 * are read. Usage is metered per attempt from `usage.iterations` when present (a refused attempt plus
 * the fallback model's attempt), otherwise from the top-level usage.
 *
 * Transport: the SDK's streaming helper (`beta.messages.stream(...).finalMessage()`), so a long answer is
 * never cut off by an HTTP timeout; the SDK timeout bounds the wait for the response to start and an
 * overall deadline bounds the whole answer. The base URL is pinned to api.anthropic.com so a stray
 * ANTHROPIC_BASE_URL cannot redirect the key elsewhere.
 *
 * The API key and prompt contents are never logged or included in error messages.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { z } from 'zod';
import type { AiClient, AiRequest, AiResult, AiRuntimeSettings, AiUsageRecord } from './index.js';
import { AiUnavailableError, type AiErrorDetail, type AiUnavailableReason } from './errors.js';
import { DEFAULT_MODEL_ID, estimateCostUsd, estimateTokens } from './pricing.js';
import { SAFETY_PREAMBLE, scrubSecrets } from './prompts.js';

/** Generous default: adaptive thinking consumes part of max_tokens before the JSON answer is written. */
export const DEFAULT_MAX_TOKENS = 16_000;
/**
 * Floor applied to every structured AI call: thinking cannot be turned off on Claude Opus 5.5 and counts
 * toward max_tokens, so a small ceiling (e.g. 600 for grading) would cut answers off. Only generated
 * tokens are billed, so a higher ceiling does not raise the cost of short answers.
 */
export const MIN_MAX_TOKENS = 4_096;
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
export const DEFAULT_EFFORT = 'medium' as const;
export const ANTHROPIC_API_BASE_URL = 'https://api.anthropic.com';
/** SDK retries for 408/409/429/5xx and connection errors (with backoff), all inside the overall deadline. */
export const SDK_MAX_RETRIES = 2;

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Minimal transport seam: the real SDK in production, a fake object in tests (no network). */
export interface RequestOptions {
  signal?: AbortSignal;
  /** told what had arrived when an answer was stopped before its end */
  onStopped?: (partial: BetaMessage) => void;
}

export interface MessagesTransport {
  create(params: MessageCreateParamsNonStreaming, options?: RequestOptions): Promise<BetaMessage>;
}

/** largest delay timers accept (2^31 - 1 ms, about 24.8 days); larger values would fire immediately */
const MAX_TIMER_MS = 2_147_483_647;

/** Time allowed for the provider to start responding (CODEATLAS_AI_TIMEOUT_MS, default 90 s). */
export function responseStartTimeoutMs(requestTimeoutMs: number): number {
  const base = Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0 ? requestTimeoutMs : 90_000;
  return Math.min(MAX_TIMER_MS, Math.floor(base));
}

/** Overall time allowed for one complete answer: twice the start timeout, at least 2 minutes. */
export function generationDeadlineMs(requestTimeoutMs: number): number {
  return Math.min(MAX_TIMER_MS, Math.max(responseStartTimeoutMs(requestTimeoutMs), 60_000) * 2);
}

export function createSdkTransport(settings: Pick<AiRuntimeSettings, 'apiKey' | 'requestTimeoutMs'>): MessagesTransport {
  const client = new Anthropic({
    apiKey: settings.apiKey ?? '',
    baseURL: ANTHROPIC_API_BASE_URL,
    timeout: responseStartTimeoutMs(settings.requestTimeoutMs),
    maxRetries: SDK_MAX_RETRIES,
    // never let ANTHROPIC_LOG=debug/info print request bodies (prompts with source excerpts) to the console
    logLevel: 'warn',
  });
  const deadlineMs = generationDeadlineMs(settings.requestTimeoutMs);
  return {
    async create(params, options) {
      const ctrl = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, deadlineMs);
      const outer = options?.signal;
      const onAbort = () => ctrl.abort();
      if (outer) {
        if (outer.aborted) ctrl.abort();
        else outer.addEventListener('abort', onAbort, { once: true });
      }
      let stream: ReturnType<typeof client.beta.messages.stream> | null = null;
      try {
        stream = client.beta.messages.stream(params, { signal: ctrl.signal });
        return await stream.finalMessage();
      } catch (e) {
        // what was written until then is billed, although nobody reads it
        if (ctrl.signal.aborted && stream?.currentMessage) options?.onStopped?.(withWrittenTokens(stream.currentMessage));
        if (timedOut && !outer?.aborted) {
          throw new AiUnavailableError('timeout', 'The AI answer took too long and was stopped. Try again, or ask a narrower question.', {
            code: 'timeout',
            summary: `The AI answer did not finish within ${Math.round(deadlineMs / 1000)} seconds.`,
            recovery: 'Try again, or ask a narrower question. CODEATLAS_AI_TIMEOUT_MS raises the limit (the whole answer may take up to twice that value).',
          });
        }
        throw e;
      } finally {
        clearTimeout(timer);
        outer?.removeEventListener('abort', onAbort);
      }
    },
  };
}

/** The provider tells the number of written tokens only at the end of an answer, so it is estimated for one that was stopped. */
function withWrittenTokens(message: BetaMessage): BetaMessage {
  const written = estimateTokens(message.content.map((c) => ('text' in c && c.text) || ('thinking' in c && c.thinking) || '').join(''));
  return { ...message, usage: { ...message.usage, output_tokens: Math.max(message.usage.output_tokens, written) } };
}

// ------------------------------------------------------------------------------------------ request

interface ModelVersion {
  family: string;
  major: number;
  minor: number;
}

function parseModel(model: string): ModelVersion | null {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?=$|[-@])/.exec(model.trim().toLowerCase());
  if (!m) return null;
  return { family: m[1], major: Number(m[2]), minor: m[3] ? Number(m[3]) : 0 };
}

/**
 * Whether the model accepts `output_config.effort`. Current models do; older ones (Claude Haiku 4.5,
 * Sonnet 4.5 and earlier) reject it, so it is left out for them and for unknown ids.
 */
export function modelSupportsEffort(model: string): boolean {
  const v = parseModel(model);
  if (!v) return false;
  if (v.family === 'fable' || v.family === 'mythos') return true;
  const at = (major: number, minor: number) => v.major > major || (v.major === major && v.minor >= minor);
  if (v.family === 'opus') return at(4, 5);
  if (v.family === 'sonnet') return at(4, 6);
  if (v.family === 'haiku') return at(5, 0);
  return false;
}

export interface BuildParamsInput {
  model: string;
  system: string;
  user: string;
  /** JSON schema for structured output (already converted from Zod) */
  jsonSchema: Record<string, unknown>;
  maxTokens?: number;
  effort?: Effort;
}

/** The single request builder used by every AI call and by the connection test. */
export function buildMessageParams(input: BuildParamsInput): MessageCreateParamsNonStreaming {
  const model = input.model.trim() || DEFAULT_MODEL_ID;
  const maxTokens = Math.max(1, Math.floor(input.maxTokens ?? DEFAULT_MAX_TOKENS));
  return {
    model,
    max_tokens: maxTokens,
    system: input.system,
    messages: [{ role: 'user', content: input.user }],
    output_config: {
      ...(modelSupportsEffort(model) ? { effort: input.effort ?? DEFAULT_EFFORT } : {}),
      format: { type: 'json_schema', schema: input.jsonSchema },
    },
    betas: [FALLBACK_BETA],
    fallbacks: 'default',
  };
}

export function zodJsonSchema(schema: z.ZodType<unknown>): Record<string, unknown> {
  try {
    return betaZodOutputFormat(schema as never).schema;
  } catch {
    throw new AiUnavailableError('invalid-output', 'Internal error: the expected output format could not be prepared.');
  }
}

// ------------------------------------------------------------------------------------------ errors

const MODELS_HINT = 'claude-opus-5-5, claude-sonnet-5-5 or claude-haiku-5-5';

function fail(reason: AiUnavailableReason, detail: AiErrorDetail, hint: string): AiUnavailableError {
  return new AiUnavailableError(reason, `${detail.summary} ${hint}`.trim(), detail);
}

/** The provider's own error message (scrubbed, one line, bounded) - it never contains the key. */
function providerMessage(e: InstanceType<typeof Anthropic.APIError>): string | null {
  const body = e.error as { error?: { message?: unknown } } | undefined;
  const m = body?.error?.message;
  if (typeof m !== 'string' || !m.trim()) return null;
  return scrubSecrets(m).replace(/\s+/g, ' ').trim().slice(0, 240);
}

function providerErrorType(e: InstanceType<typeof Anthropic.APIError>): string | null {
  const body = e.error as { error?: { type?: unknown }; type?: unknown } | undefined;
  const t = body?.error?.type;
  return typeof t === 'string' ? t : null;
}

/** HTTP 429 also means "the monthly limit set in the Claude Console is reached": waiting a minute does not help then. */
function isSpendLimit(e: InstanceType<typeof Anthropic.APIError>): boolean {
  const body = e.error as { error?: { details?: { error_code?: unknown } } } | undefined;
  return body?.error?.details?.error_code === 'enforced_spend_limit_reached';
}

/**
 * Map SDK / network failures to AiUnavailableError with a plain-language message (what happened + what
 * to do) and a machine-readable detail. Messages never echo prompt text or keys.
 */
export function mapProviderError(e: unknown, ctx: { model?: string } = {}): AiUnavailableError {
  if (e instanceof AiUnavailableError) return e;
  const model = ctx.model || 'the configured model';
  if (e instanceof Anthropic.APIUserAbortError) {
    return fail('provider-error', { code: 'canceled', summary: 'The AI request was canceled.', recovery: 'Ask again.' }, '');
  }
  if (e instanceof Anthropic.APIConnectionTimeoutError) {
    return fail(
      'timeout',
      {
        code: 'timeout',
        summary: 'Anthropic did not start responding in time.',
        recovery: 'Check your internet connection and try again. A slow network or proxy can cause this; CODEATLAS_AI_TIMEOUT_MS raises the limit.',
      },
      'Try again; check your network if it keeps happening.',
    );
  }
  if (e instanceof Anthropic.APIConnectionError) {
    return fail(
      'provider-error',
      {
        code: 'network',
        summary: 'Could not reach the Anthropic API (api.anthropic.com).',
        recovery: 'Check your internet connection, firewall or proxy settings, then try again.',
      },
      'Check your internet connection or proxy.',
    );
  }
  if (e instanceof Anthropic.APIError) {
    const status = typeof e.status === 'number' ? e.status : undefined;
    const type = providerErrorType(e);
    const pm = providerMessage(e);
    if (status === 401 || type === 'authentication_error') {
      return fail(
        'key-rejected',
        {
          code: 'invalid_key',
          status: 401,
          summary: 'Anthropic rejected the API key (HTTP 401).',
          recovery:
            'Check that the whole key was pasted (Anthropic keys start with sk-ant-) and that it has not expired or been revoked or disabled in the Claude Console (platform.claude.com > API keys). Then save it again in Settings > AI provider.',
        },
        'Replace the key in Settings > AI provider and use Test connection.',
      );
    }
    if (status === 402 || type === 'billing_error' || isSpendLimit(e) || (pm && /credit balance|billing|payment/i.test(pm))) {
      return fail(
        'provider-error',
        {
          code: 'billing',
          status,
          summary: `Anthropic declined the request for billing reasons${status ? ` (HTTP ${status})` : ''}${pm ? `: ${pm}` : ''}.`,
          recovery: 'Add credits or a payment method in the Claude Console (platform.claude.com > Billing), then try again.',
        },
        'Add credits in the Claude Console (Billing).',
      );
    }
    if (status === 403 || type === 'permission_error') {
      return fail(
        'provider-error',
        {
          code: 'permission_denied',
          status: 403,
          summary: `The API key is not allowed to use ${model} or a feature CodeAtlas needs (HTTP 403).`,
          recovery: `Check the key's workspace and model access in the Claude Console, or choose another model (${MODELS_HINT}) in Settings > AI provider.`,
        },
        "Check the key's model access in the Claude Console or choose another model in Settings > AI provider.",
      );
    }
    if (status === 404 || type === 'not_found_error') {
      return fail(
        'provider-error',
        {
          code: 'model_not_found',
          status: 404,
          summary: `The model "${model}" was not found (HTTP 404).`,
          recovery: `Choose ${MODELS_HINT} in Settings > AI provider, or check the spelling of the model id.`,
        },
        'Choose a listed model in Settings > AI provider.',
      );
    }
    if (status === 429 || type === 'rate_limit_error') {
      return fail(
        'rate-limited',
        {
          code: 'rate_limited',
          status: 429,
          summary: 'Anthropic rate-limited the request (HTTP 429), even after automatic retries.',
          recovery: 'Wait a minute and try again. New API accounts start with low rate limits; your limits and usage tier are shown in the Claude Console.',
        },
        'Wait a minute and ask again.',
      );
    }
    if (status === 529 || status === 503 || type === 'overloaded_error') {
      return fail(
        'overloaded',
        {
          code: 'overloaded',
          status: status ?? 529,
          summary: `Anthropic is temporarily overloaded (HTTP ${status ?? 529}).`,
          recovery: 'Try again in a few minutes.',
        },
        'Try again in a few minutes.',
      );
    }
    if (status === 408 || status === 504) {
      return fail(
        'timeout',
        { code: 'timeout', status, summary: `The Anthropic API timed out (HTTP ${status}).`, recovery: 'Try again in a moment.' },
        'Try again in a moment.',
      );
    }
    if (status === 413 || type === 'request_too_large') {
      return fail(
        'provider-error',
        { code: 'too_large', status: 413, summary: 'The request was too large for the Anthropic API (HTTP 413).', recovery: 'Ask about a smaller part of the code.' },
        'Ask about a smaller part of the code.',
      );
    }
    if (status === 400 && pm && /not scoped to a workspace|anthropic-workspace-id/i.test(pm)) {
      // an organization-wide key needs a workspace header on every request; CodeAtlas asks for a workspace key instead
      return fail(
        'provider-error',
        {
          code: 'invalid_key',
          status: 400,
          summary: 'This API key belongs to the whole organization, and CodeAtlas needs a key for one workspace (HTTP 400).',
          recovery: 'Create a new key in the Claude Console (platform.claude.com > API keys), choose a workspace under Scope instead of Organization, and save it in Settings > AI provider.',
        },
        'Create a key with a workspace as its Scope and save it in Settings > AI provider.',
      );
    }
    if (status === 400 || type === 'invalid_request_error') {
      return fail(
        'provider-error',
        {
          code: 'bad_request',
          status: 400,
          summary: `Anthropic rejected the request (HTTP 400)${pm ? `: ${pm}` : ''}.`,
          recovery: `If you entered a custom model id, choose ${MODELS_HINT} in Settings > AI provider: older models may not support the structured output CodeAtlas uses.`,
        },
        'If you entered a custom model id, choose a listed model in Settings > AI provider.',
      );
    }
    if (status !== undefined && status >= 500) {
      return fail(
        'provider-error',
        {
          code: 'provider_error',
          status,
          summary: `The Anthropic API had an internal error (HTTP ${status}).`,
          recovery: 'Try again in a moment. If it keeps happening, check status.anthropic.com.',
        },
        'Try again in a moment.',
      );
    }
    return fail(
      'provider-error',
      {
        code: 'provider_error',
        status,
        summary: `The Anthropic API returned an error${status ? ` (HTTP ${status})` : ''}${pm ? `: ${pm}` : ''}.`,
        recovery: 'Try again in a moment.',
      },
      'Try again in a moment.',
    );
  }
  if (e instanceof Anthropic.AnthropicError) {
    return fail(
      'provider-error',
      { code: 'client_error', summary: 'The AI request failed before a complete response was received.', recovery: 'Try again.' },
      'Try again.',
    );
  }
  return fail('provider-error', { code: 'unexpected', summary: 'Unexpected error while calling the AI provider.', recovery: 'Try again.' }, 'Try again.');
}

// ------------------------------------------------------------------------------------------ response

export interface MeteredUsage {
  /** model that produced the returned message (a fallback model when one served it) */
  model: string;
  /** input + cache-read + cache-write tokens over every billed attempt */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  estimatedCostUsd: number;
}

interface IterationLike {
  type?: string;
  model?: string | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * Token usage and estimated cost of one response. With server-side fallbacks the top-level usage
 * covers only the attempt that produced the message; `usage.iterations` lists every attempt (the
 * declined one and the fallback), each priced at its own model's rate. The larger of the two
 * estimates is used so the spend cap errs on the safe side.
 */
export function meterMessage(msg: Pick<BetaMessage, 'model' | 'usage'>, requestedModel: string): MeteredUsage {
  const served = typeof msg.model === 'string' && msg.model ? msg.model : requestedModel;
  const u = (msg.usage ?? {}) as Partial<BetaMessage['usage']>;
  const top = {
    input: n(u.input_tokens),
    output: n(u.output_tokens),
    cacheRead: n(u.cache_read_input_tokens),
    cacheWrite: n(u.cache_creation_input_tokens),
  };
  const topCost = estimateCostUsd(served, {
    inputTokens: top.input,
    outputTokens: top.output,
    cacheReadInputTokens: top.cacheRead,
    cacheCreationInputTokens: top.cacheWrite,
  });
  const iterations = (Array.isArray(u.iterations) ? u.iterations : []) as IterationLike[];
  const attempts = iterations.filter((it) => it && (it.type === 'message' || it.type === 'fallback_message'));
  let it = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  for (const a of attempts) {
    const model = typeof a.model === 'string' && a.model ? a.model : a.type === 'message' ? requestedModel : served;
    const part = { input: n(a.input_tokens), output: n(a.output_tokens), cacheRead: n(a.cache_read_input_tokens), cacheWrite: n(a.cache_creation_input_tokens) };
    it = {
      input: it.input + part.input,
      output: it.output + part.output,
      cacheRead: it.cacheRead + part.cacheRead,
      cacheWrite: it.cacheWrite + part.cacheWrite,
      cost: it.cost + estimateCostUsd(model, { inputTokens: part.input, outputTokens: part.output, cacheReadInputTokens: part.cacheRead, cacheCreationInputTokens: part.cacheWrite }),
    };
  }
  const useIterations = attempts.length > 0 && it.cost >= topCost;
  const t = useIterations ? it : { ...top, cost: topCost };
  return {
    model: served,
    inputTokens: t.input + t.cacheRead + t.cacheWrite,
    outputTokens: t.output,
    cacheReadTokens: t.cacheRead,
    estimatedCostUsd: Math.round(t.cost * 1_000_000) / 1_000_000,
  };
}

/**
 * Candidate answer texts of a response: only `text` blocks (thinking blocks carry no answer, and are
 * empty by default). After a server-side fallback, the text after the last `fallback` block is the
 * fallback model's answer; when streaming, a declined partial may precede it, so both readings are tried.
 */
export function answerTexts(msg: Pick<BetaMessage, 'content'>): string[] {
  const blocks = Array.isArray(msg.content) ? msg.content : [];
  const textOf = (bs: typeof blocks) =>
    bs
      .map((b) => (b && b.type === 'text' && typeof b.text === 'string' ? b.text : ''))
      .join('')
      .trim();
  let lastFallback = -1;
  blocks.forEach((b, i) => {
    if (b && (b as { type?: string }).type === 'fallback') lastFallback = i;
  });
  const out: string[] = [];
  if (lastFallback >= 0) out.push(textOf(blocks.slice(lastFallback + 1)));
  out.push(textOf(blocks));
  return [...new Set(out.filter(Boolean))];
}

function stripFences(text: string): string {
  const m = /^```(?:json)?\s*\n([\s\S]*?)\n?```\s*$/i.exec(text.trim());
  return m ? m[1] : text;
}

/** Parse + validate the structured answer; throws AiUnavailableError('invalid-output') when unusable. */
export function parseStructured<T>(msg: Pick<BetaMessage, 'content'>, schema: z.ZodType<T>): T {
  const texts = answerTexts(msg);
  if (!texts.length) {
    throw fail('invalid-output', { code: 'empty_answer', summary: 'The AI response contained no answer.', recovery: 'Ask again.' }, 'Ask again.');
  }
  let parsedAny = false;
  let issues = 0;
  for (const text of texts) {
    let json: unknown;
    try {
      json = JSON.parse(stripFences(text));
    } catch {
      continue;
    }
    parsedAny = true;
    const r = schema.safeParse(json);
    if (r.success) return r.data;
    issues = r.error.issues.length;
  }
  if (!parsedAny) {
    throw fail('invalid-output', { code: 'invalid_json', summary: 'The AI response was not valid JSON.', recovery: 'Ask again.' }, 'Ask again.');
  }
  throw fail(
    'invalid-output',
    { code: 'schema_mismatch', summary: `The AI response did not match the expected structure (${issues} validation issue(s)).`, recovery: 'Ask again.' },
    'Ask again.',
  );
}

/** Errors for stop reasons that mean "no usable answer" (checked before reading the content). */
export function stopReasonError(msg: Pick<BetaMessage, 'stop_reason' | 'stop_details'>): AiUnavailableError | null {
  if (msg.stop_reason === 'refusal') {
    const d = msg.stop_details as { category?: string | null } | null | undefined;
    const category = d && typeof d.category === 'string' ? d.category : null;
    return fail(
      'refusal',
      {
        code: 'refusal',
        summary: `The AI model declined this request${category ? ` (category: ${category})` : ''}.`,
        recovery: 'Rephrase the question or ask about a different part of the code.',
      },
      'Rephrase the question or ask about a different part of the code.',
    );
  }
  if (msg.stop_reason === 'max_tokens') {
    return fail(
      'invalid-output',
      { code: 'max_tokens', summary: 'The AI answer was cut off at the output limit.', recovery: 'Ask a narrower question or choose a shorter explanation.' },
      'Ask a narrower question or choose a shorter explanation.',
    );
  }
  if (msg.stop_reason === 'model_context_window_exceeded') {
    return fail(
      'invalid-output',
      { code: 'context_window', summary: "The request exceeded the model's context window.", recovery: 'Ask about a smaller part of the code.' },
      'Ask about a smaller part of the code.',
    );
  }
  return null;
}

// ------------------------------------------------------------------------------------------ client

/** Alone it would be allowed, together with the answers that are being written it could pass the limit. */
export function tooManyForTheCap(): AiUnavailableError {
  const summary = 'Another AI answer is being written, and both together could pass your monthly AI limit.';
  const recovery = 'Wait until the other answer is there, then try again.';
  return new AiUnavailableError('spend-cap', `${summary} ${recovery}`, { code: 'spend_cap_busy', summary, recovery });
}

/** The most that a request can cost, before it is sent. */
export function highestCostUsd(params: MessageCreateParamsNonStreaming): number {
  return estimateCostUsd(params.model, { inputTokens: estimateTokens(JSON.stringify([params.system, params.messages])), outputTokens: params.max_tokens });
}

export class AnthropicAiClient implements AiClient {
  readonly model: string;
  /** estimated spend by this client instance (added to the month's spend for the cap check) */
  private spentUsd = 0;

  constructor(
    private readonly settings: AiRuntimeSettings,
    private readonly onUsage: (u: AiUsageRecord) => void,
    private readonly transport: MessagesTransport,
  ) {
    this.model = settings.model && settings.model.trim() ? settings.model.trim() : DEFAULT_MODEL_ID;
  }

  async complete<T>(req: AiRequest<T>): Promise<AiResult<T>> {
    const cap = this.settings.monthlySpendCapUsd;
    if (cap != null && this.settings.monthSpendUsd + this.spentUsd >= cap) {
      throw new AiUnavailableError('spend-cap', 'The monthly AI spend cap has been reached. Raise or remove it in Settings > AI provider.', {
        code: 'spend_cap',
        summary: 'The monthly AI spend cap has been reached.',
        recovery: 'Raise or remove the cap in Settings > AI provider, or wait until next month.',
      });
    }
    if (req.signal?.aborted) {
      throw mapProviderError(new Anthropic.APIUserAbortError());
    }

    const params = buildMessageParams({
      model: this.model,
      system: `${SAFETY_PREAMBLE}\n\n${req.system}`,
      user: scrubSecrets(req.user),
      jsonSchema: zodJsonSchema(req.schema as z.ZodType<unknown>),
      maxTokens: Math.max(MIN_MAX_TOKENS, req.maxTokens ?? DEFAULT_MAX_TOKENS),
      effort: DEFAULT_EFFORT,
    });

    let msg: BetaMessage;
    try {
      msg = await this.transport.create(params, { signal: req.signal, onStopped: (partial) => void this.recordUsage(req, partial) });
    } catch (e) {
      throw mapProviderError(e, { model: this.model });
    }

    // Tokens were billed whatever the outcome: meter before interpreting the response.
    const usage = this.recordUsage(req, msg);
    const stop = stopReasonError(msg);
    if (stop) throw stop;
    return { data: parseStructured(msg, req.schema), usage };
  }

  private recordUsage<T>(req: AiRequest<T>, msg: BetaMessage): AiUsageRecord {
    const m = meterMessage(msg, this.model);
    this.spentUsd += m.estimatedCostUsd;
    const rec: AiUsageRecord = {
      projectId: req.projectId,
      purpose: req.purpose,
      model: m.model,
      inputTokens: m.inputTokens,
      outputTokens: m.outputTokens,
      estimatedCostUsd: m.estimatedCostUsd,
      cacheHit: m.cacheReadTokens > 0,
      at: new Date().toISOString(),
    };
    try {
      this.onUsage(rec);
    } catch {
      /* metering failures must not break the request */
    }
    return rec;
  }
}
