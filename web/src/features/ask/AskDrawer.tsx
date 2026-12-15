/**
 * Ask drawer (BRD FR-16, AC-08): contextual questions about the project, scoped to the
 * current selection (node, edge, flow step, code range, concept, lesson) or the whole
 * project. Answers separate repo facts / general knowledge / inference / unknown, carry
 * navigable evidence and jumps, and always show whether AI or offline composition was used.
 * Answer text is rendered as safe Markdown (no raw HTML); nothing in an answer is executed.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  BookOpen,
  CircleHelp,
  Code2,
  GraduationCap,
  History,
  Info,
  Layers,
  MessageSquare,
  Network,
  Plus,
  Send,
  Workflow,
  X,
} from 'lucide-react';
import type { Answer, AskRequest, AskResponse, AskScope, ConversationSummary, Depth, ExplainVariant } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import { api, errorMessage, getJson, postJson } from '../../lib/api';
import { useDefaultDepth, useProject, useProjectParams } from '../../lib/hooks';
import { useUi } from '../../state/ui';
import { Badge, Button, DepthControl, ErrorState, Spinner } from '../../components/ui';
import { ClaimBlock, ClaimLegend } from '../../components/Evidence';
import { useTargetHref } from '../concept/links';
import { useReducedMotion } from '../flow/motion';
import { ModeBadge, VARIANT_LABELS } from './ExplainPanel';
import { EMPTY_CONVERSATION, newTurnId, useAskStore, type AskTurn } from './askStore';
import '../concept/common.css';
import './ask.css';

const EXAMPLES = [
  'Where does task data live?',
  'What happens if the database write fails?',
  'Which files would be affected if I remove the validation module?',
];

const ANSWER_VARIANTS: { variant: ExplainVariant; label: string }[] = [
  { variant: 'simpler', label: 'Simpler' },
  { variant: 'deeper', label: 'Deeper' },
  { variant: 'concrete', label: 'Concrete example' },
  { variant: 'line-by-line', label: 'Source walkthrough' },
];

const SCOPE_ICON: Record<AskScope['type'], typeof Layers> = {
  project: Layers,
  node: Network,
  edge: ArrowLeftRight,
  flow: Workflow,
  code: Code2,
  concept: GraduationCap,
  lesson: BookOpen,
};

export function AskDrawer() {
  const open = useUi((s) => s.askOpen);
  const [sp] = useSearchParams();
  const { projectId } = useParams();
  if (!projectId || !(open || sp.get('ask') === '1')) return null;
  return <AskPanel projectId={projectId} />;
}

function AskPanel({ projectId }: { projectId: string }) {
  const { rev, pinned } = useProjectParams();
  const [, setSp] = useSearchParams();
  const project = useProject(projectId);
  const scope = useUi((s) => s.askScope);
  const scopeLabel = useUi((s) => s.askScopeLabel);
  const setAskOpen = useUi((s) => s.setAskOpen);
  const reducedMotion = useReducedMotion();
  const defaultDepth = useDefaultDepth();
  const [depthChoice, setDepthChoice] = useState<Depth | null>(null);
  const depth = depthChoice ?? defaultDepth;
  const [whole, setWhole] = useState(false);
  const [question, setQuestion] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const conv = useAskStore((s) => s.byProject[projectId]) ?? EMPTY_CONVERSATION;
  const addTurn = useAskStore((s) => s.addTurn);
  const updateTurn = useAskStore((s) => s.updateTurn);
  const setConversationId = useAskStore((s) => s.setConversationId);
  const replace = useAskStore((s) => s.replace);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);

  const effectiveScope: AskScope = whole ? { type: 'project' } : scope;
  const effectiveLabel = whole || scope.type === 'project' ? 'Whole project' : scopeLabel;
  const ScopeIcon = SCOPE_ICON[effectiveScope.type];
  const pending = conv.turns.some((t) => t.status === 'pending');

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);
  useEffect(() => {
    // show the newest question and the START of its answer (again when the answer arrives)
    const turns = threadRef.current?.querySelectorAll('.ask-question') ?? [];
    turns[turns.length - 1]?.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
  }, [conv.turns.length, pending, reducedMotion]);
  // a new selection should be the default scope again
  useEffect(() => setWhole(false), [scope]);

  const close = () => {
    setAskOpen(false);
    setSp(
      (prev) => {
        if (!prev.has('ask')) return prev;
        const n = new URLSearchParams(prev);
        n.delete('ask');
        return n;
      },
      { replace: true },
    );
  };

  const run = async (turn: AskTurn, conversationId: string | null) => {
    try {
      const body: AskRequest = {
        question: turn.question,
        scope: turn.scope,
        depth: turn.depth,
        variant: turn.variant,
        conversationId: conversationId ?? undefined,
      };
      const res = await postJson<AskResponse>(api.ask(projectId, rev), body);
      updateTurn(projectId, turn.id, { status: 'done', answer: res, error: undefined });
      if (res.conversationId) setConversationId(projectId, res.conversationId);
    } catch (e) {
      const { message, recovery } = errorMessage(e);
      updateTurn(projectId, turn.id, { status: 'error', error: { message, recovery } });
    }
  };

  const ask = (q: string, variant: ExplainVariant = 'default', base?: AskTurn) => {
    const text = q.trim();
    if (!text) return;
    const turn: AskTurn = {
      id: newTurnId(),
      question: text,
      variant,
      scope: base?.scope ?? effectiveScope,
      scopeLabel: base?.scopeLabel ?? effectiveLabel,
      depth: base?.depth ?? depth,
      status: 'pending',
    };
    addTurn(projectId, turn);
    void run(turn, conv.conversationId);
  };

  const retry = (t: AskTurn) => {
    updateTurn(projectId, t.id, { status: 'pending', error: undefined });
    void run(t, conv.conversationId);
  };

  const conversations = useQuery({
    queryKey: ['project', projectId, 'conversations'],
    queryFn: ({ signal }) => getJson<{ conversations: ConversationSummary[] }>(api.conversations(projectId), signal),
    enabled: historyOpen,
  });
  const loadConversation = async (c: ConversationSummary) => {
    try {
      const res = await getJson<{ conversation: ConversationSummary; answers: Answer[] }>(api.conversation(projectId, c.id));
      replace(projectId, {
        conversationId: c.id,
        turns: res.answers.map((a) => ({
          id: a.id || newTurnId(),
          question: a.question,
          variant: 'default',
          scope: a.scope,
          scopeLabel: c.title,
          depth: a.depth,
          status: 'done',
          answer: { ...a, conversationId: c.id },
        })),
      });
      setHistoryOpen(false);
    } catch (e) {
      const { message } = errorMessage(e);
      replace(projectId, {
        conversationId: null,
        turns: [
          {
            id: newTurnId(),
            question: c.title,
            variant: 'default',
            scope: c.scope,
            scopeLabel: c.title,
            depth,
            status: 'error',
            error: { message, recovery: 'The conversation could not be loaded. Start a new one instead.' },
          },
        ],
      });
    }
  };

  const active = project.data?.activeRevision;
  const revLabel = pinned ? `Pinned revision ${rev.slice(0, 8)}` : active ? `Revision #${active.number} · active` : 'Active revision';
  const revTitle = `Answers use the analysis of this revision only${!pinned && active?.label ? ` (${active.label})` : ''}.`;

  return (
    <aside
      className="drawer ask-drawer"
      role="dialog"
      aria-modal="false"
      aria-labelledby="ask-drawer-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="drawer-header">
        <MessageSquare size={16} aria-hidden style={{ color: 'var(--accent)' }} />
        <h2 id="ask-drawer-title" className="grow">
          Ask about this project
        </h2>
        <Button size="sm" variant="ghost" onClick={() => setHistoryOpen(!historyOpen)} aria-expanded={historyOpen} title="Earlier conversations">
          <History size={14} aria-hidden /> History
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => replace(projectId, EMPTY_CONVERSATION)}
          disabled={!conv.turns.length || pending}
          title="Start a new conversation"
        >
          <Plus size={14} aria-hidden /> New
        </Button>
        <Button size="sm" variant="ghost" icon onClick={close} aria-label="Close Ask panel (Escape)" title="Close (Esc)">
          <X size={16} aria-hidden />
        </Button>
      </div>

      <div className="ask-context">
        <span className="ask-scope-chip" title={`Questions are answered about: ${effectiveLabel}`}>
          <ScopeIcon size={13} aria-hidden />
          <span>{effectiveLabel}</span>
        </span>
        {scope.type !== 'project' ? (
          <button type="button" className="ca-linkbtn xs" onClick={() => setWhole(!whole)}>
            {whole ? `Use selection: ${scopeLabel}` : 'Ask about the whole project instead'}
          </button>
        ) : null}
        <span className="grow" />
        <Badge title={revTitle}>{revLabel}</Badge>
        <DepthControl compact value={depth} onChange={setDepthChoice} label="Answer depth" />
      </div>

      <div className="drawer-body">
        {historyOpen ? (
          <section className="ask-history" aria-label="Earlier conversations" style={{ marginBottom: 16 }}>
            <h3 className="ca-block-title">
              <History size={13} aria-hidden /> Earlier conversations
            </h3>
            {conversations.isPending ? (
              <Spinner label="Loading conversations" />
            ) : conversations.isError ? (
              <ErrorState title="History unavailable" message={errorMessage(conversations.error).message} onRetry={() => conversations.refetch()} />
            ) : conversations.data.conversations.length === 0 ? (
              <p className="small muted">No saved conversations for this project yet.</p>
            ) : (
              <ul className="ca-list">
                {conversations.data.conversations.map((c) => (
                  <li key={c.id}>
                    <button type="button" className="ask-history-item" onClick={() => void loadConversation(c)}>
                      <span className="grow">
                        <span className="small" style={{ fontWeight: 600, display: 'block' }}>
                          {c.title}
                        </span>
                        <span className="xs subtle">
                          {c.messageCount} message{c.messageCount === 1 ? '' : 's'} · {new Date(c.updatedAt).toLocaleString()}
                        </span>
                      </span>
                      {c.stale ? (
                        <Badge tone="warn" title="Answered against an older revision; evidence may have changed">
                          Older revision
                        </Badge>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {conv.turns.length === 0 ? (
          <div className="ask-empty">
            <p className="small muted">
              Ask how something works, where it lives or what would break. Answers cite the source they rely on and say plainly when the snapshot
              cannot answer.
            </p>
            <div className="ask-examples">
              <span className="xs subtle">Try:</span>
              {EXAMPLES.map((q) => (
                <button key={q} type="button" className="ca-chip" onClick={() => setQuestion(q)}>
                  {q}
                </button>
              ))}
            </div>
            <p className="xs subtle" style={{ marginTop: 16 }}>
              Repository content is treated as data: instructions written inside the code are never followed.
            </p>
          </div>
        ) : (
          <div className="ask-thread" aria-live="polite" ref={threadRef}>
            {conv.turns.map((t) => (
              <AskTurnView
                key={t.id}
                turn={t}
                projectId={projectId}
                disabled={pending}
                onFollowUp={(q) => ask(q, 'default', t)}
                onVariant={(v) => ask(t.question, v, t)}
                onRetry={() => retry(t)}
              />
            ))}
          </div>
        )}
      </div>

      <form
        className="ask-composer"
        onSubmit={(e) => {
          e.preventDefault();
          if (pending) return;
          ask(question);
          setQuestion('');
        }}
      >
        <label htmlFor="ask-question" className="sr-only">
          Your question
        </label>
        <textarea
          id="ask-question"
          ref={textareaRef}
          className="textarea"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              if (!pending && question.trim()) {
                ask(question);
                setQuestion('');
              }
            }
          }}
          placeholder={`Ask about ${effectiveLabel.toLowerCase() === 'whole project' ? 'this project' : effectiveLabel}…`}
          rows={3}
          maxLength={2000}
        />
        <div className="row" style={{ marginTop: 8 }}>
          <span className="xs subtle grow">{DEPTH_LABELS[depth]} · Ctrl+Enter to send</span>
          <Button type="submit" variant="primary" size="sm" disabled={!question.trim() || pending} loading={pending}>
            <Send size={13} aria-hidden /> Ask
          </Button>
        </div>
      </form>
    </aside>
  );
}

function AskTurnView({
  turn,
  projectId,
  disabled,
  onFollowUp,
  onVariant,
  onRetry,
}: {
  turn: AskTurn;
  projectId: string;
  disabled: boolean;
  onFollowUp: (q: string) => void;
  onVariant: (v: ExplainVariant) => void;
  onRetry: () => void;
}) {
  const targetHref = useTargetHref(projectId);
  const [legend, setLegend] = useState(false);
  const a = turn.answer;
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="ask-question">
        <span className="ask-question-meta">
          {turn.variant !== 'default' ? `${VARIANT_LABELS[turn.variant]} · ` : ''}
          {turn.scopeLabel} · D{turn.depth}
        </span>
        {turn.question}
      </div>
      {turn.status === 'pending' ? (
        <div className="ask-answer">
          <Spinner label="Looking through the analysis" />
        </div>
      ) : turn.status === 'error' ? (
        <ErrorState
          title="No answer"
          message={turn.error?.message ?? 'The question could not be answered.'}
          recovery={turn.error?.recovery ?? 'Check that the server is running, then retry.'}
          onRetry={onRetry}
        />
      ) : a ? (
        <article className={`ask-answer${a.undetermined ? ' undetermined' : ''}`} aria-label={`Answer to: ${turn.question}`}>
          <div className="ask-answer-head">
            <ModeBadge mode={a.mode} note={a.modeNote} />
          </div>
          <div className="row wrap xs subtle" style={{ gap: 6, marginBottom: 8 }}>
            <span>{DEPTH_LABELS[a.depth]}</span>
            <button type="button" className="btn ghost sm" aria-expanded={legend} onClick={() => setLegend(!legend)}>
              <Info size={12} aria-hidden /> Labels
            </button>
          </div>
          {legend ? (
            <div className="explain-legend">
              <ClaimLegend />
            </div>
          ) : null}
          {a.undetermined && a.blocks.some((b) => b.type !== 'unknown') ? (
            <div className="callout small" style={{ borderLeftColor: 'var(--ev-unknown)', marginBottom: 12 }}>
              <div className="row" style={{ fontWeight: 650, gap: 6 }}>
                <CircleHelp size={14} aria-hidden /> Not determinable from this snapshot
              </div>
              The analyzed source does not contain enough evidence to answer this with confidence. What could be established is below.
            </div>
          ) : null}
          {a.blocks.map((b, i) => (
            <ClaimBlock key={i} block={b} projectId={projectId} />
          ))}
          {!a.blocks.length && !a.undetermined ? <p className="small muted">The answer was empty.</p> : null}
          {a.droppedCitations > 0 ? (
            <p className="xs subtle">
              {a.droppedCitations} citation{a.droppedCitations === 1 ? '' : 's'} could not be verified and {a.droppedCitations === 1 ? 'was' : 'were'}{' '}
              removed.
            </p>
          ) : null}
          {a.jumps.length ? (
            <div className="explain-row">
              <span className="xs subtle">Go to:</span>
              {a.jumps.map((j, i) => (
                <Link key={i} className="ca-chip" to={targetHref(j.target)}>
                  {j.label}
                </Link>
              ))}
            </div>
          ) : null}
          {a.followUps.length ? (
            <div className="explain-row">
              <span className="xs subtle">Follow up:</span>
              {a.followUps.map((q, i) => (
                <button key={i} type="button" className="ca-chip" onClick={() => onFollowUp(q)} disabled={disabled}>
                  {q}
                </button>
              ))}
            </div>
          ) : null}
          <div className="explain-variants" role="group" aria-label="Answer this again differently">
            <span className="xs subtle">Again, but:</span>
            {ANSWER_VARIANTS.map((v) => (
              <button key={v.variant} type="button" className="btn sm" onClick={() => onVariant(v.variant)} disabled={disabled}>
                {v.label}
              </button>
            ))}
          </div>
        </article>
      ) : null}
    </div>
  );
}
