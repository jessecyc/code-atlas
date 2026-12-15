/**
 * GitHub sub-folder import WITHOUT downloading the whole repository archive (BRD FR-02, section 16).
 *
 * When a GitHub import is scoped to a sub-folder, the folder's files are listed from the git tree and only
 * those files are fetched:
 *   1. list: GET api.github.com/repos/<o>/<r>/git/trees/<commit>?recursive=1. When GitHub truncates that
 *      listing (very large repositories), the folder's own tree is found by walking the path one level at a
 *      time (non-recursive listings) and listed recursively instead; if that is truncated too, the caller
 *      downloads the archive. A folder missing from a complete listing fails right away with the usual
 *      "not found" / "is a file" error (no archive download).
 *   2. prune before fetching, with the same rules as an archive import: dependency / VCS / cache folders,
 *      build output, ignore rules (project patterns, the .gitignore files of the folder AND of its parent
 *      folders, the root .codeatlasignore), secret-named and binary files; then the file-count, per-file and
 *      total byte limits (SnapshotCollector). Symlinks are recorded, never followed; submodules are skipped.
 *   3. fetch (bounded concurrency, PARTIAL_CONCURRENCY), each file at most its declared tree size:
 *        public  -> https://raw.githubusercontent.com/<o>/<r>/<commit>/<path>   (NEVER with the token)
 *        private -> https://api.github.com/repos/<o>/<r>/git/blobs/<blob sha>  (base64; token sent to
 *                   api.github.com only)
 *      5xx / 429 / secondary-rate-limit answers and network errors are retried with backoff (Retry-After is
 *      honoured, capped). A file whose size differs from the tree's size is a failure.
 *
 * Planned fallbacks to the archive (returned as `{ fallback }`): more files than
 * limits.githubPartialMaxFiles, a truncated listing, or (private repositories) fewer API requests left in
 * the hour than files to fetch. Any other failure is thrown; the caller then downloads the archive and says
 * so in a warning. Cancellation and deadlines come from `signal`.
 *
 * The token is only ever put on requests to api.github.com (`apiHeaders`); raw.githubusercontent.com is
 * contacted with plain headers. Errors never contain the token.
 */
import type { ImportOptions, RawSnapshot } from './types.js';
import { ImportError, safeLabel } from './errors.js';
import { SnapshotCollector } from './collector.js';
import { ImportFilter, MAX_IGNORE_FILE_BYTES, MAX_IMPORT_IGNORE_FILES, isIgnoreFilePath } from './filter.js';
import { findPrunedPrefix } from './paths.js';
import { readBodyBuffer, safeGet, type HttpResponse, type HttpTransport } from './net.js';
import { subdirMissingError } from './subdir.js';

/** parallel requests while fetching a folder's files */
export const PARTIAL_CONCURRENCY = 8;
/** attempts per request (1 + retries) */
export const PARTIAL_MAX_ATTEMPTS = 4;
/** a recursive tree listing is at most ~7 MB on GitHub; anything far larger is refused */
const TREE_BODY_LIMIT = 64_000_000;
/** never wait longer than this for a Retry-After */
const MAX_RETRY_AFTER_MS = 20_000;
/** API requests kept in reserve (private repositories fetch one blob per API request) */
const RATE_LIMIT_MARGIN = 50;
const SHA_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const USER_AGENT = 'CodeAtlas-local';

export interface PartialFetchInput {
  owner: string;
  repo: string;
  /** resolved commit SHA */
  sha: string;
  /** normalized sub-folder (repository-relative) */
  subdir: string;
  /** private repositories are fetched through the API blobs endpoint (with the token) */
  isPrivate: boolean;
  /** read-only token; sent to api.github.com only */
  token?: string;
  signal: AbortSignal;
  transport: HttpTransport;
  opts: ImportOptions;
  /** first retry delay (tests use 1 ms) */
  retryBaseMs?: number;
}

export type PartialFallback = 'too-many-files' | 'tree-truncated' | 'rate-limit-budget';

/** `snapshot` paths are repository-relative (not yet scoped to the sub-folder). */
export type PartialResult = { snapshot: RawSnapshot; fetched: number } | { fallback: PartialFallback };

/** A failure of the partial download (the caller falls back to the archive). The message is safe to show. */
export class PartialFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PartialFetchError';
  }
}

class RetryableError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number | null,
  ) {
    super(message);
    this.name = 'RetryableError';
  }
}

interface TreeEntry {
  /** repository-relative path (as listed by GitHub) */
  path: string;
  type: 'blob' | 'tree' | 'commit';
  mode: string;
  sha: string;
  size: number | null;
}

interface TreeListing {
  entries: TreeEntry[];
  truncated: boolean;
  rateRemaining: number | null;
}

const enc = encodeURIComponent;
const encodePath = (p: string) => p.split('/').map(enc).join('/');

