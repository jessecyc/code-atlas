/**
 * The guided tour: the same seven stops for every project, each filled with this project's facts and the author's own
 * words, never with a guess. A stop that has nothing to show is left out. A stop names at most a few ideas of the
 * library, and only ideas that this project provably uses.
 */
import type { AnalysisBundle, CheckItem, Door, DoorEffect, FactRef, InsightTarget, MapArrow, ProjectFacts, Statement, TourStop } from '@codeatlas/shared';
import {
  aiCallsText,
  aiModelText,
  browserText,
  connectText,
  count,
  databaseText,
  firstControlText,
  howToStartText,
  needText,
  plainText,
  mainPorts,
  OWN_FOLDER_FILES,
  portText,
  startText,
  tableText,
  type FactText,
} from '@codeatlas/shared';
import { stepsOf } from '../insight/doors.js';
import { savedFileFacts, startNote, startRefs } from '../insight/home.js';
import { needRefs, settingFacts } from '../insight/quick-answers.js';
import { getConcept } from '../knowledge/index.js';

type Insight = NonNullable<AnalysisBundle['insight']>;
type StopId = TourStop['id'];

/** a card stays short: the page behind its action has the rest */
const MAX_FACTS = 6;
const MAX_IDEAS = 3;

interface StopPlan {
  id: StopId;
  title: string;
  /** what the stop is about, true for any project */
  about: string;
  action: (insight: Insight) => TourStop['action'];
  /** library ideas that help here, in the order a newcomer needs them */
  ideas: string[];
  facts: (insight: Insight, bundle: AnalysisBundle) => Statement[];
}

type Section = NonNullable<Extract<InsightTarget, { type: 'facts' }>['section']>;
const opens = (label: string, target: InsightTarget) => (): TourStop['action'] => ({ label, target });
const factsSection = (label: string, section: Section) => opens(label, { type: 'facts', section });

const STOPS: StopPlan[] = [
  {
    id: 'what-it-is',
    title: 'What it is',
    about: 'Start with how the author describes the project.',
    action: opens('Read the overview', { type: 'home' }),
    ideas: ['client-server-model', 'single-page-applications', 'cli-applications', 'large-language-models', 'machine-learning-basics'],
    facts: whatItIs,
  },
  {
    id: 'parts',
    title: 'The big parts',
    about: 'A program is usually made of a few big parts, each with one job. Here they are, and how they work together.',
    action: opens('Open the map', { type: 'map' }),
    ideas: ['client-server-model', 'modules-and-imports', 'http', 'single-page-applications', 'containers'],
    facts: parts,
  },
  {
    id: 'follow-one',
    title: 'One thing it does, step by step',
    about: 'Following one thing from start to end shows how the parts work together.',
    action: followAction,
    ideas: ['http', 'rest-api', 'fetch-and-ajax', 'dom-and-events', 'input-validation', 'cli-applications'],
    facts: followOne,
  },
  {
    id: 'data',
    title: 'Where it keeps data',
    about: 'What a program keeps between two uses is stored somewhere: in a database, in files or in the browser.',
    action: factsSection('See all of its data', 'data'),
    ideas: ['relational-databases', 'sql', 'sqlite', 'orm', 'key-value-stores', 'json', 'dataframes'],
    facts: data,
  },
  {
    id: 'outside',
    title: 'Services outside it',
    about: 'Some work is done by services of other companies, which the program contacts over the internet.',
    action: factsSection('See the outside services', 'services'),
    ideas: ['large-language-models', 'http', 'prompt-engineering', 'embeddings', 'secrets-management'],
    facts: outside,
  },
  {
    id: 'start-it',
    title: 'How to start it',
    about: 'Before it runs, a program usually needs some programs installed and a few settings.',
    action: factsSection('See how to start it', 'start'),
    ideas: ['package-management', 'configuration-and-environment', 'cli-applications', 'containers', 'nodejs-runtime'],
    facts: startIt,
  },
  {
    id: 'check-up',
    title: 'Check-up',
    about: 'CodeAtlas looked for things that often cause trouble. These were found.',
    action: factsSection('See the whole check-up', 'check'),
    ideas: ['error-handling', 'unit-testing', 'input-validation', 'secrets-management', 'authentication'],
    facts: checkUp,
  },
];

export const TOUR_STOP_IDS: readonly StopId[] = STOPS.map((s) => s.id);

/** The stops that have something to show, with the reader's ticks. */
export function tourStops(bundle: AnalysisBundle, done: ReadonlySet<string>): TourStop[] {
  const { insight } = bundle;
  if (!insight) return [];
  const proven = new Set(bundle.conceptInstances.map((i) => i.conceptId));
  return STOPS.flatMap((plan): TourStop[] => {
    const found = plan.facts(insight, bundle);
    if (!found.length) return [];
    return [
      {
        id: plan.id,
        title: plan.title,
        statements: [{ basis: 'library', text: plan.about, refs: [] }, ...found],
        action: plan.action(insight),
        ideas: helpfulIdeas(plan.ideas, proven),
        done: done.has(plan.id),
      },
    ];
  });
}

