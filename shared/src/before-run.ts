/**
 * "Before you run it": the facts for somebody who asks whether a program is safe to run, in plain words. CodeAtlas
 * cannot answer that question and never says or suggests an answer, good or bad. The Facts page, the Overview, the
 * fixed questions, the report and the brief take these lines from here.
 *
 * Every group starts with one line that says the most (`short`); `lines` hold all of it, each with its place. That
 * nothing was found is said only when every file could be looked at.
 */
import type { AiUseFacts, BeforeRunFacts, FactGap, FactRef, ProjectFacts, SelfUpdate, ServerFact } from './insight.js';
import {
  builtAddressText,
  capitalized,
  connectText,
  count,
  databaseText,
  fetchedAndRunText,
  filePlaceText,
  isContacted,
  keptInBrowser,
  knownProgram,
  listed,
  onlyWhenText,
  opensText,
  otherAddressesText,
  pageLoadText,
  plainText,
  reachText,
  serverText,
  setInText,
  temporaryFilesText,
  type FactText,
  type TextPart,
} from './facts-text.js';

export const BEFORE_RUN_LEAD = 'CodeAtlas cannot tell whether a program is safe. These are the facts to look at.';

export const SAFETY_QUESTION = 'Is it safe to run?';

const SAFETY_WORD = /^(un)?(safe(ty|ly)?|secur(e|ity)|virus(es)?|malware|spyware|ransomware|trojan|harm(ful)?|danger(s|ous)?|risk(s|y)?|trust(ed|worthy)?|hack(ed|ers?)?|priva(cy|te)|spy(ing)?|steals?|scam|passwords?)$/i;

/** People ask it in their own words: "virus", "is this dangerous?" */
export const asksIfSafe = (words: string): boolean => words.split(/[^\p{L}]+/u).some((w) => SAFETY_WORD.test(w));

export interface BeforeRunLine {
  id: string;
  text: FactText;
  note?: FactText;
  refs: FactRef[];
}
export interface BeforeRunGroup {
  id: 'programs' | 'updates' | 'files' | 'sites' | 'devices' | 'reach' | 'secrets' | 'tools' | 'author';
  title: string;
  /** the one line that says the most; null when a search that was not complete found nothing */
  short: BeforeRunLine | null;
  lines: BeforeRunLine[];
  gaps: FactGap[];
}

const strong = (text: string): TextPart => ({ strong: text });
const code = (text: string): TextPart => ({ code: text });
const line = (id: string, text: FactText, refs: FactRef[], note?: FactText): BeforeRunLine => ({ id, text, refs, ...(note ? { note } : {}) });

/** What reading the files could not look at; a file that was read says nothing about these. */
const notLookedAt = (gaps: FactGap[]): FactGap[] => gaps.filter((g) => g.kind === 'file-not-read' || g.kind === 'language-not-supported');
const decidedLater = (gaps: FactGap[]): FactGap[] => gaps.filter((g) => g.kind === 'decided-while-running' || g.kind === 'unknown-way');

/** every file of the code could be looked at; folders of downloaded libraries are named, but are no code of the project */
const isComplete = ({ start, before }: ProjectFacts): boolean => !notLookedAt(start.programsStarted.gaps).length && !before?.gaps.length;

const FOLDERS_NAMED = 4;

function foldersGap(folders: string[]): FactGap[] {
  if (!folders.length) return [];
  const one = folders.length === 1;
  const names = plainText(someOf(folders, FOLDERS_NAMED));
  return [{ kind: 'file-not-read', text: `${one ? 'This folder was' : 'These folders were'} left closed, so nothing here is about ${one ? 'it' : 'them'}: ${names}.`, refs: [], count: folders.length }];
}

/** Empty for a project whose facts were stored without them. */
export function beforeRun(facts: ProjectFacts): BeforeRunGroup[] {
  const { before } = facts;
  if (!before) return [];
  const complete = isComplete(facts);
  const groups = [
    programsGroup(facts, before, complete),
    updatesGroup(before),
    filesGroup(facts, before, complete),
    sitesGroup(facts, before, complete),
    devicesGroup(before),
    reachGroup(facts, before, complete),
    secretsGroup(before),
    toolsGroup(before),
    authorGroup(before),
  ];
  groups[0].gaps.push(...before.gaps, ...notLookedAt(facts.start.programsStarted.gaps), ...foldersGap(before.foldersClosed));
  return groups.filter((g) => g.short || g.lines.length > 0 || g.gaps.length > 0);
}

/** at most `max` names, then "and 4 more" */
function someOf(parts: TextPart[], max: number): FactText {
  const rest = parts.length - max;
  return rest > 1 ? [...parts.slice(0, max).flatMap((p, i): FactText => (i ? [', ', p] : [p])), ` and ${rest} more`] : listed(parts);
}
const uniqueBy = <T>(items: T[], key: (item: T) => string): T[] => items.filter((x, i) => items.findIndex((y) => key(y) === key(x)) === i);
const startingSmall = ([first, ...rest]: FactText): FactText => [typeof first === 'string' ? first.charAt(0).toLowerCase() + first.slice(1) : first, ...rest];
const spaced = (sentences: FactText[]): FactText => sentences.flatMap((s, i): FactText => (i ? [' ', ...s] : s));

// ---------------------------------------------------------------------------------------------------------------
// What it installs and starts
// ---------------------------------------------------------------------------------------------------------------

