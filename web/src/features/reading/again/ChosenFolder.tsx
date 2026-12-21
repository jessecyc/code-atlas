/**
 * A project that was given as a folder in the browser. When this browser still knows the folder, one press reads it
 * again; otherwise it is chosen or dropped once more.
 */
import { useEffect, useState } from 'react';
import { FolderSync, Square } from 'lucide-react';
import { Button, ErrorState, Skeleton, Spinner } from '../../../components/ui';
import { agoText, count } from '../../../lib/words';
import { useFolderReader } from '../../import/useFolderReader';
import { ensureReadPermission, forgetFolder, recallFolder, type RememberedFolder } from '../../project/folderAccess';
import { folderSelectionProblem, type FolderSelection } from '../../project/folderSelection';
import { FolderSourceInput, FolderSummary } from '../../project/sourceInputs';
import { SourceForm, useServerLimits, type SourceProps } from './SourceFields';

/** undefined while the browser is asked */
function useRememberedFolder(projectId: string): [RememberedFolder | null | undefined, () => void] {
  const [folder, setFolder] = useState<RememberedFolder | null>();
  useEffect(() => {
    let open = true;
    void recallFolder(projectId).then((found) => {
      if (open) setFolder(found);
    });
    return () => {
      open = false;
    };
  }, [projectId]);
  const forget = () => void forgetFolder(projectId).then(() => setFolder(null));
  return [folder, forget];
}

export function ChosenFolder(props: SourceProps) {
  const [remembered, forget] = useRememberedFolder(props.project.id);
  const [another, setAnother] = useState(false);
  useServerLimits();
  if (remembered === undefined) return <Skeleton lines={4} label="Looking for the folder" />;
  if (remembered && !another) return <SameFolder {...props} folder={remembered} onForget={forget} onAnother={() => setAnother(true)} />;
  return <FolderAgain {...props} startIn={remembered?.handle ?? null} />;
}

function SameFolder({ folder, busy, onStart, onForget, onAnother }: SourceProps & { folder: RememberedFolder; onForget: () => void; onAnother: () => void }) {
  const [refused, setRefused] = useState(false);
  /** only kept here when the folder is too large and the reader has to decide */
  const [tooLarge, setTooLarge] = useState<FolderSelection | null>(null);
  const reader = useFolderReader((selection) => {
    if (folderSelectionProblem(selection)) setTooLarge(selection);
    else onStart({ kind: 'folder', folder: selection });
  });
  const read = async () => {
    setRefused(false);
    if (tooLarge) return onStart({ kind: 'folder', folder: tooLarge });
    // the browser may ask once more before it lets a page read the folder
    if ((await ensureReadPermission(folder.handle, true)) === 'granted') await reader.read(folder.handle, true);
    else setRefused(true);
  };
  return (
    <SourceForm ready={!tooLarge || !folderSelectionProblem(tooLarge)} busy={busy || reader.state === 'reading'} onSubmit={() => void read()}>
      <div className="again-folder">
        <FolderSync size={20} aria-hidden />
        <div>
          <strong>{folder.name}</strong>
          <span className="again-hint">This browser remembers the folder since {agoText(folder.savedAt)}. It may ask you again whether CodeAtlas may look at the files.</span>
        </div>
      </div>
      {reader.state === 'reading' ? (
        <div className="again-folder">
          <Spinner label={`Looking through the folder, ${count(reader.progress?.files ?? 0, 'file')} so far`} />
          <Button size="sm" onClick={reader.stop}>
            <Square size={12} aria-hidden /> Stop
          </Button>
        </div>
      ) : null}
      {tooLarge ? <FolderSummary selection={tooLarge} onChange={setTooLarge} /> : null}
      {refused ? <ErrorState title="The folder stayed closed" message="The browser was not allowed to look at the files." recovery="Press Read again and allow it when the browser asks, or choose the folder once more." /> : null}
      {reader.error ? <ErrorState title="The folder could not be read" message={reader.error.message} recovery={reader.error.recovery} /> : null}
      <div className="again-links">
        <button type="button" className="ui-link" onClick={onAnother}>
          Choose another folder
        </button>
        <button type="button" className="ui-link" onClick={onForget}>
          Forget this folder
        </button>
      </div>
    </SourceForm>
  );
}

function FolderAgain({ busy, onStart, onDirty, startIn }: SourceProps & { startIn: RememberedFolder['handle'] | null }) {
  const [folder, setFolder] = useState<FolderSelection | null>(null);
  return (
    <SourceForm ready={!folderSelectionProblem(folder)} busy={busy} onSubmit={() => folder && onStart({ kind: 'folder', folder })}>
      <FolderSourceInput
        selection={folder}
        purpose="refresh"
        startIn={startIn}
        onChange={(selection) => {
          setFolder(selection);
          onDirty(selection !== null);
        }}
      />
    </SourceForm>
  );
}
