import { DOOR_COUNT_WORDS, DOOR_KIND_LABEL, reachText, scheduleText, serverText, type Door, type DoorKind, type DoorsResponse, type FactText, type ProjectFacts, type TwinServers } from '@codeatlas/shared';
import { count, listText } from '../../../lib/words';
import { groupsWithContent, type FactGroup, type FactItem } from './types';

function doorText(d: Door): FactText {
  switch (d.kind) {
    case 'action':
      return [d.labelFrom === 'screen-text' ? { quote: d.label } : { strong: d.label }, `, ${d.literal}`];
    case 'address':
      return [{ strong: d.literal }];
    default:
      return [{ code: d.literal }];
  }
}

/** the author's words; for an address what the code behind it does, in the same words as on "What it can do" */
function doorNote(d: Door): FactText | null {
  if (d.labelFrom === 'author-text' && d.label !== d.literal) return [{ quote: d.label }];
  return d.kind === 'address' && d.rankReason ? [d.rankReason] : null;
}

function doorItem(d: Door): FactItem {
  const note = doorNote(d);
  return {
    id: d.id,
    text: doorText(d),
    ...(note ? { note } : {}),
    refs: d.answeredBy.length ? d.answeredBy.map((a) => a.ref) : d.labelRef ? [d.labelRef] : [],
  };
}

/** `counted` leaves out catch-all addresses, which say nothing about what a server offers */
function twinItem(t: TwinServers, counted: ReadonlySet<string>): FactItem {
  const onlyIn = (title: string, literals: string[]): FactText => {
    const own = literals.filter((l) => counted.has(l));
    return own.length ? [` Only in ${title}: ${listText(own)}.`] : [];
  };
  return {
    id: `${t.a.title}|${t.b.title}`,
    text: [{ strong: t.a.title }, ' and ', { strong: t.b.title }, ` answer the same ${count(t.shared, 'address', 'addresses')}.`],
    note: ['A change in one does not reach the other.', ...onlyIn(t.a.title, t.onlyA), ...onlyIn(t.b.title, t.onlyB)],
    refs: [t.a.ref, t.b.ref],
  };
}

/** "GET /api/cases" beside "POST /api/cases", not beside the other GETs */
const pathFirst = (d: Door) => d.literal.replace(/^(\w+)\s+(.*)$/, '$2 $1');
const byPath = (a: Door, b: Door) => a.area.localeCompare(b.area) || pathFirst(a).localeCompare(pathFirst(b));

export function doorGroups(facts: ProjectFacts, doors: DoorsResponse): FactGroup[] {
  const visible = doors.doors.filter((d) => d.hidden === null);
  const listed = new Set(visible.map((d) => d.literal));
  const timers = facts.schedules.filter((s) => !listed.has(s.name)).map((s) => ({ id: s.name, text: scheduleText(s), refs: [s.ref] }));
  const list = (kind: DoorKind): FactGroup => ({
    id: kind,
    title: DOOR_KIND_LABEL[kind],
    items: [...visible.filter((d) => d.kind === kind).sort(kind === 'address' ? byPath : () => 0).map(doorItem), ...(kind === 'schedule' ? timers : [])],
  });
  return groupsWithContent([
    list('action'),
    {
      id: 'servers',
      title: 'Programs that wait for requests',
      items: facts.servers.items.map((s) => {
        const reach = reachText(s);
        return { id: s.id, text: serverText(s), ...(reach ? { note: reach } : {}), refs: [s.ref, ...(s.reach.ref ? [s.reach.ref] : [])] };
      }),
      gaps: facts.servers.gaps,
    },
    { id: 'twins', title: 'The same server twice', items: doors.twins.map((t) => twinItem(t, listed)) },
    ...(['address', 'command', 'notebook', 'message', 'schedule'] as const).map(list),
    {
      id: 'left-out',
      title: 'Also found, but not counted above',
      items: doors.hiddenGroups.map((g) => ({ id: g.reason, text: [g.text], refs: [] })),
      folded: true,
    },
  ]);
}

export function doorCount(facts: ProjectFacts, doors: DoorsResponse): { count: number; countText: string } {
  const listed = doorGroups(facts, doors).filter((g) => g.id in DOOR_COUNT_WORDS);
  return {
    count: listed.reduce((sum, g) => sum + g.items.length, 0),
    countText: listText(listed.map((g) => count(g.items.length, ...DOOR_COUNT_WORDS[g.id as DoorKind]))),
  };
}
