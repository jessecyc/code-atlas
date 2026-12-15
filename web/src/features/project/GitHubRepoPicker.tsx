/**
 * GitHub access status + "browse your repositories" picker (import wizard) and the shared status hook
 * (Settings → GitHub access). The token itself never reaches the browser: the server only reports
 * whether one is configured, where it comes from and whose account it belongs to.
 */
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Globe, KeyRound, Lock, Search } from 'lucide-react';
import type { GitHubRepoSummary, GitHubReposResponse, GitHubStatusResponse } from '@codeatlas/shared';
import { api, errorMessage, getJson } from '../../lib/api';
import { Button, Callout, ErrorState } from '../../components/ui';
import { formatRelative } from './format';
import { parseGitHubInput } from './githubUrl';
import './pages.css';

export const GITHUB_STATUS_KEY = ['github-status'] as const;

/** GET /api/github/status (verifies the token with GitHub on the server; cached for a few minutes). */
export function useGitHubStatus(enabled = true) {
  return useQuery({
    queryKey: GITHUB_STATUS_KEY,
    queryFn: ({ signal }) => getJson<GitHubStatusResponse>(api.githubStatus(), signal),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function tokenSourceLabel(source: GitHubStatusResponse['source'] | undefined): string {
  return source === 'env' ? 'the CODEATLAS_GITHUB_TOKEN environment variable' : source === 'settings' ? 'a token saved in Settings' : 'no token';
}

/**
 * Import wizard panel: whether private repositories can be imported, and (when they can) a picker
 * for the repositories the token can read.
 */
export function GitHubAccessPanel({ onSelect }: { onSelect: (repo: GitHubRepoSummary) => void }) {
  const status = useGitHubStatus();
  const [browsing, setBrowsing] = useState(false);
  const pickerId = useId();

  let body: ReactNode;
  if (status.isLoading) {
    body = (
      <p className="small muted" style={{ margin: 0 }}>
        Checking GitHub access…
      </p>
    );
  } else if (status.error) {
    const e = errorMessage(status.error);
    body = (
      <p className="small" style={{ margin: 0 }}>
        Could not check GitHub access ({e.message}). Public repositories still work.{' '}
        {e.recovery ? <span className="muted">{e.recovery} </span> : null}
        <button type="button" className="link-button" onClick={() => void status.refetch()}>
          Check again
        </button>
      </p>
    );
  } else if (status.data?.configured && status.data.error) {
    body = (
      <div className="col" style={{ gap: 6 }}>
        <ErrorState title="GitHub access is set up but not working" message={status.data.error.message} recovery={status.data.error.recovery} onRetry={() => void status.refetch()} />
        <p className="xs subtle" style={{ margin: 0 }}>
          Public repositories still work. <Link to="/settings?tab=github">Open Settings → GitHub access</Link> to replace the token.
        </p>
      </div>
    );
  } else if (status.data?.configured) {
    body = (
      <div className="col" style={{ gap: 8 }}>
        <p className="small" style={{ margin: 0 }}>
          <Lock size={13} aria-hidden /> GitHub access:{' '}
          {status.data.login ? (
            <>
              signed in as <strong>{status.data.login}</strong>
            </>
          ) : (
            'a token is configured'
          )}{' '}
          <span className="xs subtle">(read-only token from {tokenSourceLabel(status.data.source)})</span>. Private repositories that the token can read can be imported.
        </p>
        <div>
          <Button size="sm" aria-expanded={browsing} aria-controls={pickerId} onClick={() => setBrowsing((b) => !b)}>
            <Search size={13} aria-hidden /> {browsing ? 'Hide your repositories' : 'Browse your repositories'}
          </Button>
        </div>
        {browsing ? (
          <div id={pickerId}>
            <GitHubRepoPicker
              onSelect={(r) => {
                onSelect(r);
                setBrowsing(false);
              }}
            />
          </div>
        ) : null}
      </div>
    );
  } else {
    body = (
      <p className="small" style={{ margin: 0 }}>
        <Globe size={13} aria-hidden /> Public repositories work without any GitHub access. To import a <strong>private</strong> repository, add a read-only access token
        first.{' '}
        <Link to="/settings?tab=github" className="nowrap">
          <KeyRound size={12} aria-hidden /> Settings → GitHub access
        </Link>
        <span className="xs subtle block" style={{ marginTop: 4 }}>
          Without a token GitHub also limits how often CodeAtlas may ask about repositories (about 60 requests an hour). If you hit the limit, wait a while, add a
          token, or upload a ZIP of the repository instead.
        </span>
      </p>
    );
  }
  return (
    <section className="gh-access" aria-label="GitHub access">
      {body}
    </section>
  );
}

/** The value, once it has stopped changing for `ms` milliseconds. */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Only accept repository URLs that parse as plain github.com repository URLs. */
function safeRepo(r: GitHubRepoSummary): GitHubRepoSummary | null {
  if (!r || typeof r.url !== 'string' || typeof r.fullName !== 'string') return null;
  const p = parseGitHubInput(r.url);
  if (!p.ok || p.value.kind !== 'repo') return null;
  return { ...r, url: p.value.repoUrl };
}

/** Searchable, paginated list of the repositories the configured token can read (GET /api/github/repos). */
export function GitHubRepoPicker({ onSelect }: { onSelect: (repo: GitHubRepoSummary) => void }) {
  const searchId = useId();
  const listId = useId();
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(text.trim().slice(0, 100), 350);
  useEffect(() => setPage(1), [q]);

  const repos = useQuery({
    queryKey: ['github-repos', q, page],
    queryFn: ({ signal }) => getJson<GitHubReposResponse>(api.githubRepos(q, page), signal),
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const list = (repos.data?.repos ?? []).map(safeRepo).filter((r): r is GitHubRepoSummary => r !== null);
  const pending = repos.isFetching || text.trim().slice(0, 100) !== q;

  return (
    <div className="gh-picker">
      <label className="field" htmlFor={searchId}>
        Search your repositories
      </label>
      <div className="row" style={{ gap: 8 }}>
        <input
          id={searchId}
          className="input grow"
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Filter by name"
          spellCheck={false}
          autoComplete="off"
          aria-controls={listId}
          maxLength={100}
        />
      </div>
      <div role="status" aria-live="polite" className="xs muted gh-picker-status">
        {repos.isLoading
          ? 'Loading repositories…'
          : repos.error
            ? ''
            : pending
              ? 'Updating…'
              : `${list.length ? `${list.length} repositor${list.length === 1 ? 'y' : 'ies'}` : 'No repositories'} on page ${page}${q ? ` matching “${q}”` : ''}.`}
      </div>
      {repos.error ? (
        <ErrorState title="Could not list your repositories" {...errorMessage(repos.error)} onRetry={() => void repos.refetch()} />
      ) : (
        <ul id={listId} className="gh-repo-list" aria-label="Your repositories" aria-busy={pending || undefined}>
          {list.map((r) => (
            <li key={r.fullName}>
              <button type="button" className="gh-repo" onClick={() => onSelect(r)}>
                <span className="gh-repo-head">
                  <span className="gh-repo-name mono">{r.fullName}</span>
                  {r.private ? (
                    <span className="badge warn">
                      <Lock size={10} aria-hidden /> private
                    </span>
                  ) : (
                    <span className="badge">public</span>
                  )}
                </span>
                {r.description ? <span className="gh-repo-desc small muted">{r.description}</span> : null}
                <span className="xs subtle">
                  Default branch <span className="mono">{r.defaultBranch || '—'}</span>
                  {r.updatedAt ? ` · updated ${formatRelative(r.updatedAt)}` : ''}
                </span>
              </button>
            </li>
          ))}
          {!list.length && !repos.isLoading ? (
            <li className="small muted gh-repo-empty">
              {q ? 'No repository matches this search.' : 'The token cannot read any repositories.'} Fine-grained tokens only see the repositories selected when the token
              was created.
            </li>
          ) : null}
        </ul>
      )}
      <div className="row" style={{ gap: 8, justifyContent: 'space-between' }}>
        <Button size="sm" disabled={page <= 1 || pending} onClick={() => setPage((p) => Math.max(1, p - 1))}>
          <ChevronLeft size={13} aria-hidden /> Previous
        </Button>
        <span className="xs subtle">Page {page}</span>
        <Button size="sm" disabled={!repos.data?.hasMore || pending} onClick={() => setPage((p) => p + 1)}>
          Next <ChevronRight size={13} aria-hidden />
        </Button>
      </div>
      <Callout tone="info">Choosing a repository fills in its address and uses its default branch. Nothing is imported until you start the analysis.</Callout>
    </div>
  );
}
