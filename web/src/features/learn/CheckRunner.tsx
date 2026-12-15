/**
 * Practice check runner (BRD FR-14), reused by the concept drawer and lessons.
 * Answers are graded on the server; the evaluation method is disclosed up front and
 * the result states honestly whether it was graded, self-assessed or AI-graded.
 * Fully keyboard operable (radio groups, up/down reordering, native inputs).
 */
import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  CircleCheck,
  CircleDot,
  CircleX,
  Code2,
  ExternalLink,
  GripVertical,
  Lightbulb,
  ListOrdered,
  MessageSquare,
  Network,
  RotateCcw,
  Search,
  Send,
  Target,
  TrendingUp,
} from 'lucide-react';
import type { AttemptResponse, CheckAnswer, CheckKind, FilesResponse, PracticeCheck } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import { api, errorMessage, getJson, postJson } from '../../lib/api';
import { targetUrl } from '../../lib/nav';
import { Badge, Button, ErrorState } from '../../components/ui';
import { SourceRefLink } from '../../components/Evidence';
import { Markdown } from '../../components/Markdown';
import { MasteryBadge } from './mastery';
import { moveItem } from './learnModel';
import { reviewWhenText } from './reviewModel';
import '../concept/common.css';
import './learn.css';

const KIND: Record<CheckKind, { label: string; Icon: typeof Target }> = {
  'multiple-choice': { label: 'Multiple choice', Icon: ListOrdered },
  'identify-component': { label: 'Identify the component', Icon: Network },
  predict: { label: 'Predict the outcome', Icon: TrendingUp },
  'order-steps': { label: 'Put the steps in order', Icon: ListOrdered },
  'locate-code': { label: 'Find it in the code', Icon: Code2 },
  'self-explain': { label: 'Explain in your own words', Icon: MessageSquare },
};

const EVALUATION: Record<PracticeCheck['evaluation'], string> = {
  deterministic: 'Checked automatically against the analysis of this revision.',
  'rubric-self-assessed': 'Self-assessed: you compare your answer with the rubric. CodeAtlas does not grade it.',
  'ai-graded': 'Graded by an AI model. The grade may be wrong and is not a credential.',
};

