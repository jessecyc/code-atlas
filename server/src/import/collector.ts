/**
 * SnapshotCollector: the single place where import limits (BRD §16) are
 * enforced, independent of the source (ZIP, uploaded folder, local path).
 *
 * Callers feed it raw paths; it validates/normalizes them, prunes heavy
 * dependency/VCS/cache directories, de-duplicates, decides whether content
 * may be read (per-file and total byte budgets, file-count cap) and finally
 * produces a RawSnapshot with the common top-level folder stripped.
 *
 * With an ImportFilter (filter.ts) it also prunes build-output and ignored
 * directories (one marker each, skipReason "build-output" / "ignore-rule") and
 * records excluded files (secret names, binaries, ignored, large data) without
 * reading them. Pruned and excluded entries never count against maxFiles or the
 * byte budget, so they cannot crowd out the project's real source.
 *
 * Sources that fetch content concurrently (GitHub sub-folder imports) admit files
 * in order, `reserve` each admitted file (its declared size counts against the
 * budgets immediately) and `fillReserved` the content when it arrives.
 *
 * Limits may be "unlimited" (config.UNLIMITED, a very large finite number): every
 * comparison below stays valid.
 */
import type { ImportLimits } from '../config.js';
import type { RawFile, RawSnapshot } from './types.js';
import { safeLabel } from './errors.js';
import type { ImportFilter } from './filter.js';
import {
  PRUNED_DIRECTORY_SKIP_REASON,
  commonRootFolder,
  findPrunedPrefix,
  normalizeEntryPath,
  stripRoot,
} from './paths.js';

export type PathDecision =
  | { kind: 'file'; path: string }
  | { kind: 'dir'; path: string }
  | { kind: 'pruned'; dir: string }
  | { kind: 'unsafe' };

export type ContentDecision = 'read' | 'skipped' | 'stop';

const MAX_EXAMPLES = 5;

export class SnapshotCollector {
  private readonly files: RawFile[] = [];
  private readonly seen = new Set<string>();
  private readonly prunedSeen = new Set<string>();
  /** directory prefix (normalized, unstripped) -> filter decision */
  private readonly dirDecisions = new Map<string, string | null>();
  private excludedCount = 0;
  private filter: ImportFilter | null = null;
  /** common top-level folder stripped before the filter evaluates a path (archives / uploads) */
  private filterRoot: string | null = null;
  private readonly warnings: string[] = [];
  private readonly unsafeExamples: string[] = [];
  private unsafeCount = 0;
  private duplicateCount = 0;
  private totalBytes = 0;
  /** reserved (admitted, content pending) path -> index in `files` */
  private readonly pending = new Map<string, number>();
  private byteBudgetHit = false;
  private stopped = false;
  truncated = false;

  constructor(
    private readonly limits: ImportLimits,
    /** human label for warnings, e.g. "archive", "upload", "folder" */
    private readonly sourceLabel: string,
  ) {}

  /**
   * Apply import-time exclusion rules. `root` is the common top-level folder that `finish()` will
   * strip (null for none): rules are evaluated on project-relative paths.
   */
  setFilter(filter: ImportFilter | null, root: string | null = null): void {
    this.filter = filter;
    this.filterRoot = root;
    this.dirDecisions.clear();
  }

  /** Project-relative path used for rule evaluation (strips the common root folder). */
  projectPath(path: string): string {
    return this.filterRoot ? stripRoot(path, this.filterRoot) : path;
  }

  /** true once the file-count cap stopped the import; callers should stop iterating */
  get isStopped(): boolean {
    return this.stopped;
  }

  get fileCount(): number {
    return this.files.length;
  }

  addWarning(message: string): void {
    this.warnings.push(message);
  }

  /** Mark the import as truncated by a source-specific limit (e.g. entry cap). */
  truncate(message: string): void {
    this.truncated = true;
    this.stopped = true;
    this.warnings.push(message);
  }

