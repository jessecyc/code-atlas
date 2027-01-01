/**
 * Find anything (Ctrl/Cmd+K). Inside a project it finds features, files, functions and text in the version on screen;
 * everywhere it also finds pages, projects and commands by name. Fully usable with the keyboard (combobox + listbox).
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Braces,
  CornerDownLeft,
  FileCode2,
  FolderGit2,
  HelpCircle,
  LayoutGrid,
  MessageCircleQuestion,
  Plus,
  RefreshCw,
  Search,
  Settings,
  TextQuote,
  Workflow,
} from 'lucide-react';
import type { Feature, SearchResponse, SearchResult } from '@codeatlas/shared';
import { api, errorMessage, getJson } from '../../lib/api';
import { useProject } from '../../lib/hooks';
import { pathOfNode, projectBase, targetUrl } from '../../lib/nav';
import { PROJECT_MENU_PAGES, PROJECT_TABS } from '../../lib/words';
import { Spinner } from '../../components/feedback';
import { count } from '../../lib/words';
import { useUi } from '../../state/ui';
import { useBlueprint } from '../blueprint/data';
import { useProjects } from './hooks';
import { PAGE_KEYS } from './shortcuts';
import { detailBeside, groupsOf, inShownOrder } from './listOrder';
import './project.css';

interface Item {
  id: string;
  group: string;
  label: string;
  detail?: string;
  icon: ReactNode;
  run: () => void;
}

/** Features come from the Features page itself, by title and by the texts on their buttons. */
function featureItems(features: Feature[], needle: string): { id: string; title: string; detail: string }[] {
  const by = (f: Feature) => f.triggers.find((t) => t.label.toLowerCase().includes(needle));
  return features
    .filter((f) => f.title.toLowerCase().includes(needle) || by(f))
    .sort((a, b) => Number(b.title.toLowerCase().includes(needle)) - Number(a.title.toLowerCase().includes(needle)))
    .slice(0, MAX_FEATURES)
    .map((f) => {
      const start = by(f) ?? f.triggers[0];
      return { id: f.id, title: f.title, detail: start && start.label !== f.title ? `starts with “${start.label}”` : count(f.files[0]?.length ?? 0, 'file') };
    });
}

