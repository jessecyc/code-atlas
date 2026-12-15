/**
 * Granted folder access for folder imports and refreshes (File System Access API).
 *
 * - Feature-detected: `window.showDirectoryPicker` exists in Chromium-based browsers (Chrome, Edge,
 *   Opera, ...) on secure contexts (http://127.0.0.1 is one). Firefox and Safari keep the classic
 *   `<input webkitdirectory>` upload in sourceInputs.tsx.
 * - Read-only: the picker is opened with `mode: 'read'`; CodeAtlas never writes to the folder and
 *   nothing in it is executed. Files are sent only to the local CodeAtlas server.
 * - The walk skips dependency / VCS / cache folders without reading them (build output such as
 *   dist/ and build/ is sent: the server's own rules decide about it), cannot follow symlinks (the
 *   API does not expose them), and stops at the client limits, reporting everything it skipped.
 * - Client limits follow the server: `applyServerLimits(settings.limits)` (GET /api/settings) updates
 *   FOLDER_LIMITS in place; until then the defaults match the server's default limits. A server limit
 *   set to "unlimited" (0, null or >= Number.MAX_SAFE_INTEGER in the settings) means no client limit.
 * - The directory *handle* (not the files) is remembered in this browser's IndexedDB, keyed by
 *   project id, so Refresh can re-read the folder after the browser re-confirms read permission.
 *
 * No React here so the module can be unit-tested with fake handles.
 */

/** Folder names that are never read: dependencies, version control, virtualenvs and tool caches. */
export const SKIPPED_DIR_NAMES = [
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.venv',
  'venv',
  '__pycache__',
  '.tox',
  '.nox',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  '.next',
  '.nuxt',
  '.parcel-cache',
  '.turbo',
  '.gradle',
  '.terraform',
] as const;

const SKIPPED = new Set<string>(SKIPPED_DIR_NAMES.map((n) => n.toLowerCase()));

/** Whether a folder with this name is skipped before upload (case-insensitive, as on Windows/macOS). */
export function isSkippedDirName(name: string): boolean {
  return SKIPPED.has(name.toLowerCase());
}

export interface FolderLimits {
  /** stop after this many files (the server's file limit, and never more than its entry limit) */
  maxFiles: number;
  /** stop before the upload would exceed this many bytes (just below the server's upload cap) */
  maxBytes: number;
  /** skip (and report) single files larger than this; the server never analyzes files this big */
  maxFileBytes: number;
}

/** The server limits a client applies before uploading (AppSettings.limits). */
export interface ServerLimits {
  maxFiles?: number | null;
  maxTotalBytes?: number | null;
  maxFileBytes?: number | null;
  maxUploadBytes?: number | null;
  maxArchiveEntries?: number | null;
}

/** Server defaults (CODEATLAS_MAX_FILES, CODEATLAS_MAX_UPLOAD_BYTES, CODEATLAS_MAX_FILE_BYTES, CODEATLAS_MAX_ARCHIVE_ENTRIES). */
export const SERVER_DEFAULT_LIMITS = { maxFiles: 100_000, maxUploadBytes: 2_000_000_000, maxFileBytes: 5_000_000, maxArchiveEntries: 200_000 } as const;

/** files up to this size are still uploaded so the server can list them as "too large" (it never reads them) */
const LIST_LARGE_FILES_UP_TO = 20 * 1024 * 1024;
/** stay a little below the upload cap */
const UPLOAD_HEADROOM = 0.98;

/**
 * One server limit: a positive number below Number.MAX_SAFE_INTEGER is the limit; 0, null, Infinity or a value
 * >= Number.MAX_SAFE_INTEGER means "no limit" (Infinity here); anything else (absent, invalid) the default.
 */
export function serverLimit(value: unknown, fallback: number): number {
  if (value === null || value === 0) return Infinity;
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) return fallback;
  if (!Number.isFinite(value) || value >= Number.MAX_SAFE_INTEGER) return Infinity;
  return value;
}

/** The client folder limits for a server's limits (defaults when the server does not report them). */
export function folderLimitsFor(server?: ServerLimits | null): FolderLimits {
  const s = server ?? {};
  const files = Math.min(serverLimit(s.maxFiles, SERVER_DEFAULT_LIMITS.maxFiles), serverLimit(s.maxArchiveEntries, SERVER_DEFAULT_LIMITS.maxArchiveEntries));
  const upload = serverLimit(s.maxUploadBytes, SERVER_DEFAULT_LIMITS.maxUploadBytes);
  const perFile = serverLimit(s.maxFileBytes, SERVER_DEFAULT_LIMITS.maxFileBytes);
  const maxBytes = Number.isFinite(upload) ? Math.floor(upload * UPLOAD_HEADROOM) : Infinity;
  return {
    maxFiles: files,
    maxBytes,
    maxFileBytes: Number.isFinite(perFile) ? Math.min(Math.max(perFile, LIST_LARGE_FILES_UP_TO), maxBytes) : maxBytes,
  };
}

