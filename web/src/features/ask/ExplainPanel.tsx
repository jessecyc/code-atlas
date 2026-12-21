/**
 * "Explain this", for anything in a project: a part or file, a connection, a step, or selected lines. Written by AI.
 * Nothing is sent before a press. An explanation that was written before comes back at no cost, also when AI is off now;
 * otherwise the press shows why AI cannot be used and the next step.
 *
 *   <ExplainPanel projectId={projectId} rev={rev} subject={{ type: 'node', nodeId }} title="Explain this part" />
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { LEVEL_DEPTH, TEXT_LEVELS, type AiAccessInfo, type ExplainRequest, type ExplainResponse, type ExplainSubject, type ExplainVariant, type TextLevel } from '@codeatlas/shared';
import { Button, ErrorState, LevelSwitch, Skeleton } from '../../components/ui';
import { api, ApiRequestError, errorMessage, postJson } from '../../lib/api';
import { useTextLevel } from '../../lib/hooks';
import { dayText } from '../../lib/words';
import { AiLocked, AiMark } from '../ai/AiSlot';
import { useAiState } from '../ai/aiState';
import { useConceptHref, useConceptNames } from '../concept/links';
import { AiCouldNotTell, AiStatements, quotesLeftOut } from './AiStatements';
import './ask.css';

/** Other ways of saying the same; every one is a text of its own. */
export type ExplainManner = Extract<ExplainVariant, 'default' | 'line-by-line' | 'concrete'>;
const MANNERS: Record<Exclude<ExplainManner, 'default'>, string> = {
  'line-by-line': 'Line by line',
  concrete: 'With an example',
};

export interface ExplainPanelProps {
  projectId: string;
  rev: string;
  subject: ExplainSubject;
  /** what the press does: "Explain this step" */
  title?: string;
  /** other ways to explain it, offered below the first explanation */
  variants?: ExplainManner[];
}

function subjectKey(s: ExplainSubject): string {
  switch (s.type) {
    case 'node':
      return `node|${s.nodeId}`;
    case 'edge':
      return `edge|${s.edgeId}`;
    case 'flow-step':
      return `step|${s.flowId}|${s.stepId}`;
    case 'code':
      return `code|${s.path}|${s.startLine}|${s.endLine}`;
    case 'concept':
      return `concept|${s.conceptId}`;
  }
}

interface Wanted {
  level: TextLevel;
  manner: ExplainManner;
}
const keyOf = ({ level, manner }: Wanted): string => `${level}|${manner}`;

/** A new subject starts from the beginning: what was asked for one thing is never sent for another. */
export function ExplainPanel(props: ExplainPanelProps) {
  return <Explain key={subjectKey(props.subject)} {...props} />;
}

function Explain({ projectId, rev, subject, title = 'Explain this', variants = [] }: ExplainPanelProps) {
  const [level] = useTextLevel();
  const [manner, setManner] = useState<ExplainManner>('default');
  // every level and manner is asked for with its own press, because each one costs something
  const [asked, setAsked] = useState<string[]>([]);
  const wanted: Wanted = { level, manner };
  const text = useQuery({
    queryKey: ['rev', projectId, rev, 'explain', subjectKey(subject), level, manner],
    queryFn: ({ signal }) => postJson<ExplainResponse>(api.explain(projectId, rev), { subject, depth: LEVEL_DEPTH[level], variant: manner } satisfies ExplainRequest, signal),
    enabled: asked.includes(keyOf(wanted)),
    staleTime: Infinity,
    retry: false,
  });
  const ask = (next: Wanted) => {
    setManner(next.manner);
    setAsked((before) => [...new Set([...before, keyOf(next)])]);
  };

  const refused = !text.data && Boolean(text.error);

  return (
    <div className="explain" aria-busy={text.isFetching || undefined}>
      {asked.length && !refused ? (
        <div className="explain-ways">
          <LevelSwitch />
          {manner === 'default' ? null : (
            <button type="button" className="ui-link" onClick={() => setManner('default')}>
              Back to the usual explanation
            </button>
          )}
        </div>
      ) : null}
      {text.data ? (
        <>
          <Explanation data={text.data} />
          {manner === 'default' && variants.length ? (
            <div className="explain-ways">
              {variants
                .filter((v): v is Exclude<ExplainManner, 'default'> => v !== 'default')
                .map((v) => (
                  <Button key={v} size="sm" onClick={() => ask({ level, manner: v })}>
                    {MANNERS[v]}
                  </Button>
                ))}
            </div>
          ) : null}
        </>
      ) : text.isFetching ? (
        <div className="explain-waiting">
          <p role="status">AI is reading the code. This takes a moment.</p>
          <Skeleton lines={4} label="Writing the explanation" />
        </div>
      ) : text.error ? (
        <NotExplained title={title} error={text.error} onRetry={() => void text.refetch()} />
      ) : (
        <Offer projectId={projectId} rev={rev} title={title} wanted={asked.length ? wanted : null} onAsk={() => ask(wanted)} />
      )}
    </div>
  );
}

/** The press that asks for the text. After the first one it names what is missing: another level or another way. */
function Offer({ projectId, rev, title, wanted, onAsk }: { projectId: string; rev: string; title: string; wanted: Wanted | null; onAsk: () => void }) {
  const access = useAiState(projectId, rev).data?.access;
  const way = wanted && (wanted.manner === 'default' ? TEXT_LEVELS.find((l) => l.level === wanted.level)?.label : MANNERS[wanted.manner]);
  return (
    <div className="explain-offer">
      <Button onClick={onAsk}>
        <AiMark size={15} /> {title}
        {way ? `: ${way.toLowerCase()}` : ''}
      </Button>
      <span>{access && access.state !== 'ready' ? 'Available with AI.' : 'Written by AI, with the lines it is based on.'}</span>
    </div>
  );
}

function NotExplained({ title, error, onRetry }: { title: string; error: unknown; onRetry: () => void }) {
  if (error instanceof ApiRequestError && error.code === 'ai_locked') {
    return <AiLocked gives={title} access={error.details as AiAccessInfo} />;
  }
  return <ErrorState title="There is no explanation" {...errorMessage(error)} onRetry={onRetry} />;
}

function Explanation({ data }: { data: ExplainResponse }) {
  const ideaHref = useConceptHref();
  const ideaName = useConceptNames();
  const leftOut = quotesLeftOut(data.droppedCitations);
  // the server says so when it shows a text that was written from older code
  const older = /the code has changed/i.test(data.modeNote);
  return (
    <div className="explain-text">
      <AiStatements blocks={data.blocks} />
      <AiCouldNotTell blocks={data.blocks} />
      {data.prerequisites.length ? (
        <p className="explain-ideas">
          Ideas used here:{' '}
          {data.prerequisites.map((id) => (
            <Link key={id} className="ui-link" to={ideaHref(id)}>
              {ideaName(id)}
            </Link>
          ))}
        </p>
      ) : null}
      <div className="ui-ai-foot">
        <AiMark size={14} />
        <span>
          Written by AI on {dayText(data.generatedAt)}.{older ? ' The code has changed since then.' : ''}
          {leftOut ? ` ${leftOut}` : ''}
        </span>
      </div>
    </div>
  );
}
