/** Lists on screen: their order, which the arrow keys follow, and what each line shows. No React, tested in project.test.ts. */

/** The items group after group, each group where its first item was, the items of a group in their own order. */
export function inShownOrder<T extends { group: string }>(items: readonly T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  return [...groups.values()].flat();
}

/** The groups of a list that is in shown order, each item with its place in the whole list. */
export function groupsOf<T extends { group: string }>(items: readonly T[]): { name: string; items: { item: T; index: number }[] }[] {
  const out: { name: string; items: { item: T; index: number }[] }[] = [];
  items.forEach((item, index) => {
    const last = out[out.length - 1];
    if (last?.name === item.group) last.items.push({ item, index });
    else out.push({ name: item.group, items: [{ item, index }] });
  });
  return out;
}

const plain = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** The second line of a result, unless it only says the name again ("GET /api/status" under "GET /api/status"). */
export function detailBeside(label: string, detail: string | undefined): string | undefined {
  return detail && plain(detail) !== plain(label) ? detail : undefined;
}

/** The item ↑, ↓, Home or End moves to from `from`; ↓ after the last goes to the first and ↑ before the first to the last. */
export function nextInMenu<T>(items: readonly T[], from: unknown, key: string): T | null {
  if (!items.length) return null;
  const at = items.indexOf(from as T);
  if (key === 'Home') return items[0];
  if (key === 'End') return items[items.length - 1];
  if (key === 'ArrowDown') return items[at < 0 ? 0 : (at + 1) % items.length];
  if (key === 'ArrowUp') return items[at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length];
  return null;
}
