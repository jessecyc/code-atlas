/** Contract for the ingestion layer. Owned by the ingest module. */
import type { ImportLimits } from '../config.js';

export interface RawFile {
  /** POSIX relative path inside the snapshot root (validated: no "..", no absolute, no drive letters) */
  path: string;
  size: number;
  /** file bytes; null when skipped (skipReason explains) */
  content: Buffer | null;
  /**
   * e.g. "too-large", "symlink", "limit-reached", "pruned-directory", or an import-time exclusion
   * reason ("secret-file", "build-output", "ignore-rule", "binary", "large-data", ...). Paths ending in
   * "/" are directory markers (the directory was pruned; its content was never read).
   */
  skipReason?: string;
}

export interface RawSnapshot {
  files: RawFile[];
  rootName: string;
  commitSha: string | null;
  resolvedRef: string | null;
  /** immutable link base for source links, e.g. https://github.com/o/r/blob/<sha>/ */
  sourceLinkBase: string | null;
  warnings: string[];
  /** true when limits stopped the import early */
  truncated: boolean;
  /** github: the repository is private (known when a token was used; false for a token-less download) */
  private?: boolean;
  /** the sub-folder the snapshot was scoped to (paths are relative to it); absent = whole source */
  subdir?: string | null;
}

export interface ImportOptions {
  limits: ImportLimits;
  signal?: AbortSignal;
  /**
   * optional read-only GitHub token (Settings -> GitHub access, or CODEATLAS_GITHUB_TOKEN): sent only to
   * api.github.com for higher rate limits and private repositories; never logged or put in errors
   */
  githubToken?: string;
  /**
   * analyze only this sub-folder (POSIX, relative to the repository / folder root; validated with
   * normalizeSubdir). GitHub: when undefined or empty, a folder named by a /tree/ or /blob/ URL is used.
   */
  subdir?: string | null;
  /**
   * Project ignore patterns (gitignore syntax). Together with the repository's .gitignore files, a root
   * .codeatlasignore and the safe build-output defaults they are applied WHILE importing: ignored and
   * build-output folders are pruned (one marker each) and excluded files are recorded without being
   * read, so neither counts against the file / byte limits. See filter.ts.
   */
  ignorePatterns?: string[];
  /** set to false to disable import-time exclusion (default true); the inventory still applies every rule */
  applyExclusionRules?: boolean;
}
