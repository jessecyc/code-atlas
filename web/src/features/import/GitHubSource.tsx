/** A link to a project on GitHub, in words what it stands for, and the reader's own repositories when a key is set up. */
import { GitHubAccess } from '../project/GitHubRepoPicker';
import type { GitHubImportPlan } from '../project/githubUrl';
import { fieldProblems, gitHubPlan, type ProjectDraft } from './draft';
import { Field } from './MoreOptions';

export function GitHubSource({ draft, onChange }: { draft: ProjectDraft; onChange: (patch: Partial<ProjectDraft>) => void }) {
  const plan = gitHubPlan(draft);
  return (
    <div className="add-github">
      <Field label="Link to the project on GitHub" id="add-link" hint="Copy it from the address line of your browser. A link to a folder or a version works too." error={fieldProblems(draft).link}>
        <input
          className="input"
          value={draft.link}
          onChange={(e) => onChange({ link: e.target.value })}
          placeholder="https://github.com/owner/project"
          spellCheck={false}
          autoComplete="off"
          inputMode="url"
          maxLength={2048}
          aria-invalid={Boolean(fieldProblems(draft).link) || undefined}
          aria-describedby="add-link-hint"
        />
      </Field>
      {plan ? <Plan plan={plan} /> : null}
      <GitHubAccess onSelect={(repo) => onChange({ link: repo.url, version: '', inside: '' })} />
    </div>
  );
}

/** Nothing is split by guessing: while only GitHub can tell the version from the folder, both are shown as in the link. */
function whichPart({ unsplit, versionNote, version, folderNote, folder }: GitHubImportPlan): string {
  const inside = folderNote === 'entered' ? `, only the folder ${folder}` : '';
  if (unsplit) return inside || `, only ${unsplit}`;
  return `${versionNote === 'default' ? '' : `, version ${version}`}${folderNote === 'whole' ? '' : `, only the folder ${folder}`}`;
}

function Plan({ plan }: { plan: GitHubImportPlan }) {
  return (
    <div className="add-plan" role="status">
      <p>
        This reads <strong>{plan.repository}</strong>
        {whichPart(plan)}.
      </p>
      {plan.notes.map((note) => (
        <p key={note} className="add-hint">
          {note}
        </p>
      ))}
    </div>
  );
}
