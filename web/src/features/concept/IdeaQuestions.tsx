/**
 * A few questions from the library to think along with: press an answer and read why. There is no score and no end; a
 * wrong pick is only crossed out. Questions belong to a level, so a reader of the plain text is not asked about code.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { levelOfDepth, TEXT_LEVELS, type AttemptResponse, type CheckAnswer, type PracticeCheck, type TextLevel } from '@codeatlas/shared';
import { Button } from '../../components/ui';
import { api, errorMessage, postJson } from '../../lib/api';
import { count } from '../../lib/words';
import { useRefreshProgress } from '../learn/progressData';
import { Inline } from './IdeaText';

interface IdeaQuestionsProps {
  checks: PracticeCheck[];
  level: TextLevel;
  onLevel: (level: TextLevel) => void;
  projectId: string;
}

export function IdeaQuestions({ checks, level, onLevel, projectId }: IdeaQuestionsProps) {
  const questions = checks.filter((c) => c.kind === 'multiple-choice' && c.options?.length);
  const here = questions.filter((q) => levelOfDepth(q.depth) === level);
  const [at, setAt] = useState(0);
  if (!questions.length) return null;
  const question = here[Math.min(at, here.length - 1)];
  return (
    <section className="idea-part">
      <h3>Think it through</h3>
      {question ? (
        <Question key={question.id} question={question} projectId={projectId} onNext={at < here.length - 1 ? () => setAt(at + 1) : undefined} />
      ) : (
        <OtherLevels questions={questions} onLevel={onLevel} />
      )}
    </section>
  );
}

/** This level has no question; say where they are. */
function OtherLevels({ questions, onLevel }: { questions: PracticeCheck[]; onLevel: (level: TextLevel) => void }) {
  const level = TEXT_LEVELS.find((l) => questions.some((q) => levelOfDepth(q.depth) === l.level))!;
  const n = questions.filter((q) => levelOfDepth(q.depth) === level.level).length;
  // "There is no question for this text. One is in How it works."
  return (
    <p className="idea-note">
      There is no question for this text. {n === 1 ? 'One is' : `${count(n, 'question')} are`} in{' '}
      <button type="button" className="ui-link" onClick={() => onLevel(level.level)}>
        {level.label}
      </button>
      .
    </p>
  );
}

function Question({ question, projectId, onNext }: { question: PracticeCheck; projectId: string; onNext?: () => void }) {
  const [wrong, setWrong] = useState<number[]>([]);
  const refresh = useRefreshProgress(projectId);
  const answer = useMutation({
    mutationFn: (optionIndex: number) => postJson<AttemptResponse>(api.attempt(projectId, question.id), { optionIndex } satisfies CheckAnswer),
    onSuccess: (result, picked) => {
      if (!result.correct) setWrong((w) => [...w, picked]);
      refresh();
    },
  });
  const right = answer.data?.correct ? answer.variables : undefined;
  return (
    <>
      <p className="idea-question">
        <Inline text={question.prompt} />
      </p>
      <ul className="idea-options">
        {question.options!.map((option, i) => (
          <li key={option}>
            <button
              type="button"
              className={i === right ? 'idea-option right' : 'idea-option'}
              disabled={right !== undefined || wrong.includes(i)}
              aria-busy={(answer.isPending && answer.variables === i) || undefined}
              onClick={() => answer.mutate(i)}
            >
              <span>
                <Inline text={option} />
              </span>
              {i === right ? <Check size={17} aria-label="This is it" /> : wrong.includes(i) ? <span className="idea-not">Not this one</span> : null}
            </button>
          </li>
        ))}
      </ul>
      <div aria-live="polite">
        {right !== undefined ? (
          <p className="idea-why">
            <strong>That is it.</strong> <Inline text={explanation(answer.data!.feedback)} />
          </p>
        ) : wrong.length && !answer.isPending ? (
          <p className="idea-note">Not this one. Pick another, or read the text above again.</p>
        ) : null}
        {answer.error ? <p className="idea-error">Your answer could not be looked at. {errorMessage(answer.error).message}</p> : null}
      </div>
      {right !== undefined && onNext ? <Button onClick={onNext}>Another question</Button> : null}
    </>
  );
}

/** the server starts its answer with a verdict of its own */
function explanation(feedback: string): string {
  return feedback.replace(/^Correct\.\s*/, '');
}
