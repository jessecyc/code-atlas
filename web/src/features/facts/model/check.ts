import type { CheckItem } from '@codeatlas/shared';
import { CHECK_GROUPS, count } from '../../../lib/words';
import type { FactGroup } from './types';

const ABOUT: Record<CheckItem['group'], string> = {
  fix: 'Something does not fit together here.',
  know: 'Often fine, but better known than not.',
  fine: 'Checked, with nothing to worry about.',
  developer: 'Ways of writing code that can be risky. Somebody who knows the code can tell whether they matter here.',
};

export function checkGroups(checks: CheckItem[]): FactGroup[] {
  return CHECK_GROUPS.map(({ id, label }) => ({
    id,
    title: label,
    about: ABOUT[id],
    items: checks.filter((c) => c.group === id).map((c) => ({ id: c.id, text: [c.text], note: [`Looked at: ${c.lookedAt}`], refs: c.refs })),
    folded: id === 'fine' || id === 'developer',
  })).filter((g) => g.items.length > 0);
}

/** only what is worth a look is counted, not what is fine */
export function checkCount(checks: CheckItem[]): { count: number; countText: string } {
  const n = checks.filter((c) => c.group === 'fix' || c.group === 'know').length;
  return { count: n, countText: n ? count(n, 'thing worth a look', 'things worth a look') : '' };
}
