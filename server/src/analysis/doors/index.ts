/**
 * The ways into the program ("doors"): what a person, a browser or another program can ask it to do, each with what
 * the code was found to do behind it. Controls that do the same thing are one door, two servers that answer the same
 * addresses are two versions of one, and what only a developer or the program itself uses is kept aside with the reason.
 */
import type { Door, FactRef, StartMap, TwinServers } from '@codeatlas/shared';
import { NotebookRefs } from '../flows/notebook-refs.js';
import type { InsightInput } from '../insight/index.js';
import { actionDoors } from './actions.js';
import { addressDoors } from './addresses.js';
import { commandDoors } from './commands.js';
import { DoorContext } from './context.js';
import { messageDoors, notebookDoors, scheduleDoors } from './others.js';
import { rankDoors } from './rank.js';
import { findTwins } from './twins.js';

export function buildDoors(input: InsightInput, map: StartMap): { doors: Door[]; twins: TwinServers[] } {
  const cx = new DoorContext(input, map);
  const pairs = findTwins(cx);
  const { doors: addresses, doorOf, versionsOf } = addressDoors(cx, pairs);
  // controls come after the addresses: they point at them and are listed beside them
  const actions = actionDoors(cx, { doorOf, versionsOf, byId: new Map(addresses.map((d) => [d.id, d])) });
  const doors = rankDoors([...actions, ...commandDoors(cx), ...addresses, ...scheduleDoors(cx), ...messageDoors(cx), ...notebookDoors(cx)]);
  const notebooks = new NotebookRefs(input.contents);
  return { doors: doors.map((d) => (d.answeredBy.some((a) => a.ref.path.endsWith('.ipynb')) ? inCells(d, notebooks) : d)), twins: pairs.map((p) => p.facts) };
}

/** places in a notebook are told by cell, the way Jupyter shows them */
function inCells(door: Door, notebooks: NotebookRefs): Door {
  const at = <T extends { ref: FactRef }>(list: T[]): T[] => list.map((x) => ({ ...x, ref: notebooks.place(x.ref) }));
  return { ...door, labelRef: door.labelRef && notebooks.place(door.labelRef), answeredBy: at(door.answeredBy), effects: at(door.effects), notFollowed: at(door.notFollowed) };
}
