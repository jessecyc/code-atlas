/** A folder that was chosen or dropped: the files that will be copied, the ones that will not, and the upload form. */
import { limitFileList, type DirHandleLike, type LeftOutFile, type Truncation, type WalkedFolder } from './folderAccess';

export interface FolderSelection {
  files: File[];
  /** path of each file (same order), starting with the folder name: "my-app/src/index.ts" */
  paths: string[];
  rootName: string;
  bytes: number;
  /** folders that are not copied (relative to the chosen folder) */
  skippedDirs: string[];
  /** files that are not copied, with the reason (relative to the chosen folder) */
  leftOut: LeftOutFile[];
  truncated: Truncation | null;
  /** the reader agreed to go on without the files above the limit */
  partialAccepted: boolean;
  /** granted: the browser can read the folder again later; upload: it was handed over once */
  via: 'granted' | 'upload';
  /** granted folders: what to remember for reading again */
  handle?: DirHandleLike;
}

function relPath(f: File): string {
  return (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
}

/** The files of an <input webkitdirectory>, without the folders that are never needed and what is above the limits. */
export function filterFolderFiles(list: FileList | File[]): FolderSelection {
  const items = Array.from(list).map((f) => ({ item: f, path: relPath(f), size: f.size }));
  const { kept, bytes, skippedDirs, leftOut, truncated } = limitFileList(items);
  const segments = (kept[0]?.path ?? items[0]?.path ?? '').split('/');
  return {
    files: kept.map((k) => k.item),
    paths: kept.map((k) => k.path),
    rootName: segments.length > 1 ? segments[0] : '',
    bytes,
    skippedDirs,
    leftOut,
    truncated,
    partialAccepted: false,
    via: 'upload',
  };
}

/** A folder read by walkFolder(). `handle` only when the browser can read it again later. */
export function walkedToSelection(walked: WalkedFolder, handle: DirHandleLike | null): FolderSelection {
  return { ...walked, partialAccepted: false, ...(handle ? { via: 'granted', handle } : { via: 'upload' }) };
}

/** What is missing before the folder can be read; null when it is ready. */
export function folderSelectionProblem(selection: FolderSelection | null): string | null {
  if (!selection) return 'Choose a folder.';
  if (!selection.files.length) return 'There is no file in this folder that CodeAtlas could read.';
  if (selection.truncated && !selection.partialAccepted) return 'The folder is larger than the limit. Say whether to go on without the rest, or choose a smaller folder.';
  return null;
}

/** what the server accepts in the field (MAX_LEFT_OUT_CHARS in server/src/routes/upload.ts) and in one path */
const MAX_FIELD_CHARS = 15_900_000;
const MAX_PATH_CHARS = 1024;

/** The field `leftOut`: paths start with the folder name, like the names of the uploaded files. null when nothing was left out. */
function leftOutField({ rootName, leftOut }: Pick<FolderSelection, 'rootName' | 'leftOut'>): string | null {
  const entries: string[] = [];
  let chars = 2;
  for (const file of leftOut) {
    const path = rootName ? `${rootName}/${file.path}` : file.path;
    if (path.length > MAX_PATH_CHARS) continue;
    const entry = JSON.stringify({ path, size: file.size, reason: file.reason });
    chars += entry.length + 1;
    if (chars > MAX_FIELD_CHARS) break;
    entries.push(entry);
  }
  return entries.length ? `[${entries.join(',')}]` : null;
}

export function buildSourceForm(
  kind: 'zip' | 'folder',
  data: { archive?: File | null; folder?: FolderSelection | null; name?: string; ignorePatterns?: string[]; aiConsent?: boolean },
): FormData {
  const form = new FormData();
  form.append('kind', kind);
  if (data.name?.trim()) form.append('name', data.name.trim());
  if (data.ignorePatterns?.length) form.append('ignorePatterns', data.ignorePatterns.join('\n'));
  if (data.aiConsent) form.append('aiConsent', 'true');
  if (kind === 'zip' && data.archive) form.append('archive', data.archive, data.archive.name);
  const { folder } = data;
  if (kind === 'folder' && folder) {
    // text fields first: the server reads parts in order
    if (folder.via === 'granted') form.append('grantedFolder', 'true');
    const leftOut = leftOutField(folder);
    if (leftOut) form.append('leftOut', leftOut);
    folder.files.forEach((file, i) => form.append('files', file, folder.paths[i]));
  }
  return form;
}

