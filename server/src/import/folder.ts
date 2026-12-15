/**
 * Browser folder upload ingestion: files arrive with their webkitRelativePath
 * (e.g. "my-project/src/index.ts"). Paths are untrusted and validated exactly
 * like archive entry names; nothing is written to disk.
 *
 * Every path is known up front, so the import-time exclusion rules (filter.ts:
 * ignore patterns, .gitignore / .codeatlasignore, build-output defaults) are
 * prepared before any file is admitted.
 *
 * Big uploads: files stored by the upload route come with a lazy `read()` and a declared
 * size, so only admitted files are read into memory (bounded by maxTotalBytes), never the
 * whole upload.
 */
import type { ImportOptions, RawSnapshot } from './types.js';
import { throwIfAborted } from './errors.js';
import { SnapshotCollector } from './collector.js';
import { ImportFilter, MAX_IGNORE_FILE_BYTES, isIgnoreFilePath } from './filter.js';
import { commonRootFolder, normalizeEntryPath, stripRoot } from './paths.js';

export interface UploadedFile {
  relativePath: string;
  /** file bytes; not touched when `read` is given (it may be a lazy accessor) */
  content: Buffer;
  /** declared size: required with `read`; for a file whose content was not stored; else content.length */
  size?: number;
  /** lazy reader, called only when the file is admitted by the limits and exclusion rules */
  read?: () => Promise<Buffer>;
  /** set when the content was intentionally not stored by the upload route (e.g. "secret-file") */
  skipReason?: string;
}

const declaredSize = (f: UploadedFile): number =>
  f.read ? (Number.isFinite(f.size) && Number(f.size) >= 0 ? Number(f.size) : 0) : Buffer.isBuffer(f.content) ? f.content.length : Buffer.byteLength(String(f.content ?? ''));

const contentOf = async (f: UploadedFile): Promise<Buffer> =>
  f.read ? f.read() : Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content ?? '');

export async function importUploadedFileList(files: UploadedFile[], opts: ImportOptions): Promise<RawSnapshot> {
  const { limits, signal } = opts;
  const collector = new SnapshotCollector(limits, 'upload');
  const considered = files.slice(0, Math.min(files.length, limits.maxArchiveEntries));
  /** ignore files read while preparing the rules (re-used when the file itself is imported) */
  const readCache = new Map<UploadedFile, Buffer>();

  if (opts.applyExclusionRules !== false) {
    const filePaths: string[] = [];
    for (const file of considered) {
      const n = normalizeEntryPath(file.relativePath);
      if (n.ok && !n.isDir && n.path) filePaths.push(n.path);
    }
    const root = commonRootFolder(filePaths);
    const rel = (p: string) => (root ? stripRoot(p, root) : p);
    const filter = new ImportFilter(opts.ignorePatterns ?? [], filePaths.map(rel));
    const ignoreFiles = considered
      .map((f) => ({ f, n: normalizeEntryPath(f.relativePath) }))
      .filter(({ f, n }) => n.ok && !n.isDir && !f.skipReason && isIgnoreFilePath(rel(n.path)) && (f.read || Buffer.isBuffer(f.content)) && declaredSize(f) <= MAX_IGNORE_FILE_BYTES)
      .map(({ f, n }) => ({ f, path: rel((n as { path: string }).path) }))
      .sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
    for (const g of ignoreFiles) {
      throwIfAborted(signal);
      const content = await contentOf(g.f);
      if (content.length > MAX_IGNORE_FILE_BYTES) continue;
      readCache.set(g.f, content);
      filter.addIgnoreFile(g.path, content.toString('utf8'));
    }
    collector.setFilter(filter, root);
  }

  let seen = 0;
  for (const file of files) {
    throwIfAborted(signal);
    seen++;
    if (seen > limits.maxArchiveEntries) {
      collector.truncate(
        `The upload has more than ${limits.maxArchiveEntries} files (entry limit); remaining files were not imported.`,
      );
      break;
    }
    const decision = collector.checkPath(file.relativePath);
    if (decision.kind !== 'file') continue;
    if (file.skipReason) {
      collector.addExcluded(decision.path, Number.isFinite(file.size) ? Number(file.size) : 0, file.skipReason);
      continue;
    }
    const admit = collector.admit(decision.path, declaredSize(file));
    if (admit === 'stop') break;
    if (admit === 'skipped') continue;
    const content = readCache.get(file) ?? (await contentOf(file));
    collector.addContent(decision.path, content);
  }

  const result = collector.finish('upload');
  return { ...result, commitSha: null, resolvedRef: null, sourceLinkBase: null };
}