  /**
   * Validate an untrusted raw path. Unsafe paths are recorded as warnings and
   * must be skipped by the caller; pruned directories are recorded once.
   */
  checkPath(raw: string, forceDir = false): PathDecision {
    const normalized = normalizeEntryPath(raw);
    if (!normalized.ok) {
      this.unsafeCount++;
      if (this.unsafeExamples.length < MAX_EXAMPLES) {
        this.unsafeExamples.push(`"${safeLabel(raw, 120)}" (${normalized.reason})`);
      }
      return { kind: 'unsafe' };
    }
    const isDir = normalized.isDir || forceDir;
    if (normalized.path === '') return { kind: 'dir', path: '' };
    const pruned = findPrunedPrefix(normalized.path, isDir);
    if (pruned) {
      this.addPruned(pruned);
      return { kind: 'pruned', dir: pruned };
    }
    const filtered = this.filteredPrefix(normalized.path, isDir);
    if (filtered) {
      this.addPruned(filtered.dir, filtered.reason);
      return { kind: 'pruned', dir: filtered.dir };
    }
    return isDir ? { kind: 'dir', path: normalized.path } : { kind: 'file', path: normalized.path };
  }

  /** First directory of `path` (its last segment too when `isDir`) that the filter prunes. */
  private filteredPrefix(path: string, isDir: boolean): { dir: string; reason: string } | null {
    if (!this.filter) return null;
    const segments = path.split('/');
    const dirCount = isDir ? segments.length : segments.length - 1;
    // the common root folder itself is the project root, never pruned by project rules
    // (the root's own directory entry, e.g. "repo-sha/" in an archive, must not be matched against patterns like "/*")
    const start = this.filterRoot && segments[0] === this.filterRoot && (segments.length > 1 || isDir) ? 1 : 0;
    for (let i = start; i < dirCount; i++) {
      const full = segments.slice(0, i + 1).join('/');
      let reason = this.dirDecisions.get(full);
      if (reason === undefined) {
        reason = this.filter.dirReason(segments.slice(start, i + 1).join('/'));
        this.dirDecisions.set(full, reason);
      }
      if (reason) return { dir: `${full}/`, reason };
    }
    return null;
  }

  /**
   * Record one marker entry per pruned directory (content is never read). `reason` is the skip reason
   * stored on the marker: "pruned-directory" (dependency / VCS / cache, categorised by name) or the
   * filter's "build-output" / "ignore-rule".
   */
  addPruned(dirWithSlash: string, reason: string = PRUNED_DIRECTORY_SKIP_REASON): void {
    if (this.prunedSeen.has(dirWithSlash)) return;
    this.prunedSeen.add(dirWithSlash);
    this.files.push({ path: dirWithSlash, size: 0, content: null, skipReason: reason });
  }

  /** Record a file excluded by a rule without reading it (not counted against the limits). */
  addExcluded(path: string, size: number, reason: string): void {
    if (this.seen.has(path)) {
      this.duplicateCount++;
      return;
    }
    this.seen.add(path);
    this.excludedCount++;
    this.files.push({ path, size, content: null, skipReason: reason });
  }

  /**
   * Decide whether the content of a (normalized) file may be read.
   * Records a content-less entry for skipped files. Returns 'stop' when the
   * file-count cap is reached (the caller should stop iterating).
   */
  admit(path: string, declaredSize: number): ContentDecision {
    if (this.stopped) return 'stop';
    if (this.seen.has(path)) {
      this.duplicateCount++;
      return 'skipped';
    }
    const tooLarge = declaredSize > this.limits.maxFileBytes;
    // excluded files are recorded with their reason but never read and never counted
    // ("too-large" keeps precedence, as in the inventory's exclusion order)
    const excluded = !tooLarge && this.filter ? this.filter.fileReason(this.projectPath(path), declaredSize) : null;
    if (excluded) {
      this.addExcluded(path, declaredSize, excluded);
      return 'skipped';
    }
    if (this.countedFiles() >= this.limits.maxFiles) {
      this.truncate(
        `Stopped after ${this.limits.maxFiles} files (file-count limit); remaining ${this.sourceLabel} entries were not imported.`,
      );
      return 'stop';
    }
    if (tooLarge) {
      this.addSkipped(path, declaredSize, 'too-large');
      return 'skipped';
    }
    if (this.totalBytes + declaredSize > this.limits.maxTotalBytes) {
      if (!this.byteBudgetHit) {
        this.byteBudgetHit = true;
        this.truncated = true;
        this.warnings.push(
          `Total size limit of ${formatBytes(this.limits.maxTotalBytes)} reached; later files are listed but their content was not imported.`,
        );
      }
      this.addSkipped(path, declaredSize, 'limit-reached');
      return 'skipped';
    }
    return 'read';
  }

