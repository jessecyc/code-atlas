/**
 * Sub-folder scoping (analyze only one folder of a GitHub repository or local folder).
 *
 *  - `normalizeSubdir` validates the untrusted folder path: POSIX, relative, no "..", no NUL or control
 *    characters, no drive letters or backslashes; "." segments and duplicate / trailing slashes are dropped.
 *  - `subdirScopePatterns` turns the folder into gitignore patterns that prune everything outside it WHILE
 *    importing (import/filter.ts), so a big monorepo does not spend the file / byte limits on other folders.
 *    They are appended after the project's own patterns; within the folder the project's patterns and the
 *    repository's .gitignore files still apply. Folders with characters that are special in gitignore syntax
 *    get no patterns (correctness never depends on them: the snapshot is filtered afterwards anyway).
 *  - `scopeSnapshot` keeps only the entries under the folder and strips the prefix, so the folder becomes the
 *    analysis root; the source link base is extended with the folder. A folder that does not exist, is a file,
 *    or was pruned (build output, dependency folder, ignore rule) fails with an ImportError and recovery text.
 */
import type { ImportOptions, RawSnapshot } from './types.js';
import { ImportError, safeLabel } from './errors.js';

export const MAX_SUBDIR_LENGTH = 500;
const MAX_SUBDIR_SEGMENTS = 40;
const MAX_SEGMENT_LENGTH = 255;
/** segments that need no escaping in gitignore patterns */
const PLAIN_SEGMENT_RE = /^[A-Za-z0-9._@+-]+$/;

function invalidSubdir(message: string): ImportError {
  return new ImportError(
    'invalid-subdir',
    message,
    'Enter the folder relative to the repository (or selected folder) root with forward slashes, e.g. packages/api — no leading "/", no "..".',
  );
}

/**
 * Validate and normalize a sub-folder path. Returns null for the root ("", ".", "./", "/" is rejected as
 * absolute). Throws ImportError("invalid-subdir") for unsafe input.
 */
export function normalizeSubdir(input: string | null | undefined): string | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'string') throw invalidSubdir('The sub-folder must be text.');
  const text = input.trim();
  if (!text) return null;
  if (text.length > MAX_SUBDIR_LENGTH) throw invalidSubdir('The sub-folder path is too long.');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(text)) throw invalidSubdir('The sub-folder path contains control characters.');
  if (text.includes('\\')) throw invalidSubdir('Use forward slashes (/) in the sub-folder path.');
  if (text.startsWith('/')) throw invalidSubdir('The sub-folder must be relative to the root (no leading "/").');
  if (/^[A-Za-z]:/.test(text)) throw invalidSubdir('The sub-folder must be relative to the root, not a drive path.');
  const segments = text.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.some((s) => s === '..')) throw invalidSubdir('The sub-folder path must not contain "..".');
  if (segments.some((s) => s.length > MAX_SEGMENT_LENGTH)) throw invalidSubdir('A sub-folder name is too long.');
  if (segments.length > MAX_SUBDIR_SEGMENTS) throw invalidSubdir('The sub-folder path is nested too deeply.');
  return segments.length ? segments.join('/') : null;
}

/**
 * gitignore patterns (anchored to the root) that ignore everything except `subdir` and its ancestors'
 * entries on the way to it, e.g. "packages/api" -> /*, !/packages/, /packages/*, !/packages/api/.
 * Returns [] when a segment would need escaping.
 */
export function subdirScopePatterns(subdir: string | null | undefined): string[] {
  if (!subdir) return [];
  const segments = subdir.split('/');
  if (!segments.every((s) => PLAIN_SEGMENT_RE.test(s) && s !== '.' && s !== '..')) return [];
  const out = ['/*'];
  let base = '';
  segments.forEach((segment, i) => {
    base += `/${segment}`;
    out.push(`!${base}/`);
    if (i < segments.length - 1) out.push(`${base}/*`);
  });
  return out;
}

/** Import options with the scope patterns appended after the project's own ignore patterns. */
export function withSubdirScope(opts: ImportOptions, subdir: string | null): ImportOptions {
  const scope = subdirScopePatterns(subdir);
  if (!scope.length) return opts;
  return { ...opts, ignorePatterns: [...(opts.ignorePatterns ?? []), ...scope] };
}

/**
 * Archives (GitHub ZIPs have one top-level "<repo>-<sha>/" folder): the import-time filter also evaluates the
 * archive's own top-level folder ENTRY against the scope pattern "/*", records it as a pruned marker, and the
 * collector then cannot strip that folder (a one-segment marker defeats the common-root detection). Undo it:
 * drop the marker and strip the folder when every other entry lives inside it. A real pruned folder never
 * contains imported entries, so this cannot hide a genuine exclusion.
 */
export function restoreArchiveRoot(snapshot: RawSnapshot): RawSnapshot {
  for (const marker of snapshot.files) {
    if (marker.content !== null || marker.skipReason !== 'ignore-rule' || !/^[^/]+\/$/.test(marker.path)) continue;
    const others = snapshot.files.filter((f) => f !== marker);
    if (others.length > 0 && others.every((f) => f.path.startsWith(marker.path) && f.path.length > marker.path.length)) {
      return { ...snapshot, files: others.map((f) => ({ ...f, path: f.path.slice(marker.path.length) })) };
    }
  }
  return snapshot;
}

