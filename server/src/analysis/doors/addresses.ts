/** Addresses a server answers. Twin servers give one door with two versions. */
import type { EntryPoint } from '@codeatlas/shared';
import { addressOf } from '../flows/route-table.js';
import { addressAreas } from './areas.js';
import { refOf, versionEffects, type DoorContext } from './context.js';
import type { UnrankedDoor } from './rank.js';
import { addressKey, type TwinPair } from './twins.js';

export interface AddressDoors {
  doors: UnrankedDoor[];
  /** entry point id of an address -> id of its door */
  doorOf: Map<string, string>;
  /** id of a door -> the entry points that answer it, one per version */
  versionsOf: Map<string, EntryPoint[]>;
}

export function addressDoors(cx: DoorContext, twins: TwinPair[]): AddressDoors {
  const groups = new Map<string, EntryPoint[]>();
  for (const ep of cx.entryPoints) {
    if (ep.kind !== 'http-route') continue;
    const server = cx.serverOf(ep.ref.path);
    const pair = twins.find((t) => t.units.includes(server));
    const key = `${pair ? pair.units.join('+') : server} ${addressKey(ep)}`;
    groups.set(key, [...(groups.get(key) ?? []), ep]);
  }
  const areas = new Map([...serversOf(cx)].flatMap((eps) => [...addressAreas(eps)]));
  const ids = new Set<string>();
  const doorOf = new Map<string, string>();
  const versionsOf = new Map<string, EntryPoint[]>();
  const doors = [...groups.values()].map((versions) => {
    const plain = `address:${addressKey(versions[0])}`;
    const id = ids.has(plain) ? `${plain}@${versions[0].ref.path}:${versions[0].ref.startLine}` : plain;
    ids.add(id);
    versionsOf.set(id, versions);
    for (const ep of versions) doorOf.set(ep.id, id);
    return addressDoor(cx, id, versions, areas.get(versions[0].id) ?? '/');
  });
  return { doors, doorOf, versionsOf };
}

function serversOf(cx: DoorContext): EntryPoint[][] {
  const servers = new Map<string, EntryPoint[]>();
  for (const ep of cx.entryPoints) if (ep.kind === 'http-route') servers.set(cx.serverOf(ep.ref.path), [...(servers.get(cx.serverOf(ep.ref.path)) ?? []), ep]);
  return [...servers.values()];
}

function addressDoor(cx: DoorContext, id: string, versions: EntryPoint[], area: string): UnrankedDoor {
  const [first] = versions;
  const literal = addressOf(first);
  const named = versions.map((ep) => ({ ep, name: cx.names.nameOf(ep) })).find((v) => v.name);
  const behind = versions.map((ep) => cx.behindOf(ep));
  return {
    id,
    kind: 'address',
    // a Django view answers every kind of request: only the address says something
    label: named?.name?.label ?? literal.replace(/^(ALL|ANY) /, 'Address '),
    labelFrom: named?.name?.from ?? 'literal',
    labelHint: named?.name?.hint ?? null,
    labelRef: refOf((named?.ep ?? first).ref),
    literal,
    area,
    answeredBy: versions.map((ep) => cx.answeredBy(ep)),
    usedBy: [],
    asks: [],
    guards: versions.flatMap((ep) => cx.guardsOf(ep)),
    effects: versionEffects(behind.map((b) => b.reach.effects)),
    answers: behind.flatMap((b) => b.answers).filter((a, i, all) => all.findIndex((b) => b.status === a.status && b.message === a.message) === i),
    notFollowed: behind.flatMap((b) => b.reach.notFollowed),
    hidden: cx.isTooling(first.ref.path) ? 'tooling' : cx.plumbing(first),
  };
}

