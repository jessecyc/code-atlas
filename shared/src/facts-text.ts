/**
 * The sentences that go with ProjectFacts. The Facts page, the Overview, the fixed questions, the report and the
 * brief all take their wording from here, so the same fact reads the same everywhere.
 *
 * A sentence is a list of parts: names copied from the project stay separate from our words, so they are shown
 * exactly as written and can never be mistaken for markup. Nothing here decides anything: a function only puts a
 * fact into words, and returns null when the fact says nothing worth a sentence.
 */
import type {
  AiUseFacts,
  BeforeRunFacts,
  DataFacts,
  Door,
  DoorKind,
  FactsSection,
  LibraryFact,
  OnlyWhen,
  ProjectFacts,
  ServerFact,
  ServiceFacts,
  SettingFact,
  ShapeFacts,
  StartFact,
  StartFacts,
} from './insight.js';

/** string: our words · strong: what the sentence is about · code: copied from the project · quote: the author's words */
export type TextPart = string | { strong: string } | { code: string } | { quote: string };
export type FactText = TextPart[];

const strong = (text: string): TextPart => ({ strong: text });
const code = (text: string): TextPart => ({ code: text });

export function plainText(parts: FactText): string {
  return parts.map((p) => (typeof p === 'string' ? p : 'strong' in p ? p.strong : 'code' in p ? p.code : `"${p.quote}"`)).join('');
}

/** "1 file", "1,204 files"; `many` only when adding an s is not enough */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
}

/** joins names the way a sentence does: "a, b and c" */
export function listed(parts: TextPart[]): FactText {
  return parts.flatMap((p, i) => (i === 0 ? [p] : [i === parts.length - 1 ? ' and ' : ', ', p]));
}

// ---------------------------------------------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------------------------------------------

/** in the order of the list on the left of the Facts page */
export const FACTS_SECTIONS: { key: FactsSection; label: string; about: string }[] = [
  { key: 'start', label: 'Start it', about: 'How to start this project and what it needs first.' },
  { key: 'before', label: 'Before you run it', about: 'What it does on your computer, whom it contacts and what its author says about that.' },
  { key: 'settings', label: 'Settings', about: 'Values you can give the app from outside, for example a port or a key.' },
  { key: 'doors', label: 'Ways in', about: 'What a person, a browser or another program can ask this project to do.' },
  { key: 'data', label: 'Data', about: 'What the app keeps, and where.' },
  { key: 'services', label: 'Outside services', about: 'Other companies and sites the code gets in touch with.' },
  { key: 'ai', label: 'AI', about: 'Where the code asks an AI model, and which one.' },
  { key: 'libraries', label: 'Libraries', about: 'Ready-made code this project installs.' },
  { key: 'shape', label: 'Size and shape', about: 'How big the project is and which files matter to many others.' },
  { key: 'check', label: 'Check-up', about: 'Things in the files that are worth a look.' },
  { key: 'read', label: 'What was read', about: 'Which files CodeAtlas read, and which it left closed.' },
];

/** the one line a section shows when it has nothing to list; only true because every file that was read was searched */
export const NOTHING_FOUND: Record<Exclude<FactsSection, 'read' | 'before'>, string> = {
  start: 'No start command or start file was found in this project.',
  settings: 'No settings were found in the code of the app.',
  doors: 'No addresses, commands or timers were found in the code of the app.',
  data: 'No database, saved files or browser storage were found in the code of the app.',
  services: 'No outside services were found in the code of the app.',
  ai: 'No use of an AI model was found in the code of the app.',
  libraries: 'No list of libraries was found in this project.',
  shape: 'No code files were found.',
  check: 'Nothing here needs a look.',
};

/** Documents people write or export that are not plain text: CodeAtlas cannot open them, and they often hold the results. */
export const isClosedDocument = (path: string): boolean => /\.(pdf|docx?|odt|rtf|pptx?|odp|xlsx?|ods|epub|pages|key|numbers)$/i.test(path);

// ---------------------------------------------------------------------------------------------------------------
// Start it
// ---------------------------------------------------------------------------------------------------------------

const OS_NAME = { windows: 'Windows', mac: 'a Mac', linux: 'Linux' } as const;

function onSystems(os: StartFact['os']): string {
  return os?.length ? ` on ${os.map((o) => OS_NAME[o]).join(' or ')}` : '';
}

