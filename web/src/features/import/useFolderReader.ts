/** Choosing a folder and reading the list of its files, with a live count, a way to stop, and errors in plain words. */
import { useEffect, useRef, useState } from 'react';
import { isAbortError, pickFolder, toFolderAccessError, walkFolder, type DirHandleLike, type FolderAccessError, type WalkProgress } from '../project/folderAccess';
import { walkedToSelection, type FolderSelection } from '../project/folderSelection';

export interface FolderReader {
  state: 'idle' | 'choosing' | 'reading';
  progress: WalkProgress | null;
  error: FolderAccessError | null;
  /** open the browser's window; press on a button only */
  choose: (startIn: DirHandleLike | null) => Promise<void>;
  /** read a folder that was dropped; `lasting` when the browser can read it again later */
  read: (folder: DirHandleLike, lasting: boolean) => Promise<void>;
  stop: () => void;
}

export function useFolderReader(onRead: (selection: FolderSelection) => void): FolderReader {
  const [state, setState] = useState<FolderReader['state']>('idle');
  const [progress, setProgress] = useState<WalkProgress | null>(null);
  const [error, setError] = useState<FolderAccessError | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const read = async (folder: DirHandleLike, lasting: boolean) => {
    running.current?.abort();
    const mine = new AbortController();
    running.current = mine;
    setError(null);
    setProgress(null);
    setState('reading');
    try {
      onRead(walkedToSelection(await walkFolder(folder, { signal: mine.signal, onProgress: setProgress }), lasting ? folder : null));
    } catch (e) {
      if (!isAbortError(e)) setError(toFolderAccessError(e, folder.name));
    } finally {
      if (running.current === mine) setState('idle');
    }
  };

  const choose = async (startIn: DirHandleLike | null) => {
    setError(null);
    setState('choosing');
    try {
      const folder = await pickFolder(startIn);
      if (folder) return await read(folder, true);
    } catch (e) {
      setError(toFolderAccessError(e));
    }
    setState('idle');
  };

  return { state, progress, error, choose, read, stop: () => running.current?.abort() };
}
