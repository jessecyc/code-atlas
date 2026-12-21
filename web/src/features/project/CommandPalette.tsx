/**
 * Find anything (Ctrl/Cmd+K). Inside a project it searches the version on screen and opens the result (an idea opens
 * on top of the current page); everywhere it also finds pages, projects and commands by name. Fully usable with the
 * keyboard (combobox + listbox).
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Braces,
  CornerDownLeft,
  DoorOpen,
  FileCode2,
  FileDown,
  FolderGit2,
  HelpCircle,
  LayoutGrid,
  Lightbulb,
  MessageCircleQuestion,
  Network,
  Package,
  Plus,
  RefreshCw,
  Search,
  Settings,
  TextQuote,
} from 'lucide-react';
import { asksIfSafe, SAFETY_QUESTION, type SearchResponse, type SearchResult } from '@codeatlas/shared';
import { api, errorMessage, getJson } from '../../lib/api';
import { useProject } from '../../lib/hooks';
import { projectBase, targetUrl, withConceptOverlay } from '../../lib/nav';
import { factsSectionLabel, PROJECT_MENU_PAGES, PROJECT_TABS } from '../../lib/words';
import { Spinner } from '../../components/feedback';
import { useUi } from '../../state/ui';
import { useConceptNames } from '../concept/links';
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

/** several kinds of result can share a group: the reader looks for a thing, not for its technical kind */
const RESULT_GROUPS: Record<SearchResult['type'], { label: string; icon: ReactNode }> = {
  node: { label: 'Parts', icon: <Network size={15} aria-hidden /> },
  door: { label: 'What it can do', icon: <DoorOpen size={15} aria-hidden /> },
  flow: { label: 'What it can do', icon: <DoorOpen size={15} aria-hidden /> },
  'entry-point': { label: 'What it can do', icon: <DoorOpen size={15} aria-hidden /> },
  file: { label: 'Files', icon: <FileCode2 size={15} aria-hidden /> },
  symbol: { label: 'Functions and classes', icon: <Braces size={15} aria-hidden /> },
  technology: { label: 'Libraries', icon: <Package size={15} aria-hidden /> },
  concept: { label: 'Ideas', icon: <Lightbulb size={15} aria-hidden /> },
  text: { label: 'Text in the files', icon: <TextQuote size={15} aria-hidden /> },
};
const MIN_QUERY = 2;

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
  const loc = useLocation();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const dq = useDebounced(q.trim(), 200);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const projects = useProjects(false);
  const project = useProject(projectId ?? '');
  const revKey = rev ?? project.data?.activeRevision?.id ?? 'active';
  // a project that was never read has no pages yet
  const hasPages = Boolean(project.data?.activeRevision);
  const setAskOpen = useUi((s) => s.setAskOpen);
  const openDialog = useUi((s) => s.setProjectDialog);
  // the search answers with an idea's id; its name is in the library, written as the library writes it
  const ideaName = useConceptNames();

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
    if (projectId && search.data && dq.length >= MIN_QUERY) {
      for (const r of search.data.results) {
        const meta = RESULT_GROUPS[r.type];
        const label = r.target.type === 'concept' ? ideaName(r.target.conceptId) : r.label;
        out.push({
          id: `r:${r.type}:${r.id}`,
          group: meta.label,
          label,
          detail: detailBeside(label, r.detail),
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
      if (asksIfSafe(needle)) {
        out.push({
          id: 'q:safe',
          group: 'Questions',
          label: SAFETY_QUESTION,
          detail: factsSectionLabel('before'),
          icon: <MessageCircleQuestion size={15} aria-hidden />,
          run: () => go(targetUrl(projectId, { type: 'facts', section: 'before' }, rev)),
        });
      }
      const actions: Item[] = [
        { id: 'a:ask', group: 'Do', label: 'Ask a question', icon: <MessageCircleQuestion size={15} aria-hidden />, run: act(() => setAskOpen(true)) },
        { id: 'a:read', group: 'Do', label: 'Read the project again', icon: <RefreshCw size={15} aria-hidden />, run: act(() => openDialog('read-again')) },
        { id: 'a:download', group: 'Do', label: 'Brief and report', icon: <FileDown size={15} aria-hidden />, run: act(() => openDialog('download')) },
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
  }, [q, dq, projectId, hasPages, rev, search.data, projects.data, loc.pathname, loc.search, openDialog, setAskOpen, ideaName]);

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
          aria-label={projectId ? 'Find a part, file, function, text or idea' : 'Find a project or a page'}
          placeholder={projectId ? 'Find a part, file, function, text or idea' : 'Find a project or a page'}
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
        {projectId && dq.length >= MIN_QUERY && search.data && !search.data.results.length && !asksIfSafe(dq) ? (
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
