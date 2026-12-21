/** Facts as Markdown. Names and quotes from the project are data: they are shown, never interpreted as markup. */
import type { EffectKind, FactRef, FactText, Quote } from '@codeatlas/shared';
import { mdCode, mdSafe } from '../learning/util.js';

/** what a way into the program leads to: with a name behind it, and without one */
export const EFFECT_WORDS: Record<EffectKind, [string, string]> = {
  reads: ['Reads', 'Reads a place that is decided while running'],
  saves: ['Saves', 'Saves to a place that is decided while running'],
  deletes: ['Deletes', 'Deletes something that is decided while running'],
  'asks-ai': ['Asks', 'Asks an AI model'],
  'calls-service': ['Contacts', 'Contacts an outside service'],
  'sends-message': ['Sends the message', 'Sends a message'],
  'starts-program': ['Starts', 'Starts a program that is chosen while running'],
  'browser-storage': ['Remembers in the browser:', 'Remembers something in the browser'],
  'opens-page': ['Opens', 'Opens a page that is decided while running'],
};

/** "server/store.js:20", "eda.ipynb cell 5 line 4", or only the file when the file itself is the fact */
export function placeLabel(ref: FactRef): string {
  if (ref.cell) return `${ref.path} cell ${ref.cell} line ${ref.cellLine}`;
  if (ref.line === null) return ref.path;
  return `${ref.path}:${ref.line}${ref.endLine && ref.endLine !== ref.line ? `-${ref.endLine}` : ''}`;
}

export function mdPlaces(refs: FactRef[]): string {
  return refs.length ? ` (${refs.map((r) => mdCode(placeLabel(r))).join(', ')})` : '';
}

/** a sentence of facts-text.ts */
export function mdFact(parts: FactText): string {
  return parts.map((p) => (typeof p === 'string' ? mdSafeInline(p) : 'strong' in p ? `**${mdSafe(p.strong)}**` : 'code' in p ? mdCode(p.code) : `"${mdSafe(p.quote)}"`)).join('');
}

/** like mdSafe, but keeps the spaces that join one part to the next */
function mdSafeInline(text: string): string {
  const lead = /^\s*/.exec(text)![0];
  const trail = text.trim() ? /\s*$/.exec(text)![0] : '';
  return `${lead}${mdSafe(text)}${trail}`;
}

export function mdFactLine(parts: FactText | null, refs: (FactRef | null)[] = []): string {
  return parts ? `- ${mdFact(parts)}${mdPlaces(refs.filter((r) => r !== null))}` : '';
}

/** the author's words, with the place they were copied from */
export function mdAuthorQuote(q: Quote): string {
  return `"${mdSafe(q.text)}" (written by the author in ${mdCode(placeLabel(q.ref))})`;
}

/** a heading and its lines; empty when there is nothing to show */
export function mdBlock(heading: string, lines: (string | null | false | undefined)[]): string {
  const kept = lines.filter((l): l is string => !!l);
  return kept.length ? `${heading}\n${kept.join('\n')}` : '';
}
