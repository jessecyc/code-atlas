/**
 * Application shell: skip link, top bar (wordmark, project switcher, global search, explanation
 * depth, theme, help, settings), global keyboard shortcuts, theme/reduced-motion application,
 * the concept overlay drawer and toast notifications.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useMatch, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronsUpDown, CircleHelp, Compass, Keyboard, Layers, Monitor, Moon, Plus, Search, Settings, Sun } from 'lucide-react';
import type { AppSettings, Depth, LearnerProfile, SettingsPatch } from '@codeatlas/shared';
import { DEPTH_LABELS } from '@codeatlas/shared';
import { api, errorMessage, putJson } from '../lib/api';
import { projectBase } from '../lib/nav';
import { useProfile, useProject } from '../lib/hooks';
import { useUi, type UiState } from '../state/ui';
import { Button, DepthControl } from '../components/ui';
import { ConceptDrawer } from '../features/concept/ConceptDrawer';
import { CommandPalette } from '../features/project/CommandPalette';
import { Dialog } from '../features/project/Dialog';
import { Popover } from '../features/project/Popover';
import { ShortcutsTable } from '../features/project/ShortcutsTable';
import { ToastRegion } from '../features/project/toast';
import { useProjects } from '../features/project/hooks';
import { SECTION_KEYS } from '../features/project/shortcuts';
import { StatusChip } from '../features/project/status';

const THEME_ORDER: UiState['theme'][] = ['system', 'light', 'dark'];
const THEME_META: Record<UiState['theme'], { label: string; Icon: typeof Sun }> = {
  system: { label: 'System theme', Icon: Monitor },
  light: { label: 'Light theme', Icon: Sun },
  dark: { label: 'Dark theme', Icon: Moon },
};

function resolveTheme(theme: UiState['theme']): 'light' | 'dark' {
  if (theme !== 'system') return theme;
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

// apply the persisted appearance before the first paint (avoids a light flash on dark systems)
if (typeof document !== 'undefined') {
  const s = useUi.getState();
  document.documentElement.dataset.theme = resolveTheme(s.theme);
  if (s.reducedMotion) document.documentElement.dataset.reducedMotion = 'true';
}

/** Apply theme + reduced motion to <html>. "system" follows the OS preference live. */
function useApplyAppearance() {
  const theme = useUi((s) => s.theme);
  const reduced = useUi((s) => s.reducedMotion);
  useEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      root.dataset.theme = resolveTheme(theme);
    };
    apply();
    if (theme === 'system' && mq) {
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [theme]);
  useEffect(() => {
    const root = document.documentElement;
    if (reduced) root.dataset.reducedMotion = 'true';
    else delete root.dataset.reducedMotion;
  }, [reduced]);
}

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable || el.getAttribute?.('role') === 'textbox';
}

