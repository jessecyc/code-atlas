/**
 * The facts about one entry: who starts it, where it is, what it checks, reads, saves, asks and answers, each with its
 * places. Pure functions over the stored door and its steps.
 *
 * Twin servers: a door holds the effects of both programs. For the version on screen only what its own steps do is
 * shown, with the places of that version.
 */
import { OWN_FOLDER_FILES, type Door, type DoorDetailResponse, type DoorStep, type EffectKind, type FactRef, type StepWord } from '@codeatlas/shared';
import { EFFECT_WORDS } from '../../lib/words';
import { controlName, entryName } from './entries';

export interface FactItem {
  text: string;
  /** an address, table, file or function: shown as code */
  code?: boolean;
  note?: string;
  /** further lines, folded under `summary` */
  more?: { summary: string; lines: string[] };
  refs: FactRef[];
  /** the entry this item is about */
  doorId?: string;
  /** the part of the map this item is about */
  boxId?: string;
}
export interface FactRow {
  label: string;
  items: FactItem[];
}

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const sameRef = (a: FactRef, b: FactRef | null): boolean => a.path === b?.path && a.line === b.line;

// ---------------------------------------------------------------------------------------------------------------
// Two programs that answer the same address
// ---------------------------------------------------------------------------------------------------------------

/** The door that has several versions: an address with two servers, or the address a control asks for. */
export function versionedDoor(door: Door, doors: Door[]): Door | null {
  if (door.answeredBy.length > 1) return door;
  const asked = door.asks.map((a) => doors.find((d) => d.id === a.doorId)).find((d) => d);
  return asked && asked.answeredBy.length > 1 ? asked : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------------------------------------------

const EFFECT_ROWS: { kind: EffectKind; label: string }[] = [
  { kind: 'reads', label: 'Reads' },
  { kind: 'saves', label: 'Saves' },
  { kind: 'deletes', label: 'Deletes' },
  { kind: 'asks-ai', label: 'Asks AI' },
  { kind: 'calls-service', label: 'Contacts' },
  { kind: 'sends-message', label: 'Sends' },
  { kind: 'starts-program', label: 'Starts' },
  { kind: 'browser-storage', label: 'Remembers in the browser' },
  { kind: 'opens-page', label: 'Opens' },
];
const STEP_EFFECT: Partial<Record<StepWord, EffectKind>> = {
  Reads: 'reads',
  Saves: 'saves',
  Deletes: 'deletes',
  'Asks AI': 'asks-ai',
  'Asks an outside service': 'calls-service',
  Shows: 'opens-page',
};
const IN_BROWSER = ' (kept in the browser)';
const DECIDED = / (chosen|decided) while it runs$/;

interface Effect {
  kind: EffectKind;
  target: string | null;
  refs: FactRef[];
  /** the places named in the code when the choice is made while the app runs */
  options: string[];
  /** it happens only under a condition */
  sometimes: boolean;
  /** several controls lead here and only some of them do it every time */
  byControl?: true;
  /** the other of two servers does it, the one on screen does not: how that one is made */
  onlyIn?: string;
}

/** What a step does, in the terms of the stored effects. */
function effectOfStep(step: DoorStep, stored: Door['effects']): Effect | null {
  const kind = STEP_EFFECT[step.word];
  // a line that repeats several things of the list names none of them
  if (!kind || !step.ref || step.again) return null;
  const sometimes = step.when !== null;
  if (step.text.endsWith(IN_BROWSER)) return { kind: 'browser-storage', target: step.text.slice(0, -IN_BROWSER.length), refs: [step.ref], options: [], sometimes };
  const options = step.decidedWhileRunning;
  if (DECIDED.test(step.text)) return { kind, target: null, refs: [step.ref], options, sometimes };
  // "a model on this computer (fastembed)" is stored as "a model on this computer"
  const known = stored.find((e) => e.kind === kind && e.target && step.text.startsWith(e.target))?.target;
  return { kind, target: known ?? step.text, refs: [step.ref], options, sometimes };
}

/** "server/index.js (JavaScript, Express)" is made with JavaScript, Express */
const madeWith = (title: string): string => /\(([^()]+)\)$/.exec(title)?.[1] ?? title;

/**
 * Every effect once, with all its places. With two servers nothing depends on which one is on screen: what only the
 * other one does is listed too, and says so.
 */
export function effectsShown({ door, steps }: Pick<DoorDetailResponse, 'door' | 'steps'>, versioned: Door | null, version: number): Effect[] {
  const fromSteps = steps.flatMap((s) => effectOfStep(s, door.effects) ?? []);
  const isListed = (e: Door['effects'][number]) => fromSteps.some((s) => s.kind === e.kind && s.target === e.target);
  const isShared = (e: Door['effects'][number]) => (e.versions?.length ?? 0) > 1;
  // the stored place of something both servers do may be in the other one; the steps know the place in this one
  const stored = versioned ? door.effects.filter((e) => !isShared(e) || !isListed(e)) : door.effects;
  const onlyIn = (e: Door['effects'][number]) => (versioned && e.versions && !e.versions.includes(version) ? { onlyIn: e.versions.map((v) => madeWith(versioned.answeredBy[v]?.title ?? '')).join(' and ') } : {});
  const all = [...stored.map((e): Effect => ({ kind: e.kind, target: e.target, refs: [e.ref], options: [], sometimes: e.sometimes === true, ...onlyIn(e) })), ...fromSteps];
  const merged = new Map<string, Effect>();
  for (const e of all) {
    const key = `${e.kind} ${e.target ?? ''}`;
    const known = merged.get(key);
    if (known) {
      known.refs.push(...e.refs.filter((r) => !known.refs.some((k) => sameRef(k, r))));
      known.options = [...new Set([...known.options, ...e.options])];
      known.sometimes &&= e.sometimes;
    } else merged.set(key, { ...e, refs: [...e.refs], options: [...e.options] });
  }
  const { length: controls } = door.kind === 'action' && !versioned ? door.usedBy : [];
  return [...merged.values()].map((e) => {
    const same = door.effects.filter((d) => d.kind === e.kind && d.target === e.target);
    // the steps are those of the first control
    return controls > 1 && !e.sometimes && same.length && same.every((d) => d.sometimes) ? { ...e, sometimes: true, byControl: true } : e;
  });
}

function effectRows(effects: Effect[]): FactRow[] {
  return EFFECT_ROWS.flatMap(({ kind, label }): FactRow[] => {
    const found = effects.filter((e) => e.kind === kind);
    // what is named comes before what is only known to happen, and what happens every time before the rest
    const inOrder = [...found].sort((a, b) => Number(!a.target) - Number(!b.target) || Number(a.sometimes) - Number(b.sometimes));
    const items = inOrder.map((e) => effectItem(e, label));
    return items.length ? [{ label, items }] : [];
  });
}

const NAMES_A_PLACE: ReadonlySet<EffectKind> = new Set(['reads', 'saves', 'deletes', 'starts-program', 'browser-storage', 'opens-page']);

/** beside an effect that happens only under a condition; the steps say which */
export const SOMETIMES_NOTE = 'Only under a condition, shown in the steps';
const BY_CONTROL_NOTE = 'It depends on which of these controls is used';

function effectItem({ kind, target, refs, options, sometimes, byControl, onlyIn }: Effect, label: string): FactItem {
  const text = byControl ? BY_CONTROL_NOTE : [onlyIn ? `Only in the version made with ${onlyIn}` : '', sometimes ? (onlyIn ? 'and only under a condition' : SOMETIMES_NOTE) : ''].filter(Boolean).join(', ');
  const note = text ? { note: text } : {};
  // "a model on this computer" and "files in its own folder" are our own wording, every other target a name
  const ours = target?.startsWith('a ') || target === OWN_FOLDER_FILES;
  const more = options.length && options.join(' or ') !== target ? { more: { summary: 'Places named in the code', lines: options } } : {};
  if (target) return { text: ours ? capitalized(target) : target, code: !ours && NAMES_A_PLACE.has(kind), refs, ...note, ...more };
  const { undecided } = EFFECT_WORDS[kind];
  // "Reads from a place that is ..." stands beside the label "Reads"
  const rest = undecided.startsWith(`${label} `) ? undecided.slice(label.length + 1) : undecided;
  return { text: capitalized(rest), refs, ...note, ...more };
}

// ---------------------------------------------------------------------------------------------------------------
// Checks and answers
// ---------------------------------------------------------------------------------------------------------------

const REFUSALS = ' It can refuse: ';

/** "The check Guards runs before every request to this server. It can refuse: 403 ...; 415 ..." */
function guardItem({ text, ref }: Door['guards'][number]): FactItem {
  const [what, refusals] = text.split(REFUSALS);
  const lines = refusals ? refusals.replace(/\.$/, '').split(/; (?=\d{3}\b)/) : [];
  return { text: what, more: lines.length ? { summary: lines.length === 1 ? 'It can refuse with 1 answer' : `It can refuse with ${lines.length} answers`, lines } : undefined, refs: [ref] };
}

const IF_FAILED = 'If something here fails: ';

/** "200 OK", `404 Not Found: "no such note"`: what comes back, from the steps of the version on screen */
export function answersShown({ door, steps }: Pick<DoorDetailResponse, 'door' | 'steps'>, hasVersions: boolean): FactItem[] {
  if (door.kind !== 'address') return [];
  const found: { text: string; ref: FactRef | null }[] = [
    ...steps.filter((s) => s.word === 'Answers' || s.word === 'Stops with an error').map((s) => ({ text: s.text, ref: s.ref })),
    ...steps.flatMap((s) => s.canGoWrong.map((w) => ({ text: w.text.replace(IF_FAILED, ''), ref: w.ref }))).filter((w) => /^\d{3}\b/.test(w.text)),
  ];
  if (!hasVersions) {
    for (const a of door.answers) {
      if (found.some((f) => sameRef(a.ref, f.ref))) continue;
      found.push({ text: [a.status, a.message ? `"${a.message}"` : null].filter(Boolean).join(': ') || 'A status decided while it runs', ref: a.ref });
    }
  }
  const items = new Map<string, FactItem>();
  for (const { text, ref } of found) {
    const item = items.get(text) ?? { text: answerText(text), refs: [] };
    if (ref && !item.refs.some((r) => sameRef(r, ref))) item.refs.push(ref);
    items.set(text, item);
  }
  // what works before what does not
  const isError = (i: FactItem) => /^[45]\d\d\b/.test(i.text);
  return [...items.values()].sort((a, b) => Number(isError(a)) - Number(isError(b)));
}

/** "what session_end() returns" -> "What session_end() returns"; messages from the project in quotation marks */
function answerText(text: string): string {
  const [, before, message] = /^(.*?)"([\s\S]*)"$/.exec(text) ?? [];
  return capitalized(message === undefined ? text : `${before}“${message}”`);
}

// ---------------------------------------------------------------------------------------------------------------
// Everything, in the order it is read
// ---------------------------------------------------------------------------------------------------------------

/** The entry a control belongs to, when the list has one. */
function doorOfControl(control: Door['usedBy'][number], doors: Door[]): string | undefined {
  return doors.find((d) => d.kind === 'action' && d.usedBy.some((u) => u.label === control.label && sameRef(u.ref, control.ref)))?.id;
}

/** a text that stands on several controls is said once, with the place of each */
function eachOnce(items: FactItem[]): FactItem[] {
  const found = new Map<string, FactItem>();
  for (const item of items) {
    const known = found.get(item.text);
    if (known) known.refs.push(...item.refs.filter((r) => !known.refs.some((k) => sameRef(k, r))));
    else found.set(item.text, { ...item, refs: [...item.refs] });
  }
  return [...found.values()];
}

function startedBy(door: Door, doors: Door[]): FactRow[] {
  const containers = (door.containers ?? []).map((c): FactItem => ({ text: `The container ${c.service}, with Docker`, note: c.once ? 'By itself, once, when it creates its database' : 'By itself, when it starts', refs: [c.at] }));
  if (containers.length) return [{ label: 'Started by', items: containers }, ...startedBy({ ...door, containers: [] }, doors)];
  if (!door.usedBy.length) return [];
  switch (door.kind) {
    case 'command':
      return [{ label: 'Also started with', items: door.usedBy.map((u) => ({ text: u.label, code: true, refs: [u.ref] })) }];
    case 'action':
      return [{ label: 'Started by', items: eachOnce(door.usedBy.map((u) => ({ text: controlName(u), refs: [u.ref] }))) }];
    default:
      return [{ label: 'Started by', items: eachOnce(door.usedBy.map((u) => ({ text: controlName(u), refs: [u.ref], doorId: doorOfControl(u, doors) }))) }];
  }
}

/** Where the code of it begins. For a control that is already said by "Started by". */
function whereItIs(door: Door, version: number): FactRow[] {
  const place = door.answeredBy[version] ?? door.answeredBy[0];
  switch (door.kind) {
    case 'action':
      return [];
    case 'address':
      return place ? [{ label: 'Answered by', items: [{ text: place.title, refs: [place.ref], boxId: place.boxId ?? undefined }] }] : [];
    default: {
      const written = door.labelRef ?? place?.ref;
      const isWholeFile = door.literal === written?.path;
      const items: FactItem[] = written ? [{ text: isWholeFile ? 'The whole file' : door.literal, code: !isWholeFile, refs: [written] }] : [];
      if (place && written && !sameRef(place.ref, written)) items.push({ text: place.title, note: 'The code that runs', refs: [place.ref] });
      return items.length ? [{ label: 'Written in', items }] : [];
    }
  }
}

function asks(door: Door, doors: Door[], steps: DoorStep[]): FactRow[] {
  const items = door.asks.map(({ doorId, literal }): FactItem => {
    const asked = doors.find((d) => d.id === doorId);
    const name = asked && entryName(asked);
    const ref = steps.find((s) => s.word === 'Asks' && s.text === literal)?.ref;
    return { text: literal, code: true, note: name && !name.literal ? name.text : undefined, refs: ref ? [ref] : [], doorId: asked?.id };
  });
  return items.length ? [{ label: 'Asks the server', items }] : [];
}

/** Gaps of the version on screen: a gap in the other server is said there. */
function notFollowed(door: Door, versioned: Door | null, version: number): FactRow[] {
  const folder = (path: string) => path.split('/')[0];
  const others = versioned?.answeredBy.filter((_, i) => i !== version).map((a) => folder(a.ref.path)) ?? [];
  const items = door.notFollowed.filter((n) => !others.includes(folder(n.ref.path))).map((n) => ({ text: n.text, refs: [n.ref] }));
  return items.length ? [{ label: 'Could not be followed', items }] : [];
}

export function doorFacts(detail: DoorDetailResponse, doors: Door[], version: number): FactRow[] {
  const { door, steps } = detail;
  const versioned = versionedDoor(door, doors);
  const hasVersions = versioned !== null;
  const answers = answersShown(detail, hasVersions);
  return [
    ...startedBy(door, doors),
    ...whereItIs(door, version),
    ...(door.guards.length ? [{ label: 'Checks first', items: door.guards.map(guardItem) }] : []),
    ...asks(door, doors, steps),
    ...effectRows(effectsShown(detail, versioned, version)),
    ...(answers.length ? [{ label: 'Answers', items: answers }] : []),
    ...notFollowed(door, versioned, version),
  ];
}
