/** One project on the first page, with what helps to choose: its name, the author's words, what it is made of, when it was read. */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal } from 'lucide-react';
import type { ProjectPatchRequest, ProjectSummary } from '@codeatlas/shared';
import { Skeleton } from '../../../components/ui';
import { api, errorMessage, patchJson } from '../../../lib/api';
import { useHome } from '../../../lib/hooks';
import { projectBase } from '../../../lib/nav';
import { count, whenText } from '../../../lib/words';
import { isRunning } from '../../project/format';
import { Popover } from '../../project/Popover';
import { progressText, StatusChip } from '../../project/status';
import { toast } from '../../project/toast';
import { DeleteProjectDialog } from './DeleteProjectDialog';
import { RenameProjectDialog } from './RenameProjectDialog';

export function ProjectCard({ project }: { project: ProjectSummary }) {
  const card = useRef<HTMLElement>(null);
  const seen = useSeen(card);
  const { activeRevision, latestJob, archived } = project;
  const archive = useArchive(project);
  const running = isRunning(latestJob?.status);
  return (
    <article ref={card} className={archived ? 'ui-card pj-card archived' : 'ui-card pj-card'} aria-labelledby={`project-${project.id}`}>
      <div className="pj-head">
        <h2 id={`project-${project.id}`}>
          <Link to={projectBase(project.id)}>{project.name}</Link>
        </h2>
        <CardMenu project={project} onArchive={() => archive.mutate()} />
      </div>
      {activeRevision ? <AuthorWords projectId={project.id} revisionId={activeRevision.id} enabled={seen} /> : latestJob?.error ? <p className="pj-why">{latestJob.error}</p> : null}
      {archive.error ? (
        <p className="pj-why" role="alert">
          {errorMessage(archive.error).message}
        </p>
      ) : null}
      <div className="pj-foot">
        {activeRevision ? <p>{madeOf(project)}</p> : null}
        {running && latestJob ? (
          <StatusChip status={latestJob.status} label={['Reading', progressText(latestJob)].filter(Boolean).join(', ')} />
        ) : activeRevision ? (
          <p>Read {whenText(activeRevision.importedAt)}</p>
        ) : (
          <StatusChip status={latestJob?.status === 'canceled' ? 'canceled' : 'failed'} />
        )}
      </div>
    </article>
  );
}

const NAMES_SHOWN = 4;

/** "Practice project. 25 files: JavaScript, Express, SQLite" */
function madeOf({ isDemo, activeRevision, stackSummary }: ProjectSummary): string {
  const files = count(activeRevision?.fileCount ?? 0, 'file');
  const names = stackSummary.slice(0, NAMES_SHOWN).join(', ');
  return `${isDemo ? 'Practice project. ' : ''}${names ? `${files}: ${names}` : files}`;
}

/** Becomes true once the card is on screen: the server opens the stored result of a project to answer, so it is asked late. */
function useSeen(card: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!card.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setSeen(true);
    });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, [card]);
  return seen;
}

/** What the author says it is; nothing when no file says it. The overview shows the place these words come from. */
function AuthorWords({ projectId, revisionId, enabled }: { projectId: string; revisionId: string; enabled: boolean }) {
  const home = useHome(projectId, revisionId, enabled);
  if (home.isPending) return <Skeleton lines={2} label="Loading the description" />;
  const words = home.data?.about?.authorWords?.text;
  if (!words) return null;
  return (
    <figure className="ui-quote small pj-words">
      <blockquote lang="und" dir="auto">
        {words}
      </blockquote>
    </figure>
  );
}

/** Into the archive at the end of the page, or back. */
function useArchive({ id, name, archived }: ProjectSummary) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => patchJson<unknown>(api.project(id), { archived: !archived } satisfies ProjectPatchRequest),
    onSuccess: () => toast(archived ? `“${name}” is back in your projects.` : `“${name}” is in the archive, at the end of this page.`),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['projects'] }),
  });
}

function CardMenu({ project, onArchive }: { project: ProjectSummary; onArchive: () => void }) {
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  const actions = [
    { label: 'Rename', run: () => setDialog('rename') },
    { label: project.archived ? 'Take out of the archive' : 'Move to the archive', run: onArchive },
    { label: 'Delete', run: () => setDialog('delete') },
  ];
  return (
    <>
      <Popover triggerClassName="btn ghost sm icon" triggerLabel={`More for ${project.name}`} trigger={<MoreHorizontal size={18} aria-hidden />} hasPopup="menu" align="end" width={216}>
        {(close) => (
          <ul className="menu-list">
            {actions.map((a) => (
              <li key={a.label}>
                <button
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    close();
                    a.run();
                  }}
                >
                  {a.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Popover>
      <RenameProjectDialog project={project} open={dialog === 'rename'} onClose={() => setDialog(null)} />
      <DeleteProjectDialog project={project} open={dialog === 'delete'} onClose={() => setDialog(null)} />
    </>
  );
}
