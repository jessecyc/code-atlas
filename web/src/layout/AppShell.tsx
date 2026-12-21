/**
 * The frame of every page: the bar, the page, and what can open on top of any page (an idea, find, the AI set-up, the
 * list of shortcuts, short messages).
 */
import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useMatch, useSearchParams } from 'react-router-dom';
import { AiSetupDialog } from '../features/ai/AiSetupDialog';
import { ConceptDrawer } from '../features/concept/ConceptDrawer';
import { CommandPalette } from '../features/project/CommandPalette';
import { Dialog } from '../features/project/Dialog';
import { ShortcutsTable } from '../features/project/ShortcutsTable';
import { ToastRegion } from '../features/project/toast';
import { ConnectionBand } from './ConnectionBand';
import { TopBar } from './TopBar';
import { useAppearance } from './useAppearance';
import { useShortcuts } from './useShortcuts';

/** Start a new page at its top, and keep keyboard users in it when the link they followed is gone. */
function usePageStart(pathname: string, hash: string) {
  const previous = useRef(pathname);
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    const main = document.getElementById('main');
    if (!main) return;
    if (!hash) main.scrollTo({ top: 0 });
    if (!document.activeElement || document.activeElement === document.body) main.focus({ preventScroll: true });
  }, [pathname, hash]);
}

export function AppShell() {
  const { pathname, hash } = useLocation();
  const [sp] = useSearchParams();
  const projectId = useMatch('/p/:projectId/*')?.params.projectId ?? null;
  const rev = sp.get('rev');
  const [finding, setFinding] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  useAppearance();
  usePageStart(pathname, hash);
  useShortcuts(projectId, rev, { find: () => setFinding(true), shortcuts: () => setShortcutsOpen(true) });

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to the page
      </a>
      <TopBar projectId={projectId} rev={rev} onFind={() => setFinding(true)} onShortcuts={() => setShortcutsOpen(true)} />
      <ConnectionBand />
      <main id="main" className="app-main" tabIndex={-1}>
        <Outlet />
      </main>
      <ConceptDrawer />
      <CommandPalette open={finding} onClose={() => setFinding(false)} projectId={projectId} rev={rev} />
      <Dialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} title="Keyboard shortcuts">
        <ShortcutsTable />
      </Dialog>
      <AiSetupDialog />
      <ToastRegion />
    </div>
  );
}
