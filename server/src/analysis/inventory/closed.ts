/**
 * Why a file or folder was left closed, in words. Every reason code of the import and the inventory ends up in one
 * of these groups. `missing` marks the groups that mean "part of the project is not here"; the others were left
 * closed on purpose and say nothing bad about the project.
 */
import type { InventoryFile } from '@codeatlas/shared';
import { CODE_LANGUAGES, pathParts } from './classify.js';

interface ClosedGroup {
  /** "10 pictures": the words after the number */
  one: string;
  many: string;
  /** the sentence beside one file */
  why: string;
  /** people can open it with another program: "this PDF" */
  opensAs?: string;
  missing?: true;
}

/** Reason of a file the browser could not send (too big for the upload, or not readable there). */
export const LEFT_OUT_AT_IMPORT = 'left-out';

export type ClosedKey =
  | 'picture' | 'font' | 'media' | 'pdf' | 'office' | 'database' | 'binary' | 'table' | 'data' | 'secret' | 'built' | 'archive'
  | 'ignored' | 'link' | 'system' | 'encoding' | 'too-large' | 'code-too-large' | 'limit' | 'left-out' | 'unreadable' | 'other';

export const CLOSED: Record<ClosedKey, ClosedGroup> = {
  picture: { one: 'picture', many: 'pictures', why: 'Left closed: a picture, not text.', opensAs: 'picture' },
  font: { one: 'font file', many: 'font files', why: 'Left closed: a font, not text.' },
  media: { one: 'sound or video file', many: 'sound or video files', why: 'Left closed: sound or video, not text.' },
  pdf: { one: 'PDF file', many: 'PDF files', why: 'Left closed: a PDF, not plain text.', opensAs: 'PDF' },
  office: { one: 'office document', many: 'office documents', why: 'Left closed: an office document, not plain text.', opensAs: 'document' },
  database: { one: 'database file', many: 'database files', why: 'Left closed: a database, not plain text.' },
  binary: { one: 'file that is not text', many: 'files that are not text', why: 'Left closed: not text.' },
  table: { one: 'large data table', many: 'large data tables', why: 'Left closed: a data table larger than 256 KB.' },
  data: { one: 'large data file', many: 'large data files', why: 'Left closed: a data file larger than 256 KB.' },
  secret: { one: 'file that may contain passwords', many: 'files that may contain passwords', why: 'Left closed: it may contain passwords or keys.' },
  built: { one: 'file made by a tool', many: 'files made by a tool', why: 'Left closed: made by a tool when the app is built.' },
  archive: { one: 'packed archive', many: 'packed archives', why: 'Left closed: an archive with other files inside.' },
  ignored: { one: 'file the ignore rules leave out', many: 'files the ignore rules leave out', why: 'Left closed: the ignore rules leave it out.' },
  link: { one: 'link to another place', many: 'links to other places', why: 'Left closed: a link to another place. Links are never followed.' },
  system: { one: 'system file', many: 'system files', why: 'Left closed: a file of the computer, not of the project.' },
  encoding: { one: 'file in an unknown text format', many: 'files in an unknown text format', why: 'Left closed: its text format could not be recognised.' },
  'too-large': { one: 'very large file', many: 'very large files', why: 'Left closed: larger than the limit for one file.' },
  'code-too-large': { one: 'very large code file', many: 'very large code files', why: 'Left closed: larger than the limit for one file.', missing: true },
  limit: { one: 'file over the project limit', many: 'files over the project limit', why: 'Not opened: the project is larger than the limit.', missing: true },
  'left-out': { one: 'file left out when the project was added', many: 'files left out when the project was added', why: 'Left out when the project was added.', missing: true },
  unreadable: { one: 'file that could not be opened', many: 'files that could not be opened', why: 'Could not be opened. It may be locked or need permission.', missing: true },
  other: { one: 'other file', many: 'other files', why: 'Left closed for another reason.' },
};

/** Why one file is closed; for something a person can open elsewhere, also where it is. */
export function closedWhy(key: ClosedKey, path: string): string {
  const { why, opensAs } = CLOSED[key];
  return opensAs ? `CodeAtlas reads text files only, so it did not open this ${opensAs}. Open it from the project folder: ${path}.` : why;
}

/** Reason codes with one meaning. "binary", "large-data" and "too-large" also depend on the kind of file. */
const BY_REASON: Record<string, ClosedKey> = {
  'secret-file': 'secret',
  'secret-content': 'secret',
  'build-output': 'built',
  // .bin, .pkl, .pt, .onnx ...: often a trained model, but the name does not prove it
  'model-weights': 'binary',
  archive: 'archive',
  'ignore-rule': 'ignored',
  symlink: 'link',
  'special-file': 'system',
  'os-metadata': 'system',
  'not-utf8': 'encoding',
  'limit-reached': 'limit',
  [LEFT_OUT_AT_IMPORT]: 'left-out',
  unreadable: 'unreadable',
  'not-read': 'unreadable',
  encrypted: 'unreadable',
  'unsupported-compression': 'unreadable',
  'content-not-stored': 'unreadable',
};

const BINARY_BY_EXT: [ClosedKey, ReadonlySet<string>][] = [
  ['picture', new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'ico', 'icns', 'webp', 'avif', 'tif', 'tiff', 'psd', 'ai', 'eps', 'cur', 'ani', 'sketch', 'fig', 'xd'])],
  ['font', new Set(['woff', 'woff2', 'ttf', 'otf', 'eot'])],
  ['media', new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'mp4', 'webm', 'mov', 'avi', 'mkv'])],
  ['pdf', new Set(['pdf'])],
  ['office', new Set(['docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt', 'xlsx', 'xls', 'ods'])],
  ['database', new Set(['sqlite', 'sqlite3', 'db', 'mdb'])],
];
const TABLE_EXT: ReadonlySet<string> = new Set(['csv', 'tsv']);

/** The group of a closed file. */
export function closedKey(f: InventoryFile): ClosedKey {
  const { ext } = pathParts(f.path);
  switch (f.reason) {
    case 'binary':
      return BINARY_BY_EXT.find(([, exts]) => exts.has(ext))?.[0] ?? 'binary';
    case 'large-data':
      return TABLE_EXT.has(ext) ? 'table' : 'data';
    case 'too-large':
      return isCodeFile(f) ? 'code-too-large' : 'too-large';
    default:
      return BY_REASON[f.reason ?? ''] ?? 'other';
  }
}

function isCodeFile(f: InventoryFile): boolean {
  return f.language !== null && CODE_LANGUAGES.has(f.language) && f.fileClass !== 'generated' && f.fileClass !== 'vendored';
}

const FOLDER_WHY: Record<string, string> = {
  'dependency-folder': 'Downloaded libraries, not written for this project.',
  'version-control': 'The saved history of the project.',
  cache: 'Temporary files that a tool keeps.',
  'build-output': 'Made by a tool when the app is built.',
  'ignore-rule': 'The ignore rules leave it out.',
  'too-deep': 'Too many folders inside each other.',
};

export const UNREADABLE_FOLDER = 'Could not be opened. It may need permission.';

export function folderWhy(folder: InventoryFile): string {
  return FOLDER_WHY[folder.reason ?? ''] ?? UNREADABLE_FOLDER;
}
