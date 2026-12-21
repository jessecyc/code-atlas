/**
 * Overview: what the project is (the author's words, then AI when it may be used), what can be done with it, how its
 * parts fit together, what is good to know, and what to do first. One column; every sentence is a quote, a fact with its
 * place, or text marked as written by AI.
 */
import { Link, useNavigate } from 'react-router-dom';
import type { HomeResponse } from '@codeatlas/shared';
import { EmptyState, ErrorState, LoadingState, PageHead, Section, Skeleton } from '../components/ui';
import { sectionOf, useAiState } from '../features/ai/aiState';
import { StartMap } from '../features/map/StartMap';
import { FirstSteps } from '../features/overview/FirstSteps';
import { CheckUp, GoodToKnow } from '../features/overview/GoodToKnow';
import { Offers } from '../features/overview/Offers';
import { AuthorWords, OverviewHead } from '../features/overview/OverviewHead';
import { ProjectSummary } from '../features/overview/ProjectSummary';
import { ReadingLine } from '../features/overview/ReadingLine';
import { NotReadAgain } from '../layout/NotReadAgain';
import { errorMessage } from '../lib/api';
import { useHome, useProject, useProjectParams } from '../lib/hooks';
import { targetUrl } from '../lib/nav';
import '../features/overview/overview.css';

export function ProjectHomePage() {
  const { projectId, rev, pinned } = useProjectParams();
  const project = useProject(projectId);
  const home = useHome(projectId, rev);
  const ai = useAiState(projectId, rev, Boolean(home.data?.about));
  const pinnedRev = pinned ? rev : null;

  if (home.isPending) return <LoadingState label="Opening the overview" />;
  if (!home.data) {
    return (
      <div className="ui-page">
        <ErrorState title="The overview could not be opened" {...errorMessage(home.error)} onRetry={() => void home.refetch()} />
      </div>
    );
  }
  const { data } = home;
  if (data.state === 'needs-update' || !data.about) return <NotReadYet home={data} />;

  const summary = ai.data ? sectionOf(ai.data, 'project').content : null;
  return (
    <div className="ui-page ov">
      <OverviewHead home={data} pinnedRev={pinnedRev} />
      <AuthorWords about={data.about} projectId={projectId} pinnedRev={pinnedRev} />
      <ProjectSummary projectId={projectId} pinnedRev={pinnedRev} />
      <Offers home={data} pinnedRev={pinnedRev} summaryHasList={Boolean(summary?.whatYouCanDo.length)} />
      <HowItFits home={data} pinnedRev={pinnedRev} />
      {hasNothingToShow(data) ? <NoCode projectId={projectId} pinnedRev={pinnedRev} /> : null}
      <GoodToKnow home={data} pinnedRev={pinnedRev} />
      <CheckUp home={data} pinnedRev={pinnedRev} />
      <FirstSteps home={data} lastView={project.data?.project.lastView ?? null} pinnedRev={pinnedRev} />
      {data.reading ? <ReadingLine reading={data.reading} filesUrl={targetUrl(projectId, { type: 'facts', section: 'read' }, pinnedRev)} canReadAgain={!pinned} /> : null}
    </div>
  );
}

function HowItFits({ home, pinnedRev }: { home: HomeResponse; pinnedRev: string | null }) {
  const navigate = useNavigate();
  const { map, project } = home;
  // one part alone fits together with nothing
  if (!map || map.boxes.length < 2) return null;
  const mapUrl = (boxId?: string) => targetUrl(project.id, { type: 'map', boxId }, pinnedRev);
  return (
    <Section
      title="How its parts fit together"
      actions={
        <Link className="ui-link" to={mapUrl()}>
          Open the map
        </Link>
      }
    >
      <StartMap map={map} small onSelect={(boxId) => navigate(mapUrl(boxId ?? undefined))} />
    </Section>
  );
}

function hasNothingToShow({ map, topDoors, about }: HomeResponse): boolean {
  return !map?.boxes.length && !topDoors.length && !about?.offers;
}

function NoCode({ projectId, pinnedRev }: { projectId: string; pinnedRev: string | null }) {
  return (
    <Section title="What is in it">
      <EmptyState
        title="No program was found in these files"
        action={
          <Link className="btn" to={targetUrl(projectId, { type: 'facts', section: 'read' }, pinnedRev)}>
            See the files
          </Link>
        }
      >
        CodeAtlas looked for pages, servers, commands and notebooks. The files themselves can be read.
      </EmptyState>
    </Section>
  );
}

/** Read by an older CodeAtlas: the project is being read again (layout/useProjectUpdates), or the reader starts that. */
function NotReadYet({ home }: { home: HomeResponse }) {
  return (
    <div className="ui-page">
      <PageHead title={home.project.name} />
      <NotReadAgain projectId={home.project.id} what="overview">
        <div className="ov-waiting">
          <Skeleton lines={6} label="Reading the project" />
        </div>
      </NotReadAgain>
    </div>
  );
}
