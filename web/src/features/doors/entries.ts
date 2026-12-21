/**
 * The list "What it can do", worked out from the stored doors: sections, areas, search, the name of an entry and the few
 * words that say what it does. Pure functions; every word comes from the stored facts.
 */
import { happensEveryTime, OWN_FOLDER_FILES, type Door, type DoorKind, type EffectKind, type FactRef } from '@codeatlas/shared';
import { DOOR_GROUPS, listText } from '../../lib/words';

// ---------------------------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------------------------

export interface EntryName {
  /** the whole name in one line: “Save” · “Send” and 3 more */
  text: string;
  /** texts from the screen, each shown in quotation marks; empty when the name is not screen text */
  screenTexts: string[];
  /** controls with further texts that do the same thing */
  more: number;
  /** typed or requested exactly like this: shown as code */
  literal: boolean;
}

type Named = Pick<Door, 'kind' | 'label' | 'labelFrom' | 'literal' | 'usedBy'>;

const JOINED = ' · ';
const MORE = /^(\d+) more$/;

/**
 * Several controls that do the same thing are named after the clearest of their texts: "Save · Send · 3 more". Each
 * text is taken apart only when it is the text of one of the controls, so a text that contains " · " stays whole.
 */
function screenTexts({ label, usedBy }: Named): { texts: string[]; more: number } {
  const parts = label.split(JOINED);
  const more = Number(MORE.exec(parts[parts.length - 1])?.[1] ?? 0);
  const texts = more ? parts.slice(0, -1) : parts;
  const isJoined = texts.length > 1 || more > 0;
  return isJoined && texts.every((t) => usedBy.some((u) => u.label === t)) ? { texts, more } : { texts: [label], more: 0 };
}

/** Text from the screen stands in quotation marks, unchanged; a command is named by what is typed. */
export function entryName(door: Named): EntryName {
  if (door.kind === 'command') return { text: door.literal, screenTexts: [], more: 0, literal: true };
  if (door.labelFrom !== 'screen-text') return { text: door.label, screenTexts: [], more: 0, literal: door.kind === 'address' && door.label === door.literal };
  const { texts, more } = screenTexts(door);
  const quoted = texts.map((t) => `“${t}”`).join(JOINED);
  return { text: more ? `${quoted} and ${more} more` : quoted, screenTexts: texts, more, literal: false };
}

const fileName = (path: string): string => path.split('/').pop() ?? path;

/** A control in quotation marks when its text is known; "button in room.js" and "when the page opens" are our own words. */
export function controlName({ label, ref }: { label: string; ref: FactRef }): string {
  const isOurWords = label.endsWith(` in ${fileName(ref.path)}`) || /^when (the page|a key) /.test(label);
  return isOurWords ? label : `“${label}”`;
}

/** at most this many names before "and 3 more" */
const NAMES_SHOWN = 2;
function someOf(names: string[]): string {
  const rest = names.length - NAMES_SHOWN;
  return rest > 1 ? `${names.slice(0, NAMES_SHOWN).join(', ')} and ${rest} more` : listText(names);
}

export interface EntryNote {
  /** exact spelling from the code or the file system */
  literal: string | null;
  /** the author's own words */
  quote: string | null;
  text: string | null;
}

