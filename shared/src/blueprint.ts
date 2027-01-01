/**
 * The blueprint: how a project is built. Which files there are, what each one does, which file uses which, how a feature
 * runs through them and where the data lives. It is made for people who had an AI write their code: they know what the
 * app should do, and want to see how it was put together.
 *
 * Every link, function and place comes from the code. A file's job is quoted from the comment at its top; without one it
 * is put together from what was found in the file.
 */
import type { FactRef } from './insight.js';

export type BlueprintLayer = 'screens' | 'browser' | 'entrance' | 'logic' | 'services' | 'data' | 'helpers' | 'start';

/** From what people touch down to what is stored: the order in which a request usually travels. */
export const BLUEPRINT_LAYERS: { id: BlueprintLayer; label: string; means: string }[] = [
  { id: 'screens', label: 'Screens', means: 'What people see and press.' },
  { id: 'browser', label: 'Behind the screens', means: 'Code the screens are built with. It runs in the browser too.' },
  { id: 'entrance', label: 'Ways in', means: 'Requests and commands arrive here first and are passed on.' },
  { id: 'logic', label: 'Logic', means: 'Decides what happens.' },
  { id: 'services', label: 'AI and outside services', means: 'Prepares questions for other services and asks them.' },
  { id: 'data', label: 'Data', means: 'Loads and saves what the app remembers.' },
  { id: 'helpers', label: 'Shared helpers', means: 'Small tools that files of several layers use.' },
  { id: 'start', label: 'Starting the app', means: 'Runs before the app and gets it going.' },
];

export interface FileJob {
  text: string;
  /** author: the comment at the top of the file; code: put together from what was found in it */
  from: 'author' | 'code';
  ref: FactRef;
}

export interface BlueprintFile {
  path: string;
  name: string;
  /** "server/prompts/", '' for the top folder */
  folder: string;
  layer: BlueprintLayer;
  /** why it is in this layer: "It answers 32 addresses." */
  because: string;
  job: FileJob | null;
  lines: number;
  functions: number;
  /** the functions other files use most, most used first */
  main: string[];
  /** which of two versions of the same server it belongs to */
  version?: number;
  /** the file that does the same job in the other version */
  twin?: string;
}

export interface FileLink {
  from: string;
  to: string;
  /** uses: calls functions or loads the file; asks: sends it a request over the network */
  kind: 'uses' | 'asks';
  /** the functions that are called, or the addresses that are asked */
  names: string[];
}

/** display: a control that was followed to its end and only changes what is on the screen */
export type FeatureKind = 'screen' | 'display' | 'request' | 'load' | 'command' | 'automatic';
export interface Feature {
  id: string;
  title: string;
  /** what the author says it does, when the title is a command */
  about: string | null;
  kind: FeatureKind;
  /** what sets it off: texts on the controls, or the command */
  triggers: { label: string; ref: FactRef }[];
  /** files it runs through, in the order in which they are reached first; one list for each version of the server */
  files: string[][];
  /** "Saves data/sessions/*.json", "Asks Claude (Anthropic)" */
  effects: { kind: 'saves' | 'deletes' | 'reads' | 'asks-ai' | 'contacts'; what: string }[];
  /** where the way ends although the code goes on: "What x() runs is decided while the program runs." */
  open: { text: string; ref: FactRef }[];
}

export interface StoreUse {
  path: string;
  /** the function that does it */
  fn: string | null;
  ref: FactRef;
}
export interface BlueprintStore {
  id: string;
  name: string;
  kind: 'table' | 'files' | 'browser';
  fields: { name: string; type: string | null; key: 'primary' | 'foreign' | null }[];
  ref: FactRef | null;
  writers: StoreUse[];
  readers: StoreUse[];
  features: string[];
}

/** GET /api/projects/:id/revisions/:rev/blueprint */
export interface BlueprintResponse {
  revisionId: string;
  state: 'ready' | 'needs-update';
  files: BlueprintFile[];
  links: FileLink[];
  features: Feature[];
  stores: BlueprintStore[];
  /** tables that point to each other: a field of one names a row of the other */
  relations: { from: string; to: string; label: string }[];
  /** outside services and the files that contact them */
  services: { name: string; ai: boolean; usedBy: StoreUse[] }[];
  /** two versions of the same server: the titles to choose from */
  versions: { title: string; folder: string }[];
  /** every other file of the project, by what it is, each group with the reason why it is not in the drawing */
  others: { title: string; why: string; files: string[] }[];
}

export interface FunctionUse {
  path: string;
  /** null: called while the file is loaded, outside of any function */
  name: string | null;
  line: number;
}
export interface FileFunction {
  name: string;
  line: number;
  endLine: number;
  /** the comment that stands with it */
  doc: string | null;
  /** functions in other files that call it */
  calledFrom: FunctionUse[];
  /** functions in this file that call it */
  calledHere: string[];
  /** functions of other files it calls */
  calls: FunctionUse[];
  callsHere: string[];
  /** what it does with data and services: "saves data/sessions/*.json" */
  does: string[];
}
/** GET .../blueprint/file?path= */
export interface BlueprintFileResponse {
  file: BlueprintFile;
  functions: FileFunction[];
  usedBy: FileLink[];
  uses: FileLink[];
  /** files that depend on it through others, without the direct ones */
  indirect: string[];
  features: string[];
}

export interface JourneyStop {
  path: string;
  layer: BlueprintLayer;
  /** functions that run here, in order */
  runs: { name: string; line: number; doc: string | null; /** only under this condition */ when: string | null }[];
  /** what happens here besides: "Saves data/sessions/*.json" */
  does: { kind: 'saves' | 'deletes' | 'reads' | 'asks-ai' | 'contacts' | 'answers' | 'checks' | 'other'; text: string; when: string | null; ref: FactRef | null }[];
  /** how it was reached: the function that is called or the address that is asked */
  via: string | null;
}
/** GET .../blueprint/feature?id=&version= */
export interface FeatureResponse {
  feature: Feature;
  version: number;
  stops: JourneyStop[];
  /** visits to shared helpers and settings that are left out of the drawing */
  helpers: string[];
}
