/**
 * What the Facts page shows, as plain data. The page, "find in the facts" and "copy as text" all read the same
 * description, so a line can never be on one of them and missing on another.
 */
import type { FactGap, FactRef, FactsSection, FactText } from '@codeatlas/shared';

/** One fact: a line that ends in the place it comes from. */
export interface FactItem {
  id: string;
  /** stands before the sentence when lines about different things share a list */
  label?: string;
  text: FactText;
  note?: FactText;
  refs: FactRef[];
  /** when a thing is used in different ways: the places by use, "Saved here", "Read here" */
  uses?: { label: string; refs: FactRef[] }[];
  /** the fact is a size: the line starts with the file and ends with this, "781 lines" */
  measure?: { text: string; value: number };
  /** what a table holds */
  fields?: { name: string; type: string | null; key: 'primary' | 'foreign' | null }[];
}

export interface FactGroup {
  id: string;
  title: string;
  /** one line below the title, when the title does not say it all */
  about?: string;
  items: FactItem[];
  /** what the list could not include; said next to the list */
  gaps?: FactGap[];
  /** closed until the reader opens it */
  folded?: boolean;
  /** lines shown before "Show all", when that is not the usual number */
  first?: number;
}

export interface SectionModel {
  id: FactsSection;
  label: string;
  about: string;
  /** beside the entry in the contents list; null for a section whose lines are no list of like things */
  count: number | null;
  /** the same number in words, "24 settings"; empty when the section says it in another way */
  countText: string;
  /** the one sentence that matters most, when there is one */
  lead?: FactText;
  groups: FactGroup[];
}

/** a group only when it has something to say */
export function groupsWithContent(groups: FactGroup[]): FactGroup[] {
  return groups.filter((g) => g.items.length > 0 || (g.gaps?.length ?? 0) > 0);
}

/** Gaps that belong to several groups together are said below the last one; without any group they are all there is to say. */
export function withGaps(groups: FactGroup[], gaps: FactGap[]): FactGroup[] {
  if (!gaps.length) return groups;
  if (!groups.length) return [{ id: 'gaps', title: 'Could not be listed', items: [], gaps }];
  return groups.map((g, i) => (i === groups.length - 1 ? { ...g, gaps } : g));
}
