/**
 * What a program does on the computer, for somebody who asks whether it is safe to run. CodeAtlas cannot answer that
 * question and never says or suggests an answer, good or bad. That nothing was found is said only when every file
 * could be looked at.
 */
import type { BeforeRunFacts, FactGap, FactRef, ProjectFacts } from './insight.js';
import { count } from './facts-text.js';

/** What reading the files could not look at; a file that was read says nothing about these. */
const notLookedAt = (gaps: FactGap[]): FactGap[] => gaps.filter((g) => g.kind === 'file-not-read' || g.kind === 'language-not-supported');
const decidedLater = (gaps: FactGap[]): FactGap[] => gaps.filter((g) => g.kind === 'decided-while-running' || g.kind === 'unknown-way');

/** every file of the code could be looked at; folders of downloaded libraries are named, but are no code of the project */
const isComplete = ({ start, before }: ProjectFacts): boolean => !notLookedAt(start.programsStarted.gaps).length && !before?.gaps.length;

const uniqueBy = <T>(items: T[], key: (item: T) => string): T[] => items.filter((x, i) => items.findIndex((y) => key(y) === key(x)) === i);

type SavedFile = ProjectFacts['data']['files']['items'][number];
const isOutside = (f: SavedFile): boolean => /^(~|\/|\.\.\/|[A-Za-z]:)/.test(f.place);
const isInSetting = (f: SavedFile): boolean => f.place.startsWith('<');

type Device = NonNullable<BeforeRunFacts['devices']>[number]['what'];

/** "can install Node.js and Python; starts 10 other programs; saves and deletes files in the project folder; only this computer can reach it" */
export function onYourComputer(facts: ProjectFacts): { text: string; refs: FactRef[] } | null {
  const { before, start, data, servers } = facts;
  if (!before) return null;
  const parts: string[] = [];
  const refs: FactRef[] = [];
  const add = (text: string, from: (FactRef | undefined)[]) => {
    parts.push(text);
    refs.push(...from.filter((r) => r !== undefined));
  };
  const installed = uniqueBy(before.installs.filter((i) => i.what === 'program'), (i) => i.name);
  const libraries = (start.first ?? []).find((f) => f.libraries !== undefined);
  if (installed.length) add(`can install ${plainList(installed.map((i) => i.name))}`, installed.map((i) => i.ref));
  else if (libraries) add(`needs ${libraries.libraries ? count(libraries.libraries, 'library', 'libraries') : 'its libraries'} installed first`, [libraries.ref]);
  const programs = start.programsStarted.items;
  const others = decidedLater(start.programsStarted.gaps)[0];
  if (programs.length) add(`starts ${count(programs.length, 'other program')}${others ? ' and more that are chosen while it runs' : ''}`, [programs[0].refs[0]]);
  else if (others) add('starts programs that are chosen while it runs', [others.refs[0]]);
  else if (isComplete(facts) && !start.programsStarted.gaps.length) add('starts no other program', []);
  const [update] = before.updatesItself ?? [];
  if (update) add('can update itself', [update.ref]);
  if (before.fetchedAndRun.length) add('can download a program and run it', [before.fetchedAndRun[0].ref]);
  const fetched = data.files.items.flatMap((f) => f.fetchedAt ?? []);
  const models = facts.ai.models.filter((m) => m.downloads && !m.onlyWhen);
  if (fetched.length || models.length) add(`downloads ${[fetched.length ? 'files' : '', models.length ? (models.length === 1 ? 'an AI model' : `${models.length} AI models`) : ''].filter(Boolean).join(' and ')}`, [fetched[0] ?? models[0].ref]);
  const saves = data.files.items.filter((f) => f.writtenAt.length > 0);
  const deletes = [...data.files.items.flatMap((f) => f.deletedAt), ...before.deletesUndecided, ...(data.files.temporary?.deletedAt ?? []), ...(before.startFileChanges ?? []).flatMap((c) => c.deletes)];
  const outside = saves.find(isOutside);
  const isWhereKnown = (before.savesUndecided ? !before.savesUndecided.length : !data.files.gaps.length) && !data.files.temporary && !before.startFileChanges?.length;
  const database = data.databases.find((d) => d.name === 'SQLite' && !d.onlyWhen && !d.withDocker);
  if (!saves.length && database) add('saves a database file', [database.places[0]?.ref]);
  const savesOpen = [...(before.savesUndecided ?? []), ...(before.startFileChanges ?? []).flatMap((c) => c.saves)];
  if (saves.length || savesOpen.length || deletes.length) {
    const what = [saves.length || savesOpen.length ? 'saves' : '', deletes.length ? 'deletes' : ''].filter(Boolean).join(' and ');
    const where = outside ? ', also outside the project folder' : saves.every((f) => !isInSetting(f)) && isWhereKnown ? ' in the project folder' : '';
    add(`${what} files${where}`, [outside?.writtenAt[0] ?? saves[0]?.writtenAt[0] ?? savesOpen[0], deletes[0]]);
  }
  const reach = new Set(servers.items.filter((s) => !s.runsAt).map((s) => s.reach.kind));
  const reached = servers.items.find((s) => s.reach.kind === 'network') ?? servers.items.find((s) => s.reach.kind === 'this-computer');
  if (reach.has('network')) add('other devices on your network can reach it', [reached?.reach.ref ?? undefined]);
  else if (reach.size === 1 && reach.has('this-computer')) add('only this computer can reach it', [reached?.reach.ref ?? undefined]);
  const devices = (before.devices ?? []).map((d) => DEVICE_SHORT[d.what]);
  if (devices.length) add(`its page can ask for ${plainList(uniqueBy(devices, (d) => d))}`, before.devices!.map((d) => d.refs[0]));
  return parts.length ? { text: sentenceCase(parts.join('; ')), refs } : null;
}

const DEVICE_SHORT: Record<Device, string> = { microphone: 'the microphone', camera: 'the camera', capture: 'the microphone or the camera', speech: 'the microphone', screen: 'a picture of your screen', location: 'your location', notifications: 'notifications' };

const plainList = (names: string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? ''));
const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
