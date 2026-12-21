/** GET .../home: everything the Overview shows, in one request. Every sentence is put together from stored facts. */
import type { AnalysisBundle, Door, FactRef, FactsSection, GlanceRow, HomeResponse, InventoryFile, ProjectFacts, Quote, ServerFact, TwinServers } from '@codeatlas/shared';
import { chosenFolderText, count, fileText, howToStartText, isContacted, keptInBrowser, licenseText, mainPorts, needShortText, onlyWhenText, onYourComputer, plainText } from '@codeatlas/shared';
import type { FactText } from '@codeatlas/shared';
import { diffBundles } from '../analysis/query.js';
import { isFolderEntry } from '../analysis/inventory.js';
import { languageName } from '../analysis/inventory/kinds.js';
import { publicRevision } from '../db/index.js';
import type { RevisionScope } from '../routes/helpers.js';
import type { AppContext } from '../services/types.js';

const TOP_DOORS = 6;
const TOP_CHECKS = 3;
/** the rows Tests and Licence of the glance say these already */
const SAID_IN_GLANCE = new Set(['no-tests', 'no-license']);

export async function homeResponse(app: AppContext, scope: RevisionScope): Promise<HomeResponse> {
  const insight = scope.entry.bundle.insight;
  const doors = (insight?.doors ?? []).filter((d) => d.hidden === null);
  const checks = (insight?.facts.checks ?? []).filter((c) => !SAID_IN_GLANCE.has(c.id));
  return {
    project: scope.project,
    revision: publicRevision(scope.revision),
    state: insight ? 'ready' : 'needs-update',
    about: insight?.about ?? null,
    map: insight?.map ?? null,
    glance: insight ? glanceRows(insight.facts, scope.entry.bundle.inventory, insight.twins) : [],
    topDoors: doors.slice(0, TOP_DOORS),
    doorCounts: countByKind(doors),
    topChecks: [...checks.filter((c) => c.group === 'fix'), ...checks.filter((c) => c.group === 'know')].slice(0, TOP_CHECKS),
    reading: insight?.reading ?? null,
    firstFiles: insight ? firstFiles(insight) : [],
    changed: await changedSince(app, scope),
  };
}

const FIRST_FILES = 6;

/** The description, what runs first, the servers, then the files most others need; never a file that was left closed. */
export function firstFiles({ about, doors, facts, files }: NonNullable<AnalysisBundle['insight']>): HomeResponse['firstFiles'] {
  const open = new Set(files.filter((f) => f.readState !== 'closed').map((f) => f.path));
  const command = doors.find((d) => d.kind === 'command' && !d.hidden);
  const picks = [
    ...(about.readmePath ? [{ path: about.readmePath, why: 'describes the project' }] : []),
    ...(command?.answeredBy ?? []).map((a) => ({ path: a.ref.path, why: 'runs first' })),
    ...facts.servers.items.map((s) => ({ path: s.ref.path, why: `answers ${count(s.addresses, 'address', 'addresses')}` })),
    ...facts.shape.mostUsed.map((f) => ({ path: f.path, why: `used by ${count(f.usedBy, 'file')}` })),
  ];
  // the first reason a file is named for is the one that counts
  return picks.filter((p, i) => open.has(p.path) && picks.findIndex((q) => q.path === p.path) === i).slice(0, FIRST_FILES);
}

export function countByKind(doors: Door[]): HomeResponse['doorCounts'] {
  const counts: HomeResponse['doorCounts'] = {};
  for (const d of doors) counts[d.kind] = (counts[d.kind] ?? 0) + 1;
  return counts;
}

// ---------------------------------------------------------------------------------------------------------------
// The rows of facts
// ---------------------------------------------------------------------------------------------------------------

const MAX_NAMES = 3;

