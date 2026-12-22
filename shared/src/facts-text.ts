/**
 * The sentences that go with ProjectFacts: the server and the pages take their wording from here, so the same fact
 * reads the same everywhere.
 *
 * A sentence is a list of parts: names copied from the project stay separate from our words, so they are shown
 * exactly as written and can never be mistaken for markup. Nothing here decides anything: a function only puts a
 * fact into words, and returns null when the fact says nothing worth a sentence.
 */
import type {
  DataFacts,
  OnlyWhen,
  ServiceFacts,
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

/** "Python 3.11 or newer for the Python version of the server (setup.mjs can install it)" */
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

// ---------------------------------------------------------------------------------------------------------------
// Ways in
// ---------------------------------------------------------------------------------------------------------------

export function doorsGapText(files: string[]): FactText {
  const one = files.length === 1;
  return [`${one ? 'This file also answers' : 'These files also answer'} requests, but ${one ? 'its' : 'their'} addresses could not be listed: `, ...listed(files.map(code)), '.'];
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

const uniqueBy = <T>(items: T[], key: (item: T) => string): T[] => items.filter((x, i) => items.findIndex((y) => key(y) === key(x)) === i);

const orList = (parts: TextPart[]): FactText => parts.flatMap((p, i) => (i === 0 ? [p] : [i === parts.length - 1 ? ' or ' : ', ', p]));

/** One rule for every count: a value is kept in the browser when the code puts it there. */
export const keptInBrowser = (browser: DataFacts['browser']): DataFacts['browser'] => browser.filter((b) => b.writtenAt.length > 0);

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

// ---------------------------------------------------------------------------------------------------------------
// Size and shape
// ---------------------------------------------------------------------------------------------------------------

export function testsText(s: ShapeFacts): string {
  return s.testFiles ? `There ${s.testFiles === 1 ? 'is' : 'are'} ${count(s.testFiles, 'file')} of test code.` : 'No automated tests were found.';
}

/** ShapeFacts.license.name when the text is not one of the well-known licences */
export const UNKNOWN_LICENSE = 'License file';

export function licenseText(s: ShapeFacts): string {
  if (!s.license) return s.licenseField ? `There is no licence file; ${s.licenseField.ref.path} says ${s.licenseField.name}.` : 'There is no licence file.';
  return s.license.name === UNKNOWN_LICENSE ? 'There is a licence file with a text of its own.' : `Licence: ${s.license.name}.`;
}
