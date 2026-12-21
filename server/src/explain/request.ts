/** One request to the AI provider that somebody is waiting for: permission first, then the request, then the check. */
import type { AiAccessInfo } from '@codeatlas/shared';
import type { z } from 'zod';
import { mayAskFor } from '../ai/access.js';
import { AiUnavailableError } from '../ai/errors.js';
import type { AiClient } from '../ai/index.js';
import { estimateCostUsd, estimateTokens } from '../ai/pricing.js';
import { describeProblem } from '../ai/problems.js';
import { SAFETY_PREAMBLE } from '../ai/prompts.js';
import { slotContext, type SlotContext } from '../ai/slots/index.js';
import { ApiHttpError } from '../routes/errors.js';
import { requireProject, type RevisionScope } from '../routes/helpers.js';
import type { AppContext } from '../services/types.js';

/** AI may not be used for this project right now; `access` says why and what to do. */
export class AiLockedError extends ApiHttpError {
  constructor(access: AiAccessInfo) {
    super(409, 'ai_locked', access.message, undefined, access);
  }
}

export interface Prompt<Raw> {
  purpose: 'explain' | 'ask';
  system: string;
  user: string;
  schema: z.ZodType<Raw>;
  /** expected length of the answer, thinking included, until there are real answers to learn from */
  typicalOutputTokens: number;
}

export interface Written<T> {
  content: T;
  model: string;
}

/** What AI works from. A project stored by an older CodeAtlas does not have it: it is read again when it is opened. */
export function requireMaterial(app: AppContext, scope: RevisionScope): SlotContext {
  const ctx = slotContext(app, scope);
  if (ctx) return ctx;
  const access = app.settings.access(scope.project);
  if (!mayAskFor(access, 'user')) throw new AiLockedError(access);
  throw new ApiHttpError(409, 'needs_update', 'This project has to be read again first.', 'Open the project; CodeAtlas reads it again by itself.');
}

/** `check` throws when nothing of the answer can be shown. An answer in the wrong language is asked for once more. */
export async function askModel<Raw, T>(app: AppContext, projectId: string, prompt: Prompt<Raw>, check: (raw: Raw) => T): Promise<Written<T>> {
  const { purpose, system, user, schema } = prompt;
  for (let attempt = 0; ; attempt++) {
    const client = permittedClient(app, projectId, prompt);
    try {
      const answer = await client.complete({ purpose, projectId, system, user, schema });
      return { content: check(answer.data), model: answer.usage.model };
    } catch (error) {
      if (!(error instanceof AiUnavailableError)) throw error;
      if (error.detail?.code !== 'wrong_language' || attempt > 0) throw reported(app, projectId, error);
    }
  }
}

type Sent = Pick<Prompt<unknown>, 'purpose' | 'system' | 'user' | 'typicalOutputTokens'>;

/** Looked up for every request: the key, the limit or the permission can have changed since the last one. */
function permittedClient(app: AppContext, projectId: string, prompt: Sent): AiClient {
  const project = requireProject(app, projectId);
  const access = app.settings.access(project, estimateUsd(app, prompt));
  const { client } = app.settings.aiForProject(project);
  if (!client || !mayAskFor(access, 'user')) throw new AiLockedError(access);
  return client;
}

function estimateUsd(app: AppContext, { purpose, system, user, typicalOutputTokens }: Sent): number {
  const { model } = app.settings.access();
  const outputTokens = app.repos.ai.averageOutputTokens(purpose, model) ?? typicalOutputTokens;
  return estimateCostUsd(model, { inputTokens: estimateTokens(SAFETY_PREAMBLE + system + user), outputTokens });
}

/** A rejected key or an empty account concerns every page, so it is reported the way every page shows it. */
function reported(app: AppContext, projectId: string, error: AiUnavailableError): ApiHttpError {
  const problem = describeProblem(error);
  const access = app.settings.access(requireProject(app, projectId));
  if (problem.kind === 'lasting' && access.state !== 'ready') return new AiLockedError(access);
  return new ApiHttpError(503, problem.error.code, problem.error.message, problem.error.recovery);
}
