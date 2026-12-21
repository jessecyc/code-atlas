/**
 * What was dropped on the page: a folder, a ZIP file, or something else. Chrome and Edge hand over a folder that can be
 * remembered and read again later; Firefox and Safari hand over one that can be read once. Both are read by walkFolder().
 */
import type { DirHandleLike, FileHandleLike } from '../project/folderAccess';

export type Dropped =
  | { kind: 'folder'; handle: DirHandleLike; /** the browser can read it again later */ lasting: boolean }
  | { kind: 'zip'; file: File }
  | { kind: 'other'; name: string };

/** the parts of DataTransferItem that are used; getAsFileSystemHandle is not in TypeScript's DOM types */
export interface DropItem {
  kind: string;
  getAsFile(): File | null;
  webkitGetAsEntry?(): FileSystemEntry | null;
  getAsFileSystemHandle?(): Promise<DirHandleLike | FileHandleLike | null>;
}

export const isZipName = (name: string): boolean => /\.zip$/i.test(name);

/**
 * The first file or folder of a drop; null when nothing like that was dropped. Everything is taken from `items` before
 * the first await: the browser empties the list when the event is over.
 */
export async function readDrop(items: Iterable<DropItem>): Promise<Dropped | null> {
  const item = [...items].find((i) => i.kind === 'file');
  if (!item) return null;
  const entry = item.webkitGetAsEntry?.() ?? null;
  const file = item.getAsFile();
  if (entry?.isDirectory) {
    const handle = await answerInTime(item.getAsFileSystemHandle?.());
    return handle?.kind === 'directory' ? { kind: 'folder', handle, lasting: true } : { kind: 'folder', handle: folderOf(entry as FileSystemDirectoryEntry), lasting: false };
  }
  if (file && isZipName(file.name)) return { kind: 'zip', file };
  return { kind: 'other', name: file?.name ?? entry?.name ?? '' };
}

const ANSWER_MS = 1500;

/** The lasting folder is a bonus: when the browser refuses it or does not answer, the folder is read once. */
function answerInTime<T>(asked: Promise<T> | undefined): Promise<T | null> {
  if (!asked) return Promise.resolve(null);
  return Promise.race([asked.catch(() => null), new Promise<null>((resolve) => setTimeout(resolve, ANSWER_MS, null))]);
}

function fileOf(entry: FileSystemFileEntry): FileHandleLike {
  return { kind: 'file', name: entry.name, getFile: () => new Promise((resolve, reject) => entry.file(resolve, reject)) };
}

function folderOf(entry: FileSystemDirectoryEntry): DirHandleLike {
  return {
    kind: 'directory',
    name: entry.name,
    async *values() {
      const reader = entry.createReader();
      // readEntries gives the contents in batches (100 at a time in Chrome) and ends with an empty one
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) return;
        for (const e of batch) yield e.isDirectory ? folderOf(e as FileSystemDirectoryEntry) : fileOf(e as FileSystemFileEntry);
      }
    },
  };
}
