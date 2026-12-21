/**
 * Local directory ingestion (read-only). The root is resolved with realpath;
 * the walk uses lstat and NEVER follows symbolic links or junctions (they are
 * recorded with skipReason "symlink"). Special files (FIFOs, sockets, devices)
 * are never opened. Files are opened with O_NOFOLLOW where the platform
 * supports it, and re-checked with fstat after opening.
 *
 * Import-time exclusion (filter.ts): each directory's .gitignore (and the root
 * .codeatlasignore) is read before its children are visited, so ignored and
 * build-output folders are pruned without being listed, read or counted.
 */
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import type { ImportOptions, RawSnapshot } from './types.js';
import { ImportError, throwIfAborted } from './errors.js';
import { SnapshotCollector } from './collector.js';
import { ImportFilter, MAX_IGNORE_FILE_BYTES } from './filter.js';
import { MAX_PATH_DEPTH } from './paths.js';

const OPEN_FLAGS = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);

async function readRegularFile(absPath: string, maxBytes: number): Promise<Buffer | 'not-regular' | 'too-large'> {
  const handle = await fs.open(absPath, OPEN_FLAGS);
  try {
    const st = await handle.stat();
    if (!st.isFile()) return 'not-regular';
    if (st.size > maxBytes) return 'too-large';
    // Read at most maxBytes + 1 so growth after stat is detected without unbounded reads.
    const buffer = Buffer.alloc(Math.min(st.size, maxBytes) + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset > maxBytes) return 'too-large';
    return buffer.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

/**
 * Best-effort, read-only provenance: the checked-out commit of a git working
 * tree (reads .git/HEAD and refs; never runs git). Returns nulls on any doubt.
 */
export async function readLocalGitHead(root: string): Promise<{ commitSha: string | null; ref: string | null }> {
  const none = { commitSha: null, ref: null };
  try {
    const gitDir = path.join(root, '.git');
    const st = await fs.lstat(gitDir);
    if (!st.isDirectory()) return none;
    const head = (await readSmall(path.join(gitDir, 'HEAD'))).trim();
    if (/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(head)) return { commitSha: head, ref: null };
    const m = /^ref: (refs\/heads\/[A-Za-z0-9._\/-]{1,200})$/.exec(head);
    if (!m || m[1].includes('..')) return none;
    const refName = m[1];
    const branch = refName.slice('refs/heads/'.length);
    try {
      const sha = (await readSmall(path.join(gitDir, ...refName.split('/')))).trim();
      if (/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha)) return { commitSha: sha, ref: branch };
    } catch {
      // fall through to packed-refs
    }
    const packed = await readSmall(path.join(gitDir, 'packed-refs'));
    for (const line of packed.split('\n')) {
      const [sha, name] = line.trim().split(' ');
      if (name === refName && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha ?? '')) return { commitSha: sha, ref: branch };
    }
    return { commitSha: null, ref: branch };
  } catch {
    return none;
  }
}

/** Text of a regular, reasonably small ignore file (never follows links); null otherwise. */
async function readIgnoreFile(absPath: string): Promise<string | null> {
  try {
    const st = await fs.lstat(absPath);
    if (!st.isFile() || st.size > MAX_IGNORE_FILE_BYTES) return null;
    const content = await readRegularFile(absPath, MAX_IGNORE_FILE_BYTES);
    return Buffer.isBuffer(content) ? content.toString('utf8') : null;
  } catch {
    return null;
  }
}

async function readSmall(file: string): Promise<string> {
  const st = await fs.lstat(file);
  if (!st.isFile() || st.size > 1_000_000) throw new Error('unexpected git metadata file');
  return fs.readFile(file, 'utf8');
}

function folderNotReadable(): ImportError {
  return new ImportError(
    'path-not-found',
    'The folder does not exist or cannot be read.',
    'Check the path (absolute path on this computer) and folder permissions.',
    404,
  );
}