const PROGRAMS_IN_SHORT = 4;

function programsGroup({ start, checks, libraries: all }: ProjectFacts, before: BeforeRunFacts, complete: boolean): BeforeRunGroup {
  const programs = start.programsStarted.items;
  const typed = (start.first ?? []).map((f) => {
    const what: FactText = ['Before the first start you type ', code(f.command), '.', ...(f.libraries !== undefined ? [` It installs ${librariesText(f.libraries, all.length)} and whatever ${f.libraries === 1 ? 'that one needs' : 'those need'}.`] : [])];
    return line(`first:${f.command}`, what, [f.ref], f.note ? ['The author writes: ', { quote: f.note }] : undefined);
  });
  // a command put together from text, or text run as a program, can do things that no list here shows
  const risky = checks.filter((c) => c.id === 'run-text' || c.id === 'shell').map((c) => line(c.id, [c.text], c.refs));
  const lines = [
    ...installLines(before.installs),
    ...before.fetchedAndRun.map((f) => line(`fetched:${f.ref.path}:${f.host}`, [code(f.ref.path), ' can download a program from ', strong(f.host), ' and run it at once.'], [f.ref])),
    ...typed,
    ...before.installScripts.map((s) => line(`script:${s.ref.path}:${s.name}`, [code('npm install'), ' also runs a command of this project by itself: ', code(s.command)], [s.ref])),
    ...before.codedCommands.map((c) => line(`coded:${c.ref.path}:${c.ref.line}`, [code(c.ref.path), ' gives ', strong(c.with), ' a command in a coded form, which nobody can read as it stands.'], [c.ref], [c.chars ? `Decoded, the first ${c.decoded.length.toLocaleString('en')} of its ${c.chars.toLocaleString('en')} characters read: ` : 'Decoded, it reads: ', code(c.decoded)])),
    ...risky,
    ...(before.closedPrograms.length ? [line('closed', closedProgramsText(before.closedPrograms), before.closedPrograms)] : []),
    ...programs.map((p) => line(`program:${p.name}`, ['It starts ', strong(p.name), knownProgram(p.name) ? `, which ${knownProgram(p.name)}.` : '.'], p.refs)),
    ...(before.scripts.length ? [line('scripts', scriptsText(before.scripts), before.scripts)] : []),
    ...(before.scriptsInDocker ?? []).map((s) => line(`docker:${s.path}:${s.service}`, ['With Docker, the container ', code(s.service), ' runs ', code(s.path), s.once ? ' by itself, once, when it creates its database.' : ' by itself when it starts.'], [s.at, { path: s.path, line: null }])),
  ];
  const libraries = (start.first ?? []).filter((f) => f.libraries !== undefined);
  const installed = uniqueBy(before.installs, (i) => `${i.what}:${i.name}`);
  const sentences: { text: FactText; refs: FactRef[] }[] = [];
  const named = uniqueBy(before.installs.filter((i) => i.what === 'program'), (i) => i.name).map((i) => strong(i.name));
  if (installed.length) {
    const what = [...named, ...(installed.some((i) => i.what === 'libraries') ? ['the libraries it uses'] : [])];
    sentences.push({ text: ['It can install ', ...listed(what), '.'], refs: before.installs.map((i) => i.ref) });
  } else if (libraries.length) {
    const [f] = libraries;
    sentences.push({ text: ['Before the first start, ', code(f.command), ` installs ${librariesText(f.libraries, all.length)}. That is ready-made code from the internet.`], refs: [f.ref] });
  }
  // what the author says a command does before the first start can be a download of many gigabytes
  for (const f of (start.first ?? []).filter((x) => x.note)) sentences.push({ text: ['The author writes about ', code(f.command), ': ', { quote: f.note! }, '.'], refs: [f.ref] });
  if (before.fetchedAndRun.length) sentences.push({ text: ['It can download a program from ', ...listed(uniqueBy(before.fetchedAndRun, (f) => f.host).map((f) => strong(f.host))), ' and run it at once.'], refs: before.fetchedAndRun.map((f) => f.ref) });
  if (programs.length) sentences.push({ text: [`It starts ${count(programs.length, 'other program')}: `, ...someOf(programs.map((p) => strong(p.name)), PROGRAMS_IN_SHORT), '.'], refs: programs.flatMap((p) => p.refs.slice(0, 1)) });
  else if (complete && !start.programsStarted.gaps.length) sentences.push({ text: ['Its code and its start files start no other program.'], refs: [] });
  const undecided = decidedLater(start.programsStarted.gaps);
  // the names above are not all there is
  for (const g of undecided) sentences.push({ text: [g.text], refs: g.refs });
  if (before.codedCommands.length) sentences.push({ text: [`${count(before.codedCommands.length, 'command')} in it ${before.codedCommands.length === 1 ? 'is' : 'are'} written in a coded form.`], refs: before.codedCommands.map((c) => c.ref) });
  if (before.closedPrograms.length) sentences.push({ text: closedProgramsText(before.closedPrograms), refs: before.closedPrograms });
  const short = sentences.length ? line('programs', spaced(sentences.map((s) => s.text)), sentences.flatMap((s) => s.refs)) : null;
  return { id: 'programs', title: 'What it installs and starts', short, lines, gaps: undecided };
}

