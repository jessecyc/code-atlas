/**
 * The order of the doors and the reason for it. Questions, in this order: can a person start it, does it change or
 * cost something, does it read something, how many controls lead to it. In a project of notebooks the notebooks come
 * before the scripts beside them. The answers are the text that is shown.
 */
import { count, OWN_FOLDER_FILES, type Door, type DoorEffect, type DoorKind, type EffectKind } from '@codeatlas/shared';
import { effectSentence } from '../flows/effects.js';

export interface UnrankedDoor extends Omit<Door, 'rank' | 'rankReason'> {
  /** a command after which something waits for requests */
  startsServer?: boolean;
}

const COSTS_OR_CHANGES: ReadonlySet<EffectKind> = new Set(['asks-ai', 'deletes', 'saves', 'calls-service', 'sends-message', 'starts-program']);
const KIND_ORDER: DoorKind[] = ['action', 'command', 'address', 'schedule', 'message', 'notebook'];

export function rankDoors(doors: UnrankedDoor[]): Door[] {
  const notebooksFirst = isNotebookProject(doors);
  const keyOf = (d: UnrankedDoor): number[] => [
    d.hidden ? 1 : 0,
    canBeStarted(d) ? 0 : 1,
    notebooksFirst && d.kind !== 'notebook' ? 1 : 0,
    d.effects.some((e) => COSTS_OR_CHANGES.has(e.kind)) ? 0 : d.effects.length || d.asks.length ? 1 : 2,
    KIND_ORDER.indexOf(d.kind),
    -weight(d.effects),
    -d.usedBy.length,
  ];
  const keyed = doors.map((door, i) => ({ door, key: [...keyOf(door), i] }));
  keyed.sort((a, b) => a.key.map((x, i) => x - b.key[i]).find((x) => x !== 0) ?? 0);
  return keyed.map(({ door: { startsServer, ...door } }, i) => ({ ...door, rank: i + 1, rankReason: reasonOf({ ...door, startsServer }) }));
}

/** nothing on screen and no server, and at least as many notebooks as commands: the notebooks are what the project is */
function isNotebookProject(doors: UnrankedDoor[]): boolean {
  const of = (kind: DoorKind) => doors.filter((d) => !d.hidden && d.kind === kind).length;
  return of('notebook') > 0 && of('notebook') >= of('command') && of('action') + of('address') === 0;
}

/** someone sees a control for it, types it or opens it */
function canBeStarted(d: UnrankedDoor): boolean {
  if (d.kind === 'address') return d.usedBy.some((u) => u.label !== '');
  return d.kind === 'command' || d.kind === 'notebook' || (d.kind === 'action' && d.labelFrom !== 'literal');
}

/**
 * Asking an AI and deleting weigh more than saving, saving more than the rest. Changing the app's own files (an updater)
 * weighs nothing: the work a person comes for comes first.
 */
const WEIGHT: Partial<Record<EffectKind, number>> = { 'asks-ai': 4, deletes: 3, saves: 3, 'calls-service': 2, 'starts-program': 2, 'sends-message': 2 };
const weightOf = (e: DoorEffect): number => (e.target === OWN_FOLDER_FILES ? 0 : (WEIGHT[e.kind] ?? 0));
function weight(effects: DoorEffect[]): number {
  const byKind = new Map<EffectKind, number>();
  for (const e of effects) byKind.set(e.kind, Math.max(byKind.get(e.kind) ?? 0, weightOf(e)));
  return [...byKind.values()].reduce((sum, w) => sum + w, 0);
}

function reasonOf(d: UnrankedDoor): string {
  const server = d.startsServer ? 'Starts the server.' : null;
  return [server, effectSentence(d.effects, d.kind === 'command') ?? (server ? null : withoutEffect(d)), usedByText(d)].filter(Boolean).join(' ');
}

function withoutEffect(d: UnrankedDoor): string {
  if (d.notFollowed.length) return 'Part of what it does could not be followed.';
  switch (d.kind) {
    case 'action':
      return d.asks.length ? 'Asks the server.' : 'Only changes what is on screen.';
    case 'address':
      return 'Answers requests.';
    case 'command':
      return 'Started by hand.';
    case 'notebook':
      return 'Run by hand in Jupyter.';
    default:
      return 'Runs by itself.';
  }
}

/** "when the page opens": a moment, not a control somebody presses */
const MOMENT = /^when /;

function usedByText(d: UnrankedDoor): string {
  const n = d.usedBy.length;
  if (d.kind === 'command') return n > 0 ? `There ${n === 1 ? 'is 1 more way' : `are ${n} more ways`} to start it.` : '';
  if (d.kind === 'action') return n > 1 ? `${count(n, 'control')} do this.` : '';
  const moments = [...new Set(d.usedBy.filter((u) => MOMENT.test(u.label)).map((u) => u.label))];
  const controls = n - d.usedBy.filter((u) => MOMENT.test(u.label)).length;
  const asked = moments.length ? `asked for ${moments.join(' or ')}` : '';
  if (!controls) return asked ? `It is ${asked}.` : '';
  return `Used by ${count(controls, 'control')} on screen${asked ? `, and ${asked}` : ''}.`;
}
