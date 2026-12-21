/** The name of a project. It is only used in CodeAtlas; nothing in the project changes. */
import { useEffect, useState } from 'react';
import type { Project } from '@codeatlas/shared';
import { Button, ErrorState } from '../../../components/ui';
import { errorMessage } from '../../../lib/api';
import { useChangeProject } from './changeProject';

export function ProjectName({ project }: { project: Project }) {
  const change = useChangeProject(project.id);
  const [name, setName] = useState(project.name);
  useEffect(() => setName(project.name), [project.name]);
  const next = name.trim();
  return (
    <>
      <form
        className="setting-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (next && next !== project.name) change.mutate({ name: next });
        }}
      >
        <input className="input" aria-label="Name of the project" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        <Button type="submit" loading={change.isPending} disabled={!next || next === project.name}>
          Save
        </Button>
      </form>
      {change.error ? <ErrorState title="The name could not be saved" {...errorMessage(change.error)} /> : null}
    </>
  );
}
