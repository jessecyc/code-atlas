/**
 * Import-time exclusion (BRD FR-02 "respect relevant ignore rules and safe defaults ... generated build
 * output ... large data"; BRD section 16 limits). Applied by the SnapshotCollector so that folders and
 * files the inventory would exclude anyway are never read and never spend the import budgets
 * (maxFiles, maxTotalBytes): otherwise a big `.next/`, `dist/` or gitignored `data/` folder that sorts
 * before `src/` can truncate the import before the real source is reached.
 *
 * The rules are the inventory's own (analysis/inventory/*), evaluated on project-relative paths:
 *   directories: build-output defaults (dist, .next, ... anywhere; build/out/target/coverage at a
 *                project root without their own manifest) and ignore rules (project ignore patterns,
 *                .gitignore at any depth, root .codeatlasignore) -> pruned, one marker each;
 *   files:       secret file names, build/binary/model/archive extensions, ignore rules, large data
 *                -> recorded with the reason, content never read, not counted against the limits.
 * Content-based checks (binary content, encoding, private keys, credential config) still happen in
 * the inventory, which also re-applies every rule, so the two stages cannot disagree on eligibility.
 */
import {
  BUILD_DIRS,
  CONDITIONAL_BUILD_DIRS,
  LARGE_DATA_BYTES,
  buildDirContext,
  classifyParts,
  fileNameExclusion,
  isBuildOutputDir,
  isManifest,
  pathParts,
} from '../analysis/inventory/classify.js';
import { secretFileRule } from '../analysis/inventory/secret-files.js';
import { createIgnoreMatcher, isIgnoreFilePath } from '../analysis/inventory/ignore.js';
import type { IncrementalIgnoreMatcher } from '../analysis/inventory/ignore.js';

export { MAX_IGNORE_FILE_BYTES, isIgnoreFilePath } from '../analysis/inventory/ignore.js';

/** Reason recorded on a pruned-directory marker created by the filter. */
export type FilterDirReason = 'build-output' | 'ignore-rule';

/** At most this many ignore files are honoured at import time (bounded work on huge trees). */
export const MAX_IMPORT_IGNORE_FILES = 500;

export class ImportFilter {
  readonly ignore: IncrementalIgnoreMatcher;
  private readonly manifestDirs = new Set<string>();
  /** true when every path was known up front (manifest directories are complete) */
  private readonly complete: boolean;
  private ignoreFiles = 0;

  /**
   * @param userPatterns project ignore patterns (gitignore syntax)
   * @param allPaths every project-relative file path when known up front (ZIP, folder upload): the
   *   build-output rule for build/out/target/coverage is then decided exactly. Without it (local
   *   walk) call `noteDirectoryListing` for each directory and use `conditionalBuildReason`.
   */
  constructor(
    userPatterns: string[],
    allPaths?: string[],
  ) {
    this.ignore = createIgnoreMatcher(userPatterns ?? []);
    this.complete = Array.isArray(allPaths);
    if (allPaths) for (const d of buildDirContext(allPaths).manifestDirs) this.manifestDirs.add(d);
  }

  /** Register an ignore file's text (".gitignore" at any depth, ".codeatlasignore" at the root). */
  addIgnoreFile(projectPath: string, text: string): boolean {
    if (this.ignoreFiles >= MAX_IMPORT_IGNORE_FILES) return false;
    const added = this.ignore.addIgnoreFile(projectPath, text);
    if (added) this.ignoreFiles++;
    return added;
  }

  /** Local walk: record that `dir` (project-relative, "" = root) holds these entries (manifest detection). */
  noteDirectoryListing(dir: string, names: string[]): void {
    if (names.some((n) => isManifest(pathParts(dir ? `${dir}/${n}` : n)))) this.manifestDirs.add(dir.toLowerCase());
  }

  /** Reason to prune a directory (project-relative, no trailing slash), or null to descend into it. */
  dirReason(dir: string): FilterDirReason | null {
    if (!dir) return null;
    const dirs = dir.toLowerCase().split('/');
    if (BUILD_DIRS.has(dirs[dirs.length - 1])) return 'build-output';
    if (this.complete && isBuildOutputDir(dirs, { manifestDirs: this.manifestDirs })) return 'build-output';
    if (this.ignore.matchDir(dir)) return 'ignore-rule';
    return null;
  }

  /**
   * Local walk only: build/out/target/coverage are build output at a project root (repository root or
   * a directory with a manifest) unless they contain a manifest themselves, which is known once the
   * directory has been listed.
   */
  conditionalBuildReason(dir: string, names: string[]): 'build-output' | null {
    if (!dir || this.complete) return null;
    const dirs = dir.toLowerCase().split('/');
    if (!CONDITIONAL_BUILD_DIRS.has(dirs[dirs.length - 1])) return null;
    if (names.some((n) => isManifest(pathParts(`${dir}/${n}`)))) return null;
    const parent = dirs.slice(0, -1).join('/');
    return dirs.length === 1 || this.manifestDirs.has(parent) ? 'build-output' : null;
  }

  /**
   * Reason not to read a file (project-relative path), or null to read it. Same order as the
   * inventory: secret file name -> name/extension exclusions -> ignore rules -> large data.
   */
  fileReason(path: string, size: number): string | null {
    const p = pathParts(path);
    if (secretFileRule(p) === 'exclude') return 'secret-file';
    const byName = fileNameExclusion(p);
    if (byName) return byName;
    // ignore files are always read (they define the rules and are tiny)
    if (!isIgnoreFilePath(path) && this.ignore.match(path)) return 'ignore-rule';
    if (size > LARGE_DATA_BYTES && classifyParts(p).fileClass === 'data') return 'large-data';
    return null;
  }
}
