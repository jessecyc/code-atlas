/**
 * Giving CodeAtlas a folder or a ZIP file: drop it or choose it. Used when a project is added and when it is read again.
 * Chrome and Edge grant read access to the folder, so it can be read again later with one press; in other browsers the
 * folder is handed over once. Files go only to the CodeAtlas server on this computer.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FileArchive, FolderOpen, Square } from 'lucide-react';
import { Button } from '../../components/Button';
import { ErrorState, Notice, Spinner } from '../../components/feedback';
import { count, listText } from '../../lib/words';
import { DropArea } from '../import/DropArea';
import { isZipName, type Dropped } from '../import/droppedItem';
import { useFolderReader, type FolderReader } from '../import/useFolderReader';
import { formatBytes } from './format';
import { FOLDER_LIMITS, describeFolderLimits, supportsFolderAccess, type DirHandleLike, type LeftOutFile } from './folderAccess';
import { filterFolderFiles, type FolderSelection } from './folderSelection';

// ---------------------------------------------------------------------------------------------------------------
// Folder
// ---------------------------------------------------------------------------------------------------------------

export function FolderSourceInput({
  selection,
  onChange,
  purpose = 'import',
  startIn = null,
  onZip,
}: {
  selection: FolderSelection | null;
  onChange: (s: FolderSelection | null) => void;
  purpose?: 'import' | 'refresh';
  startIn?: DirHandleLike | null;
  /** a ZIP file was dropped instead */
  onZip?: (file: File) => void;
}) {
  const reader = useFolderReader(onChange);
  const [wrongItem, setWrongItem] = useState<string | null>(null);
  const simple = useRef<HTMLInputElement>(null);
  const [canRemember] = useState(() => supportsFolderAccess());
  useEffect(() => {
    // webkitdirectory is not in React's typed attributes; set it directly
    simple.current?.setAttribute('webkitdirectory', '');
  }, []);

  const choose = () => {
    setWrongItem(null);
    if (canRemember) void reader.choose(startIn);
    else simple.current?.click();
  };
  const drop = (dropped: Dropped) => {
    setWrongItem(null);
    if (dropped.kind === 'folder') void reader.read(dropped.handle, dropped.lasting);
    else if (dropped.kind === 'zip' && onZip) onZip(dropped.file);
    else setWrongItem(dropped.kind === 'zip' ? dropped.file.name : dropped.name);
  };

  return (
    <div className="source-input">
      <DropArea onDrop={drop} disabled={reader.state !== 'idle'} filled={Boolean(selection)}>
        {reader.state === 'reading' ? (
          <Reading reader={reader} />
        ) : selection ? (
          <>
            <FolderSummary selection={selection} onChange={onChange} />
            <Button size="sm" onClick={choose} loading={reader.state === 'choosing'}>
              Choose another folder
            </Button>
          </>
        ) : (
          <DropInvitation
            icon={<FolderOpen size={30} strokeWidth={1.6} aria-hidden />}
            title={purpose === 'refresh' ? 'Drop the project folder here again' : 'Drop your project folder here'}
            button={
              <Button variant="primary" onClick={choose} loading={reader.state === 'choosing'}>
                Choose a folder
              </Button>
            }
          >
            {canRemember ? 'Your browser asks whether it may view the files. That allows reading, never changing.' : 'Your browser may call this an upload. The files only go to CodeAtlas on this computer.'}
          </DropInvitation>
        )}
      </DropArea>
      <input
        ref={simple}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) onChange(filterFolderFiles(e.target.files));
          e.target.value = '';
        }}
      />
      {wrongItem === null ? null : <Notice tone="warn">{wrongItem ? `“${wrongItem}” is not a folder.` : 'That is not a folder.'} Drop the folder that holds the whole project.</Notice>}
      {reader.error ? (
        <>
          <ErrorState title="The folder could not be read" message={reader.error.message} recovery={reader.error.recovery} />
          {canRemember ? (
            <button type="button" className="ui-link" onClick={() => simple.current?.click()}>
              Choose the folder in another way
            </button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Reading({ reader }: { reader: FolderReader }) {
  const { progress } = reader;
  return (
    <>
      <Spinner label={progress ? `Looking through the folder, ${count(progress.files, 'file')} so far` : 'Looking through the folder'} />
      <Button size="sm" onClick={reader.stop}>
        <Square size={12} aria-hidden /> Stop
      </Button>
    </>
  );
}

function DropInvitation({ icon, title, button, children }: { icon: ReactNode; title: string; button: ReactNode; children: ReactNode }) {
  return (
    <div className="drop-invitation">
      {icon}
      <strong>{title}</strong>
      <span>or</span>
      {button}
      <p>{children}</p>
    </div>
  );
}

const SKIPPED_NAMES_SHOWN = 4;
const LEFT_OUT_TEXT: Record<LeftOutFile['reason'], (n: number) => string> = {
  'too-large': (n) => `${count(n, 'file')} ${n === 1 ? 'is' : 'are'} larger than ${formatBytes(FOLDER_LIMITS.maxFileBytes)} and will not be copied`,
  unreadable: (n) => `${count(n, 'item')} could not be opened`,
  limit: (n) => `${count(n, 'file')} ${n === 1 ? 'does' : 'do'} not fit`,
};

/** What will be copied and what will not; asks when the folder is larger than the limit. */
export function FolderSummary({ selection, onChange }: { selection: FolderSelection; onChange: (s: FolderSelection) => void }) {
  const { rootName, files, bytes, skippedDirs, leftOut, truncated, partialAccepted } = selection;
  const skippedNames = [...new Set(skippedDirs.map((path) => path.split('/').pop() ?? path))];
  return (
    <div className="folder-summary">
      <div className="folder-summary-name">
        <FolderOpen size={20} aria-hidden />
        <strong>{rootName || 'Your folder'}</strong>
        <span>
          {count(files.length, 'file')}, {formatBytes(bytes)}
        </span>
      </div>
      {skippedNames.length ? (
        <p>
          Not needed and not copied: {skippedNames.length > SKIPPED_NAMES_SHOWN ? `${skippedNames.slice(0, SKIPPED_NAMES_SHOWN).join(', ')} and ${skippedNames.length - SKIPPED_NAMES_SHOWN} more` : listText(skippedNames)}.
        </p>
      ) : null}
      {(['too-large', 'unreadable', 'limit'] as const).map((reason) => (
        <LeftOutList key={reason} text={LEFT_OUT_TEXT[reason]} files={leftOut.filter((f) => f.reason === reason)} />
      ))}
      {truncated ? (
        <Notice tone="warn" title={`The folder is larger than the limit of ${describeFolderLimits(FOLDER_LIMITS, formatBytes)}`}>
          Choose a smaller folder inside it, or go on with the first {count(files.length, 'file')}. The pages will say that files are missing.
          <label className="choice">
            <input type="checkbox" checked={partialAccepted} onChange={(e) => onChange({ ...selection, partialAccepted: e.target.checked })} />
            <span>Go on without the rest</span>
          </label>
        </Notice>
      ) : null}
    </div>
  );
}

const LEFT_OUT_SHOWN = 20;

function LeftOutList({ text, files }: { text: (n: number) => string; files: LeftOutFile[] }) {
  if (!files.length) return null;
  return (
    <details>
      <summary>{text(files.length)}</summary>
      <ul>
        {files.slice(0, LEFT_OUT_SHOWN).map((f) => (
          <li key={f.path}>
            {f.path}
            {f.size ? `, ${formatBytes(f.size)}` : ''}
          </li>
        ))}
        {files.length > LEFT_OUT_SHOWN ? <li>and {(files.length - LEFT_OUT_SHOWN).toLocaleString('en-US')} more</li> : null}
      </ul>
    </details>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// ZIP file
// ---------------------------------------------------------------------------------------------------------------

/** `label` is shown above the drop area, where the page does not say by itself which file is meant. */
export function ZipPicker({ file, onChange, label }: { file: File | null; onChange: (f: File | null) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [wrongItem, setWrongItem] = useState<string | null>(null);
  const take = (chosen: File) => {
    const isZip = isZipName(chosen.name);
    setWrongItem(isZip ? null : chosen.name);
    onChange(isZip ? chosen : null);
  };
  const drop = (dropped: Dropped) => {
    if (dropped.kind === 'zip') take(dropped.file);
    else setWrongItem(dropped.kind === 'folder' ? dropped.handle.name : dropped.name);
  };
  const choose = () => input.current?.click();
  return (
    <div className="source-input">
      {label ? <strong className="small">{label}</strong> : null}
      <DropArea onDrop={drop} filled={Boolean(file)}>
        {file ? (
          <>
            <div className="folder-summary">
              <div className="folder-summary-name">
                <FileArchive size={20} aria-hidden />
                <strong>{file.name}</strong>
                <span>{formatBytes(file.size)}</span>
              </div>
            </div>
            <Button size="sm" onClick={choose}>
              Choose another file
            </Button>
          </>
        ) : (
          <DropInvitation
            icon={<FileArchive size={30} strokeWidth={1.6} aria-hidden />}
            title="Drop the ZIP file here"
            button={
              <Button variant="primary" onClick={choose}>
                Choose a file
              </Button>
            }
          >
            It is unpacked on this computer. Nothing inside it is run.
          </DropInvitation>
        )}
      </DropArea>
      <input
        ref={input}
        type="file"
        hidden
        accept=".zip,application/zip,application/x-zip-compressed"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          if (chosen) take(chosen);
          e.target.value = '';
        }}
      />
      {wrongItem === null ? null : <Notice tone="warn">{wrongItem ? `“${wrongItem}” is not a ZIP file.` : 'That is not a ZIP file.'} Its name should end in .zip.</Notice>}
    </div>
  );
}