/** The server's upload cap in bytes (Infinity = no cap), for messages about ZIP uploads. */
export function uploadLimitFor(server?: ServerLimits | null): number {
  return serverLimit(server?.maxUploadBytes, SERVER_DEFAULT_LIMITS.maxUploadBytes);
}

/** The limits in effect for walks and folder uploads (updated in place by applyServerLimits). */
export const FOLDER_LIMITS: FolderLimits = folderLimitsFor(null);

/** Use the limits this server reports (GET /api/settings -> limits); returns the limits now in effect. */
export function applyServerLimits(server?: ServerLimits | null): FolderLimits {
  if (server) Object.assign(FOLDER_LIMITS, folderLimitsFor(server));
  return FOLDER_LIMITS;
}

/** "100,000 files / 2 GB", or "no limit" */
export function describeFolderLimits(limits: FolderLimits = FOLDER_LIMITS, fmtBytes: (n: number) => string = (n) => `${n} bytes`): string {
  const files = Number.isFinite(limits.maxFiles) ? `${limits.maxFiles.toLocaleString()} files` : null;
  const bytes = Number.isFinite(limits.maxBytes) ? fmtBytes(limits.maxBytes) : null;
  return [files, bytes].filter(Boolean).join(' / ') || 'no limit';
}

export interface Truncation {
  reason: 'files' | 'bytes';
  limit: number;
}

// ---------------------------------------------------------------------------------------------
// Minimal structural types (real FileSystemDirectoryHandle objects satisfy them; tests use fakes)
// ---------------------------------------------------------------------------------------------

export type ReadPermission = 'granted' | 'denied' | 'prompt';

export interface FileHandleLike {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
}

export interface DirHandleLike {
  readonly kind: 'directory';
  readonly name: string;
  values(): AsyncIterable<FileHandleLike | DirHandleLike>;
  queryPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<ReadPermission>;
  requestPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<ReadPermission>;
}

type DirectoryPicker = (options?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: DirHandleLike }) => Promise<DirHandleLike>;

export const PICKER_ID = 'codeatlas-import';

export type FolderAccessErrorCode = 'unsupported' | 'not-found' | 'permission' | 'unreadable';

export class FolderAccessError extends Error {
  constructor(
    public code: FolderAccessErrorCode,
    message: string,
    public recovery?: string,
  ) {
    super(message);
    this.name = 'FolderAccessError';
  }
}

function errorName(e: unknown): string {
  return e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : '';
}

export function isAbortError(e: unknown): boolean {
  return errorName(e) === 'AbortError';
}

/** Map a DOMException from the File System Access API to an error with recovery text. */
export function toFolderAccessError(e: unknown, folderName?: string): FolderAccessError {
  if (e instanceof FolderAccessError) return e;
  const label = folderName ? `“${folderName}”` : 'The folder';
  switch (errorName(e)) {
    case 'NotFoundError':
      return new FolderAccessError(
        'not-found',
        `${label} could not be found. It may have been moved, renamed or deleted.`,
        'Choose the folder again.',
      );
    case 'NotAllowedError':
    case 'SecurityError':
      return new FolderAccessError(
        'permission',
        `The browser did not allow CodeAtlas to read ${folderName ? label : 'the folder'}.`,
        'Choose the folder again and allow read access when the browser asks. Some system folders cannot be shared with web pages.',
      );
    default:
      return new FolderAccessError(
        'unreadable',
        `${label} could not be read${e instanceof Error && e.message ? ` (${e.message})` : ''}.`,
        'Check that the folder still exists and is not locked by another program, then try again.',
      );
  }
}

// ---------------------------------------------------------------------------------------------
// Feature detection, picking and permissions
// ---------------------------------------------------------------------------------------------

function getPicker(win: unknown = typeof window === 'undefined' ? undefined : window): DirectoryPicker | null {
  if (!win || typeof win !== 'object') return null;
  const w = win as { showDirectoryPicker?: unknown; isSecureContext?: boolean };
  if (typeof w.showDirectoryPicker !== 'function') return null;
  if (w.isSecureContext === false) return null;
  return (w.showDirectoryPicker as DirectoryPicker).bind(win);
}

