/**
 * Frame of every page of a project: what to show before there is anything to show (opening, first reading, a reading
 * that failed, a version that is gone), one line about the project when needed, the page, and the Ask panel.
 */
import { useEffect, useRef } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { ProjectDetailResponse, Revision } from '@codeatlas/shared';
import { Button, LoadingState, PageHead } from '../components/ui';
import { AskDrawer } from '../features/ask/AskDrawer';
import { isRunning } from '../features/project/format';
import { JobProgressPanel } from '../features/project/status';
import { api, errorMessage, isNotFound, patchJson } from '../lib/api';
import { useProject, useProjectParams } from '../lib/hooks';
import { projectBase, withoutParam } from '../lib/nav';
import { LARGE_PROJECTS, PROJECT_MENU_PAGES, PROJECT_TABS, readingTimeText } from '../lib/words';
import { useUi } from '../state/ui';
import { ProjectBands } from './ProjectBands';
import { ProjectDialogs } from './ProjectDialogs';
import { useProjectUpdates } from './useProjectUpdates';

/** "Facts · Notes App · CodeAtlas" */
function useProjectTitle(projectId: string, name: string | undefined) {
  const { pathname } = useLocation();
  const path = pathname.slice(projectBase(projectId).length + 1).split('/')[0];
  const page = [...PROJECT_TABS, ...PROJECT_MENU_PAGES].find((p) => p.path === path && path !== '')?.label;
  useEffect(() => {
    if (name) document.title = [page, name, 'CodeAtlas'].filter(Boolean).join(' · ');
  }, [name, page]);
}

const SAVE_PLACE_MS = 1500;

/** Remember where the reader was, for "continue where you left off". Without the version: next time the newest is shown. */
function useRememberPlace(projectId: string, enabled: boolean) {
  const { pathname, search, hash } = useLocation();
  const qc = useQueryClient();
  const saved = useRef<string | null>(null);
  const isOverview = pathname.replace(/\/$/, '') === projectBase(projectId);
  const place = `${pathname}${withoutParam(search, 'ask', 'open', 'rev')}${hash}`;
  useEffect(() => {
    if (!enabled || isOverview || place === saved.current) return;
    const timer = setTimeout(() => {
      saved.current = place;
      patchJson(api.project(projectId), { lastView: place }).then(
        () =>
          qc.setQueryData<ProjectDetailResponse>(['project', projectId], (old) => (old ? { ...old, project: { ...old.project, lastView: place } } : old)),
        // not important: only "continue" does not know this place
        () => undefined,
      );
    }, SAVE_PLACE_MS);
    return () => clearTimeout(timer);
  }, [projectId, enabled, isOverview, place, qc]);
}

/** A page starts at its top; a question is asked about the project again when another project is opened. */
function useFreshStart(projectId: string) {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) document.getElementById('project-content')?.scrollTo({ top: 0 });
  }, [pathname, hash]);
  useEffect(
    () => () => {
      const ui = useUi.getState();
      ui.setAskScope({ type: 'project' }, 'Whole project');
      ui.setAskOpen(false);
    },
    [projectId],
  );
}

export function ProjectLayout() {
  const { projectId, rev, pinned } = useProjectParams();
  const project = useProject(projectId);
  const { data } = project;
  const viewed = pinned ? (data?.revisions.find((r) => r.id === rev) ?? null) : data?.activeRevision;
  useProjectTitle(projectId, data?.project.name);
  useRememberPlace(projectId, Boolean(viewed));
  useFreshStart(projectId);
  useProjectUpdates(projectId, data, viewed);

  if (project.isPending) return <LoadingState label="Opening the project" />;
  // with data on screen a failed request is only a line in the shell (ConnectionBand); nothing is taken away
  if (!data) return <CouldNotOpen error={project.error} onRetry={() => void project.refetch()} />;

  return (
    <div className="project-layout">
      {viewed ? <ProjectBands projectId={projectId} viewed={viewed} data={data} /> : null}
      <div className="project-outlet" id="project-content">
        {viewed ? <Outlet /> : pinned && data.activeRevision ? <VersionGone /> : <FirstReading data={data} />}
      </div>
      {viewed ? <AskDrawer /> : null}
      <ProjectDialogs project={data.project} pinnedRev={pinnedRev(viewed)} />
    </div>
  );
}

function pinnedRev(viewed: Revision | null | undefined): string | null {
  return viewed && !viewed.isActive ? viewed.id : null;
}

function CouldNotOpen({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (isNotFound(error)) {
    return (
      <div className="ui-page">
        <PageHead title="This project is not here" lede="It may have been deleted, or the link belongs to CodeAtlas on another computer." />
        <div className="ui-actions">
          <Link className="btn primary" to="/">
            All projects
          </Link>
        </div>
      </div>
    );
  }
  const { message, recovery } = errorMessage(error);
  return (
    <div className="ui-page">
      <PageHead title="The project could not be opened" lede={recovery ? `${message} ${recovery}` : message} />
      <div className="ui-actions">
        <Button variant="primary" onClick={onRetry}>
          Try again
        </Button>
        <Link className="btn" to="/">
          All projects
        </Link>
      </div>
    </div>
  );
}

function VersionGone() {
  const { pathname, search } = useLocation();
  return (
    <div className="ui-page">
      <PageHead title="This version no longer exists" lede="The link points to a version of the project that was removed." />
      <div className="ui-actions">
        <Link className="btn primary" to={`${pathname}${withoutParam(search, 'rev')}`}>
          Show the newest version
        </Link>
      </div>
    </div>
  );
}

/** No version can be shown yet: the first reading is running, did not finish, or never started. */
function FirstReading({ data }: { data: ProjectDetailResponse }) {
  const { project, latestJob } = data;
  const openDialog = useUi((s) => s.setProjectDialog);
  const running = isRunning(latestJob?.status);
  const otherWays = (
    <>
      <Button size="sm" onClick={() => openDialog('read-again')}>
        Read it another way
      </Button>
      <Link className="btn sm ghost" to="/import">
        Add another project
      </Link>
    </>
  );
  return (
    <div className="ui-page">
      <PageHead
        title={project.name}
        lede={
          running
            ? `CodeAtlas is reading the project. Nothing in it is run or changed. The overview opens as soon as it is ready. ${LARGE_PROJECTS} ${latestJob ? readingTimeText(latestJob) : ''}`.trim()
            : 'There is nothing to show yet, because the project was not read to the end.'
        }
      />
      <div className="ui-card pad">{latestJob ? <JobProgressPanel projectId={project.id} job={latestJob} extraActions={running ? null : otherWays} /> : otherWays}</div>
    </div>
  );
}
