/**
 * Ingestion: GitHub repositories (public, or private with the user's read-only token), ZIP archives,
 * uploaded folders, local paths.
 *
 * All sources produce a RawSnapshot of validated relative POSIX paths with
 * in-memory content. Imported code is never executed, installed or written
 * back; limits from config.limits are enforced and truncation is reported.
 * GitHub and local-path imports can be scoped to a sub-folder (ImportOptions.subdir,
 * see subdir.ts): the folder becomes the snapshot root.
 * Implementation lives in the sibling modules; this file keeps the public API.
 */
import type { ImportOptions, RawSnapshot } from './types.js';
import { importGitHubWith, parseGitHubUrl as parseGitHubUrlImpl } from './github.js';
import type { GitHubLocation } from './github.js';
import { importZipFile } from './zip.js';
import { importUploadedFileList } from './folder.js';
import { importLocalDirectory } from './local.js';
import { normalizeSubdir, scopeSnapshot, withSubdirScope } from './subdir.js';

export type { ImportOptions, RawSnapshot, RawFile } from './types.js';
export type { GitHubLocation, GitHubTarget, GitHubView } from './github.js';
export { ImportError } from './errors.js';
export { isPrivateAddress } from './net.js';
export { validateRef, resolveGitHubTarget } from './github.js';
export { normalizeSubdir } from './subdir.js';

/** Validate and normalize a GitHub repository URL. Throws ImportError on invalid input. */
export function parseGitHubUrl(url: string): GitHubLocation {
  return parseGitHubUrlImpl(url);
}

/**
 * Import a GitHub repository at `ref` (or the link's /tree/<ref>, or the default branch); private
 * repositories need opts.githubToken. Scoped to opts.subdir, or to the folder a /tree/ or /blob/ link
 * names. The snapshot records the resolved commit SHA, an immutable source link base and visibility.
 */
export async function importGitHub(url: string, ref: string | undefined, opts: ImportOptions): Promise<RawSnapshot> {
  return importGitHubWith(url, ref, opts);
}

/** Import from a ZIP file on disk (uploaded to a temp path). The file is not deleted. */
export async function importZip(zipPath: string, opts: ImportOptions): Promise<RawSnapshot> {
  return importZipFile(zipPath, opts);
}

/**
 * Import from browser folder upload: relativePath as provided by webkitRelativePath. Entries with a
 * `skipReason` (content not stored by the upload route, e.g. "secret-file") are recorded as excluded.
 */
export async function importUploadedFiles(
  files: { relativePath: string; content: Buffer; size?: number; skipReason?: string }[],
  opts: ImportOptions,
): Promise<RawSnapshot> {
  return importUploadedFileList(files, opts);
}

/**
 * Import from a local directory (read-only; never follows symlinks). With opts.subdir only that folder is
 * walked (everything else is pruned while walking) and it becomes the snapshot root.
 */
export async function importLocalPath(dir: string, opts: ImportOptions): Promise<RawSnapshot> {
  const subdir = normalizeSubdir(opts.subdir);
  if (!subdir) return importLocalDirectory(dir, opts);
  const snapshot = await importLocalDirectory(dir, withSubdirScope(opts, subdir));
  return scopeSnapshot(snapshot, subdir);
}