export async function importLocalDirectory(dir: string, opts: ImportOptions): Promise<RawSnapshot> {
  const { limits, signal } = opts;
  throwIfAborted(signal);

  let root: string;
  try {
    root = await fs.realpath(path.resolve(dir));
  } catch {
    throw folderNotReadable();
  }
  const rootStat = await fs.stat(root);
  if (!rootStat.isDirectory()) {
    throw new ImportError('not-a-directory', 'The path is not a folder.', 'Choose a project folder, not a file.');
  }

  const collector = new SnapshotCollector(limits, 'folder');
  const filter = opts.applyExclusionRules === false ? null : new ImportFilter(opts.ignorePatterns ?? []);
  collector.setFilter(filter);
  let entriesSeen = 0;
  // Iterative depth-first walk; relative POSIX paths.
  const stack: string[] = [''];

  walk: while (stack.length > 0) {
    const rel = stack.pop()!;
    const abs = rel ? path.join(root, ...rel.split('/')) : root;
    let names: string[];
    try {
      names = (await fs.readdir(abs)).sort();
    } catch {
      if (!rel) throw folderNotReadable();
      // listed with its reason, so the project can say which folder is missing
      collector.addPruned(`${rel}/`, 'unreadable');
      continue;
    }
    if (filter) {
      // build/out/target/coverage: decided once the directory's own listing is known
      const buildReason = rel ? filter.conditionalBuildReason(rel, names) : null;
      if (buildReason) {
        collector.addPruned(`${rel}/`, buildReason);
        continue;
      }
      filter.noteDirectoryListing(rel, names);
      // this directory's ignore rules apply before any of its children is checked
      for (const ignoreName of rel ? ['.gitignore'] : ['.gitignore', '.codeatlasignore']) {
        if (!names.includes(ignoreName)) continue;
        const text = await readIgnoreFile(path.join(abs, ignoreName));
        if (text !== null) filter.addIgnoreFile(rel ? `${rel}/${ignoreName}` : ignoreName, text);
      }
    }
    const subdirs: string[] = [];
    for (const name of names) {
      throwIfAborted(signal);
      entriesSeen++;
      if (entriesSeen > limits.maxArchiveEntries) {
        collector.truncate(
          `The folder has more than ${limits.maxArchiveEntries} entries (entry limit); the rest was not imported.`,
        );
        break walk;
      }
      const childRel = rel ? `${rel}/${name}` : name;
      const childAbs = path.join(abs, name);
      let st;
      try {
        st = await fs.lstat(childAbs);
      } catch {
        const decision = collector.checkPath(childRel);
        if (decision.kind === 'file') collector.addSkipped(decision.path, 0, 'unreadable');
        continue;
      }
      if (st.isSymbolicLink()) {
        const decision = collector.checkPath(childRel);
        if (decision.kind === 'file') collector.addSkipped(decision.path, st.size, 'symlink');
        continue;
      }
      if (st.isDirectory()) {
        const decision = collector.checkPath(childRel, true);
        if (decision.kind !== 'dir') continue;
        if (childRel.split('/').length < MAX_PATH_DEPTH) subdirs.push(childRel);
        else collector.addPruned(`${childRel}/`, 'too-deep');
        continue;
      }
      const decision = collector.checkPath(childRel);
      if (decision.kind !== 'file') continue;
      if (!st.isFile()) {
        collector.addSkipped(decision.path, 0, 'special-file');
        continue;
      }
      const admit = collector.admit(decision.path, st.size);
      if (admit === 'stop') break walk;
      if (admit === 'skipped') continue;
      try {
        const content = await readRegularFile(childAbs, limits.maxFileBytes);
        if (content === 'not-regular') collector.addSkipped(decision.path, st.size, 'special-file');
        else if (content === 'too-large') collector.addSkipped(decision.path, st.size, 'too-large');
        else collector.addContent(decision.path, content);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        // ELOOP: the entry became a symlink after lstat (O_NOFOLLOW refused it).
        collector.addSkipped(decision.path, st.size, code === 'ELOOP' ? 'symlink' : 'unreadable');
      }
    }
    // Push in reverse so directories are visited in sorted order.
    for (let i = subdirs.length - 1; i >= 0; i--) stack.push(subdirs[i]);
  }

  const git = await readLocalGitHead(root);
  const result = collector.finish(path.basename(root) || 'project', { stripCommonRoot: false });
  return {
    ...result,
    commitSha: git.commitSha,
    resolvedRef: git.ref,
    sourceLinkBase: null,
  };
}
