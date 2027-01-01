/**
 * GitHub repository import (BRD FR-02): public repositories, and private ones with the user's read-only token.
 *   1. validate the link with a strict allowlist parser. Accepted: https://github.com/<o>/<r> (+ ".git",
 *      trailing "/", "www.", no scheme, "?tab=..."), /tree/<ref>[/<folder>], /blob/<ref>/<file>, /commit/<sha>,
 *      and the SSH forms git@github.com:<o>/<r>.git and ssh://git@github.com/<o>/<r>.git
 *   2. resolve the ref -> immutable commit SHA via the GitHub REST API. A /tree/ or /blob/ link mixes a ref
 *      (which may itself contain "/") with a path: candidate refs are tried longest first (at most
 *      MAX_REF_CANDIDATES API calls) and the remainder is the sub-folder (for /blob/: the file's folder).
 *      With a token the repository's visibility is read as well (GET /repos/<o>/<r> "private").
 *   3. a sub-folder import first tries to fetch ONLY the folder's files (github-partial.ts: git tree listing,
 *      then raw.githubusercontent.com without credentials for public repositories, or the API blobs endpoint
 *      with the token for private ones); if the folder is too big for that, the listing is truncated, or
 *      anything fails partway (said in a warning), it falls back to the archive download below
 *   4. download the archive:
 *        public  -> https://codeload.github.com/<o>/<r>/zip/<sha> (no credentials)
 *        private -> https://api.github.com/repos/<o>/<r>/zipball/<sha> with the token; GitHub answers with a
 *                   redirect to a short-lived signed codeload.github.com URL that is fetched WITHOUT the
 *                   Authorization header (safeGet re-validates every hop against the host allowlist)
 *      (byte cap + timeout + caller cancellation)
 *   5. ingest the ZIP in memory (importZipFile; pruned to the sub-folder while importing when one is set),
 *      scope the snapshot to the sub-folder, and delete the temp file
 *
 * The token is sent only to api.github.com and is never logged or included in errors or snapshots.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ImportOptions, RawSnapshot } from './types.js';
import { newDownloadFolder } from './downloads.js';
import { ImportError, canceledError, safeLabel } from './errors.js';
import { importZipFile } from './zip.js';
import { networkError, pooledHttpsTransport, readBodyText, safeGet, streamBodyToFile } from './net.js';
import type { HttpResponse, HttpTransport } from './net.js';
import { formatBytes } from './collector.js';
import { normalizeSubdir, restoreArchiveRoot, scopeSnapshot, withSubdirScope } from './subdir.js';
import { fetchSubdirFiles } from './github-partial.js';

export type GitHubView = 'repo' | 'tree' | 'blob' | 'commit';

export interface GitHubLocation {
  owner: string;
  repo: string;
  /**
   * repo view: null. commit view: the SHA. tree / blob view: the decoded text after /tree/ or /blob/, i.e.
   * "<ref>[/<path>]" — a ref may itself contain "/", so it is split by trying candidate refs (refCandidates).
   */
  ref: string | null;
  /** normalized https://github.com/<owner>/<repo> */
  url: string;
  /** what the link points at */
  view: GitHubView;
}

const OWNER_RE = /^[A-Za-z0-9_.-]{1,39}$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const SHA_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const MAX_URL_LENGTH = 2048;
const MAX_LINK_SEGMENTS = 64;
const MAX_SEGMENT_LENGTH = 255;
export const API_BODY_LIMIT = 2_000_000;
/** at most this many candidate refs are tried for a /tree/<ref>/<path> or /blob/<ref>/<file> link */
export const MAX_REF_CANDIDATES = 6;
/** query parameters GitHub adds to repository links that carry no meaning for an import (ignored) */
const IGNORED_QUERY_KEYS: ReadonlySet<string> = new Set(['tab']);
export const USER_AGENT = 'CodeAtlas-local';

function invalidUrl(message: string): ImportError {
  return new ImportError(
    'invalid-github-url',
    message,
    'Paste a repository link such as https://github.com/<owner>/<repo>, a /tree/<branch>/<folder> or /blob/<branch>/<file> link, or git@github.com:<owner>/<repo>.git. Use the ref field for a branch, tag or commit.',
  );
}

