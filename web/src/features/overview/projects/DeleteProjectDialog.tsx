/** Deleting a project: what goes, what stays, and afterwards a list of what was removed. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DeleteResponse, Project } from '@codeatlas/shared';
import { Button, ErrorState } from '../../../components/ui';
import { api, deleteJson, errorMessage } from '../../../lib/api';
import { Dialog } from '../../project/Dialog';
import { forgetFolder } from '../../project/folderAccess';

export function DeleteProjectDialog({ project, open, onClose }: { project: Project; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [deleted, setDeleted] = useState<DeleteResponse | null>(null);
  const remove = useMutation({
    mutationFn: () => deleteJson<DeleteResponse>(api.project(project.id)),
    onSuccess: (answer) => {
      // the browser may still remember the folder of the project
      void forgetFolder(project.id);
      setDeleted(answer);
    },
  });
  // the card that holds this dialog goes only now, so the list of what was removed can be read first
  const finish = () => {
    onClose();
    void qc.invalidateQueries({ queryKey: ['projects'] });
    for (const key of ['project', 'rev', 'ai']) qc.removeQueries({ queryKey: [key, project.id] });
  };

  if (deleted) {
    return (
      <Dialog
        open={open}
        onClose={finish}
        title={`“${project.name}” is deleted`}
        size="sm"
        footer={
          <Button variant="primary" onClick={finish}>
            Done
          </Button>
        }
      >
        <DeletedList answer={deleted} />
      </Dialog>
    );
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Delete “${project.name}”?`}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
            Delete for good
          </Button>
        </>
      }
    >
      <p>CodeAtlas deletes its copy of the files, everything it found in them, and your notes, saved places, questions and progress for this project. This cannot be undone.</p>
      <p>Your own folder, ZIP file or repository stays as it is.</p>
      {project.aiConsent ? <p>Texts that were already sent to Anthropic cannot be called back from here.</p> : null}
      {remove.error ? <ErrorState title="The project could not be deleted" {...errorMessage(remove.error)} /> : null}
    </Dialog>
  );
}

function DeletedList({ answer }: { answer: DeleteResponse }) {
  return (
    <>
      {answer.removed.length ? (
        <>
          <p>Removed from this computer:</p>
          <ul className="pj-removed">
            {answer.removed.map((what) => (
              <li key={what}>{what}</li>
            ))}
          </ul>
        </>
      ) : null}
      {answer.limitations.map((what) => (
        <p key={what}>{what}</p>
      ))}
    </>
  );
}
