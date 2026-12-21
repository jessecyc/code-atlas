/** Every version of the project that was read and kept. Older ones can be looked at and deleted. */
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import type { DeleteResponse, Revision } from '@codeatlas/shared';
import { ErrorState, List, Row } from '../../../components/ui';
import { api, deleteJson, errorMessage } from '../../../lib/api';
import { projectBase, targetUrl } from '../../../lib/nav';
import { count, whenText } from '../../../lib/words';
import { ConfirmButton } from '../ConfirmButton';

export function Versions({ projectId, versions }: { projectId: string; versions: Revision[] }) {
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => deleteJson<DeleteResponse>(api.revision(projectId, id)),
    onSuccess: (_answer, id) => {
      qc.removeQueries({ queryKey: ['rev', projectId, id] });
      void qc.invalidateQueries({ queryKey: ['project', projectId] });
    },
  });
  const newestFirst = [...versions].sort((a, b) => b.number - a.number);
  return (
    <>
      <List label="Versions">
        {newestFirst.map((v) => {
          const when = whenText(v.importedAt);
          return (
            <Row
              key={v.id}
              title={`Read ${when}`}
              note={`${count(v.fileCount, 'file')}${v.isActive ? '. This is the newest one.' : ''}`}
              to={targetUrl(projectId, { type: 'home' }, v.isActive ? null : v.id)}
              end={
                v.isActive ? undefined : (
                  <ConfirmButton icon label={`Delete the version read ${when}`} question="Delete this version?" confirm="Delete" keep="Keep" busy={remove.isPending} onConfirm={() => remove.mutate(v.id)}>
                    <Trash2 size={15} aria-hidden />
                  </ConfirmButton>
                )
              }
            />
          );
        })}
      </List>
      {versions.length > 1 ? (
        <p className="settings-after">
          <Link className="ui-link" to={`${projectBase(projectId)}/changes`}>
            See what changed between them
          </Link>
        </p>
      ) : null}
      {remove.error ? <ErrorState title="The version could not be deleted" {...errorMessage(remove.error)} /> : null}
    </>
  );
}
