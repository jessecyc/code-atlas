/**
 * Refresh / re-import (FR-17): creates a NEW revision; the previous analysis stays available
 * as an older snapshot. The form depends on the project source kind:
 *  - folder: re-read the folder this browser remembers (granted access, one click) or choose it again;
 *  - zip: upload the updated archive;
 *  - github: shows the stored version + sub-folder; the version can be changed or switched back to "follow the
 *    repository's default branch", and the sub-folder can be changed or cleared (whole repository);
 *  - demo: pick another bundled version; local-path: re-read from disk on the server (sub-folder can change).
 * The new version / sub-folder become the project's source once the refreshed analysis succeeds.
 * Folder limits follow the server's limits (GET /api/settings -> limits).
 */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FolderSync, Lock, RefreshCw, Square } from 'lucide-react';
import type { ImportResponse, Project, RefreshRequest } from '@codeatlas/shared';
import { api, errorMessage, postJson, upload } from '../../lib/api';
import { Button, Callout, ErrorState } from '../../components/ui';
import { Dialog } from './Dialog';
import { FolderSourceInput, FolderSummary, ZipPicker, buildSourceForm, folderSelectionProblem, walkedToSelection, type FolderSelection } from './sourceInputs';
import {
  applyServerLimits,
  ensureReadPermission,
  forgetFolder,
  isAbortError,
  recallFolder,
  rememberFolder,
  toFolderAccessError,
  walkFolder,
  type RememberedFolder,
  type WalkProgress,
} from './folderAccess';
import { checkRef, normalizeSubdir } from './githubUrl';
import { formatBytes, formatRelative } from './format';
import { toast } from './toast';
import { useDemos } from './hooks';
import { useSettings } from '../../lib/hooks';
import { buildRefreshBody } from './refreshRequest';

export function RefreshDialog({ open, onClose, project }: { open: boolean; onClose: () => void; project: Project }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Refresh this project"
      icon={<RefreshCw size={18} />}
      description="A refresh imports the source again and creates a new revision. The current analysis is kept as an older snapshot, and Changes shows what differs."
    >
      <RefreshForm project={project} onDone={onClose} />
    </Dialog>
  );
}

