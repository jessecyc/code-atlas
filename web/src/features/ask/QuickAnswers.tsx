/**
 * The questions most people have about a project, answered from its files without AI. Each answer opens in place, with
 * the lines that prove it and the way to the full list.
 */
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { asksIfSafe, type QuickAnswersResponse, type Statement } from '@codeatlas/shared';
import { ErrorState, Places, Skeleton } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useProjectParams, useQuickAnswers } from '../../lib/hooks';
import { targetUrl } from '../../lib/nav';

type QuickAnswer = QuickAnswersResponse['answers'][number];

/** `about`: only the questions that these words are about; nothing when there are none */
export function QuickAnswers({ about }: { about?: string }) {
  const { projectId, rev } = useProjectParams();
  const query = useQuickAnswers(projectId, rev);
  const [open, setOpen] = useState<string | null>(null);
  if (about !== undefined) {
    const meant = questionsFor(query.data?.answers ?? [], about);
    return meant.length ? <QuestionList answers={meant} open={open} onOpen={setOpen} /> : null;
  }
  if (query.isPending) return <Skeleton lines={7} label="Loading the questions" />;
  if (!query.data) return <ErrorState title="The answers could not be loaded" {...errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  if (!query.data.answers.length) return <p className="small muted">The answers are there as soon as the project has been read again.</p>;
  return <QuestionList answers={query.data.answers} open={open} onOpen={setOpen} />;
}

function QuestionList({ answers, open, onOpen }: { answers: QuickAnswer[]; open: string | null; onOpen: (id: string | null) => void }) {
  return (
    <ul className="ask-quick">
      {answers.map((a) => (
        <Question key={a.id} answer={a} open={open === a.id} onToggle={() => onOpen(open === a.id ? null : a.id)} />
      ))}
    </ul>
  );
}

/** Words too short or too common to say which question is meant. */
const EVERYWHERE = /^(.{1,2}|the|what|which|where|how|does|can|its|this|that|and|for)$/i;

/** The questions that the words someone types are about: "start", "where is the data", "virus". */
export function questionsFor(answers: QuickAnswer[], typed: string): QuickAnswer[] {
  const words = typed.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w && !EVERYWHERE.test(w));
  return answers.filter((a) => (a.id === 'safe' && asksIfSafe(typed)) || a.question.toLowerCase().split(/[^\p{L}]+/u).some((q) => !EVERYWHERE.test(q) && words.includes(q)));
}

function Question({ answer, open, onToggle }: { answer: QuickAnswer; open: boolean; onToggle: () => void }) {
  const { projectId, rev, pinned } = useProjectParams();
  const id = useId();
  return (
    <li className={open ? 'is-open' : undefined}>
      <button type="button" className="ask-quick-question" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}>
        <ChevronRight size={15} aria-hidden />
        {answer.question}
      </button>
      {open ? (
        <div id={id} className="ask-quick-answer">
          <StatementList statements={answer.statements} />
          {answer.more ? (
            <Link className="ui-link" to={targetUrl(projectId, answer.more.target, pinned ? rev : null)}>
              Open “{answer.more.label}”
            </Link>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

const SHOWN = 6;

/** Statements one below the other; the author's own words stand together, marked as a quotation. */
function StatementList({ statements }: { statements: Statement[] }) {
  const [all, setAll] = useState(false);
  const shown = all || statements.length <= SHOWN + 1 ? statements : statements.slice(0, SHOWN);
  const rest = statements.length - shown.length;
  return (
    <>
      {groupQuotes(shown).map((g, i) =>
        g.quotes ? (
          <figure key={i} className="ui-quote small">
            <ul className="ask-quick-quotes" lang="und">
              {g.quotes.map((q) => (
                <li key={q.text}>{q.text}</li>
              ))}
            </ul>
            <figcaption>
              In the author’s words <Places refs={g.quotes.flatMap((q) => q.refs)} />
            </figcaption>
          </figure>
        ) : (
          <div key={i} className="ask-quick-fact">
            <p>{g.fact.text}</p>
            <Places refs={g.fact.refs} />
          </div>
        ),
      )}
      {rest > 0 ? (
        <button type="button" className="ui-link" onClick={() => setAll(true)}>
          Show {rest} more
        </button>
      ) : null}
    </>
  );
}

type Group = { quotes: Statement[]; fact?: undefined } | { quotes?: undefined; fact: Statement };

/** Quotes from the same file that follow each other are one quotation. */
export function groupQuotes(statements: Statement[]): Group[] {
  const fileOf = (s: Statement) => s.refs[0]?.path;
  return statements.reduce<Group[]>((groups, s) => {
    const last = groups[groups.length - 1]?.quotes;
    if (s.basis !== 'quote') groups.push({ fact: s });
    else if (last && fileOf(last[0]) === fileOf(s)) last.push(s);
    else groups.push({ quotes: [s] });
    return groups;
  }, []);
}
