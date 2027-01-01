/**
 * The Ask panel: a question in one's own words, about the project or what is selected on the page. It needs AI; an answer
 * written before is always there, AI or not.
 */
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Plus, X } from 'lucide-react';
import type { AiAccessInfo, BlueprintResponse } from '@codeatlas/shared';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useProject, useProjectParams } from '../../lib/hooks';
import { useUi } from '../../state/ui';
import { AiLocked } from '../ai/AiSlot';
import { useAiState } from '../ai/aiState';
import { useBlueprint } from '../blueprint/data';
import type { Lines } from '../code/fileFacts';
import { Breakable } from '../../components/Breakable';
import { AskBox, useSelection } from './AskBox';
import { EMPTY_CONVERSATION, useAskStore, useConversationOnScreen, WHOLE_PROJECT, type About } from './askStore';
import { AskThread, Questions } from './AskThread';
import { EarlierQuestions } from './EarlierQuestions';
import { suggestedQuestions } from './suggestions';
import { useAsk } from './useAsk';
import './ask.css';

export function AskDrawer() {
  const { projectId } = useParams();
  const open = useUi((s) => s.askOpen);
  const showEarlier = useOpenFromAddress();
  return projectId && open ? <AskPanel key={projectId} projectId={projectId} showEarlier={showEarlier} /> : null;
}

/** ?ask=1 opens the panel (&history=1: with all earlier questions); then the address is the page's own again. */
function useOpenFromAddress(): boolean {
  const [sp, setSp] = useSearchParams();
  const [showEarlier, setShowEarlier] = useState(false);
  const asked = sp.get('ask') === '1';
  useEffect(() => {
    if (!asked) return;
    setShowEarlier(sp.get('history') === '1');
    useUi.getState().setAskOpen(true);
    setSp(
      (before) => {
        const next = new URLSearchParams(before);
        next.delete('ask');
        next.delete('history');
        return next;
      },
      { replace: true },
    );
    // only when the address asks for it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  return showEarlier;
}

/** Keyboard users start in the panel and return to where they were. */
function useFocusReturn() {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return panel;
}

/** Narrower than this the panel covers the page (styles/app.css), so following a link has to close it. */
const BESIDE_THE_PAGE = '(min-width: 1180px)';

function AskPanel({ projectId, showEarlier }: { projectId: string; showEarlier: boolean }) {
  const { rev } = useProjectParams();
  const project = useProject(projectId);
  const blueprint = useBlueprint(projectId, rev).data;
  const ai = useAiState(projectId, rev);
  const talk = useConversationOnScreen(projectId);
  const asking = useAsk(projectId, rev);
  const setOpen = useUi((s) => s.setAskOpen);
  const [about, setAbout] = useAbout();
  const panel = useFocusReturn();

  const access = ai.data?.access;
  const waiting = talk.turns.some((t) => t.status === 'pending');
  const talking = talk.turns.length > 0;
  const closeOverPage = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('a[href^="/"]') && !window.matchMedia(BESIDE_THE_PAGE).matches) setOpen(false);
  };
  const box = (ready: AiAccessInfo) => (
    <AskBox projectId={projectId} about={about} onAbout={setAbout} blueprint={blueprint} access={ready} waiting={waiting} onAsk={(q) => asking.ask(q, about)} next={talking} />
  );
  const canAsk = access?.state === 'ready';
  const place = linesOf(about);

  return (
    <section
      ref={panel}
      className="drawer ask-panel"
      role="dialog"
      aria-labelledby="ask-title"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        setOpen(false);
      }}
    >
      <div className="drawer-header">
        <h2 id="ask-title" className={place ? 'grow' : 'grow truncate'}>
          Ask about {place ? <Breakable text={place.name} path /> : (project.data?.project.name ?? 'this project')}
        </h2>
        {talking ? (
          <Button size="sm" disabled={waiting} onClick={() => useAskStore.getState().update(projectId, () => EMPTY_CONVERSATION)}>
            <Plus size={14} aria-hidden /> New question
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" icon onClick={() => setOpen(false)} aria-label="Close">
          <X size={16} aria-hidden />
        </Button>
      </div>
      <div className="drawer-body" key={talking ? 'conversation' : 'start'} onClick={closeOverPage}>
        {talking ? (
          <AskThread turns={talk.turns} asking={asking} canAsk={canAsk && !waiting} />
        ) : ai.isPending ? (
          <Skeleton lines={7} label="Opening" />
        ) : (
          <>
            {access && canAsk ? <StartWithAi box={box(access)} blueprint={blueprint} about={about} onChoose={(q) => asking.ask(q, about)} /> : null}
            {ai.error && !access ? <ErrorState title="It is not known whether AI can be used" {...errorMessage(ai.error)} onRetry={() => void ai.refetch()} /> : null}
            {canAsk ? <EarlierQuestions projectId={projectId} showAll={showEarlier} /> : null}
            {canAsk ? null : (
              <p className="ask-part-note">
                With AI you can ask anything about how your project is built, and every answer names the files and lines it comes from. Without it, the drawings and tables show the same
                connections.
              </p>
            )}
            {canAsk ? null : <EarlierQuestions projectId={projectId} showAll={showEarlier} />}
          </>
        )}
      </div>
      {access && !canAsk ? (
        <div className="ask-dock">
          <AiLocked gives={talking ? 'The next question' : 'Questions in your own words'} access={access} />
        </div>
      ) : null}
      {access && canAsk && talking ? <div className="ask-dock">{box(access)}</div> : null}
    </section>
  );
}

/** the selected lines a question is about, "server/config.ts:170" */
function linesOf({ scope, label }: About): { name: string; path: string; lines: Lines } | null {
  if (scope.type !== 'code' || !scope.startLine) return null;
  const { path, startLine: start, endLine: end = start } = scope;
  // a notebook counts its cells, and its label says so
  const name = path.endsWith('.ipynb') && label ? label : `${path}:${start}${end > start ? `-${end}` : ''}`;
  return { name, path, lines: { start, end } };
}

/** What is selected on the page, until the reader chooses something else; a new selection is the choice again. */
function useAbout(): [About, (about: About) => void] {
  const selection = useSelection();
  const [chosen, setChosen] = useState<About | null>(null);
  const scope = selection?.scope;
  useEffect(() => setChosen(null), [scope]);
  return [chosen ?? selection ?? WHOLE_PROJECT, setChosen];
}

function StartWithAi({ box, blueprint, about, onChoose }: { box: ReactNode; blueprint: BlueprintResponse | undefined; about: About; onChoose: (question: string) => void }) {
  const questions = suggestedQuestions(blueprint, about);
  return (
    <>
      {box}
      {questions.length ? (
        <section className="ask-part">
          <h3>For example</h3>
          <Questions items={questions} onChoose={onChoose} />
        </section>
      ) : null}
    </>
  );
}

