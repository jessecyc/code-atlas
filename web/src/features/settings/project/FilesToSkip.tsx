/** Files CodeAtlas should leave closed in this project, next time it reads it. */
import { useState } from 'react';
import type { Project } from '@codeatlas/shared';
import { Button, ErrorState } from '../../../components/ui';
import { errorMessage } from '../../../lib/api';
import { useUi } from '../../../state/ui';
import { useChangeProject } from './changeProject';

/** One pattern per line; empty lines and notes (# ...) are left out. */
export function patternsOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

export function FilesToSkip({ project }: { project: Project }) {
  const change = useChangeProject(project.id);
  const readAgain = useUi((s) => s.setProjectDialog);
  const [text, setText] = useState(project.ignorePatterns.join('\n'));
  const patterns = patternsOf(text);
  const changed = patterns.join('\n') !== project.ignorePatterns.join('\n');
  return (
    <form
      className="skip-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) change.mutate({ ignorePatterns: patterns });
      }}
    >
      <label htmlFor="files-to-skip">One name per line, for example *.csv or old-version/</label>
      <textarea id="files-to-skip" className="textarea mono" rows={4} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      {change.error ? <ErrorState title="It could not be saved" {...errorMessage(change.error)} /> : null}
      <div className="skip-form-end">
        <Button type="submit" loading={change.isPending} disabled={!changed}>
          Save
        </Button>
        {change.isSuccess && !changed ? (
          <span role="status">
            Saved. It takes effect when the project is read again.{' '}
            <button type="button" className="ui-link" onClick={() => readAgain('read-again')}>
              Read it again now
            </button>
          </span>
        ) : null}
      </div>
    </form>
  );
}
