/**
 * GitHub access for private repositories (read-only token from Settings -> GitHub access or the
 * CODEATLAS_GITHUB_TOKEN environment variable):
 *   GET /api/github/status        -> GitHubStatusResponse: is a token configured, where from, and whom it
 *                                    belongs to (verified with GET https://api.github.com/user)
 *   GET /api/github/repos?q=&page= -> GitHubReposResponse: repositories the token can read, for explicit
 *                                    selection (nothing is imported until the user picks one)
 * The token is never returned, logged or included in errors; it is sent to api.github.com only. These
 * responses describe the user's GitHub account, so cross-site requests are refused even though they are GETs
 * (the browser would not let another site read them anyway: no CORS headers).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { GitHubReposResponse, GitHubStatusResponse } from '@codeatlas/shared';
import { ImportError } from '../import/errors.js';
import { fetchGitHubLogin, listGitHubRepos } from '../import/github-account.js';
import type { AppContext } from '../services/types.js';
import { ApiHttpError, parse } from './errors.js';
import { githubReposQuery } from './schemas.js';

export const GITHUB_TOKEN_RECOVERY = 'Add a read-only GitHub token in Settings → GitHub access (or set the CODEATLAS_GITHUB_TOKEN environment variable).';

/** Refuse requests a browser marks as coming from another site (Sec-Fetch-Site), even for GET. */
function refuseCrossSite(req: FastifyRequest): void {
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string' && site.toLowerCase() !== 'same-origin' && site.toLowerCase() !== 'none') {
    throw new ApiHttpError(403, 'forbidden_origin', 'Requests from other sites or origins are not allowed.', 'Use the CodeAtlas web interface.');
  }
}

/** {code, message, recovery} for a failed token check (never includes the token). */
function statusError(err: unknown): NonNullable<GitHubStatusResponse['error']> {
  if (err instanceof ImportError) {
    return { code: err.code, message: err.message, ...(err.recovery ? { recovery: err.recovery } : {}) };
  }
  return { code: 'github-error', message: 'The token could not be checked with GitHub.', recovery: 'Retry in a moment.' };
}

export function registerGitHubRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/github/status', async (req): Promise<GitHubStatusResponse> => {
    refuseCrossSite(req);
    const cred = ctx.settings.githubCredential();
    if (!cred.token) return { configured: false, source: 'none', login: null, error: null };
    try {
      const login = await fetchGitHubLogin(cred.token);
      ctx.settings.rememberGitHubLogin(cred.token, login);
      return { configured: true, source: cred.source, login, error: null };
    } catch (err) {
      // a rejected token has no owner; other failures (network, rate limit) keep the last verified login
      if (err instanceof ImportError && err.code === 'github-unauthorized') ctx.settings.rememberGitHubLogin(cred.token, null);
      return { configured: true, source: cred.source, login: null, error: statusError(err) };
    }
  });

  app.get('/api/github/repos', async (req): Promise<GitHubReposResponse> => {
    refuseCrossSite(req);
    const q = parse(githubReposQuery, req.query ?? {}, 'query');
    const cred = ctx.settings.githubCredential();
    if (!cred.token) {
      throw new ApiHttpError(400, 'github_token_required', 'No GitHub token is configured, so your repositories cannot be listed.', GITHUB_TOKEN_RECOVERY);
    }
    try {
      return await listGitHubRepos(cred.token, { page: q.page ?? 1, q: q.q });
    } catch (err) {
      // 401 bad token, 403/429 rate limit or permissions, network -> { code, message, recovery }
      throw toApiError(err);
    }
  });
}

/** An ImportError as an API error (same status, code, message and recovery; never includes the token). */
export function toApiError(err: unknown): unknown {
  if (err instanceof ImportError) {
    const status = err.status >= 400 && err.status < 600 ? err.status : 400;
    return new ApiHttpError(status, err.code, err.message, err.recovery);
  }
  return err;
}
