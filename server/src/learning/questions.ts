/**
 * Questions about an idea, all from the library: questions with one right answer, written and checked by hand, and
 * "say it in your own words", which only AI can answer (see ./feedback.ts). Nothing here is made from a project, so a
 * question is the same for every project, and the right answers stay on the server.
 */
import type { CheckAnswer, CheckResult, Concept, ConceptCheck, PracticeCheck } from '@codeatlas/shared';
import { getConcept, listConcepts } from '../knowledge/index.js';
import type { InternalCheck } from './types.js';

/** "own-words:event-loop" */
const OWN_WORDS = 'own-words:';
/** AI feedback can be wrong; the reader is told so */
export const AI_UNCERTAINTY = 'Written by AI, so it can be wrong.';

export type GradeResult = Omit<CheckResult, 'mastery'>;

/** The questions of one idea, the library's first, then "in your own words". */
export function ideaQuestions(concept: Concept): InternalCheck[] {
  return [...concept.checks.filter(isAnswerable).map((c) => libraryQuestion(concept, c)), ownWords(concept)];
}

/** What the reader is shown: never the answer. */
export function toPublicCheck({ id, kind, prompt, options, conceptId, evaluation, depth }: InternalCheck): PracticeCheck {
  return { id, kind, prompt, ...(options ? { options: [...options] } : {}), hints: [], conceptId, evaluation, depth };
}

export function publicQuestions(concept: Concept): PracticeCheck[] {
  return ideaQuestions(concept).map(toPublicCheck);
}

/** A question by its id, wherever it is in the library. */
export function findQuestion(checkId: string): InternalCheck | null {
  if (checkId.startsWith(OWN_WORDS)) {
    const concept = getConcept(`concept:${checkId.slice(OWN_WORDS.length)}`);
    return concept ? ownWords(concept) : null;
  }
  for (const concept of listConcepts()) {
    const check = concept.checks.find((c) => c.id === checkId);
    if (check && isAnswerable(check)) return libraryQuestion(concept, check);
  }
  return null;
}

/** A picked option is right or not. A wrong pick only says so, so that the next try still means something. */
export function gradeOption(check: InternalCheck, { optionIndex }: CheckAnswer): GradeResult {
  const options = check.options?.length ?? 0;
  if (typeof optionIndex !== 'number' || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= options) {
    return { checkId: check.id, correct: null, score: null, feedback: `Pick one of the ${options} answers.`, evidence: [], evaluation: 'deterministic' };
  }
  const correct = optionIndex === check.answer.optionIndex;
  return {
    checkId: check.id,
    correct,
    score: correct ? 1 : 0,
    feedback: correct ? `Correct. ${check.answer.why}` : 'Not this one. Try another answer.',
    evidence: [],
    evaluation: 'deterministic',
  };
}

const isAnswerable = (c: ConceptCheck): boolean => c.options.length >= 2 && c.answerIndex >= 0 && c.answerIndex < c.options.length;

function libraryQuestion(concept: Concept, c: ConceptCheck): InternalCheck {
  return {
    id: c.id,
    kind: 'multiple-choice',
    prompt: c.prompt,
    options: [...c.options],
    hints: [],
    conceptId: concept.id,
    evaluation: 'deterministic',
    depth: c.depth,
    answer: { optionIndex: c.answerIndex, why: c.explanation },
    subjectId: concept.id,
  };
}

function ownWords(concept: Concept): InternalCheck {
  return {
    id: `${OWN_WORDS}${concept.id.replace(/^concept:/, '')}`,
    kind: 'self-explain',
    prompt: `Explain ${concept.name} in your own words, as you would to a friend.`,
    hints: [],
    conceptId: concept.id,
    evaluation: 'ai-graded',
    depth: 1,
    answer: {},
    subjectId: concept.id,
  };
}
