/**
 * What the reader is looking at, from the address: the target stored with a saved place or a note, and its name.
 * The address itself always restores the exact view; the target lets the server notice when the thing it points to is
 * gone from a newer version. Addresses of earlier app versions are translated first (lib/oldAddresses.ts).
 */
import type { Depth, NavTarget } from '@codeatlas/shared';
import { LEVEL_DEPTH, type FactsSection } from '@codeatlas/shared';
import { levelFromSearch } from '../../lib/nav';
import { newAddress, OLD_PAGES, type OldPage } from '../../lib/oldAddresses';
import { factsSectionLabel, PROJECT_MENU_PAGES, PROJECT_TABS } from '../../lib/words';
import { conceptName, flowName, nodeLabel, stepTitle, targetText, type NameIndex } from './names';

interface View {
  /** 'explore', 'flows', ...; '' for the overview */
  page: string;
  /** the part after the page, e.g. the id in /flows/:id */
  sub: string;
  sp: URLSearchParams;
}

function parseView(pathname: string, search: string, hash: string): View {
  const m = /^(\/p\/[^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?\/?$/.exec(pathname);
  const page = m?.[2] ?? '';
  if (m && (OLD_PAGES as readonly string[]).includes(page)) {
    const now = new URL(newAddress(m[1], page as OldPage, search, hash), 'http://local');
    return parseView(now.pathname, now.search, '');
  }
  return { page, sub: m?.[3] ? decodeURIComponent(m[3]) : '', sp: new URLSearchParams(search) };
}

function lineParam(sp: URLSearchParams, key: string): number | undefined {
  const n = Number(sp.get(key));
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

function targetOf({ page, sub, sp }: View): NavTarget {
  // an idea opened on top of a page is what the reader is looking at
  const idea = sp.get('concept');
  if (idea) {
    const level = levelFromSearch(sp.toString());
    return { type: 'concept', conceptId: idea, depth: level ? (LEVEL_DEPTH[level] as Depth) : undefined };
  }
  const node = sp.get('node');
  const edge = sp.get('edge');
  const path = sp.get('path');
  if (page === 'explore' && edge) return { type: 'edge', edgeId: edge };
  if (page === 'explore' && node) return { type: 'node', nodeId: node, lens: (sp.get('lens') as never) ?? undefined };
  if (page === 'flows' && sub) return { type: 'flow', flowId: sub, stepId: sp.get('step') ?? undefined };
  if (page === 'code' && path) return { type: 'code', path, startLine: lineParam(sp, 'line'), endLine: lineParam(sp, 'end') };
  if (page === 'facts') return { type: 'coverage', section: sp.get('section') ?? undefined };
  return { type: 'home' };
}

export function deriveViewTarget(pathname: string, search: string, hash = ''): NavTarget {
  return targetOf(parseView(pathname, search, hash));
}

function pageLabel(page: string): string {
  return [...PROJECT_TABS, ...PROJECT_MENU_PAGES].find((p) => p.path === page)?.label ?? 'Overview';
}

/**
 * Suggested name for saving the current view. Names come from `names` (data the app already loaded); ids are never
 * shown: without a name, the label says what kind of thing it is.
 */
export function defaultViewLabel(pathname: string, search: string, hash = '', names?: NameIndex | null): string {
  const view = parseView(pathname, search, hash);
  const page = pageLabel(view.page);
  const t = targetOf(view);
  switch (t.type) {
    case 'node': {
      const l = nodeLabel(t.nodeId, names);
      return `${page}: ${l.name}${l.detail ? ` ${l.detail}` : ''}`;
    }
    case 'edge':
      return `${page}: a connection`;
    case 'flow': {
      const step = t.stepId ? stepTitle(t.flowId, t.stepId, names) : null;
      return `${page}: ${flowName(t.flowId, names) ?? 'a path step by step'}${step ? ` (step: ${step})` : ''}`;
    }
    case 'code':
      return `${page}: ${t.path}${t.startLine ? `:${t.startLine}` : ''}`;
    case 'concept':
      return `Idea: ${conceptName(t.conceptId)}`;
    case 'coverage':
      return t.section ? `${page}: ${factsSectionLabel(t.section as FactsSection)}` : page;
    case 'home': {
      const folder = view.page === 'explore' ? view.sp.get('folder') : null;
      return folder ? `${page}: ${folder}` : page;
    }
  }
}

/** What a saved place or a note points to; places without a target of their own are named after their page. */
export function describeViewTarget(target: NavTarget, url?: string, names?: NameIndex | null): string {
  if ((target.type === 'home' || target.type === 'coverage') && url) {
    try {
      const u = new URL(url, 'http://local');
      return defaultViewLabel(u.pathname, u.search, u.hash, names);
    } catch {
      return pageLabel('');
    }
  }
  return targetText(target, names);
}