/** Distinct folder names directly under `parent` ("" = root) in the snapshot, for a helpful error. */
function foldersUnder(snapshot: RawSnapshot, parent: string): string[] {
  const prefix = parent ? `${parent}/` : '';
  const names = new Set<string>();
  for (const f of snapshot.files) {
    if (!f.path.startsWith(prefix)) continue;
    const rest = f.path.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash > 0) names.add(rest.slice(0, slash));
  }
  return [...names].sort().slice(0, 8).map((n) => safeLabel(n, 60));
}

/**
 * The error for a sub-folder that does not exist in a listing of the repository (GitHub tree): "is a file"
 * when a file (or link) has exactly that path, otherwise "not found" with the folders next to where it
 * should be. `entries` are repository-relative paths; `dir` marks folders.
 */
export function subdirMissingError(subdir: string, entries: { path: string; dir: boolean }[]): ImportError {
  const label = safeLabel(subdir, 160);
  if (entries.some((e) => e.path === subdir && !e.dir)) {
    return new ImportError(
      'subdir-not-folder',
      `"${label}" is a file, not a folder.`,
      'Enter the folder that contains the code (for a file link, CodeAtlas analyzes the file\'s folder).',
      400,
    );
  }
  const slash = subdir.lastIndexOf('/');
  const parent = slash > 0 ? subdir.slice(0, slash) : '';
  const prefix = parent ? `${parent}/` : '';
  const names = new Set<string>();
  for (const e of entries) {
    if (!e.path.startsWith(prefix)) continue;
    const rest = e.path.slice(prefix.length);
    const cut = rest.indexOf('/');
    if (cut > 0) names.add(rest.slice(0, cut));
    else if (e.dir && rest) names.add(rest);
  }
  const nearby = [...names].sort().slice(0, 8).map((n) => safeLabel(n, 60));
  const where = parent ? `"${safeLabel(parent, 120)}"` : 'the root';
  return new ImportError(
    'subdir-not-found',
    `The folder "${label}" was not found.`,
    `Check the folder name (it is case-sensitive).${nearby.length ? ` Folders in ${where}: ${nearby.join(', ')}.` : ''} Leave the sub-folder empty to analyze everything.`,
    404,
  );
}

/**
 * Keep only the entries under `subdir` and make it the snapshot root. Throws ImportError when the folder
 * is missing, is a file, or was pruned while importing.
 */
export function scopeSnapshot(snapshot: RawSnapshot, subdir: string): RawSnapshot {
  const prefix = `${subdir}/`;
  const label = safeLabel(subdir, 160);

  // the folder (or one of its parents) was pruned: build output, dependency / VCS folder or an ignore rule
  const pruned = snapshot.files.find((f) => f.path.endsWith('/') && f.content === null && prefix.startsWith(f.path));
  if (pruned) {
    throw new ImportError(
      'subdir-excluded',
      `The folder "${label}" is skipped by CodeAtlas (${safeLabel(pruned.skipReason ?? 'excluded', 40)}: "${safeLabel(pruned.path, 160)}").`,
      'Choose a source folder: dependency folders, build output and folders matched by ignore rules (project ignore patterns, .gitignore, .codeatlasignore) are never analyzed. Remove the matching ignore pattern if the folder should be included.',
      400,
    );
  }

  const files = snapshot.files
    .filter((f) => f.path.startsWith(prefix) && f.path.length > prefix.length)
    .map((f) => ({ ...f, path: f.path.slice(prefix.length) }));

  if (files.length === 0) {
    if (snapshot.files.some((f) => f.path === subdir)) {
      throw new ImportError(
        'subdir-not-folder',
        `"${label}" is a file, not a folder.`,
        'Enter the folder that contains the code (for a file link, CodeAtlas analyzes the file\'s folder).',
        400,
      );
    }
    const slash = subdir.lastIndexOf('/');
    const parent = slash > 0 ? subdir.slice(0, slash) : '';
    const nearby = foldersUnder(snapshot, parent);
    const where = parent ? `"${safeLabel(parent, 120)}"` : 'the root';
    throw new ImportError(
      'subdir-not-found',
      `The folder "${label}" was not found${snapshot.truncated ? ' in the imported part of the repository (the import stopped at a size or file limit)' : ''}.`,
      `Check the folder name (it is case-sensitive).${nearby.length ? ` Folders in ${where}: ${nearby.join(', ')}.` : ''} Leave the sub-folder empty to analyze everything.`,
      404,
    );
  }

  const encodedSubdir = subdir.split('/').map(encodeURIComponent).join('/');
  const base = snapshot.sourceLinkBase;
  return {
    ...snapshot,
    files,
    rootName: `${snapshot.rootName}/${subdir}`,
    sourceLinkBase: base ? `${base.endsWith('/') ? base : `${base}/`}${encodedSubdir}/` : null,
    subdir,
  };
}
