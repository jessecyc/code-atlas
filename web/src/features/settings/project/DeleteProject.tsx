/** Deleting a project: what goes and what stays is said before, not after. */
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DeleteResponse, Project } from '@codeatlas/shared';
import { ErrorState } from '../../../components/ui';
import { api, deleteJson, errorMessage } from '../../../lib/api';
import { forgetFolder } from '../../project/folderAccess';
import { toast } from '../../project/toast';
import { ConfirmButton } from '../ConfirmButton';

export function DeleteProject({ project }: { project: Project }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: () => deleteJson<DeleteResponse>(api.project(project.id)),
    onSuccess: () => {
      // the browser may still remember the folder of the project
      void forgetFolder(project.id);
      navigate('/');
      for (const key of ['project', 'rev', 'ai']) qc.removeQueries({ queryKey: [key, project.id] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      toast(`${project.name} was deleted.`);
    },
  });
  return (
    <div className="delete-project">
      <dl>
        <dt>What goes</dt>
        <dd>The copies of its files, everything CodeAtlas found in them, all versions, your notes, saved places and questions, texts written by AI, and what you learned here.</dd>
        <dt>What stays</dt>
        <dd>
          Your own {project.source.kind === 'github' ? 'repository' : project.source.kind === 'zip' ? 'ZIP file' : 'folder'} is not touched. Reports you downloaded stay where they are.
          {project.aiConsent ? ' What was sent to Anthropic before cannot be called back from here.' : ''}
        </dd>
      </dl>
      <ConfirmButton question={`Delete ${project.name} for good?`} confirm="Delete for good" busy={remove.isPending} onConfirm={() => remove.mutate()}>
        Delete this project
      </ConfirmButton>
      {remove.error ? <ErrorState title="The project could not be deleted" {...errorMessage(remove.error)} /> : null}
    </div>
  );
}