/** what git allows in no name: space, control and invisible characters, and those with a meaning of their own */
const NOT_IN_A_REF = /[\s\p{C}~^:?*[\\]|\.\.|@\{/u;

/**
 * Check a git ref (branch, tag or commit SHA) by git's own rules (git check-ref-format), so that every branch that can
 * exist can be imported: `fix/#12`, `_main` and `entwicklung-ä` are valid. It is encoded wherever it goes into an address.
 * Returns the trimmed ref or throws ImportError.
 */
export function validateRef(ref: string): string {
  const r = ref.trim();
  const ok =
    r.length > 0 &&
    r.length <= 255 &&
    r !== '@' &&
    !r.startsWith('-') &&
    !r.endsWith('.') &&
    !NOT_IN_A_REF.test(r) &&
    r.split('/').every((seg) => seg !== '' && !seg.startsWith('.') && !seg.endsWith('.lock'));
  if (!ok) {
    throw new ImportError(
      'invalid-ref',
      `"${safeLabel(r, 80)}" is not a valid branch, tag or commit name.`,
      'Use a branch name (e.g. main), a tag (e.g. v1.2.0) or a commit SHA; leave it empty for the default branch.',
    );
  }
  return r;
}

function isValidRef(ref: string): boolean {
  try {
    validateRef(ref);
    return true;
  } catch {
    return false;
  }
}

/** One /tree/ or /blob/ path segment: percent-decoded, never "." / ".." / slashes / control characters. */
function decodeSegment(segment: string): string {
  let decoded = segment;
  if (segment.includes('%')) {
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw invalidUrl('The link contains malformed percent-encoding.');
    }
  }
  // eslint-disable-next-line no-control-regex
  if (!decoded || decoded === '.' || decoded === '..' || /[/\\\u0000-\u001f\u007f]/.test(decoded) || decoded.length > MAX_SEGMENT_LENGTH) {
    throw invalidUrl('The link contains an unsafe or invalid path segment.');
  }
  return decoded;
}

/** Validate and normalize a GitHub repository link. Throws ImportError on invalid input. */
export function parseGitHubUrl(input: string): GitHubLocation {
  if (typeof input !== 'string') throw invalidUrl('A GitHub URL is required.');
  let text = input.trim();
  if (!text) throw invalidUrl('A GitHub URL is required.');
  if (text.length > MAX_URL_LENGTH) throw invalidUrl('The URL is too long.');
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f\\]/.test(text)) throw invalidUrl('The URL contains whitespace, control characters or backslashes.');

  // SSH clone URLs carry only owner and repository: git@github.com:o/r(.git), ssh://git@github.com/o/r(.git)
  const ssh = /^(?:ssh:\/\/)?git@github\.com[:/]([^/?#:@]+)\/([^/?#:@]+?)\/?$/i.exec(text);
  if (ssh) text = `https://github.com/${ssh[1]}/${ssh[2]}`;
  // Accept "github.com/o/r" and "www.github.com/o/r" without a scheme.
  else if (/^(www\.)?github\.com\//i.test(text)) text = `https://${text}`;

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw invalidUrl('That does not look like a URL.');
  }
  if (url.protocol !== 'https:') throw invalidUrl('Only https:// GitHub URLs are supported.');
  if (url.username || url.password) throw invalidUrl('URLs with embedded credentials (user@host) are not allowed.');
  if (url.port) throw invalidUrl('URLs with a custom port are not allowed.');
  const host = url.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') {
    throw invalidUrl('Only github.com repositories are supported. For other hosts, download a ZIP and upload it.');
  }
  if (url.search) {
    // "?tab=readme-ov-file" and similar view switches are ignored; anything else is refused
    const harmless = [...url.searchParams].every(([k, v]) => IGNORED_QUERY_KEYS.has(k) && /^[A-Za-z0-9_-]{0,40}$/.test(v));
    if (!harmless) throw invalidUrl('Query strings ("?...") are not allowed in the repository URL.');
  }
  // The fragment (#...) never leaves the browser; it is ignored.

  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2) throw invalidUrl('The URL must include both the owner and the repository name.');
  const [ownerRaw, repoRaw, ...rest] = segments;
  if (ownerRaw.includes('%') || repoRaw.includes('%')) {
    throw invalidUrl('Percent-encoded characters are not allowed in the owner or repository name.');
  }
  const owner = ownerRaw;
  const repo = repoRaw.replace(/\.git$/i, '');
  const valid = (s: string, re: RegExp) => re.test(s) && !/^\.+$/.test(s);
  if (!valid(owner, OWNER_RE)) throw invalidUrl('The repository owner name contains invalid characters.');
  if (!valid(repo, REPO_RE)) throw invalidUrl('The repository name contains invalid characters.');
  const base = { owner, repo, url: `https://github.com/${owner}/${repo}` };

  if (rest.length === 0) return { ...base, ref: null, view: 'repo' };
  const [kind, ...tail] = rest;
  if (kind === 'commit') {
    const sha = tail.length === 1 ? tail[0].toLowerCase() : '';
    if (!SHA_RE.test(sha)) throw invalidUrl('A /commit/ URL must end with a full commit SHA.');
    return { ...base, ref: sha, view: 'commit' };
  }
  if (kind === 'tree' || kind === 'blob') {
    if (tail.length === 0) throw invalidUrl(`A /${kind}/ link must name a branch, tag or commit.`);
    if (kind === 'blob' && tail.length < 2) throw invalidUrl('A /blob/ link must name a branch and a file.');
    if (tail.length > MAX_LINK_SEGMENTS) throw invalidUrl('The link has too many path segments.');
    const parts = tail.map(decodeSegment);
    validateRef(parts[0]); // every candidate ref starts with the first segment
    return { ...base, ref: parts.join('/'), view: kind };
  }
  throw invalidUrl(
    'Use a repository link (optionally /tree/<branch>/<folder> or /blob/<branch>/<file>), not a link to an issue, pull request or other page.',
  );
}

