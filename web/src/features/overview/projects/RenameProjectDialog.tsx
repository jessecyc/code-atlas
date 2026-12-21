import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Project, ProjectPatchRequest } from '@codeatlas/shared';
import { Button, ErrorState } from '../../../components/ui';
import { api, errorMessage, patchJson } from '../../../lib/api';
import { Dialog } from '../../project/Dialog';

export function RenameProjectDialog({ project, open, onClose }: { project: Project; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Rename the project" description="Only the name in CodeAtlas changes. The folder keeps its own." size="sm">
      <RenameForm project={project} onDone={onClose} />
    </Dialog>
  );
}

function RenameForm({ project, onDone }: { project: Project; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(project.name);
  const typed = name.trim();
  const rename = useMutation({
    mutationFn: () => patchJson<Project>(api.project(project.id), { name: typed } satisfies ProjectPatchRequest),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['projects'] });
      void qc.invalidateQueries({ queryKey: ['project', project.id] });
      onDone();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (typed && typed !== project.name) rename.mutate();
    else if (typed) onDone();
  };
  return (
    <form className="pj-rename" onSubmit={submit}>
      <label className="field">
        <span>Name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} maxLength={120} autoFocus />
      </label>
      {rename.error ? <ErrorState title="The name could not be saved" {...errorMessage(rename.error)} /> : null}
      <div className="ui-actions">
        <Button type="submit" variant="primary" disabled={!typed} loading={rename.isPending}>
          Save
        </Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
