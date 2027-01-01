/**
 * ZIP ingestion (BRD FR-02, §17): entries are streamed into memory only —
 * nothing from the archive is ever written to disk, so path traversal cannot
 * escape anything. Defenses:
 *  - entry names validated (absolute, drive letters, "..", backslash traversal, NUL)
 *  - symlink entries recorded but never followed or read
 *  - entry / file / byte caps from config.limits (truncation is reported)
 *  - compression-bomb detection (ratio check + actual-vs-declared size check)
 *
 * Two passes over one open archive: the central directory is listed first (names and declared sizes
 * only), so the common top-level folder, the manifests and the .gitignore / .codeatlasignore files are
 * known before any other content is read; then entries are admitted in archive order with the
 * import-time exclusion rules (filter.ts) applied — ignored and build-output folders never spend the
 * file / byte budgets.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import yauzl from 'yauzl';
import type { Entry, ZipFile } from 'yauzl';
import type { ImportOptions, RawSnapshot } from './types.js';
import { ImportError, canceledError, throwIfAborted } from './errors.js';
import { SnapshotCollector, formatBytes } from './collector.js';
import { ImportFilter, MAX_IGNORE_FILE_BYTES, MAX_IMPORT_IGNORE_FILES, isIgnoreFilePath } from './filter.js';
import { commonRootFolder, normalizeEntryPath, stripRoot } from './paths.js';

/** Entries smaller than this are not subject to the compression-ratio check. */
const RATIO_CHECK_MIN_BYTES = 1_048_576;

const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const S_IFDIR = 0o040000;

/** yauzl exposes this helper at runtime, but @types/yauzl does not declare it. */
type FileNameDecoder = (
  generalPurposeBitFlag: number,
  fileNameBuffer: Buffer,
  extraFields: Array<{ id: number; data: Buffer }>,
  strictFileNames: boolean,
) => string;

/** Raw (undecoded) fields that yauzl sets when decodeStrings is false. */
interface RawEntryFields {
  fileNameRaw: Buffer;
}

function decodeEntryName(entry: Entry): string {
  const decoder = (yauzl as unknown as { getFileNameLowLevel: FileNameDecoder }).getFileNameLowLevel;
  const raw = (entry as unknown as RawEntryFields).fileNameRaw;
  // strictFileNames=false converts backslashes to "/" so "..\\x" is caught as traversal.
  return decoder(entry.generalPurposeBitFlag, raw, entry.extraFields ?? [], false);
}

/** Unix file type from the upper 16 bits of the external attributes. */
export function unixFileType(externalFileAttributes: number): number {
  return ((externalFileAttributes >>> 16) & S_IFMT) >>> 0;
}

function openZip(zipPath: string): Promise<ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(
      zipPath,
      // autoClose false: entries are listed first and read afterwards; the caller closes the archive
      { lazyEntries: true, autoClose: false, decodeStrings: false, validateEntrySizes: true, strictFileNames: false },
      (err, zip) => (err || !zip ? reject(err ?? new Error('could not open archive')) : resolve(zip)),
    );
  });
}

/** `cause` is for the log: what the reader of the archive reports is of no use to somebody who only made a ZIP file. */
function invalidArchive(cause?: unknown): ImportError {
  const error = new ImportError(
    'invalid-archive',
    'This is not a ZIP file, or it is damaged.',
    'Make the ZIP file again from the project folder, without a password, and add that one.',
  );
  error.cause = cause;
  return error;
}

function bombError(detail: string): ImportError {
  return new ImportError(
    'archive-bomb',
    `The archive was rejected because it looks like a compression bomb: ${detail}.`,
    'Re-create the archive with normal compression or upload the folder instead. If you trust this archive and it contains very compressible files, raise CODEATLAS_MAX_COMPRESSION_RATIO.',
  );
}

/** Read one entry fully into memory, enforcing the declared size. */
function readEntry(zip: ZipFile, entry: Entry, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => {
      if (err || !stream) return reject(err ?? new Error('could not read entry'));
      const chunks: Buffer[] = [];
      let received = 0;
      let settled = false;
      const fail = (e: unknown) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        stream.destroy();
        reject(e);
      };
      const onAbort = () => fail(canceledError());
      signal?.addEventListener('abort', onAbort, { once: true });
      stream.on('data', (chunk: Buffer) => {
        received += chunk.length;
        if (received > entry.uncompressedSize) {
          fail(bombError('an entry expanded beyond its declared size'));
          return;
        }
        chunks.push(chunk);
      });
      stream.on('error', (e: Error) => {
        // yauzl's own size assertion ("too many bytes in the stream") also lands here.
        fail(/too many bytes|too few bytes/i.test(e.message) ? bombError('entry size does not match its header') : e);
      });
      stream.on('end', () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        resolve(Buffer.concat(chunks, received));
      });
    });
  });
}

interface ListedEntry {
  entry: Entry;
  name: string;
  fileType: number;
}

/** Read the central directory (up to `maxEntries` entries) without reading any content. */
function listEntries(zip: ZipFile, maxEntries: number, signal?: AbortSignal): Promise<{ entries: ListedEntry[]; entryCapHit: boolean }> {
  return new Promise((resolve, reject) => {
    const entries: ListedEntry[] = [];
    let settled = false;
    const done = (err?: unknown, entryCapHit = false) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      zip.removeAllListeners('entry');
      zip.removeAllListeners('end');
      if (err) reject(err);
      else resolve({ entries, entryCapHit });
    };
    const onAbort = () => done(canceledError());
    signal?.addEventListener('abort', onAbort, { once: true });
    zip.on('entry', (entry: Entry) => {
      if (settled) return;
      if (entries.length >= maxEntries) {
        done(undefined, true);
        return;
      }
      try {
        entries.push({ entry, name: decodeEntryName(entry), fileType: unixFileType(entry.externalFileAttributes) });
      } catch (e) {
        done(e);
        return;
      }
      zip.readEntry();
    });
    zip.on('end', () => done());
    zip.on('error', (err: Error) => done(err));
    zip.readEntry();
  });
}

