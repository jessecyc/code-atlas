/**
 * The address of "What it can do": ?show= and ?q= choose what the list shows; ?door= opens an entry, with ?step=,
 * ?view=picture and ?version= (which of two servers). The choices of the list stay in the address while an entry is
 * open, so the way back leads to the same list.
 */
export const OPEN_PARAMS = ['door', 'step', 'view', 'version'] as const;

type Patch = Record<string, string | number | null | undefined>;

/** The search part with some parameters changed; null, undefined, '' and 0 remove one. */
export function patched(search: string | URLSearchParams, patch: Patch): string {
  const sp = new URLSearchParams(search);
  for (const [key, value] of Object.entries(patch)) {
    if (value) sp.set(key, String(value));
    else sp.delete(key);
  }
  const text = sp.toString();
  return text ? `?${text}` : '';
}

/** Open an entry from the list or from another entry: at its first step, in its first version. */
export function doorSearch(search: string | URLSearchParams, doorId: string): string {
  return patched(search, { step: null, view: null, version: null, door: doorId });
}

export function listSearch(search: string | URLSearchParams): string {
  return patched(search, Object.fromEntries(OPEN_PARAMS.map((p) => [p, null])));
}
