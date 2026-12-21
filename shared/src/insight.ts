/**
 * Contract of the "plain facts" surfaces: Overview, Map, What it can do, Facts, What was read, and everything
 * the AI writes. See docs/decisions.md D-020.
 *
 * One rule for every sentence: it carries a `basis`. There is no value for a guess, so a guess cannot be sent:
 *   code     read or counted directly from a file, with at least one ref
 *   quote    the author's exact words, with the place they were copied from
 *   library  CodeAtlas's own teaching text, true for any project
 *   ai       written by the model; each claim is backed by a quote the server found in the project
 */
import type { NavTarget, Project, Revision } from './model.js';

// ---------------------------------------------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------------------------------------------

export type Basis = 'code' | 'quote' | 'library' | 'ai';

/** A place in the project. `line` is null only for whole files (a file name is the fact). */
export interface FactRef {
  path: string;
  line: number | null;
  endLine?: number;
  /** notebooks: what the reader sees in Jupyter */
  cell?: number;
  cellLine?: number;
}

export interface Statement {
  basis: Basis;
  text: string;
  refs: FactRef[];
}

/** The author's own words, never changed or translated (only shortened at a sentence end). */
export interface Quote {
  text: string;
  ref: FactRef;
}

/** A list that says what it could not include. */
export interface FactList<T> {
  items: T[];
  gaps: FactGap[];
}
export interface FactGap {
  kind: 'decided-while-running' | 'unknown-way' | 'file-not-read' | 'language-not-supported';
  /** one plain sentence */
  text: string;
  refs: FactRef[];
  count: number;
}

/** 'needs-update': stored by an older CodeAtlas; the client asks for a reanalysis and shows what exists meanwhile */
export type InsightState = 'ready' | 'needs-update';

// ---------------------------------------------------------------------------------------------------------------
// Text levels (the UI never shows D0-D5)
// ---------------------------------------------------------------------------------------------------------------

export type TextLevel = 'plain' | 'works' | 'deep';
export const TEXT_LEVELS: { level: TextLevel; label: string; hint: string; depths: [0 | 2 | 4, 1 | 3 | 5] }[] = [
  { level: 'plain', label: 'In plain words', hint: 'Everyday language and comparisons', depths: [0, 1] },
  { level: 'works', label: 'How it works', hint: 'What happens in the code, with examples', depths: [2, 3] },
  { level: 'deep', label: 'In depth', hint: 'The theory and the trade-offs', depths: [4, 5] },
];
/** the depth stored and requested for a level (each level shows both of its depths) */
export const LEVEL_DEPTH: Record<TextLevel, 1 | 3 | 5> = { plain: 1, works: 3, deep: 5 };
export function levelOfDepth(depth: number): TextLevel {
  return depth <= 1 ? 'plain' : depth <= 3 ? 'works' : 'deep';
}

// ---------------------------------------------------------------------------------------------------------------
// Overview: what the project says about itself
// ---------------------------------------------------------------------------------------------------------------

export interface ProjectAbout {
  /** README title when it has one, else the project name */
  title: string;
  titleRef: FactRef | null;
  /** one-line description: package/pyproject description, page description, informative README title, README text */
  authorWords: Quote | null;
  /** the paragraph the author labels as English, when the rest of the README is written in another script */
  inEnglish?: Quote | null;
  /** what the project offers, in the author's words or the app's own labels; null when nothing provable was found */
  offers: {
    from: 'readme' | 'menu' | 'commands' | 'notebooks';
    ref: FactRef;
    items: { title: string; note: string | null; ref: FactRef; doorId: string | null }[];
  } | null;
  readmePath: string | null;
  readmeSections: { title: string; ref: FactRef }[];
}

/** One line of "Good to know" / the fact table on the Overview. */
export interface GlanceRow {
  key: 'start' | 'needs' | 'opens-at' | 'on-your-computer' | 'runs-as' | 'talks-to' | 'keeps-data' | 'settings' | 'made-of' | 'tests' | 'license';
  label: string;
  text: string;
  refs: FactRef[];
  /** where the details are */
  section: FactsSection;
}