/** True when this browser can grant read access to a folder (Chromium-based browsers). */
export function supportsFolderAccess(win?: unknown): boolean {
  return getPicker(win) !== null;
}

/**
 * Open the browser's folder picker in read-only mode. Must be called from a user gesture (click).
 * Returns null when the user cancels.
 */
export async function pickFolder(startIn?: DirHandleLike | null, win?: unknown): Promise<DirHandleLike | null> {
  const picker = getPicker(win);
  if (!picker) {
    throw new FolderAccessError('unsupported', 'This browser cannot grant folder access.', 'Use the folder upload instead (Firefox and Safari), or open CodeAtlas in Chrome or Edge.');
  }
  try {
    return await picker(startIn ? { id: PICKER_ID, mode: 'read', startIn } : { id: PICKER_ID, mode: 'read' });
  } catch (e) {
    if (isAbortError(e)) return null;
    if (startIn) {
      // a stale start folder can make the picker fail; retry once without it
      try {
        return await picker({ id: PICKER_ID, mode: 'read' });
      } catch (e2) {
        if (isAbortError(e2)) return null;
        throw toFolderAccessError(e2);
      }
    }
    throw toFolderAccessError(e);
  }
}

/**
 * Check (and, when `request` is true, ask for) read permission on a remembered folder.
 * `request` must only be true inside a click handler: browsers require a user gesture.
 */
export async function ensureReadPermission(handle: DirHandleLike, request: boolean): Promise<ReadPermission> {
  const opts = { mode: 'read' as const };
  try {
    if (typeof handle.queryPermission !== 'function') return 'granted';
    const state = await handle.queryPermission(opts);
    if (state === 'granted' || !request || typeof handle.requestPermission !== 'function') return state;
    return await handle.requestPermission(opts);
  } catch {
    return 'denied';
  }
}

// ---------------------------------------------------------------------------------------------
// Walking a granted folder
// ---------------------------------------------------------------------------------------------

export interface WalkProgress {
  files: number;
  bytes: number;
  folders: number;
}

export interface WalkOptions {
  limits?: Partial<FolderLimits>;
  signal?: AbortSignal;
  onProgress?: (p: WalkProgress) => void;
}

export interface WalkedFolder {
  rootName: string;
  files: File[];
  /** relative path of each file (same order), prefixed with the folder name like webkitRelativePath: "my-app/src/index.ts" */
  paths: string[];
  bytes: number;
  /** folders that were not read (dependency / VCS / cache), relative to the root */
  skippedDirs: string[];
  /** files or folders that could not be read */
  unreadable: string[];
  /** single files above the per-file limit (not uploaded) */
  largeFiles: { path: string; size: number }[];
  /** the walk stopped at a client limit; files after this point were not included */
  truncated: Truncation | null;
}

const MAX_LISTED = 200;
const BATCH = 16;

function safeName(name: unknown): name is string {
  // the API never returns these, but the names end up in multipart file names: be defensive
  // eslint-disable-next-line no-control-regex
  return typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[/\\\u0000-\u001f\u007f]/.test(name);
}

function byName(a: { name: string }, b: { name: string }): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/**
 * Read a granted folder breadth-first (top-level files first, so a truncated walk keeps the most
 * informative files: README, manifests, configuration). Entries are sorted by name per folder so
 * the result is deterministic.
 */