  /** Add a file whose content has been read (after `admit` returned 'read'). */
  addContent(path: string, content: Buffer): void {
    if (this.seen.has(path)) {
      this.duplicateCount++;
      return;
    }
    if (content.length > this.limits.maxFileBytes) {
      // The file grew between stat and read, or a size was misdeclared.
      this.addSkipped(path, content.length, 'too-large');
      return;
    }
    this.seen.add(path);
    this.totalBytes += content.length;
    this.files.push({ path, size: content.length, content });
  }

  /**
   * Account for a file that `admit` accepted but whose content arrives later (concurrent fetching): the
   * declared size counts against the byte budget and the file against the file-count cap right away.
   */
  reserve(path: string, declaredSize: number): void {
    if (this.seen.has(path)) {
      this.duplicateCount++;
      return;
    }
    this.seen.add(path);
    this.totalBytes += declaredSize;
    this.pending.set(path, this.files.length);
    this.files.push({ path, size: declaredSize, content: null, skipReason: 'pending' });
  }

  /** Paths reserved and still waiting for content. */
  get pendingPaths(): string[] {
    return [...this.pending.keys()];
  }

  /** Content of a reserved file (see `reserve`); the byte total is corrected to the actual size. */
  fillReserved(path: string, content: Buffer): void {
    const index = this.pending.get(path);
    if (index === undefined) return;
    this.pending.delete(path);
    const declared = this.files[index].size;
    if (content.length > this.limits.maxFileBytes) {
      this.totalBytes -= declared;
      this.files[index] = { path, size: content.length, content: null, skipReason: 'too-large' };
      return;
    }
    this.totalBytes += content.length - declared;
    this.files[index] = { path, size: content.length, content };
  }

  /** Record a file whose content is intentionally not imported. */
  addSkipped(path: string, size: number, reason: string): void {
    if (this.seen.has(path)) {
      this.duplicateCount++;
      return;
    }
    this.seen.add(path);
    this.files.push({ path, size, content: null, skipReason: reason });
  }

  /** Files counted against maxFiles (pruned-directory markers and rule-excluded files are not counted). */
  private countedFiles(): number {
    return this.files.length - this.prunedSeen.size - this.excludedCount;
  }

  /**
   * Produce the snapshot: strip one common top-level folder, sort by path for
   * determinism and fold aggregate warnings.
   */
  finish(
    fallbackRootName: string,
    options: { stripCommonRoot?: boolean } = {},
  ): Pick<RawSnapshot, 'files' | 'rootName' | 'warnings' | 'truncated'> {
    // a reserved file whose content never arrived is listed without content (callers normally fail instead)
    for (const index of this.pending.values()) this.files[index] = { ...this.files[index], skipReason: 'unreadable' };
    this.pending.clear();
    const root = options.stripCommonRoot === false ? null : commonRootFolder(this.files.map((f) => f.path));
    const files = root ? this.files.map((f) => ({ ...f, path: stripRoot(f.path, root) })) : [...this.files];
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    const warnings = [...this.warnings];
    if (this.unsafeCount > 0) {
      warnings.push(
        `Skipped ${this.unsafeCount} ${this.sourceLabel} entr${this.unsafeCount === 1 ? 'y' : 'ies'} with unsafe paths ` +
          `(absolute, drive letter, "..", or control characters): ${this.unsafeExamples.join(', ')}` +
          (this.unsafeCount > this.unsafeExamples.length ? ', ...' : '') +
          '. Nothing was written to disk.',
      );
    }
    if (this.duplicateCount > 0) {
      warnings.push(`Ignored ${this.duplicateCount} duplicate ${this.sourceLabel} entries (first occurrence kept).`);
    }
    return { files, rootName: root ?? fallbackRootName, warnings, truncated: this.truncated };
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes >= Number.MAX_SAFE_INTEGER) return 'unlimited';
  if (bytes >= 1_000_000_000) return `${Math.round(bytes / 100_000_000) / 10} GB`;
  if (bytes >= 1_000_000) return `${Math.round(bytes / 100_000) / 10} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 100) / 10} KB`;
  return `${bytes} bytes`;
}
