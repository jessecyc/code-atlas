/**
 * Map: the parts of the project in five groups and how they work together. A part opens its details beside the map;
 * "Look inside" goes to its folders and files. Old links to the detailed diagram keep working.
 */
import { useCallback, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Share2 } from 'lucide-react';
import type { HomeResponse, MapBox, StartMap as StartMapData } from '@codeatlas/shared';
import { EmptyState, ErrorState, PageHead, Segmented, Skeleton } from '../components/ui';
import { AlsoInProject } from '../features/map/AlsoInProject';
import { BoxPanel } from '../features/map/BoxPanel';
import { InsideBox } from '../features/map/InsideBox';
import { placeSearch, readPlace } from '../features/map/address';
import { MapList } from '../features/map/MapList';
import { StartMap } from '../features/map/StartMap';
import { NotReadAgain } from '../layout/NotReadAgain';
import { errorMessage } from '../lib/api';
import { useHome, useProjectParams } from '../lib/hooks';
import { projectBase, showsDiagram, targetUrl } from '../lib/nav';
import { useUi } from '../state/ui';
import { ExplorerPage } from './ExplorerPage';

export function MapPage() {
  const { search } = useLocation();
  if (showsDiagram(search)) return <ExplorerPage />;
  return <PartsMap />;
}

function PartsMap() {
  const { projectId, rev } = useProjectParams();
  const { search } = useLocation();
  const home = useHome(projectId, rev);
  const place = readPlace(search);

  if (place.inside && place.boxId) return <InsideBox key={`${place.boxId} ${place.folder}`} boxId={place.boxId} folder={place.folder} />;
  if (home.data?.map?.boxes.length) return <WholeMap map={home.data.map} />;
  return (
    <div className="ui-page">
      <PageHead title="Map" />
      {home.isPending ? (
        <MapSkeleton />
      ) : home.data ? (
        <NoMap home={home.data} />
      ) : (
        <ErrorState title="The map could not be opened" {...errorMessage(home.error)} onRetry={() => void home.refetch()} />
      )}
    </div>
  );
}

function WholeMap({ map }: { map: StartMapData }) {
  const { projectId } = useProjectParams();
  const { search } = useLocation();
  const navigate = useNavigate();
  const { boxId, list } = readPlace(search);
  const here = useRef<HTMLDivElement>(null);
  useAskAbout(map.boxes.find((b) => b.id === boxId));

  const open = useCallback(
    // going from one box to the next is one step: "back" closes the details
    (id: string | null) => navigate({ search: placeSearch(search, { boxId: id, list }) }, { replace: Boolean(boxId) }),
    [navigate, search, boxId, list],
  );
  const close = useCallback(() => {
    const opener = [...(here.current?.querySelectorAll<HTMLElement>('[data-box]') ?? [])].find((el) => el.dataset.box === boxId);
    open(null);
    opener?.focus({ preventScroll: true });
  }, [open, boxId]);

  return (
    <>
      <div className="ui-page map-page" ref={here}>
        <PageHead
          title="Map"
          lede="How the parts work together. Choose one to see what it does."
          actions={
            <>
              <Segmented
                label="How the map is shown"
                options={[
                  { value: 'picture', label: 'As a picture' },
                  { value: 'list', label: 'As a list' },
                ]}
                value={list ? 'list' : 'picture'}
                onChange={(v) => navigate({ search: placeSearch(search, { boxId, list: v === 'list' }) }, { replace: true })}
              />
              {/* the one other way to see the parts: a plain button, not a menu with one thing in it */}
              <Link className="btn ghost" to={`${projectBase(projectId)}/explore${diagramAddress(search)}`}>
                <Share2 size={15} aria-hidden /> Detailed diagram
              </Link>
            </>
          }
        />
        {list ? <MapList map={map} selectedId={boxId} onSelect={open} /> : <StartMap map={map} selectedId={boxId} onSelect={open} />}
        <AlsoInProject asides={map.asides} />
      </div>
      {boxId ? <BoxPanel key={boxId} boxId={boxId} map={map} onOpen={open} onClose={close} /> : null}
    </>
  );
}

/** The detailed diagram of the same version; nothing else of the map's address applies there. */
function diagramAddress(search: string): string {
  const rev = new URLSearchParams(search).get('rev');
  return `?view=diagram${rev ? `&rev=${encodeURIComponent(rev)}` : ''}`;
}

/** The Ask panel starts with the part that is open. */
function useAskAbout(box: MapBox | undefined) {
  const setScope = useUi((s) => s.setAskScope);
  useEffect(() => {
    if (!box) return;
    setScope({ type: 'node', nodeId: box.nodeIds[0] }, box.title);
    return () => setScope({ type: 'project' }, 'Whole project');
  }, [box, setScope]);
}

/** As high as a usual map, so the page does not jump when it arrives. */
function MapSkeleton() {
  return (
    <div className="map-skeleton">
      <Skeleton label="Opening the map" />
    </div>
  );
}

function NoMap({ home }: { home: HomeResponse }) {
  const { projectId, rev, pinned } = useProjectParams();
  if (home.state === 'needs-update') {
    return <NotReadAgain projectId={projectId} what="map" />;
  }
  return (
    <EmptyState
      title="No parts were found"
      action={
        <Link className="btn" to={targetUrl(projectId, { type: 'facts', section: 'read' }, pinned ? rev : null)}>
          See what was read
        </Link>
      }
    >
      CodeAtlas looked for web pages, servers, programs, notebooks, databases and outside services. This project has none that it can recognise, for example because it holds only documents or data.
    </EmptyState>
  );
}