/** several kinds of result can share a group: the reader looks for a thing, not for its technical kind */
const RESULT_GROUPS: Partial<Record<SearchResult['type'], { label: string; icon: ReactNode }>> = {
  door: { label: 'Features', icon: <Workflow size={15} aria-hidden /> },
  file: { label: 'Files', icon: <FileCode2 size={15} aria-hidden /> },
  symbol: { label: 'Functions and classes', icon: <Braces size={15} aria-hidden /> },
  text: { label: 'Text in the files', icon: <TextQuote size={15} aria-hidden /> },
};
/** what one looks for by name comes before what merely contains the word */
const ORDER: SearchResult['type'][] = ['door', 'file', 'symbol', 'text'];
const MIN_QUERY = 2;
const MAX_FEATURES = 8;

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
      aria-label="Find anything"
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
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const dq = useDebounced(q.trim(), 200);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const projects = useProjects(false);
  const project = useProject(projectId ?? '');
  const revKey = rev ?? project.data?.activeRevision?.id ?? 'active';
  const features = useBlueprint(projectId ?? '', revKey).data?.features;
  // a project that was never read has no pages yet
  const hasPages = Boolean(project.data?.activeRevision);
  const setAskOpen = useUi((s) => s.setAskOpen);
  const openDialog = useUi((s) => s.setProjectDialog);

  const search = useQuery({
    queryKey: ['rev', projectId, revKey, 'search', dq],
    queryFn: ({ signal }) => getJson<SearchResponse>(`${api.search(projectId!, revKey, dq)}&limit=30`, signal),
    enabled: Boolean(projectId) && dq.length >= MIN_QUERY,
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
    if (projectId && features && needle.length >= MIN_QUERY) {
      for (const f of featureItems(features, needle)) {
        out.push({
          id: `f:${f.id}`,
          group: RESULT_GROUPS.door!.label,
          label: f.title,
          detail: f.detail,
          icon: RESULT_GROUPS.door!.icon,
          run: () => go(targetUrl(projectId, { type: 'door', doorId: f.id }, rev)),
        });
      }
    }
    if (projectId && search.data && dq.length >= MIN_QUERY) {
      for (const r of [...search.data.results].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))) {
        const meta = RESULT_GROUPS[r.type];
        // a file opens with everything connected to it; a function opens where it is written
        if (!meta || (r.type === 'door' && features)) continue;
        const path = r.type === 'file' ? (r.target.type === 'code' ? r.target.path : r.target.type === 'node' ? pathOfNode(r.target.nodeId) : null) : null;
        const { label } = r;
        out.push({
          id: `r:${r.type}:${r.id}`,
          group: meta.label,
          label,
          detail: detailBeside(label, r.detail),
          icon: meta.icon,
          run: () => go(targetUrl(projectId, path ? { type: 'node', nodeId: `file:${path}` } : r.target, rev)),
        });
      }
    }
    if (projectId && hasPages) {
      const keyOf = (path: string) => Object.entries(PAGE_KEYS).find(([, p]) => p === path)?.[0];
      for (const { path, label } of [...PROJECT_TABS, ...PROJECT_MENU_PAGES]) {
        if (!match(label)) continue;
        const key = keyOf(path);
        out.push({
          id: `s:${path}`,
          group: 'Go to',
          label,
          detail: key ? `g then ${key}` : undefined,
          icon: <LayoutGrid size={15} aria-hidden />,
          run: () => go(`${path ? `${projectBase(projectId)}/${path}` : projectBase(projectId)}${rev ? `?rev=${encodeURIComponent(rev)}` : ''}`),
        });
      }
      const act = (run: () => void) => () => {
        onClose();
        run();
      };
      const actions: Item[] = [
        { id: 'a:ask', group: 'Do', label: 'Ask a question', icon: <MessageCircleQuestion size={15} aria-hidden />, run: act(() => setAskOpen(true)) },
        { id: 'a:read', group: 'Do', label: 'Read the project again', icon: <RefreshCw size={15} aria-hidden />, run: act(() => openDialog('read-again')) },
      ];
      out.push(...actions.filter((x) => match(x.label)));
    }
    for (const p of projects.data ?? []) {
      if (p.id === projectId) continue;
      if (!match(p.name)) continue;
      out.push({
        id: `p:${p.id}`,
        group: projectId ? 'Other projects' : 'Projects',
        label: p.name,
        detail: p.stackSummary.slice(0, 3).join(' · '),
        icon: <FolderGit2 size={15} aria-hidden />,
        run: () => go(projectBase(p.id)),
      });
    }
    const commands: Item[] = [
      { id: 'c:library', group: 'App', label: 'All projects', icon: <FolderGit2 size={15} aria-hidden />, run: () => go('/') },
      { id: 'c:import', group: 'App', label: 'Add a project', icon: <Plus size={15} aria-hidden />, run: () => go('/import') },
      { id: 'c:settings', group: 'App', label: 'Settings', icon: <Settings size={15} aria-hidden />, run: () => go('/settings') },
      { id: 'c:help', group: 'App', label: 'Help', icon: <HelpCircle size={15} aria-hidden />, run: () => go('/help') },
    ];
    for (const c of commands) if (match(c.label)) out.push(c);
    // the arrow keys and Enter go through the list in the order it is shown, group after group
    return inShownOrder(out.slice(0, 60));
  }, [q, dq, projectId, hasPages, rev, features, search.data, projects.data, openDialog, setAskOpen]);

  useEffect(() => setActive(0), [q, search.data]);

  const groups = useMemo(() => groupsOf(items), [items]);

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

  const searching = Boolean(projectId) && dq.length >= MIN_QUERY && search.isFetching;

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
          aria-label={projectId ? 'Find a feature, a file, a function or any text' : 'Find a project or a page'}
          placeholder={projectId ? 'Find a feature, a file, a function or any text' : 'Find a project or a page'}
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
            The search did not work. {errorMessage(search.error).message}
          </div>
        ) : null}
        {projectId && dq.length >= MIN_QUERY && search.data && !search.data.results.length && !items.length ? (
          <div className="palette-note" role="status">
            Nothing was found for “{dq}”. Try part of a file or function name.
          </div>
        ) : null}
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
                      {item.detail ? <span className="xs muted"> {item.detail}</span> : null}
                    </span>
                    {index === active ? <CornerDownLeft size={13} aria-hidden className="subtle" /> : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </div>
      <div className="palette-footer xs muted">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> move
        </span>
        <span>
          <kbd>Enter</kbd> open
        </span>
        <span>
          <kbd>Esc</kbd> close
        </span>
        {rev ? <span>Searching an older version</span> : null}
      </div>
    </div>
  );
}
