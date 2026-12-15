/**
 * Ignore rules (BRD FR-02: "Respect relevant ignore rules ... permit
 * configurable ignore patterns"): user patterns, the root .gitignore,
 * nested .gitignore files (scoped to their directory) and a root
 * .codeatlasignore, all in gitignore syntax via the `ignore` package.
 *
 * Approximation (documented): each ignore file is evaluated independently and
 * a path is ignored when any applicable file ignores it; negations only apply
 * within the same file.
 *
 * Used twice with the same rules: at import time (import/filter.ts, ignore files
 * added while the tree is walked so ignored folders are never read) and by the
 * inventory over the finished snapshot.
 */
import ignore from 'ignore';
import type { Ignore } from 'ignore';

interface ScopedMatcher {
  /** directory prefix with trailing slash ("" for the root) */
  base: string;
  source: string;
  matcher: Ignore;
}

export interface IgnoreMatcher {
  /** returns the rule source ("ignore patterns", ".gitignore", "web/.gitignore", ...) or null */
  match(path: string): string | null;
  /** like `match`, for a directory (project-relative, without trailing slash): "data/" patterns match it */
  matchDir(dir: string): string | null;
  /** user patterns that could not be parsed */
  invalidPatterns: string[];
  /** ignore files that were applied */
  sources: string[];
}

/** An ignore matcher that ignore files can be added to while a tree is walked (import-time pruning). */
export interface IncrementalIgnoreMatcher extends IgnoreMatcher {
  /**
   * Register an ignore file (".gitignore" at any depth, ".codeatlasignore" at the root only; other
   * names are ignored). Returns true when it was applied.
   */
  addIgnoreFile(filePath: string, text: string): boolean;
}

const MAX_IGNORE_FILE_CHARS = 256_000;
/** ignore files larger than this are not read at import time */
export const MAX_IGNORE_FILE_BYTES = 1_000_000;

function makeMatcher(patterns: string[], invalid: string[] | null): Ignore {
  const ig = ignore();
  for (const pattern of patterns) {
    try {
      ig.add(pattern);
    } catch {
      invalid?.push(pattern);
    }
  }
  return ig;
}

function lines(text: string): string[] {
  return text.slice(0, MAX_IGNORE_FILE_CHARS).split(/\r?\n/);
}

/** True for the ignore-file names CodeAtlas honours (".codeatlasignore" only at the root). */
export function isIgnoreFilePath(filePath: string): boolean {
  const name = filePath.split('/').pop();
  if (name === '.gitignore') return true;
  return name === '.codeatlasignore' && filePath === '.codeatlasignore';
}

/** Matcher for the user's project patterns; ignore files can be added incrementally. */
export function createIgnoreMatcher(userPatterns: string[]): IncrementalIgnoreMatcher {
  const invalidPatterns: string[] = [];
  const scoped: ScopedMatcher[] = [];
  const cleanedUser = (userPatterns ?? []).map((p) => p.trim()).filter((p) => p.length > 0 && p.length <= 500);
  if (cleanedUser.length > 0) {
    scoped.push({ base: '', source: 'ignore patterns', matcher: makeMatcher(cleanedUser, invalidPatterns) });
  }
  const test = (path: string): string | null => {
    for (const s of scoped) {
      if (s.base && !path.startsWith(s.base)) continue;
      const rel = path.slice(s.base.length);
      if (!rel || rel === '/') continue;
      try {
        if (s.matcher.ignores(rel)) return s.source;
      } catch {
        // the ignore package rejects some unusual relative paths; treat as not ignored
      }
    }
    return null;
  };
  return {
    invalidPatterns,
    get sources() {
      return scoped.map((s) => s.source);
    },
    addIgnoreFile(filePath: string, text: string): boolean {
      if (!isIgnoreFilePath(filePath)) return false;
      if (scoped.some((s) => s.source === filePath)) return false;
      const name = filePath.split('/').pop() ?? '';
      const base = filePath.slice(0, filePath.length - name.length);
      scoped.push({ base, source: filePath, matcher: makeMatcher(lines(text), null) });
      return true;
    },
    match(path: string): string | null {
      return test(path);
    },
    matchDir(dir: string): string | null {
      const d = dir.replace(/\/+$/, '');
      return d ? test(`${d}/`) : null;
    },
  };
}

/**
 * @param ignoreFiles map of snapshot path -> decoded text for ".gitignore" (any depth) and ".codeatlasignore" (root)
 * @param userPatterns project-level ignore patterns from the user
 */
export function buildIgnoreMatcher(ignoreFiles: Map<string, string>, userPatterns: string[]): IgnoreMatcher {
  const matcher = createIgnoreMatcher(userPatterns);
  const sortedFiles = [...ignoreFiles.keys()].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  for (const filePath of sortedFiles) matcher.addIgnoreFile(filePath, ignoreFiles.get(filePath) ?? '');
  return matcher;
}