export function AppShell() {
  useApplyAppearance();
  const navigate = useNavigate();
  const loc = useLocation();
  const [sp] = useSearchParams();
  const match = useMatch('/p/:projectId/*');
  const projectId = match?.params.projectId ?? null;
  const rev = sp.get('rev');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const setAskOpen = useUi((s) => s.setAskOpen);

  // global keyboard shortcuts
  useEffect(() => {
    let gPending = false;
    let gTimer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      if (document.querySelector('dialog[open]')) return;
      if (gPending) {
        gPending = false;
        clearTimeout(gTimer);
        const k = e.key.toLowerCase();
        if (k === 'p') return navigate('/');
        if (k === 's') return navigate('/settings');
        if (projectId && k in SECTION_KEYS) {
          e.preventDefault();
          const sub = SECTION_KEYS[k];
          navigate(`${sub ? `${projectBase(projectId)}/${sub}` : projectBase(projectId)}${rev ? `?rev=${encodeURIComponent(rev)}` : ''}`);
        }
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen(true);
      } else if (e.key === '/') {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.key === 'A' && e.shiftKey && projectId) {
        e.preventDefault();
        setAskOpen(true);
      } else if (e.key === 'g' && !e.shiftKey) {
        gPending = true;
        gTimer = setTimeout(() => (gPending = false), 1200);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearTimeout(gTimer);
    };
  }, [navigate, projectId, rev, setAskOpen]);

  // after a route change (not the initial load, not query-only changes) move focus to the main
  // region if it was lost (e.g. the clicked link unmounted), so keyboard users are not stranded
  const prevPath = useRef(loc.pathname);
  useEffect(() => {
    if (prevPath.current === loc.pathname) return;
    prevPath.current = loc.pathname;
    const main = document.getElementById('main');
    if (main && !loc.hash) main.scrollTo({ top: 0 });
    if (main && (document.activeElement === document.body || !document.activeElement)) main.focus({ preventScroll: true });
  }, [loc.pathname]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <Link to="/" className="brand" aria-label="CodeAtlas — all projects">
          <span className="brand-mark" aria-hidden>
            <Compass size={17} strokeWidth={2.2} />
          </span>
          <span className="brand-word">CodeAtlas</span>
        </Link>
        {projectId ? <ProjectSwitcher projectId={projectId} /> : null}
        <div className="grow" />
        <button type="button" className="search-trigger" onClick={() => setPaletteOpen(true)} aria-label={projectId ? 'Search this project (Ctrl+K)' : 'Search projects and commands (Ctrl+K)'}>
          <Search size={15} aria-hidden />
          <span className="search-trigger-text">{projectId ? 'Search this project…' : 'Search…'}</span>
          <kbd className="search-trigger-kbd">Ctrl K</kbd>
        </button>
        <DepthMenu />
        <ThemeToggle />
        <button type="button" className="btn ghost sm icon topbar-icon" onClick={() => setShortcutsOpen(true)} aria-label="Keyboard shortcuts (?)" title="Keyboard shortcuts (?)">
          <Keyboard size={16} aria-hidden />
        </button>
        <Link to="/help" className="btn ghost sm icon topbar-icon" aria-label="Help and user guide" title="Help and user guide">
          <CircleHelp size={16} aria-hidden />
        </Link>
        <Link to="/settings" className="btn ghost sm icon topbar-icon" aria-label="Settings" title="Settings">
          <Settings size={16} aria-hidden />
        </Link>
      </header>
      <main id="main" className="app-main" tabIndex={-1}>
        <Outlet />
      </main>
      <ConceptDrawer />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} projectId={projectId} rev={rev} />
      <Dialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} title="Keyboard shortcuts" icon={<Keyboard size={18} />} size="md">
        <ShortcutsTable />
      </Dialog>
      <ToastRegion />
    </div>
  );
}

function ProjectSwitcher({ projectId }: { projectId: string }) {
  const current = useProject(projectId);
  const projects = useProjects(false);
  const name = current.data?.project.name ?? 'Project';
  return (
    <div className="project-switcher">
      <span className="topbar-sep" aria-hidden>
        /
      </span>
      <Popover
        triggerClassName="btn ghost sm switcher-btn"
        triggerLabel={`Current project: ${name}. Switch project`}
        trigger={
          <>
            <span className="truncate switcher-name">{name}</span>
            <ChevronsUpDown size={13} aria-hidden />
          </>
        }
        title="Switch project"
        hasPopup="menu"
        width={320}
      >
        {(close) => (
          <ul className="menu-list">
            {(projects.data ?? []).slice(0, 12).map((p) => (
              <li key={p.id}>
                <Link to={projectBase(p.id)} className={`menu-item ${p.id === projectId ? 'on' : ''}`} aria-current={p.id === projectId ? 'true' : undefined} onClick={close}>
                  <span className="menu-check" aria-hidden>
                    {p.id === projectId ? <Check size={14} /> : null}
                  </span>
                  <span className="grow truncate">{p.name}</span>
                  <StatusChip status={p.latestJob?.status ?? p.status} />
                </Link>
              </li>
            ))}
            {projects.isLoading ? <li className="xs subtle" style={{ padding: 8 }}>Loading projects…</li> : null}
            <li className="menu-sep" role="separator" />
            <li>
              <Link to="/" className="menu-item" onClick={close}>
                <span className="menu-check" aria-hidden />
                <span className="grow">All projects</span>
              </Link>
            </li>
            <li>
              <Link to="/import" className="menu-item" onClick={close}>
                <span className="menu-check" aria-hidden>
                  <Plus size={14} />
                </span>
                <span className="grow">Import a project</span>
              </Link>
            </li>
          </ul>
        )}
      </Popover>
    </div>
  );
}