const inFolder = (folder: string): FactText => (folder ? [' in the folder ', code(folder)] : [' in the project folder']);

/** "Double-click Notes App.bat on Windows to start it." */
export function startText(s: StartFact): FactText {
  const runs: FactText = s.runs ? [' It runs ', code(s.runs), '.'] : [];
  switch (s.kind) {
    case 'double-click':
      return ['Double-click ', strong(s.command), `${onSystems(s.os)} to start it.`, ...runs];
    case 'notebook':
      return ['Open the notebook ', strong(s.command), ' in Jupyter.'];
    case 'docker':
      return ['Type ', code(s.command), ...inFolder(s.folder), '. It needs Docker.'];
    default:
      return ['Type ', code(s.command), ...inFolder(s.folder), `${onSystems(s.os)}.`, ...runs];
  }
}

/** The author's own description of a start command, a setting or a table. */
export function authorNoteText(note: string): FactText {
  return ['The author describes it as: ', { quote: note }];
}

/**
 * The answer to "How do I start it?": the main way, the same start file for other systems, the command that does the
 * same thing, the page when the main way opens none, and what has to be typed once before. Null when no single way
 * stands out; then the list itself is the answer.
 */
export function howToStartText(start: StartFacts): FactText | null {
  const main = start.starts.find((s) => s.main);
  if (!main) return null;
  if (main.kind === 'notebook') return [...notebooksText(start, main), ...firstText(start, null)];
  if (main.kind !== 'double-click') return [...startText({ ...main, runs: null }), ...firstText(start, main.folder), ...pageText(start), ...dockerText(start, main)];
  const same = start.starts.filter((s) => s.folder === main.folder && startsSameProgram(s, main));
  const files = same.filter((s) => s.kind === 'double-click');
  const typed = same.find((s) => s.kind === 'npm');
  // a system without a file to double-click has one to type
  const covered = new Set(files.flatMap((s) => s.os ?? []));
  const scripts = same.flatMap((s) => (s.kind === 'script' && s.os?.some((o) => !covered.has(o)) ? [{ ...s, os: s.os.filter((o) => !covered.has(o)) }] : []));
  return [
    'Double-click ',
    ...files.flatMap((s, i): FactText => [i === 0 ? '' : i === files.length - 1 ? ' or ' : ', ', strong(s.command), onSystems(s.os)]),
    '.',
    ...scripts.flatMap((s): FactText => [` ${sentenceStart(onSystems(s.os).trim())}, type `, code(s.command), ...inFolder(s.folder), '.']),
    ...(typed ? [' You can also type ', code(typed.command), ...inFolder(typed.folder), '.'] : []),
  ];
}

/** "Open one of the 8 notebooks in Jupyter, for example eda.ipynb." */
function notebooksText({ starts }: StartFacts, main: StartFact): FactText {
  const all = starts.filter((s) => s.kind === 'notebook').length;
  return all > 1 ? [`Open one of the ${all} notebooks in Jupyter, for example `, strong(main.command), '.'] : startText(main);
}

/** " Before the first time, type npm install there." `named`: the folder the sentence before has named */
function firstText({ first = [] }: StartFacts, named: string | null): FactText {
  if (!first.length) return [];
  const { folder } = first[0];
  return [' Before the first time, type ', ...first.flatMap((f, i): FactText => [i === 0 ? '' : ' and then ', code(f.command)]), ...(folder === named ? [' there'] : inFolder(folder)), '.'];
}

/** " For the page on screen, type shop ui." when the main way only answers other programs */
function pageText({ starts }: StartFacts): FactText {
  const page = starts.find((s) => s.page);
  return page ? [' For the page on screen, type ', code(page.command), '.'] : [];
}

/** " With Docker, type docker compose up instead." only when the author tells people so */
function dockerText({ starts }: StartFacts, main: StartFact): FactText {
  const docker = main.kind === 'docker' ? undefined : starts.find((s) => s.kind === 'docker' && s.folder === main.folder && s.documented);
  return docker ? [' With Docker, type ', code(docker.command), ' instead.'] : [];
}

const sentenceStart = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const startsSameProgram = (a: Pick<StartFact, 'runs'>, b: Pick<StartFact, 'runs'>): boolean => a === b || (a.runs !== null && a.runs === b.runs);

type Need = StartFacts['needs'][number];

