import { asksIfSafe, plainText } from '@codeatlas/shared';
import { placeText } from '../../../components/Place';
import { IN_SHORT } from './before';
import type { FactItem, SectionModel } from './types';

export interface FoundIn {
  section: SectionModel;
  items: FactItem[];
}

const searchable = (item: FactItem): string =>
  [plainText(item.text), item.note ? plainText(item.note) : '', item.measure?.text ?? '', ...(item.fields ?? []).map((f) => f.name), ...item.refs.map(placeText)].join('\n').toLowerCase();

export const searchWords = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

/** Every line, in any section, that holds all the words. */
export function findFacts(sections: SectionModel[], query: string): FoundIn[] {
  const words = searchWords(query);
  if (!words.length) return [];
  const lines = (section: SectionModel) => section.groups.flatMap((g) => g.items);
  // somebody who types "virus" has a question, and no line holds that word
  const isAnswer = (section: SectionModel) => section.id === 'before' && asksIfSafe(query);
  return sections
    .map((section) => {
      const items = lines(section).filter((item) => words.every((w) => searchable(item).includes(w)));
      return { section, items: items.length || !isAnswer(section) ? items : (section.groups.find((g) => g.id === IN_SHORT)?.items ?? []) };
    })
    .filter((found) => found.items.length > 0);
}