function RefreshForm({ project, onDone }: { project: Project; onDone: () => void }) {
  const qc = useQueryClient();
  const kind = project.source.kind;
  const storedRef = project.source.ref ?? '';
  // demos default to another version (see selectedVersion); GitHub defaults to the current ref
  const [ref, setRef] = useState(kind === 'demo' ? '' : storedRef);
  /** github: ignore the stored ref and follow the repository's current default branch */
  const [useDefaultBranch, setUseDefaultBranch] = useState(false);
  const storedSubdir = project.source.subdir ?? '';
  const [subdir, setSubdir] = useState(storedSubdir);
  const settings = useSettings();
  // walks and uploads use this server's limits (defaults until the settings arrive)
  useEffect(() => {
    applyServerLimits(settings.data?.limits);
  }, [settings.data?.limits]);
  const [archive, setArchive] = useState<File | null>(null);
  const [folder, setFolder] = useState<FolderSelection | null>(null);
  /** where the folder selection came from: re-reading the remembered folder, or the picker/upload below */
  const [folderOrigin, setFolderOrigin] = useState<'reread' | 'picker'>('picker');
  const [uploaded, setUploaded] = useState<{ loaded: number; total: number } | null>(null);

  // ---- remembered folder (granted access, this browser only)
  const [stored, setStored] = useState<RememberedFolder | null>(null);
  const [storedChecked, setStoredChecked] = useState(kind !== 'folder');
  const [phase, setPhase] = useState<'idle' | 'permission' | 'reading'>('idle');
  const [progress, setProgress] = useState<WalkProgress | null>(null);
  const [notice, setNotice] = useState('');
  const [rereadError, setRereadError] = useState<{ message: string; recovery?: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (kind !== 'folder') return;
    let live = true;
    void recallFolder(project.id).then((r) => {
      if (!live) return;
      setStored(r);
      setStoredChecked(true);
    });
    return () => {
      live = false;
      abortRef.current?.abort();
    };
  }, [kind, project.id]);

  const demos = useDemos(kind === 'demo');
  const demo = demos.data?.find((d) => d.id === project.source.demoId);
  const versions = demo?.versions ?? [];
  // default to a version other than the current one: refreshing a demo usually means "show me the change"
  const selectedVersion =
    ref && versions.some((v) => v.ref === ref) ? ref : (versions.find((v) => v.ref !== project.source.ref)?.ref ?? versions[0]?.ref ?? '');
  const refError = kind === 'github' && !useDefaultBranch ? checkRef(ref) : null;
  const subdirCheck = kind === 'github' || kind === 'local-path' ? normalizeSubdir(subdir) : { value: '', error: null };
  const subdirValue = subdirCheck.error === null ? subdirCheck.value : null;
  const subdirChanged = subdirValue !== null && subdirValue !== storedSubdir;
  const wholeLabel = kind === 'github' ? 'whole repository' : 'whole folder';

  const refresh = useMutation({
    mutationFn: async (sel?: FolderSelection | null) => {
      if (kind === 'zip' || kind === 'folder') {
        const f = sel ?? folder;
        setUploaded({ loaded: 0, total: kind === 'zip' ? (archive?.size ?? 0) : (f?.bytes ?? 0) });
        const form = buildSourceForm(kind, { archive, folder: f });
        return upload<ImportResponse>(api.refresh(project.id), form, (loaded, total) => setUploaded({ loaded, total }));
      }
      let body: RefreshRequest = {};
      if (kind === 'github' || kind === 'local-path') {
        const built = buildRefreshBody(kind, { ref, useDefaultBranch, subdir, storedSubdir });
        if (built.error) throw new Error(built.error);
        body = built.body;
      } else {
        const r = kind === 'demo' && versions.length ? selectedVersion : ref.trim();
        if (kind === 'demo' && r) body.ref = r;
      }
      return postJson<ImportResponse>(api.refresh(project.id), body);
    },
    onSuccess: async (_r, sel) => {
      const f = sel ?? folder;
      if (kind === 'folder' && f?.via === 'granted' && f.handle) {
        const ok = await rememberFolder(project.id, f.handle);
        if (!ok) toast('This browser could not remember the folder; next time choose it again.', { tone: 'info' });
      }
      void qc.invalidateQueries({ queryKey: ['project', project.id] });
      void qc.invalidateQueries({ queryKey: ['projects'] });
      toast('Refresh started. Progress is shown in the project header.', { tone: 'info' });
      onDone();
    },
    onSettled: () => setUploaded(null),
  });

  /** One click: confirm read permission (the browser may ask), read the remembered folder, upload it. */
  const reread = async () => {
    if (!stored) return;
    setRereadError(null);
    setNotice('');
    setPhase('permission');
    const perm = await ensureReadPermission(stored.handle, true);
    if (perm !== 'granted') {
      setPhase('idle');
      setRereadError({
        message: `Read access to “${stored.name}” was not granted.`,
        recovery: 'Click Re-read again and allow access when the browser asks, or choose the folder again below.',
      });
      return;
    }
    const ac = new AbortController();
    abortRef.current = ac;
    setPhase('reading');
    setProgress({ files: 0, bytes: 0, folders: 0 });
    try {
      const walked = await walkFolder(stored.handle, { signal: ac.signal, onProgress: setProgress });
      const sel = walkedToSelection(walked, stored.handle);
      setFolder(sel);
      setFolderOrigin('reread');
      const problem = folderSelectionProblem(sel);
      if (!problem) {
        setNotice(`Read “${sel.rootName}”: ${sel.files.length.toLocaleString()} files, ${formatBytes(sel.bytes)}. Uploading…`);
        refresh.mutate(sel);
      } else setNotice(problem);
    } catch (e) {
      if (isAbortError(e)) setNotice('Stopped reading the folder.');
      else setRereadError(toFolderAccessError(e, stored.name));
    } finally {
      abortRef.current = null;
      setPhase('idle');
      setProgress(null);
    }
  };

  const forget = async () => {
    await forgetFolder(project.id);
    setStored(null);
    if (folderOrigin === 'reread') setFolder(null);
    setNotice('This browser no longer remembers the folder for this project.');
  };

  const folderProblem = kind === 'folder' ? folderSelectionProblem(folder) : null;
  const canSubmit =
    kind === 'zip'
      ? Boolean(archive)
      : kind === 'folder'
        ? !folderProblem && phase === 'idle'
        : kind === 'github'
          ? !refError && !subdirCheck.error
          : kind === 'local-path'
            ? !subdirCheck.error
            : true;
  const busy = refresh.isPending || phase !== 'idle';

  return (
    <form
      className="col"
      style={{ gap: 'var(--s-4)' }}
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit && !busy) refresh.mutate(null);
      }}
    >
      {kind === 'github' ? (
        <>
          <dl className="review-list small">
            <dt>Repository</dt>
            <dd>
              <span className="mono">{(project.source.url ?? '').replace(/^https:\/\//, '') || 'GitHub repository'}</span>{' '}
              {project.source.private ? (
                <span className="badge warn">
                  <Lock size={10} aria-hidden /> private
                </span>
              ) : null}
            </dd>
            <dt>Current version</dt>
            <dd>{storedRef ? <span className="mono">{storedRef}</span> : 'Default branch'}</dd>
            <dt>Folder</dt>
            <dd>{project.source.subdir ? <span className="mono">{project.source.subdir}</span> : 'Whole repository'}</dd>
          </dl>
          <label className="field">
            Branch, tag or commit
            <input
              className="input mono"
              value={useDefaultBranch ? '' : ref}
              onChange={(e) => setRef(e.target.value)}
              placeholder={useDefaultBranch ? 'default branch' : storedRef || 'default branch'}
              spellCheck={false}
              autoComplete="off"
              maxLength={255}
              disabled={useDefaultBranch}
              aria-invalid={Boolean(refError) || undefined}
              aria-describedby="refresh-ref-hint"
            />
            <span id="refresh-ref-hint" className={`xs ${refError ? 'error-text' : 'subtle'}`}>
              {useDefaultBranch
                ? 'The repository’s current default branch is looked up on GitHub and used from now on (each refresh re-resolves it to its latest commit).'
                : (refError ??
                  (ref.trim()
                    ? ref.trim() === storedRef
                      ? 'Refreshes the same version. A branch is re-resolved to its latest commit; the snapshot is pinned to that exact commit.'
                      : `Switches the analysis to “${ref.trim()}”. The snapshot is pinned to the exact commit it resolves to.`
                    : storedRef
                      ? `Leaving this empty keeps the current version (${storedRef}).`
                      : 'Empty uses the repository’s default branch, re-resolved to its latest commit.'))}
            </span>
          </label>
          {storedRef ? (
            <label className="choice">
              <input type="checkbox" checked={useDefaultBranch} onChange={(e) => setUseDefaultBranch(e.target.checked)} />
              <span>
                <span className="choice-title">Use the repository’s default branch</span>
                <span className="xs muted block">Stop following “{storedRef}” and analyze whatever branch is the default on GitHub now.</span>
              </span>
            </label>
          ) : null}
          <SubfolderField
            value={subdir}
            onChange={setSubdir}
            stored={storedSubdir}
            error={subdirCheck.error}
            changed={subdirChanged}
            normalized={subdirValue}
            wholeLabel={wholeLabel}
            note="Small folders are downloaded on their own; a large folder comes from the repository archive."
          />
          {project.source.private ? (
            <p className="xs subtle" style={{ margin: 0 }}>
              Private repository: the refresh uses the read-only token from Settings → GitHub access. If it was removed or expired, add a new one first.
            </p>
          ) : null}
        </>
      ) : null}

      {kind === 'demo' ? (
        versions.length ? (
          <label className="field">
            Demo version
            <select className="select" value={selectedVersion} onChange={(e) => setRef(e.target.value)}>
              {versions.map((v) => (
                <option key={v.ref} value={v.ref}>
                  {v.label} ({v.ref}){v.ref === project.source.ref ? ' — current' : ''}
                </option>
              ))}
            </select>
            <span className="xs subtle">Pick another version of the demo to see how CodeAtlas explains a change between revisions.</span>
          </label>
        ) : (
          <label className="field">
            Demo version
            <input className="input" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. v2" spellCheck={false} />
            <span className="xs subtle">{demos.isLoading ? 'Loading available versions…' : 'Enter a version ref offered by this demo (for example v2).'}</span>
          </label>
        )
      ) : null}

      {kind === 'zip' ? <ZipPicker file={archive} onChange={setArchive} label="Updated ZIP archive" /> : null}

      {kind === 'folder' ? (
        <div className="col" style={{ gap: 'var(--s-3)' }}>
          {!storedChecked ? (
            <p className="small muted" style={{ margin: 0 }} role="status">
              Checking whether this browser remembers the folder…
            </p>
          ) : stored ? (
            <section className="card card-pad refresh-folder" aria-label="Remembered folder">
              <div className="row wrap" style={{ gap: 8 }}>
                <FolderSync size={18} aria-hidden className="subtle" />
                <div className="grow">
                  <strong>“{stored.name}”</strong>{' '}
                  <span className="xs subtle">remembered in this browser {formatRelative(stored.savedAt)}</span>
                </div>
              </div>
              <p className="xs muted" style={{ margin: '6px 0 8px' }}>
                CodeAtlas reads the folder again, read-only, and uploads it to the server on this computer. If the browser asks, allow read access. Dependency,
                version-control and cache folders are skipped.
              </p>
              <div className="row wrap" style={{ gap: 8 }}>
                <Button variant="primary" onClick={() => void reread()} loading={phase === 'permission' || (refresh.isPending && folderOrigin === 'reread')} disabled={busy}>
                  <RefreshCw size={14} aria-hidden /> Re-read “{stored.name}”
                </Button>
                {phase === 'reading' ? (
                  <Button size="sm" variant="ghost" onClick={() => abortRef.current?.abort()}>
                    <Square size={12} aria-hidden /> Stop reading
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => void forget()} disabled={busy}>
                  Forget this folder
                </Button>
              </div>
            </section>
          ) : (
            <Callout tone="info">
              {project.source.grantedFolder
                ? 'This project’s folder was shared from another browser, or this browser no longer remembers it. Choose the folder again; CodeAtlas will remember it here for next time.'
                : 'Choose the updated project folder.'}
            </Callout>
          )}
          <div role="status" aria-live="polite" className="xs muted">
            {phase === 'permission'
              ? 'Checking read access… the browser may ask you to allow it.'
              : phase === 'reading' && progress
                ? `Reading the folder… ${progress.files.toLocaleString()} files (${formatBytes(progress.bytes)}) so far.`
                : notice}
          </div>
          {rereadError ? <ErrorState title="Could not re-read the folder" message={rereadError.message} recovery={rereadError.recovery} /> : null}
          {folder && folderOrigin === 'reread' ? <FolderSummary selection={folder} onChange={setFolder} /> : null}
          {stored && !rereadError ? (
            <details className="small">
              <summary>Choose a different folder</summary>
              <div style={{ marginTop: 8 }}>
                <FolderSourceInput
                  selection={folderOrigin === 'picker' ? folder : null}
                  onChange={(s) => {
                    setFolderOrigin('picker');
                    setFolder(s);
                  }}
                  purpose="refresh"
                  startIn={stored.handle}
                />
              </div>
            </details>
          ) : storedChecked ? (
            <FolderSourceInput
              selection={folderOrigin === 'picker' ? folder : null}
              onChange={(s) => {
                setFolderOrigin('picker');
                setFolder(s);
              }}
              purpose="refresh"
              startIn={stored?.handle ?? null}
            />
          ) : null}
        </div>
      ) : null}

      {kind === 'local-path' ? (
        <>
          <Callout tone="info">
            CodeAtlas will re-read <span className="mono">{project.source.localPath}</span> from disk (read-only) and create a new revision if anything changed.
          </Callout>
          <SubfolderField
            value={subdir}
            onChange={setSubdir}
            stored={storedSubdir}
            error={subdirCheck.error}
            changed={subdirChanged}
            normalized={subdirValue}
            wholeLabel={wholeLabel}
            note="The folder must exist inside the selected folder; links are never followed."
          />
        </>
      ) : null}

      <Callout>
        Your notes, bookmarks and general concept progress are kept. Project-specific understanding linked to changed parts will be flagged for review.
      </Callout>

      {uploaded && refresh.isPending ? (
        <div className="col" style={{ gap: 4 }} role="status">
          <div className="small muted">
            Uploading {formatBytes(uploaded.loaded)} of {formatBytes(uploaded.total)}…
          </div>
          <div className="meter wide" role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={uploaded.total || 1} aria-valuenow={uploaded.loaded}>
            <span style={{ width: `${uploaded.total ? Math.min(100, (uploaded.loaded / uploaded.total) * 100) : 0}%` }} />
          </div>
        </div>
      ) : null}
      {refresh.error ? <ErrorState title="Refresh could not start" {...errorMessage(refresh.error)} /> : null}

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!canSubmit || busy} loading={refresh.isPending && folderOrigin !== 'reread'}>
          <RefreshCw size={14} aria-hidden /> Start refresh
        </Button>
      </div>
    </form>
  );
}