/** `all`: how many libraries the project lists in all its package files; one command does not always bring all of them */
function librariesText(n: number | null | undefined, all: number): string {
  if (!n) return 'libraries this project lists';
  if (n < all) return `${n} of the ${all} libraries this project lists`;
  return n === 1 ? 'the one library this project lists' : `the ${n} libraries this project lists`;
}

/** "start.bat can install Node.js with winget." One line per file and thing, with all the ways it has. */
function installLines(installs: BeforeRunFacts['installs']): BeforeRunLine[] {
  const byPlace = new Map<string, BeforeRunFacts['installs']>();
  for (const i of installs) {
    const key = `${i.ref.path}:${i.ref.line}:${i.with}`;
    byPlace.set(key, [...(byPlace.get(key) ?? []), i]);
  }
  const lines = new Map<string, { file: string; what: TextPart[][]; ways: string[]; refs: FactRef[] }>();
  for (const all of byPlace.values()) {
    const [{ ref, with: way }] = all;
    const key = [ref.path, ...all.map((i) => `${i.what}:${i.name}`)].join('|');
    const known = lines.get(key) ?? { file: ref.path, what: all.map((i) => (i.what === 'program' ? [strong(i.name)] : ['the libraries in ', code(i.name)])), ways: [], refs: [] };
    known.ways.push(way);
    known.refs.push(ref);
    lines.set(key, known);
  }
  return [...lines].map(([key, l]) => {
    const what = l.what.flatMap((w, i): FactText => (i === 0 ? w : [i === l.what.length - 1 ? ' and ' : ', ', ...w]));
    const ways = uniqueBy(l.ways, (w) => w).map(code);
    return line(`install:${key}`, [code(l.file), ' can install ', ...what, ' with ', ...ways.flatMap((w, i): FactText => (i ? [' or ', w] : [w])), '.'], l.refs);
  });
}

function closedProgramsText(files: FactRef[]): FactText {
  const one = files.length === 1;
  return [`${one ? 'One program file is' : `${files.length} program files are`} not text, so nobody can read here what ${one ? 'it does' : 'they do'}: `, ...someOf(files.map((f) => code(f.path)), 3), '.'];
}

function scriptsText(files: FactRef[]): FactText {
  return [`${files.length === 1 ? 'One more file holds' : `${files.length} more files hold`} commands for a computer: `, ...someOf(files.map((f) => code(f.path)), 3), '.'];
}

// ---------------------------------------------------------------------------------------------------------------
// How it updates itself
// ---------------------------------------------------------------------------------------------------------------

/** "It can update itself: scripts/updater.mjs downloads a new version from GitHub and writes it over the files of the program." */
function updateText(u: SelfUpdate): FactText {
  if (u.how === 'library') return ['It can update itself with ', strong(u.with), ', a library that downloads a new version of a program and installs it.'];
  if (u.how === 'command') return [code(u.ref.path), ' runs ', code(u.with), ', which replaces the program with its newest version.'];
  return ['It can update itself: ', code(u.ref.path), ' downloads a new version', ...(u.with ? [' from ', strong(u.with)] : []), ' and writes it over the files of the program.'];
}

const AT_START: FactText = ['This can happen every time it is started.'];

/** "To switch it off, start it with --no-update, set NOTES_NO_UPDATE to 1 or set the saved choice autoUpdate to false." */
function updateOffText(u: SelfUpdate): FactText {
  const seen = uniqueBy(u.offWith ?? [], (o) => o.name);
  const ways = seen.map((o): FactText => {
    if (o.kind === 'option') return ['start it with ', code(o.name)];
    if (o.kind === 'saved') return ['set the saved choice ', code(o.name), ' to ', code(o.value ?? 'false')];
    return o.value === null ? ['give the setting ', code(o.name), ' a value'] : ['set ', code(o.name), ' to ', code(o.value)];
  });
  return ways.length ? ['To switch it off, ', ...ways.flatMap((w, i): FactText => [i === 0 ? '' : i === ways.length - 1 ? ' or ' : ', ', ...w]), '.'] : [];
}

