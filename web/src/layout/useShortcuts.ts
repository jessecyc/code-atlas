/** Keyboard shortcuts of the whole app (the list is in features/project/shortcuts.ts). */
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { OLD_PAGE_KEYS, PAGE_KEYS } from '../features/project/shortcuts';
import { projectBase } from '../lib/nav';
import { useUi } from '../state/ui';

/** how long "g" waits for its second key */
const CHORD_MS = 1200;

function isTyping(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  return Boolean(el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable || el.getAttribute('role') === 'textbox'));
}

/** Where "g <key>" leads, or null. Exported for its test. */
export function chordTarget(key: string, projectId: string | null, rev: string | null): string | null {
  if (key === 'p') return '/';
  if (key === 's') return '/settings';
  const place = PAGE_KEYS[key] ?? OLD_PAGE_KEYS[key];
  if (!projectId || place === undefined) return null;
  const url = place ? `${projectBase(projectId)}/${place}` : projectBase(projectId);
  return rev ? `${url}${url.includes('?') ? '&' : '?'}rev=${encodeURIComponent(rev)}` : url;
}

export function useShortcuts(projectId: string | null, rev: string | null, open: { find: () => void; shortcuts: () => void }): void {
  const navigate = useNavigate();
  const setAskOpen = useUi((s) => s.setAskOpen);
  const latest = useRef(open);
  latest.current = open;

  useEffect(() => {
    let chord: ReturnType<typeof setTimeout> | undefined;
    const endChord = () => {
      clearTimeout(chord);
      chord = undefined;
    };
    const onKey = (e: KeyboardEvent) => {
      const modified = e.ctrlKey || e.metaKey || e.altKey;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        latest.current.find();
        return;
      }
      if (e.defaultPrevented || modified || isTyping(e.target) || document.querySelector('dialog[open]')) return;
      if (chord) {
        endChord();
        const to = chordTarget(e.key.toLowerCase(), projectId, rev);
        if (to) {
          e.preventDefault();
          navigate(to);
        }
        return;
      }
      if (e.key === 'g') chord = setTimeout(endChord, CHORD_MS);
      else if (e.key === '/' || e.key === '?' || (e.key === 'A' && projectId)) {
        e.preventDefault();
        if (e.key === '/') latest.current.find();
        else if (e.key === '?') latest.current.shortcuts();
        else setAskOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      endChord();
    };
  }, [navigate, projectId, rev, setAskOpen]);
}