/**
 * Candidate (ref, path) splits of a /tree/ or /blob/ link's "<ref>/<path>" text, longest ref first, at most
 * MAX_REF_CANDIDATES. A /blob/ split always leaves at least the file name as path. Invalid refs are skipped.
 */
export function refCandidates(refPath: string, view: 'tree' | 'blob'): { ref: string; path: string }[] {
  const segments = refPath.split('/').filter(Boolean);
  if (segments.length === 0) return [];
  if (SHA_RE.test(segments[0])) return [{ ref: segments[0], path: segments.slice(1).join('/') }];
  const longest = Math.min(view === 'blob' ? segments.length - 1 : segments.length, MAX_REF_CANDIDATES);
  const out: { ref: string; path: string }[] = [];
  for (let k = longest; k >= 1; k--) {
    const ref = segments.slice(0, k).join('/');
    if (isValidRef(ref)) out.push({ ref, path: segments.slice(k).join('/') });
  }
  return out;
}

/** Map a GitHub API error status to an ImportError with a recovery hint (never includes the token). */
export function gitHubStatusError(
  status: number,
  headers: Record<string, string | string[] | undefined>,
  context: 'repo' | 'ref' | 'archive' | 'account',
  ref?: string,
  hasToken = false,
): ImportError {
  const remaining = headers['x-ratelimit-remaining'];
  if (status === 429 || (status === 403 && (remaining === '0' || headers['retry-after'] !== undefined))) {
    return new ImportError(
      'github-rate-limited',
      'GitHub API rate limit reached.',
      hasToken
        ? 'Wait until the limit resets (usually within an hour) and retry.'
        : 'Add a read-only GitHub token in Settings → GitHub access (or set CODEATLAS_GITHUB_TOKEN) to raise the limit, or retry later.',
      429,
    );
  }
  if (status === 401) {
    return new ImportError(
      'github-unauthorized',
      'GitHub rejected the configured token (it is invalid, expired or revoked).',
      'Create a new read-only token and save it in Settings → GitHub access (or update CODEATLAS_GITHUB_TOKEN). Remove the token to import public repositories without one.',
      401,
    );
  }
  if (context === 'account') {
    if (status === 403) {
      return new ImportError(
        'github-forbidden',
        'GitHub refused the request made with your token.',
        'Check the token\'s permissions (fine-grained tokens need read access to the repositories you want to list; organizations may require SSO authorization), or create a new token.',
        403,
      );
    }
    return new ImportError('github-unavailable', `GitHub responded with HTTP ${status}.`, 'GitHub may be having problems; retry in a few minutes.', 502);
  }
  if (status === 404 || (status === 422 && context === 'ref')) {
    if (context === 'ref') {
      return new ImportError(
        'github-ref-not-found',
        `Branch, tag or commit "${safeLabel(ref ?? '', 80)}" was not found in the repository.`,
        'Check the ref name, or leave it empty to use the default branch.',
        404,
      );
    }
    if (hasToken) {
      return new ImportError(
        'github-not-found',
        'Repository not found, or your GitHub token has no access to it.',
        'Check the URL. For a private repository, grant this repository to your fine-grained token (Repository access: select it, with "Contents: Read-only" permission) or use a classic token with the "repo" scope; organization repositories may also need the token to be authorized for SSO.',
        404,
      );
    }
    return new ImportError(
      'github-not-found',
      'Repository not found or not public.',
      'Check the owner/repository spelling. For a private repository, add a read-only GitHub token in Settings → GitHub access (or set CODEATLAS_GITHUB_TOKEN), or upload a ZIP instead.',
      404,
    );
  }
  if (status === 403) {
    if (hasToken) {
      return new ImportError(
        'github-forbidden',
        'GitHub refused access with your token (it may lack permission for this repository, or the organization requires SSO authorization).',
        'Give the token read access to this repository ("Contents: Read-only" for a fine-grained token; authorize it for SSO if required), or retry later.',
        403,
      );
    }
    return new ImportError(
      'github-forbidden',
      'GitHub refused access to this repository (it may be private, blocked, or rate limited).',
      'Add a read-only GitHub token in Settings → GitHub access (or set CODEATLAS_GITHUB_TOKEN), retry later, or upload a ZIP instead.',
      403,
    );
  }
  if (status === 409) {
    return new ImportError('github-empty-repo', 'The repository is empty.', 'Push at least one commit, or pick another repository.', 409);
  }
  if (status === 451) {
    return new ImportError('github-unavailable', 'The repository is unavailable for legal reasons.', 'Pick another repository.', 451);
  }
  return new ImportError(
    'github-unavailable',
    `GitHub responded with HTTP ${status}.`,
    'GitHub may be having problems; retry in a few minutes.',
    502,
  );
}

