/** The first page: your projects, the practice projects, and for a first visit what CodeAtlas gives and where to begin. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import type { ProjectSummary } from '@codeatlas/shared';
import { EmptyState, ErrorState, ListSkeleton, PageHead, Section } from '../components/ui';
import { PracticeProjects } from '../features/import/PracticeProjects';
import { FirstVisit } from '../features/overview/projects/FirstVisit';
import { ProjectCard } from '../features/overview/projects/ProjectCard';
import { useDemos, useDocumentTitle, useProjects } from '../features/project/hooks';
import { errorMessage } from '../lib/api';
import '../features/overview/projects/projects.css';

export function LibraryPage() {
  useDocumentTitle('Your projects');
  const projects = useProjects(true);
  if (projects.isPending) {
    return (
      <div className="ui-page">
        <PageHead title="Your projects" />
        <ListSkeleton label="Loading your projects" />
      </div>
    );
  }
  if (!projects.data) {
    return (
      <div className="ui-page">
        <PageHead title="Your projects" />
        <ErrorState title="Your projects could not be loaded" {...errorMessage(projects.error)} onRetry={() => void projects.refetch()} />
      </div>
    );
  }
  const current = projects.data.filter((p) => !p.archived);
  const archived = projects.data.filter((p) => p.archived);
  return (
    <div className={current.length ? 'ui-page' : 'ui-page pj-first'}>
      {current.length ? <YourProjects projects={current} /> : <FirstVisit />}
      <Practice projects={projects.data} />
      {archived.length ? (
        <section className="ui-section">
          <details className="pj-archive">
            <summary>Archive ({archived.length})</summary>
            <Cards projects={archived} />
          </details>
        </section>
      ) : null}
    </div>
  );
}

/** from this many on, finding one by eye takes longer than typing its name */
const SEARCH_FROM = 10;

function YourProjects({ projects }: { projects: ProjectSummary[] }) {
  const [wanted, setWanted] = useState('');
  const text = wanted.trim().toLowerCase();
  const found = text ? projects.filter((p) => [p.name, ...p.stackSummary].some((t) => t.toLowerCase().includes(text))) : projects;
  return (
    <>
      <PageHead
        title="Your projects"
        lede="Everything CodeAtlas knows about them stays on this computer."
        actions={
          <Link to="/import" className="btn primary">
            <Plus size={16} aria-hidden /> Add a project
          </Link>
        }
      />
      {projects.length >= SEARCH_FROM ? (
        <input className="input pj-search" type="search" value={wanted} onChange={(e) => setWanted(e.target.value)} placeholder="Find a project" aria-label="Find a project" />
      ) : null}
      <section className="ui-section" aria-label="Your projects">
        {found.length ? <Cards projects={found} /> : <EmptyState title={`No project is called “${wanted.trim()}”`}>Try a part of its name, or something it is made of.</EmptyState>}
      </section>
    </>
  );
}

function Cards({ projects }: { projects: ProjectSummary[] }) {
  return (
    <ul className="pj-grid">
      {projects.map((p) => (
        <li key={p.id}>
          <ProjectCard project={p} />
        </li>
      ))}
    </ul>
  );
}

/** Offered until each of them is among the projects. */
function Practice({ projects }: { projects: ProjectSummary[] }) {
  const demos = useDemos();
  const there = projects.flatMap((p) => p.source.demoId ?? []);
  if (!demos.data?.some((d) => !there.includes(d.id))) return null;
  return (
    <Section title="Practice projects" note="Small and complete. A good way to look around before you add your own.">
      <PracticeProjects except={there} />
    </Section>
  );
}
