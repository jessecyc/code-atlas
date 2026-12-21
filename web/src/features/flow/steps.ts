/**
 * The steps of one entry, arranged for the list and for the picture. Pure functions over the stored steps: the same
 * steps, in the same order and with the same numbers, in both.
 */
import { isInWords } from './conditions';
import { MAP_COLUMNS, OWN_FOLDER_FILES, type DoorStep, type FlowStep, type GraphPlace, type MapColumn, type StartMap } from '@codeatlas/shared';

export interface NumberedStep {
  step: DoorStep;
  /** position in the whole list, from 1 */
  n: number;
  condition: Condition | null;
  /** the first step of one of several ways: what has to be true for that way */
  way: Condition | null;
}

// ---------------------------------------------------------------------------------------------------------------
// "Only when"
// ---------------------------------------------------------------------------------------------------------------

export interface Condition {
  lead: string;
  /** the condition as written in the code; null when `lead` says it all */
  code: string | null;
}

export const SAME_CONDITION = 'Only then, too';
const LEFT_OUT = '… and ';

/** what a step needs, apart from what is said at the step it belongs to */
const needOf = (step: DoorStep): string | null => (step.level ? (step.whenInside ?? null) : step.when);

/** A condition is written out once; the steps behind it that depend on the same one refer to it. */
export function conditionOf(step: DoorStep, before: DoorStep | undefined): Condition | null {
  const when = needOf(step);
  if (!when) return null;
  const known = before && needOf(before);
  if (known === when) return { lead: SAME_CONDITION, code: null };
  // a choice gets brackets as soon as something else has to be true as well
  const start = [`${known} and `, `(${known}) and `].find((s) => known && when.startsWith(s));
  if (start) {
    const further = when.slice(start.length);
    // the stored text keeps the outermost and the innermost condition: "a and … and b"
    return further.startsWith(LEFT_OUT) ? { lead: 'Only then, and after more checks, when', code: further.slice(LEFT_OUT.length) } : { lead: 'Only then, and when', code: further };
  }
  return isInWords(when) ? { lead: `Only when ${when}`, code: null } : { lead: 'Only when', code: when };
}

