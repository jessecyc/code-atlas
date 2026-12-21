/**
 * GET .../quick-answers: the common questions that facts alone can answer. The wording of a fact comes from
 * shared/src/facts-text.ts. A statement names the places it was read from; only two kinds have none: "nothing was
 * found" (every file that was read was searched) and counts over the whole list of files.
 */
import type { AnalysisBundle, Door, FactRef, FactsSection, InsightTarget, InventoryFile, ProjectFacts, QuickAnswersResponse, SettingFact, Statement } from '@codeatlas/shared';
import {
  BEFORE_RUN_LEAD,
  DOOR_COUNT_WORDS,
  NOTHING_FOUND,
  aiModelText,
  beforeRun,
  browserText,
  builtAddressText,
  connectText,
  count,
  databaseText,
  fetchedAndRunText,
  howToStartText,
  isClosedDocument,
  listed,
  mainPorts,
  needText,
  opensText,
  pageLoadText,
  plainText,
  portText,
  SAFETY_QUESTION,
  serverText,
  settingText,
  shapeText,
  startText,
  temporaryFilesText,
} from '@codeatlas/shared';
import type { FactText } from '@codeatlas/shared';
import { classifyPath } from '../analysis/inventory.js';
import { fileKind } from '../analysis/inventory/kinds.js';
import type { RevisionScope } from '../routes/helpers.js';
import { countByKind, madeOfText, savedFileFacts, startRefs } from './home.js';

type Insight = NonNullable<AnalysisBundle['insight']>;
type QuickAnswer = QuickAnswersResponse['answers'][number];

/** an answer stays short; the link under it leads to the whole list */
const MAX_STATEMENTS = 6;

export function quickAnswersResponse(scope: RevisionScope): QuickAnswersResponse {
  const { insight, inventory } = scope.entry.bundle;
  return { revisionId: scope.revision.id, state: insight ? 'ready' : 'needs-update', answers: insight ? quickAnswers(insight, inventory) : [] };
}

export function quickAnswers(insight: Insight, inventory: InventoryFile[]): QuickAnswer[] {
  const { facts } = insight;
  return [
    answer('can-do', 'What can it do?', canDo(insight), { label: 'What it can do', target: { type: 'doors' } }),
    answer('start', 'How do I start it?', howToStart(facts), factsLink('start', 'Start it')),
    ...(facts.before ? [answer('safe', SAFETY_QUESTION, isItSafe(facts), factsLink('before', 'Before you run it'))] : []),
    answer('data', 'Where is its data kept?', whereData(facts), factsLink('data', 'Data')),
    answer('services', 'Which outside services does it use?', whichServices(facts), factsLink('services', 'Outside services')),
    answer('settings', 'Which settings does it need?', orNothing(settingFacts(facts, MAX_STATEMENTS), 'settings'), factsLink('settings', 'Settings')),
    answer('made-of', 'What is it made of?', madeOf(facts, inventory), factsLink('shape', 'Size and shape')),
    answer('not-read', 'Which files were not read?', notRead(insight), factsLink('read', 'What was read')),
  ];
}

const answer = (id: string, question: string, statements: Statement[], more: QuickAnswer['more']): QuickAnswer => ({ id, question, statements, more });

function factsLink(section: FactsSection, label: string): { label: string; target: InsightTarget } {
  return { label, target: { type: 'facts', section } };
}

/** null when the fact has no sentence */
function said(text: FactText | string | null, refs: (FactRef | null | undefined)[]): Statement[] {
  if (!text) return [];
  return [{ basis: 'code', text: typeof text === 'string' ? text : plainText(text), refs: refs.filter((r): r is FactRef => Boolean(r)) }];
}

const orNothing = (statements: Statement[], section: keyof typeof NOTHING_FOUND): Statement[] => (statements.length ? statements : said(NOTHING_FOUND[section], []));

