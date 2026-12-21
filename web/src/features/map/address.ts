/**
 * What the Map shows, from its address:
 *   ?box=<id>                      the map with the details of one box
 *   ?box=<id>&view=inside          what is inside that box;  &folder=<path> for a folder in it
 *   ?view=list                     the map as text
 *   ?view=diagram&...              the detailed diagram (pages/ExplorerPage.tsx)
 */
export interface MapPlace {
  boxId: string | null;
  folder: string | null;
  inside: boolean;
  list: boolean;
}

export function readPlace(search: string): MapPlace {
  const sp = new URLSearchParams(search);
  const boxId = sp.get('box') || null;
  const folder = boxId ? sp.get('folder') || null : null;
  return { boxId, folder, inside: Boolean(boxId) && (Boolean(folder) || sp.get('view') === 'inside'), list: sp.get('view') === 'list' };
}

/** The same address with another place on the map; everything that is not about the map stays. */
export function placeSearch(search: string, place: Partial<MapPlace>): string {
  const { boxId = null, folder = null, inside = false, list = false } = place;
  const sp = new URLSearchParams(search);
  for (const key of ['box', 'folder', 'view']) sp.delete(key);
  if (boxId) sp.set('box', boxId);
  if (boxId && folder) sp.set('folder', folder);
  else if (boxId && inside) sp.set('view', 'inside');
  else if (list) sp.set('view', 'list');
  const s = sp.toString();
  return s ? `?${s}` : '';
}
