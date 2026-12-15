/**
 * File pickers for ZIP and folder sources (import + refresh) and multipart form building.
 *
 * Folders can be provided two ways:
 *  - granted folder access (File System Access API, Chromium browsers): the browser asks for read
 *    permission, CodeAtlas walks the folder itself (folderAccess.ts) and can re-read it on refresh;
 *  - the classic one-time folder upload (<input webkitdirectory>) for Firefox / Safari.
 * Both skip dependency / VCS / cache folders client-side, apply the same limits and say so.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { FileArchive, FolderOpen, FolderSearch, ShieldCheck, Square } from 'lucide-react';
import { Button, Callout } from '../../components/ui';
import { formatBytes } from './format';
import {
  FOLDER_LIMITS,
  SKIPPED_DIR_NAMES,
  limitFileList,
  pickFolder,
  supportsFolderAccess,
  toFolderAccessError,
  walkFolder,
  isAbortError,
  type DirHandleLike,
  type FolderAccessError,
  type Truncation,
  type WalkProgress,
  type WalkedFolder,
  describeFolderLimits,
} from './folderAccess';
import './project.css';

/** Folder names skipped before upload (never needed for analysis and often huge). */
export const CLIENT_SKIPPED_DIRS: readonly string[] = SKIPPED_DIR_NAMES;

/** Short human list of the skipped folder names, for hints. */
export const SKIPPED_DIRS_SHORT = 'node_modules, .git, .venv, venv, __pycache__ and tool caches';

export interface FolderSelection {
  files: File[];
  /** relative path of each file (same order), starting with the folder name: "my-app/src/index.ts" */
  paths: string[];
  rootName: string;
  bytes: number;
  /** classic upload: files inside skipped folders (their size is known because the browser listed them) */
  skippedFiles: number;
  skippedBytes: number;
  /** folders that were not uploaded (relative to the chosen folder) */
  skippedDirs: string[];
  /** files above the per-file limit */
  largeFiles: { path: string; size: number }[];
  /** files or folders that could not be read (granted folders only) */
  unreadable: string[];
  truncated: Truncation | null;
  /** the user accepted a partial (truncated) folder */
  partialAccepted: boolean;
  /** granted: read through the File System Access API; upload: classic one-time folder upload */
  via: 'granted' | 'upload';
  /** granted folders: the directory handle to remember for refresh */
  handle?: DirHandleLike;
}

