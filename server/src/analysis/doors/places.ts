/**
 * Names for files whose place is put together in the code (`path.join(DATA_DIR, id + ".json")`) and for tables that a
 * query names through a variable. The facts about data follow such expressions and know which line reads, writes or
 * deletes which place; doors only know the line.
 */
import type { DoorEffect, DoorStep, EffectKind, FactRef, ProjectFacts } from '@codeatlas/shared';
import { joined } from '../flows/effects.js';
import { ownName } from '../facts/tables.js';
import { DATA_AT_RUNTIME, PLACE_AT_RUNTIME } from '../flows/outline.js';

type FileUse = 'reads' | 'saves' | 'deletes';
const USE_OF_STEP: Partial<Record<DoorStep['word'], FileUse>> = { Reads: 'reads', Saves: 'saves', Deletes: 'deletes' };
const isFileUse = (kind: EffectKind): kind is FileUse => kind === 'reads' || kind === 'saves' || kind === 'deletes';
const isOpen = (target: string | null): boolean => target === null || target === PLACE_AT_RUNTIME || target === DATA_AT_RUNTIME || target.includes('…');

export class KnownPlaces {
  /** files a line can handle: one of them at a time */
  private readonly files = new Map<string, string[]>();
  /** tables a line uses: all of them */
  private readonly tables = new Map<string, string[]>();
  /** the class or variable the code uses for a table -> the table, so that every page calls it the same */
  private readonly named = new Map<string, string>();

  constructor(facts: ProjectFacts | null | undefined) {
    for (const f of facts?.data.files.items ?? []) {
      for (const [use, refs] of [['reads', f.readAt], ['saves', f.writtenAt], ['deletes', f.deletedAt]] as const) {
        for (const r of refs) add(this.files, keyOf(use, r), f.place);
      }
    }
    for (const t of facts?.data.tables ?? []) {
      for (const name of [t.name, t.calledAs]) if (name) this.named.set(ownName(name), t.name);
      for (const r of t.readAt) add(this.tables, keyOf('reads', r), t.name);
      for (const r of t.writtenAt) for (const use of ['saves', 'deletes'] as const) add(this.tables, keyOf(use, r), t.name);
    }
  }

  /** names that are certain for a line, and the choices when the line handles one of several files */
  private at(use: FileUse, ref: FactRef): { names: string[]; options: string[] } {
    const tables = this.tables.get(keyOf(use, ref));
    const files = this.files.get(keyOf(use, ref)) ?? [];
    return tables ? { names: tables, options: [] } : files.length === 1 ? { names: files, options: [] } : { names: [], options: files };
  }

  private table(target: string): string {
    return this.named.get(ownName(target)) ?? target;
  }

  /** what an effect names: the certain places, or in one text the files of which the line handles one */
  private namesAt(use: FileUse, ref: FactRef): string[] {
    const { names, options } = this.at(use, ref);
    return options.length ? [oneOf(options)] : names;
  }

  /** Effects with the place in words. Those without a known place are one line per kind. */
  effects(effects: DoorEffect[]): DoorEffect[] {
    const named = effects.flatMap((e) => {
      const names = isFileUse(e.kind) && isOpen(e.target) ? this.namesAt(e.kind, e.ref) : [];
      return names.length ? names.map((target) => ({ ...e, target })) : [isFileUse(e.kind) && e.target ? { ...e, target: this.table(e.target) } : e];
    });
    // one line per place; it happens only sometimes when each of the lines does so
    const seen = new Map<string, DoorEffect>();
    for (const e of named) {
      const key = `${e.kind}|${e.target ?? ''}`;
      const known = seen.get(key);
      seen.set(key, known ? joined(known, e) : e);
    }
    // "a place decided while it runs" is no difference between two servers when the other one does the same in named places
    const all = [...seen.values()];
    return all.map((e) => {
      if (!e.versions || e.target !== null) return e;
      const same = all.filter((x) => x.kind === e.kind);
      const versions = [...new Set(same.flatMap((x) => x.versions ?? []))].sort();
      const isSure = versions.every((v) => same.some((x) => !x.sometimes && x.versions?.includes(v)));
      return { ...e, versions, ...(isSure ? {} : { sometimes: true as const }) };
    });
  }

  step(step: DoorStep): DoorStep {
    const use = USE_OF_STEP[step.word];
    if (!use || !step.ref) return step;
    if (!isOpen(step.text)) return { ...step, text: this.table(step.text) };
    const { names, options } = this.at(use, step.ref);
    if (names.length) return { ...step, text: names.join(', ') };
    return options.length ? { ...step, text: oneOf(options), decidedWhileRunning: options } : step;
  }
}

const keyOf = (use: FileUse, ref: FactRef): string => `${use}|${ref.path}:${ref.line}`;

const PLACES_NAMED = 2;

/** "results/*\/*.csv", "runs/*\/*.csv or predictions/*.csv", "a.csv, b.csv and 3 more": files that are alike share a pattern */
function oneOf(places: string[]): string {
  const alike = new Map<string, string[]>();
  for (const place of places) add(alike, `${place.split('/')[0]} ${place.split('/').length}`, place);
  const names = [...alike.values()].flatMap((group) => patternOf(group) ?? group);
  return names.length <= PLACES_NAMED ? names.join(' or ') : `${names.slice(0, PLACES_NAMED).join(', ')} and ${names.length - PLACES_NAMED} more`;
}

// "data/cases/*.json" and "data/generated/*.json" -> "data/*/*.json"; null when the files have no folder in common
function patternOf(places: string[]): string | null {
  const [first, ...rest] = places.map((p) => p.split('/'));
  if (!first || first.length < 2 || rest.some((p) => p.length !== first.length || p[0] !== first[0])) return null;
  return first
    .map((part, i) => {
      if (rest.every((p) => p[i] === part)) return part;
      const ending = i === first.length - 1 ? (/\.\w+$/.exec(part)?.[0] ?? '') : '';
      return rest.every((p) => p[i].endsWith(ending)) ? `*${ending}` : '*';
    })
    .join('/');
}

function add(to: Map<string, string[]>, key: string, name: string): void {
  const known = to.get(key) ?? [];
  if (!known.includes(name)) to.set(key, [...known, name]);
}
