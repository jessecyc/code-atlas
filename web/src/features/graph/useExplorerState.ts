/**
 * Explorer view state.
 *  - URL (shareable, back/forward): ?node=&edge=&lens=&level=&expand=&collapse=&focus=&isolate=&flow=&view=&pfrom=&pto=
 *    Global overlays (?concept=, ?ask=, ?rev=) are preserved untouched.
 *  - sessionStorage per project: last explorer URL state, filters, viewport per lens, layout prefs -
 *    so returning from code/concept pages (or the Architecture tab) restores the exact position.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { LensId } from '@codeatlas/shared';
import { parseList } from './model';
import { DEFAULT_FILTERS, type FocusMode, type GraphFilters, type LayoutDirection, type ViewLevel, type ViewMode } from './types';

export interface ExplorerUrlState {
  node: string | null;
  edge: string | null;
  lens: LensId;
  /** null = data-driven default */
  level: ViewLevel | null;
  expand: string[];
  collapse: string[];
  focus: FocusMode | null;
  isolate: boolean;
  flow: string | null;
  view: ViewMode;
  pathFrom: string | null;
  pathTo: string | null;
}

const URL_KEYS: Record<keyof ExplorerUrlState, string> = {
  node: 'node',
  edge: 'edge',
  lens: 'lens',
  level: 'level',
  expand: 'expand',
  collapse: 'collapse',
  focus: 'focus',
  isolate: 'isolate',
  flow: 'flow',
  view: 'view',
  pathFrom: 'pfrom',
  pathTo: 'pto',
};
const EXPLORER_PARAMS = Object.values(URL_KEYS);
const LENSES: LensId[] = ['system', 'flow', 'data', 'dependency', 'deployment', 'schema', 'state', 'knowledge', 'change'];

function parse(sp: URLSearchParams): ExplorerUrlState {
  const lens = sp.get('lens') as LensId | null;
  const level = sp.get('level');
  const focus = sp.get('focus');
  return {
    node: sp.get('node'),
    edge: sp.get('edge'),
    lens: lens && LENSES.includes(lens) ? lens : 'system',
    level: level === 'A1' || level === 'A2' || level === 'A3' ? level : null,
    expand: parseList(sp.get('expand')),
    collapse: parseList(sp.get('collapse')),
    focus: focus === 'neighbors' || focus === 'upstream' || focus === 'downstream' ? focus : null,
    isolate: sp.get('isolate') === '1',
    flow: sp.get('flow'),
    view: sp.get('view') === 'table' ? 'table' : 'graph',
    pathFrom: sp.get('pfrom'),
    pathTo: sp.get('pto'),
  };
}

function write(sp: URLSearchParams, patch: Partial<ExplorerUrlState>) {
  for (const [k, v] of Object.entries(patch) as [keyof ExplorerUrlState, unknown][]) {
    const key = URL_KEYS[k];
    if (v === null || v === undefined || v === false || v === '' || (Array.isArray(v) && v.length === 0)) sp.delete(key);
    else if (Array.isArray(v)) sp.set(key, v.join(','));
    else if (v === true) sp.set(key, '1');
    else if (k === 'lens' && v === 'system') sp.delete(key);
    else if (k === 'view' && v === 'graph') sp.delete(key);
    else sp.set(key, String(v));
  }
}

function storageKey(pid: string, what: string): string {
  return `codeatlas.explorer.${pid}.${what}`;
}

function readSession<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeSession(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable - state simply is not restored */
  }
}

export type UrlUpdate = (patch: Partial<ExplorerUrlState>, opts?: { replace?: boolean }) => void;

export function useExplorerUrl(projectId: string): { state: ExplorerUrlState; update: UrlUpdate; search: string } {
  const [sp, setSp] = useSearchParams();
  const state = useMemo(() => parse(sp), [sp]);

  const update = useCallback<UrlUpdate>(
    (patch, opts) => {
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev);
          write(next, patch);
          return next;
        },
        { replace: opts?.replace },
      );
    },
    [setSp],
  );

  // Restore the last explorer state for this project when arriving without explorer params.
  useEffect(() => {
    if (!projectId) return;
    if (EXPLORER_PARAMS.some((k) => sp.has(k))) return;
    const saved = readSession<Record<string, string>>(storageKey(projectId, 'url'));
    if (!saved || !Object.keys(saved).length) return;
    setSp(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(saved)) if (EXPLORER_PARAMS.includes(k) && !next.has(k)) next.set(k, v);
        return next;
      },
      { replace: true },
    );
    // only on mount / project change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // Persist explorer params (not overlays) for this project.
  useEffect(() => {
    if (!projectId) return;
    const out: Record<string, string> = {};
    for (const k of EXPLORER_PARAMS) {
      const v = sp.get(k);
      if (v) out[k] = v;
    }
    writeSession(storageKey(projectId, 'url'), out);
  }, [projectId, sp]);

  return { state, update, search: sp.toString() };
}

