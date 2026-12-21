/** GET .../doors and .../doors/:doorId: what the project can do, and one of these things step by step. */
import { count, type AnalysisBundle, type Door, type DoorDetailResponse, type DoorEffect, type DoorsResponse, type DoorStep, type ProjectFacts } from '@codeatlas/shared';
import { KnownPlaces } from '../analysis/doors/places.js';
import { allOf } from '../analysis/flows/conditions.js';
import type { RevisionScope } from '../routes/helpers.js';

type HiddenReason = NonNullable<Door['hidden']>;

const HIDDEN_ORDER: HiddenReason[] = ['screen-only', 'unlabelled', 'listener', 'timer', 'fallback', 'static-file', 'tooling'];

export function doorsResponse(scope: RevisionScope): DoorsResponse {
  const { insight } = scope.entry.bundle;
  const doors = (insight?.doors ?? []).map((d) => withContainers(d, insight?.facts));
  return { revisionId: scope.revision.id, state: insight ? 'ready' : 'needs-update', doors, hiddenGroups: hiddenGroupsOf(doors), twins: insight?.twins ?? [] };
}

/** A script that a container of the Docker setup runs by itself is not "started by hand", unless there are other ways to it. */
function withContainers(door: Door, facts: ProjectFacts | null | undefined): Door {
  const by = door.kind === 'command' ? (facts?.before?.scriptsInDocker ?? []).filter((s) => door.answeredBy.some((a) => a.ref.path === s.path)) : [];
  if (!by.length) return door;
  const containers = by.map(({ service, once, at }) => ({ service, once, at }));
  const text = containers.map((c) => `With Docker, the container ${c.service} runs it by itself${c.once ? ', once, when it creates its database' : ' when it starts'}.`).join(' ');
  const isAllThereIs = !door.effects.length && !door.notFollowed.length && !door.usedBy.length;
  return { ...door, containers, rankReason: isAllThereIs ? text : `${door.rankReason} ${text}` };
}

function hiddenGroupsOf(doors: Door[]): DoorsResponse['hiddenGroups'] {
  return HIDDEN_ORDER.flatMap((reason) => {
    const group = doors.filter((d) => d.hidden === reason);
    return group.length ? [{ reason, text: hiddenText(reason, group), count: group.length }] : [];
  });
}

/** one plain sentence per group; it only says what was found for every entry of the group */
function hiddenText(reason: HiddenReason, group: Door[]): string {
  const n = group.length;
  const is = n === 1 ? 'is' : 'are';
  switch (reason) {
    case 'screen-only': {
      const open = group.filter((d) => d.notFollowed.length > 0).length;
      const only = `${count(n, 'control')} only ${n === 1 ? 'changes' : 'change'} what is on screen.`;
      return open ? `${only} In ${open} of them, one step could not be followed.` : only;
    }
    case 'unlabelled':
      return `${count(n, 'control')} ${n === 1 ? 'has' : 'have'} no text in the code, so ${n === 1 ? 'it' : 'they'} cannot be named here.`;
    case 'listener':
      return `${count(n, 'reaction')} to things like moving the mouse, pressing a key or opening a page.`;
    case 'timer':
      return `${count(n, 'timer')} ${n === 1 ? 'refreshes' : 'refresh'} something while a page or program is open.`;
    case 'fallback':
      return `${count(n, 'address', 'addresses')} ${n === 1 ? 'answers' : 'answer'} everything that no other address answers.`;
    case 'static-file':
      return `${count(n, 'address', 'addresses')} only ${n === 1 ? 'hands' : 'hand'} out files.`;
    case 'tooling':
      return `${count(n, 'entry', 'entries')} ${is} part of tests, tools and helper programs, not of the app itself.`;
  }
}

/** steps that are an effect of their own */
const EFFECT_STEP: Partial<Record<DoorStep['word'], DoorEffect['kind']>> = { Reads: 'reads', Saves: 'saves', Deletes: 'deletes', 'Asks AI': 'asks-ai', 'Asks an outside service': 'calls-service' };

export function doorDetailResponse(scope: RevisionScope, doorId: string, version: number): DoorDetailResponse | null {
  const { bundle } = scope.entry;
  const found = bundle.insight?.doors.find((d) => d.id === doorId);
  if (!found) return null;
  const door = withContainers(found, bundle.insight?.facts);
  const places = new KnownPlaces(bundle.insight?.facts);
  const shown = Math.min(version, Math.max(0, door.answeredBy.length - 1));
  const { steps: all, helperSteps } = stepsOf(bundle, door, version);
  const steps = all.filter((s) => !door.leftOut?.some((e) => EFFECT_STEP[s.word] === e.kind && e.target !== null && (s.text === e.target || (e.kind === 'asks-ai' && s.text.startsWith(e.target)))));
  // twin servers have checks of their own: those of the version that is shown
  const folder = (path: string) => path.split('/')[0];
  const at = door.answeredBy[shown]?.ref.path;
  const guards = door.answeredBy.length > 1 && at ? door.guards.filter((g) => folder(g.ref.path) === folder(at)) : door.guards;
  const isOther = namesOtherNotebook(bundle.insight?.doors ?? [], door);
  const placed = steps.map((s, i): DoorStep => {
    const own = { ...s, id: `step-${i + 1}` };
    const step = places.step(own);
    if (isOther(step.text)) return own;
    // one of the places belongs to another notebook, so nobody can say which of the rest are this one's: the pattern is enough
    return step.decidedWhileRunning.some(isOther) ? { ...step, decidedWhileRunning: s.decidedWhileRunning } : step;
  });
  return { door: { ...door, guards }, version: shown, steps: placed, helperSteps };
}

