/** What most people never need: another name, another version, one folder only, files to skip. */
import type { ReactNode } from 'react';
import { fieldProblems, suggestedName, type ProjectDraft } from './draft';

export function MoreOptions({ draft, onChange }: { draft: ProjectDraft; onChange: (patch: Partial<ProjectDraft>) => void }) {
  const { way } = draft;
  const problems = fieldProblems(draft);
  return (
    // a mistake must not be hidden
    <details className="add-more" open={Boolean(problems.version || problems.inside) || undefined}>
      <summary>More options</summary>
      <div className="add-fields">
        <Field label="Name" id="add-name">
          <input className="input" value={draft.name ?? suggestedName(draft)} onChange={(e) => onChange({ name: e.target.value })} maxLength={120} />
        </Field>
        {way === 'github' ? (
          <Field label="Version" id="add-version" hint="A branch, tag or commit. Empty means the main one." error={problems.version}>
            <input className="input mono" value={draft.version} onChange={(e) => onChange({ version: e.target.value })} spellCheck={false} autoComplete="off" maxLength={255} aria-invalid={Boolean(problems.version) || undefined} aria-describedby="add-version-hint" />
          </Field>
        ) : null}
        {way === 'github' || way === 'path' ? (
          <Field label="Only one folder inside it" id="add-inside" hint="For example packages/api. Empty means the whole project." error={problems.inside}>
            <input className="input mono" value={draft.inside} onChange={(e) => onChange({ inside: e.target.value })} spellCheck={false} autoComplete="off" maxLength={400} aria-invalid={Boolean(problems.inside) || undefined} aria-describedby="add-inside-hint" />
          </Field>
        ) : null}
        <Field label="Files to skip" id="add-skip" hint="One name per line, for example *.csv or old-version/. Downloaded libraries, build results and files that usually hold passwords are always left closed.">
          <textarea className="textarea mono" rows={3} value={draft.skip} onChange={(e) => onChange({ skip: e.target.value })} spellCheck={false} aria-describedby="add-skip-hint" />
        </Field>
      </div>
    </details>
  );
}

export function Field({ label, id, hint, error, children }: { label: string; id: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint || error ? (
        <span id={`${id}-hint`} className={error ? 'add-hint error' : 'add-hint'}>
          {error ?? hint}
        </span>
      ) : null}
    </label>
  );
}
