/**
 * Project layout: header (name, source, revision, live analysis status, coverage, actions),
 * section navigation, first-analysis progress / failure screens, partial-analysis banner,
 * last-view persistence for "resume", and the Ask drawer.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowLeft,
  BookmarkPlus,
  CircleDashed,
  FileCode2,
  FileDown,
  Flag,
  FolderGit2,
  GitCompare,
  GraduationCap,
  Home,
  Library,
  MessageCircleQuestion,
  Network,
  NotebookPen,
  RefreshCw,
  ScanSearch,
  Workflow,
} from 'lucide-react';
import type { ProjectDetailResponse, ProjectSource } from '@codeatlas/shared';
import { api, errorMessage, patchJson, ApiRequestError } from '../lib/api';
import { projectBase, withoutParam } from '../lib/nav';
import { useOverview, useProject, useProjectParams } from '../lib/hooks';
import { useUi } from '../state/ui';
import { Button, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { AskDrawer } from '../features/ask/AskDrawer';
import { AnalysisStatusChip, CoverageChip, RevisionBadge } from '../features/project/ProjectHeaderParts';
import { JobProgressPanel } from '../features/project/status';
import { RefreshDialog } from '../features/project/RefreshDialog';
import { BookmarkDialog } from '../features/project/BookmarkDialog';
import { ExportDialog } from '../features/project/ExportDialog';
import { FeedbackDialog } from '../features/project/FeedbackDialog';
import { describeSource, isRunning } from '../features/project/format';
import { toast } from '../features/project/toast';

export const PROJECT_SECTIONS = [
  { path: '', label: 'Home', Icon: Home, key: 'h' },
  { path: 'explore', label: 'Architecture', Icon: Network, key: 'a' },
  { path: 'flows', label: 'Flows', Icon: Workflow, key: 'f' },
  { path: 'code', label: 'Code', Icon: FileCode2, key: 'c' },
  { path: 'knowledge', label: 'Knowledge', Icon: Library, key: 'k' },
  { path: 'learn', label: 'Learn', Icon: GraduationCap, key: 'l' },
  { path: 'coverage', label: 'Coverage', Icon: ScanSearch, key: 'v' },
  { path: 'changes', label: 'Changes', Icon: GitCompare, key: 'x' },
  { path: 'workspace', label: 'Workspace', Icon: NotebookPen, key: 'w' },
] as const;

type DialogKind = 'refresh' | 'bookmark' | 'export' | 'feedback' | null;

export function ProjectLayout() {
  const { projectId, rev, pinned } = useProjectParams();
  const project = useProject(projectId);
  const data = project.data;
  const qc = useQueryClient();
  const loc = useLocation();
  const setAskOpen = useUi((s) => s.setAskOpen);
  const [dialog, setDialog] = useState<DialogKind>(null);

  const hasRevision = Boolean(data?.activeRevision);
  const overview = useOverview(projectId, rev, hasRevision);
  // title: "<Section> · <Project> · CodeAtlas" for every project page (sections owned by other modules included)
  const base = projectBase(projectId);
  const section = PROJECT_SECTIONS.find((s) => s.path && (loc.pathname === `${base}/${s.path}` || loc.pathname.startsWith(`${base}/${s.path}/`)));
  const projectName = data?.project.name;
  useEffect(() => {
    if (projectName) document.title = `${section ? `${section.label} · ` : ''}${projectName} · CodeAtlas`;
  }, [projectName, section]);

  // reset the Ask scope / close the drawer when leaving this project (cleanup runs before the next project's effects)
  useEffect(
    () => () => {
      const ui = useUi.getState();
      ui.setAskScope({ type: 'project' }, 'Whole project');
      ui.setAskOpen(false);
    },
    [projectId],
  );

  // when a job finishes, revision-scoped data ("active") changes: refetch it
  const jobStatus = data?.latestJob?.status;
  const prevStatus = useRef(jobStatus);
  useEffect(() => {
    const prev = prevStatus.current;
    prevStatus.current = jobStatus;
    if (prev && isRunning(prev) && jobStatus && !isRunning(jobStatus)) {
      void qc.invalidateQueries({ queryKey: ['rev', projectId] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
      if (jobStatus === 'ready' || jobStatus === 'partial') {
        toast(jobStatus === 'ready' ? 'Analysis finished. The latest revision is ready.' : 'Analysis finished with gaps. The partial result can be explored.', {
          tone: jobStatus === 'ready' ? 'ok' : 'info',
        });
      }
    }
  }, [jobStatus, projectId, qc]);

  // a new section/page starts at the top (the outlet is a persistent scroll container)
  useEffect(() => {
    if (loc.hash) return;
    document.getElementById('project-content')?.scrollTo({ top: 0 });
  }, [loc.pathname, loc.hash]);

  // a fast job can finish between polls; the active revision changing is the reliable signal that
  // "active"-keyed revision data is outdated
  const activeId = data?.project.activeRevisionId ?? null;
  const prevActive = useRef(activeId);
  useEffect(() => {
    const prev = prevActive.current;
    prevActive.current = activeId;
    if (prev && activeId && prev !== activeId) {
      void qc.invalidateQueries({ queryKey: ['rev', projectId] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
    }
  }, [activeId, projectId, qc]);

  // persist the last view (debounced) so the library and home can offer "Resume"
  const lastSaved = useRef<string | null>(null);
  useEffect(() => {
    if (!hasRevision) return;
    const isHome = /^\/p\/[^/]+\/?$/.test(loc.pathname);
    if (isHome) return;
    const view = `${loc.pathname}${withoutParam(loc.search, 'ask')}${loc.hash}`;
    if (view === lastSaved.current) return;
    const t = setTimeout(() => {
      lastSaved.current = view;
      patchJson(api.project(projectId), { lastView: view })
        .then(() => {
          qc.setQueryData<ProjectDetailResponse>(['project', projectId], (old) => (old ? { ...old, project: { ...old.project, lastView: view } } : old));
        })
        .catch(() => {
          /* non-critical: resume simply will not point here */
        });
    }, 1500);
    return () => clearTimeout(t);
  }, [loc.pathname, loc.search, loc.hash, projectId, hasRevision, qc]);

  if (project.isLoading) return <LoadingState label="Opening project" />;
  if (project.error || !data) {
    const notFound = project.error instanceof ApiRequestError && project.error.status === 404;
    return (
      <div className="page ca-page narrow">
        {notFound ? (
          <EmptyState
            title="Project not found"
            action={
              <Link className="btn primary" to="/">
                <ArrowLeft size={14} aria-hidden /> Back to projects
              </Link>
            }
          >
            It may have been deleted, or the link points to a different CodeAtlas data folder.
          </EmptyState>
        ) : (
          <ErrorState title="Could not open the project" {...errorMessage(project.error)} onRetry={() => void project.refetch()} />
        )}
      </div>
    );
  }

  const { activeRevision, latestJob, revisions } = data;
  const p = data.project;
  const viewed = pinned ? (revisions.find((r) => r.id === rev) ?? null) : activeRevision;
  const pinnedMissing = pinned && !viewed;

  // ---- no usable revision yet: first analysis in progress, failed, or never started ----
  if (!activeRevision) {
    return (
      <div className="project-layout">
        <ProjectHeader data={data} viewed={null} pinned={false} onDialog={setDialog} minimal />
        <div className="project-outlet">
          <div className="page ca-page narrow">
            {latestJob && isRunning(latestJob.status) ? (
              <section className="card card-pad-lg first-run" aria-labelledby="first-run-title">
                <h2 id="first-run-title">Analyzing {p.name}</h2>
                <p className="muted">
                  CodeAtlas reads the source without running it, builds an inventory, and maps components, entry points and flows. You will be taken to the
                  project home automatically as soon as a first overview is ready.
                </p>
                <JobProgressPanel projectId={projectId} job={latestJob} />
              </section>
            ) : latestJob ? (
              <section className="card card-pad-lg first-run" aria-labelledby="first-run-title">
                <h2 id="first-run-title">{latestJob.status === 'canceled' ? 'Analysis canceled' : 'The analysis could not finish'}</h2>
                <p className="muted">No usable revision exists yet for this project. Review the details below, then retry or import it differently.</p>
                <JobProgressPanel
                  projectId={projectId}
                  job={latestJob}
                  extraActions={
                    <>
                      <Button size="sm" onClick={() => setDialog('refresh')}>
                        <RefreshCw size={13} aria-hidden /> Re-import with changes
                      </Button>
                      <Link className="btn sm" to="/import">
                        Import a different source
                      </Link>
                      <Link className="btn sm ghost" to="/">
                        Back to projects
                      </Link>
                    </>
                  }
                />
              </section>
            ) : (
              <EmptyState
                title="No analysis yet"
                action={
                  <Button variant="primary" onClick={() => setDialog('refresh')}>
                    <RefreshCw size={14} aria-hidden /> Analyze now
                  </Button>
                }
              >
                This project has no analyzed revision. Start an analysis to build its map.
              </EmptyState>
            )}
          </div>
        </div>
        <RefreshDialog open={dialog === 'refresh'} onClose={() => setDialog(null)} project={p} />
      </div>
    );
  }

  const partial = viewed?.status === 'partial';
  const isStale = Boolean(overview.data?.isStale) || viewed?.status === 'stale';

  return (
    <div className="project-layout">
      <ProjectHeader
        data={data}
        viewed={viewed}
        pinned={pinned}
        onDialog={setDialog}
        coverage={overview.data?.coverage}
        isStale={isStale}
        partial={partial}
        onAsk={() => setAskOpen(true)}
      />
      <SectionNav projectId={projectId} rev={pinned ? rev : null} />
      {p.archived ? (
        <div className="project-banner">
          <Archive size={14} aria-hidden /> This project is archived. It stays fully usable; unarchive it from the project library to list it again.
        </div>
      ) : null}
      {pinnedMissing ? (
        <div className="project-banner warn" role="alert">
          The revision in this link does not exist for this project (it may have been removed).{' '}
          <Link to={`${loc.pathname}${withoutParam(loc.search, 'rev')}`}>Go to the latest revision</Link>
        </div>
      ) : null}
      {partial ? (
        <div className="project-banner warn" role="status">
          <CircleDashed size={14} aria-hidden />
          <span>
            <strong>Partial analysis.</strong>{' '}
            <span className="project-banner__more">Ready sections can be explored now; some files, flows or links could not be analyzed. </span>
            <Link to={`${projectBase(projectId)}/coverage${pinned ? `?rev=${encodeURIComponent(rev)}` : ''}`}>See exactly what is missing</Link>
          </span>
        </div>
      ) : null}
      <div className="project-outlet" id="project-content">
        <Outlet />
      </div>
      <AskDrawer />
      <RefreshDialog open={dialog === 'refresh'} onClose={() => setDialog(null)} project={p} />
      <BookmarkDialog open={dialog === 'bookmark'} onClose={() => setDialog(null)} projectId={projectId} />
      <ExportDialog open={dialog === 'export'} onClose={() => setDialog(null)} projectId={projectId} projectName={p.name} revision={pinned ? rev : undefined} />
      <FeedbackDialog open={dialog === 'feedback'} onClose={() => setDialog(null)} projectId={projectId} />
    </div>
  );
}

