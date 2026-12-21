/** A conversation: every question with its answer, the sources one press away, and what could be asked next. */
import { useEffect, useRef } from 'react';
import { CircleHelp } from 'lucide-react';
import type { AskResponse, ExplainVariant, Revision } from '@codeatlas/shared';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { useProject, useProjectParams } from '../../lib/hooks';
import { dayText } from '../../lib/words';
import { AiMark } from '../ai/AiSlot';
import { AiCouldNotTell, AiStatements, quotesLeftOut } from './AiStatements';
import type { AskTurn } from './askStore';
import type { Asking } from './useAsk';

/** names of the other ways to answer, shown above the question they belong to */
const MANNERS: Partial<Record<ExplainVariant, string>> = { simpler: 'Said more simply', deeper: 'In more detail', concrete: 'With an example' };

/** `turns` is never empty; `canAsk` is false while an answer is being written, or while AI cannot be used. */
export function AskThread({ turns, asking, canAsk }: { turns: AskTurn[]; asking: Asking; canAsk: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  const { id, status } = turns[turns.length - 1];
  // the newest question at the top; again when its answer is there, because only then there is enough below it
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: 'start' });
  }, [id, status]);
  return (
    <ol className="ask-thread" ref={list} aria-live="polite">
      {turns.map((t, i) => (
        <li key={t.id}>
          <p className="ask-question">
            {t.question}
            <span className="ask-question-about">{[t.about.scope.type === 'project' ? null : `About ${t.about.label}`, MANNERS[t.variant]].filter(Boolean).join('. ')}</span>
          </p>
          <TurnAnswer turn={t} asking={asking} canAsk={canAsk} last={i === turns.length - 1} />
        </li>
      ))}
    </ol>
  );
}

interface AnswerProps {
  turn: AskTurn;
  asking: Asking;
  canAsk: boolean;
  /** only the newest answer offers what to ask next */
  last: boolean;
}

function TurnAnswer({ turn, asking, canAsk, last }: AnswerProps) {
  if (turn.status === 'pending') {
    return (
      <div className="ask-waiting">
        <p role="status">AI is looking at the code. This takes a moment.</p>
        <Skeleton lines={3} label="Writing the answer" />
      </div>
    );
  }
  if (!turn.answer) {
    return (
      <ErrorState
        title="There is no answer"
        message={turn.error?.message ?? 'The question could not be answered.'}
        recovery={turn.error?.recovery}
        onRetry={canAsk ? () => asking.retry(turn) : undefined}
      />
    );
  }
  return (
    <>
      <AnswerText answer={turn.answer} />
      {last && canAsk ? <AskNext turn={turn} answer={turn.answer} asking={asking} /> : null}
    </>
  );
}

function AnswerText({ answer }: { answer: AskResponse }) {
  const { projectId, rev } = useProjectParams();
  const versions = useProject(projectId).data?.revisions ?? [];
  const older = answer.revisionId === rev ? null : answer.revisionId;
  // when the files do not answer the question, that is the first thing to say
  const cannotTell = answer.undetermined ? answer.blocks.find((b) => b.type === 'unknown') : undefined;
  const blocks = answer.blocks.filter((b) => b !== cannotTell);
  const leftOut = quotesLeftOut(answer.droppedCitations);
  return (
    <div className="ask-answer">
      {cannotTell ? (
        <p className="ask-cannot-tell">
          <CircleHelp size={17} aria-hidden />
          {cannotTell.text}
        </p>
      ) : null}
      <AiStatements blocks={blocks} version={older} />
      <AiCouldNotTell blocks={blocks} title={cannotTell ? 'What is missing to answer it' : undefined} />
      <div className="ui-ai-foot">
        <AiMark size={14} />
        <span>
          Written by AI. {older ? `${olderText(versions, older)} ` : ''}
          {leftOut ?? 'Check the sources before you rely on it.'}
        </span>
      </div>
    </div>
  );
}

function olderText(versions: Revision[], id: string): string {
  const read = versions.find((v) => v.id === id);
  return read ? `It is about the version read on ${dayText(read.importedAt)}.` : 'It is about an older version.';
}

function AskNext({ turn, answer, asking }: { turn: AskTurn; answer: AskResponse; asking: Asking }) {
  const again = (variant: ExplainVariant) => asking.ask(turn.question, turn.about, variant);
  return (
    <div className="ask-next">
      {answer.followUps.length ? (
        <>
          <h4>You could ask next</h4>
          <Questions items={answer.followUps} onChoose={(q) => asking.ask(q, turn.about)} />
        </>
      ) : null}
      {turn.variant === 'default' && !answer.undetermined ? (
        <div className="ask-again">
          <Button size="sm" onClick={() => again(turn.depth > 1 ? 'simpler' : 'deeper')}>
            {turn.depth > 1 ? 'Say it more simply' : 'Tell me more'}
          </Button>
          <Button size="sm" onClick={() => again('concrete')}>
            Show an example
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Questions that are sent with one press. */
export function Questions({ items, onChoose }: { items: string[]; onChoose: (question: string) => void }) {
  return (
    <ul className="ask-questions">
      {items.map((q) => (
        <li key={q}>
          <button type="button" onClick={() => onChoose(q)}>
            {q}
          </button>
        </li>
      ))}
    </ul>
  );
}
