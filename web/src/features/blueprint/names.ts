/** How files, functions and addresses are written on the four pages. */

/** "POST /api/tasks" */
export const isAddress = (name: string): boolean => /^[A-Z]+ \//.test(name);
/** "createTask()"; an address, "on click (button)" and "answer to GET /api/tasks" stay as they are */
export const callText = (name: string): string => (/\s/.test(name) ? addressText(name) : `${name}()`);
/** An address that answers every kind of request (Django) is written without a kind: "/new/". */
export const addressText = (name: string): string => name.replace(/\b(ALL|ANY) (?=\/)/, '');

export const fileName = (path: string): string => path.split('/').at(-1) ?? path;

/** "…/analysis/parsers/" for a folder deep inside: its end tells it apart, its beginning is the same for all */
export function shortFolder(folder: string, max = 21): string {
  const parts = folder.split('/').filter(Boolean);
  if (folder.length <= max || parts.length < 2) return folder;
  const two = `…/${parts.slice(-2).join('/')}/`;
  return two.length <= max ? two : `…/${parts.at(-1)}/`;
}

/** "views/library.js" when two files on screen are called library.js */
export function shortNames(paths: string[]): Map<string, string> {
  const same = groupBy(paths, fileName);
  return new Map(paths.map((p) => [p, same.get(fileName(p))!.length > 1 ? p.split('/').slice(-2).join('/') : fileName(p)]));
}

/** the items by a key, in the order in which the keys come up first */
export function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = out.get(k);
    if (group) group.push(item);
    else out.set(k, [item]);
  }
  return out;
}