export function relPath(f: File): string {
  return (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
}

/** Classic folder upload: apply the skip list and limits to the browser's file list. */
export function filterFolderFiles(list: FileList | File[]): FolderSelection {
  const items = Array.from(list).map((f) => ({ item: f, path: relPath(f), size: f.size }));
  const limited = limitFileList(items);
  const first = limited.kept[0]?.path ?? items[0]?.path ?? '';
  const segs = first.split('/');
  return {
    files: limited.kept.map((k) => k.item),
    paths: limited.kept.map((k) => k.path),
    rootName: segs.length > 1 ? segs[0] : '',
    bytes: limited.bytes,
    skippedFiles: limited.skippedFiles,
    skippedBytes: limited.skippedBytes,
    skippedDirs: limited.skippedDirs,
    largeFiles: limited.largeFiles,
    unreadable: [],
    truncated: limited.truncated,
    partialAccepted: false,
    via: 'upload',
  };
}

/** A walked granted folder as a selection. */
export function walkedToSelection(w: WalkedFolder, handle: DirHandleLike): FolderSelection {
  return {
    files: w.files,
    paths: w.paths,
    rootName: w.rootName,
    bytes: w.bytes,
    skippedFiles: 0,
    skippedBytes: 0,
    skippedDirs: w.skippedDirs,
    largeFiles: w.largeFiles,
    unreadable: w.unreadable,
    truncated: w.truncated,
    partialAccepted: false,
    via: 'granted',
    handle,
  };
}

/** Why a folder selection cannot be submitted yet (null = ready). */
export function folderSelectionProblem(sel: FolderSelection | null): string | null {
  if (!sel) return 'Choose a folder.';
  if (!sel.files.length) return 'The folder has no files to analyze (after skipping dependency, version-control and cache folders).';
  if (sel.truncated && !sel.partialAccepted) return 'The folder is larger than the upload limit. Confirm that a partial analysis is OK, or choose a smaller folder.';
  return null;
}

export function ZipPicker({ file, onChange, label = 'ZIP archive' }: { file: File | null; onChange: (f: File | null) => void; label?: string }) {
  const id = useId();
  return (
    <div className="file-drop">
      <FileArchive size={22} aria-hidden className="subtle" />
      <div className="grow">
        <label htmlFor={id} className="file-drop-label">
          {label}
        </label>
        <input
          id={id}
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          className="file-input"
          onChange={(e) => onChange(e.target.files?.[0] ?? null)}
        />
        {file ? (
          <div className="small" style={{ marginTop: 4 }}>
            Selected <strong>{file.name}</strong> · {formatBytes(file.size)}
            {!/\.zip$/i.test(file.name) ? <span className="badge warn" style={{ marginLeft: 6 }}>Not a .zip file</span> : null}
          </div>
        ) : (
          <div className="xs subtle" style={{ marginTop: 4 }}>
            The archive is extracted on this computer with size, entry-count and path-safety checks. Nothing inside it is executed.
          </div>
        )}
      </div>
    </div>
  );
}

function uniqueNames(paths: string[]): string[] {
  return [...new Set(paths.map((p) => p.split('/').pop() ?? p))];
}

/** computed on use: FOLDER_LIMITS is updated in place once the server's limits arrive (applyServerLimits) */
const currentLimitText = () => describeFolderLimits(FOLDER_LIMITS, formatBytes);

/** What will be uploaded, what was skipped and why; asks for confirmation when the folder was cut at a limit. */
export function FolderSummary({ selection, onChange }: { selection: FolderSelection; onChange: (s: FolderSelection) => void }) {
  const s = selection;
  const names = uniqueNames(s.skippedDirs);
  return (
    <div className="folder-summary small">
      <div>
        <strong>{s.rootName || 'Folder'}</strong>: {s.files.length.toLocaleString()} file{s.files.length === 1 ? '' : 's'} · {formatBytes(s.bytes)}{' '}
        {s.via === 'granted' ? (
          <span className="badge ok">
            <ShieldCheck size={11} aria-hidden /> read access granted
          </span>
        ) : (
          <span className="badge">one-time upload</span>
        )}
      </div>
      {s.skippedDirs.length ? (
        <div className="xs muted">
          Not {s.via === 'granted' ? 'read' : 'uploaded'}: {s.skippedDirs.length.toLocaleString()} folder{s.skippedDirs.length === 1 ? '' : 's'} ({names.slice(0, 6).join(', ')}
          {names.length > 6 ? ', …' : ''})
          {s.skippedFiles ? ` with ${s.skippedFiles.toLocaleString()} files (${formatBytes(s.skippedBytes)})` : ''} — dependencies, version control and caches are not
          needed for the analysis.
        </div>
      ) : null}
      {s.largeFiles.length ? (
        <details className="xs muted">
          <summary>
            {s.largeFiles.length.toLocaleString()} file{s.largeFiles.length === 1 ? '' : 's'} larger than {formatBytes(FOLDER_LIMITS.maxFileBytes)} not included
          </summary>
          <ul className="tight-list mono">
            {s.largeFiles.slice(0, 20).map((f) => (
              <li key={f.path}>
                {f.path} · {formatBytes(f.size)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {s.unreadable.length ? (
        <details className="xs muted">
          <summary>
            {s.unreadable.length.toLocaleString()} item{s.unreadable.length === 1 ? '' : 's'} could not be read (locked or removed while reading)
          </summary>
          <ul className="tight-list mono">
            {s.unreadable.slice(0, 20).map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {s.truncated ? (
        <Callout tone="warn" title="Only part of this folder fits">
          The folder is larger than the upload limit ({currentLimitText()}). The first {s.files.length.toLocaleString()} files (top-level files first) are included and the rest is
          left out, so the analysis will be partial — the Coverage page will not know about the files left out here. For a complete analysis, choose a smaller
          sub-folder or move large data files out of the folder.
          <label className="choice" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={s.partialAccepted} onChange={(e) => onChange({ ...s, partialAccepted: e.target.checked })} />
            <span className="choice-title">Analyze the partial folder anyway</span>
          </label>
        </Callout>
      ) : null}
    </div>
  );
}

/** Classic one-time folder upload (works in every browser). */
export function FolderPicker({ selection, onChange, label = 'Project folder' }: { selection: FolderSelection | null; onChange: (s: FolderSelection | null) => void; label?: string }) {
  const id = useId();
  const hintId = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // webkitdirectory is not in React's typed attributes; set it directly
    ref.current?.setAttribute('webkitdirectory', '');
    ref.current?.setAttribute('directory', '');
  }, []);
  const upload = selection?.via === 'upload' ? selection : null;
  return (
    <div className="file-drop">
      <FolderOpen size={22} aria-hidden className="subtle" />
      <div className="grow">
        <label htmlFor={id} className="file-drop-label">
          {label}
        </label>
        <input
          ref={ref}
          id={id}
          type="file"
          multiple
          className="file-input"
          aria-describedby={hintId}
          onChange={(e) => onChange(e.target.files && e.target.files.length ? filterFolderFiles(e.target.files) : null)}
        />
        <div id={hintId} className="xs subtle" style={{ marginTop: 4 }}>
          Files inside {SKIPPED_DIRS_SHORT} are skipped before upload; up to {currentLimitText()} are sent. Your browser may ask you to confirm the upload. Files go only to
          CodeAtlas on this computer.
        </div>
        {upload ? (
          <div style={{ marginTop: 6 }}>
            <FolderSummary selection={upload} onChange={onChange} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Pick a folder with granted read access and read it. Shows live progress (announced politely),
 * can be cancelled, and reports errors with recovery text.
 */
export function GrantedFolderPicker({
  selection,
  onChange,
  startIn,
  buttonLabel = 'Choose a folder…',
}: {
  selection: FolderSelection | null;
  onChange: (s: FolderSelection | null) => void;
  startIn?: DirHandleLike | null;
  buttonLabel?: string;
}) {
  const [phase, setPhase] = useState<'idle' | 'picking' | 'reading'>('idle');
  const [progress, setProgress] = useState<WalkProgress | null>(null);
  const [error, setError] = useState<FolderAccessError | null>(null);
  const [notice, setNotice] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const choose = async () => {
    setError(null);
    setNotice('');
    setPhase('picking');
    let handle: DirHandleLike | null = null;
    try {
      handle = await pickFolder(startIn ?? null);
    } catch (e) {
      setError(toFolderAccessError(e));
      setPhase('idle');
      return;
    }
    if (!handle) {
      setPhase('idle');
      setNotice('No folder was chosen.');
      return;
    }
    const ac = new AbortController();
    abortRef.current = ac;
    setPhase('reading');
    setProgress({ files: 0, bytes: 0, folders: 0 });
    try {
      const walked = await walkFolder(handle, { signal: ac.signal, onProgress: setProgress });
      const sel = walkedToSelection(walked, handle);
      onChange(sel);
      setNotice(`Read “${sel.rootName}”: ${sel.files.length.toLocaleString()} files, ${formatBytes(sel.bytes)}.`);
    } catch (e) {
      if (isAbortError(e)) setNotice('Reading the folder was cancelled.');
      else setError(toFolderAccessError(e, handle.name));
    } finally {
      abortRef.current = null;
      setPhase('idle');
      setProgress(null);
    }
  };

  const granted = selection?.via === 'granted' ? selection : null;
  return (
    <div className="file-drop">
      <FolderSearch size={22} aria-hidden className="subtle" />
      <div className="grow col" style={{ gap: 6 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <Button variant={granted ? 'default' : 'primary'} onClick={() => void choose()} loading={phase === 'picking'} disabled={phase === 'reading'}>
            <FolderOpen size={14} aria-hidden /> {granted ? 'Choose a different folder…' : buttonLabel}
          </Button>
          {phase === 'reading' ? (
            <Button size="sm" variant="ghost" onClick={() => abortRef.current?.abort()}>
              <Square size={12} aria-hidden /> Stop reading
            </Button>
          ) : null}
        </div>
        <div role="status" aria-live="polite" className="xs muted">
          {phase === 'picking'
            ? 'Waiting for you to choose a folder in the browser dialog…'
            : phase === 'reading' && progress
              ? `Reading the folder… ${progress.files.toLocaleString()} files (${formatBytes(progress.bytes)}) in ${progress.folders.toLocaleString()} folders so far.`
              : notice}
        </div>
        {error ? (
          <div className="callout danger" role="alert">
            <div style={{ fontWeight: 600 }}>{error.message}</div>
            {error.recovery ? (
              <div className="small" style={{ marginTop: 4 }}>
                <strong>What you can do:</strong> {error.recovery}
              </div>
            ) : null}
          </div>
        ) : null}
        {granted ? <FolderSummary selection={granted} onChange={onChange} /> : null}
      </div>
    </div>
  );
}

/**
 * Folder source for import / refresh: granted folder access when the browser supports it (with the
 * classic upload as an alternative), otherwise the classic upload with an explanation.
 */
export function FolderSourceInput({
  selection,
  onChange,
  purpose = 'import',
  startIn,
}: {
  selection: FolderSelection | null;
  onChange: (s: FolderSelection | null) => void;
  purpose?: 'import' | 'refresh';
  startIn?: DirHandleLike | null;
}) {
  const [supported] = useState(() => supportsFolderAccess());
  const label = purpose === 'refresh' ? 'Updated project folder' : 'Project folder';
  if (!supported) {
    return (
      <div className="col" style={{ gap: 'var(--s-3)' }}>
        <FolderPicker selection={selection} onChange={onChange} label={label} />
        <p className="xs subtle" style={{ margin: 0 }}>
          This browser (for example Firefox or Safari) cannot grant ongoing folder access, so the folder is uploaded once with the standard upload dialog. To refresh
          later you choose the folder again. In Chrome or Edge, CodeAtlas can remember the folder and re-read it with one click.
        </p>
      </div>
    );
  }
  return (
    <div className="col" style={{ gap: 'var(--s-3)' }}>
      <GrantedFolderPicker selection={selection} onChange={onChange} startIn={startIn} buttonLabel={purpose === 'refresh' ? 'Choose the folder again…' : 'Choose a folder…'} />
      <ul className="xs subtle folder-access-notes">
        <li>Your browser asks whether CodeAtlas may <strong>view</strong> the files in the folder. It only reads; it never changes or deletes anything.</li>
        <li>Nothing in the folder is run. The files go only to CodeAtlas on this computer (127.0.0.1) and stay on this computer.</li>
        <li>
          {SKIPPED_DIRS_SHORT} are skipped without being read; up to {currentLimitText()} are sent.
        </li>
        <li>This browser remembers the folder for this project, so Refresh can re-read it later (after asking you again if needed).</li>
      </ul>
      <details className="small">
        <summary>Use a one-time folder upload instead</summary>
        <div style={{ marginTop: 8 }}>
          <FolderPicker selection={selection} onChange={onChange} label={label} />
        </div>
      </details>
    </div>
  );
}

export function buildSourceForm(
  kind: 'zip' | 'folder',
  data: { archive?: File | null; folder?: FolderSelection | null; name?: string; ignorePatterns?: string[]; aiConsent?: boolean; ref?: string },
): FormData {
  const form = new FormData();
  form.append('kind', kind);
  if (data.name?.trim()) form.append('name', data.name.trim());
  if (data.ignorePatterns?.length) form.append('ignorePatterns', data.ignorePatterns.join('\n'));
  if (data.aiConsent) form.append('aiConsent', 'true');
  if (data.ref) form.append('ref', data.ref);
  if (kind === 'zip' && data.archive) form.append('archive', data.archive, data.archive.name);
  if (kind === 'folder' && data.folder) {
    // text fields first: the server reads parts in order
    if (data.folder.via === 'granted') form.append('grantedFolder', 'true');
    data.folder.files.forEach((f, i) => form.append('files', f, data.folder!.paths[i] ?? relPath(f)));
  }
  return form;
}
