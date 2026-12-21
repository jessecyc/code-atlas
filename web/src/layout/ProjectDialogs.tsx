/**
 * Dialogs of the project menu. Any page opens one with useUi.getState().setProjectDialog(...); an address opens one with
 * ?open= (lib/nav.ts), which is removed again so that closing and "back" behave as expected.
 */
import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Project } from '@codeatlas/shared';
import { BookmarkDialog } from '../features/project/BookmarkDialog';
import { ExportDialog } from '../features/project/ExportDialog';
import { FeedbackDialog } from '../features/project/FeedbackDialog';
import { RefreshDialog } from '../features/project/RefreshDialog';
import { useUi, type ProjectDialog } from '../state/ui';

const NAMES: ProjectDialog[] = ['read-again', 'save', 'download', 'mistake'];

export function ProjectDialogs({ project, pinnedRev }: { project: Project; pinnedRev: string | null }) {
  const dialog = useUi((s) => s.projectDialog);
  const setDialog = useUi((s) => s.setProjectDialog);
  const [sp, setSp] = useSearchParams();
  const asked = sp.get('open');

  useEffect(() => {
    if (asked === null) return;
    const name = NAMES.find((n) => n === asked);
    if (name) setDialog(name);
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('open');
        return next;
      },
      { replace: true },
    );
  }, [asked, setDialog, setSp]);
  // a dialog belongs to the project it was opened for
  useEffect(() => () => setDialog(null), [project.id, setDialog]);

  const close = () => setDialog(null);
  return (
    <>
      <RefreshDialog open={dialog === 'read-again'} onClose={close} project={project} />
      <BookmarkDialog open={dialog === 'save'} onClose={close} projectId={project.id} />
      <ExportDialog open={dialog === 'download'} onClose={close} projectId={project.id} projectName={project.name} revision={pinnedRev ?? undefined} />
      <FeedbackDialog open={dialog === 'mistake'} onClose={close} projectId={project.id} />
    </>
  );
}