// ---------------------------------------------------------------------------
// API access
// ---------------------------------------------------------------------------

export interface FlowContext {
  token?: string;
  signal: AbortSignal;
  transport?: HttpTransport;
}

let testTransport: HttpTransport | null = null;

/**
 * Tests only: route every GitHub request made by this module (imports, link resolution, token status,
 * repository listing) through `transport`; null restores the real HTTPS transport.
 */
export function setGitHubTransportForTests(transport: HttpTransport | null): void {
  testTransport = transport;
}

function transportOf(ctx: FlowContext): HttpTransport | undefined {
  return ctx.transport ?? testTransport ?? undefined;
}

function apiHeaders(token: string | undefined) {
  return (url: URL): Record<string, string> => {
    const headers: Record<string, string> = {
      'User-Agent': USER_AGENT,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    // Credentials only for the API host, never for redirects to other hosts.
    if (token && url.hostname === 'api.github.com') headers.Authorization = `Bearer ${token}`;
    return headers;
  };
}

/** GET https://api.github.com<apiPath> (the token, if any, is sent to api.github.com only). */
export async function apiGet(apiPath: string, ctx: FlowContext, accept?: string): Promise<HttpResponse> {
  const base = apiHeaders(ctx.token);
  return safeGet(`https://api.github.com${apiPath}`, {
    signal: ctx.signal,
    transport: transportOf(ctx),
    headersFor: (url) => ({ ...base(url), ...(accept && url.hostname === 'api.github.com' ? { Accept: accept } : {}) }),
  });
}

/** Parse a bounded JSON API response body. */
export async function readJson(res: HttpResponse, maxBytes = API_BODY_LIMIT): Promise<unknown> {
  const text = await readBodyText(res.body, maxBytes);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ImportError('github-bad-response', 'GitHub returned an unreadable response.', 'Retry later.', 502);
  }
}