/** Sub-folder of a GitHub or local-folder project: change it, or clear it to analyze everything again. */
function SubfolderField(props: {
  value: string;
  onChange: (v: string) => void;
  stored: string;
  error: string | null;
  changed: boolean;
  normalized: string | null;
  wholeLabel: string;
  note: string;
}) {
  const { value, onChange, stored, error, changed, normalized, wholeLabel, note } = props;
  const hint = error
    ? error
    : changed
      ? normalized
        ? `Switches the analysis to the folder “${normalized}”.`
        : `Analyzes the ${wholeLabel} again instead of “${stored}”.`
      : stored
        ? `Keeps analyzing “${stored}”. Enter another folder, or clear the field for the ${wholeLabel}.`
        : `Empty analyzes the ${wholeLabel}. Enter a folder (for example packages/api) to analyze only that part.`;
  return (
    <div className="col" style={{ gap: 4 }}>
      <label className="field">
        Sub-folder
        <input
          className="input mono"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={wholeLabel}
          spellCheck={false}
          autoComplete="off"
          maxLength={500}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby="refresh-subdir-hint"
        />
        <span id="refresh-subdir-hint" className={`xs ${error ? 'error-text' : 'subtle'}`}>
          {hint}
        </span>
      </label>
      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        {value ? (
          <Button size="sm" variant="ghost" onClick={() => onChange('')}>
            Use the {wholeLabel}
          </Button>
        ) : null}
        {stored && value !== stored ? (
          <Button size="sm" variant="ghost" onClick={() => onChange(stored)}>
            Keep “{stored}”
          </Button>
        ) : null}
        <span className="xs subtle">{note} The project switches to the new folder once the refreshed analysis succeeds.</span>
      </div>
    </div>
  );
}