const programAndVersion = (n: Need): FactText => [strong(n.program), n.version ? ` ${versionWords(n.version)}` : ''];

/** "the Python version of the server", "the Python code in backend and evals" */
function partText({ language, folders, version }: NonNullable<Need['onlyFor']>): FactText {
  if (version) return [`the ${language} version of the server`];
  const inThem = folders.includes('') || folders.length > MAX_FOLDERS ? [] : [' in ', ...listed(folders.map(code))];
  return [`the ${language} code`, ...inThem];
}
const MAX_FOLDERS = 3;

/** "You need Node.js 20.12 or newer. start.bat can install it with winget." */
export function needText(n: Need): FactText {
  const need: FactText = n.onlyFor ? [...capitalized(partText(n.onlyFor)), ' needs ', ...programAndVersion(n), '.'] : ['You need ', ...programAndVersion(n), '.'];
  const installs = (n.canInstall ?? []).flatMap((c, i, all): FactText => [i === 0 ? ' ' : i === all.length - 1 ? ' and ' : ', ', code(c.file), i === 0 ? ' can install it with ' : ' with ', code(c.with)]);
  return [...need, ...(installs.length ? [...installs, '.'] : [])];
}

export const capitalized = ([first, ...rest]: FactText): FactText => [typeof first === 'string' ? sentenceStart(first) : first, ...rest];

/** the same for a row of short facts: "Python 3.11 or newer for the Python version of the server (setup.mjs can install it)" */
export function needShortText(n: Need): FactText {
  const files = n.canInstall ?? [];
  return [...programAndVersion(n), ...(n.onlyFor ? [' for ', ...partText(n.onlyFor)] : []), ...(files.length ? [' (', ...listed(files.map((c) => code(c.file))), ' can install it)'] : [])];
}

/** ">=20.12" reads "20.12 or newer"; a form without a plain reading stays as written */
export function versionWords(spec: string): string {
  const s = spec.trim();
  const atLeast = /^>=\s*([\w.-]+)$/.exec(s);
  if (atLeast) return `${atLeast[1]} or newer`;
  const between = /^>=\s*([\w.-]+)\s*,?\s*<\s*([\w.-]+)$/.exec(s);
  if (between) return `${between[1]} or newer, but older than ${between[2]}`;
  return s;
}

/** the ports of the main ways to start; the first one when the code does not tell which command opens it */
export function mainPorts({ ports }: StartFacts): StartFacts['ports'] {
  const opened = ports.filter((p) => p.command);
  return opened.length > 1 ? opened : ports.slice(0, 1);
}

export function portText(p: StartFacts['ports'][number]): FactText {
  return [...(p.command ? [code(p.command), ' opens at port '] : ['It opens at port ']), strong(String(p.port)), '.', ...(p.changeWith ? [' Change it with the setting ', code(p.changeWith), '.'] : [])];
}

/** above the list of programs, which then only names each of them */
export const PROGRAMS_STARTED_TITLE = 'Other programs it starts on your computer';

/** What well-known programs do. A program that is not here is only named. */
const PROGRAM_DOES: Record<string, string> = {
  'apt-get': 'installs programs on Linux',
  apt: 'installs programs on Linux',
  bash: 'runs commands on a Mac or Linux',
  brew: 'installs programs on a Mac or Linux (Homebrew)',
  choco: 'installs programs on Windows (Chocolatey)',
  cmd: 'runs commands on Windows, for example to open a page',
  curl: 'sends and fetches data over the internet',
  docker: 'runs programs in containers',
  ffmpeg: 'converts sound and video',
  git: 'fetches and keeps versions of code',
  node: 'runs JavaScript',
  npm: "installs JavaScript libraries and runs a project's commands",
  npx: 'fetches and runs JavaScript tools',
  open: 'opens a file or page on a Mac',
  pip: 'installs Python libraries',
  pnpm: "installs JavaScript libraries and runs a project's commands",
  powershell: 'runs commands on Windows',
  pwsh: 'runs commands (PowerShell)',
  python: 'runs Python',
  python3: 'runs Python',
  scoop: 'installs programs on Windows',
  sh: 'runs commands on a Mac or Linux',
  streamlit: 'shows a Python program as a page in the browser',
  tar: 'packs and unpacks files',
  taskkill: 'stops a running program on Windows',
  unzip: 'unpacks files',
  uv: 'installs Python and its libraries',
  uvicorn: 'runs a Python server',
  wget: 'downloads from the internet',
  winget: 'installs programs on Windows',
  'xdg-open': 'opens a file or page on Linux',
  yarn: "installs JavaScript libraries and runs a project's commands",
};