/**
 * Run `work` under a deadline (and the caller's cancellation): aborts map to "canceled" / a timeout error,
 * transport failures to a network error; ImportErrors pass through.
 */
export async function withDeadline<T>(
  timeoutMs: number,
  outer: AbortSignal | undefined,
  work: (signal: AbortSignal) => Promise<T>,
  timeoutError: () => ImportError = () =>
    new ImportError(
      'github-timeout',
      `GitHub did not respond within ${formatDuration(timeoutMs)}.`,
      'Check your internet connection or proxy settings and retry.',
      504,
    ),
): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = outer ? AbortSignal.any([outer, timeout]) : timeout;
  try {
    return await work(signal);
  } catch (e) {
    if (outer?.aborted) throw canceledError();
    if (e instanceof ImportError) throw e;
    if (timeout.aborted) throw timeoutError();
    throw networkError(e);
  }
}

/** "45 seconds", "10 minutes", "2 hours" */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 120) return `${s} seconds`;
  const m = Math.round(s / 60);
  if (m < 120) return `${m} minutes`;
  return `${Math.round(m / 60)} hours`;
}

function encodeRefPath(ref: string): string {
  return ref.split('/').map(encodeURIComponent).join('/');
}

function repoApiPath(loc: Pick<GitHubLocation, 'owner' | 'repo'>): string {
  return `/repos/${encodeURIComponent(loc.owner)}/${encodeURIComponent(loc.repo)}`;
}

export interface RepoInfo {
  /** raw default branch name (validated when used) */
  defaultBranch: string | null;
  private: boolean;
}

/** GET /repos/<o>/<r>: default branch and visibility. Throws the mapped repository error otherwise. */
export async function fetchRepoInfo(loc: Pick<GitHubLocation, 'owner' | 'repo'>, ctx: FlowContext): Promise<RepoInfo> {
  const res = await apiGet(repoApiPath(loc), ctx);
  if (res.status !== 200) {
    res.body.resume();
    throw gitHubStatusError(res.status, res.headers, 'repo', undefined, Boolean(ctx.token));
  }
  const info = (await readJson(res)) as { default_branch?: unknown; private?: unknown } | null;
  return {
    defaultBranch: info && typeof info.default_branch === 'string' ? info.default_branch : null,
    private: info?.private === true,
  };
}

/** Commit SHA of `ref`, or null when GitHub does not know the ref (404 / 422). Other statuses throw. */
async function commitShaFor(loc: GitHubLocation, ref: string, ctx: FlowContext): Promise<string | null> {
  const res = await apiGet(`${repoApiPath(loc)}/commits/${encodeRefPath(ref)}`, ctx, 'application/vnd.github.sha');
  if (res.status === 404 || res.status === 422) {
    res.body.resume();
    return null;
  }
  if (res.status !== 200) {
    res.body.resume();
    throw gitHubStatusError(res.status, res.headers, 'ref', ref, Boolean(ctx.token));
  }
  const sha = (await readBodyText(res.body, 1_000)).trim();
  if (!SHA_RE.test(sha)) {
    throw new ImportError('github-bad-response', 'GitHub returned an unexpected commit identifier.', 'Retry later.', 502);
  }
  return sha;
}

