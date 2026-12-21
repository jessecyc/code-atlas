/**
 * One place for the words of the app: page names, what the code does, steps, dates and counts.
 * Rules: docs of shared/src/insight.ts and lib/visibleText.test.ts (words that must not appear on screen).
 * Every component takes its labels from here, so the same thing has the same name everywhere.
 */
import type {
  AnalysisJob,
  AnalysisStatus,
  Basis,
  CheckItem,
  DoorEffect,
  DoorKind,
  EffectKind,
  FactsSection,
  FileKind,
  JobStage,
  ProjectSource,
  StepWord,
} from '@codeatlas/shared';

// ---------------------------------------------------------------------------------------------------------------
// Pages of a project
// ---------------------------------------------------------------------------------------------------------------

export interface ProjectPage {
  /** sub-path under /p/:id ('' is the overview) */
  path: string;
  label: string;
}
/** the tabs, in their order */
export const PROJECT_TABS: ProjectPage[] = [
  { path: '', label: 'Overview' },
  { path: 'explore', label: 'Map' },
  { path: 'flows', label: 'What it can do' },
  { path: 'facts', label: 'Facts' },
  { path: 'code', label: 'Code' },
  { path: 'learn', label: 'Learn' },
];
/** pages opened from the project menu */
export const PROJECT_MENU_PAGES: ProjectPage[] = [
  { path: 'changes', label: 'What changed' },
  { path: 'saved', label: 'Saved places and notes' },
  { path: 'settings', label: 'Project settings' },
];

/** Sections of the Facts page, in their order. `lookedFor` completes "Nothing was found. CodeAtlas looked for ..." */
export const FACTS_SECTIONS: { id: FactsSection; label: string; lookedFor: string }[] = [
  { id: 'start', label: 'Start it', lookedFor: 'start commands, programs it needs and files you can double-click' },
  { id: 'before', label: 'Before you run it', lookedFor: 'programs it installs or starts, files it saves or deletes, sites it contacts, passwords and keys in the files, and documents about security and privacy' },
  { id: 'settings', label: 'Settings', lookedFor: 'settings the code reads and settings files with examples' },
  { id: 'doors', label: 'Ways in', lookedFor: 'buttons, addresses, commands and timers' },
  { id: 'data', label: 'Data', lookedFor: 'databases, files written by the code and browser storage' },
  { id: 'services', label: 'Outside services', lookedFor: 'libraries of known services and web addresses the code contacts' },
  { id: 'ai', label: 'AI', lookedFor: 'calls to AI providers, model names and instructions written for a model' },
  { id: 'libraries', label: 'Libraries', lookedFor: 'lists of libraries and the lines that use them' },
  { id: 'shape', label: 'Size and shape', lookedFor: 'code files, their size and how often other files use them' },
  { id: 'check', label: 'Check-up', lookedFor: 'things in the code that are worth a look' },
  { id: 'read', label: 'What was read', lookedFor: 'every file in the project' },
];
export function factsSectionLabel(id: FactsSection): string {
  return FACTS_SECTIONS.find((s) => s.id === id)?.label ?? 'Facts';
}

// ---------------------------------------------------------------------------------------------------------------
// What it can do
// ---------------------------------------------------------------------------------------------------------------

/** How doors are grouped on the page, in this order. */
export const DOOR_GROUPS: { label: string; kinds: DoorKind[] }[] = [
  { label: 'On screen', kinds: ['action'] },
  { label: 'Addresses', kinds: ['address'] },
  { label: 'Commands', kinds: ['command', 'notebook'] },
  { label: 'By itself', kinds: ['schedule', 'message'] },
];
/** `verb` starts a sentence with a target; `undecided` is used when the target is chosen while the app runs. */
export const EFFECT_WORDS: Record<EffectKind, { verb: string; undecided: string }> = {
  reads: { verb: 'Reads', undecided: 'Reads from a place that is decided while the app runs' },
  saves: { verb: 'Saves to', undecided: 'Saves to a place that is decided while the app runs' },
  deletes: { verb: 'Deletes from', undecided: 'Deletes something that is decided while the app runs' },
  'asks-ai': { verb: 'Asks AI:', undecided: 'Asks AI' },
  'calls-service': { verb: 'Contacts', undecided: 'Contacts a service that is decided while the app runs' },
  'sends-message': { verb: 'Sends a message to', undecided: 'Sends a message' },
  'starts-program': { verb: 'Starts', undecided: 'Starts a program that is decided while the app runs' },
  'browser-storage': { verb: 'Remembers in the browser:', undecided: 'Remembers something in the browser' },
  'opens-page': { verb: 'Opens', undecided: 'Opens another page' },
};
export function effectText(e: Pick<DoorEffect, 'kind' | 'target'>): string {
  const w = EFFECT_WORDS[e.kind];
  return e.target ? `${w.verb} ${e.target}` : w.undecided;
}

/** One sentence per step word, for the help beside a list of steps. */
export const STEP_MEANING: Record<StepWord, string> = {
  'Starts here': 'What sets everything off: a press, a request or a command.',
  Runs: 'Goes on to another piece of code.',
  Asks: 'Sends a request to another part of the app and waits for the answer.',
  Checks: 'Looks whether a condition is true before going on.',
  Prepares: 'Builds or changes a value that is needed later.',
  Reads: 'Gets stored data.',
  Saves: 'Stores data.',
  Deletes: 'Removes stored data.',
  Answers: 'Sends the result back to whoever asked.',
  'Stops with an error': 'Ends here and reports a problem.',
  'Continues in the background': 'Goes on by itself; nothing waits for it.',
  Shows: 'Changes what you see on the screen.',
  'Asks an outside service': 'Contacts a service outside this project.',
  'Asks AI': 'Sends text to an AI model and uses its answer.',
  Repeats: 'Does the same for every item.',
  'Could not be followed': 'The code decides this while it runs, so it cannot be read from the files.',
};

