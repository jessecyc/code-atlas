/**
 * Read again: where the files come from this time. One short form for every kind of source; the same place as before is
 * always one press away, and changing the version or the folder is there for those who need it.
 */
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Project } from '@codeatlas/shared';
import { Button, Skeleton } from '../../../components/ui';
import { useSettings } from '../../../lib/hooks';
import { Breakable } from '../../flow/Breakable';
import { applyServerLimits } from '../../project/folderAccess';
import { checkRef, normalizeSubdir } from '../../project/githubUrl';
import { useDemos } from '../../project/hooks';
import { buildRefreshBody } from '../../project/refreshRequest';
import { ZipPicker } from '../../project/sourceInputs';
import { ChosenFolder } from './ChosenFolder';
import type { NewSource } from './useReadAgain';

export interface SourceProps {
  project: Project;
  busy: boolean;
  onStart: (source: NewSource) => void;
  /** something was chosen or typed that closing the dialog would lose */
  onDirty: (dirty: boolean) => void;
}

export function SourceFields(props: SourceProps) {
  switch (props.project.source.kind) {
    case 'github':
      return <GitHubSource {...props} />;
    case 'local-path':
      return <LocalFolder {...props} />;
    case 'demo':
      return <Sample {...props} />;
    case 'zip':
      return <NewZip {...props} />;
    case 'folder':
      return <ChosenFolder {...props} />;
  }
}

/** The form itself: fields, then the one button at the right end. */
export function SourceForm({ children, ready, busy, onSubmit }: { children: ReactNode; ready: boolean; busy: boolean; onSubmit: () => void }) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready && !busy) onSubmit();
  };
  return (
    <form className="again-form" onSubmit={submit}>
      {children}
      <div className="again-end">
        <span>The version you see now is kept, and so are your notes, saved places and progress.</span>
        <Button type="submit" variant="primary" disabled={!ready} loading={busy}>
          {busy ? null : <RefreshCw size={14} aria-hidden />} Read again
        </Button>
      </div>
    </form>
  );
}

