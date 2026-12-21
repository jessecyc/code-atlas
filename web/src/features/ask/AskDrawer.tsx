/**
 * The Ask panel. With AI: a question in one's own words, about the project or what is selected on the page. Without AI:
 * the usual questions answered from the files, and search. An answer written before is always there, AI or not.
 */
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Plus, X } from 'lucide-react';
import type { AiAccessInfo, HomeResponse } from '@codeatlas/shared';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useHome, useProject, useProjectParams } from '../../lib/hooks';
import { useUi } from '../../state/ui';
import { AiLocked } from '../ai/AiSlot';
import { useAiState } from '../ai/aiState';
import type { Lines } from '../code/fileFacts';
import { SearchField, TextResults } from '../code/TextSearch';
import { useConceptNames } from '../concept/links';
import { Breakable } from '../flow/Breakable';
import { AskBox, useSelection } from './AskBox';
import { EMPTY_CONVERSATION, useAskStore, useConversationOnScreen, WHOLE_PROJECT, type About } from './askStore';
import { AskThread, Questions } from './AskThread';
import { EarlierQuestions } from './EarlierQuestions';
import { OnTheseLines } from './OnTheseLines';
import { QuickAnswers } from './QuickAnswers';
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

/** An idea shown on top of the page gives its place to the panel, and is what the question is about. */
function useTakeOverIdea() {
  const [sp, setSp] = useSearchParams();
  const nameOf = useConceptNames();
  const idea = useRef(sp.get('concept'));
  useEffect(() => {
    const conceptId = idea.current;
    if (!conceptId) return;
    idea.current = null;
    useUi.getState().setAskScope({ type: 'concept', conceptId }, nameOf(conceptId));
    setSp((before) => {
      const next = new URLSearchParams(before);
      for (const key of ['concept', 'text', 'cdepth']) next.delete(key);
      return next;
    });
    // only when the panel opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
  const home = useHome(projectId, rev).data;
  const ai = useAiState(projectId, rev);
  const talk = useConversationOnScreen(projectId);
  const asking = useAsk(projectId, rev);
  const setOpen = useUi((s) => s.setAskOpen);
  const [about, setAbout] = useAbout();
  const panel = useFocusReturn();
  useTakeOverIdea();

  const access = ai.data?.access;
  const waiting = talk.turns.some((t) => t.status === 'pending');
  const talking = talk.turns.length > 0;
  const closeOverPage = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('a[href^="/"]') && !window.matchMedia(BESIDE_THE_PAGE).matches) setOpen(false);
  };
  const box = (ready: AiAccessInfo) => (
    <AskBox projectId={projectId} about={about} onAbout={setAbout} home={home} access={ready} waiting={waiting} onAsk={(q) => asking.ask(q, about)} next={talking} />
  );
  const canAsk = access?.state === 'ready';
  const place = linesOf(about);

  return (
    <aside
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
            {access && canAsk ? <StartWithAi box={box(access)} home={home} about={about} onChoose={(q) => asking.ask(q, about)} /> : null}
            {ai.error && !access ? <ErrorState title="It is not known whether AI can be used" {...errorMessage(ai.error)} onRetry={() => void ai.refetch()} /> : null}
            {canAsk ? <EarlierQuestions projectId={projectId} home={home} showAll={showEarlier} /> : null}
            {place && !canAsk ? <OnTheseLines path={place.path} lines={place.lines} /> : null}
            <section className="ask-part">
              <h3>{place ? 'About the whole project' : 'Answered from the files'}</h3>
              <p className="ask-part-note">{canAsk ? 'These need no AI and cost nothing.' : 'No AI is needed for these. Every answer shows the lines it comes from.'}</p>
              <QuickAnswers />
            </section>
            <FindInstead />
            {canAsk ? null : <EarlierQuestions projectId={projectId} home={home} showAll={showEarlier} />}
          </>
        )}
      </div>
      {access && !canAsk ? (
        <div className="ask-dock">
          <AiLocked gives={talking ? 'The next question' : 'Questions in your own words'} access={access} />
        </div>
      ) : null}
      {access && canAsk && talking ? <div className="ask-dock">{box(access)}</div> : null}
    </aside>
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

function StartWithAi({ box, home, about, onChoose }: { box: ReactNode; home: HomeResponse | undefined; about: About; onChoose: (question: string) => void }) {
  const questions = suggestedQuestions(home, about);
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

function FindInstead() {
  const [query, setQuery] = useState('');
  return (
    <section className="ask-part">
      <h3>Find a name or a word</h3>
      <SearchField value={query} onChange={setQuery} label="Search in all files" />
      <QuickAnswers about={query} />
      <TextResults query={query} names />
    </section>
  );
}