// ---------------------------------------------------------------------------------------------------------------
// Facts and files
// ---------------------------------------------------------------------------------------------------------------

/** Where a sentence comes from (`Statement.basis`). */
export const BASIS_WORDS: Record<Basis, string> = {
  code: 'Found in the code',
  quote: 'In the author’s words',
  library: 'General knowledge, true for any project',
  ai: 'Written by AI',
};

export const CHECK_GROUPS: { id: CheckItem['group']; label: string }[] = [
  { id: 'fix', label: 'Worth fixing' },
  { id: 'know', label: 'Good to know' },
  { id: 'fine', label: 'Looks fine' },
  { id: 'developer', label: 'For a developer to look at' },
];

export const checkGroupLabel = (id: CheckItem['group']): string => CHECK_GROUPS.find((g) => g.id === id)?.label ?? '';

/** [one, many] */
export const FILE_KIND_NAMES: Record<FileKind, [string, string]> = {
  code: ['code file', 'code files'],
  test: ['test', 'tests'],
  notebook: ['notebook', 'notebooks'],
  starter: ['file that starts the app', 'files that start the app'],
  setup: ['setup file', 'setup files'],
  'settings-template': ['settings example', 'settings examples'],
  lockfile: ['exact list of library versions', 'exact lists of library versions'],
  database: ['database file', 'database files'],
  data: ['data file', 'data files'],
  document: ['document', 'documents'],
  'app-text': ['text the app shows or uses', 'texts the app shows or uses'],
  styling: ['file for looks', 'files for looks'],
  picture: ['picture', 'pictures'],
  housekeeping: ['housekeeping file', 'housekeeping files'],
  generated: ['file made by a tool', 'files made by a tool'],
  'copied-in': ['file copied from elsewhere', 'files copied from elsewhere'],
  other: ['other file', 'other files'],
};
// ---------------------------------------------------------------------------------------------------------------
// Reading a project
// ---------------------------------------------------------------------------------------------------------------

/** What the reader sees while a project is read. Several internal stages can share one line. */
export const READING_STEPS: { label: string; stages: JobStage[] }[] = [
  { label: 'Copying the files', stages: ['queued', 'importing'] },
  { label: 'Sorting them and hiding passwords and keys', stages: ['inventorying'] },
  { label: 'Finding the parts and how they connect', stages: ['mapping'] },
  { label: 'Checking every link', stages: ['enriching', 'finalizing'] },
];
/** Said while a project is read: the longest steps have nothing that can be counted. */
export const LARGE_PROJECTS = 'Large projects take several minutes.';

/** "Reading for 4 minutes so far." while a step has no count; nothing in its first minute or while it waits */
export function readingTimeText(job: Pick<AnalysisJob, 'status' | 'startedAt' | 'progress'>, now = new Date()): string {
  const started = parsed(job.startedAt);
  if (!started || job.status === 'queued' || job.progress?.total) return '';
  const minutes = Math.floor((now.getTime() - started.getTime()) / 60_000);
  return minutes < 1 ? '' : `Reading for ${count(minutes, 'minute')} so far.`;
}

export const STATUS_WORDS: Record<AnalysisStatus, string> = {
  queued: 'Waiting',
  importing: 'Copying files',
  inventorying: 'Sorting files',
  mapping: 'Finding parts',
  enriching: 'Checking links',
  ready: 'Ready',
  partial: 'Ready',
  failed: 'Could not be read',
  canceled: 'Stopped',
  stale: 'Older version',
};
/** completes "Read today at 14:47 from ..." */
export const SOURCE_WORDS: Record<ProjectSource['kind'], string> = {
  github: 'GitHub',
  zip: 'a ZIP file',
  folder: 'a folder you chose',
  'local-path': 'a folder on this computer',
  demo: 'the samples that come with CodeAtlas',
};

// ---------------------------------------------------------------------------------------------------------------
// Counts, money, dates
// ---------------------------------------------------------------------------------------------------------------

/** count(1, 'file') -> "1 file"; count(1200, 'library', 'libraries') -> "1,200 libraries" */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** "a, b and c" */
export function listText(items: string[]): string {
  if (items.length < 2) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function dollars(usd: number): string {
  if (usd > 0 && usd < 0.01) return 'less than $0.01';
  return `$${usd.toFixed(2)}`;
}

const DAY_MS = 86_400_000;

function parsed(iso: string | null | undefined): Date | null {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}
function daysBetween(a: Date, b: Date): number {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((midnight(b) - midnight(a)) / DAY_MS);
}

/** "15 Dec", with the year when it is another one; '' for a missing date */
export function dayText(iso: string | null | undefined, now = new Date()): string {
  const d = parsed(iso);
  if (!d) return '';
  const year = d.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year });
}

/** "today at 14:47", "yesterday at 09:05", "12 Dec at 18:30"; '' for a missing date */
export function whenText(iso: string | null | undefined, now = new Date()): string {
  const d = parsed(iso);
  if (!d) return '';
  const days = daysBetween(d, now);
  const day = days === 0 ? 'today' : days === 1 ? 'yesterday' : dayText(iso, now);
  return `${day} at ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** "just now", "5 minutes ago", "3 hours ago", then the day */
export function agoText(iso: string | null | undefined, now = new Date()): string {
  const d = parsed(iso);
  if (!d) return '';
  const minutes = Math.round((now.getTime() - d.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${count(minutes, 'minute')} ago`;
  if (minutes < 12 * 60) return `${count(Math.round(minutes / 60), 'hour')} ago`;
  return whenText(iso, now);
}