export const knownProgram = (name: string): string | null => (Object.hasOwn(PROGRAM_DOES, name) ? PROGRAM_DOES[name] : null);

/** `more`: some programs are listed before this line, perhaps from the same places */
export function placesOpenText(n: number, more: boolean): string {
  return `${count(n, 'place')} ${more ? 'can also start' : n === 1 ? 'starts' : 'start'} a program that is chosen while running.`;
}

/** One line of the list "Other programs it starts on your computer": "winget: installs programs on Windows." */
export function programStartedText(name: string): FactText {
  const does = knownProgram(name);
  return does ? [strong(name), `: ${does}.`] : [strong(name)];
}

// ---------------------------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------------------------

export function settingText(s: SettingFact): FactText {
  const name: TextPart = code(s.name);
  if (s.whenMissing.kind === 'value' && (s.looksSecret || s.whenMissing.hidden)) return [name, ': the code has a value of its own for this. CodeAtlas does not show it.'];
  switch (s.whenMissing.kind) {
    case 'value':
      return [name, ': if you leave it out, the app uses ', code(s.whenMissing.value), '.'];
    case 'other-setting':
      return [name, ': if it is missing, the app looks at ', code(s.whenMissing.name), '.'];
    case 'can-be-empty':
      return [name, ': it has no default value. If you leave it out, it is empty.'];
    case 'stops':
      return [name, ': it has no default value. Without it, the code can stop with an error.'];
    case 'computed':
      return [name, ': the value used when it is missing is worked out in the code.'];
    case 'none-found':
      return [name, ': no default value is written next to it.'];
  }
}

export const SECRET_SETTING_TEXT = 'Its name says it is a key or password. Do not share its value.';

export function documentedText(s: SettingFact): string {
  if (!s.documentedAt) return 'Not mentioned in any document.';
  return `${s.authorNote ? 'Explained' : 'Mentioned'} in ${s.documentedAt.path}${s.documentedAt.line ? `, line ${s.documentedAt.line}` : ''}.`;
}

// ---------------------------------------------------------------------------------------------------------------
// Ways in
// ---------------------------------------------------------------------------------------------------------------

export function serverText(s: ServerFact): FactText {
  const what = s.runsAt ? `a server program that runs online, at ${s.runsAt.company}` : `a server program written with ${s.framework}`;
  return [strong(s.title), ` is ${what}. It answers ${count(s.addresses, 'address', 'addresses')}.`];
}

export function reachText(s: ServerFact): FactText | null {
  const { kind, changeWith } = s.reach;
  if (kind === 'unknown') return null;
  const who = kind === 'this-computer' ? 'Only this computer can reach it' : 'Other devices on your network can reach it';
  return changeWith ? [who, ', unless ', code(changeWith), ' is changed.'] : [`${who}.`];
}

export function doorsGapText(files: string[]): FactText {
  const one = files.length === 1;
  return [`${one ? 'This file also answers' : 'These files also answer'} requests, but ${one ? 'its' : 'their'} addresses could not be listed: `, ...listed(files.map(code)), '.'];
}

export function scheduleText(s: ProjectFacts['schedules'][number]): FactText {
  return ['Runs by itself: ', strong(s.name), ...(s.when ? [', at ', code(s.when)] : []), '.'];
}

export const DOOR_KIND_LABEL: Record<DoorKind, string> = {
  action: 'On screen',
  address: 'Addresses',
  command: 'Commands',
  schedule: 'By itself',
  message: 'Messages',
  notebook: 'Notebooks',
};

/** What is counted, [one, many]: the same words wherever these numbers stand. Controls that do the same are one thing. */
export const DOOR_COUNT_WORDS: Record<DoorKind, [string, string]> = {
  action: ['thing to do on screen', 'things to do on screen'],
  address: ['address it answers', 'addresses it answers'],
  command: ['command', 'commands'],
  schedule: ['thing it does on a timer', 'things it does on a timer'],
  message: ['message it waits for', 'messages it waits for'],
  notebook: ['notebook', 'notebooks'],
};