function SourceLine({ source }: { source: ProjectSource }) {
  const d = describeSource(source);
  return (
    <span className="project-source xs muted">
      <FolderGit2 size={12} aria-hidden />
      <span className="sr-only">Source: </span>
      <span>{d.kindLabel}</span>
      <span aria-hidden>·</span>
      {d.href ? (
        <a href={d.href} target="_blank" rel="noopener noreferrer" className="truncate" title={`${d.label} (opens in a new tab)`}>
          {d.label}
        </a>
      ) : (
        <span className="truncate mono" title={d.label}>
          {d.label}
        </span>
      )}
      {d.detail ? (
        <>
          <span aria-hidden>@</span>
          <span className="mono">{d.detail}</span>
        </>
      ) : null}
    </span>
  );
}

function ProjectHeader({
  data,
  viewed,
  pinned,
  onDialog,
  coverage,
  isStale = false,
  partial = false,
  minimal,
  onAsk,
}: {
  data: ProjectDetailResponse;
  viewed: ProjectDetailResponse['activeRevision'];
  pinned: boolean;
  onDialog: (d: DialogKind) => void;
  coverage?: NonNullable<ReturnType<typeof useOverview>['data']>['coverage'];
  isStale?: boolean;
  partial?: boolean;
  minimal?: boolean;
  onAsk?: () => void;
}) {
  const p = data.project;
  const running = isRunning(data.latestJob?.status);
  return (
    <header className="project-header">
      <div className="project-title grow">
        <div className="row wrap" style={{ gap: 'var(--s-2)', rowGap: 4 }}>
          <h1 className="project-name">{p.name}</h1>
          {p.isDemo ? <span className="badge info">Demo</span> : null}
        </div>
        <div className="row wrap project-meta">
          <SourceLine source={p.source} />
          {!minimal && viewed ? <RevisionBadge project={p} revisions={data.revisions} viewed={viewed} pinned={pinned} isStale={isStale} /> : null}
          {!minimal ? <AnalysisStatusChip project={p} job={data.latestJob} revisionStatus={viewed?.status ?? null} /> : null}
          {!minimal ? <CoverageChip projectId={p.id} coverage={coverage} partial={partial} rev={pinned && viewed ? viewed.id : null} /> : null}
        </div>
      </div>
      {!minimal ? (
        <div className="project-actions" role="toolbar" aria-label="Project actions">
          <HeaderAction label="Ask" icon={<MessageCircleQuestion size={15} aria-hidden />} onClick={onAsk} primary />
          <HeaderAction label="Bookmark" icon={<BookmarkPlus size={15} aria-hidden />} onClick={() => onDialog('bookmark')} />
          <HeaderAction label="Export" icon={<FileDown size={15} aria-hidden />} onClick={() => onDialog('export')} />
          <HeaderAction label="Report" icon={<Flag size={15} aria-hidden />} onClick={() => onDialog('feedback')} title="Report an inaccuracy or request reanalysis" />
          <HeaderAction
            label={running ? 'Analyzing…' : 'Refresh'}
            icon={<RefreshCw size={15} aria-hidden className={running ? 'spin-icon' : undefined} />}
            onClick={() => onDialog('refresh')}
            disabled={running}
            title={running ? 'An analysis is already running' : 'Re-import the source as a new revision'}
          />
        </div>
      ) : null}
    </header>
  );
}

