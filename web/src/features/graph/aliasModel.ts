/**
 * Pure alias helpers (no React): display names, accessible labels and client-side validation that
 * mirrors the server (server/src/routes/workspace.ts). Aliases are user annotations, never generated facts.
 */
import type { NodeAlias } from '@codeatlas/shared';

export type AliasMap = ReadonlyMap<string, NodeAlias>;

export const ALIAS_MAX = 80;
export const ALIAS_NOTE_MAX = 500;

/** the name to show: the user alias when there is one, else the generated name */
export function displayName(node: { id: string; name: string }, aliases: AliasMap): string {
  return aliases.get(node.id)?.alias ?? node.name;
}

/** plain text for accessible names, tooltips and announcements: "Alias (your alias for Generated)" */
export function aliasLabel(node: { id: string; name: string }, aliases: AliasMap): string {
  const a = aliases.get(node.id);
  return a ? `${a.alias} (your alias for ${node.name})` : node.name;
}

/** Client-side validation mirroring the server (trimmed 1-80 characters, no control or text-direction characters). */
export function validateAlias(alias: string, note: string): string | null {
  const a = alias.normalize('NFC').trim();
  if (!a) return 'Enter a name.';
  if (a.length > ALIAS_MAX) return `Use at most ${ALIAS_MAX} characters.`;
  if (unsafeChars(a, false)) return 'Remove line breaks, control or text-direction characters.';
  const n = note.normalize('NFC').trim();
  if (n.length > ALIAS_NOTE_MAX) return `Keep the note under ${ALIAS_NOTE_MAX} characters.`;
  if (unsafeChars(n, true)) return 'Remove control or text-direction characters from the note.';
  return null;
}

function unsafeChars(s: string, allowLineBreaks: boolean): boolean {
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (allowLineBreaks && (c === 9 || c === 10 || c === 13)) continue;
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return true;
    if ((c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff) return true;
  }
  return false;
}