/** "a, b and c", "a, b, c and 4 more" */
function listed(all: string[], max = MAX_NAMES, last: 'and' | 'or' = 'and'): string {
  const names = [...new Set(all)];
  if (names.length > max) return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1)}` : (names[0] ?? '');
}

const fileCount = (refs: FactRef[]): number => new Set(refs.map((r) => r.path)).size;

/** Rows without a fact are left out; only tests and the licence say that there are none. */
export function glanceRows(facts: ProjectFacts, inventory: InventoryFile[], twins: TwinServers[]): GlanceRow[] {
  const row = (key: GlanceRow['key'], label: string, section: FactsSection, found: { text: string; refs: FactRef[] } | null): GlanceRow[] =>
    found && found.text ? [{ key, label, text: found.text, refs: found.refs, section }] : [];
  return [
    ...row('start', 'Start it', 'start', startRow(facts)),
    ...row('needs', 'Needs', 'start', needsRow(facts)),
    ...row('opens-at', 'Opens at', 'start', portsRow(facts)),
    ...row('on-your-computer', 'On your computer', 'before', onYourComputer(facts)),
    ...row('runs-as', 'Runs as', 'doors', serversRow(facts, twins)),
    ...row('talks-to', 'Talks to', 'services', servicesRow(facts)),
    ...row('keeps-data', 'Keeps data in', 'data', dataRow(facts)),
    ...row('settings', 'Settings', 'settings', settingsRow(facts)),
    ...row('made-of', 'Made of', 'shape', { text: madeOfText(inventory), refs: [] }),
    ...row('tests', 'Tests', 'shape', { text: facts.shape.testFiles ? `${count(facts.shape.testFiles, 'file')} of test code` : 'No automated tests were found.', refs: [] }),
    ...row('license', 'Licence', 'shape', licenseRow(facts)),
  ];
}

type Found = { text: string; refs: FactRef[] } | null;

function startRow({ start }: ProjectFacts): Found {
  if (!start.starts.length) return null;
  const main = howToStartText(start);
  if (!main) return { text: listed(start.starts.map((s) => s.command)), refs: start.starts.slice(0, MAX_NAMES).map((s) => s.ref) };
  const order = startNote(start, 'order');
  return { text: `${plainText(main)}${order ? ` The author writes: "${order.text}"` : ''}`, refs: [...startRefs(start), ...(order ? [order.ref] : [])] };
}

/** The author's first sentence about the order in which files are run, or about what it takes to run them; the Facts page has all of them. */
export const startNote = ({ notes = [] }: ProjectFacts['start'], about: 'order' | 'needs'): Quote | null => notes.find((n) => n.about === about) ?? null;

/** the places behind howToStartText: the usual way, and what has to be typed before it */
export function startRefs({ starts, first = [] }: ProjectFacts['start']): FactRef[] {
  return [...starts.filter((s) => s.main || s.page).map((s) => s.ref), ...first.map((f) => f.ref)];
}

function needsRow({ start }: ProjectFacts): Found {
  const needs = start.needs.map((n) => plainText(needShortText(n)));
  const short = start.needs.every((n) => !n.onlyFor && !n.canInstall);
  const note = startNote(start, 'needs');
  const written = needs.join(short ? ', ' : '; ');
  return { text: note ? `${written ? `${written}. ` : ''}The author writes: "${note.text}"` : written, refs: [...start.needs.flatMap((n) => [n.ref, ...(n.canInstall ?? []).map((c) => c.ref)]), ...(note ? [note.ref] : [])] };
}

/** the ports of the main way to start; the others are on the Facts page */
function portsRow({ start }: ProjectFacts): Found {
  const ports = mainPorts(start);
  const one = (p: (typeof ports)[number], i: number) => `${i ? 'port' : 'Port'} ${p.port}${p.command && ports.length > 1 ? ` with ${p.command}` : ''}${p.changeWith ? `, unless ${p.changeWith} is set` : ''}`;
  return ports.length ? { text: ports.map(one).join('; '), refs: ports.map((p) => p.ref) } : null;
}

/** two servers that answer the same addresses are one server in two versions; one that runs elsewhere is said apart */
function serversRow({ servers }: ProjectFacts, twins: TwinServers[]): Found {
  const all = servers.items;
  if (!all.length) return null;
  const name = (s: ServerFact) => `${s.ref.path} (${s.runsAt ? '' : `${s.framework}, `}${count(s.addresses, 'address', 'addresses')})`;
  const here = all.filter((s) => !s.runsAt);
  const twinOf = (s: ServerFact) => twins.flatMap((t) => (t.a.ref.path === s.ref.path ? [t.b.ref.path] : t.b.ref.path === s.ref.path ? [t.a.ref.path] : []));
  const versions = here.filter((s) => twinOf(s).some((path) => here.some((o) => o.ref.path === path)));
  const single = here.filter((s) => !versions.includes(s));
  const online = all.filter((s) => s.runsAt);
  const text = [
    versions.length ? `1 server in ${versions.length} versions: ${listed(versions.map(name), MAX_NAMES, 'or')}` : '',
    single.length ? `${versions.length ? `${count(single.length, 'more server')}` : count(single.length, 'server')}: ${listed(single.map(name))}` : '',
    ...online.map((s) => `online at ${s.runsAt!.company}: ${name(s)}`),
  ].filter(Boolean);
  return { text: text.join('; '), refs: [...versions, ...single, ...online].map((s) => s.ref) };
}

/** What the code contacts, each with its condition; then the addresses it only reads, which a setting or a file turns on. */
function servicesRow({ services }: ProjectFacts): Found {
  const used = services.connects.filter(isContacted);
  const possible = services.connects.filter((c) => !isContacted(c));
  const name = (c: (typeof used)[number]) => `${c.name}${c.onlyWhen ? ` ${plainText(onlyWhenText(c.onlyWhen))}` : ''}`;
  const from = (c: (typeof used)[number]) => count(fileCount(c.proof.filter((p) => p.how === 'library' || p.how === 'request').map((p) => p.ref)), 'file');
  const parts = used.length > MAX_NAMES ? [listed(used.map((c) => c.name))] : used.map((c) => `${name(c)}, from ${from(c)}`);
  if (possible.length) parts.push(`${used.length ? 'can also contact' : 'can contact'} ${listed(possible.map((c) => c.host ?? c.name))}`);
  return { text: parts.join('; '), refs: [...used, ...possible].flatMap((c) => c.proof[0]?.ref ?? []) };
}

type SavedFile = ProjectFacts['data']['files']['items'][number];

/** Files the project writes: the ones that most of the code works with first, hidden files last. */
export function savedFiles({ data }: ProjectFacts): SavedFile[] {
  const uses = (f: SavedFile) => fileCount([...f.writtenAt, ...f.readAt, ...f.deletedAt]) - (f.place.startsWith('.') ? 100 : 0);
  return data.files.items.filter((f) => f.writtenAt.length > 0).sort((a, b) => uses(b) - uses(a));
}

/** Sentences about the files it writes, at most `max` of them. A folder the reader can choose is said once, before its files. */
export function savedFileFacts(facts: ProjectFacts, max: number): { text: FactText; refs: FactRef[] }[] {
  const shown = savedFiles(facts).slice(0, max);
  const line = (f: SavedFile) => ({ text: fileText({ ...f, orInside: null }), refs: f.writtenAt.slice(0, 2) });
  const settings = [...new Set(shown.flatMap((f) => f.orInside ?? []))];
  return [
    ...settings.flatMap((name) => {
      const inside = shown.filter((f) => f.orInside === name);
      if (inside.length === 1) return [{ text: fileText(inside[0]), refs: inside[0].writtenAt.slice(0, 2) }];
      const readAt = facts.settings.items.find((s) => s.name === name)?.readAt.slice(0, 1);
      return [{ text: chosenFolderText(name), refs: readAt ?? inside[0].writtenAt.slice(0, 1) }, ...inside.map(line)];
    }),
    ...shown.filter((f) => !f.orInside).map(line),
  ];
}

/** "SQLite database (data/app.db); Redis when CACHE is redis; 2 tables; files: data/sessions/*.json; your browser (3 values)" */
function dataRow(facts: ProjectFacts): Found {
  const { data } = facts;
  const written = savedFiles(facts);
  const inBrowser = keptInBrowser(data.browser);
  const databases = data.databases.map((d) => {
    const place = d.places[0]?.place;
    if (d.onlyWhen) return `${d.name} ${plainText(onlyWhenText(d.onlyWhen))}`;
    if (d.withDocker) return `${d.name} with Docker`;
    return `${d.name} database${place ? ` (${place})` : ''}`;
  });
  const parts = [
    ...databases,
    data.tables.length ? count(data.tables.length, 'table') : '',
    written.length ? `files: ${listed(written.map((f) => f.place))}` : data.files.gaps.some((g) => g.kind === 'decided-while-running') ? 'files whose place is decided while it runs' : '',
    inBrowser.length ? `your browser (${count(inBrowser.length, 'value')})` : '',
  ].filter(Boolean);
  const refs = [...data.databases.flatMap((d) => d.places[0]?.ref ?? []), ...data.tables.map((t) => t.ref), ...written.map((f) => f.writtenAt[0]), ...inBrowser.map((b) => b.writtenAt[0])];
  return { text: parts.join('; '), refs: refs.slice(0, 5) };
}

/** "26 settings, 22 of them in .env.example" */
function settingsRow({ settings }: ProjectFacts): Found {
  const all = settings.items;
  if (!all.length) return null;
  const described = all.flatMap((s) => s.documentedAt ?? []);
  const places = [...new Set(described.map((r) => r.path))];
  const known = described.length === all.length ? (all.length === 1 ? 'mentioned' : 'all mentioned') : `${described.length} of them mentioned`;
  return {
    text: `${count(all.length, 'setting')}${described.length ? `, ${known} in ${places.length === 1 ? places[0] : 'the documents'}` : ''}`,
    refs: all.slice(0, 5).flatMap((s) => s.readAt[0] ?? s.documentedAt ?? []),
  };
}

/** a licence without its text is only named, and by which file */
function licenseRow({ shape }: ProjectFacts): Found {
  const found = shape.license ?? shape.licenseField;
  return { text: shape.license?.name ?? licenseText(shape), refs: found ? [found.ref] : [] };
}

const MAX_LANGUAGES = 4;

/** "155 files: 53 Python, 38 JavaScript, 25 JSON, 24 Markdown and 15 others"; also counts the files left closed */
export function madeOfText(inventory: InventoryFile[]): string {
  const files = inventory.filter((f) => !isFolderEntry(f));
  const languages = new Map<string, number>();
  for (const f of files) {
    const name = languageName(f.language);
    if (name) languages.set(name, (languages.get(name) ?? 0) + 1);
  }
  const top = [...languages].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_LANGUAGES);
  if (!top.length) return count(files.length, 'file');
  const others = files.length - top.reduce((sum, [, n]) => sum + n, 0);
  const parts = [...top.map(([name, n]) => `${n.toLocaleString('en')} ${name}`), ...(others ? [count(others, 'other')] : [])];
  return `${count(files.length, 'file')}: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Compared with the version before