/** Filters live in sessionStorage per project (they are view preferences, not shareable facts). */
export function useExplorerFilters(projectId: string): [GraphFilters, (f: GraphFilters) => void] {
  const [filters, setFilters] = useState<GraphFilters>(() => ({
    ...DEFAULT_FILTERS,
    ...(readSession<Partial<GraphFilters>>(storageKey(projectId, 'filters')) ?? {}),
  }));
  const set = useCallback(
    (f: GraphFilters) => {
      setFilters(f);
      writeSession(storageKey(projectId, 'filters'), f);
    },
    [projectId],
  );
  return [filters, set];
}

export interface ExplorerPrefs {
  direction: LayoutDirection;
  minimap: boolean;
  legend: boolean;
}

export function useExplorerPrefs(projectId: string): [ExplorerPrefs, (p: Partial<ExplorerPrefs>) => void] {
  const [prefs, setPrefs] = useState<ExplorerPrefs>(() => ({
    direction: 'RIGHT',
    minimap: true,
    legend: false,
    ...(readSession<Partial<ExplorerPrefs>>(storageKey(projectId, 'prefs')) ?? {}),
  }));
  const set = useCallback(
    (p: Partial<ExplorerPrefs>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...p };
        writeSession(storageKey(projectId, 'prefs'), next);
        return next;
      });
    },
    [projectId],
  );
  return [prefs, set];
}

export interface SavedViewport {
  x: number;
  y: number;
  zoom: number;
}

export function loadViewport(projectId: string, lens: string): SavedViewport | null {
  return readSession<SavedViewport>(storageKey(projectId, `vp.${lens}`));
}

export function saveViewport(projectId: string, lens: string, vp: SavedViewport) {
  writeSession(storageKey(projectId, `vp.${lens}`), vp);
}

/** Navigator tree expansion (separate from canvas expansion). */
export function useNavigatorExpansion(projectId: string): [Set<string>, (id: string, open?: boolean) => void, (ids: string[]) => void] {
  const [open, setOpen] = useState<Set<string>>(() => new Set(readSession<string[]>(storageKey(projectId, 'nav')) ?? []));
  const toggle = useCallback(
    (id: string, value?: boolean) => {
      setOpen((prev) => {
        const next = new Set(prev);
        const v = value ?? !next.has(id);
        if (v) next.add(id);
        else next.delete(id);
        writeSession(storageKey(projectId, 'nav'), [...next]);
        return next;
      });
    },
    [projectId],
  );
  const ensure = useCallback(
    (ids: string[]) => {
      setOpen((prev) => {
        if (ids.every((id) => prev.has(id))) return prev;
        const next = new Set(prev);
        for (const id of ids) next.add(id);
        writeSession(storageKey(projectId, 'nav'), [...next]);
        return next;
      });
    },
    [projectId],
  );
  return [open, toggle, ensure];
}

const PANEL_KEY = 'codeatlas.explorer.panels';

export function usePanelWidths(): [{ nav: number; insp: number }, (p: Partial<{ nav: number; insp: number }>) => void] {
  const [w, setW] = useState<{ nav: number; insp: number }>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(PANEL_KEY) ?? '{}') as Partial<{ nav: number; insp: number }>;
      return { nav: raw.nav ?? 268, insp: raw.insp ?? 380 };
    } catch {
      return { nav: 268, insp: 380 };
    }
  });
  const set = useCallback((p: Partial<{ nav: number; insp: number }>) => {
    setW((prev) => {
      const next = {
        nav: Math.min(480, Math.max(200, p.nav ?? prev.nav)),
        insp: Math.min(640, Math.max(300, p.insp ?? prev.insp)),
      };
      try {
        localStorage.setItem(PANEL_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);
  return [w, set];
}