function howToStart({ start }: ProjectFacts): Statement[] {
  const main = howToStartText(start);
  const ways = main ? said(main, startRefs(start)) : start.starts.slice(0, MAX_STATEMENTS).flatMap((s) => said(startText(s), [s.ref]));
  const notes = (start.notes ?? []).map((q): Statement => ({ basis: 'quote', text: q.text, refs: [q.ref] }));
  return [...orNothing(ways, 'start'), ...start.needs.flatMap((n) => said(needText(n), needRefs(n))), ...mainPorts(start).flatMap((p) => said(portText(p), [p.ref])), ...notes];
}

/** where the version stands, and where a start file installs the program */
export const needRefs = (n: ProjectFacts['start']['needs'][number]): FactRef[] => [n.ref, ...(n.canInstall ?? []).map((c) => c.ref)];

/** One line of every group of "Before you run it", never an answer: CodeAtlas cannot tell. */
function isItSafe(facts: ProjectFacts): Statement[] {
  const lines = beforeRun(facts).flatMap(({ id, short }) => {
    const quote = id === 'author' ? short?.text.find((part): part is { quote: string } => typeof part === 'object' && 'quote' in part) : undefined;
    return quote ? [{ basis: 'quote' as const, text: quote.quote, refs: short!.refs }] : said(short?.text ?? null, short?.refs ?? []);
  });
  return [{ basis: 'library', text: BEFORE_RUN_LEAD, refs: [] }, ...lines];
}

function whereData(facts: ProjectFacts): Statement[] {
  const { data } = facts;
  return orNothing(
    [
      ...data.databases.flatMap((d) => said(databaseText(d), d.places.map((p) => p.ref))),
      ...savedFileFacts(facts, MAX_STATEMENTS).flatMap((f) => said(f.text, f.refs)),
      ...data.browser.slice(0, MAX_STATEMENTS).flatMap((b) => said(browserText(b), [b.writtenAt[0] ?? b.readAt[0]])),
      ...data.files.gaps.flatMap((g) => said(g.text, g.refs)),
      ...(data.files.temporary ? said(temporaryFilesText(data.files.temporary), [...data.files.temporary.writtenAt, ...data.files.temporary.deletedAt]) : []),
    ],
    'data',
  );
}

function whichServices({ services, ai, before }: ProjectFacts): Statement[] {
  return orNothing(
    [
      ...services.connects.flatMap((c) => said(connectText(c), c.proof.slice(0, 2).map((p) => p.ref))),
      ...services.builtAddresses.flatMap((b) => said(builtAddressText(b), b.refs.slice(0, 2))),
      ...(before?.pageLoads ?? []).flatMap((l) => said(pageLoadText(l), l.refs.slice(0, 2))),
      ...(before?.fetchedAndRun ?? []).flatMap((f) => said(fetchedAndRunText(f.host), [f.ref])),
      ...(before?.opens ?? []).flatMap((o) => said(opensText(o), o.refs.slice(0, 2))),
      ...ai.models.flatMap((m) => said(aiModelText(m), [m.ref])),
    ],
    'services',
  );
}

/** The author's own list of settings to fill in (.env.example) comes first, then settings named in other documents. */
const explained = (s: SettingFact): number => (!s.documentedAt ? 2 : fileKind({ path: s.documentedAt.path, ...classifyPath(s.documentedAt.path) }) === 'settings-template' ? 0 : 1);

/** Among settings that are explained equally well: what the app cannot do without, keys, then the ones without a value of their own. */
function settingsToLookAt({ settings }: ProjectFacts): SettingFact[] {
  const place = (s: SettingFact) => 4 * explained(s) + (s.whenMissing.kind === 'stops' ? 0 : s.looksSecret ? 1 : s.whenMissing.kind === 'none-found' ? 2 : 3);
  return [...settings.items].sort((a, b) => place(a) - place(b));
}

