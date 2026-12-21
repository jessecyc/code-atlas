/** What a name of one's own may look like; the same rules as on the server (server/src/routes/workspace.ts). */
export const NAME_MAX = 80;

export const tidyName = (name: string): string => name.normalize('NFC').trim();

/** The problem with a name in one sentence, or null. */
export function nameProblem(typed: string): string | null {
  const name = tidyName(typed);
  if (!name) return 'Enter a name.';
  if (name.length > NAME_MAX) return `Use at most ${NAME_MAX} characters.`;
  return [...name].some(isUnsafe) ? 'Remove line breaks and invisible characters.' : null;
}

/** control characters, and characters that change the direction of text or are invisible */
function isUnsafe(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff;
}
