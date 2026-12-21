/**
 * Storage of uploaded ZIP / folder payloads under <dataDir>/uploads/<projectId>/<jobId>/ while they are
 * analyzed. The raw payload is NOT redacted, so it is kept only as long as a retry may need it:
 *  - deleted as soon as an analysis built from it succeeds (ready or partial): reading again uses the
 *    stored redacted text and only failed/canceled jobs can be retried;
 *  - kept after a failed or canceled analysis (so Retry works) until a later version of the project
 *    succeeds or the project is deleted;
 *  - deleted at start-up when no job can use it any more (CodeAtlas was closed during an upload).
 *
 * Folder uploads are stored as numbered blobs + manifest.json (relative paths are validated but never
 * used as filesystem paths, so odd names cannot escape the directory or collide with reserved names).
 * Files that are secret-bearing by name (.env, private keys, credentials.json, ...) are never written:
 * the manifest records them as excluded (path + size only), like the files the browser could not send.
 * A ZIP archive is stored as uploaded.
 * Reading a stored folder upload is lazy: each file is read from disk only when the importer admits it, so a
 * large upload never has to fit in memory at once.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const ZIP_FILE = 'archive.zip';
export const FOLDER_MANIFEST = 'manifest.json';

export interface FolderManifestEntry {
  relativePath: string;
  /** blob file name; null when the file was not written (see `excluded`) */
  blob: string | null;
  size: number;
  /** why there is no content: secret-bearing by name, or left out by the browser (an import skip reason) */
  excluded?: string;
}

/** One file of a stored folder upload, as handed to the importer. */
export interface StoredFolderFile {
  relativePath: string;
  /**
   * File bytes. For stored blobs this is a lazy accessor that reads the blob synchronously when touched
   * (kept for callers that expect eager content); the importer uses `read()` instead.
   */
  content: Buffer;
  /** declared size (the stored blob's size; for excluded files the original size, content empty) */
  size?: number;
  /** asynchronous lazy reader of the stored blob */
  read?: () => Promise<Buffer>;
  /** import skip reason for files whose content was never stored */
  skipReason?: string;
}

function lazyBlob(relativePath: string, blobPath: string, size: number): StoredFolderFile {
  const file = { relativePath, size, read: () => fsp.readFile(blobPath) } as StoredFolderFile;
  Object.defineProperty(file, 'content', { enumerable: true, configurable: true, get: () => fs.readFileSync(blobPath) });
  return file;
}

export function uploadsRoot(dataDir: string): string {
  return path.join(dataDir, 'uploads');
}

/** relative (to dataDir, POSIX separators) and absolute upload directory for a job */
export function uploadDirFor(dataDir: string, projectId: string, jobId: string): { rel: string; abs: string } {
  const rel = `uploads/${projectId}/${jobId}`;
  return { rel, abs: path.join(dataDir, 'uploads', projectId, jobId) };
}

export function resolveUploadDir(dataDir: string, rel: string): string | null {
  const root = uploadsRoot(dataDir);
  const abs = path.resolve(dataDir, rel);
  const r = path.relative(root, abs);
  if (!r || r.startsWith('..') || path.isAbsolute(r)) return null;
  return abs;
}

/**
 * Normalize a browser-provided relative path (webkitRelativePath). Returns null when it is unsafe:
 * absolute, drive-qualified, containing "." / ".." / empty segments, NUL or control characters.
 */
export function normalizeRelativePath(p: string): string | null {
  if (typeof p !== 'string') return null;
  let s = p.replace(/\\/g, '/');
  while (s.startsWith('./')) s = s.slice(2);
  if (!s || s.length > 1024) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(s)) return null;
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) return null;
  const segs = s.split('/');
  if (segs.some((seg) => seg === '' || seg === '.' || seg === '..')) return null;
  return s;
}

export async function readFolderUpload(absDir: string): Promise<StoredFolderFile[]> {
  const manifest = JSON.parse(await fsp.readFile(path.join(absDir, FOLDER_MANIFEST), 'utf8')) as FolderManifestEntry[];
  const out: StoredFolderFile[] = [];
  for (const e of manifest) {
    const rel = normalizeRelativePath(e.relativePath);
    if (!rel) continue;
    if (e.excluded && e.blob === null) {
      const size = Number.isFinite(e.size) && e.size >= 0 ? e.size : 0;
      out.push({ relativePath: rel, content: Buffer.alloc(0), size, skipReason: e.excluded });
      continue;
    }
    if (typeof e.blob !== 'string' || !/^[0-9]{6,}\.bin$/.test(e.blob)) continue;
    const blobPath = path.join(absDir, e.blob);
    // the size on disk is authoritative (the manifest size is only a hint)
    const size = (await fsp.stat(blobPath)).size;
    out.push(lazyBlob(rel, blobPath, size));
  }
  return out;
}

export function uploadExists(dataDir: string, rel: string | null, kind: 'zip' | 'folder'): boolean {
  if (!rel) return false;
  const abs = resolveUploadDir(dataDir, rel);
  if (!abs) return false;
  return fs.existsSync(path.join(abs, kind === 'zip' ? ZIP_FILE : FOLDER_MANIFEST));
}

export function removeDir(abs: string): void {
  try {
    fs.rmSync(abs, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    /* best effort */
  }
}

/** remove every stored upload of a project */
export function removeProjectUploads(dataDir: string, projectId: string): boolean {
  const dir = path.join(uploadsRoot(dataDir), projectId);
  const existed = fs.existsSync(dir);
  removeDir(dir);
  return existed;
}

/**
 * After a version of the project succeeded: delete every stored raw upload of the project, INCLUDING
 * the one just analyzed (its redacted copy is in the database; it has no further use). Payloads of jobs
 * that are still queued or running (`keepRels`, relative to dataDir) are kept. Returns the number of
 * payload directories removed.
 */
export function pruneProjectUploads(dataDir: string, projectId: string, keepRels: Iterable<string> = []): number {
  const dir = path.join(uploadsRoot(dataDir), projectId);
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  const keep = new Set([...keepRels].map((rel) => path.resolve(dataDir, rel)));
  let removed = 0;
  for (const name of entries) {
    const abs = path.join(dir, name);
    if (keep.has(path.resolve(abs))) continue;
    removeDir(abs);
    removed++;
  }
  if (keep.size === 0) {
    try {
      fs.rmdirSync(dir); // the (now empty) project folder
    } catch {
      /* not empty or already gone */
    }
  }
  return removed;
}

/** Delete every stored upload that no job needs (`keepRels`, relative to dataDir). Returns how many were removed. */
export function removeUnusedUploads(dataDir: string, keepRels: Iterable<string>): number {
  const keep = [...keepRels];
  let projects: string[];
  try {
    projects = fs.readdirSync(uploadsRoot(dataDir));
  } catch {
    return 0;
  }
  return projects.reduce((removed, projectId) => {
    const own = keep.filter((rel) => rel.startsWith(`uploads/${projectId}/`));
    return removed + pruneProjectUploads(dataDir, projectId, own);
  }, 0);
}