/** The line under the name: the exact address or place, the author's description, and what else leads here. */
export function entryNote(door: Door): EntryNote {
  const others = door.usedBy.length;
  switch (door.kind) {
    case 'command':
      return {
        literal: null,
        quote: door.labelFrom === 'author-text' ? door.label : null,
        text: others ? `Also started with ${someOf(door.usedBy.map((u) => u.label))}` : null,
      };
    case 'action':
      return { literal: door.label === door.literal ? null : door.literal, quote: null, text: others > 1 ? `${others} controls do this` : null };
    default:
      return { literal: door.label === door.literal ? null : door.literal, quote: null, text: null };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// What it does, in up to three words
// ---------------------------------------------------------------------------------------------------------------

export interface EffectTag {
  kind: EffectKind;
  text: string;
}

/** what leaves this computer is named first, then what changes something; a model on this computer after that */
const TAG_ORDER = ['ai-online', 'calls-service', 'deletes', 'saves', 'sends-message', 'ai-here', 'starts-program', 'opens-page', 'browser-storage', 'reads'] as const;
type TagPart = (typeof TAG_ORDER)[number];
const TAGS_SHOWN = 3;
const LOCAL_MODEL = 'a model on this computer';
const STARTS_SERVER = 'Starts the server';

const partOf = (e: Door['effects'][number]): TagPart => (e.kind === 'asks-ai' ? (e.target === LOCAL_MODEL ? 'ai-here' : 'ai-online') : e.kind);
const kindOfPart = (part: TagPart): EffectKind => (part === 'ai-online' || part === 'ai-here' ? 'asks-ai' : part);

/** "Asks Claude (Anthropic)" and, when it happens only under a condition, "Can ask Claude (Anthropic)" */
function tagText(part: TagPart, found: Door['effects'], sometimes: boolean): string {
  const targets = [...new Set(found.flatMap((e) => e.target ?? []))];
  const [only] = targets;
  const own = found.every((e) => e.target === OWN_FOLDER_FILES);
  const say = (always: string, can: string, rest = '') => `${sometimes ? can : always}${rest}`;
  switch (part) {
    case 'ai-online':
      return targets.length === 1 ? say('Asks', 'Can ask', ` ${only}`) : targets.length ? say('Asks', 'Can ask', ` ${targets.length} AI services`) : say('Asks', 'Can ask', ' AI');
    case 'ai-here':
      return say('Uses', 'Can use', ' AI on this computer');
    case 'calls-service':
      return say('Contacts', 'Can contact', targets.length === 1 ? ` ${only}` : targets.length ? ` ${targets.length} services` : ' a service');
    case 'deletes':
      return say('Deletes', 'Can delete', own ? ` ${OWN_FOLDER_FILES}` : ' data');
    case 'saves':
      return say('Saves', 'Can save', own ? ` ${OWN_FOLDER_FILES}` : ' data');
    case 'reads':
      return say('Reads', 'Can read', ' data');
    case 'sends-message':
      return say('Sends', 'Can send', ' a message');
    case 'starts-program':
      return say('Starts', 'Can start', ' a program');
    case 'opens-page':
      return say('Opens', 'Can open', ' a page');
    case 'browser-storage':
      return say('Remembers', 'Can remember', ' in the browser');
  }
}

export function effectTags(door: Pick<Door, 'effects' | 'rankReason'>): EffectTag[] {
  const tags = TAG_ORDER.flatMap((part): EffectTag[] => {
    const found = door.effects.filter((e) => partOf(e) === part);
    return found.length ? [{ kind: kindOfPart(part), text: tagText(part, found, !happensEveryTime(found, door.effects)) }] : [];
  });
  // nearly everything reads something: worth a word only when nothing else happens
  if (tags.length > 1 && tags.at(-1)!.kind === 'reads') tags.pop();
  if (door.rankReason.startsWith(STARTS_SERVER)) tags.unshift({ kind: 'starts-program', text: STARTS_SERVER });
  return tags.slice(0, TAGS_SHOWN);
}

// ---------------------------------------------------------------------------------------------------------------
// Sections and areas
// ---------------------------------------------------------------------------------------------------------------

export interface DoorSection {
  /** first kind of the group; also the value of ?show= */
  id: DoorKind;
  title: string;
  note: string;
  doors: Door[];
}

const SECTION_NOTES: Partial<Record<DoorKind, string>> = {
  action: 'What a person can press, choose or fill in.',
  address: 'What the app’s own pages and other programs can ask the server.',
  command: 'What a person types or double-clicks to start something.',
  schedule: 'What runs on a timer or waits for a message, without anyone pressing anything.',
};
const NOTEBOOKS = { title: 'Notebooks', note: 'Files that are opened in Jupyter and run from top to bottom.' };

/** Sections in their fixed order; a section without entries is left out. */
export function sectionsOf(doors: Door[]): DoorSection[] {
  return DOOR_GROUPS.flatMap(({ label, kinds }): DoorSection[] => {
    const found = doors.filter((d) => !d.hidden && kinds.includes(d.kind));
    if (!found.length) return [];
    const [id] = kinds;
    const notebooks = found.filter((d) => d.kind === 'notebook').length;
    const own = { title: label, note: SECTION_NOTES[id] ?? '' };
    const named = !notebooks ? own : notebooks === found.length ? NOTEBOOKS : { title: `${own.title} and notebooks`, note: `${own.note} Notebooks are opened in Jupyter.` };
    return [{ id, ...named, doors: found }];
  });
}

export interface AreaGroup {
  area: string;
  doors: Door[];
}

/** The doors come ranked, so the area with the most important entry comes first. */
export function byArea(doors: Door[]): AreaGroup[] {
  const groups = new Map<string, Door[]>();
  for (const d of doors) groups.set(d.area, [...(groups.get(d.area) ?? []), d]);
  return [...groups].map(([area, inArea]) => ({ area, doors: inArea }));
}

/** The first `limit` rows, keeping the areas. A rest of one or two rows is shown as well. */
export function firstRows(groups: AreaGroup[], limit: number): { groups: AreaGroup[]; left: number } {
  const total = groups.reduce((n, g) => n + g.doors.length, 0);
  if (total <= limit + 2) return { groups, left: 0 };
  const shown: AreaGroup[] = [];
  let room = limit;
  for (const g of groups) {
    if (!room) break;
    const doors = g.doors.slice(0, room);
    shown.push({ area: g.area, doors });
    room -= doors.length;
  }
  return { groups: shown, left: total - limit };
}

// ---------------------------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------------------------

const searched = (d: Door): string =>
  [d.label, d.literal, d.area, ...d.usedBy.map((u) => u.label), ...effectTags(d).map((t) => t.text), ...d.effects.map((e) => e.target ?? '')].join('\n').toLowerCase();

/** Entries that contain every word, in their names, addresses, controls or in what they touch. */
export function findDoors(doors: Door[], query: string): Door[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? doors.filter((d) => words.every((w) => searched(d).includes(w))) : doors;
}

const LEDE_PARTS: Record<DoorKind, string> = {
  action: 'what people press',
  address: 'what the server answers',
  command: 'what is typed',
  notebook: 'the notebooks',
  schedule: 'what runs by itself',
  message: 'what runs by itself',
};

/** "Every way into the project that was found in its code: what people press and what is typed." */
export function listLede(doors: Door[]): string {
  const parts = [...new Set(sectionsOf(doors).flatMap((s) => [...new Set(s.doors.map((d) => d.kind))].map((k) => LEDE_PARTS[k])))];
  return `Every way into the project that was found in its code${parts.length ? `: ${listText(parts)}` : ''}.`;
}