const wordsOfName = (path: string): string[] => (path.split('/').pop() ?? '').replace(/\.\w+$/, '').split(/[^A-Za-z0-9]+/);

/**
 * Notebooks often share one helper that saves results: `outputs/ModelA/...` is a place of the notebook for model A,
 * although the line that writes it runs for model B as well.
 */
function namesOtherNotebook(doors: Door[], door: Door): (place: string) => boolean {
  if (door.kind !== 'notebook') return () => false;
  const own = new Set(wordsOfName(door.literal));
  const other = new Set(doors.flatMap((d) => (d.kind === 'notebook' && d.id !== door.id ? wordsOfName(d.literal) : [])).filter((w) => w.length > 2 && !own.has(w)));
  return (place) => place.split(/[^A-Za-z0-9]+/).some((w) => other.has(w));
}

interface Steps {
  steps: DoorStep[];
  helperSteps: number;
}

function outlineOf(bundle: AnalysisBundle, flowId: string | null | undefined): Steps | null {
  return (flowId && bundle.flows.find((f) => f.id === flowId)?.outline) || null;
}

/**
 * The steps of a door, in order. A control is followed into the server: the steps of the address it asks for stand
 * right behind the request, in the version that was asked for.
 */
/** the steps of a door, the server's included; `version`: which of two servers answers */
export function stepsOf(bundle: AnalysisBundle, door: Door, version: number): Steps {
  const own = outlineOf(bundle, (door.answeredBy[version] ?? door.answeredBy[0])?.flowId);
  if (!own) return { steps: [startOf(door), ...programsOf(door)], helperSteps: 0 };
  const [start, ...rest] = own.steps;
  const first: DoorStep = { ...start, text: door.kind === 'action' ? door.label : door.literal, ...(door.writtenAt ? { ref: door.writtenAt, place: door.writtenAt.path } : {}) };
  const asked = door.kind === 'action' ? door.asks.find((a) => a.doorId !== null) : undefined;
  const server = bundle.insight?.doors.find((d) => d.id === asked?.doorId);
  const answered = server && outlineOf(bundle, (server.answeredBy[version] ?? server.answeredBy[0])?.flowId);
  const asking = rest.flatMap((s, i) => (s.word === 'Asks' && server?.answeredBy.length && sameRequest(s.text, server) ? [i] : []));
  // asked in two places under different conditions: which steps of the server follow which request is not known here
  const at = asking.every((i) => rest[i].when === rest[asking[0]].when) ? (asking[0] ?? -1) : -1;
  if (!answered || at < 0) return { steps: [first, ...rest], helperSteps: own.helperSteps };
  const when = rest[at].when;
  const inside = answered.steps.slice(1).map((s) => ({ ...s, when: allOf([when, s.when].flatMap((c) => c ?? [])) || null }));
  return { steps: [first, ...rest.slice(0, at + 1), ...inside, ...rest.slice(at + 1)], helperSteps: own.helperSteps + answered.helperSteps };
}

const spelling = (address: string): string => address.replace(/\{[^}]+\}|:[A-Za-z_]\w*|<[^>]+>/g, '{}');
const sameRequest = (text: string, door: Door): boolean => spelling(text) === spelling(door.literal);

/** `npm run dev` only starts another command: that command is all there is to tell */
function programsOf(door: Door): DoorStep[] {
  return door.effects.flatMap((e): DoorStep[] =>
    e.kind === 'starts-program' && e.target ? [{ id: '', word: 'Runs', text: e.target, ref: e.ref, place: e.ref.path, when: null, canGoWrong: [], decidedWhileRunning: [] }] : [],
  );
}

/** nothing beyond the control itself is known to happen; a command starts where it is written */
function startOf(door: Door): DoorStep {
  const ref = door.writtenAt ?? door.answeredBy[0]?.ref ?? door.labelRef;
  return { id: 'step-1', word: 'Starts here', text: door.kind === 'action' ? door.label : door.literal, ref, place: ref?.path ?? '', when: null, canGoWrong: [], decidedWhileRunning: [] };
}