export async function walkFolder(root: DirHandleLike, opts: WalkOptions = {}): Promise<WalkedFolder> {
  const limits: FolderLimits = { ...FOLDER_LIMITS, ...(opts.limits ?? {}) };
  const rootName = safeName(root.name) ? root.name : 'folder';
  const out: WalkedFolder = { rootName, files: [], paths: [], bytes: 0, skippedDirs: [], unreadable: [], largeFiles: [], truncated: null };
  let unreadableCount = 0;
  let folders = 0;
  const noteUnreadable = (p: string) => {
    unreadableCount++;
    if (out.unreadable.length < MAX_LISTED) out.unreadable.push(p);
  };
  const queue: { dir: DirHandleLike; rel: string }[] = [{ dir: root, rel: '' }];

  // an index instead of queue.shift(): shift() is O(n) and a big tree has tens of thousands of folders
  for (let head = 0; head < queue.length; head++) {
    opts.signal?.throwIfAborted();
    const { dir, rel } = queue[head];
    folders++;
    const entries: (FileHandleLike | DirHandleLike)[] = [];
    try {
      for await (const entry of dir.values()) {
        entries.push(entry);
        if (entries.length > 200_000) break; // pathological folder; the limits below stop long before
      }
    } catch (e) {
      if (!rel) throw toFolderAccessError(e, rootName);
      noteUnreadable(`${rel}/`);
      continue;
    }
    entries.sort(byName);

    const fileEntries: { handle: FileHandleLike; path: string }[] = [];
    for (const entry of entries) {
      if (!safeName(entry.name)) {
        noteUnreadable(rel ? `${rel}/${String(entry.name)}` : String(entry.name));
        continue;
      }
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        if (isSkippedDirName(entry.name)) {
          if (out.skippedDirs.length < MAX_LISTED) out.skippedDirs.push(path);
        } else queue.push({ dir: entry, rel: path });
      } else if (entry.kind === 'file') {
        fileEntries.push({ handle: entry, path });
      }
    }

    for (let i = 0; i < fileEntries.length; i += BATCH) {
      opts.signal?.throwIfAborted();
      const batch = fileEntries.slice(i, i + BATCH);
      const files = await Promise.all(
        batch.map(async ({ handle }) => {
          try {
            return await handle.getFile();
          } catch {
            return null;
          }
        }),
      );
      for (let j = 0; j < batch.length; j++) {
        const f = files[j];
        const path = batch[j].path;
        if (!f) {
          noteUnreadable(path);
          continue;
        }
        if (f.size > limits.maxFileBytes) {
          if (out.largeFiles.length < MAX_LISTED) out.largeFiles.push({ path, size: f.size });
          continue;
        }
        if (out.files.length >= limits.maxFiles) {
          out.truncated = { reason: 'files', limit: limits.maxFiles };
          break;
        }
        if (out.bytes + f.size > limits.maxBytes) {
          out.truncated = { reason: 'bytes', limit: limits.maxBytes };
          break;
        }
        out.files.push(f);
        out.paths.push(`${rootName}/${path}`);
        out.bytes += f.size;
      }
      opts.onProgress?.({ files: out.files.length, bytes: out.bytes, folders });
      if (out.truncated) break;
    }
    if (out.truncated) break;
  }
  if (unreadableCount > out.unreadable.length) out.unreadable.push(`… and ${unreadableCount - out.unreadable.length} more`);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The same skip rules and limits for the classic <input webkitdirectory> upload
// ---------------------------------------------------------------------------------------------

export interface ListedFile<T> {
  item: T;
  /** webkitRelativePath, e.g. "my-app/src/index.ts" */
  path: string;
  size: number;
}

export interface LimitedFileList<T> {
  kept: ListedFile<T>[];
  bytes: number;
  /** files inside skipped dependency / VCS / cache folders */
  skippedFiles: number;
  skippedBytes: number;
  skippedDirs: string[];
  largeFiles: { path: string; size: number }[];
  truncated: Truncation | null;
}

/**
 * Apply the skip list and limits to an already-selected file list. Files are ordered shallow-first
 * (then by path) so that, if the limits cut the list, the most informative files are kept.
 */