function helpfulIdeas(slugs: string[], proven: ReadonlySet<string>): TourStop['ideas'] {
  return slugs.flatMap((slug) => {
    const concept = proven.has(`concept:${slug}`) ? getConcept(slug) : undefined;
    return concept ? [{ id: concept.id, name: concept.name }] : [];
  }).slice(0, MAX_IDEAS);
}

// ---------------------------------------------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------------------------------------------

/** A fact of the code; without a place it is not said. The same sentence twice becomes one with both places. */
function said(text: FactText | string | null, refs: (FactRef | null | undefined)[]): Statement[] {
  const places = refs.filter((r): r is FactRef => Boolean(r));
  if (!text || !places.length) return [];
  return [{ basis: 'code', text: typeof text === 'string' ? text : plainText(text), refs: places }];
}

function quoted(text: string, ref: FactRef): Statement {
  return { basis: 'quote', text, refs: [ref] };
}

function shortList(statements: Statement[]): Statement[] {
  const byText = new Map<string, Statement>();
  for (const s of statements) {
    const known = byText.get(s.text);
    byText.set(s.text, known ? { ...known, refs: [...known.refs, ...s.refs] } : s);
  }
  return [...byText.values()].slice(0, MAX_FACTS);
}

// ---------------------------------------------------------------------------------------------------------------
// The stops
// ---------------------------------------------------------------------------------------------------------------

const OFFERS_INTRO: Record<NonNullable<Insight['about']['offers']>['from'], (n: number) => string> = {
  readme: (n) => `The README lists ${count(n, 'thing')} you can do with it.`,
  menu: (n) => `Its menu offers ${count(n, 'choice')}.`,
  commands: (n) => `It has ${count(n, 'command')}, each described by the author.`,
  notebooks: (n) => `It has ${count(n, 'notebook')}.`,
};

function whatItIs({ about }: Insight): Statement[] {
  if (!about) return [];
  const offers = about.offers;
  const offered = (offers?.items ?? []).map((o) =>
    // a command is its literal; its help text is the author's
    offers?.from === 'commands' && o.note ? { basis: 'code' as const, text: `${o.title}: "${o.note}"`, refs: [o.ref] } : quoted(o.title, o.ref),
  );
  const words = about.inEnglish ?? about.authorWords;
  const author = words ? [quoted(words.text, words.ref)] : [];
  // the card has room for the author's words, the count and a few of the things; the count says when not all are shown
  const room = MAX_FACTS - author.length - 1;
  const cut = new Set(offered.map((o) => o.text)).size > room ? ' The first ones:' : '';
  const intro = offers && offered.length ? said(`${OFFERS_INTRO[offers.from](offered.length)}${cut}`, [offers.ref]) : [];
  return shortList([...author, ...intro, ...offered]);
}

function parts({ map }: Insight): Statement[] {
  const titles = new Map(map.boxes.map((b) => [b.id, b.title]));
  const inside = map.boxes.filter((b) => b.column !== 'people');
  const boxes = inside.map((b) => said(`${[b.title, [b.sub, ...b.facts].filter(Boolean).join('; ')].filter(Boolean).join(': ')}.`, b.proof.slice(0, 2)));
  const arrows = map.arrows
    .filter((a) => inside.some((b) => b.id === a.from))
    .map((a) => said(arrowText(a, titles.get(a.from) ?? '', titles.get(a.to) ?? ''), a.proof.slice(0, 2)));
  const intro = said(`The map shows ${count(inside.length, 'part')}.`, inside.flatMap((b) => b.proof.slice(0, 1)));
  return shortList([...intro, ...boxes.slice(0, 3).flat(), ...arrows.slice(0, 2).flat()]);
}

/** "Web page → Server: asks for data (32 addresses)." The titles of the map are names, singular or plural. */
function arrowText({ verb, detail }: MapArrow, from: string, to: string): string {
  return `${from} → ${to}: ${verb}${detail ? ` (${detail})` : ''}.`;
}

const firstDoor = ({ doors }: Insight): Door | undefined => doors.find((d) => d.hidden === null);

function followAction(insight: Insight): TourStop['action'] {
  const door = firstDoor(insight);
  return { label: 'Follow it step by step', target: door ? { type: 'door', doorId: door.id } : { type: 'doors' } };
}

/** [what it does every time, what it can do under a condition] */
const EFFECT_WORDS: Record<DoorEffect['kind'], [string, string]> = {
  reads: ['reads', 'can read'],
  saves: ['saves', 'can save'],
  deletes: ['deletes', 'can delete'],
  'asks-ai': ['asks', 'can ask'],
  'calls-service': ['contacts', 'can contact'],
  'sends-message': ['sends a message to', 'can send a message to'],
  'starts-program': ['starts', 'can start'],
  'browser-storage': ['keeps', 'can keep'],
  'opens-page': ['opens', 'can open'],
};

