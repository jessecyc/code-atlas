/**
 * Search in the names and in all the text of a project. Used beside the code, and in the Ask panel as the way to find
 * something without AI. "Not found" is only said after every file that was read has been searched.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { SearchResponse, SearchResult } from '@codeatlas/shared';
import { ErrorState, Skeleton } from '../../components/ui';
import { api, errorMessage, getJson } from '../../lib/api';
import { useProjectParams } from '../../lib/hooks';
import { targetUrl } from '../../lib/nav';
import { detailBeside } from '../project/listOrder';

const MIN_LENGTH = 2;
const WAIT_MS = 250;
/** files listed per search; the server finds no more than these */
const MAX_FILES = 50;

export function useDebounced<T>(value: T, ms = WAIT_MS): T {
  const [late, setLate] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setLate(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return late;
}

/** Lines of the files that contain the words; `names` adds files, functions and things it can do. */
function useProjectSearch(query: string, names = false) {
  const { projectId, rev } = useProjectParams();
  const q = useDebounced(query.trim());
  const types = names ? 'file,symbol,door,text' : 'text';
  return useQuery({
    queryKey: ['rev', projectId, rev, 'search', types, q],
    queryFn: ({ signal }) => getJson<SearchResponse>(`${api.search(projectId, rev, q, types)}&limit=${MAX_FILES}`, signal),
    enabled: q.length >= MIN_LENGTH,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function SearchField({ value, onChange, label, placeholder = label }: { value: string; onChange: (value: string) => void; label: string; placeholder?: string }) {
  return (
    <div className="search-field">
      <Search size={15} aria-hidden />
      <input className="input" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} autoComplete="off" spellCheck={false} />
    </div>
  );
}

/** Results of useProjectSearch. `keep` is added to the address of every result, so that the results stay beside the code. */
export function TextResults({ query, names = false, keep }: { query: string; names?: boolean; keep?: string }) {
  const { projectId, rev, pinned } = useProjectParams();
  const search = useProjectSearch(query, names);
  if (query.trim().length < MIN_LENGTH) return null;
  if (search.error) return <ErrorState title="The search did not work" {...errorMessage(search.error)} onRetry={() => void search.refetch()} />;
  if (!search.data) return <Skeleton lines={3} label="Searching" />;
  const { results, query: searched } = search.data;
  if (!results.length) {
    return (
      <p className="small muted" role="status">
        “{searched}” is not in any file that was read.
      </p>
    );
  }
  return (
    <>
      <ul className="text-results" aria-label={`Places with ${searched}`}>
        {results.map((r) => {
          // an address is its own name: it is not said twice
          const place = detailBeside(r.label, placeOf(r));
          return (
            <li key={`${r.type}:${r.id}`}>
              <Link to={addressOf(projectId, r, pinned ? rev : null, keep)}>
                <span className={r.type === 'text' && !r.id.startsWith('setting:') ? 'text-result-line' : 'text-result-name'}>
                  <Marked text={r.label} query={searched} />
                </span>
                {place ? <span className="text-result-place">{place}</span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
      {results.length >= MAX_FILES ? <p className="small muted">These are the first {MAX_FILES}. Type more words to find fewer.</p> : null}
    </>
  );
}

/** "server/index.js:37, 10 more in this file" for a line of text; the server's own words for everything else */
function placeOf({ type, id, detail, target }: SearchResult): string {
  if (type !== 'text' || id.startsWith('setting:') || target.type !== 'code') return detail;
  const more = /and (\d+) more/.exec(detail)?.[1];
  return `${target.path}:${target.startLine}${more ? `, ${more} more in this file` : ''}`;
}

function addressOf(projectId: string, r: SearchResult, rev: string | null, keep: string | undefined): string {
  const url = targetUrl(projectId, r.type === 'door' ? { type: 'door', doorId: r.id } : r.target, rev);
  return keep && r.type !== 'door' ? `${url}${url.includes('?') ? '&' : '?'}${keep}` : url;
}

/** The words that were looked for, marked in the line. */
export function Marked({ text, query }: { text: string; query: string }): ReactNode {
  const words = query.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return text;
  return text.split(new RegExp(`(${words.join('|')})`, 'giu')).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}
