/**
 * Path validation and normalization shared by every ingestion source
 * (ZIP entries, uploaded folder files, local directory walks).
 *
 * Every path that reaches a RawFile has passed `normalizeEntryPath`:
 * POSIX separators, relative, no "." / ".." segments, no drive letters,
 * no NUL or control characters.
 */

/** Hard cap on a single path's length (characters). */
export const MAX_PATH_LENGTH = 1024;
/** Hard cap on directory depth. */
export const MAX_PATH_DEPTH = 64;

export type NormalizedPath =
  | { ok: true; path: string; isDir: boolean }
  | { ok: false; reason: string };

/**
 * Validate and normalize an untrusted relative path.
 * Backslashes are treated as separators (Windows-made archives), so
 * "..\\..\\evil" is caught as traversal.
 */
export function normalizeEntryPath(raw: string): NormalizedPath {
  if (typeof raw !== 'string' || raw.length === 0) return { ok: false, reason: 'empty path' };
  if (raw.length > MAX_PATH_LENGTH) return { ok: false, reason: 'path too long' };
  if (raw.includes('\u0000')) return { ok: false, reason: 'NUL byte in path' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0001-\u001f\u007f]/.test(raw)) return { ok: false, reason: 'control character in path' };

  const unified = raw.replace(/\\/g, '/');
  if (unified.startsWith('/')) return { ok: false, reason: 'absolute path' };
  if (/^[A-Za-z]:/.test(unified)) return { ok: false, reason: 'drive-letter path' };

  const isDir = unified.endsWith('/');
  const segments: string[] = [];
  for (const segment of unified.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') return { ok: false, reason: 'parent-directory traversal ("..")' };
    // A colon inside a segment could be an NTFS alternate data stream or a drive spec.
    if (segment.includes(':')) return { ok: false, reason: 'colon in path segment' };
    segments.push(segment);
  }
  if (segments.length === 0) return { ok: true, path: '', isDir: true };
  if (segments.length > MAX_PATH_DEPTH) return { ok: false, reason: 'path too deep' };
  return { ok: true, path: segments.join('/'), isDir };
}

/** Category of an automatically pruned directory (shown as the exclusion reason). */
export type PrunedCategory = 'dependency-folder' | 'version-control' | 'cache';

/**
 * Heavy dependency / VCS / cache directories whose content is never read.
 * Each pruned directory is still reported (one marker RawFile) so the
 * inventory can show that it was excluded.
 */
const PRUNED_DIRS: Record<string, PrunedCategory> = {
  node_modules: 'dependency-folder',
  bower_components: 'dependency-folder',
  jspm_packages: 'dependency-folder',
  '.venv': 'dependency-folder',
  venv: 'dependency-folder',
  '.git': 'version-control',
  '.hg': 'version-control',
  '.svn': 'version-control',
  __pycache__: 'cache',
  '.tox': 'cache',
  '.nox': 'cache',
  '.mypy_cache': 'cache',
  '.pytest_cache': 'cache',
  '.ruff_cache': 'cache',
  '.parcel-cache': 'cache',
  '.turbo': 'cache',
  '.gradle': 'cache',
};

/**
 * skipReason of a marker for a dependency / VCS / cache directory (the inventory derives the category
 * from the directory name). Markers created by the import filter (filter.ts) carry their own reason
 * instead ("build-output", "ignore-rule"). Every marker path ends with "/".
 */
export const PRUNED_DIRECTORY_SKIP_REASON = 'pruned-directory';

export function prunedCategory(dirName: string): PrunedCategory | null {
  return Object.prototype.hasOwnProperty.call(PRUNED_DIRS, dirName) ? PRUNED_DIRS[dirName] : null;
}

/**
 * If any *directory* segment of `path` is a pruned directory, return the
 * directory prefix with a trailing slash (e.g. "web/node_modules/").
 * When `isDir` is true the last segment is a directory as well.
 */
export function findPrunedPrefix(path: string, isDir = false): string | null {
  const segments = path.split('/');
  const dirCount = isDir ? segments.length : segments.length - 1;
  for (let i = 0; i < dirCount; i++) {
    if (prunedCategory(segments[i])) return `${segments.slice(0, i + 1).join('/')}/`;
  }
  return null;
}

/**
 * When every path shares the same first segment and every path has at least
 * two segments, return that segment (archives usually wrap content in one
 * top-level folder, e.g. GitHub's "<repo>-<sha>/").
 */
export function commonRootFolder(paths: string[]): string | null {
  if (paths.length === 0) return null;
  let root: string | null = null;
  for (const p of paths) {
    const segments = p.split('/').filter(Boolean);
    if (segments.length < 2) return null;
    if (root === null) root = segments[0];
    else if (root !== segments[0]) return null;
  }
  return root;
}

/** Remove `root/` from the front of a path (no-op when it is not a prefix). */
export function stripRoot(path: string, root: string): string {
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
}