/** GET /api/projects/:id/revisions/:rev/home */
export interface HomeResponse {
  project: Project;
  revision: Revision;
  state: InsightState;
  about: ProjectAbout | null;
  map: StartMap | null;
  glance: GlanceRow[];
  /** the most important things it can do (already ranked), at most 6 */
  topDoors: Door[];
  doorCounts: Partial<Record<DoorKind, number>>;
  /** check-up items worth a look, at most 3 */
  topChecks: CheckItem[];
  reading: ReadingSummary | null;
  /** a few files worth opening first in Code, each with the counted reason why */
  firstFiles: { path: string; why: string }[];
  /** compared with the version before; null for the first one */
  changed: { previousRevisionId: string; previousNumber: number; files: number; facts: number } | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Map
// ---------------------------------------------------------------------------------------------------------------

export type MapColumn = 'people' | 'see' | 'work' | 'store' | 'outside';
export const MAP_COLUMNS: { id: MapColumn; label: string }[] = [
  { id: 'people', label: 'People' },
  { id: 'see', label: 'What you see' },
  { id: 'work', label: 'What does the work' },
  { id: 'store', label: 'What it stores' },
  { id: 'outside', label: 'Outside services it contacts' },
];

export interface MapBox {
  id: string;
  column: MapColumn;
  /** what it does: "Web page", "Server", "SQLite database", "Claude (Anthropic)" */
  title: string;
  /** exact folder and technology: "server/ · JavaScript, Express" */
  sub: string;
  /** architecture nodes drawn in this box (two for twin servers) */
  nodeIds: string[];
  /** twin servers and similar: the versions inside the box */
  versions: { id: string; title: string; folder: string; nodeId: string }[];
  /** short counted facts: "35 addresses", "14 files" */
  facts: string[];
  quote: Quote | null;
  proof: FactRef[];
}
export interface MapArrow {
  id: string;
  from: string;
  to: string;
  /** opens · runs · starts · types commands for · asks for data · reads and saves · calls · downloads from · uses code from */
  verb: string;
  detail: string;
  proof: FactRef[];
}
export interface StartMap {
  boxes: MapBox[];
  arrows: MapArrow[];
  /** in the project, but not part of the running app (tests, evals, tools), each with the reason */
  asides: { id: string; title: string; folder: string; files: number; why: string }[];
}

/** GET /api/projects/:id/revisions/:rev/map/:boxId?folder=<path>  (contents of one box) */
export interface MapBoxResponse {
  box: MapBox;
  /** [{ id: null, title: project }, { id: box }, folders...] */
  breadcrumb: { title: string; boxId: string | null; folder: string | null }[];
  contents: MapBoxRow[];
  connections: { direction: 'uses' | 'used-by'; boxId: string; title: string; verb: string; detail: string; proof: FactRef[] }[];
  /** doors answered here, by kind */
  doors: { total: number; sample: Door[] };
  /** files outside this box that use something in it directly, plus how many more are reached indirectly */
  ifYouChange: { direct: FactRef[]; indirectFiles: number };
  fileCount: number;
}
export interface MapBoxRow {
  id: string;
  kind: 'folder' | 'file';
  name: string;
  path: string;
  files: number;
  lines: number;
  quote: Quote | null;
  /** proven badges: "Answers requests", "Calls Claude", "Saves files", "Can be started", "Test" */
  badges: string[];
}

// ---------------------------------------------------------------------------------------------------------------
// What it can do ("doors": the ways into the program)
// ---------------------------------------------------------------------------------------------------------------

/** action: something on screen; address: an HTTP request; command: typed or double-clicked */
export type DoorKind = 'action' | 'address' | 'command' | 'schedule' | 'message' | 'notebook';
export type DoorLabelSource = 'screen-text' | 'author-text' | 'function-name' | 'path-action' | 'rest-shape' | 'command' | 'literal';
export type EffectKind = 'reads' | 'saves' | 'deletes' | 'asks-ai' | 'calls-service' | 'sends-message' | 'starts-program' | 'browser-storage' | 'opens-page';

/** DoorEffect.target of a file in the app's own folder whose name is decided while it runs (our words, not a name) */
export const OWN_FOLDER_FILES = 'files in its own folder';

export interface DoorEffect {
  kind: EffectKind;
  /** file, table, service or program; null when it is decided while the app runs */
  target: string | null;
  ref: FactRef;
  /** function names that lead from the door to the effect */
  via: string[];
  /** it happens only under a condition (one arm of a check, after an error, one of the classes picked while running) */
  sometimes?: true;
  /** two servers answer the address: the ones that do it, by their place in answeredBy; absent when there is one version */
  versions?: number[];
}
/**
 * Whether some effects of a door, taken together, happen every time: one of them does and, where two servers answer,
 * one of them does in each. `all` are the effects of the whole door: they name the servers there are.
 */
export function happensEveryTime(some: DoorEffect[], all: DoorEffect[]): boolean {
  const always = some.filter((e) => !e.sometimes);
  const servers = [...new Set(all.flatMap((e) => e.versions ?? []))];
  return always.some((e) => !e.versions) || (servers.length > 0 && servers.every((v) => always.some((e) => e.versions?.includes(v))));
}

export interface Door {
  id: string;
  kind: DoorKind;
  /** large type; screen text keeps its exact wording */
  label: string;
  /** why this label is allowed */
  labelFrom: DoorLabelSource;
  /** e.g. "named after endSession()", "text on the button"; null when the literal is the label */
  labelHint: string | null;
  labelRef: FactRef | null;
  /** commands: where the command that is shown is written (a script in package.json, a start file, the command's own definition) */
  writtenAt?: FactRef;
  /** always true and always shown: "POST /api/sessions/:id/end", "npm start", "button in room.js" */
  literal: string;
  /** "sessions", "Library page", "notes_evals" */
  area: string;
  /** 2 entries for twin servers */
  answeredBy: { boxId: string | null; title: string; ref: FactRef; flowId: string | null }[];
  /** controls that lead to this address, or ways to run this command */
  usedBy: { label: string; ref: FactRef }[];
  /** commands: containers of the Docker setup that run it by themselves, each time they start or `once`, when their database is created */
  containers?: { service: string; once: boolean; at: FactRef }[];
  /** for actions: the addresses the control asks for */
  asks: { doorId: string | null; literal: string }[];
  /** checks made before the work starts */
  guards: { text: string; ref: FactRef; shared: boolean }[];
  effects: DoorEffect[];
  /** what the code behind it does for others only: a value this way sets itself rules it out */
  leftOut?: Pick<DoorEffect, 'kind' | 'target'>[];
  answers: { status: number | null; message: string | null; ref: FactRef }[];
  notFollowed: { text: string; ref: FactRef }[];
  /** not shown in the main list, with the reason */
  hidden: null | 'fallback' | 'static-file' | 'listener' | 'timer' | 'screen-only' | 'unlabelled' | 'tooling';
  rank: number;
  /** built from fixed words: "Saves data and asks Claude. Used by 13 buttons." */
  rankReason: string;
}

/** GET /api/projects/:id/revisions/:rev/doors */
export interface DoorsResponse {
  revisionId: string;
  state: InsightState;
  /** ranked; hidden ones last */
  doors: Door[];
  hiddenGroups: { reason: NonNullable<Door['hidden']>; text: string; count: number }[];
  twins: TwinServers[];
}
export interface TwinServers {
  a: { title: string; ref: FactRef };
  b: { title: string; ref: FactRef };
  shared: number;
  onlyA: string[];
  onlyB: string[];
  /** what the code or the docs say about it, quoted */
  quote: Quote | null;
}

/** GET /api/projects/:id/revisions/:rev/doors/:doorId?version=<index of answeredBy> */
export interface DoorDetailResponse {
  door: Door;
  version: number;
  steps: DoorStep[];
  /** steps left out of the list because they only prepare values */
  helperSteps: number;
}
export type StepWord =
  | 'Starts here' | 'Runs' | 'Asks' | 'Checks' | 'Prepares' | 'Reads' | 'Saves' | 'Deletes' | 'Answers' | 'Stops with an error'
  | 'Continues in the background' | 'Shows' | 'Asks an outside service' | 'Asks AI' | 'Repeats' | 'Could not be followed';
export interface DoorStep {
  id: string;
  word: StepWord;
  /** literal: function, table, file, condition or message as written in the code */
  text: string;
  ref: FactRef | null;
  /** folder or file the step happens in, used to group consecutive steps */
  place: string;
  /** only when this is true: "res.status(404)", "!session" */
  when: string | null;
  canGoWrong: { text: string; ref: FactRef | null }[];
  /** the code decides this while running; the options found in the code */
  decidedWhileRunning: string[];
  /** 1 and more: it happens inside the last step above it that has a lower number (absent: 0) */
  level?: number;
  /** inside another step: the part of `when` that is not said there or by `way`; null when there is none */
  whenInside?: string | null;
  /** only one of several ways is taken: `ways` stands at the step that picks, `way` at each step right below it */
  ways?: number;
  way?: { number: number; /** what has to be true for this way */ when: string };
  /** it runs as a step of a graph the code puts together (an agent graph); `text` is the name it has there */
  graph?: GraphPlace;
  /** several things that stand further up in the list, said once more in one line: `text` is ours, not from the code */
  again?: true;
}
/** What can follow a step of a graph. */
export interface GraphPlace {
  /** null: the graph ends; `back`: a step that stands above it in the list */
  next: { name: string | null; back?: true }[];
  /** the code that picks one of them, as written; null when all of them follow */
  pickedBy: string | null;
  /** the code does not say which steps can follow */
  open?: true;
}

// ---------------------------------------------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------------------------------------------

export type FactsSection = 'start' | 'before' | 'settings' | 'doors' | 'data' | 'services' | 'ai' | 'libraries' | 'shape' | 'check' | 'read';

/** GET /api/projects/:id/revisions/:rev/facts */
export interface FactsResponse {
  revisionId: string;
  state: InsightState;
  facts: ProjectFacts | null;
}
export interface ProjectFacts {
  version: 1;
  start: StartFacts;
  settings: FactList<SettingFact>;
  servers: FactList<ServerFact>;
  schedules: { name: string; when: string | null; ref: FactRef }[];
  data: DataFacts;
  services: ServiceFacts;
  ai: AiUseFacts;
  libraries: LibraryFact[];
  shape: ShapeFacts;
  checks: CheckItem[];
  /** what else somebody looks at before running it; put together with the facts above in before-run.ts */
  before?: BeforeRunFacts;
}
export interface BeforeRunFacts {
  /** what its start files and its code can put on the computer, each with the line that does it */
  installs: {
    /** libraries: `name` is the file that lists them */
    what: 'program' | 'libraries';
    name: string;
    /** the program that does the installing */
    with: string;
    ref: FactRef;
  }[];
  /** a program is fetched from this site and run at once (`curl https://... | sh`) */
  fetchedAndRun: { host: string; ref: FactRef }[];
  /** commands of package.json that `npm install` runs by itself */
  installScripts: { name: string; command: string; ref: FactRef }[];
  /** a command handed over in a coded form; `decoded` is what it says, without passwords and keys; `chars`: how long it is, when `decoded` is only its beginning */
  codedCommands: { with: string; decoded: string; ref: FactRef; chars?: number }[];
  /** files with commands for the computer that are no start files */
  scripts: FactRef[];
  /** the ones a container of the Docker setup runs by itself: every time it starts, or once when its database is created; `at`: the line that hands them over */
  scriptsInDocker?: { path: string; service: string; once: boolean; at: FactRef }[];
  /** ways the program can put a newer version of itself in the place of its own files */
  updatesItself?: SelfUpdate[];
  /** what its page can ask the browser for */
  devices?: { what: 'microphone' | 'camera' | 'capture' | 'speech' | 'screen' | 'location' | 'notifications'; refs: FactRef[] }[];
  /** ports the Docker setup opens on the computer; `profile`: the container starts only when it is asked for by this name */
  dockerPorts?: { port: string; service: string; reach: 'this-computer' | 'network'; profile?: string; ref: FactRef }[];
  /** start files that save or delete files by themselves, with the lines that do it */
  startFileChanges?: { path: string; saves: FactRef[]; deletes: FactRef[] }[];
  /** lines that save a file whose place, or one of its places, is decided while running */
  savesUndecided?: FactRef[];
  /** program files beside the app, such as checks and helper scripts, with what they do when they are started */
  tools?: { path: string; runs: string[]; contacts: string[]; asksAi: boolean; saves: boolean; deletes: boolean; refs: FactRef[] }[];
  /** program files that are not text (.exe, .dll, .jar), so nobody can read here what they do */
  closedPrograms: FactRef[];
  /** lines that delete a file whose name is decided while running */
  deletesUndecided: FactRef[];
  /** requests to an address that is decided while running */
  requestsUndecided: FactRef[];
  /** sites from which a page of the project loads scripts, styles, fonts or pictures when it opens */
  pageLoads: { host: string; refs: FactRef[] }[];
  /** sites it shows in the browser of the computer, for example to download something there */
  opens?: { host: string; refs: FactRef[] }[];
  /** the lines with a value in the form of a password or key; the value itself is never kept */
  secretPlaces: FactRef[];
  secretValues: number;
  /** files that may hold passwords or keys, left closed */
  secretFiles: FactRef[];
  /** SECURITY and PRIVACY documents, one entry per section: its heading and the author's sentence right below it; `points`: it is the first of so many points of a list */
  documents: { path: string; sections: { title: string; says: string | null; ref: FactRef; points?: number }[] }[];
  /** folders of downloaded libraries, or made by a tool, that were left closed */
  foldersClosed: string[];
  /** files that these facts could not look at */
  gaps: FactGap[];
}
/** Never told without the line that fetches the new version. */
export interface SelfUpdate {
  /** own-code: `with` is the site it asks, or '' when the code does not tell; library: `with` updates the program; command: `with` is the command it runs */
  how: 'own-code' | 'library' | 'command';
  with: string;
  ref: FactRef;
  /** own-code: the line that writes over the files of the project */
  replacesAt?: FactRef;
  /** it can happen every time the program is started; the line that asks for it */
  atStart?: FactRef;
  /** what the code looks at before it, and skips it for */
  offWith?: { kind: 'option' | 'setting' | 'saved'; name: string; value: string | null; ref: FactRef }[];
  /** a copy that git keeps is left as it is */
  notWithGit?: FactRef;
}
export interface StartFacts {
  starts: StartFact[];
  /** what has to be typed once before the main way works, in this order: installing, and preparing what notebooks read */
  first?: { command: string; folder: string; ref: FactRef; /** the author's comment behind the command */ note?: string; /** it installs this many of the listed libraries; null: the listed ones, and the words of the command decide which */ libraries?: number | null }[];
  /** what the author writes beside those commands: in which order files are run, or what it takes (hardware, time, things to have ready) */
  notes?: (Quote & { about?: 'order' | 'needs' })[];
  needs: {
    program: string;
    version: string | null;
    ref: FactRef;
    /** the usual way to start is written for another program; this one is for the code in this language */
    onlyFor?: { language: string; folders: string[]; /** this language is one of two versions of the same server */ version: boolean };
    /** the start files and the program they run can install it: `with` is the tool they use */
    canInstall?: { file: string; with: string; ref: FactRef }[];
  }[];
  /** `command`: the way to start that opens it, when several open one each */
  ports: { port: number; changeWith: string | null; ref: FactRef; command?: string }[];
  programsStarted: FactList<{ name: string; refs: FactRef[] }>;
}
export interface StartFact {
  kind: 'double-click' | 'npm' | 'make' | 'python-command' | 'python-file' | 'notebook' | 'docker' | 'script';
  command: string;
  folder: string;
  runs: string | null;
  os: ('windows' | 'mac' | 'linux')[] | null;
  authorNote: string | null;
  ref: FactRef;
  /** the way most people would start the app; at most one */
  main: boolean;
  /** a document of the project tells people to type it */
  documented?: true;
  /** it opens a page for people, while the main way starts something without one */
  page?: true;
}
export interface SettingFact {
  name: string;
  aliases: string[];
  whenMissing:
    /** the value is empty when it is not shown: always when looksSecret, else with `hidden` (it holds a password or key) */
    | { kind: 'value'; value: string; hidden?: true }
    | { kind: 'other-setting'; name: string }
    /** its default is empty (or nothing); that says nothing about whether the app works without it */
    | { kind: 'can-be-empty' }
    /** the code ends with an error that names it when it is empty; `ref`: that error */
    | { kind: 'stops'; ref: FactRef }
    | { kind: 'computed' }
    | { kind: 'none-found' };
  looksSecret: boolean;
  readAt: FactRef[];
  documentedAt: FactRef | null;
  /** the author's explanation beside the documented setting */
  authorNote: string | null;
  setAt: FactRef[];
}
export interface ServerFact {
  id: string;
  title: string;
  framework: string;
  reach: { kind: 'this-computer' | 'network' | 'unknown'; changeWith: string | null; ref: FactRef | null };
  addresses: number;
  ref: FactRef;
  /** a setup file of the project publishes it at this company; it does not run on the reader's computer */
  runsAt?: { company: string; ref: FactRef };
}
/** the app does it only when this setting has this value, which is not the value it has by itself */
export interface OnlyWhen {
  setting: string;
  value: string;
  /** it does it when the setting has any other value than this one */
  not?: true;
  /** files of the project that give the setting this value: a settings template, the Docker setup */
  setIn?: FactRef[];
}
export interface DataFacts {
  databases: {
    name: string;
    places: { place: string; orSetting: string | null; ref: FactRef }[];
    onlyWhen?: OnlyWhen[];
    /** only the Docker setup of the project names it */
    withDocker?: true;
  }[];
  tables: {
    name: string;
    fields: { name: string; type: string | null; key: 'primary' | 'foreign' | null }[];
    ref: FactRef;
    readAt: FactRef[];
    writtenAt: FactRef[];
  }[];
  files: FactList<{
    place: string;
    orInside: string | null;
    inProject: boolean;
    readAt: FactRef[];
    writtenAt: FactRef[];
    deletedAt: FactRef[];
    /** the lines of `writtenAt` that fetch the files from the internet */
    fetchedAt?: FactRef[];
  }> & {
    /** files in the folder the computer has for temporary files */
    temporary?: { writtenAt: FactRef[]; deletedAt: FactRef[] };
  };
  browser: { area: 'localStorage' | 'sessionStorage'; key: string; readAt: FactRef[]; writtenAt: FactRef[] }[];
  /** data files in the project with the same fields, e.g. 14 JSON files */
  dataSets: { place: string; files: number; shape: string; ref: FactRef }[];
}
export interface ServiceFacts {
  connects: {
    name: string;
    host: string | null;
    keySetting: string | null;
    /** 'setting-default' and 'settings-file': an address the code reads; whether it is contacted is decided elsewhere */
    proof: { how: 'library' | 'request' | 'setting-default' | 'settings-file'; detail: string; ref: FactRef }[];
    onlyWhen?: OnlyWhen[];
    /** the project holds a server program that its setup file publishes under this name */
    ownServer?: FactRef;
    /** the author calls the key optional */
    keyOptional?: true;
  }[];
  /** `notShown`: the files that build it send no request, and no request of the project was found that uses it */
  builtAddresses: { host: string; refs: FactRef[]; notShown?: true }[];
  inSettingsFiles: { host: string; key: string; ref: FactRef }[];
  /** only written somewhere: no request, download or page of the project was found that uses them */
  otherAddresses: { host: string; count: number; ref: FactRef }[];
}
export interface AiUseFacts {
  calls: { provider: string; ref: FactRef }[];
  /** `changeWith`: it is what the app uses when nobody chooses another one; `downloads`: it runs on the computer and is fetched first */
  models: { name: string; changeWith: string | null; ref: FactRef; onlyWhen?: OnlyWhen[]; downloads?: true }[];
  otherModelNames: { name: string; ref: FactRef }[];
  promptPlaces: FactRef[];
}
export interface LibraryFact {
  name: string;
  version: string | null;
  /** exact version recorded in the lock file */
  installed?: string | null;
  onlyForDevelopment: boolean;
  listedAt: FactRef | null;
  usedInFiles: number;
  firstUse: FactRef | null;
  ecosystem: 'npm' | 'pypi' | 'other';
}
export interface ShapeFacts {
  codeFiles: number;
  codeLines: number;
  testFiles: number;
  languages: { name: string; files: number; lines: number }[];
  biggest: { path: string; lines: number }[];
  mostUsed: { path: string; usedBy: number }[];
  copies: { name: string; lines: number; refs: FactRef[] }[];
  identicalFiles: string[][];
  license: { name: string; ref: FactRef } | null;
  /** the licence a package file names; the text of a licence stands in a file of its own */
  licenseField?: { name: string; ref: FactRef };
}
/** fix: worth fixing · know: good to know · fine: looks fine · developer: for a developer to look at */
export interface CheckItem {
  id: string;
  group: 'fix' | 'know' | 'fine' | 'developer';
  text: string;
  lookedAt: string;
  refs: FactRef[];
}
/** added to RevisionDiff.facts */
export interface FactChange {
  area: FactsSection;
  change: 'new' | 'gone' | 'changed';
  text: string;
  before?: string;
  after?: string;
  ref: FactRef | null;
}

// ---------------------------------------------------------------------------------------------------------------
// What was read
// ---------------------------------------------------------------------------------------------------------------

export type FileKind =
  | 'code' | 'test' | 'notebook' | 'starter' | 'setup' | 'settings-template' | 'lockfile' | 'database' | 'data' | 'document'
  | 'app-text' | 'styling' | 'picture' | 'housekeeping' | 'generated' | 'copied-in' | 'other';

/** only these make a project "incomplete"; see build/completeness.ts */
export type IncompleteReason =
  | { code: 'limit'; files: number }
  | { code: 'unreadable'; paths: string[] }
  | { code: 'code-too-large'; paths: string[] }
  | { code: 'python-missing'; files: number }
  | { code: 'reader-failed'; paths: string[] }
  | { code: 'left-out-at-import'; files: number };

export interface ReadingSummary {
  filesFound: number;
  filesRead: number;
  filesClosed: number;
  /** "CodeAtlas read all 155 files." / "... 12 were left closed on purpose: 10 pictures and 2 large data files." */
  sentence: string;
  incomplete: (IncompleteReason & { text: string })[];
}
export interface ReadingReport extends ReadingSummary {
  groups: { kind: FileKind; title: string; what: string; files: number; languages: Record<string, number> }[];
  closed: { reason: string; files: number; bytes: number }[];
  foldersClosed: { path: string; reason: string }[];
  problems: { path: string; line: number | null; message: string; action: string | null }[];
  hidden: { path: string; count: number }[];
}
/** GET /api/projects/:id/revisions/:rev/reading */
export interface ReadingResponse {
  revisionId: string;
  state: InsightState;
  reading: ReadingReport | null;
  files: { path: string; kind: FileKind; readState: 'in-full' | 'skimmed' | 'text-only' | 'closed'; factLine: string | null; reason: string | null; size: number; lines: number }[];
}

// ---------------------------------------------------------------------------------------------------------------
// Questions that can be answered without AI
// ---------------------------------------------------------------------------------------------------------------

/** GET /api/projects/:id/revisions/:rev/quick-answers */
export interface QuickAnswersResponse {
  revisionId: string;
  state: InsightState;
  answers: { id: string; question: string; statements: Statement[]; more: { label: string; target: InsightTarget } | null }[];
}

// ---------------------------------------------------------------------------------------------------------------
// Guided tour (Learn): the same few stops for every project, filled with this project's facts
// ---------------------------------------------------------------------------------------------------------------

export interface TourStop {
  id: 'what-it-is' | 'parts' | 'follow-one' | 'data' | 'outside' | 'start-it' | 'check-up';
  title: string;
  /** facts and quotes only */
  statements: Statement[];
  /** what to look at, e.g. "Open the map" */
  action: { label: string; target: InsightTarget };
  /** ideas from the library that help here and are proven to be used in this project */
  ideas: { id: string; name: string }[];
  done: boolean;
}
/** GET /api/projects/:id/learning/tour ; PUT /api/projects/:id/learning/tour/:stopId { done } -> TourResponse */
export interface TourResponse {
  revisionId: string;
  state: InsightState;
  stops: TourStop[];
}

// ---------------------------------------------------------------------------------------------------------------
// AI-written text
// ---------------------------------------------------------------------------------------------------------------

/** One answer to "can AI be used for this project right now?" */
export interface AiAccessInfo {
  state: 'ready' | 'off' | 'no-key' | 'key-rejected' | 'not-allowed' | 'limit-reached' | 'provider-problem';
  /** one plain sentence */
  message: string;
  action: { label: string; kind: 'set-up' | 'replace-key' | 'allow-project' | 'raise-limit' | 'retry' } | null;
  model: string;
  monthSpendUsd: number;
  capUsd: number | null;
}

/** project: the overview and one line per map box (one request) · part: one map box in detail · door: one thing it can do */
export type AiSlotKind = 'project' | 'part' | 'door';

/** A claim and the places that prove it. `from` is decided by the server from the cited files. */
export interface AiClaim {
  text: string;
  from: 'code' | 'readme';
  cites: { ref: FactRef; quote: string }[];
}
export interface AiProjectText {
  /** "Notes App is a ..." */
  oneLine: AiClaim;
  whatItDoes: AiClaim;
  whoItIsFor: AiClaim | null;
  whatYouCanDo: { title: string; claim: AiClaim; doorIds: string[] }[];
  howItWorks: AiClaim[];
  /** one per map box sent */
  parts: { boxId: string; plainName: string; job: AiClaim }[];
  worthKnowing: AiClaim[];
  /** what the model could not tell */
  notClear: string[];
}
export interface AiPartText {
  whatItIs: AiClaim;
  whyItExists: AiClaim | null;
  howItWorks: AiClaim[];
  ifItBreaks: AiClaim[];
  notClear: string[];
}
export interface AiDoorText {
  title: string;
  purpose: AiClaim;
  story: { text: string; ref: FactRef | null }[];
  notClear: string[];
}
export interface AiContentBySlot {
  project: AiProjectText;
  part: AiPartText;
  door: AiDoorText;
}

export interface AiSection<K extends AiSlotKind = AiSlotKind> {
  slot: K;
  /** '' for the project, else box id or door id */
  subjectId: string;
  status: 'ready' | 'outdated' | 'writing' | 'failed' | 'available' | 'locked';
  /** present for ready and outdated (and older text while writing), whatever the AI state is now */
  content: AiContentBySlot[K] | null;
  written: { model: string; at: string; versionNumber: number } | null;
  outdatedReason?: 'code-changed' | 'analysis-improved';
  error?: { code: string; message: string; recovery: string };
  estimatedUsd: number | null;
}
export interface AiRun {
  id: string;
  status: 'queued' | 'running' | 'done' | 'stopped' | 'canceled';
  done: number;
  failed: number;
  total: number;
  costUsd: number;
  stop: { code: string; message: string } | null;
}
/** GET /api/projects/:id/revisions/:rev/ai  (no side effects) */
export interface AiStateResponse {
  access: AiAccessInfo;
  /** the project section always; parts and doors only when written, requested or failed */
  sections: AiSection[];
  run: AiRun | null;
}
/** POST /api/projects/:id/revisions/:rev/ai/generate -> 202 { run } | 200 { run: null } | 409 ai_locked (details: AiAccessInfo) */
export interface AiGenerateRequest {
  items: { slot: AiSlotKind; subjectId: string }[];
  /** write again although a current text exists */
  rewrite?: boolean;
}
export interface AiGenerateResponse {
  run: AiRun | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Navigation and paths
// ---------------------------------------------------------------------------------------------------------------

/** Places of the new screens; everything else stays a NavTarget. */
export type InsightTarget =
  | NavTarget
  | { type: 'map'; boxId?: string; folder?: string }
  | { type: 'door'; doorId: string }
  | { type: 'doors' }
  | { type: 'facts'; section?: FactsSection }
  | { type: 'learn' }
  | { type: 'ask' };

const enc = encodeURIComponent;
const rv = (id: string, rev: string) => `/api/projects/${enc(id)}/revisions/${enc(rev)}`;
export const insightApi = {
  home: (id: string, rev = 'active') => `${rv(id, rev)}/home`,
  mapBox: (id: string, rev: string, boxId: string, folder?: string | null) => `${rv(id, rev)}/map/${enc(boxId)}${folder ? `?folder=${enc(folder)}` : ''}`,
  doors: (id: string, rev = 'active') => `${rv(id, rev)}/doors`,
  door: (id: string, rev: string, doorId: string, version = 0) => `${rv(id, rev)}/doors/${enc(doorId)}${version ? `?version=${version}` : ''}`,
  facts: (id: string, rev = 'active') => `${rv(id, rev)}/facts`,
  reading: (id: string, rev = 'active') => `${rv(id, rev)}/reading`,
  quickAnswers: (id: string, rev = 'active') => `${rv(id, rev)}/quick-answers`,
  /** `about`: also the state of one part or door that has no text yet, with what it would cost */
  ai: (id: string, rev = 'active', about?: { slot: 'part' | 'door'; subjectId: string } | null) => `${rv(id, rev)}/ai${about ? `?${about.slot}=${enc(about.subjectId)}` : ''}`,
  aiGenerate: (id: string, rev = 'active') => `${rv(id, rev)}/ai/generate`,
  aiEnsure: (id: string) => `/api/projects/${enc(id)}/ai/ensure`,
  aiCancel: (id: string, runId: string) => `/api/projects/${enc(id)}/ai/runs/${enc(runId)}/cancel`,
  aiDelete: (id: string) => `/api/projects/${enc(id)}/ai`,
  tour: (id: string) => `/api/projects/${enc(id)}/learning/tour`,
  tourStop: (id: string, stopId: string) => `/api/projects/${enc(id)}/learning/tour/${enc(stopId)}`,
};