/** Resolve the default branch (when no ref) and then the commit SHA. */
export async function resolveCommit(
  loc: GitHubLocation,
  ref: string | null,
  ctx: FlowContext,
  info: RepoInfo | null = null,
): Promise<{ ref: string; sha: string }> {
  let effectiveRef = ref;
  if (!effectiveRef) {
    const repo = info ?? (await fetchRepoInfo(loc, ctx));
    if (!repo.defaultBranch) {
      throw new ImportError('github-bad-response', 'GitHub did not report a default branch.', 'Enter a branch name in the ref field.', 502);
    }
    effectiveRef = validateRef(repo.defaultBranch);
  }
  if (SHA_RE.test(effectiveRef)) return { ref: effectiveRef, sha: effectiveRef };
  const sha = await commitShaFor(loc, effectiveRef, ctx);
  if (sha) return { ref: effectiveRef, sha };
  // A 404 here can also mean the repository itself does not exist (or is not visible): check once.
  if (ref && !info) await fetchRepoInfo(loc, ctx);
  throw gitHubStatusError(404, {}, ref ? 'ref' : 'repo', effectiveRef, Boolean(ctx.token));
}

/**
 * Split a /tree/ or /blob/ link's "<ref>/<path>" text: the longest candidate ref GitHub resolves wins and the
 * rest is the path. At most MAX_REF_CANDIDATES API calls (plus one repository check when nothing matches).
 */
export async function resolveTreePath(
  loc: GitHubLocation,
  view: 'tree' | 'blob',
  refPath: string,
  ctx: FlowContext,
  info: RepoInfo | null = null,
): Promise<{ ref: string; sha: string; path: string }> {
  for (const c of refCandidates(refPath, view)) {
    if (SHA_RE.test(c.ref)) return { ref: c.ref, sha: c.ref, path: c.path };
    const sha = await commitShaFor(loc, c.ref, ctx);
    if (sha) return { ref: c.ref, sha, path: c.path };
  }
  // nothing matched: a missing or inaccessible repository explains every miss
  if (!info) await fetchRepoInfo(loc, ctx);
  throw new ImportError(
    'github-ref-not-found',
    `No branch, tag or commit of the repository matches the start of "${safeLabel(refPath, 120)}".`,
    `Check the link. If the branch name has more than ${MAX_REF_CANDIDATES} "/"-separated parts, enter it in the ref field and the folder in the sub-folder field.`,
    404,
  );
}

// ---------------------------------------------------------------------------
// Link -> (ref, sub-folder)
// ---------------------------------------------------------------------------

interface TargetPlan {
  view: GitHubView;
  /** ref to resolve (null = default branch) when no API split is needed */
  ref: string | null;
  /** "<ref>/<path>" text that must be split with the API */
  split: string | null;
  /** path after the ref named by the link ("" = none) */
  linkPath: string;
}

function planTarget(loc: GitHubLocation, explicitRef: string | null): TargetPlan {
  const view: GitHubView = loc.view ?? 'repo';
  if ((view === 'tree' || view === 'blob') && loc.ref) {
    const text = loc.ref;
    if (explicitRef) {
      // the explicit ref wins; the link's path is used only when the link starts with that ref
      const linkPath = text.startsWith(`${explicitRef}/`) ? text.slice(explicitRef.length + 1) : '';
      return { view, ref: explicitRef, split: null, linkPath };
    }
    const segments = text.split('/');
    if (view === 'tree' && segments.length === 1) return { view, ref: text, split: null, linkPath: '' };
    if ((view === 'blob' && segments.length === 2) || SHA_RE.test(segments[0])) {
      return { view, ref: segments[0], split: null, linkPath: segments.slice(1).join('/') };
    }
    return { view, ref: null, split: text, linkPath: '' };
  }
  return { view, ref: explicitRef ?? loc.ref, split: null, linkPath: '' };
}

/** The folder a link names: /tree/ -> the path, /blob/ -> the file's folder. */
function folderOf(view: GitHubView, linkPath: string): string | null {
  if (!linkPath) return null;
  if (view === 'blob') {
    const slash = linkPath.lastIndexOf('/');
    return slash > 0 ? linkPath.slice(0, slash) : null;
  }
  return view === 'tree' ? linkPath : null;
}

export interface GitHubTarget {
  /** normalized https://github.com/<owner>/<repo> */
  url: string;
  owner: string;
  repo: string;
  /** ref to follow (null = default branch) */
  ref: string | null;
  /** sub-folder to analyze (normalized), or null for the whole repository */
  subdir: string | null;
}

