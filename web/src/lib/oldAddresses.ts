/**
 * Addresses of earlier versions of the app, and where the same content is now. Saved links, notes and "continue where
 * you left off" still hold them, so every one keeps working (oldAddresses.test.ts lists them all).
 */
import { coverageSection, levelFromSearch } from './nav';

/** project pages that no longer exist under their old name */
export const OLD_PAGES = ['knowledge', 'coverage', 'workspace'] as const;
export type OldPage = (typeof OLD_PAGES)[number];

/** where the new place is: sub-path under /p/:id, and the parameters that choose the place there */
interface NewPlace {
  path: string;
  params: Record<string, string>;
}

function knowledge(sp: URLSearchParams, search: string): NewPlace {
  const idea = sp.get('c');
  const level = levelFromSearch(search);
  if (sp.get('view') === 'tech') return { path: '/facts', params: { section: 'libraries' } };
  if (idea) return { path: '/learn', params: { concept: idea, ...(level ? { text: level } : {}) } };
  return { path: '/learn', params: { tab: 'ideas' } };
}

function workspace(section: string): NewPlace {
  switch (section) {
    case 'conversations':
      return { path: '', params: { ask: '1', history: '1' } };
    case 'export':
      return { path: '', params: { open: 'download' } };
    case 'project-settings':
      return { path: '/settings', params: {} };
    default:
      return { path: '/saved', params: {} };
  }
}

function newPlace(page: OldPage, sp: URLSearchParams, search: string, section: string): NewPlace {
  if (page === 'knowledge') return knowledge(sp, search);
  if (page === 'workspace') return workspace(section);
  return { path: '/facts', params: { section: coverageSection(section) } };
}

/** New address for an old page; every other parameter (?rev=, ?concept=, ?ask=) is kept. `base` is /p/:id. */
export function newAddress(base: string, page: OldPage, search: string, hash: string): string {
  const sp = new URLSearchParams(search);
  const { path, params } = newPlace(page, sp, search, hash.replace(/^#/, ''));
  if (page === 'knowledge') for (const used of ['c', 'depth', 'view']) sp.delete(used);
  for (const [key, value] of Object.entries(params)) sp.set(key, value);
  const query = sp.toString();
  return `${base}${path}${query ? `?${query}` : ''}`;
}