/** the place the files come from, then what CodeAtlas takes from there */
function From({ place, children }: { place: string; children?: ReactNode }) {
  return (
    <div className="again-from">
      <span className="again-hint">Read from</span>
      <span className="ui-place">
        <Breakable text={place} path />
      </span>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

function LocalFolder({ project, busy, onStart, onDirty }: SourceProps) {
  const stored = project.source.subdir ?? '';
  const [subdir, setSubdir] = useState(stored);
  const { body, error } = buildRefreshBody('local-path', { ref: '', useDefaultBranch: false, subdir, storedSubdir: stored });
  return (
    <SourceForm ready={!error} busy={busy} onSubmit={() => onStart({ kind: 'same-place', request: body })}>
      <From place={project.source.localPath ?? 'the same folder'}>{stored ? `Only the folder ${stored} inside it.` : null}</From>
      <details className="again-more">
        <summary>Read another part of this folder</summary>
        <PartField
          value={subdir}
          whole="the whole folder"
          onChange={(value) => {
            setSubdir(value);
            onDirty(value !== stored);
          }}
        />
      </details>
    </SourceForm>
  );
}

function GitHubSource({ project, busy, onStart, onDirty }: SourceProps) {
  const { source } = project;
  const stored = { ref: source.ref ?? '', subdir: source.subdir ?? '' };
  const [fields, setFields] = useState({ ref: stored.ref, useDefaultBranch: false, subdir: stored.subdir });
  const { body, error } = buildRefreshBody('github', { ...fields, storedSubdir: stored.subdir });
  const change = (patch: Partial<typeof fields>) => {
    const next = { ...fields, ...patch };
    setFields(next);
    onDirty(next.ref !== stored.ref || next.subdir !== stored.subdir || next.useDefaultBranch);
  };
  return (
    <SourceForm ready={!error} busy={busy} onSubmit={() => onStart({ kind: 'same-place', request: body })}>
      <From place={(source.url ?? 'GitHub').replace(/^https:\/\//, '')}>
        The newest state of {stored.ref ? `“${stored.ref}”` : 'the main branch'}
        {stored.subdir ? `, only the folder ${stored.subdir}` : ''}.
      </From>
      {source.private ? <p className="again-hint">This project is private. CodeAtlas uses the GitHub key you saved in Settings.</p> : null}
      <details className="again-more">
        <summary>Read another version or folder</summary>
        <Field
          label="Branch, tag or commit"
          value={fields.useDefaultBranch ? '' : fields.ref}
          placeholder="the main branch"
          disabled={fields.useDefaultBranch}
          error={fields.useDefaultBranch ? null : checkRef(fields.ref)}
          hint="From now on the project follows what you write here."
          onChange={(ref) => change({ ref })}
        />
        {stored.ref ? (
          <label className="choice">
            <input type="checkbox" checked={fields.useDefaultBranch} onChange={(e) => change({ useDefaultBranch: e.target.checked })} />
            <span>Follow the main branch, whatever its name is</span>
          </label>
        ) : null}
        <PartField value={fields.subdir} whole="the whole project" onChange={(subdir) => change({ subdir })} />
      </details>
    </SourceForm>
  );
}

function PartField({ value, whole, onChange }: { value: string; whole: string; onChange: (value: string) => void }) {
  return (
    <Field
      label="Only this folder inside it"
      value={value}
      placeholder={whole}
      error={normalizeSubdir(value).error}
      hint={`For example packages/api. Empty means ${whole}. CodeAtlas changes to it once the reading is done.`}
      onChange={onChange}
    />
  );
}

interface FieldProps {
  label: string;
  value: string;
  placeholder: string;
  hint: string;
  error: string | null;
  disabled?: boolean;
  onChange: (value: string) => void;
}

function Field({ label, value, placeholder, hint, error, disabled, onChange }: FieldProps) {
  const id = useId();
  return (
    <div className="again-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        maxLength={400}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={`${id}-hint`}
        onChange={(e) => onChange(e.target.value)}
      />
      <span id={`${id}-hint`} className={error ? 'again-hint error' : 'again-hint'}>
        {error ?? hint}
      </span>
    </div>
  );
}

/** The samples come in several versions, made to show what a change does. */
function Sample({ project, busy, onStart }: SourceProps) {
  const demos = useDemos();
  const id = useId();
  const [chosen, setChosen] = useState<string | null>(null);
  if (demos.isPending) return <Skeleton lines={3} label="Loading the versions" />;
  const versions = demos.data?.find((d) => d.id === project.source.demoId)?.versions ?? [];
  // another version than the one on screen: that is what there is to see
  const version = chosen ?? versions.find((v) => v.ref !== project.source.ref)?.ref ?? project.source.ref;
  return (
    <SourceForm ready busy={busy} onSubmit={() => onStart({ kind: 'same-place', request: version ? { ref: version } : {} })}>
      <p>This is a sample that comes with CodeAtlas. Choose its other version to see what is different.</p>
      {versions.length ? (
        <div className="again-field">
          <label htmlFor={id}>Version</label>
          <select id={id} className="select" value={version} onChange={(e) => setChosen(e.target.value)}>
            {versions.map((v) => (
              <option key={v.ref} value={v.ref}>
                {v.label}
                {v.ref === project.source.ref ? ' (the one you see now)' : ''}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </SourceForm>
  );
}

function NewZip({ busy, onStart, onDirty }: SourceProps) {
  const [archive, setArchive] = useState<File | null>(null);
  return (
    <SourceForm ready={archive !== null} busy={busy} onSubmit={() => archive && onStart({ kind: 'zip', archive })}>
      <p>This project came from a ZIP file. Give CodeAtlas the new one.</p>
      <ZipPicker
        file={archive}
        onChange={(file) => {
          setArchive(file);
          onDirty(file !== null);
        }}
      />
    </SourceForm>
  );
}

/** folders and files are measured with the limits of this server */
export function useServerLimits(): void {
  const { data } = useSettings();
  useEffect(() => {
    applyServerLimits(data?.limits);
  }, [data?.limits]);
}
