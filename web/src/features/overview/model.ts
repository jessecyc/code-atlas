/** What the Overview shows, worked out from the home response. Pure functions: every sentence is built from stored facts. */
import type { Door, HomeResponse, IncompleteReason, InsightTarget, ProjectAbout, ProjectSource, Quote, Revision, TourStop } from '@codeatlas/shared';
import { DOOR_COUNT_WORDS, firstControlText } from '@codeatlas/shared';
import { count, listText, SOURCE_WORDS } from '../../lib/words';

// ---------------------------------------------------------------------------------------------------------------
// Where the project was read from
// ---------------------------------------------------------------------------------------------------------------

const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const repository = (url: string): string => url.replace(/^https:\/\/(www\.)?/i, '').replace(/\.git$/i, '').replace(/\/$/, '');
/** "e7b6cc7": how GitHub itself shortens the name of a version */
const COMMIT_CHARS = 7;

/** Completes "Read today at 14:47 from ...". `link` is the page on GitHub, when there is one. */
export function readFrom(source: ProjectSource, revision: Pick<Revision, 'commitSha'>): { text: string; link: string | null; detail: string } {
  switch (source.kind) {
    case 'github': {
      const link = /^https:\/\/github\.com\//i.test(source.url ?? '') ? source.url! : null;
      const version = [source.ref, revision.commitSha ? `version ${revision.commitSha.slice(0, COMMIT_CHARS)}` : '', source.subdir ? `folder ${source.subdir}` : ''];
      return { text: source.url ? repository(source.url) : SOURCE_WORDS.github, link, detail: version.filter(Boolean).join(', ') };
    }
    case 'zip':
      return { text: source.fileName ? `the ZIP file ${source.fileName}` : SOURCE_WORDS.zip, link: null, detail: '' };
    case 'folder':
      return { text: source.fileName ? `the folder ${source.fileName}` : SOURCE_WORDS.folder, link: null, detail: '' };
    case 'local-path':
      return { text: source.localPath ? `the folder ${lastPart(source.localPath)} on this computer` : SOURCE_WORDS['local-path'], link: null, detail: source.subdir ?? '' };
    case 'demo':
      return { text: 'the practice projects that come with CodeAtlas', link: null, detail: '' };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// What you can do with it
// ---------------------------------------------------------------------------------------------------------------

export interface OfferRow {
  key: string;
  title: string;
  /** typed exactly like this: shown as code */
  literal: boolean;
  note: string;
  /** what the row opens; null when its place is the one named above the list */
  target: InsightTarget | null;
}
export interface OfferList {
  /** whose words these are, or where they were found */
  from: string;
  /** shown when the AI summary has a list of its own */
  shortTitle: string;
  place: Quote['ref'] | null;
  rows: OfferRow[];
}

type Offers = NonNullable<ProjectAbout['offers']>;
const OFFER_WORDS: Record<Offers['from'], { from: string; shortTitle: string }> = {
  readme: { from: 'In the author’s words', shortTitle: 'What the author says it offers' },
  menu: { from: 'From the menu of the app', shortTitle: 'What is in its menu' },
  commands: { from: 'Its commands, explained in the author’s words', shortTitle: 'Its commands' },
  notebooks: { from: 'Its notebooks, named by their first heading', shortTitle: 'Its notebooks' },
};

/** The author's own list when there is one, else the things found in the code; null when nothing was found. */
export function offerList({ about, topDoors }: Pick<HomeResponse, 'about' | 'topDoors'>): OfferList | null {
  if (about?.offers) return fromAuthor(about.offers);
  const rows = withoutRepeats(topDoors).map(doorRow);
  return rows.length ? { from: 'Found in the code', shortTitle: 'What was found in the code', place: null, rows } : null;
}

function fromAuthor(offers: Offers): OfferList {
  const codePlace = offers.from === 'commands' || offers.from === 'notebooks';
  return {
    ...OFFER_WORDS[offers.from],
    place: offers.from === 'notebooks' ? null : offers.ref,
    rows: offers.items.map((item, i) => ({
      key: `${i} ${item.title}`,
      title: item.title,
      literal: offers.from === 'commands',
      note: item.note ?? '',
      target: item.doorId ? { type: 'door', doorId: item.doorId } : codePlace ? { type: 'code', path: item.ref.path, startLine: item.ref.line ?? undefined } : null,
    })),
  };
}

/** A button and the address it asks for are one thing to the reader: only the button is listed. */
function withoutRepeats(doors: Door[]): Door[] {
  const asked = new Set(doors.flatMap((d) => (d.kind === 'action' ? d.asks.map((a) => a.doorId) : [])));
  return doors.filter((d) => !asked.has(d.id));
}

function doorRow(d: Door): OfferRow {
  const command = d.kind === 'command';
  const authorNote = command && d.labelFrom === 'author-text' ? d.label : '';
  // "button in main.js" starts a sentence; an address keeps its letters
  const where = command || d.label === d.literal ? '' : `${d.kind === 'action' ? d.literal.charAt(0).toUpperCase() + d.literal.slice(1) : d.literal}.`;
  return {
    key: d.id,
    title: command ? d.literal : d.label,
    literal: command,
    note: authorNote || [where, d.rankReason].filter(Boolean).join(' '),
    target: { type: 'door', doorId: d.id },
  };
}

/** "24 things to do on screen, 34 addresses it answers and 4 commands"; '' when nothing was found */
export function doorCountText(counts: HomeResponse['doorCounts']): string {
  const kinds = Object.keys(DOOR_COUNT_WORDS) as (keyof typeof DOOR_COUNT_WORDS)[];
  return listText(kinds.flatMap((kind) => (counts[kind] ? [count(counts[kind], ...DOOR_COUNT_WORDS[kind])] : [])));
}

// ---------------------------------------------------------------------------------------------------------------
// The first three steps
// ---------------------------------------------------------------------------------------------------------------

export interface FirstStep {
  /** the stop of the guided tour this is, so a step done here is also done there */
  stop: TourStop['id'];
  title: string;
  note: string;
  target: InsightTarget;
  /** true for an address (inside the project) that is what this step names */
  isAt: (page: string, params: URLSearchParams) => boolean;
}

/** a step has room for one short sentence; the row "Needs" has the rest */
const SHORT_NOTE = 60;

/** Only steps that lead somewhere in this project. */
export function firstSteps(home: Pick<HomeResponse, 'map' | 'topDoors' | 'glance'>): FirstStep[] {
  const steps: FirstStep[] = [];
  // the person who uses it is on the map too, but is no part of the project
  const parts = home.map?.boxes.filter((b) => b.column !== 'people').length ?? 0;
  if (parts) {
    steps.push({ stop: 'parts', isAt: (page) => page === 'explore', title: 'Look at the map', note: parts === 1 ? 'Its one part and the files in it.' : `${count(parts, 'part')} and how they work together.`, target: { type: 'map' } });
  }
  const door = home.topDoors[0];
  if (door) {
    const name = door.kind === 'command' ? door.literal : firstControlText(door);
    steps.push({ stop: 'follow-one', isAt: (page, params) => page.startsWith('flows/') || (page === 'flows' && params.has('door')), title: 'Follow one thing step by step', note: `For example “${name}”, from the start to the result.`, target: { type: 'door', doorId: door.id } });
  }
  const needs = home.glance.find((row) => row.key === 'needs');
  if (needs || home.glance.some((row) => row.key === 'start')) {
    const note = needs && needs.text.length <= SHORT_NOTE ? `It needs ${needs.text}.` : 'What it needs first, how to start it and what can be set.';
    // without a section the page opens at "Start it"
    steps.push({ stop: 'start-it', isAt: (page, params) => page === 'facts' && (params.get('section') ?? 'start') === 'start' && !params.get('q'), title: 'See what it needs to run', note, target: { type: 'facts', section: 'start' } });
  }
  return steps;
}

/** The step whose page this address is: "/p/1/facts?section=start" is "See what it needs to run", other facts are not. */
export function stepAt(steps: FirstStep[], address: string | null | undefined): FirstStep | null {
  const [, page, search] = /^\/p\/[^/]+\/([^?#]+)(\?[^#]*)?/.exec(address ?? '') ?? [];
  return (page && steps.find((s) => s.isAt(page, new URLSearchParams(search)))) || null;
}

// ---------------------------------------------------------------------------------------------------------------
// What was not read
// ---------------------------------------------------------------------------------------------------------------

/** What helps, for each reason a project can be incomplete. */
export const INCOMPLETE_HELP: Record<IncompleteReason['code'], string> = {
  limit: 'Read it again and choose only the folder you want to understand.',
  unreadable: 'Close the programs that use them, then read the project again.',
  'code-too-large': 'Such files are often made by a tool. If not, splitting them helps.',
  'python-missing': 'Install Python, then read the project again.',
  'reader-failed': 'Everything else was read. Reading it again can help.',
  'left-out-at-import': 'Read it again and choose a smaller folder, or give its path on this computer.',
};
