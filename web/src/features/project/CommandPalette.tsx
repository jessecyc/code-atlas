/**
 * Global search / command palette (Ctrl/Cmd+K). Inside a project it queries the revision's
 * search index and navigates with targetUrl (concepts open as an overlay on the current view);
 * outside a project it filters projects and app commands. Fully keyboard operable (combobox + listbox).
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Braces,
  Cpu,
  FileCode2,
  FolderGit2,
  HelpCircle,
  Lightbulb,
  LogIn,
  Network,
  Plus,
  Search,
  Settings,
  Workflow,
  LayoutGrid,
  CornerDownLeft,
} from 'lucide-react';
import type { SearchResponse, SearchResult } from '@codeatlas/shared';
import { api, errorMessage, getJson } from '../../lib/api';
import { projectBase, targetUrl, withConceptOverlay } from '../../lib/nav';
import { Spinner } from '../../components/ui';
import { useProjects } from './hooks';
import { SECTION_KEYS } from './shortcuts';
import './project.css';

interface Item {
  id: string;
  group: string;
  label: string;
  detail?: string;
  icon: ReactNode;
  run: () => void;
}

const TYPE_META: Record<SearchResult['type'], { label: string; icon: ReactNode }> = {
  node: { label: 'Components', icon: <Network size={15} aria-hidden /> },
  file: { label: 'Files', icon: <FileCode2 size={15} aria-hidden /> },
  symbol: { label: 'Symbols', icon: <Braces size={15} aria-hidden /> },
  technology: { label: 'Technologies', icon: <Cpu size={15} aria-hidden /> },
  concept: { label: 'Concepts', icon: <Lightbulb size={15} aria-hidden /> },
  flow: { label: 'Flows', icon: <Workflow size={15} aria-hidden /> },
  'entry-point': { label: 'Entry points', icon: <LogIn size={15} aria-hidden /> },
};

const SECTION_NAMES: Record<string, string> = {
  '': 'Project home',
  explore: 'Architecture explorer',
  flows: 'Flow lab',
  code: 'Code explorer',
  knowledge: 'Knowledge atlas',
  learn: 'Learn',
  coverage: 'Coverage ledger',
  changes: 'Changes',
  workspace: 'Workspace',
};

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function CommandPalette({ open, onClose, projectId, rev }: { open: boolean; onClose: () => void; projectId: string | null; rev: string | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      try {
        d.showModal();
      } catch {
        d.setAttribute('open', '');
      }
    } else if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="ca-dialog palette"
      aria-label={projectId ? 'Search this project' : 'Search projects and commands'}
      onClose={() => {
        if (open) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open ? <PaletteBody onClose={onClose} projectId={projectId} rev={rev} /> : null}
    </dialog>
  );
}

function PaletteBody({ onClose, projectId, rev }: { onClose: () => void; projectId: string | null; rev: string | null }) {
  const navigate = useNavigate();
  const loc = useLocation();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const dq = useDebounced(q.trim(), 200);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const projects = useProjects(false);
  const revKey = rev ?? 'active';

  const search = useQuery({
    queryKey: ['rev', projectId, revKey, 'search', dq],
    queryFn: ({ signal }) => getJson<SearchResponse>(`${api.search(projectId!, revKey, dq)}&limit=30`, signal),
    enabled: Boolean(projectId) && dq.length >= 2,
    staleTime: 30_000,
  });

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    const needle = q.trim().toLowerCase();
    const match = (s: string) => !needle || s.toLowerCase().includes(needle);
    if (projectId && search.data && dq.length >= 2) {
      for (const r of search.data.results) {
        const meta = TYPE_META[r.type] ?? TYPE_META.node;
        out.push({
          id: `r:${r.type}:${r.id}`,
          group: meta.label,
          label: r.label,
          detail: r.detail,
          icon: meta.icon,
          run: () => {
            if (r.target.type === 'concept') {
              onClose();
              navigate({ pathname: loc.pathname, search: withConceptOverlay(loc.search, r.target.conceptId, r.target.depth) });
            } else go(targetUrl(projectId, r.target, rev));
          },
        });
      }
    }
    if (projectId) {
      for (const [key, path] of Object.entries(SECTION_KEYS)) {
        const name = SECTION_NAMES[path] ?? path;
        if (!match(name)) continue;
        out.push({
          id: `s:${path}`,
          group: 'Go to',
          label: name,
          detail: `g then ${key}`,
          icon: <LayoutGrid size={15} aria-hidden />,
          run: () => go(`${path ? `${projectBase(projectId)}/${path}` : projectBase(projectId)}${rev ? `?rev=${encodeURIComponent(rev)}` : ''}`),
        });
      }
    }
    for (const p of projects.data ?? []) {
      if (p.id === projectId) continue;
      if (!match(p.name)) continue;
      out.push({
        id: `p:${p.id}`,
        group: projectId ? 'Switch project' : 'Projects',
        label: p.name,
        detail: p.stackSummary.slice(0, 3).join(' · '),
        icon: <FolderGit2 size={15} aria-hidden />,
        run: () => go(projectBase(p.id)),
      });
    }
    const commands: Item[] = [
      { id: 'c:library', group: 'App', label: 'All projects', icon: <FolderGit2 size={15} aria-hidden />, run: () => go('/') },
      { id: 'c:import', group: 'App', label: 'Import a project', icon: <Plus size={15} aria-hidden />, run: () => go('/import') },
      { id: 'c:settings', group: 'App', label: 'Settings', icon: <Settings size={15} aria-hidden />, run: () => go('/settings') },
      { id: 'c:help', group: 'App', label: 'Help & user guide', icon: <HelpCircle size={15} aria-hidden />, run: () => go('/help') },
    ];
    for (const c of commands) if (match(c.label)) out.push(c);
    return out.slice(0, 60);
  }, [q, dq, projectId, rev, search.data, projects.data, loc.pathname, loc.search]);

  useEffect(() => setActive(0), [q, search.data]);

  const groups = useMemo(() => {
    const g: { name: string; items: { item: Item; index: number }[] }[] = [];
    items.forEach((item, index) => {
      let grp = g.find((x) => x.name === item.group);
      if (!grp) {
        grp = { name: item.group, items: [] };
        g.push(grp);
      }
      grp.items.push({ item, index });
    });
    return g;
  }, [items]);

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Home') {
      setActive(0);
    } else if (e.key === 'End') {
      setActive(Math.max(0, items.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[active]?.run();
    }
  };

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, listId]);

  const searching = Boolean(projectId) && dq.length >= 2 && search.isFetching;

  return (
    <div className="palette-inner">
      <div className="palette-input-row">
        <Search size={17} aria-hidden className="subtle" />
        <input
          ref={inputRef}
          className="palette-input"
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={items.length ? `${listId}-${active}` : undefined}
          aria-label={projectId ? 'Search components, files, symbols, flows, concepts' : 'Search projects and commands'}
          placeholder={projectId ? 'Search components, files, symbols, flows, concepts…' : 'Search projects and commands…'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
          spellCheck={false}
          autoComplete="off"
        />
        {searching ? <Spinner label="Searching" /> : <kbd>Esc</kbd>}
      </div>
      <div className="palette-results">
        {search.error ? (
          <div className="palette-note danger" role="alert">
            Search failed: {errorMessage(search.error).message}
          </div>
        ) : null}
        {projectId && dq.length >= 2 && search.data && !search.data.results.length ? (
          <div className="palette-note">No matches for “{dq}” in this revision. Search covers analyzed components, files, symbols, flows, technologies and concepts.</div>
        ) : null}
        {projectId && q.trim().length < 2 ? <div className="palette-note">Type at least 2 characters to search this project.</div> : null}
        <ul id={listId} role="listbox" aria-label="Results" className="palette-list">
          {groups.map((g) => (
            <li key={g.name} role="presentation">
              <div className="palette-group" role="presentation">
                {g.name}
              </div>
              <ul role="presentation">
                {g.items.map(({ item, index }) => (
                  <li
                    key={item.id}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={index === active}
                    className={`palette-item ${index === active ? 'active' : ''}`}
                    onMouseMove={() => setActive(index)}
                    onClick={() => item.run()}
                  >
                    <span className="palette-icon">{item.icon}</span>
                    <span className="grow truncate">
                      <span className="palette-label">{item.label}</span>
                      {item.detail ? <span className="xs subtle"> {item.detail}</span> : null}
                    </span>
                    {index === active ? <CornerDownLeft size={13} aria-hidden className="subtle" /> : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </div>
      <div className="palette-footer xs subtle">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> move
        </span>
        <span>
          <kbd>Enter</kbd> open
        </span>
        <span>
          <kbd>Esc</kbd> close
        </span>
        {rev ? <span>Searching a pinned older revision</span> : null}
      </div>
    </div>
  );
}
