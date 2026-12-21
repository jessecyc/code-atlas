/** "Before you run it": one line per question first, then everything that was found about each, folded. */
import { beforeRun, type BeforeRunGroup, type BeforeRunLine, type ProjectFacts } from '@codeatlas/shared';
import type { FactGroup, FactItem } from './types';

/** what each of the short lines is about */
const LABEL: Record<BeforeRunGroup['id'], string> = {
  programs: 'Installs and starts',
  updates: 'Updates itself',
  files: 'Saves and deletes',
  sites: 'Contacts',
  devices: 'Asks your browser for',
  reach: 'Who can reach it',
  secrets: 'Passwords and keys',
  tools: 'Beside the app',
  author: 'The author',
};

const itemOf = ({ id, text, note, refs }: BeforeRunLine): FactItem => ({ id, text, note, refs });

/** the lines that say the most; the author's own words stand in a group of their own right below */
export const IN_SHORT = 'short';

export function beforeGroups(facts: ProjectFacts): FactGroup[] {
  const groups = beforeRun(facts);
  if (!groups.length) return [];
  const short = groups.flatMap((g) => (g.short && !(g.id === 'author' && g.lines.length) ? [{ ...itemOf(g.short), label: LABEL[g.id] }] : []));
  const details = groups.filter((g) => g.lines.length + g.gaps.length > 0);
  // the author's words first: they answer what the files alone cannot
  const [author, rest] = [details.filter((g) => g.id === 'author'), details.filter((g) => g.id !== 'author')];
  return [
    { id: IN_SHORT, title: 'In short', items: short },
    ...author.map((g) => ({ id: g.id, title: g.title, about: 'In the author’s words: every section, with the sentence right below its heading.', items: g.lines.map(itemOf), first: 6 })),
    ...rest.map((g) => ({ id: g.id, title: g.title, items: g.lines.map(itemOf), gaps: g.gaps, folded: true })),
  ];
}
