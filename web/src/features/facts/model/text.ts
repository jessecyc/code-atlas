import { plainText, type FactRef } from '@codeatlas/shared';
import { placeText } from '../../../components/Place';
import type { FactGroup, FactItem, SectionModel } from './types';

/** the rest of a long list of places is counted, so the line stays readable where it is pasted */
const MAX_PLACES = 4;

function placesText(refs: FactRef[]): string {
  const places = [...new Set(refs.map(placeText))];
  if (!places.length) return '';
  const rest = places.length - MAX_PLACES;
  return ` (${places.slice(0, MAX_PLACES).join(', ')}${rest > 0 ? ` and ${rest} more` : ''})`;
}

export function itemText(item: FactItem): string {
  const note = item.note ? ` ${plainText(item.note)}` : '';
  // the line of a measured file starts with the file itself
  if (item.measure) return `- ${plainText(item.text)}: ${item.measure.text}`;
  const fields = item.fields?.length ? ` Fields: ${item.fields.map((f) => `${f.name}${f.type ? ` (${f.type})` : ''}`).join(', ')}.` : '';
  return `- ${item.label ? `${item.label}: ` : ''}${plainText(item.text)}${note}${fields}${placesText(item.refs)}`.replace(/\s+/g, ' ');
}

function groupText(g: FactGroup): string {
  const gaps = (g.gaps ?? []).map((gap) => `- Not in this list: ${gap.text}${placesText(gap.refs)}`);
  return [g.title, ...g.items.map(itemText), ...gaps].join('\n');
}

/** A section as plain text: to paste into a message, a ticket or a document. */
export function sectionText(projectName: string, section: SectionModel, nothingFound: string): string {
  const head = [`${projectName}: ${section.label}`, section.countText, section.lead ? plainText(section.lead) : ''].filter(Boolean).join('\n');
  const body = section.groups.length ? section.groups.map(groupText).join('\n\n') : nothingFound;
  return `${head}\n\n${body}\n\nRead from the files by CodeAtlas. Places are written as file:line.\n`;
}