/**
 * What a project records for a GitHub link (+ optional explicit ref and sub-folder): the normalized repository
 * URL, the ref (null = default branch) and the sub-folder. An explicit ref / sub-folder wins over the link.
 * Only a /tree/ or /blob/ link whose ref cannot be told apart from its path offline uses the API (candidate
 * refs, longest first); everything else is resolved without network access.
 */
export async function resolveGitHubTarget(
  loc: GitHubLocation,
  input: { ref?: string | null; subdir?: string | null },
  opts: { token?: string; signal?: AbortSignal; timeoutMs: number; transport?: HttpTransport },
): Promise<GitHubTarget> {
  const explicitRef = input.ref && input.ref.trim() ? validateRef(input.ref) : null;
  const explicitSubdir = normalizeSubdir(input.subdir);
  const plan = planTarget(loc, explicitRef);
  let ref = plan.ref;
  let linkPath = plan.linkPath;
  if (plan.split) {
    const split = plan.split;
    const view = plan.view as 'tree' | 'blob';
    const r = await withDeadline(opts.timeoutMs, opts.signal, (signal) =>
      resolveTreePath(loc, view, split, { token: opts.token || undefined, signal, transport: opts.transport }),
    );
    ref = r.ref;
    linkPath = r.path;
  }
  return {
    url: loc.url,
    owner: loc.owner,
    repo: loc.repo,
    ref,
    subdir: explicitSubdir ?? normalizeSubdir(folderOf(plan.view, linkPath)),
  };
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/** Request headers for the archive download: API headers (+ token) for api.github.com, plain ones elsewhere. */
function archiveHeaders(token: string | undefined) {
  const api = apiHeaders(token);
  return (url: URL): Record<string, string> =>
    url.hostname === 'api.github.com' ? api(url) : { 'User-Agent': USER_AGENT, Accept: 'application/zip' };
}

async function downloadArchive(loc: GitHubLocation, sha: string, isPrivate: boolean, ctx: FlowContext): Promise<HttpResponse> {
  const o = encodeURIComponent(loc.owner);
  const r = encodeURIComponent(loc.repo);
  const url =
    isPrivate && ctx.token
      ? // 302 -> short-lived signed https://codeload.github.com/...?token=... (query kept, no Authorization)
        `https://api.github.com/repos/${o}/${r}/zipball/${sha}`
      : `https://codeload.github.com/${o}/${r}/zip/${sha}`;
  return safeGet(url, { signal: ctx.signal, transport: transportOf(ctx), headersFor: archiveHeaders(ctx.token) });
}

/** sub-folder errors that a complete listing proves (the archive would fail the same way) */
const DEFINITIVE_SUBDIR_CODES: ReadonlySet<string> = new Set(['subdir-not-found', 'subdir-not-folder', 'subdir-excluded']);

/** tests only: first retry delay of the partial sub-folder download */
let partialRetryBaseMs: number | undefined;
export function setPartialRetryBaseForTests(ms: number | undefined): void {
  partialRetryBaseMs = ms;
}

/** Internal entry point with an injectable transport (used by tests). */
export async function importGitHubWith(
  url: string,
  ref: string | undefined,
  opts: ImportOptions,
  transport?: HttpTransport,
): Promise<RawSnapshot> {
  const loc = parseGitHubUrl(url);
  const explicitRef = ref && ref.trim() ? validateRef(ref) : null;
  const explicitSubdir = normalizeSubdir(opts.subdir);
  const plan = planTarget(loc, explicitRef);
  const token = opts.githubToken || undefined;

  const timeout = AbortSignal.timeout(opts.limits.downloadTimeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const mapAbort = (e: unknown): unknown => {
    if (opts.signal?.aborted) return canceledError();
    if (e instanceof ImportError) return e;
    if (timeout.aborted) {
      return new ImportError(
        'download-timeout',
        `GitHub did not finish within ${formatDuration(opts.limits.downloadTimeoutMs)}.`,
        'Retry later, raise CODEATLAS_DOWNLOAD_TIMEOUT_MS (for example 30m, or "unlimited"), import only the folder you need, or upload a ZIP instead.',
        504,
      );
    }
    return networkError(e);
  };

  const ctx: FlowContext = { token, signal, transport };
  let tempDir: string | null = null;
  try {
    // with a token, read the visibility first (private repositories are downloaded through the API)
    const info = token ? await fetchRepoInfo(loc, ctx) : null;
    let resolvedRef: string;
    let sha: string;
    let linkPath = plan.linkPath;
    if (plan.split) {
      const r = await resolveTreePath(loc, plan.view as 'tree' | 'blob', plan.split, ctx, info);
      resolvedRef = r.ref;
      sha = r.sha;
      linkPath = r.path;
    } else {
      const r = await resolveCommit(loc, plan.ref, ctx, info);
      resolvedRef = r.ref;
      sha = r.sha;
    }
    const subdir = explicitSubdir ?? normalizeSubdir(folderOf(plan.view, linkPath));
    const isPrivate = info?.private === true;
    const provenance = {
      rootName: loc.repo,
      commitSha: sha,
      resolvedRef,
      sourceLinkBase: `https://github.com/${loc.owner}/${loc.repo}/blob/${sha}/`,
      private: isPrivate,
      subdir: null,
    };

    // a sub-folder: fetch only its files when that is possible (see github-partial.ts)
    let fallbackWarning: string | null = null;
    if (subdir && opts.limits.githubPartialMaxFiles > 0) {
      let partial: Awaited<ReturnType<typeof fetchSubdirFiles>> | null = null;
      try {
        partial = await fetchSubdirFiles({
          owner: loc.owner,
          repo: loc.repo,
          sha,
          subdir,
          isPrivate,
          token,
          signal,
          transport: transportOf(ctx) ?? pooledHttpsTransport,
          opts,
          retryBaseMs: partialRetryBaseMs,
        });
      } catch (e) {
        if (signal.aborted) throw e;
        if (e instanceof ImportError && DEFINITIVE_SUBDIR_CODES.has(e.code)) throw e;
        const reason = e instanceof ImportError || (e instanceof Error && e.name === 'PartialFetchError') ? e.message : networkError(e).message;
        fallbackWarning = `Downloading only the folder "${safeLabel(subdir, 160)}" did not work (${safeLabel(reason.replace(/\.$/, ''), 200)}), so the whole repository archive was downloaded instead.`;
      }
      if (partial && 'snapshot' in partial) return scopeSnapshot({ ...partial.snapshot, ...provenance }, subdir);
    }

    const res = await downloadArchive(loc, sha, isPrivate, ctx);
    if (res.status !== 200) {
      res.body.resume();
      throw gitHubStatusError(res.status, res.headers, 'archive', undefined, Boolean(token));
    }
    const declared = Number(res.headers['content-length'] ?? NaN);
    if (Number.isFinite(declared) && declared > opts.limits.maxUploadBytes) {
      res.body.destroy();
      throw new ImportError(
        'download-too-large',
        `The repository archive (${formatBytes(declared)}) is larger than the ${formatBytes(opts.limits.maxUploadBytes)} download limit.`,
        'Import only the folder you need (enter it in the sub-folder field: small folders are fetched without the whole archive), upload a ZIP of the relevant folders, or raise CODEATLAS_MAX_UPLOAD_BYTES (or set it to "unlimited").',
        413,
      );
    }

    tempDir = await newDownloadFolder();
    const zipPath = path.join(tempDir, 'repo.zip');
    await streamBodyToFile(res.body, zipPath, opts.limits.maxUploadBytes, signal);

    // The download timeout does not apply to in-memory ZIP processing; cancellation still does.
    // With a sub-folder, everything outside it is pruned while importing (no limits spent on it).
    const imported = await importZipFile(zipPath, withSubdirScope(opts, subdir));
    const snapshot = subdir ? restoreArchiveRoot(imported) : imported;
    const full: RawSnapshot = {
      ...snapshot,
      ...provenance,
      warnings: fallbackWarning ? [fallbackWarning, ...snapshot.warnings] : snapshot.warnings,
    };
    return subdir ? scopeSnapshot(full, subdir) : full;
  } catch (e) {
    throw mapAbort(e);
  } finally {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
