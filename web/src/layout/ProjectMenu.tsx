/**
 * The menu behind the project's name: where it came from and when it was read, everything one does now and then with a
 * project, its versions, and the way to other projects.
 */
import { Link, useLocation } from 'react-router-dom';
import { Bookmark, Check, ChevronsUpDown, FileDown, Flag, GitCompare, NotebookPen, Plus, RefreshCw, Settings2, type LucideIcon } from 'lucide-react';
import type { ProjectDetailResponse, Revision } from '@codeatlas/shared';
import { Button } from '../components/Button';
import { describeSource, isRunning } from '../features/project/format';
import { useProjects } from '../features/project/hooks';
import { Popover } from '../features/project/Popover';
import { useProject } from '../lib/hooks';
import { projectBase, withoutParam } from '../lib/nav';
import { count, SOURCE_WORDS, whenText } from '../lib/words';
import { useUi, type ProjectDialog } from '../state/ui';

const MAX_OTHER_PROJECTS = 4;
const MAX_VERSIONS = 5;

export function ProjectMenu({ projectId, rev }: { projectId: string; rev: string | null }) {
  const project = useProject(projectId);
  const name = project.data?.project.name ?? 'Project';
  return (
    <Popover
      triggerClassName="btn ghost bar-project"
      triggerLabel={`${name}: project menu`}
      trigger={
        <>
          <span className="truncate">{name}</span>
          <ChevronsUpDown size={14} aria-hidden />
        </>
      }
      hasPopup="menu"
      width={340}
    >
      {(close) => (
        <>
          {project.data ? <ThisProject data={project.data} rev={rev} close={close} /> : null}
          <OtherProjects projectId={projectId} close={close} />
        </>
      )}
    </Popover>
  );
}

function ThisProject({ data, rev, close }: { data: ProjectDetailResponse; rev: string | null; close: () => void }) {
  const { project, activeRevision, latestJob, revisions } = data;
  const base = projectBase(project.id);
  const source = describeSource(project.source);
  const openDialog = useUi((s) => s.setProjectDialog);
  const run = (dialog: ProjectDialog) => () => {
    close();
    openDialog(dialog);
  };
  return (
    <>
      <div className="bar-menu-head">
        <strong>{project.name}</strong>
        {activeRevision ? `Read ${whenText(activeRevision.importedAt)} from ${SOURCE_WORDS[project.source.kind]}` : `From ${SOURCE_WORDS[project.source.kind]}`}
        {source.href ? (
          <a className="ui-place" href={source.href} target="_blank" rel="noopener noreferrer">
            {source.label}
          </a>
        ) : project.source.kind === 'demo' ? null : (
          <span className="ui-place">{source.label}</span>
        )}
        <div className="ui-actions">
          <Button size="sm" onClick={run('read-again')} disabled={isRunning(latestJob?.status)}>
            <RefreshCw size={13} aria-hidden /> {isRunning(latestJob?.status) ? 'Reading now' : 'Read again'}
          </Button>
        </div>
      </div>
      {activeRevision ? (
        <ul className="menu-list">
          <MenuLink to={`${base}/changes`} Icon={GitCompare} label="What changed" close={close} />
          <MenuAction Icon={Bookmark} label="Save this place" onClick={run('save')} />
          <MenuLink to={`${base}/saved`} Icon={NotebookPen} label="Saved places and notes" close={close} />
          <MenuAction Icon={FileDown} label="Brief and report" onClick={run('download')} />
          <MenuAction Icon={Flag} label="Note a mistake" onClick={run('mistake')} />
          <MenuLink to={`${base}/settings`} Icon={Settings2} label="Project settings" close={close} />
        </ul>
      ) : null}
      {revisions.length > 1 ? <Versions revisions={revisions} shown={rev ?? activeRevision?.id ?? null} close={close} /> : null}
    </>
  );
}

function Versions({ revisions, shown, close }: { revisions: Revision[]; shown: string | null; close: () => void }) {
  const loc = useLocation();
  const newestFirst = [...revisions].sort((a, b) => b.number - a.number).slice(0, MAX_VERSIONS);
  const addressOf = (r: Revision) => {
    const search = withoutParam(loc.search, 'rev');
    return `${loc.pathname}${r.isActive ? search : `${search || '?'}${search ? '&' : ''}rev=${encodeURIComponent(r.id)}`}`;
  };
  return (
    <>
      <div className="bar-menu-label">Versions</div>
      <ul className="menu-list">
        {newestFirst.map((r) => (
          <li key={r.id}>
            <Link to={addressOf(r)} className={r.id === shown ? 'menu-item on' : 'menu-item'} aria-current={r.id === shown ? 'true' : undefined} onClick={close}>
              <span className="menu-check" aria-hidden>
                {r.id === shown ? <Check size={14} /> : null}
              </span>
              <span className="grow">
                Read {whenText(r.importedAt)}
                {r.isActive ? ' (newest)' : ''}
              </span>
              <span className="muted">{count(r.fileCount, 'file')}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

function OtherProjects({ projectId, close }: { projectId: string; close: () => void }) {
  const projects = useProjects(false);
  const others = (projects.data ?? []).filter((p) => p.id !== projectId).slice(0, MAX_OTHER_PROJECTS);
  return (
    <>
      <div className="bar-menu-label">{others.length ? 'Other projects' : 'Projects'}</div>
      <ul className="menu-list">
        {others.map((p) => (
          <MenuLink key={p.id} to={projectBase(p.id)} label={p.name} close={close} />
        ))}
        <li className="menu-sep" role="separator" />
        <MenuLink to="/" label="All projects" close={close} />
        <MenuLink to="/import" Icon={Plus} label="Add a project" close={close} />
      </ul>
    </>
  );
}

/** Rows shared by the two menus of the bar. */
export function MenuLink({ to, Icon, label, close }: { to: string; Icon?: LucideIcon; label: string; close: () => void }) {
  return (
    <li>
      <Link to={to} className="menu-item" onClick={close}>
        <span className="menu-icon" aria-hidden>
          {Icon ? <Icon size={15} /> : null}
        </span>
        <span className="grow truncate">{label}</span>
      </Link>
    </li>
  );
}
export function MenuAction({ Icon, label, note, onClick }: { Icon: LucideIcon; label: string; note?: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" className="menu-item" onClick={onClick}>
        <span className="menu-icon" aria-hidden>
          <Icon size={15} />
        </span>
        <span className="grow truncate">{label}</span>
        {note ? <span className="muted">{note}</span> : null}
      </button>
    </li>
  );
}
