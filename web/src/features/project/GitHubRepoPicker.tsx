/**
 * Private projects on GitHub: whether CodeAtlas may read them, and a list of the reader's own repositories to choose
 * from. The token itself never reaches the browser: the server only says whether there is one and whose it is.
 */
import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import type { GitHubRepoSummary, GitHubReposResponse, GitHubStatusResponse } from '@codeatlas/shared';
import { Button, ErrorState, List, ListSkeleton, Notice, Row, Status } from '../../components/ui';
import { api, errorMessage, getJson } from '../../lib/api';
import { agoText, count } from '../../lib/words';
import { parseGitHubInput } from './githubUrl';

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

const SETTINGS_PLACE = '/settings?tab=github';

/** One line about private projects; with a working token, a button that lists the reader's repositories. */
export function GitHubAccess({ onSelect }: { onSelect: (repo: GitHubRepoSummary) => void }) {
  const status = useGitHubStatus();
  const [browsing, setBrowsing] = useState(false);
  const listId = useId();
  if (status.isPending) return null;
  if (!status.data?.configured) {
    return (
      <p className="repo-access">
        Public projects work right away. For a private one, <Link to={SETTINGS_PLACE}>give CodeAtlas read access to GitHub</Link> first.
      </p>
    );
  }
  if (status.data.error) {
    const { message, recovery } = status.data.error;
    return (
      <Notice tone="warn" title="Private projects cannot be read right now">
        {message} {recovery} <Link to={SETTINGS_PLACE}>Change the access to GitHub</Link>. Public projects still work.
      </Notice>
    );
  }
  return (
    <div className="repo-access">
      <Button size="sm" aria-expanded={browsing} aria-controls={listId} onClick={() => setBrowsing(!browsing)}>
        {browsing ? 'Close the list' : 'Choose from my projects on GitHub'}
      </Button>
      {status.data.login ? <span>Signed in as {status.data.login}. CodeAtlas can only read.</span> : null}
      <div id={listId} className="repo-access-list">
        {browsing ? (
          <GitHubRepoPicker
            onSelect={(repo) => {
              onSelect(repo);
              setBrowsing(false);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

const SEARCH_DELAY_MS = 350;

/** The value, once it has stopped changing for `ms` milliseconds. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** Only accept repository URLs that parse as plain github.com repository URLs. */
function safeRepo(r: GitHubRepoSummary): GitHubRepoSummary | null {
  if (!r || typeof r.url !== 'string' || typeof r.fullName !== 'string') return null;
  const p = parseGitHubInput(r.url);
  return p.ok && p.value.kind === 'repo' ? { ...r, url: p.value.repoUrl } : null;
}

/** The repositories the token can read, page by page (GET /api/github/repos). */
function GitHubRepoPicker({ onSelect }: { onSelect: (repo: GitHubRepoSummary) => void }) {
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(text.trim(), SEARCH_DELAY_MS);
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
  const waiting = repos.isFetching || text.trim() !== q;

  return (
    <div className="repo-picker">
      <input className="input" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Find by name" aria-label="Find one of your projects by name" spellCheck={false} autoComplete="off" maxLength={100} />
      <span className="sr-only" role="status">
        {waiting ? '' : `${count(list.length, 'project')} on this page`}
      </span>
      {repos.error ? (
        <ErrorState title="Your projects could not be listed" {...errorMessage(repos.error)} onRetry={() => void repos.refetch()} />
      ) : repos.isPending ? (
        <ListSkeleton rows={4} label="Loading your projects" />
      ) : list.length ? (
        <List label="Your projects on GitHub">
          {list.map((r) => (
            <Row
              key={r.fullName}
              title={r.fullName}
              note={r.description}
              onOpen={() => onSelect(r)}
              end={
                <>
                  {r.updatedAt ? <span className="repo-when">changed {agoText(r.updatedAt)}</span> : null}
                  {r.private ? <Status icon={<Lock size={12} aria-hidden />}>Private</Status> : null}
                </>
              }
            />
          ))}
        </List>
      ) : (
        <p className="repo-none">{q ? 'None of your projects has this name.' : 'Your token cannot read any project.'} A token only sees the projects that were chosen when it was made.</p>
      )}
      {page > 1 || repos.data?.hasMore ? (
        <div className="ui-actions">
          <Button size="sm" disabled={page <= 1 || waiting} onClick={() => setPage(page - 1)}>
            Back
          </Button>
          <Button size="sm" disabled={!repos.data?.hasMore || waiting} onClick={() => setPage(page + 1)}>
            More
          </Button>
        </div>
      ) : null}
    </div>
  );
}
