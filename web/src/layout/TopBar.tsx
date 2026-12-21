/**
 * The one bar: which project, its six pages, find, ask and the settings menu. Its height never changes while a page
 * loads. Below 1100 px the pages move to a second row.
 */
import { useEffect, useRef } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Compass, Search } from 'lucide-react';
import { Button } from '../components/Button';
import { projectBase } from '../lib/nav';
import { useProject } from '../lib/hooks';
import { PROJECT_TABS } from '../lib/words';
import { useUi } from '../state/ui';
import { ProjectMenu } from './ProjectMenu';
import { ReadingStatus } from './ReadingStatus';
import { SettingsMenu } from './SettingsMenu';

export function TopBar({ projectId, rev, onFind, onShortcuts }: { projectId: string | null; rev: string | null; onFind: () => void; onShortcuts: () => void }) {
  const project = useProject(projectId ?? '');
  // while the project is loading its tabs are already there, so nothing jumps; a project that was never read has none
  const hasPages = Boolean(projectId) && !project.isError && (!project.data || project.data.activeRevision !== null);
  return (
    <header className={hasPages ? 'ui-topbar' : 'ui-topbar no-nav'}>
      <div className="bar-start">
        <Link to="/" className="brand" aria-label="CodeAtlas, all projects">
          <span className="brand-mark" aria-hidden>
            <Compass size={17} strokeWidth={2.2} />
          </span>
          {projectId ? null : <span className="brand-word">CodeAtlas</span>}
        </Link>
        {projectId ? <ProjectMenu projectId={projectId} rev={rev} /> : null}
      </div>
      {hasPages && projectId ? <ProjectTabs projectId={projectId} rev={rev} /> : null}
      <div className="bar-end">
        {project.data ? <ReadingStatus projectId={project.data.project.id} job={project.data.latestJob} hasPages={hasPages} /> : null}
        <Button className="bar-find" onClick={onFind} aria-label="Find anything (Ctrl+K)">
          <Search size={16} aria-hidden />
          <span className="bar-find-text">Find anything</span>
        </Button>
        {hasPages ? <AskButton /> : null}
        <SettingsMenu projectId={projectId} onShortcuts={onShortcuts} />
      </div>
    </header>
  );
}

function AskButton() {
  const setAskOpen = useUi((s) => s.setAskOpen);
  return (
    <Button variant="primary" onClick={() => setAskOpen(true)}>
      Ask
    </Button>
  );
}

function ProjectTabs({ projectId, rev }: { projectId: string; rev: string | null }) {
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const base = projectBase(projectId);
  const suffix = rev ? `?rev=${encodeURIComponent(rev)}` : '';
  // on a phone the row scrolls: bring the open page's tab into view
  useEffect(() => {
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [pathname]);
  return (
    <nav className="ui-nav" aria-label="Pages of this project" ref={nav}>
      {PROJECT_TABS.map((t) => (
        <NavLink key={t.path} to={`${t.path ? `${base}/${t.path}` : base}${suffix}`} end={t.path === ''}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}