// ---------------------------------------------------------------------------------------------------------------

type Changed = HomeResponse['changed'];
/** comparing two versions takes a moment, and neither of them changes */
const compared = new WeakMap<AnalysisBundle, Map<string, Changed>>();

async function changedSince(app: AppContext, scope: RevisionScope): Promise<Changed> {
  const before = app.repos.projects
    .listRevisions(scope.project.id)
    .filter((r) => r.number < scope.revision.number && app.repos.projects.hasAnalysis(scope.project.id, r.id))
    .sort((a, b) => b.number - a.number)[0];
  if (!before) return null;
  const { bundle } = scope.entry;
  const known = compared.get(bundle)?.get(before.id);
  if (known !== undefined) return known;
  // in small steps: the result of a big project takes seconds to read, and other requests are answered meanwhile
  await app.bundles.load(scope.project.id, before.id);
  const previous = app.bundles.get(scope.project.id, before.id);
  if (!previous) return null;
  const diff = diffBundles(previous.bundle, bundle, scope.project.id);
  const files = [...diff.files.added, ...diff.files.removed, ...diff.files.changed].filter((path) => !isFolderEntry({ path })).length;
  const changed: Changed = { previousRevisionId: before.id, previousNumber: before.number, files, facts: diff.facts?.length ?? 0 };
  compared.set(bundle, new Map([[before.id, changed]]));
  return changed;
}