export function limitFileList<T>(items: ListedFile<T>[], limitsIn: Partial<FolderLimits> = {}): LimitedFileList<T> {
  const limits: FolderLimits = { ...FOLDER_LIMITS, ...limitsIn };
  const out: LimitedFileList<T> = { kept: [], bytes: 0, skippedFiles: 0, skippedBytes: 0, skippedDirs: [], largeFiles: [], truncated: null };
  const skippedDirSet = new Set<string>();
  const candidates: ListedFile<T>[] = [];
  for (const it of items) {
    const segs = it.path.split('/');
    // the first segment is the chosen folder itself and is never skipped
    const skipAt = segs.slice(1, -1).findIndex((s) => isSkippedDirName(s));
    if (skipAt >= 0) {
      out.skippedFiles++;
      out.skippedBytes += it.size;
      skippedDirSet.add(segs.slice(1, skipAt + 2).join('/'));
      continue;
    }
    candidates.push(it);
  }
  const depth = new Map<ListedFile<T>, number>();
  for (const c of candidates) depth.set(c, c.path.split('/').length);
  candidates.sort((a, b) => depth.get(a)! - depth.get(b)! || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const it of candidates) {
    if (it.size > limits.maxFileBytes) {
      if (out.largeFiles.length < MAX_LISTED) out.largeFiles.push({ path: it.path.split('/').slice(1).join('/') || it.path, size: it.size });
      continue;
    }
    if (out.kept.length >= limits.maxFiles) {
      out.truncated = { reason: 'files', limit: limits.maxFiles };
      break;
    }
    if (out.bytes + it.size > limits.maxBytes) {
      out.truncated = { reason: 'bytes', limit: limits.maxBytes };
      break;
    }
    out.kept.push(it);
    out.bytes += it.size;
  }
  out.skippedDirs = [...skippedDirSet].sort().slice(0, MAX_LISTED);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Remembering granted folders per project (IndexedDB, this browser only)
// ---------------------------------------------------------------------------------------------

const DB_NAME = 'codeatlas-browser';
const DB_VERSION = 1;
const STORE = 'folderHandles';

export interface RememberedFolder {
  projectId: string;
  handle: DirHandleLike;
  name: string;
  savedAt: string;
}

/** Resolve the IndexedDB factory; `null` when unavailable (non-browser, blocked storage, private modes). */
function idb(factory?: IDBFactory | null): IDBFactory | null {
  if (factory !== undefined) return factory;
  try {
    return typeof indexedDB === 'undefined' ? null : indexedDB;
  } catch {
    return null;
  }
}

/** Whether this browser can remember granted folders. */
export function folderMemoryAvailable(factory?: IDBFactory | null): boolean {
  return idb(factory) !== null;
}

function validProjectId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 200;
}

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = factory.open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(e);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open browser storage.'));
    req.onblocked = () => reject(new Error('Browser storage is blocked by another CodeAtlas tab.'));
  });
}

async function run<T>(factory: IDBFactory, mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb(factory);
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      let result: T | undefined;
      const req = op(tx.objectStore(STORE));
      if (req) req.onsuccess = () => (result = req.result);
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error ?? new Error('Browser storage request failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('Browser storage request was aborted.'));
    });
  } finally {
    db.close();
  }
}

function isRemembered(v: unknown): v is RememberedFolder {
  if (!v || typeof v !== 'object') return false;
  const r = v as Partial<RememberedFolder>;
  return validProjectId(r.projectId) && typeof r.name === 'string' && typeof r.savedAt === 'string' && !!r.handle && r.handle.kind === 'directory';
}

/** Remember a granted folder for a project. Resolves false (never throws) when it cannot be stored. */
export async function rememberFolder(projectId: string, handle: DirHandleLike, factory?: IDBFactory | null): Promise<boolean> {
  const f = idb(factory);
  if (!f || !validProjectId(projectId) || !handle || handle.kind !== 'directory') return false;
  const record: RememberedFolder = { projectId, handle, name: String(handle.name ?? ''), savedAt: new Date().toISOString() };
  try {
    await run(f, 'readwrite', (s) => s.put(record, projectId));
    return true;
  } catch {
    return false;
  }
}

/** The remembered folder for a project, or null (also when storage is unavailable). */
export async function recallFolder(projectId: string, factory?: IDBFactory | null): Promise<RememberedFolder | null> {
  const f = idb(factory);
  if (!f || !validProjectId(projectId)) return null;
  try {
    const v = await run<unknown>(f, 'readonly', (s) => s.get(projectId));
    return isRemembered(v) && v.projectId === projectId ? v : null;
  } catch {
    return null;
  }
}

/** Forget the folder remembered for a project. */
export async function forgetFolder(projectId: string, factory?: IDBFactory | null): Promise<boolean> {
  const f = idb(factory);
  if (!f || !validProjectId(projectId)) return false;
  try {
    await run(f, 'readwrite', (s) => s.delete(projectId));
    return true;
  } catch {
    return false;
  }
}

/** All remembered folders (names and dates only; handles stay in storage). */
export async function listRememberedFolders(factory?: IDBFactory | null): Promise<{ projectId: string; name: string; savedAt: string }[]> {
  const f = idb(factory);
  if (!f) return [];
  try {
    const all = await run<unknown[]>(f, 'readonly', (s) => s.getAll());
    return (all ?? []).filter(isRemembered).map(({ projectId, name, savedAt }) => ({ projectId, name, savedAt }));
  } catch {
    return [];
  }
}

/** Forget every remembered folder in this browser. */
export async function forgetAllFolders(factory?: IDBFactory | null): Promise<boolean> {
  const f = idb(factory);
  if (!f) return false;
  try {
    await run(f, 'readwrite', (s) => s.clear());
    return true;
  } catch {
    return false;
  }
}