export function CheckRunner({
  check,
  projectId,
  rev = 'active',
  index,
  onResult,
  allowRetry = true,
}: {
  check: PracticeCheck;
  projectId: string;
  rev?: string;
  index?: number;
  /** called once the server graded (or recorded) an answer, e.g. by the review session */
  onResult?: (result: AttemptResponse) => void;
  /** offer "Try again" after a result (the review session moves on to the next item instead) */
  allowRetry?: boolean;
}) {
  const qc = useQueryClient();
  const uid = useId();
  const [optionIndex, setOptionIndex] = useState<number | null>(null);
  const [order, setOrder] = useState<string[]>(() => check.items?.map((i) => i.id) ?? []);
  const [locPath, setLocPath] = useState('');
  const [locLine, setLocLine] = useState('');
  const [text, setText] = useState('');
  const [rubric, setRubric] = useState<number[]>([]);
  const [hintsShown, setHintsShown] = useState(0);

  const attempt = useMutation({
    mutationFn: (a: CheckAnswer) => postJson<AttemptResponse>(api.attempt(projectId, check.id), a),
    onSuccess: (r) => {
      onResult?.(r);
      qc.invalidateQueries({ queryKey: ['project', projectId, 'progress'] });
      qc.invalidateQueries({ queryKey: ['concept'] });
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'rev' && q.queryKey[1] === projectId && q.queryKey[3] === 'concepts' });
    },
  });
  const result = attempt.data;
  const locked = Boolean(result) || attempt.isPending;

  const answer: CheckAnswer | null = (() => {
    switch (check.kind) {
      case 'multiple-choice':
      case 'identify-component':
      case 'predict':
        return optionIndex === null ? null : { optionIndex };
      case 'order-steps':
        return order.length ? { order } : null;
      case 'locate-code': {
        const line = Number(locLine);
        return locPath && Number.isInteger(line) && line >= 1 ? { location: { path: locPath, line } } : null;
      }
      case 'self-explain':
        return text.trim().length >= 10 ? { text: text.trim(), rubricCovered: rubric } : null;
    }
  })();

  const k = KIND[check.kind];
  const promptId = `${uid}-prompt`;

  return (
    <article className="check" aria-labelledby={promptId}>
      <header className="check-head">
        <span className="check-kind">
          <k.Icon size={13} aria-hidden /> {index !== undefined ? `Check ${index + 1} · ` : ''}
          {k.label}
        </span>
        <Badge title={DEPTH_LABELS[check.depth]}>D{check.depth}</Badge>
      </header>
      <div id={promptId} className="check-prompt">
        <Markdown>{check.prompt}</Markdown>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (answer && !locked) attempt.mutate(answer);
        }}
      >
        <fieldset className="check-body" disabled={locked}>
          <legend className="sr-only">Your answer</legend>
          {check.kind === 'multiple-choice' || check.kind === 'identify-component' || check.kind === 'predict' ? (
            <div role="radiogroup" aria-labelledby={promptId} className="check-options">
              {(check.options ?? []).map((opt, i) => (
                <label key={i} className={`check-option${optionIndex === i ? ' selected' : ''}`}>
                  <input type="radio" name={`${uid}-opt`} checked={optionIndex === i} onChange={() => setOptionIndex(i)} />
                  <span className="grow">
                    <Markdown>{opt}</Markdown>
                  </span>
                </label>
              ))}
              {!check.options?.length ? <p className="small muted">This check has no options to choose from.</p> : null}
            </div>
          ) : null}

          {check.kind === 'order-steps' ? <OrderSteps check={check} order={order} setOrder={setOrder} disabled={locked} /> : null}

          {check.kind === 'locate-code' ? (
            <LocateCode projectId={projectId} rev={rev} path={locPath} setPath={setLocPath} line={locLine} setLine={setLocLine} enabled={!locked} />
          ) : null}

          {check.kind === 'self-explain' ? (
            <div className="col" style={{ gap: 10 }}>
              <label className="field">
                Your explanation
                <textarea
                  className="textarea"
                  rows={5}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Explain it as if to a teammate who has not seen this code…"
                />
              </label>
              {check.rubric?.length ? (
                <fieldset className="check-rubric">
                  <legend className="small">Tick the points your explanation covers (self-check):</legend>
                  {check.rubric.map((r, i) => (
                    <label key={i} className="row small" style={{ alignItems: 'flex-start' }}>
                      <input
                        type="checkbox"
                        checked={rubric.includes(i)}
                        onChange={(e) => setRubric(e.target.checked ? [...rubric, i] : rubric.filter((x) => x !== i))}
                        style={{ marginTop: 4 }}
                      />
                      <span>{r}</span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </div>
          ) : null}
        </fieldset>

        <p className="check-eval xs subtle">{EVALUATION[check.evaluation]}</p>

        {check.hints.length ? (
          <div className="check-hints">
            {check.hints.slice(0, hintsShown).map((h, i) => (
              <div key={i} className="ca-note">
                <Lightbulb size={13} aria-hidden style={{ color: 'var(--warn)' }} />
                <span>
                  <strong>Hint {i + 1}:</strong> {h}
                </span>
              </div>
            ))}
            {hintsShown < check.hints.length && !result ? (
              <button type="button" className="btn ghost sm" onClick={() => setHintsShown(hintsShown + 1)}>
                <Lightbulb size={13} aria-hidden /> {hintsShown === 0 ? 'Show a hint' : 'Show another hint'} ({hintsShown + 1} of {check.hints.length}
                )
              </button>
            ) : null}
          </div>
        ) : null}

        {!result ? (
          <div className="row" style={{ marginTop: 10 }}>
            <Button type="submit" variant="primary" size="sm" disabled={!answer} loading={attempt.isPending}>
              <Send size={13} aria-hidden /> {check.kind === 'self-explain' ? 'Submit explanation' : 'Check answer'}
            </Button>
            {!answer && !attempt.isPending ? (
              <span className="xs subtle">
                {check.kind === 'self-explain'
                  ? 'Write at least a sentence first.'
                  : check.kind === 'locate-code'
                    ? 'Choose a file and a line number.'
                    : check.kind === 'order-steps'
                      ? 'Arrange the steps, then check.'
                      : 'Choose an answer.'}
              </span>
            ) : null}
          </div>
        ) : null}
      </form>

      {attempt.isError ? (
        <div style={{ marginTop: 10 }}>
          <ErrorState
            title="Your answer could not be checked"
            message={errorMessage(attempt.error).message}
            recovery={errorMessage(attempt.error).recovery ?? 'Your answer is still here; try again.'}
            onRetry={() => answer && attempt.mutate(answer)}
          />
        </div>
      ) : null}

      <div aria-live="polite">
        {result ? (
          <div className={`check-result ${result.correct === true ? 'correct' : result.correct === false ? 'incorrect' : 'ungraded'}`}>
            <div className="check-verdict">
              {result.correct === true ? (
                <>
                  <CircleCheck size={16} aria-hidden /> Correct
                </>
              ) : result.correct === false ? (
                <>
                  <CircleX size={16} aria-hidden /> Not quite
                </>
              ) : (
                <>
                  <CircleDot size={16} aria-hidden /> Recorded — not graded
                </>
              )}
              {result.score !== null ? <span className="xs subtle">score {Math.round(result.score * 100)}%</span> : null}
            </div>
            {result.feedback ? <Markdown>{result.feedback}</Markdown> : null}
            {result.misconception ? (
              <div className="callout warn small" style={{ marginTop: 8 }}>
                <strong>Common misconception:</strong> {result.misconception}
              </div>
            ) : null}
            {result.evidence.length ? (
              <div className="ca-chips" style={{ marginTop: 8 }}>
                <span className="xs subtle">Evidence:</span>
                {result.evidence.map((r, i) => (
                  <SourceRefLink key={i} sref={r} projectId={projectId} />
                ))}
              </div>
            ) : null}
            {result.uncertainty ? (
              <p className="xs subtle" style={{ marginTop: 8 }}>
                Uncertainty: {result.uncertainty}
              </p>
            ) : null}
            {result.mastery ? (
              <div className="row wrap" style={{ marginTop: 8, gap: 6 }}>
                <span className="xs subtle">Your progress:</span>
                <MasteryBadge state={result.mastery.state} basis={result.mastery.basis} />
                <span className="xs subtle">{result.mastery.basis}</span>
                {result.mastery.nextReviewAt ? (
                  <span className="xs check-next-review">
                    Next review: {reviewWhenText(result.mastery.nextReviewAt).replace(/^./, (c) => c.toLowerCase())}
                    {result.mastery.reviewIntervalDays ? ` · interval ${result.mastery.reviewIntervalDays} day${result.mastery.reviewIntervalDays === 1 ? '' : 's'}` : ''}
                  </span>
                ) : null}
              </div>
            ) : (
              <p className="xs subtle" style={{ marginTop: 8 }}>
                This attempt did not change your recorded progress.
              </p>
            )}
            {allowRetry ? (
              <Button size="sm" style={{ marginTop: 10 }} onClick={() => attempt.reset()}>
                <RotateCcw size={13} aria-hidden /> Try again
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

function OrderSteps({
  check,
  order,
  setOrder,
  disabled,
}: {
  check: PracticeCheck;
  order: string[];
  setOrder: (o: string[]) => void;
  disabled: boolean;
}) {
  const labels = useMemo(() => new Map((check.items ?? []).map((i) => [i.id, i.label])), [check.items]);
  const [announce, setAnnounce] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length) return;
    setOrder(moveItem(order, from, to));
    setAnnounce(`Moved "${labels.get(order[from]) ?? order[from]}" to position ${to + 1} of ${order.length}.`);
  };
  return (
    <>
      <p className="xs subtle" style={{ margin: '0 0 6px' }}>
        Use the arrow buttons (or drag) to arrange the steps from first to last.
      </p>
      <ol className="check-order">
        {order.map((id, i) => (
          <li
            key={id}
            draggable={!disabled}
            onDragStart={() => setDragIndex(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (dragIndex !== null) move(dragIndex, i);
              setDragIndex(null);
            }}
            onDragEnd={() => setDragIndex(null)}
            className={dragIndex === i ? 'dragging' : undefined}
          >
            <GripVertical size={14} aria-hidden className="check-grip" />
            <span className="check-pos" aria-hidden>
              {i + 1}
            </span>
            <span className="grow">{labels.get(id) ?? id}</span>
            <button
              type="button"
              className="btn ghost sm icon"
              aria-label={`Move "${labels.get(id) ?? id}" up`}
              disabled={disabled || i === 0}
              onClick={() => move(i, i - 1)}
            >
              <ArrowUp size={14} aria-hidden />
            </button>
            <button
              type="button"
              className="btn ghost sm icon"
              aria-label={`Move "${labels.get(id) ?? id}" down`}
              disabled={disabled || i === order.length - 1}
              onClick={() => move(i, i + 1)}
            >
              <ArrowDown size={14} aria-hidden />
            </button>
          </li>
        ))}
      </ol>
      <span className="sr-only" aria-live="polite">
        {announce}
      </span>
    </>
  );
}

function LocateCode({
  projectId,
  rev,
  path,
  setPath,
  line,
  setLine,
  enabled,
}: {
  projectId: string;
  rev: string;
  path: string;
  setPath: (p: string) => void;
  line: string;
  setLine: (l: string) => void;
  enabled: boolean;
}) {
  const uid = useId();
  const [filter, setFilter] = useState('');
  const files = useQuery({
    queryKey: ['rev', projectId, rev, 'files'],
    queryFn: ({ signal }) => getJson<FilesResponse>(api.files(projectId, rev), signal),
    enabled: Boolean(projectId),
  });
  const analyzed = useMemo(() => (files.data?.files ?? []).filter((f) => f.status === 'analyzed').map((f) => f.path), [files.data]);
  const shown = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return analyzed.filter((p) => words.every((w) => p.toLowerCase().includes(w))).slice(0, 300);
  }, [analyzed, filter]);

  return (
    <div className="check-locate">
      {files.isError ? (
        <label className="field">
          File path (the file list could not be loaded)
          <input className="input mono" value={path} onChange={(e) => setPath(e.target.value)} placeholder="src/server/routes.ts" />
        </label>
      ) : (
        <>
          <label className="field" htmlFor={`${uid}-filter`}>
            Find a file
          </label>
          <div className="ca-search">
            <Search size={14} aria-hidden />
            <input
              id={`${uid}-filter`}
              className="input"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={files.isPending ? 'Loading files…' : `Filter ${analyzed.length} analyzed files`}
            />
          </div>
          <label className="sr-only" htmlFor={`${uid}-file`}>
            File
          </label>
          <select id={`${uid}-file`} className="select check-file-list mono" size={6} value={path} onChange={(e) => setPath(e.target.value)}>
            {shown.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          {shown.length === 0 && !files.isPending ? <span className="xs subtle">No analyzed files match.</span> : null}
        </>
      )}
      <div className="row wrap" style={{ gap: 10, marginTop: 8 }}>
        <label className="field" style={{ width: 120 }}>
          Line number
          <input className="input" type="number" min={1} inputMode="numeric" value={line} onChange={(e) => setLine(e.target.value)} />
        </label>
        {path && enabled ? (
          <Link
            className="small"
            to={targetUrl(projectId, { type: 'code', path }, rev === 'active' ? null : rev)}
            target="_blank"
            rel="noopener"
            style={{ alignSelf: 'flex-end', marginBottom: 6 }}
          >
            <ExternalLink size={12} aria-hidden /> Open {path.split('/').pop()} in the code explorer (new tab)
          </Link>
        ) : null}
      </div>
    </div>
  );
}