/** "It can delete data/sessions/*.json." What only one of two servers does is said as such. */
function effectText(e: DoorEffect, door: Door): string {
  const target = e.target === OWN_FOLDER_FILES ? OWN_FOLDER_FILES : placeWords(e.target!);
  const only = e.versions?.length === 1 ? door.answeredBy[e.versions[0]]?.ref.path : undefined;
  return `It ${EFFECT_WORDS[e.kind][e.sometimes ? 1 : 0]} ${target}${e.kind === 'browser-storage' ? ' in the browser' : ''}.${only ? ` Only ${only} does this.` : ''}`;
}

/** "<DATA_DIR>/uploads/*.zip" is "uploads/*.zip in the folder named in DATA_DIR" */
function placeWords(target: string): string {
  const inSetting = /^<(\w+)>\/?(.*)$/.exec(target);
  if (!inSetting) return target;
  return inSetting[2] ? `${inSetting[2]} in the folder named in ${inSetting[1]}` : `the place named in ${inSetting[1]}`;
}

/** The thing the list of what it can do puts first, with its checks and what it changes, in the order of its steps. */
function followOne(insight: Insight, bundle: AnalysisBundle): Statement[] {
  const door = firstDoor(insight);
  if (!door) return [];
  const where = door.labelRef ?? door.answeredBy[0]?.ref;
  const asked = door.asks.map((a) => said(`It asks the server: ${a.literal}.`, [insight.doors.find((d) => d.id === a.doorId)?.answeredBy[0]?.ref]));
  const before = [
    ...said(door.literal === door.label ? `It starts with ${door.literal}.` : `It starts with "${firstControlText(door)}" (${door.literal}).`, [where]),
    ...asked.flat(),
    ...door.guards.slice(0, 2).flatMap((g) => said(`First it checks: ${g.text}`, [g.ref])),
  ];
  // the door lists what matters most first; what the card has room for is told in the order it happens
  const effects = door.effects.filter((e) => e.target !== null).slice(0, Math.max(1, MAX_FACTS - before.length));
  return shortList([...before, ...inStepOrder(effects, door, bundle).flatMap((e) => said(effectText(e, door), [e.ref]))]);
}

function inStepOrder(effects: DoorEffect[], door: Door, bundle: AnalysisBundle): DoorEffect[] {
  const { steps } = stepsOf(bundle, door, 0);
  const at = (e: DoorEffect) => {
    const i = steps.findIndex((s) => s.ref?.path === e.ref.path && s.ref.line === e.ref.line);
    return i < 0 ? steps.length : i;
  };
  return [...effects].sort((a, b) => at(a) - at(b));
}

function data({ facts }: Insight): Statement[] {
  const { databases, tables, browser } = facts.data;
  return shortList([
    ...databases.flatMap((d) => said(databaseText(d), d.places.map((p) => p.ref))),
    ...tables.slice(0, 2).flatMap((t) => said(tableText(t), [t.ref])),
    ...savedFileFacts(facts, MAX_FACTS).flatMap((f) => said(f.text, f.refs)),
    ...browser.flatMap((b) => said(browserText(b), [b.writtenAt[0] ?? b.readAt[0]])),
  ]);
}

function outside({ facts }: Insight): Statement[] {
  const { services, ai } = facts;
  return shortList([
    ...services.connects.flatMap((c) => said(connectText(c), c.proof.slice(0, 2).map((p) => p.ref))),
    ...ai.models.flatMap((m) => said(aiModelText(m), [m.ref])),
    ...said(aiCallsText(ai), ai.calls.slice(0, 3).map((c) => c.ref)),
  ]);
}

function startIt({ facts }: Insight): Statement[] {
  const { start } = facts;
  const main = howToStartText(start);
  const ways = main ? said(main, startRefs(start)) : start.starts.slice(0, 2).flatMap((s) => said(startText(s), [s.ref]));
  const note = (about: 'order' | 'needs'): Statement[] => {
    const found = startNote(start, about);
    return found ? [quoted(found.text, found.ref)] : [];
  };
  const before = [...ways, ...note('order'), ...start.needs.flatMap((n) => said(needText(n), needRefs(n))), ...note('needs'), ...mainPorts(start).flatMap((p) => said(portText(p), [p.ref]))];
  // the count takes one place of its own
  return shortList([...before, ...settingFacts(facts, Math.min(2, Math.max(0, MAX_FACTS - before.length - 1)))]);
}

const WORTH_A_LOOK: CheckItem['group'][] = ['fix', 'know'];

function checkUp({ facts }: Insight): Statement[] {
  const checks: ProjectFacts['checks'] = WORTH_A_LOOK.flatMap((group) => facts.checks.filter((c) => c.group === group));
  return shortList(checks.flatMap((c) => said(c.text, c.refs)));
}