function header(res: HttpResponse, name: string): string | undefined {
  const v = res.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function apiHeaders(token: string | undefined) {
  return (url: URL): Record<string, string> => {
    const headers: Record<string, string> = {
      'User-Agent': USER_AGENT,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    // credentials only for the API host (never for a redirect elsewhere)
    if (token && url.hostname === 'api.github.com') headers.Authorization = `Bearer ${token}`;
    return headers;
  };
}

/** plain headers for raw.githubusercontent.com: never credentials, whatever the host */
function rawHeaders(): Record<string, string> {
  return { 'User-Agent': USER_AGENT, Accept: 'application/octet-stream' };
}

/** Classify a non-200 answer: retryable (5xx, 429, secondary rate limit) or a failure. Drains the body. */
function statusFailure(res: HttpResponse, what: string): Error {
  res.body.resume();
  const status = res.status;
  const retryAfter = Number(header(res, 'retry-after'));
  const retryAfterMs = Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter * 1000 : null;
  if (status === 429 || status >= 500 || (status === 403 && retryAfterMs !== null)) {
    return new RetryableError(`GitHub answered HTTP ${status} for ${what}`, retryAfterMs);
  }
  if (status === 403 && header(res, 'x-ratelimit-remaining') === '0') {
    return new PartialFetchError('the GitHub API rate limit is reached');
  }
  return new PartialFetchError(`GitHub answered HTTP ${status} for ${what}`);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Run `op` with retries on retryable answers and network errors (not on refusals, size errors or aborts). */
async function withRetry<T>(op: () => Promise<T>, signal: AbortSignal, baseMs: number): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await op();
    } catch (e) {
      if (signal.aborted) throw e;
      const retryable = e instanceof RetryableError || !(e instanceof ImportError || e instanceof PartialFetchError);
      if (!retryable || attempt >= PARTIAL_MAX_ATTEMPTS) {
        if (e instanceof RetryableError) throw new PartialFetchError(`${e.message} (after ${attempt} attempts)`);
        throw e;
      }
      const hinted = e instanceof RetryableError ? e.retryAfterMs : null;
      const delay = hinted !== null ? Math.min(hinted, MAX_RETRY_AFTER_MS) : baseMs * 2 ** (attempt - 1) * (1 + Math.random() * 0.25);
      await sleep(delay, signal);
    }
  }
}