function updatesGroup({ updatesItself = [] }: BeforeRunFacts): BeforeRunGroup {
  const placesOf = (u: SelfUpdate) => [u.ref, ...(u.replacesAt ? [u.replacesAt] : [])];
  const lines = updatesItself.flatMap((u): BeforeRunLine[] => {
    const id = `${u.how}:${u.ref.path}`;
    const off = updateOffText(u);
    return [
      line(`update:${id}`, updateText(u), placesOf(u)),
      ...(u.atStart ? [line(`update-start:${id}`, AT_START, [u.atStart])] : []),
      ...(off.length ? [line(`update-off:${id}`, off, uniqueBy((u.offWith ?? []).map((o) => o.ref), (r) => `${r.path}:${r.line}`))] : []),
      ...(u.notWithGit ? [line(`update-git:${id}`, ['A copy that was fetched with git is not changed.'], [u.notWithGit])] : []),
    ];
  });
  const [u] = updatesItself;
  const short = u ? line('updates', spaced([updateText(u), ...(u.atStart ? [AT_START] : []), updateOffText(u)].filter((s) => s.length)), [...placesOf(u), ...(u.atStart ? [u.atStart] : [])]) : null;
  return { id: 'updates', title: 'How it updates itself', short, lines, gaps: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// What it saves and deletes
// ---------------------------------------------------------------------------------------------------------------

type SavedFile = ProjectFacts['data']['files']['items'][number];
const PLACES_IN_SHORT = 3;
const isOutside = (f: SavedFile): boolean => /^(~|\/|\.\.\/|[A-Za-z]:)/.test(f.place);
const isInSetting = (f: SavedFile): boolean => f.place.startsWith('<');

/** the files most of the code works with first; hidden files last */
function byUse(files: SavedFile[]): SavedFile[] {
  const uses = (f: SavedFile) => new Set([...f.writtenAt, ...f.readAt, ...f.deletedAt].map((r) => r.path)).size - (f.place.startsWith('.') ? 100 : 0);
  return [...files].sort((a, b) => uses(b) - uses(a));
}

/** "It saves and deletes data/sessions/*.json.", "It downloads files and saves them as data/raw/*." */
function changedText(f: SavedFile): FactText {
  const verbs = [f.writtenAt.length ? (f.fetchedAt ? 'downloads files and saves them as' : 'saves') : '', f.deletedAt.length ? 'deletes' : ''].filter(Boolean).join(' and ');
  return [`It ${verbs} `, ...filePlaceText(f.place), '.'];
}

function filesGroup({ data }: ProjectFacts, before: BeforeRunFacts, complete: boolean): BeforeRunGroup {
  const changed = byUse(data.files.items.filter((f) => f.writtenAt.length + f.deletedAt.length > 0));
  const saved = changed.filter((f) => f.writtenAt.length > 0);
  const outside = saved.filter(isOutside);
  const fetched = saved.filter((f) => f.fetchedAt && !isOutside(f));
  const inside = saved.filter((f) => !isOutside(f) && !isInSetting(f) && !f.fetchedAt);
  const deleted = changed.filter((f) => f.deletedAt.length > 0);
  const kept = keptInBrowser(data.browser);
  const byStartFiles = (before.startFileChanges ?? []).map((c) => line(`start-file:${c.path}`, ['The start file ', code(c.path), ` ${[c.saves.length ? 'saves' : '', c.deletes.length ? 'deletes' : ''].filter(Boolean).join(' and ')} files by itself.`], [...c.saves, ...c.deletes]));
  const { temporary } = data.files;
  const temporaryLine = temporary ? [line('temporary', temporaryFilesText(temporary), [...temporary.writtenAt, ...temporary.deletedAt])] : [];
  const chosen = (id: string, verb: string, refs: FactRef[], more: boolean) =>
    refs.length ? [line(id, [`${count(refs.length, more ? 'more line' : 'line')} of the code ${refs.length === 1 ? `${verb}s a file that is` : `${verb} files that are`} chosen while it runs.`], refs)] : [];
  const deletesOpen = chosen('deletes-undecided', 'delete', before.deletesUndecided, deleted.length > 0);
  const undecidedLine = [...chosen('saves-undecided', 'save', before.savesUndecided ?? [], saved.length > 0), ...deletesOpen];
  // facts stored before savesUndecided existed only have the list of all file operations, which also counts lines that read
  const undecided = before.savesUndecided ? [] : data.files.gaps.filter((g) => g.kind === 'decided-while-running');
  const lines = [
    ...changed.filter(isOutside).map((f) => line(`outside:${f.place}`, ['Outside the project folder: ', ...startingSmall(changedText(f))], [...f.writtenAt, ...f.deletedAt])),
    ...data.databases.map((d) => line(`database:${d.name}`, databaseText(d), d.places.map((p) => p.ref))),
    ...changed.filter((f) => !isOutside(f)).map((f) => line(`file:${f.place}`, changedText(f), [...f.deletedAt, ...f.writtenAt])),
    ...undecidedLine,
    ...temporaryLine,
    ...byStartFiles,
    ...[...new Set(changed.flatMap((f) => f.orInside ?? []))].map((setting) => {
      const those = changed.filter((f) => f.orInside === setting);
      return line(`moved:${setting}`, ['The setting ', code(setting), ' can put these somewhere else: ', ...listed(those.map((f) => strong(f.place))), '.'], []);
    }),
    ...(kept.length ? [line('browser', [`Your browser remembers ${count(kept.length, 'value')} for it: `, ...listed(kept.map((b) => strong(b.key))), '.'], kept.flatMap((b) => b.writtenAt.slice(0, 1)))] : []),
  ];
  const names = (files: SavedFile[]) => someOf(files.map((f) => strong(f.place.replace(/^<(\w+)>\/\*$/, 'files in the folder named in $1').replace(/^<(\w+)>\/(.+)$/, '$2 (in the folder named in $1)'))), PLACES_IN_SHORT);
  const saves = (files: SavedFile[]) => files.flatMap((f) => f.writtenAt.slice(0, 1));
  const always = data.databases.filter((d) => !d.onlyWhen && !d.withDocker);
  const sentences: { text: FactText; refs: FactRef[] }[] = [
    ...(outside.length ? [{ text: ['It saves files outside the project folder: ', ...names(outside), '.'], refs: saves(outside) }] : []),
    ...(fetched.length ? [{ text: ['It downloads files and saves them as ', ...names(fetched), '.'], refs: fetched.flatMap((f) => f.fetchedAt!.slice(0, 1)) }] : []),
    ...(inside.length ? [{ text: ['It saves files in the project folder: ', ...names(inside), '.'], refs: saves(inside.slice(0, PLACES_IN_SHORT)) }] : []),
    ...always.map((d) => ({ text: databaseText(d), refs: d.places.slice(0, 1).map((p) => p.ref) })),
    ...(deleted.length ? [{ text: ['It deletes ', ...names(deleted), '.'], refs: deleted.flatMap((f) => f.deletedAt.slice(0, 1)) }] : []),
    ...[...undecidedLine, ...temporaryLine, ...byStartFiles].map(({ text, refs }) => ({ text, refs })),
  ];
  // where a file is saved can be decided while running; that a line deletes one is known all the same
  const deletesNothing = complete && !deleted.length && !deletesOpen.length && !temporary?.deletedAt.length && !(before.startFileChanges ?? []).some((c) => c.deletes.length);
  if (deletesNothing && !undecided.length && !lines.length) sentences.push({ text: ['No line of the code saves or deletes a file.'], refs: [] });
  else if (deletesNothing) sentences.push({ text: ['No line of the code deletes a file.'], refs: [] });
  return { id: 'files', title: 'What it saves and deletes', short: sentences.length ? line('files', spaced(sentences.map((s) => s.text)), sentences.flatMap((s) => s.refs)) : null, lines, gaps: undecided };
}

// ---------------------------------------------------------------------------------------------------------------
// Which sites and services it contacts
// ---------------------------------------------------------------------------------------------------------------

type Site = ProjectFacts['services']['connects'][number];
const isDownload = (c: Site): boolean => c.proof.length > 0 && c.proof.every((p) => p.detail === 'downloads from it');

type Model = AiUseFacts['models'][number];

/** "It downloads the AI model small/model the first time it uses it.", for models that need the same setting */
function modelDownloadText(models: Model[]): FactText {
  const [{ onlyWhen }] = models;
  const one = models.length === 1;
  const what: FactText = one ? ['the AI model ', strong(models[0].name)] : [`${models.length} AI models (`, ...listed(models.map((m) => strong(m.name))), ')'];
  return [...(onlyWhen ? [...capitalized(onlyWhenText(onlyWhen)), ', it downloads '] : ['It downloads ']), ...what, ` the first time it uses ${one ? 'it' : 'them'}.`];
}

function sitesGroup({ services, ai }: ProjectFacts, before: BeforeRunFacts, complete: boolean): BeforeRunGroup {
  const always = services.connects.filter((c) => isContacted(c) && !c.onlyWhen);
  const possible = services.connects.filter((c) => !always.includes(c));
  // which library is used, or that a request is sent, says nothing to somebody who does not write code
  const ways = (c: Site) => [...new Set(c.proof.flatMap((p) => (p.how === 'request' && p.detail !== 'sends a request' ? [p.detail] : [])))];
  const undecided = before.requestsUndecided;
  const loads = before.pageLoads;
  const more = services.connects.length + services.builtAddresses.length > 0;
  const opens = before.opens ?? [];
  const programHosts = uniqueBy(before.fetchedAndRun, (f) => f.host);
  const models = ai.models.filter((m) => m.downloads);
  // what always happens in one line, what a setting turns on in a line of its own
  const modelLines = [models.filter((m) => !m.onlyWhen), ...models.filter((m) => m.onlyWhen).map((m) => [m])].filter((same) => same.length > 0).map((same) => line(`model:${same[0].name}`, modelDownloadText(same), same.map((m) => m.ref), setInText(same[0].onlyWhen) ?? undefined));
  // it only fetches from these: nothing in the code sends them more than the request
  const [downloads, talks] = [always.filter((c) => isDownload(c)), always.filter((c) => !isDownload(c))];
  const undecidedText: FactText = [`${count(undecided.length, more ? 'more request' : 'request')} ${undecided.length === 1 ? 'goes to an address that is' : 'go to addresses that are'} chosen while it runs.`];
  const lines = [
    ...services.connects.map((c) => {
      const how = isContacted(c) ? ways(c) : [];
      const note = [...(how.length ? [`The code ${how.join(' and ')}.`] : []), ...(setInText(c.onlyWhen) ?? [])];
      return line(`site:${c.name}`, connectText(c), c.proof.map((p) => p.ref), note.length ? note : undefined);
    }),
    ...programHosts.map((f) => line(`program:${f.host}`, fetchedAndRunText(f.host), before.fetchedAndRun.filter((x) => x.host === f.host).map((x) => x.ref))),
    ...modelLines,
    ...services.builtAddresses.map((b) => line(`built:${b.host}`, builtAddressText(b), b.refs)),
    ...loads.map((l) => line(`page:${l.host}`, pageLoadText(l), l.refs)),
    ...opens.map((o) => line(`opens:${o.host}`, opensText(o), o.refs)),
    ...(undecided.length ? [line('requests-undecided', undecidedText, undecided)] : []),
    ...(services.otherAddresses.length ? [line('other', [otherAddressesText(services.otherAddresses.length)], services.otherAddresses.map((a) => a.ref))] : []),
  ];
  const first = (list: Site[]) => list.flatMap((c) => c.proof.slice(0, 1).map((p) => p.ref));
  const built = services.builtAddresses.filter((b) => !b.notShown);
  const [ownModels, switchedModels] = [models.filter((m) => !m.onlyWhen), models.filter((m) => m.onlyWhen)];
  const sentences: { text: FactText; refs: FactRef[] }[] = [
    ...(talks.length ? [{ text: ['It connects to ', ...listed(talks.map((c) => strong(c.name))), '.'], refs: first(talks) }] : []),
    ...(downloads.length ? [{ text: ['It downloads from ', ...listed(downloads.map((c) => strong(c.name))), '.'], refs: first(downloads) }] : []),
    ...(possible.length ? [{ text: [always.length ? 'It can also connect to ' : 'It can connect to ', ...listed(possible.map((c) => strong(c.name))), '.'], refs: first(possible) }] : []),
    ...(programHosts.length ? [{ text: ['It can download a program from ', ...listed(programHosts.map((f) => strong(f.host))), '.'], refs: programHosts.map((f) => f.ref) }] : []),
    ...(ownModels.length ? [{ text: modelDownloadText(ownModels), refs: ownModels.map((m) => m.ref) }] : []),
    ...(switchedModels.length ? [{ text: [`It can also download ${count(switchedModels.length, 'AI model')}, when a setting asks for ${switchedModels.length === 1 ? 'it' : 'them'}.`], refs: switchedModels.map((m) => m.ref) }] : []),
    ...(built.length ? [{ text: ['It puts together addresses on ', ...someOf(built.map((b) => strong(b.host)), PLACES_IN_SHORT), '.'], refs: built.flatMap((b) => b.refs.slice(0, 1)) }] : []),
    ...(loads.length ? [{ text: ['When its page opens, it loads something from ', ...someOf(loads.map((l) => strong(l.host)), PLACES_IN_SHORT), '.'], refs: loads.flatMap((l) => l.refs.slice(0, 1)) }] : []),
    ...(opens.length ? [{ text: ['It can open ', ...someOf(opens.map((o) => strong(o.host)), PLACES_IN_SHORT), ' in your browser.'], refs: opens.flatMap((o) => o.refs.slice(0, 1)) }] : []),
    ...(undecided.length ? [{ text: undecidedText, refs: undecided }] : []),
  ];
  if (!sentences.length && complete) sentences.push({ text: ['No contact with another site or service was found in the code.'], refs: [] });
  return { id: 'sites', title: 'Which sites and services it contacts', short: sentences.length ? line('sites', spaced(sentences.map((s) => s.text)), sentences.flatMap((s) => s.refs)) : null, lines, gaps: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// What its page asks your browser for
// ---------------------------------------------------------------------------------------------------------------

type Device = NonNullable<BeforeRunFacts['devices']>[number]['what'];

const DEVICE: Record<Device, { name: string; note?: string }> = {
  microphone: { name: 'the microphone' },
  camera: { name: 'the camera' },
  capture: { name: 'the microphone or the camera' },
  speech: { name: 'the microphone, to turn what you say into text', note: 'This is done by the speech service of your browser. Some browsers send the sound to their maker for it.' },
  screen: { name: 'a picture of your screen' },
  location: { name: 'your location' },
  notifications: { name: 'permission to show you notifications' },
};

/** Browsers ask the person before any of these; that is no work of the project, so it is said once, as a note. */
function devicesGroup({ devices = [] }: BeforeRunFacts): BeforeRunGroup {
  const lines = devices.map(({ what, refs }) => line(`device:${what}`, ['Its page can ask your browser for ', strong(DEVICE[what].name), '.'], refs, DEVICE[what].note ? [DEVICE[what].note] : undefined));
  const short = devices.length ? line('devices', ['Its page can ask your browser for ', ...listed(devices.map((d) => strong(DEVICE[d.what].name))), '. Your browser asks you before it allows this.'], devices.flatMap((d) => d.refs.slice(0, 1))) : null;
  return { id: 'devices', title: 'What its page asks your browser for', short, lines, gaps: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// Who can reach it while it runs
// ---------------------------------------------------------------------------------------------------------------

/** "With Docker, other devices on your network can reach port 5432 (db)." One sentence for ports that open in the same way. */
function dockerPortLines(ports: NonNullable<BeforeRunFacts['dockerPorts']>): BeforeRunLine[] {
  const ways = uniqueBy(ports, (p) => `${p.reach}|${p.profile ?? ''}`);
  return ways.map(({ reach, profile }) => {
    const those = ports.filter((p) => p.reach === reach && p.profile === profile);
    const names = listed(uniqueBy(those, (p) => p.service).map(({ service }) => strong(`${those.filter((p) => p.service === service).map((p) => p.port).join(' and ')} (${service})`)));
    const start: FactText = profile ? ['With Docker and its profile ', code(profile), ', '] : ['With Docker, '];
    return line(`docker:${reach}:${profile ?? ''}`, [...start, `${reach === 'network' ? 'other devices on your network' : 'only this computer'} can reach ${those.length === 1 ? 'port' : 'the ports'} `, ...names, '.'], those.map((p) => p.ref));
  });
}

function reachGroup({ servers, checks }: ProjectFacts, { dockerPorts = [] }: BeforeRunFacts, complete: boolean): BeforeRunGroup {
  const here = servers.items.filter((s) => !s.runsAt);
  const places = (list: ServerFact[]) => list.map((s) => s.reach.ref ?? s.ref);
  // two versions of one server that can be reached in the same way are one line
  const said = uniqueBy(here.flatMap((s) => (reachText(s) ? [{ key: `${s.reach.kind}|${s.reach.changeWith}`, reach: reachText(s)!, kind: s.reach.kind }] : [])), (s) => s.key);
  const reachable = said.map((r) => {
    const those = here.filter((s) => `${s.reach.kind}|${s.reach.changeWith}` === r.key);
    return line(`reach:${r.key}`, r.reach, places(those), ['This is about ', ...listed(those.map((s) => code(s.title))), '.']);
  });
  const unknown = here.filter((s) => s.reach.kind === 'unknown');
  const docker = dockerPortLines(dockerPorts);
  const lines = [
    ...reachable,
    ...docker,
    ...(unknown.length ? [line('unknown', ['The files do not show who can reach ', ...listed(unknown.map((s) => code(s.title))), ' while it runs.'], places(unknown))] : []),
    // open to the network and no question asked: the two belong together
    ...checks.filter((c) => c.id.startsWith('no-sign-in:') && here.some((s) => s.reach.kind !== 'this-computer' && c.id.endsWith(`:${s.title}`))).map((c) => line(c.id, [c.text], c.refs)),
    ...servers.items.filter((s) => s.runsAt).map((s) => line(`online:${s.title}`, serverText(s), [s.runsAt!.ref], ['It does not run on your computer.'])),
  ];
  const [first] = lines;
  const none = !servers.items.length && !docker.length && !decidedLater(servers.gaps).length && complete;
  const nothing = line('reach', ['No program that waits for requests from other computers was found.'], []);
  // a container that somebody has to ask for by name is in the list below
  const usual = docker.filter((l) => l.id.endsWith(':'));
  const shown = [...(reachable.length ? reachable : usual.length ? [] : [first]), ...usual];
  const saidShort = [...(reachable.length ? said.map((r): FactText => ['While it runs, ', ...startingSmall(r.reach)]) : usual.length || !first ? [] : [first.text]), ...usual.map((l) => l.text)];
  const short = (here.length || usual.length) && first ? line('reach', spaced(saidShort), shown.flatMap((l) => l.refs)) : none ? nothing : null;
  return { id: 'reach', title: 'Who can reach it while it runs', short, lines, gaps: decidedLater(servers.gaps) };
}

// ---------------------------------------------------------------------------------------------------------------
// Passwords and keys in the files
// ---------------------------------------------------------------------------------------------------------------

function secretsGroup({ secretPlaces, secretValues, secretFiles }: BeforeRunFacts): BeforeRunGroup {
  const found: FactText = [`${count(secretValues, 'value')} in the form of a password or key ${secretValues === 1 ? 'is' : 'are'} written in the files. CodeAtlas does not show or keep ${secretValues === 1 ? 'it' : 'them'}.`];
  const closed: FactText = secretFiles.length ? [...listed(secretFiles.map((f) => code(f.path))), ' may contain passwords or keys, so CodeAtlas left ', `${secretFiles.length === 1 ? 'it' : 'them'} closed.`] : [];
  const files = [...new Set(secretPlaces.map((r) => r.path))];
  const lines = [
    ...files.map((path) => {
      const refs = secretPlaces.filter((r) => r.path === path);
      return line(`secret:${path}`, [code(path), ` has ${refs.length === 1 ? 'one place' : `${refs.length} places`} with a value in the form of a password or key.`], refs);
    }),
    ...(closed.length ? [line('secret-files', closed, secretFiles)] : []),
  ];
  const short = secretValues || closed.length
    ? line('secrets', spaced([...(secretValues ? [found] : []), ...(closed.length ? [closed] : [])]), [...secretPlaces, ...secretFiles])
    : line('secrets', ['No value in the form of a password or key was found in the files that were read.'], []);
  return { id: 'secrets', title: 'Passwords and keys in the files', short, lines, gaps: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// What the program files beside the app do
// ---------------------------------------------------------------------------------------------------------------

const TOOLS_IN_SHORT = 3;

/** "scripts/fetch.py can contact data.example.org and save files." */
function toolText(t: NonNullable<BeforeRunFacts['tools']>[number]): FactText {
  const files = [t.saves ? 'save' : '', t.deletes ? 'delete' : ''].filter(Boolean).join(' and ');
  const does: FactText[] = [
    ...(t.runs.length ? [['run ', ...listed(t.runs.map(code))]] : []),
    ...(t.contacts.length ? [['contact ', ...listed(t.contacts.map(strong))]] : []),
    ...(t.asksAi ? [['ask an AI model']] : []),
    ...(files ? [[`${files} files`]] : []),
  ];
  return [code(t.path), ' can ', ...does.flatMap((d, i): FactText => [i === 0 ? '' : i === does.length - 1 ? ' and ' : ', ', ...d]), '.'];
}

/** Everything above is about the app; a reader who starts a helper script must not take it for all there is. */
function toolsGroup({ tools = [] }: BeforeRunFacts): BeforeRunGroup {
  const short = tools.length
    ? line('tools', [`These lines are about the app itself. ${tools.length === 1 ? 'One program file' : `${tools.length} program files`} beside it can do other things: `, ...someOf(tools.map((t) => code(t.path)), TOOLS_IN_SHORT), '.'], tools.flatMap((t) => t.refs.slice(0, 1)))
    : null;
  return { id: 'tools', title: 'What its checks and helper scripts do', short, lines: tools.map((t) => line(`tool:${t.path}`, toolText(t), t.refs)), gaps: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// What the author says about it
// ---------------------------------------------------------------------------------------------------------------

function authorGroup({ documents }: BeforeRunFacts): BeforeRunGroup {
  const lines = documents.flatMap((d) =>
    d.sections.map((s) => line(`author:${s.ref.path}:${s.ref.line}:${s.title}`, [...(s.title ? [strong(s.title)] : []), ...(s.points ? [`, the first of ${s.points} points`] : []), ...(s.title && s.says ? [': '] : []), ...(s.says ? [{ quote: s.says }] : [])], [s.ref])),
  );
  const first = documents.flatMap((d) => d.sections).find((s) => s.says);
  const names = listed(documents.map((d) => code(d.path)));
  const short = !documents.length
    ? line('author', ['There is no file named SECURITY or PRIVACY in this project.'], [])
    : first
      ? line('author', ['The author writes: ', { quote: first.says! }], [first.ref])
      : line('author', ['The author writes about it in ', ...names, '.'], documents.map((d) => d.sections[0].ref));
  return { id: 'author', title: 'What the author says about security and privacy', short, lines, gaps: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// One row for the Overview
// ---------------------------------------------------------------------------------------------------------------

/** "can install Node.js and Python; starts 10 other programs; saves and deletes files in the project folder; only this computer can reach it" */
export function onYourComputer(facts: ProjectFacts): { text: string; refs: FactRef[] } | null {
  const { before, start, data, servers } = facts;
  if (!before) return null;
  const parts: string[] = [];
  const refs: FactRef[] = [];
  const add = (text: string, from: (FactRef | undefined)[]) => {
    parts.push(text);
    refs.push(...from.filter((r) => r !== undefined));
  };
  const installed = uniqueBy(before.installs.filter((i) => i.what === 'program'), (i) => i.name);
  const libraries = (start.first ?? []).find((f) => f.libraries !== undefined);
  if (installed.length) add(`can install ${plainList(installed.map((i) => i.name))}`, installed.map((i) => i.ref));
  else if (libraries) add(`needs ${libraries.libraries ? count(libraries.libraries, 'library', 'libraries') : 'its libraries'} installed first`, [libraries.ref]);
  const programs = start.programsStarted.items;
  const others = decidedLater(start.programsStarted.gaps)[0];
  if (programs.length) add(`starts ${count(programs.length, 'other program')}${others ? ' and more that are chosen while it runs' : ''}`, [programs[0].refs[0]]);
  else if (others) add('starts programs that are chosen while it runs', [others.refs[0]]);
  else if (isComplete(facts) && !start.programsStarted.gaps.length) add('starts no other program', []);
  const [update] = before.updatesItself ?? [];
  if (update) add('can update itself', [update.ref]);
  if (before.fetchedAndRun.length) add('can download a program and run it', [before.fetchedAndRun[0].ref]);
  const fetched = data.files.items.flatMap((f) => f.fetchedAt ?? []);
  const models = facts.ai.models.filter((m) => m.downloads && !m.onlyWhen);
  if (fetched.length || models.length) add(`downloads ${[fetched.length ? 'files' : '', models.length ? (models.length === 1 ? 'an AI model' : `${models.length} AI models`) : ''].filter(Boolean).join(' and ')}`, [fetched[0] ?? models[0].ref]);
  const saves = data.files.items.filter((f) => f.writtenAt.length > 0);
  const deletes = [...data.files.items.flatMap((f) => f.deletedAt), ...before.deletesUndecided, ...(data.files.temporary?.deletedAt ?? []), ...(before.startFileChanges ?? []).flatMap((c) => c.deletes)];
  const outside = saves.find(isOutside);
  const isWhereKnown = (before.savesUndecided ? !before.savesUndecided.length : !data.files.gaps.length) && !data.files.temporary && !before.startFileChanges?.length;
  const database = data.databases.find((d) => d.name === 'SQLite' && !d.onlyWhen && !d.withDocker);
  if (!saves.length && database) add('saves a database file', [database.places[0]?.ref]);
  const savesOpen = [...(before.savesUndecided ?? []), ...(before.startFileChanges ?? []).flatMap((c) => c.saves)];
  if (saves.length || savesOpen.length || deletes.length) {
    const what = [saves.length || savesOpen.length ? 'saves' : '', deletes.length ? 'deletes' : ''].filter(Boolean).join(' and ');
    const where = outside ? ', also outside the project folder' : saves.every((f) => !isInSetting(f)) && isWhereKnown ? ' in the project folder' : '';
    add(`${what} files${where}`, [outside?.writtenAt[0] ?? saves[0]?.writtenAt[0] ?? savesOpen[0], deletes[0]]);
  }
  const reach = new Set(servers.items.filter((s) => !s.runsAt).map((s) => s.reach.kind));
  const reached = servers.items.find((s) => s.reach.kind === 'network') ?? servers.items.find((s) => s.reach.kind === 'this-computer');
  if (reach.has('network')) add('other devices on your network can reach it', [reached?.reach.ref ?? undefined]);
  else if (reach.size === 1 && reach.has('this-computer')) add('only this computer can reach it', [reached?.reach.ref ?? undefined]);
  const devices = (before.devices ?? []).map((d) => DEVICE_SHORT[d.what]);
  if (devices.length) add(`its page can ask for ${plainList(uniqueBy(devices, (d) => d))}`, before.devices!.map((d) => d.refs[0]));
  return parts.length ? { text: sentenceCase(parts.join('; ')), refs } : null;
}

const DEVICE_SHORT: Record<Device, string> = { microphone: 'the microphone', camera: 'the camera', capture: 'the microphone or the camera', speech: 'the microphone', screen: 'a picture of your screen', location: 'your location', notifications: 'notifications' };

const plainList = (names: string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? ''));
const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