function HeaderAction({ label, icon, onClick, primary, disabled, title }: { label: string; icon: ReactNode; onClick?: () => void; primary?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button type="button" className={`btn sm ${primary ? 'primary' : ''} header-action`} onClick={onClick} disabled={disabled} title={title ?? label} aria-label={title ?? label}>
      {icon}
      <span className="header-action-label" aria-hidden>
        {label}
      </span>
    </button>
  );
}

function SectionNav({ projectId, rev }: { projectId: string; rev: string | null }) {
  const base = projectBase(projectId);
  const navigate = useNavigate();
  const loc = useLocation();
  const suffix = rev ? `?rev=${encodeURIComponent(rev)}` : '';
  const current =
    PROJECT_SECTIONS.find((s) => s.path && (loc.pathname === `${base}/${s.path}` || loc.pathname.startsWith(`${base}/${s.path}/`)))?.path ?? '';
  return (
    <nav className="section-nav" aria-label="Project sections">
      <ul className="section-tabs">
        {PROJECT_SECTIONS.map((s) => (
          <li key={s.path}>
            <NavLink
              to={`${s.path ? `${base}/${s.path}` : base}${suffix}`}
              end={s.path === ''}
              className={({ isActive }) => `section-tab ${isActive ? 'active' : ''}`}
            >
              <s.Icon size={15} aria-hidden />
              {s.label}
            </NavLink>
          </li>
        ))}
      </ul>
      <label className="section-select">
        <span className="sr-only">Project section</span>
        <select className="select" value={current} onChange={(e) => navigate(`${e.target.value ? `${base}/${e.target.value}` : base}${suffix}`)}>
          {PROJECT_SECTIONS.map((s) => (
            <option key={s.path} value={s.path}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
    </nav>
  );
}