/** How many settings there are, and at most `max` of them, each with what happens without it. The guided tour uses it too. */
export function settingFacts(facts: ProjectFacts, max: number): Statement[] {
  const first = settingsToLookAt(facts).slice(0, max);
  const all = facts.settings.items.length;
  if (!all) return [];
  const more = all > first.length && first.length > 0 ? ` ${first.length === 1 ? 'One to look at first' : 'The first ones to look at'}:` : '';
  return [...said(`The code reads ${count(all, 'setting')}.${more}`, (first.length ? first : facts.settings.items.slice(0, 1)).map((s) => s.readAt[0] ?? s.documentedAt)), ...first.flatMap((s) => said(settingText(s), [s.readAt[0] ?? s.documentedAt]))];
}

/** The author's list when there is one, then what was counted. */
function canDo({ about, doors }: Insight): Statement[] {
  const offers = about.offers?.items ?? [];
  const inWords = offers.map(
    (o): Statement => (about.offers?.from === 'commands' && o.note ? { basis: 'code', text: `${o.title}: "${o.note}"`, refs: [o.ref] } : { basis: 'quote', text: o.title, refs: [o.ref] }),
  );
  return orNothing([...inWords, ...doorCountStatement(doors)], 'doors');
}

function doorCountStatement(all: Door[]): Statement[] {
  const doors = all.filter((d) => d.hidden === null);
  const counts = Object.entries(countByKind(doors)) as [Door['kind'], number][];
  if (!counts.length) return [];
  const parts = counts.sort((a, b) => b[1] - a[1]).map(([kind, n]) => count(n, ...DOOR_COUNT_WORDS[kind]));
  return said(`In the code: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`, doors.slice(0, 3).map((d) => d.answeredBy[0]?.ref ?? d.labelRef));
}

function madeOf({ libraries, servers, shape }: ProjectFacts, inventory: InventoryFile[]): Statement[] {
  const mostUsed = [...libraries].filter((l) => !l.onlyForDevelopment && l.usedInFiles > 0).sort((a, b) => b.usedInFiles - a.usedInFiles).slice(0, 5);
  return [
    ...said(`${madeOfText(inventory)}.`, []),
    ...servers.items.flatMap((s) => said(serverText(s), [s.ref])),
    ...(mostUsed.length ? said(`It installs ${count(libraries.length, 'library', 'libraries')}. The most used: ${mostUsed.map((l) => l.name).join(', ')}.`, mostUsed.map((l) => l.firstUse)) : []),
    ...(shape.codeFiles ? said(shapeText(shape), shape.biggest.slice(0, 1).map((b) => ({ path: b.path, line: null }))) : []),
  ];
}

function notRead({ reading, files }: Insight): Statement[] {
  const closed = files.filter((f) => f.readState === 'closed').map((f) => ({ path: f.path, line: null }));
  // a report or a poster says more about the project than a table of numbers
  const documents = closed.filter((f) => isClosedDocument(f.path));
  const some = documents.slice(0, MAX_STATEMENTS);
  return [
    ...said(reading.sentence, documents.length ? [] : closed.slice(0, 5)),
    ...said(
      documents.length
        ? [`CodeAtlas reads text files only, so it did not open ${documents.length === 1 ? 'this document' : `these ${documents.length} documents`}. Open ${documents.length === 1 ? 'it' : 'them'} from the project folder: `, ...listed(some.map((f) => ({ strong: f.path }))), documents.length > some.length ? ' and others.' : '.']
        : null,
      some,
    ),
    ...reading.foldersClosed.slice(0, MAX_STATEMENTS).flatMap((f) => said(`The folder ${f.path.replace(/\/$/, '')} was left closed. ${f.reason}`, [])),
    ...reading.incomplete.flatMap((r) => said(r.text, 'paths' in r ? r.paths.slice(0, 5).filter((p) => !p.endsWith('/')).map((path) => ({ path, line: null })) : [])),
  ];
}