/**
 * Import a ZIP archive from disk. The archive file itself is not modified or
 * deleted (the caller owns its lifetime).
 */
export async function importZipFile(zipPath: string, opts: ImportOptions): Promise<RawSnapshot> {
  const { limits, signal } = opts;
  throwIfAborted(signal);

  let stat;
  try {
    stat = await fs.stat(zipPath);
  } catch {
    throw new ImportError('archive-missing', 'The uploaded archive could not be found.', 'Upload the ZIP file again.');
  }
  if (!stat.isFile()) throw invalidArchive();
  if (stat.size > limits.maxUploadBytes) {
    throw new ImportError(
      'archive-too-large',
      `The archive is ${formatBytes(stat.size)}, above the ${formatBytes(limits.maxUploadBytes)} upload limit.`,
      'Remove large data/build folders from the archive, or raise CODEATLAS_MAX_UPLOAD_BYTES.',
      413,
    );
  }

  let zip: ZipFile;
  try {
    zip = await openZip(zipPath);
  } catch (e) {
    throw invalidArchive(e);
  }

  const collector = new SnapshotCollector(limits, 'archive');
  const mapError = (err: unknown): ImportError =>
    err instanceof ImportError ? err : invalidArchive(err);

  try {
    // Pass 1: list the central directory (no content is read).
    const { entries, entryCapHit } = await listEntries(zip, limits.maxArchiveEntries, signal);

    // Prepare the import-time exclusion rules from the complete listing.
    if (opts.applyExclusionRules !== false) {
      const filePaths: string[] = [];
      for (const e of entries) {
        if (e.fileType === S_IFDIR) continue;
        const n = normalizeEntryPath(e.name);
        if (n.ok && !n.isDir && n.path) filePaths.push(n.path);
      }
      const root = commonRootFolder(filePaths);
      const rel = (p: string) => (root ? stripRoot(p, root) : p);
      const filter = new ImportFilter(opts.ignorePatterns ?? [], filePaths.map(rel));
      const ignoreEntries: { entry: Entry; path: string }[] = [];
      for (const e of entries) {
        if (e.fileType === S_IFDIR || e.fileType === S_IFLNK) continue;
        const n = normalizeEntryPath(e.name);
        if (!n.ok || n.isDir || !isIgnoreFilePath(rel(n.path))) continue;
        if (e.entry.isEncrypted() || (e.entry.compressionMethod !== 0 && e.entry.compressionMethod !== 8)) continue;
        if (e.entry.uncompressedSize > MAX_IGNORE_FILE_BYTES) continue;
        ignoreEntries.push({ entry: e.entry, path: rel(n.path) });
      }
      ignoreEntries.sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
      // The content is not kept: only what pass 2 admits may stay in memory, because only that counts against the limits.
      for (const g of ignoreEntries.slice(0, MAX_IMPORT_IGNORE_FILES)) {
        throwIfAborted(signal);
        const content = await readEntry(zip, g.entry, signal);
        filter.addIgnoreFile(g.path, content.toString('utf8'));
      }
      collector.setFilter(filter, root);
    }

    // Pass 2: admit and read entries in archive order.
    for (const { entry, name, fileType } of entries) {
      throwIfAborted(signal);
      const decision = collector.checkPath(name, fileType === S_IFDIR);
      if (decision.kind !== 'file') continue;

      // Compression-bomb defense runs before any other decision about the entry.
      if (entry.uncompressedSize > RATIO_CHECK_MIN_BYTES) {
        const ratio = entry.compressedSize > 0 ? entry.uncompressedSize / entry.compressedSize : Infinity;
        if (ratio > limits.maxCompressionRatio) {
          throw bombError(
            `an entry declares ${formatBytes(entry.uncompressedSize)} from ${formatBytes(entry.compressedSize)} ` +
              `(ratio above ${limits.maxCompressionRatio}:1)`,
          );
        }
      }

      if (fileType === S_IFLNK) {
        collector.addSkipped(decision.path, entry.uncompressedSize, 'symlink');
        continue;
      }
      if (entry.isEncrypted()) {
        collector.addSkipped(decision.path, entry.uncompressedSize, 'encrypted');
        continue;
      }
      if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
        collector.addSkipped(decision.path, entry.uncompressedSize, 'unsupported-compression');
        continue;
      }

      const admit = collector.admit(decision.path, entry.uncompressedSize);
      if (admit === 'stop') break;
      if (admit === 'skipped') continue;

      const content = await readEntry(zip, entry, signal);
      collector.addContent(decision.path, content);
      if (collector.isStopped) break;
    }
    if (entryCapHit && !collector.isStopped) {
      collector.truncate(
        `The archive has more than ${limits.maxArchiveEntries} entries (entry limit); remaining entries were not imported.`,
      );
    }
  } catch (err) {
    throw mapError(err);
  } finally {
    zip.close();
  }

  const result = collector.finish(path.basename(zipPath).replace(/\.zip$/i, '') || 'archive');
  return { ...result, commitSha: null, resolvedRef: null, sourceLinkBase: null };
}
