/**
 * "Find on map" search (WAI-ARIA combobox + listbox). Nodes/files reveal and select on the canvas with
 * their surrounding context; flows highlight on the map; concepts open as an overlay; code opens the
 * code explorer. Your aliases are searched too (locally): an alias match is listed first, labelled as your
 * alias with the generated name, and node results that have an alias show it the same way.
 */
import { useEffect, useId, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import type { SearchResult } from '@codeatlas/shared';
import { errorMessage } from '../../lib/api';
import { targetUrl, withConceptOverlay } from '../../lib/nav';
import { useSearch } from './data';
import { AliasMarker, useAliasMap } from './aliases';

/** max local alias matches listed above the server results */
const MAX_ALIAS_MATCHES = 5;

interface Item {
  key: string;
  r: SearchResult;
  /** the label shown is a user alias; `original` is the generated name (when known) */
  alias?: { original: string | null };
}

const TYPE_LABEL: Record<SearchResult['type'], string> = {
  node: 'Component',
  file: 'File',
  symbol: 'Symbol',
  technology: 'Technology',
  concept: 'Concept',
  flow: 'Flow',
  'entry-point': 'Entry point',
};

export interface SearchBoxProps {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  onPickNode: (nodeId: string) => void;
  onPickEdge: (edgeId: string) => void;
  onPickFlow: (flowId: string) => void;
  /** generated name of a node id when it is known on the client (for alias matches) */
  nodeName?: (nodeId: string) => string | undefined;
}

export function SearchBox({ projectId, rev, pinnedRev, onPickNode, onPickEdge, onPickFlow, nodeName }: SearchBoxProps) {
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text), 220);
    return () => clearTimeout(t);
  }, [text]);

  const q = useSearch(projectId, rev, debounced);
  const aliases = useAliasMap();
  const results = useMemo<Item[]>(() => {
    const query = debounced.trim().toLowerCase();
    if (query.length < 2) return [];
    const local: Item[] = [];
    for (const a of aliases.values()) {
      if (local.length >= MAX_ALIAS_MATCHES) break;
      if (!a.alias.toLowerCase().includes(query)) continue;
      const original = nodeName?.(a.nodeId) ?? null;
      local.push({
        key: `alias:${a.nodeId}`,
        r: { type: 'node', id: a.nodeId, label: a.alias, detail: original ? `Your alias for “${original}”` : 'Your alias', target: { type: 'node', nodeId: a.nodeId }, score: 1 },
        alias: { original },
      });
    }
    const seen = new Set(local.map((i) => i.r.id));
    const remote: Item[] = (q.data?.results ?? [])
      .filter((r) => !(r.target.type === 'node' && seen.has(r.target.nodeId)))
      .map((r) => {
        const a = r.target.type === 'node' ? aliases.get(r.target.nodeId) : undefined;
        return a
          ? { key: `${r.type}:${r.id}`, r: { ...r, label: a.alias, detail: [`Generated name: ${r.label}`, r.detail].filter(Boolean).join(' · ') }, alias: { original: r.label } }
          : { key: `${r.type}:${r.id}`, r };
      });
    return [...local, ...remote];
  }, [debounced, q.data, aliases, nodeName]);

  const choose = (r: SearchResult) => {
    setOpen(false);
    const t = r.target;
    switch (t.type) {
      case 'node':
        onPickNode(t.nodeId);
        break;
      case 'edge':
        onPickEdge(t.edgeId);
        break;
      case 'flow':
        onPickFlow(t.flowId);
        break;
      case 'concept':
        navigate({ search: withConceptOverlay(location.search, t.conceptId, t.depth) });
        break;
      default:
        navigate(targetUrl(projectId, t, pinnedRev));
    }
  };

  const showList = open && debounced.trim().length >= 2;

  return (
    <div className="ax-search">
      <Search size={14} aria-hidden className="ax-search__icon" />
      <input
        className="input ax-search__input"
        type="search"
        role="combobox"
        aria-label="Find on the map: components, files, symbols, flows, concepts"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        placeholder="Find on map…"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, Math.max(results.length - 1, 0)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter') {
            const it = results[active];
            if (it) {
              e.preventDefault();
              choose(it.r);
            }
          } else if (e.key === 'Escape') {
            if (open) {
              e.stopPropagation();
              setOpen(false);
            }
          }
        }}
      />
      {text ? (
        <button type="button" className="ax-search__clear" aria-label="Clear search" onClick={() => setText('')}>
          <X size={13} aria-hidden />
        </button>
      ) : null}
      {showList ? (
        <div className="ax-search__panel">
          <ul id={listId} role="listbox" aria-label="Search results" className="ax-search__list">
            {results.map(({ key, r, alias }, i) => (
              <li
                key={key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={`ax-search__option ${i === active ? 'is-active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(r);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span className="ax-search__type">{TYPE_LABEL[r.type] ?? r.type}</span>
                <span className="col grow" style={{ gap: 0, minWidth: 0 }}>
                  <span className="row small" style={{ gap: 6, minWidth: 0, flexWrap: 'nowrap' }}>
                    <span className="truncate">{r.label}</span>
                    {alias ? <AliasMarker compact /> : null}
                  </span>
                  {r.detail ? <span className="truncate xs subtle">{r.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
          {q.isFetching && !results.length ? <div className="ax-search__msg">Searching…</div> : null}
          {q.isError ? <div className="ax-search__msg" role="alert">Search failed: {errorMessage(q.error).message}</div> : null}
          {!q.isFetching && !q.isError && !results.length ? <div className="ax-search__msg">No matches in this revision.</div> : null}
        </div>
      ) : null}
    </div>
  );
}