/** "GET /api/items is answered here.", "“Save” is put on the screen here." for the line where it is written */
export function entryText(d: Pick<Door, 'kind' | 'label' | 'labelFrom' | 'literal' | 'usedBy'>): FactText {
  switch (d.kind) {
    case 'address':
      return ['The address ', strong(d.literal), ' is answered here.'];
    case 'action':
      return d.labelFrom === 'screen-text' ? ['A control on screen: ', { quote: firstControlText(d) }, '.'] : ['Something to do on screen: ', strong(d.label), '.'];
    case 'command':
      return ['The command ', code(d.literal), ' belongs here.'];
    case 'schedule':
      return ['Runs by itself: ', strong(d.label), '.'];
    case 'message':
      return ['It waits here for the message ', strong(d.label), '.'];
    case 'notebook':
      return ['The notebook ', strong(d.label), '.'];
  }
}

/** Several controls that do the same thing are listed as "Save · Send · 3 more"; as an example, the first one is enough. */
export function firstControlText({ label, labelFrom, usedBy }: Pick<Door, 'label' | 'labelFrom' | 'usedBy'>): string {
  const texts = labelFrom === 'screen-text' ? (usedBy ?? []).map((u) => u.label).filter((text) => text && label.startsWith(`${text} · `)) : [];
  // the longest one: the text of a control can contain the separator itself
  return texts.sort((a, b) => b.length - a.length)[0] ?? label;
}

// ---------------------------------------------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------------------------------------------

/** "when CACHE_BACKEND or LIMIT_BACKEND is redis", "when EMBEDDER is not hash" */
export function onlyWhenText(when: OnlyWhen[]): FactText {
  const is = (w: OnlyWhen) => `${w.not ? ' is not ' : ' is '}${w.value}`;
  const ways = uniqueBy(when, is).map((one): FactText => [...orList(when.filter((w) => is(w) === is(one)).map((w) => code(w.setting))), one.not ? ' is not ' : ' is ', code(one.value)]);
  return ['when ', ...ways.flatMap((way, i): FactText => [...(i ? [' or '] : []), ...way])];
}

/** ".env.example and docker-compose.yml set it that way." Null when no file of the project does. */
export function setInText(when: OnlyWhen[] | undefined): FactText | null {
  const files = [...new Set((when ?? []).flatMap((w) => (w.setIn ?? []).map((r) => r.path)))];
  return files.length ? [...listed(files.map(code)), files.length === 1 ? ' sets it that way.' : ' set it that way.'] : null;
}

const uniqueBy = <T>(items: T[], key: (item: T) => string): T[] => items.filter((x, i) => items.findIndex((y) => key(y) === key(x)) === i);

const orList = (parts: TextPart[]): FactText => parts.flatMap((p, i) => (i === 0 ? [p] : [i === parts.length - 1 ? ' or ' : ', ', p]));

/** "Data is kept in an SQLite database at data/taskboard.db, or where DB_PATH points." */
export function databaseText(d: DataFacts['databases'][number], place = d.places[0]): FactText {
  const article = /^(SQLite|[AEIOU])/i.test(d.name) && !/^U/i.test(d.name) ? 'an' : 'a';
  const at: FactText = !place
    ? []
    : place.place
      ? [' at ', code(place.place), ...(place.orSetting ? [', or where ', code(place.orSetting), ' points'] : [])]
      : place.orSetting
        ? [' at the address in ', code(place.orSetting)]
        : [];
  const start: FactText = d.onlyWhen ? [...capitalized(onlyWhenText(d.onlyWhen)), `, data is kept in ${article} `] : [`${d.withDocker ? 'With Docker, data' : 'Data'} is kept in ${article} `];
  return [...start, strong(d.name), ' database', ...at, '.'];
}

const FIELDS_IN_SENTENCE = 8;

export function tableText(t: DataFacts['tables'][number]): FactText {
  if (t.fields.length === 0) return [strong(t.name), ' is a table. Its fields could not be listed.'];
  const shown = t.fields.slice(0, FIELDS_IN_SENTENCE).map((f) => f.name);
  const more = t.fields.length - shown.length;
  return [strong(t.name), ` holds ${count(t.fields.length, 'piece')} of information: ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}.`];
}

