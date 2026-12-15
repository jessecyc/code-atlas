/**
 * Project library (FR-01): every project with source, status, last analyzed revision, stack,
 * learning progress and resume; demos; rename / archive / delete (with honest deletion report).
 */
import { useState, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Check,
  Compass,
  FileArchive,
  FolderGit2,
  FolderOpen,
  GitBranch,
  HardDrive,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { DeleteResponse, DemoInfo, ImportJsonRequest, ImportResponse, Project, ProjectSummary, SourceKind } from '@codeatlas/shared';
import { api, deleteJson, errorMessage, patchJson, postJson } from '../lib/api';
import { forgetFolder } from '../features/project/folderAccess';
import { projectBase } from '../lib/nav';
import { Button, Callout, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { useDemos, useDocumentTitle, useProjects } from '../features/project/hooks';
import { StatusChip } from '../features/project/status';
import { Popover } from '../features/project/Popover';
import { Dialog } from '../features/project/Dialog';
import { describeSource, formatRelative, isRunning, stageLabel } from '../features/project/format';
import { toast } from '../features/project/toast';
import '../features/project/pages.css';

const SOURCE_ICON: Record<SourceKind, typeof GitBranch> = {
  github: GitBranch,
  zip: FileArchive,
  folder: FolderOpen,
  'local-path': HardDrive,
  demo: Sparkles,
};

export function LibraryPage() {
  useDocumentTitle('Projects');
  const [showArchived, setShowArchived] = useState(false);
  const projects = useProjects(showArchived);
  const demos = useDemos();
  const list = projects.data ?? [];
  const visible = showArchived ? list : list.filter((p) => !p.archived);
  const firstRun = !projects.isLoading && !projects.error && !visible.length && !showArchived;

  return (
    <div className="page ca-page library">
      <header className="page-head">
        <div className="grow">
          <h1>Projects</h1>
          <p className="muted page-lede">Codebases you are exploring. Source, analysis and notes stay on this computer.</p>
        </div>
        <label className="switch small">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Show archived
        </label>
        <Link to="/import" className="btn primary">
          <Plus size={15} aria-hidden /> Import project
        </Link>
      </header>

      {projects.isLoading ? <LoadingState label="Loading projects" /> : null}
      {projects.error ? <ErrorState title="Could not load projects" {...errorMessage(projects.error)} onRetry={() => void projects.refetch()} /> : null}

      {firstRun ? (
        <section className="hero card" aria-labelledby="hero-title">
          <div className="hero-mark" aria-hidden>
            <Compass size={28} />
          </div>
          <h2 id="hero-title">Understand any codebase — with every claim linked to its source.</h2>
          <p className="muted">
            Import a repository to get an interactive architecture map, step-by-step feature flows and the concepts behind them, explained at the depth you
            choose. Start with a demo if you just want to look around.
          </p>
          <div className="row wrap" style={{ justifyContent: 'center', gap: 'var(--s-2)' }}>
            <Link to="/import" className="btn primary">
              <Plus size={15} aria-hidden /> Import your project
            </Link>
            <a href="#demos" className="btn">
              <Play size={14} aria-hidden /> Try a demo
            </a>
          </div>
          <p className="xs subtle hero-trust">
            <ShieldCheck size={13} aria-hidden /> Read-only analysis: imported code is never executed. AI features are off unless you enable them.
          </p>
        </section>
      ) : null}

      {visible.length ? (
        <section aria-label="Your projects">
          <ul className="project-grid">
            {visible.map((p) => (
              <li key={p.id}>
                <ProjectCard p={p} />
              </li>
            ))}
          </ul>
        </section>
      ) : !projects.isLoading && !projects.error && showArchived ? (
        <EmptyState title="No projects yet">Import a project or open a demo to get started.</EmptyState>
      ) : null}

      <DemoSection demos={demos.data ?? []} loading={demos.isLoading} error={demos.error} projects={list} emphasize={firstRun} />
    </div>
  );
}

function ProjectCard({ p }: { p: ProjectSummary }) {
  const qc = useQueryClient();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(p.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteResult, setDeleteResult] = useState<DeleteResponse | null>(null);
  const src = describeSource(p.source);
  const Icon = SOURCE_ICON[p.source.kind] ?? FolderGit2;
  const job = p.latestJob;
  const running = isRunning(job?.status);
  const status = running && job ? job.status : (p.activeRevision?.status === 'stale' ? p.status : (p.activeRevision?.status ?? p.status));
  const pct = Math.round(Math.max(0, Math.min(1, p.learningProgress || 0)) * 100);

  const patch = useMutation({
    mutationFn: (body: { name?: string; archived?: boolean }) => patchJson<Project>(api.project(p.id), body),
    onSuccess: (_r, body) => {
      void qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: ['project', p.id] });
      setRenaming(false);
      if (body.archived !== undefined) toast(body.archived ? `Archived “${p.name}”.` : `Restored “${p.name}”.`);
    },
  });
  const del = useMutation({
    mutationFn: () => deleteJson<DeleteResponse>(api.project(p.id)),
    onSuccess: (r) => {
      setConfirmDelete(false);
      // the browser-side folder access grant (if any) belongs to the deleted project too
      void forgetFolder(p.id);
      setDeleteResult(r ?? { deleted: true, removed: [], limitations: [] });
    },
  });

  const saveName = () => {
    const n = name.trim();
    if (!n || n === p.name) {
      setRenaming(false);
      setName(p.name);
      return;
    }
    patch.mutate({ name: n });
  };
  const onRenameKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveName();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setRenaming(false);
      setName(p.name);
    }
  };

  return (
    <article className={`project-card card ${p.archived ? 'archived' : ''}`} aria-labelledby={`pc-${p.id}`}>
      <div className="project-card-top">
        <span className="project-card-icon" aria-hidden>
          <Icon size={18} />
        </span>
        <div className="grow" style={{ minWidth: 0 }}>
          {renaming ? (
            <div className="row" style={{ gap: 4 }}>
              <label className="sr-only" htmlFor={`rename-${p.id}`}>
                Project name
              </label>
              <input
                id={`rename-${p.id}`}
                className="input"
                style={{ height: 30, flex: 1 }}
                value={name}
                maxLength={120}
                autoFocus
                onChange={(e) => setName(e.target.value)}
                onKeyDown={onRenameKey}
              />
              <Button size="sm" icon onClick={saveName} loading={patch.isPending} aria-label="Save name">
                <Check size={14} aria-hidden />
              </Button>
              <Button
                size="sm"
                icon
                variant="ghost"
                aria-label="Cancel rename"
                onClick={() => {
                  setRenaming(false);
                  setName(p.name);
                }}
              >
                <X size={14} aria-hidden />
              </Button>
            </div>
          ) : (
            <h3 id={`pc-${p.id}`} className="project-card-name">
              <Link to={projectBase(p.id)}>{p.name}</Link>
            </h3>
          )}
          <div className="xs muted truncate" title={`${src.kindLabel}: ${src.label}${src.detail ? ` @ ${src.detail}` : ''}`}>
            {src.kindLabel} · {src.label}
            {src.detail ? <span className="mono"> @ {src.detail}</span> : null}
          </div>
        </div>
        <Popover
          triggerClassName="btn ghost sm icon"
          triggerLabel={`More actions for ${p.name}`}
          trigger={<MoreHorizontal size={16} aria-hidden />}
          hasPopup="menu"
          align="end"
          width={200}
        >
          {(close) => (
            <ul className="menu-list">
              <li>
                <button
                  type="button"
                  className="menu-item menu-btn"
                  onClick={() => {
                    close();
                    setRenaming(true);
                  }}
                >
                  <Pencil size={14} aria-hidden /> Rename
                </button>
              </li>
              <li>
                <button
                  type="button"
                  className="menu-item menu-btn"
                  onClick={() => {
                    close();
                    patch.mutate({ archived: !p.archived });
                  }}
                >
                  {p.archived ? <ArchiveRestore size={14} aria-hidden /> : <Archive size={14} aria-hidden />} {p.archived ? 'Unarchive' : 'Archive'}
                </button>
              </li>
              <li className="menu-sep" role="separator" />
              <li>
                <button
                  type="button"
                  className="menu-item menu-btn danger"
                  onClick={() => {
                    close();
                    setConfirmDelete(true);
                  }}
                >
                  <Trash2 size={14} aria-hidden /> Delete…
                </button>
              </li>
            </ul>
          )}
        </Popover>
      </div>

      <div className="row wrap" style={{ gap: 6 }}>
        <StatusChip
          status={status}
          label={running && job ? `${stageLabel(job.stage)}${job.progress && job.progress.total > 0 ? ` ${job.progress.done}/${job.progress.total}` : ''}` : undefined}
        />
        {p.archived ? (
          <span className="badge">
            <Archive size={12} aria-hidden /> Archived
          </span>
        ) : null}
        {p.isDemo ? <span className="badge info">Demo</span> : null}
        {p.activeRevision ? (
          <span className="xs subtle">
            Revision {p.activeRevision.number} · analyzed {formatRelative(p.activeRevision.importedAt)}
          </span>
        ) : (
          <span className="xs subtle">{running ? 'First analysis in progress' : 'Not analyzed yet'}</span>
        )}
      </div>

      {job?.status === 'failed' && !running ? (
        <div className="xs" style={{ color: 'var(--danger)' }}>
          Last analysis failed{job.error ? `: ${job.error}` : '.'}
        </div>
      ) : null}

      {p.stackSummary.length ? (
        <ul className="chip-list" aria-label="Stack">
          {p.stackSummary.slice(0, 6).map((s) => (
            <li key={s} className="badge">
              {s}
            </li>
          ))}
          {p.stackSummary.length > 6 ? <li className="xs subtle">+{p.stackSummary.length - 6}</li> : null}
        </ul>
      ) : (
        <div className="xs subtle">Stack appears after the first analysis.</div>
      )}

      <div className="progress-line">
        <div className="row xs" style={{ justifyContent: 'space-between' }}>
          <span className="muted">Learning progress</span>
          <span className="muted">{pct ? `${pct}% demonstrated` : 'Not started'}</span>
        </div>
        <div className="meter wide" role="progressbar" aria-label={`Learning progress for ${p.name}: ${pct}% of tracked concepts demonstrated`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="project-card-foot">
        <span className="xs subtle">Opened {formatRelative(p.lastOpenedAt)}</span>
        <div className="row" style={{ gap: 6 }}>
          {p.lastView && p.activeRevision ? (
            <Link to={p.lastView} className="btn sm" title={`Resume at ${p.lastView}`}>
              Resume
            </Link>
          ) : null}
          <Link to={projectBase(p.id)} className="btn sm primary" aria-label={`Open ${p.name}`}>
            Open <ArrowRight size={13} aria-hidden />
          </Link>
        </div>
      </div>

      {patch.error ? <div className="xs" style={{ color: 'var(--danger)' }}>{errorMessage(patch.error).message}</div> : null}

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete “${p.name}”?`}
        icon={<Trash2 size={18} />}
        size="sm"
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>Keep project</Button>
            <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>
              <Trash2 size={14} aria-hidden /> Delete permanently
            </Button>
          </>
        }
      >
        <p style={{ marginTop: 0 }}>This removes the project from this computer. It cannot be undone. CodeAtlas will delete:</p>
        <ul className="small tight-list">
          <li>The stored source snapshot{p.activeRevision ? 's' : ''} and redacted file contents of every revision</li>
          <li>Analysis results: architecture map, flows, coverage and cached explanations</li>
          <li>Your notes, bookmarks, reports and conversations for this project</li>
          <li>Learning progress recorded for this project</li>
        </ul>
        {p.aiConsent ? (
          <Callout tone="warn">
            AI was allowed for this project. Anything already sent to the AI provider is governed by the provider's retention policy and cannot be recalled by
            CodeAtlas.
          </Callout>
        ) : null}
        <p className="xs subtle">The original repository, archive or folder is not touched.</p>
        {del.error ? <ErrorState title="Delete failed" {...errorMessage(del.error)} /> : null}
      </Dialog>

      <Dialog
        open={Boolean(deleteResult)}
        onClose={() => {
          setDeleteResult(null);
          void qc.invalidateQueries({ queryKey: ['projects'] });
          qc.removeQueries({ queryKey: ['project', p.id] });
          qc.removeQueries({ queryKey: ['rev', p.id] });
        }}
        title="Project deleted"
        icon={<Check size={18} />}
        size="sm"
        footer={
          <Button
            variant="primary"
            onClick={() => {
              setDeleteResult(null);
              void qc.invalidateQueries({ queryKey: ['projects'] });
              qc.removeQueries({ queryKey: ['project', p.id] });
              qc.removeQueries({ queryKey: ['rev', p.id] });
            }}
          >
            Done
          </Button>
        }
      >
        {deleteResult?.removed.length ? (
          <>
            <p style={{ marginTop: 0 }}>Removed:</p>
            <ul className="small tight-list">
              {deleteResult.removed.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </>
        ) : (
          <p style={{ marginTop: 0 }}>The project and its local data were removed.</p>
        )}
        {deleteResult?.limitations.length ? (
          <Callout tone="warn" title="Limitations">
            <ul className="small tight-list" style={{ margin: 0 }}>
              {deleteResult.limitations.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Callout>
        ) : null}
      </Dialog>
    </article>
  );
}

function DemoSection({
  demos,
  loading,
  error,
  projects,
  emphasize,
}: {
  demos: DemoInfo[];
  loading: boolean;
  error: unknown;
  projects: ProjectSummary[];
  emphasize: boolean;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [pending, setPending] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: (demoId: string) => postJson<ImportResponse>(api.importProject(), { kind: 'demo', demoId } satisfies ImportJsonRequest),
    onMutate: (id) => setPending(id),
    onSettled: () => setPending(null),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['projects'] });
      navigate(projectBase(r.project.id));
    },
  });
  if (!loading && !error && !demos.length) return null;
  return (
    <section id="demos" className={`demo-section ${emphasize ? 'emphasize' : ''}`} aria-labelledby="demos-title">
      <div className="row" style={{ marginBottom: 'var(--s-3)' }}>
        <h2 id="demos-title" className="grow" style={{ margin: 0 }}>
          Demo projects
        </h2>
        <span className="xs subtle">Real, small source trees bundled with CodeAtlas — no credentials needed.</span>
      </div>
      {loading ? <LoadingState label="Loading demos" /> : null}
      {error ? <ErrorState title="Could not load demos" {...errorMessage(error)} /> : null}
      {open.error ? <ErrorState title="Could not open the demo" {...errorMessage(open.error)} /> : null}
      <ul className="demo-grid">
        {demos.map((d) => {
          const existing = projects.find((p) => p.isDemo && p.source.demoId === d.id && !p.archived);
          return (
            <li key={d.id} className="demo-card card">
              <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
                <span className="project-card-icon demo" aria-hidden>
                  <Sparkles size={16} />
                </span>
                <div className="grow" style={{ minWidth: 0 }}>
                  <h3 style={{ margin: 0 }}>{d.name}</h3>
                  <div className="xs subtle">{d.archetype}</div>
                </div>
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                {d.description}
              </p>
              <div className="row" style={{ justifyContent: 'space-between', marginTop: 'auto' }}>
                <span className="xs subtle">
                  {d.fileCount.toLocaleString()} files{d.versions && d.versions.length > 1 ? ` · ${d.versions.length} versions` : ''}
                </span>
                {existing ? (
                  <Link to={projectBase(existing.id)} className="btn sm">
                    Open
                  </Link>
                ) : (
                  <Button size="sm" variant="primary" loading={pending === d.id} disabled={Boolean(pending)} onClick={() => open.mutate(d.id)} aria-label={`Open demo ${d.name}`}>
                    <Play size={13} aria-hidden /> Open demo
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