/** Map `items` with at most `limit` calls in flight; the first failure stops the rest and is rethrown. */
export async function mapPool<T, R>(items: T[], limit: number, signal: AbortSignal, fn: (item: T, signal: AbortSignal) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  const stop = new AbortController();
  const combined = AbortSignal.any([signal, stop.signal]);
  let next = 0;
  let failed = false;
  let failure: unknown = null;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i], combined);
      } catch (e) {
        if (!failed) {
          failed = true;
          failure = e;
          stop.abort();
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  if (failed) throw failure;
  return results;
}

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

async function apiGet(input: PartialFetchInput, apiPath: string, signal: AbortSignal, what: string): Promise<HttpResponse> {
  const res = await safeGet(`https://api.github.com${apiPath}`, { signal, transport: input.transport, headersFor: apiHeaders(input.token) });
  if (res.status !== 200) throw statusFailure(res, what);
  return res;
}

function parseEntries(raw: unknown): TreeEntry[] {
  if (!Array.isArray(raw)) throw new PartialFetchError('GitHub returned an unreadable folder listing');
  const out: TreeEntry[] = [];
  for (const item of raw) {
    const e = item as { path?: unknown; type?: unknown; mode?: unknown; sha?: unknown; size?: unknown };
    if (typeof e.path !== 'string' || !e.path || (e.type !== 'blob' && e.type !== 'tree' && e.type !== 'commit')) continue;
    if (typeof e.sha !== 'string' || !SHA_RE.test(e.sha)) throw new PartialFetchError('GitHub returned an unexpected object id');
    out.push({
      path: e.path,
      type: e.type,
      mode: typeof e.mode === 'string' ? e.mode : '',
      sha: e.sha,
      size: typeof e.size === 'number' && Number.isFinite(e.size) && e.size >= 0 ? e.size : null,
    });
  }
  return out;
}

async function getTree(input: PartialFetchInput, treeish: string, recursive: boolean): Promise<TreeListing> {
  const apiPath = `/repos/${enc(input.owner)}/${enc(input.repo)}/git/trees/${enc(treeish)}${recursive ? '?recursive=1' : ''}`;
  return withRetry(
    async () => {
      const res = await apiGet(input, apiPath, input.signal, 'the folder listing');
      const remaining = Number(header(res, 'x-ratelimit-remaining'));
      const text = (await readBodyBuffer(res.body, TREE_BODY_LIMIT, () => new PartialFetchError('the folder listing is too large'))).toString('utf8');
      let json: { tree?: unknown; truncated?: unknown };
      try {
        json = JSON.parse(text) as { tree?: unknown; truncated?: unknown };
      } catch {
        throw new PartialFetchError('GitHub returned an unreadable folder listing');
      }
      return { entries: parseEntries(json?.tree), truncated: json?.truncated === true, rateRemaining: Number.isFinite(remaining) ? remaining : null };
    },
    input.signal,
    input.retryBaseMs ?? 500,
  );
}

const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** .gitignore files of the sub-folder's parent folders and the root .codeatlasignore (repository-relative). */
function isAncestorIgnoreFile(p: string, subdir: string): boolean {
  if (p === '.codeatlasignore') return true;
  const slash = p.lastIndexOf('/');
  const dir = slash >= 0 ? p.slice(0, slash) : '';
  const name = slash >= 0 ? p.slice(slash + 1) : p;
  return name === '.gitignore' && (dir === '' || subdir.startsWith(`${dir}/`));
}

interface FolderListing {
  /** entries inside the sub-folder (repository-relative paths, sorted) */
  entries: TreeEntry[];
  /** ignore files of the parent folders and the root */
  ancestorIgnores: TreeEntry[];
  rateRemaining: number | null;
}

async function listFolder(input: PartialFetchInput): Promise<FolderListing | { fallback: PartialFallback }> {
  const { subdir } = input;
  const prefix = `${subdir}/`;
  const full = await getTree(input, input.sha, true);
  if (!full.truncated) {
    const node = full.entries.find((e) => e.path === subdir);
    if (!node || node.type !== 'tree') throw subdirMissingError(subdir, full.entries.map((e) => ({ path: e.path, dir: e.type !== 'blob' })));
    return {
      entries: full.entries.filter((e) => e.path.startsWith(prefix)).sort(byPath),
      ancestorIgnores: full.entries.filter((e) => e.type === 'blob' && isAncestorIgnoreFile(e.path, subdir)),
      rateRemaining: full.rateRemaining,
    };
  }

  // very large repository: walk to the folder one level at a time, then list only the folder
  let treeish = input.sha;
  let dir = '';
  let rate = full.rateRemaining;
  const ancestorIgnores: TreeEntry[] = [];
  for (const segment of subdir.split('/')) {
    const level = await getTree(input, treeish, false);
    rate = level.rateRemaining ?? rate;
    const at = (name: string) => (dir ? `${dir}/${name}` : name);
    for (const e of level.entries) {
      const p = at(e.path);
      if (e.type === 'blob' && isAncestorIgnoreFile(p, subdir)) ancestorIgnores.push({ ...e, path: p });
    }
    const next = level.entries.find((e) => e.path === segment);
    if (!next || next.type !== 'tree') {
      if (level.truncated) return { fallback: 'tree-truncated' };
      throw subdirMissingError(subdir, level.entries.map((e) => ({ path: at(e.path), dir: e.type !== 'blob' })));
    }
    treeish = next.sha;
    dir = at(segment);
  }
  const sub = await getTree(input, treeish, true);
  if (sub.truncated) return { fallback: 'tree-truncated' };
  return {
    entries: sub.entries.map((e) => ({ ...e, path: `${prefix}${e.path}` })).sort(byPath),
    ancestorIgnores,
    rateRemaining: sub.rateRemaining ?? rate,
  };
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

function sizeMismatch(path: string): PartialFetchError {
  return new PartialFetchError(`"${safeLabel(path, 160)}" did not match the size GitHub listed for it`);
}

/** Fetch one file (public: raw.githubusercontent.com without credentials; private: API blob with the token). */
async function fetchFile(input: PartialFetchInput, file: { path: string; sha: string; size: number }, signal: AbortSignal): Promise<Buffer> {
  return withRetry(
    async () => {
      if (!input.isPrivate) {
        const url = `https://raw.githubusercontent.com/${enc(input.owner)}/${enc(input.repo)}/${input.sha}/${encodePath(file.path)}`;
        const res = await safeGet(url, { signal, transport: input.transport, headersFor: rawHeaders });
        if (res.status !== 200) throw statusFailure(res, 'a file');
        const buf = await readBodyBuffer(res.body, file.size, () => sizeMismatch(file.path));
        if (buf.length !== file.size) throw sizeMismatch(file.path);
        return buf;
      }
      const res = await apiGet(input, `/repos/${enc(input.owner)}/${enc(input.repo)}/git/blobs/${file.sha}`, signal, 'a file');
      // base64 (4/3) with a line break every 60 characters, plus the JSON envelope
      const maxJson = Math.ceil((file.size * 4) / 3) + Math.ceil(file.size / 40) + 16_384;
      const text = (await readBodyBuffer(res.body, maxJson, () => sizeMismatch(file.path))).toString('utf8');
      let blob: { content?: unknown; encoding?: unknown };
      try {
        blob = JSON.parse(text) as { content?: unknown; encoding?: unknown };
      } catch {
        throw new PartialFetchError('GitHub returned an unreadable file');
      }
      if (blob?.encoding !== 'base64' || typeof blob.content !== 'string') throw new PartialFetchError('GitHub returned a file in an unexpected encoding');
      const buf = Buffer.from(blob.content.replace(/\s+/g, ''), 'base64');
      if (buf.length !== file.size) throw sizeMismatch(file.path);
      return buf;
    },
    signal,
    input.retryBaseMs ?? 500,
  );
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Import only the files of `input.subdir`. Returns a snapshot with repository-relative paths (the caller
 * scopes it to the folder), or a planned fallback. Throws subdir-not-found / subdir-not-folder ImportErrors
 * (definitive), PartialFetchError or other errors (the caller downloads the archive instead), or the abort
 * reason when `signal` fires.
 */
export async function fetchSubdirFiles(input: PartialFetchInput): Promise<PartialResult> {
  const { opts, signal } = input;
  const limits = opts.limits;
  const listing = await listFolder(input);
  if ('fallback' in listing) return listing;

  // dependency / VCS / cache folders are never fetched; past the cap the archive is cheaper
  const candidates = listing.entries.filter((e) => e.type === 'blob' && !findPrunedPrefix(e.path));
  if (candidates.length > limits.githubPartialMaxFiles) return { fallback: 'too-many-files' };
  if (input.isPrivate && listing.rateRemaining !== null && listing.rateRemaining < candidates.length + RATE_LIMIT_MARGIN) {
    return { fallback: 'rate-limit-budget' };
  }

  const fetchOne = (e: TreeEntry, s: AbortSignal) => fetchFile(input, { path: e.path, sha: e.sha, size: e.size ?? 0 }, s);
  const contents = new Map<string, Buffer>();
  const collector = new SnapshotCollector(limits, 'repository folder');

  if (opts.applyExclusionRules !== false) {
    const blobs = listing.entries.filter((e) => e.type === 'blob');
    const filter = new ImportFilter(opts.ignorePatterns ?? [], [...listing.ancestorIgnores, ...blobs].map((e) => e.path));
    const ignoreFiles = [...listing.ancestorIgnores, ...blobs.filter((e) => isIgnoreFilePath(e.path) && !findPrunedPrefix(e.path))]
      .filter((e) => e.mode !== '120000' && e.size !== null && e.size <= MAX_IGNORE_FILE_BYTES)
      .sort((a, b) => a.path.split('/').length - b.path.split('/').length || byPath(a, b))
      .slice(0, MAX_IMPORT_IGNORE_FILES);
    const texts = await mapPool(ignoreFiles, PARTIAL_CONCURRENCY, signal, fetchOne);
    ignoreFiles.forEach((e, i) => {
      contents.set(e.path, texts[i]);
      filter.addIgnoreFile(e.path, texts[i].toString('utf8'));
    });
    collector.setFilter(filter, null);
  }

  // plan in path order with the collector (limits + exclusions), reserving what will be fetched
  const planned: { entry: TreeEntry; path: string }[] = [];
  let seen = 0;
  for (const e of listing.entries) {
    if (signal.aborted) throw signal.reason;
    seen++;
    if (seen > limits.maxArchiveEntries) {
      collector.truncate(`The folder has more than ${limits.maxArchiveEntries} entries (entry limit); remaining entries were not imported.`);
      break;
    }
    if (e.type === 'commit') continue; // submodule: its content lives in another repository
    if (e.type === 'tree') {
      collector.checkPath(`${e.path}/`, true);
      continue;
    }
    const decision = collector.checkPath(e.path);
    if (decision.kind !== 'file') continue;
    if (e.mode === '120000') {
      collector.addSkipped(decision.path, e.size ?? 0, 'symlink');
      continue;
    }
    if (e.size === null) throw new PartialFetchError('GitHub did not list the size of a file');
    const admit = collector.admit(decision.path, e.size);
    if (admit === 'stop') break;
    if (admit === 'skipped') continue;
    collector.reserve(decision.path, e.size);
    planned.push({ entry: e, path: decision.path });
  }

  const missing = planned.filter((p) => !contents.has(p.entry.path));
  const fetched = await mapPool(missing, PARTIAL_CONCURRENCY, signal, (p, s) => fetchOne(p.entry, s));
  missing.forEach((p, i) => contents.set(p.entry.path, fetched[i]));
  for (const p of planned) collector.fillReserved(p.path, contents.get(p.entry.path)!);

  const result = collector.finish(input.repo, { stripCommonRoot: false });
  return { snapshot: { ...result, commitSha: input.sha, resolvedRef: null, sourceLinkBase: null }, fetched: planned.length };
}
