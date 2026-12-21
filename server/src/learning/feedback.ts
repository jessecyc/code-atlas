/**
 * Feedback on an idea explained in the reader's own words. Only AI can judge free text, so without AI there is no
 * feedback at all: the request answers 409 ai_locked with the reason and the next step, like every AI request.
 * The model compares the reader's words with the library's own text about the idea; the project is not sent.
 */
import type { CheckAnswer, Concept, Project } from '@codeatlas/shared';
import { z } from 'zod';
import { mayAskFor } from '../ai/access.js';
import { AiUnavailableError } from '../ai/errors.js';
import { estimateCostUsd, estimateTokens } from '../ai/pricing.js';
import { describeProblem } from '../ai/problems.js';
import { SAFETY_PREAMBLE, wrapUntrusted } from '../ai/prompts.js';
import { AiLockedError } from '../explain/request.js';
import { ApiHttpError } from '../routes/errors.js';
import type { AppContext } from '../services/types.js';
import { AI_UNCERTAINTY, type GradeResult } from './questions.js';
import type { InternalCheck } from './types.js';

/** shorter than this says nothing yet */
export const MIN_OWN_WORDS = 20;
const MAX_OWN_WORDS = 6000;
const TYPICAL_OUTPUT_TOKENS = 700;

const COVERS = { most: 1, some: 0.5, little: 0 } as const;

const Feedback = z.object({
  /** two to four short sentences: what is right, what is missing or mixed up */
  feedback: z.string().min(1).max(2000),
  covers: z.enum(['most', 'some', 'little']),
});

const SYSTEM = [
  'A learner explains a programming idea in their own words. Compare the explanation with the reference text about the idea.',
  'Write two to four short, kind and specific sentences: first what the learner got right, then what is missing or mixed up, if anything.',
  'Use plain words for someone who may never have programmed. No grades, no scores, no praise without a reason.',
  'Judge only against the reference and general knowledge of the idea; say nothing about any project.',
  'Write in the language the learner wrote in.',
  'Set "covers" to "most" when the explanation gets the core of the idea right, "some" when it is partly right, "little" when it is mostly missing or wrong.',
  'Return JSON {"feedback": string, "covers": "most" | "some" | "little"}.',
].join('\n');

export async function ownWordsFeedback(app: AppContext, project: Project, concept: Concept, check: InternalCheck, { text }: CheckAnswer): Promise<GradeResult> {
  const words = (text ?? '').trim();
  const user = [wrapUntrusted('reference', referenceText(concept)), '', wrapUntrusted('learner-explanation', words.slice(0, MAX_OWN_WORDS))].join('\n');
  const access = app.settings.access(project, estimateUsd(app, user));
  const { client } = app.settings.aiForProject(project);
  if (!client || !mayAskFor(access, 'user')) throw new AiLockedError(access);
  if (words.length < MIN_OWN_WORDS) {
    throw new ApiHttpError(400, 'too_short', 'Write a few sentences first.', `Use at least ${MIN_OWN_WORDS} characters.`);
  }
  try {
    const answer = await client.complete({ purpose: 'grade', projectId: project.id, system: SYSTEM, user, schema: Feedback, maxTokens: 2_000 });
    return {
      checkId: check.id,
      correct: null,
      score: COVERS[answer.data.covers],
      feedback: answer.data.feedback.trim(),
      evidence: [],
      evaluation: 'ai-graded',
      uncertainty: AI_UNCERTAINTY,
    };
  } catch (error) {
    if (!(error instanceof AiUnavailableError)) throw error;
    const problem = describeProblem(error);
    const now = app.settings.access(project);
    if (problem.kind === 'lasting' && now.state !== 'ready') throw new AiLockedError(now);
    throw new ApiHttpError(503, problem.error.code, problem.error.message, problem.error.recovery);
  }
}

/** the library's text about the idea, at the two plainest depths */
function referenceText(concept: Concept): string {
  const depths = [concept.depths[0], concept.depths[1]].filter((d): d is string => Boolean(d));
  return [`${concept.name}: ${concept.summary}`, ...depths, concept.misconceptions.length ? `Common mistakes:\n- ${concept.misconceptions.join('\n- ')}` : ''].filter(Boolean).join('\n\n');
}

function estimateUsd(app: AppContext, user: string): number {
  const { model } = app.settings.access();
  const outputTokens = app.repos.ai.averageOutputTokens('grade', model) ?? TYPICAL_OUTPUT_TOKENS;
  return estimateCostUsd(model, { inputTokens: estimateTokens(SAFETY_PREAMBLE + SYSTEM + user), outputTokens });
}