export function fileText(f: DataFacts['files']['items'][number]): FactText {
  const uses = [f.writtenAt.length ? 'writes' : '', f.readAt.length ? 'reads' : '', f.deletedAt.length ? 'deletes' : ''].filter(Boolean);
  const verbs = uses.length > 1 ? `${uses.slice(0, -1).join(', ')} and ${uses.at(-1)}` : uses[0];
  const fetched: FactText = f.fetchedAt ? [' It downloads these files from the internet.'] : [];
  return [`It ${verbs} `, ...filePlaceText(f.place), ...(f.orInside ? [', or the same place in the folder named in ', code(f.orInside)] : []), '.', ...fetched];
}

/** A place that only a setting tells is written `<SETTING>/file.json`: "file.json in the folder named in SETTING". */
export function filePlaceText(place: string): FactText {
  const inSetting = /^<(\w+)>\/?(.*)$/.exec(place);
  if (!inSetting) return [strong(place)];
  const [, setting, inside] = inSetting;
  return [...(inside === '*' ? ['files in the folder named in '] : inside ? [strong(inside), ' in the folder named in '] : ['the file named in ']), code(setting)];
}

/** The folder for temporary files is no place of the project: these files are not in the list. */
export function temporaryFilesText({ writtenAt, deletedAt }: NonNullable<DataFacts['files']['temporary']>): FactText {
  const verbs = [writtenAt.length ? 'saves' : '', deletedAt.length ? 'deletes' : ''].filter(Boolean).join(' and ');
  return [`It ${verbs} temporary files outside the project folder, in the place your computer has for them.`];
}

/** said once above files with `orInside`, instead of in every line */
export function chosenFolderText(setting: string): FactText {
  return ['These files are in the project folder, or in the folder named in ', code(setting), ':'];
}

/** One rule for every count: a value is kept in the browser when the code puts it there. */
export const keptInBrowser = (browser: DataFacts['browser']): DataFacts['browser'] => browser.filter((b) => b.writtenAt.length > 0);

export function browserText(b: DataFacts['browser'][number]): FactText {
  if (b.readAt.length && !b.writtenAt.length) return ['It looks for ', strong(b.key), ' in your browser.'];
  return ['Your browser remembers ', strong(b.key), b.area === 'sessionStorage' ? ' for this app until the tab is closed.' : ' for this app.'];
}

export function dataSetText(d: DataFacts['dataSets'][number]): FactText {
  return [strong(d.place), `: ${d.files > 1 ? `${count(d.files, 'file')} with the same content layout. ` : ''}${d.shape}`];
}

/** lines that are in the list with some of their places */
export function otherPlacesText(n: number): string {
  return `${n.toLocaleString('en')} of the file operations in this list can also choose another place while running.`;
}

/** `more`: some places are listed before this line */
export function filesGapText(n: number, more: boolean): string {
  return `${count(n, more ? 'more file operation' : 'file operation')} ${n === 1 ? 'chooses its' : 'choose their'} place while running.`;
}

// ---------------------------------------------------------------------------------------------------------------
// Outside services
// ---------------------------------------------------------------------------------------------------------------

/** false when the code only reads its address; then a setting or a file decides whether it is contacted */
export const isContacted = (c: ServiceFacts['connects'][number]): boolean => c.proof.some((p) => p.how === 'library' || p.how === 'request');

export function connectText(c: ServiceFacts['connects'][number]): FactText {
  // nobody contacts it before somebody turns it on
  if (c.proof.length && !isContacted(c)) {
    const own: FactText = c.ownServer ? [' A server with this name is part of the project: ', code(c.ownServer.path), '.'] : [];
    return ['It can connect to ', strong(c.name), `. This is the ${c.proof[0].detail}.`, ...own];
  }
  const withKey: FactText = c.keySetting ? [c.keyOptional ? ', optionally with the key in ' : ' with the key in ', code(c.keySetting)] : [];
  return c.onlyWhen ? ['It can connect to ', strong(c.name), ...withKey, ', ', ...onlyWhenText(c.onlyWhen), '.'] : ['It connects to ', strong(c.name), ...withKey, '.'];
}

export function builtAddressText(b: ServiceFacts['builtAddresses'][number]): FactText {
  return ['It puts together addresses on ', strong(b.host), '.', ...(b.notShown ? [' Nothing shows that it contacts this site.'] : [])];
}

/** `curl https://... | sh` */
export function fetchedAndRunText(host: string): FactText {
  return ['It can download a program from ', strong(host), ' and run it at once.'];
}