function DepthMenu() {
  const sessionDepth = useUi((s) => s.sessionDepth);
  const setSessionDepth = useUi((s) => s.setSessionDepth);
  const profile = useProfile();
  const profileDepth = profile.data?.globalDepth ?? 1;
  const value = sessionDepth ?? profileDepth;
  const qc = useQueryClient();
  const keep = useMutation({
    mutationFn: (globalDepth: Depth) => putJson<LearnerProfile>(api.profile(), { globalDepth }),
    onSuccess: (p) => {
      qc.setQueryData(['profile'], p);
      setSessionDepth(null);
    },
  });
  return (
    <Popover
      triggerClassName="btn ghost sm depth-trigger"
      triggerLabel={`Explanation depth D${value}${sessionDepth === null ? ' (profile default)' : ' (this session)'}. Change depth`}
      trigger={
        <>
          <Layers size={15} aria-hidden />
          <span className="depth-trigger-text">D{value}</span>
          {sessionDepth === null ? <span className="xs subtle depth-trigger-text">default</span> : null}
        </>
      }
      title="Explanation depth"
      align="end"
      width={380}
    >
      <p className="small muted" style={{ marginTop: 0 }}>
        <strong>Depth (D0–D5)</strong> changes <em>how</em> things are explained — from intuition to expert trade-offs. It is independent of the{' '}
        <strong>architecture level (A0–A4)</strong>, which changes <em>what</em> is visible on the map.
      </p>
      <DepthControl value={value} onChange={(d) => setSessionDepth(d)} compact label="Explanation depth for this session" />
      <div className="small" style={{ margin: '8px 0' }}>
        <strong>{DEPTH_LABELS[value]}</strong>
        <span className="subtle"> — {sessionDepth === null ? 'your profile default' : 'chosen for this session'}</span>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        {value !== profileDepth ? (
          <Button size="sm" variant="primary" onClick={() => keep.mutate(value)} disabled={keep.isPending}>
            Always use D{value}
          </Button>
        ) : null}
        <Button size="sm" onClick={() => setSessionDepth(null)} disabled={sessionDepth === null}>
          Use profile default (D{profileDepth})
        </Button>
        <Link to="/settings?tab=profile" className="small">
          Edit depth defaults
        </Link>
      </div>
      {keep.isError ? (
        <p className="small" role="alert" style={{ margin: '8px 0 0' }}>
          {errorMessage(keep.error).message}
        </p>
      ) : null}
      <p className="xs subtle" style={{ margin: '8px 0 0' }}>
        Per-domain and per-concept defaults from your profile still apply where you have set them; any depth you pick on an individual explanation wins.
      </p>
    </Popover>
  );
}

function ThemeToggle() {
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const qc = useQueryClient();
  const next = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
  const M = THEME_META[theme];
  return (
    <button
      type="button"
      className="btn ghost sm icon topbar-icon"
      aria-label={`${M.label}. Switch to ${THEME_META[next].label.toLowerCase()}`}
      title={`${M.label} — click for ${THEME_META[next].label.toLowerCase()}`}
      onClick={() => {
        setTheme(next);
        const patch: SettingsPatch = { theme: next };
        putJson<AppSettings>(api.settings(), patch)
          .then((s) => qc.setQueryData(['settings'], s))
          .catch(() => {
            /* theme is persisted locally regardless */
          });
      }}
    >
      <M.Icon size={16} aria-hidden />
    </button>
  );
}