export function numbered(steps: DoorStep[]): NumberedStep[] {
  /** the last step of each level: what is inside a step is no neighbour of the step behind it */
  const last: DoorStep[] = [];
  return steps.map((step, i) => {
    const level = step.level ?? 0;
    const before = last[level];
    last.length = level;
    last[level] = step;
    const isSameWay = before !== undefined && before.way?.number === step.way?.number;
    const way = step.way && !isSameWay ? { lead: step.way.number === 1 ? 'When' : 'Or when', code: step.way.when } : null;
    return { step, n: i + 1, condition: conditionOf(step, isSameWay ? before : undefined), way };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Steps of a graph: what can follow
// ---------------------------------------------------------------------------------------------------------------

export interface Following {
  lead: string;
  /** names as they stand in the code */
  names: string[];
  /** ends the sentence in our words */
  tail?: string;
}

/**
 * "Then one of: plan, compose", "Goes back to execute". Nothing when the only step that can follow is the next one of
 * the list, `next`.
 */
export function followingOf(graph: GraphPlace, next: string | null): Following[] {
  const names = graph.next.flatMap((x) => x.name ?? []);
  const back = graph.next.flatMap((x) => (x.back && x.name ? [x.name] : []));
  const ends = graph.next.some((x) => x.name === null);
  const out: Following[] = [];
  if (graph.open) out.push({ lead: 'What follows could not be followed:', names: graph.pickedBy ? [graph.pickedBy] : [], tail: graph.pickedBy ? 'picks it while it runs' : 'the step picks it while it runs' });
  if (graph.pickedBy && graph.next.length > 1) out.push({ lead: 'Then one of:', names, ...(ends ? { tail: 'or it ends' } : {}) });
  else if (names.length > 1) out.push({ lead: 'Then all of:', names });
  else if (names.length === 1 && !back.length && names[0] !== next) out.push({ lead: 'Then', names });
  else if (ends && next !== null && !graph.open) out.push({ lead: 'Then the graph ends', names: [] });
  if (back.length) out.push({ lead: 'Goes back to', names: back });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Steps inside other steps
// ---------------------------------------------------------------------------------------------------------------

export interface StepNode extends NumberedStep {
  inside: StepNode[];
}

/** The list with every step below the one it belongs to. */
export function treeOf(steps: NumberedStep[]): StepNode[] {
  const top: StepNode[] = [];
  const open: StepNode[] = [];
  for (const s of steps) {
    const node: StepNode = { ...s, inside: [] };
    // a parent can be missing when the server left it out: then the step belongs to the one above that
    open.length = Math.min(open.length, s.step.level ?? 0);
    (open.at(-1)?.inside ?? top).push(node);
    open.push(node);
  }
  return top;
}

/** a step and everything inside it, in order */
export const withInside = (nodes: StepNode[]): NumberedStep[] => nodes.flatMap((n) => [n, ...withInside(n.inside)]);

/** Steps that stand by themselves in a long list: nodes of a graph, picks, and everything with steps inside. */
export const isMainStep = ({ step, inside }: StepNode): boolean => inside.length > 0 || step.graph !== undefined || step.ways !== undefined;

/** the steps right below a pick, one list for each way */
export function waysOf(nodes: StepNode[]): StepNode[][] {
  const ways: StepNode[][] = [];
  for (const node of nodes) {
    if (node.way || !ways.length) ways.push([node]);
    else ways.at(-1)!.push(node);
  }
  return ways;
}

// ---------------------------------------------------------------------------------------------------------------
// The text of a step
// ---------------------------------------------------------------------------------------------------------------

const IN_CODE: ReadonlySet<DoorStep['word']> = new Set(['Runs', 'Checks', 'Asks', 'Prepares', 'Reads', 'Saves', 'Deletes', 'Repeats', 'Shows', 'Could not be followed']);
const OUR_WORDS = new RegExp(` while it runs$|^the server in |, listed further up$|\\(kept in the browser\\)$|^what .+ returns?$|^the person |^${OWN_FOLDER_FILES}$`);

/** Copied from the code (function, table, file, condition), so it is shown as code. */
export function isCodeText({ word, text }: DoorStep): boolean {
  if (word === 'Starts here') return !text.startsWith('“');
  return IN_CODE.has(word) && !OUR_WORDS.test(text);
}

// ---------------------------------------------------------------------------------------------------------------
// The list: consecutive steps of one file belong together
// ---------------------------------------------------------------------------------------------------------------

export interface PlaceGroup<S extends NumberedStep = NumberedStep> {
  key: string;
  file: string;
  /** only the folder the file is in: "storage/"; the whole path stands beside the code */
  folder: string;
  steps: S[];
}

/** Longer lists show one line per group, except for the group of the current step. */
export const LONG_LIST = 24;

function splitPath(path: string): { file: string; folder: string } {
  const parts = path.split('/');
  const file = parts.pop() ?? path;
  const folder = parts.pop();
  return { file, folder: folder ? `${folder}/` : '' };
}

/** `apart`: two steps that never share a group although their file is the same */
export function byPlace<S extends NumberedStep>(steps: S[], apart: (a: S, b: S) => boolean = () => false): PlaceGroup<S>[] {
  const groups: (PlaceGroup<S> & { place: string })[] = [];
  for (const s of steps) {
    const last = groups.at(-1);
    if (last && last.place === s.step.place && !apart(last.steps[0], s)) last.steps.push(s);
    else groups.push({ key: s.step.id, place: s.step.place, ...splitPath(s.step.place), steps: [s] });
  }
  return groups;
}

/** what is worth naming when a group is folded, most telling first */
const TELLING: DoorStep['word'][] = ['Asks AI', 'Deletes', 'Saves', 'Asks an outside service', 'Asks', 'Answers', 'Stops with an error', 'Reads', 'Checks', 'Runs'];

/** "Asks GitHub", "Stops with an error whose text ...": the word and the text read as one, without a word twice */
function phrase({ word, text }: DoorStep): string {
  switch (word) {
    case 'Asks an outside service':
    case 'Asks AI':
      return `Asks ${text}`;
    case 'Stops with an error':
      return /^an error\b/.test(text) ? `Stops with ${text}` : /^the program stops\b/.test(text) ? `Stops: ${text}` : `Stops with an error: ${text}`;
    case 'Answers':
      // "200 OK" is how programs say that it worked
      return /^2\d\d\b[^:]*$/.test(text) ? 'Sends the answer' : /^what /.test(text) ? `Sends back ${text}` : `Answers ${text}`;
    case 'Could not be followed':
    case 'Continues in the background':
      return `${word}: ${text}`;
    default:
      return `${word} ${text}`;
  }
}

const VERBS = /^(Asks|Reads|Saves|Deletes|Runs|Shows|Checks|Sends|Answers|Stops)\b/;
const BASE_FORM: Record<string, string> = { Asks: 'ask', Reads: 'read', Saves: 'save', Deletes: 'delete', Runs: 'run', Shows: 'show', Checks: 'check', Sends: 'send', Answers: 'answer', Stops: 'stop' };
/** "Can ask Claude (Anthropic)": the condition itself stands at the step, which is folded away */
const onlySometimes = (text: string): string => text.replace(VERBS, (verb) => `Can ${BASE_FORM[verb]}`);

/** "Saves companies, can read companies": the folded line of a group, at most two things */
export function groupSummary({ steps }: Pick<PlaceGroup, 'steps'>): string {
  const rank = (s: NumberedStep) => (TELLING.indexOf(s.step.word) + TELLING.length + 1) % (TELLING.length + 1);
  // that the code goes on somewhere else is worth a word only when nothing else happens here
  const telling = steps.filter(({ step }) => step.word !== 'Runs');
  const listed = (telling.length ? telling : [...steps]).sort((a, b) => rank(a) - rank(b) || a.n - b.n).map(({ step }) => ({ text: phrase(step), always: needOf(step) === null }));
  const always = new Set(listed.filter((x) => x.always).map((x) => x.text));
  const [first, second] = [...new Set(listed.map((x) => x.text))].map((text) => (always.has(text) ? text : onlySometimes(text)));
  return second ? `${first}, ${second.charAt(0).toLowerCase()}${second.slice(1)}` : first;
}

// ---------------------------------------------------------------------------------------------------------------
// The picture: the columns of the map, and one card for every stay in a column
// ---------------------------------------------------------------------------------------------------------------

export interface PictureCard {
  key: string;
  column: MapColumn;
  /** files the steps of this card are in */
  files: string[];
  steps: NumberedStep[];
}
export interface Picture {
  columns: { id: MapColumn; label: string }[];
  cards: PictureCard[];
}

/** Longest folder of a box that contains the file; null for files outside every box. */
function columnOfPath(path: string, map: StartMap | null): MapColumn | null {
  let best: { column: MapColumn; length: number } | null = null;
  for (const box of map?.boxes ?? []) {
    for (const id of box.nodeIds) {
      const folder = /^unit:([^#]+)$/.exec(id)?.[1];
      const isInside = id === `file:${path}` || (folder !== undefined && (folder === '.' || path.startsWith(`${folder}/`)));
      const length = folder === '.' ? 0 : id.length;
      if (isInside && (!best || length > best.length)) best = { column: box.column, length };
    }
  }
  return best?.column ?? null;
}

function columnOfStep(step: DoorStep, map: StartMap | null, before: MapColumn | undefined): MapColumn {
  switch (step.word) {
    case 'Reads':
    case 'Saves':
    case 'Deletes':
      return 'store';
    case 'Asks an outside service':
      return 'outside';
    case 'Asks AI':
      // a model on this computer is not an outside service
      return step.text.startsWith('a model on this computer') ? 'work' : 'outside';
    default:
      return columnOfPath(step.place, map) ?? (before === 'see' ? 'see' : 'work');
  }
}

export function pictureOf(steps: NumberedStep[], map: StartMap | null): Picture {
  const cards: PictureCard[] = [];
  let codeColumn: MapColumn | undefined;
  for (const s of steps) {
    const column = columnOfStep(s.step, map, codeColumn);
    if (column === 'see' || column === 'work') codeColumn = column;
    const file = splitPath(s.step.place).file;
    const last = cards.at(-1);
    if (last?.column === column) {
      last.steps.push(s);
      if (!last.files.includes(file)) last.files.push(file);
    } else cards.push({ key: s.step.id, column, files: [file], steps: [s] });
  }
  const used = new Set(cards.map((c) => c.column));
  return { columns: MAP_COLUMNS.filter((c) => used.has(c.id)), cards };
}

// ---------------------------------------------------------------------------------------------------------------
// Links of earlier versions
// ---------------------------------------------------------------------------------------------------------------

type Placed = Pick<FlowStep, 'evidence'>;

/** The listed step at the line an old link points to. Old steps name the line of the call first, then the function. */
export function stepAtLineOf(old: Placed | undefined, steps: DoorStep[]): DoorStep | null {
  const refs = old?.evidence.refs ?? [];
  const at = (path: string, line: number | undefined) => steps.find((s) => s.ref?.path === path && s.ref.line === line);
  for (const ref of [...refs].reverse()) {
    const step = at(ref.path, ref.startLine);
    if (step) return step;
  }
  return null;
}
