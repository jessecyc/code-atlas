/**
 * The panel of one idea. It is open whenever the address has ?concept=<id>, on top of any page, so closing it returns to
 * the exact place. Opening an idea from another one adds a step to the history: "Back" is the browser's back.
 * Everything here is CodeAtlas's own library, except "In this project", which shows the lines of code themselves.
 */
import { useEffect, useRef } from 'react';
import { useLocation, useMatch, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, X } from 'lucide-react';
import type { ConceptDetailResponse } from '@codeatlas/shared';
import { Button, ErrorState, LevelSwitch, Skeleton } from '../../components/ui';
import { api, errorMessage, getJson } from '../../lib/api';
import { useProject, useTextLevel } from '../../lib/hooks';
import { levelFromSearch, withConceptOverlay, withoutParam } from '../../lib/nav';
import { IdeaBeliefs, IdeaCosts, IdeaText } from './IdeaText';
import { IdeaPlaces } from './IdeaPlaces';
import { IdeaProgress } from './IdeaProgress';
import { LearnFirst, ReadMore, RelatedIdeas, type FromIdea } from './IdeaLinks';
import { IdeaQuestions } from './IdeaQuestions';
import { OwnWords } from './OwnWords';
import { plainWords } from './ideaWords';
import { useConceptNames } from './links';
import './concept.css';

export function ConceptDrawer() {
  const { search } = useLocation();
  const sp = new URLSearchParams(search);
  const ideaId = sp.get('concept');
  const projectId = useMatch('/p/:projectId/*')?.params.projectId ?? '';
  const project = useProject(ideaId ? projectId : '');
  if (!ideaId) return null;
  return <IdeaPanel ideaId={ideaId} projectId={projectId} rev={sp.get('rev') ?? project.data?.activeRevision?.id ?? 'active'} />;
}

/** The level named in a link wins until the reader chooses one; the choice is remembered for the whole app. */
function useIdeaLevel(ideaId: string) {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const [remembered, remember] = useTextLevel();
  const linked = levelFromSearch(search);
  const choose: typeof remember = (level) => {
    remember(level);
    if (linked) navigate({ pathname, search: withConceptOverlay(search, ideaId) }, { replace: true, state });
  };
  return [linked ?? remembered, choose] as const;
}

function IdeaPanel({ ideaId, projectId, rev }: { ideaId: string; projectId: string; rev: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const nameOf = useConceptNames();
  const title = useRef<HTMLHeadingElement>(null);
  const idea = useQuery({
    queryKey: ['concept', ideaId, projectId, rev],
    queryFn: ({ signal }) => getJson<ConceptDetailResponse>(api.concept(ideaId, projectId || undefined, rev), signal),
  });

  // the focus goes to the idea that was opened, and back to where it came from when the panel closes
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => title.current?.focus(), [ideaId]);

  const close = () => navigate({ pathname: location.pathname, search: withoutParam(location.search, 'concept', 'text', 'cdepth') });
  const from = (location.state as Partial<FromIdea> | null)?.fromIdea;

  return (
    <aside
      className="drawer concept-drawer"
      role="dialog"
      aria-labelledby="idea-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) close();
      }}
    >
      <div className="drawer-header">
        {from ? (
          <Button variant="ghost" size="sm" className="idea-back" onClick={() => navigate(-1)}>
            <ArrowLeft size={15} aria-hidden /> <span className="truncate">Back to {from}</span>
          </Button>
        ) : (
          <span className="idea-kicker">Idea</span>
        )}
        <span className="grow" />
        <Button variant="ghost" size="sm" icon aria-label="Close" onClick={close}>
          <X size={17} aria-hidden />
        </Button>
      </div>
      <div className="drawer-body idea" key={ideaId}>
        <h2 id="idea-title" ref={title} tabIndex={-1}>
          {idea.data?.concept.name ?? nameOf(ideaId)}
        </h2>
        {idea.data ? (
          <Idea detail={idea.data} projectId={projectId} rev={rev} />
        ) : idea.isPending ? (
          <Skeleton lines={7} label="Opening the idea" />
        ) : (
          <ErrorState title="This idea could not be opened" {...errorMessage(idea.error)} onRetry={() => void idea.refetch()} />
        )}
      </div>
    </aside>
  );
}

function Idea({ detail, projectId, rev }: { detail: ConceptDetailResponse; projectId: string; rev: string }) {
  const { concept } = detail;
  const [level, setLevel] = useIdeaLevel(concept.id);
  return (
    <>
      <p className="idea-lede">{plainWords(concept)}</p>
      <LevelSwitch value={level} onChange={setLevel} />
      <IdeaText concept={concept} level={level} />
      {projectId ? <IdeaPlaces projectId={projectId} rev={rev} instance={detail.instance} /> : null}
      <LearnFirst from={concept.name} ideas={detail.prerequisites} projectId={projectId} />
      <IdeaBeliefs lines={concept.misconceptions} folded={level === 'plain'} />
      {level === 'deep' ? <IdeaCosts gains={concept.tradeoffs} failures={concept.failureModes} /> : null}
      {projectId ? (
        <>
          <IdeaQuestions checks={detail.checks} level={level} onLevel={setLevel} projectId={projectId} />
          <OwnWords checks={detail.checks} projectId={projectId} rev={rev} />
        </>
      ) : null}
      <RelatedIdeas from={concept.name} related={detail.related} alternatives={concept.alternatives} next={detail.dependents} />
      <ReadMore references={concept.references} aliases={concept.aliases} />
      {projectId ? <IdeaProgress ideaId={concept.id} projectId={projectId} /> : null}
    </>
  );
}