export function opensText({ host }: NonNullable<BeforeRunFacts['opens']>[number]): FactText {
  return ['It can open ', strong(host), ' in your browser.'];
}

/** a script, a style, a font or a picture that the browser fetches from there */
export function pageLoadText({ host }: BeforeRunFacts['pageLoads'][number]): FactText {
  return ['When its page opens, it loads something from ', strong(host), '.'];
}

export function settingsFileAddressText(a: ServiceFacts['inSettingsFiles'][number]): FactText {
  return ['A settings file names ', strong(a.host), ' under ', code(a.key), '.'];
}

/** only sites that no request, no download and no page of the project was found to use */
export function otherAddressesText(n: number): string {
  return `${count(n, 'other site')} ${n === 1 ? 'is' : 'are'} written in the code, for example in links. Nothing shows that the program contacts ${n === 1 ? 'it' : 'them'}.`;
}

// ---------------------------------------------------------------------------------------------------------------
// AI
// ---------------------------------------------------------------------------------------------------------------

export function aiCallsText(ai: AiUseFacts): string | null {
  return ai.calls.length ? `The AI is called in ${count(ai.calls.length, 'place')}.` : null;
}

/** A model that a setting can replace is only the default: a saved choice or a request can name another one too. */
export function aiModelText(m: AiUseFacts['models'][number]): FactText {
  const fetched: FactText = m.downloads ? [' It is downloaded the first time it is used.'] : [];
  if (m.onlyWhen) return [...capitalized(onlyWhenText(m.onlyWhen)), ', it uses the AI model ', code(m.name), ...(m.changeWith ? [', unless ', code(m.changeWith), ' says otherwise'] : []), '.', ...fetched];
  if (m.changeWith) return ['The default AI model is ', code(m.name), '. The setting ', code(m.changeWith), ' can name another one.', ...fetched];
  return ['It uses the AI model ', code(m.name), '.', ...fetched];
}

export function promptPlacesText(ai: AiUseFacts): string | null {
  const files = new Set(ai.promptPlaces.map((p) => p.path)).size;
  return files ? `The instructions for the AI are in ${files === 1 ? 'this file' : 'these files'}.` : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Libraries
// ---------------------------------------------------------------------------------------------------------------

export function libraryText(l: LibraryFact): FactText {
  const name: FactText = [strong(l.name), l.version ? ` ${l.version}` : ''];
  if (l.ecosystem === 'other') return [...name, '.']; // imports are only read for JavaScript and Python
  if (l.usedInFiles > 0) return [...name, `, used in ${count(l.usedInFiles, 'file')}.`];
  return [...name, '. No file imports it.'];
}

// ---------------------------------------------------------------------------------------------------------------
// Size and shape
// ---------------------------------------------------------------------------------------------------------------

export function shapeText(s: ShapeFacts): FactText {
  const size = `${count(s.codeFiles, 'code file')}, ${count(s.codeLines, 'line')}.`;
  const biggest = s.biggest[0];
  return biggest ? [`${size} The biggest is `, strong(biggest.path), '.'] : [size];
}

export function mostUsedText(m: ShapeFacts['mostUsed'][number]): FactText {
  return [strong(m.path), ` is used by ${count(m.usedBy, 'other file')}.`];
}

export function testsText(s: ShapeFacts): string {
  return s.testFiles ? `There ${s.testFiles === 1 ? 'is' : 'are'} ${count(s.testFiles, 'file')} of test code.` : 'No automated tests were found.';
}

export function copyText(c: ShapeFacts['copies'][number]): FactText {
  return ['The same ', `${count(c.lines, 'line')} (`, code(c.name), `) exist in ${count(c.refs.length, 'place')}.`];
}

export function identicalFilesText(paths: string[]): FactText {
  return ['These files have the same content: ', ...listed(paths.map(code)), '.'];
}

/** ShapeFacts.license.name when the text is not one of the well-known licences */
export const UNKNOWN_LICENSE = 'License file';

export function licenseText(s: ShapeFacts): string {
  if (!s.license) return s.licenseField ? `There is no licence file; ${s.licenseField.ref.path} says ${s.licenseField.name}.` : 'There is no licence file.';
  return s.license.name === UNKNOWN_LICENSE ? 'There is a licence file with a text of its own.' : `Licence: ${s.license.name}.`;
}
