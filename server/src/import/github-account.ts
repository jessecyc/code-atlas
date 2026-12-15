/**
 * Account-level GitHub calls made with the user's read-only token (Settings -> GitHub access):
 *   - fetchGitHubLogin: GET https://api.github.com/user -> the login the token belongs to (token check)
 *   - listGitHubRepos:  GET https://api.github.com/user/repos -> repositories the token can read, so the user
 *                       can pick one explicitly (nothing is imported until they do)
 * Requests go through the same SSRF-safe transport as imports; the token is sent to api.github.com only and
 * never appears in errors. Response fields are validated and bounded before they reach the client.
 */
import type { GitHubRepoSummary } from '@codeatlas/shared';
import type { HttpTransport } from './net.js';
import { ImportError, safeLabel } from './errors.js';
import { apiGet, gitHubStatusError, readJson, withDeadline } from './github.js';

/** default deadline for token checks and repository listing */
export const ACCOUNT_TIMEOUT_MS = 15_000;
export const REPOS_PER_PAGE = 100;
export const MAX_REPOS_PAGE = 100;
const REPOS_BODY_LIMIT = 8_000_000;

/** GitHub logins: letters, digits, "-" (and "_" for enterprise-managed users), optional "[bot]" suffix */
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}(\[bot\])?$/;
const FULL_NAME_RE = /^([A-Za-z0-9_.-]{1,39})\/([A-Za-z0-9_.-]{1,100})$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

export interface AccountCallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  transport?: HttpTransport;
}

function badResponse(): ImportError {
  return new ImportError('github-bad-response', 'GitHub returned an unexpected response.', 'Retry later.', 502);
}

/** Verify a token: the GitHub login it belongs to. Throws ImportError (401 -> github-unauthorized, ...). */
export async function fetchGitHubLogin(token: string, opts: AccountCallOptions = {}): Promise<string> {
  return withDeadline(opts.timeoutMs ?? ACCOUNT_TIMEOUT_MS, opts.signal, async (signal) => {
    const res = await apiGet('/user', { token, signal, transport: opts.transport });
    if (res.status !== 200) {
      res.body.resume();
      throw gitHubStatusError(res.status, res.headers, 'account', undefined, true);
    }
    const body = (await readJson(res)) as { login?: unknown } | null;
    const login = body?.login;
    if (typeof login !== 'string' || !LOGIN_RE.test(login)) throw badResponse();
    return login;
  });
}

function hasNextLink(link: string | string[] | undefined): boolean | null {
  if (link === undefined) return null;
  const text = Array.isArray(link) ? link.join(',') : link;
  return /<[^>]*>\s*;\s*rel="?next"?/i.test(text);
}

function toSummary(item: unknown): GitHubRepoSummary | null {
  if (!item || typeof item !== 'object') return null;
  const r = item as Record<string, unknown>;
  const fullName = typeof r.full_name === 'string' ? r.full_name : '';
  const m = FULL_NAME_RE.exec(fullName);
  if (!m || /^\.+$/.test(m[1]) || /^\.+$/.test(m[2])) return null;
  const defaultBranch = typeof r.default_branch === 'string' && r.default_branch.trim() ? safeLabel(r.default_branch.trim(), 255) : 'main';
  const description = typeof r.description === 'string' && r.description.trim() ? safeLabel(r.description.trim(), 300) : null;
  const updatedAt = typeof r.updated_at === 'string' && ISO_DATE_RE.test(r.updated_at) ? r.updated_at : null;
  return {
    fullName,
    // built from the validated name, never taken from the response
    url: `https://github.com/${m[1]}/${m[2]}`,
    private: r.private === true,
    defaultBranch,
    description,
    updatedAt,
  };
}

/**
 * One page (100 per page, most recently updated first) of the repositories the token can read: owned,
 * collaborator and organization-member repositories. `q` filters the page case-insensitively on the full
 * name and description; `hasMore` comes from the Link header (rel="next"), or from a full page without one.
 */
export async function listGitHubRepos(
  token: string,
  query: { page: number; q?: string },
  opts: AccountCallOptions = {},
): Promise<{ repos: GitHubRepoSummary[]; hasMore: boolean }> {
  const page = Math.min(Math.max(1, Math.floor(query.page) || 1), MAX_REPOS_PAGE);
  const needle = (query.q ?? '').trim().toLowerCase();
  return withDeadline(opts.timeoutMs ?? ACCOUNT_TIMEOUT_MS, opts.signal, async (signal) => {
    const res = await apiGet(
      `/user/repos?per_page=${REPOS_PER_PAGE}&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`,
      { token, signal, transport: opts.transport },
    );
    if (res.status !== 200) {
      res.body.resume();
      throw gitHubStatusError(res.status, res.headers, 'account', undefined, true);
    }
    const body = await readJson(res, REPOS_BODY_LIMIT);
    if (!Array.isArray(body)) throw badResponse();
    const all = body.map(toSummary).filter((r): r is GitHubRepoSummary => r !== null);
    const repos = needle
      ? all.filter((r) => `${r.fullName}\n${r.description ?? ''}`.toLowerCase().includes(needle))
      : all;
    const next = hasNextLink(res.headers.link);
    return { repos, hasMore: next ?? body.length >= REPOS_PER_PAGE };
  });
}
