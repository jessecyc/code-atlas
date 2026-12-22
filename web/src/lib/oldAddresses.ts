/**
 * Pages of earlier versions of the app, and where the same question is answered now. Bookmarks in the browser still hold
 * these addresses, so every one leads somewhere useful (oldAddresses.test.ts).
 */
import { pathOfNode } from './nav';

export const OLD_PAGES = ['explore', 'flows', 'facts', 'learn', 'changes', 'saved', 'knowledge', 'coverage', 'workspace'] as const;
export type OldPage = (typeof OLD_PAGES)[number];

/** parameters that mean the same on every page */
const KEPT = ['rev', 'ask'];

function newPlace(page: OldPage, sp: URLSearchParams): { path: string; params: Record<string, string> } {
  const file = pathOfNode(sp.get('node') ?? '');
  if (page === 'explore' && file) return { path: '/files', params: { path: file } };
  if (page === 'flows') return { path: '/features', params: sp.get('door') ? { id: sp.get('door')! } : {} };
  if (page === 'facts' && sp.get('section') === 'data') return { path: '/data', params: {} };
  if (page === 'coverage' || (page === 'facts' && sp.get('section') === 'read')) return { path: '/files', params: {} };
  return { path: '', params: {} };
}

/** New address for an old page. `base` is /p/:id. */
export function newAddress(base: string, page: OldPage, search: string): string {
  const old = new URLSearchParams(search);
  const { path, params } = newPlace(page, old);
  const sp = new URLSearchParams(params);
  for (const key of KEPT) if (old.get(key)) sp.set(key, old.get(key)!);
  const query = sp.toString();
  return `${base}${path}${query ? `?${query}` : ''}`;
}
