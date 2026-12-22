/**
 * What changed for a person between two versions: settings, addresses, tables, saved files, outside services,
 * libraries and check-up items that are new, gone or different. Facts are matched by what they are called in the
 * project (setting name, method and address, table and field, place, host, library), never by internal ids.
 */
import type { AnalysisBundle, Door, FactRef, FactsSection, ProjectFacts, SettingFact } from '@codeatlas/shared';
import { versionWords } from '@codeatlas/shared';

type Insight = NonNullable<AnalysisBundle['insight']>;

export interface FactChange {
  area: FactsSection;
  change: 'new' | 'gone' | 'changed';
  text: string;
  before?: string;
  after?: string;
  ref: FactRef | null;
}

interface Entry {
  area: FactsSection;
  /** "setting", "address": what it is called in "New setting: ..." */
  noun: string;
  name: string;
  /** compared between the versions; null when the fact has nothing that could change */
  value: string | null;
  ref: FactRef | null;
  /** a part of something larger that is listed itself: not repeated when the whole thing is new or gone */
  partOf?: string;
}

export function factChanges(from: Insight, to: Insight): FactChange[] {
  const before = entries(from);
  const after = entries(to);
  const out: FactChange[] = [];
  for (const [key, e] of after) {
    const old = before.get(key);
    if (!old) {
      if (!e.partOf || before.has(e.partOf)) out.push({ area: e.area, change: 'new', text: `New ${e.noun}: ${e.name}${e.value ? ` = ${e.value}` : ''}`, ref: e.ref, ...(e.value ? { after: e.value } : {}) });
    } else if (old.value !== e.value) {
      out.push({ area: e.area, change: 'changed', text: `Changed ${e.noun}: ${e.name}`, before: old.value ?? 'nothing', after: e.value ?? 'nothing', ref: e.ref });
    }
  }
  for (const [key, e] of before) {
    if (!after.has(key) && (!e.partOf || after.has(e.partOf))) out.push({ area: e.area, change: 'gone', text: `No longer there: ${e.noun} ${e.name}`, ref: null, ...(e.value ? { before: e.value } : {}) });
  }
  return [...out, ...checkChanges(from.facts, to.facts)].sort((a, b) => AREAS.indexOf(a.area) - AREAS.indexOf(b.area) || a.text.localeCompare(b.text));
}

const AREAS: FactsSection[] = ['doors', 'settings', 'start', 'data', 'services', 'ai', 'libraries', 'shape', 'check', 'read'];

function entries({ facts, doors }: Insight): Map<string, Entry> {
  const out = new Map<string, Entry>();
  const add = (key: string, e: Entry) => {
    if (!out.has(key)) out.set(key, e);
  };
  startEntries(facts, add);
  for (const s of facts.settings.items) add(`setting:${[s.name, ...s.aliases].sort()[0]}`, { area: 'settings', noun: 'setting', name: s.name, value: missingText(s), ref: s.readAt[0] ?? null });
  for (const d of doors) if (d.hidden === null && DOOR_NOUN[d.kind]) add(`door:${d.kind}:${d.literal}`, { area: 'doors', noun: DOOR_NOUN[d.kind]!, name: d.kind === 'action' ? d.label : d.literal, value: null, ref: d.answeredBy[0]?.ref ?? d.labelRef });
  for (const s of facts.servers.items) add(`reach:${s.id}`, { area: 'doors', noun: 'server', name: s.title, value: REACH[s.reach.kind], ref: s.reach.ref ?? s.ref });
  for (const s of facts.schedules) add(`schedule:${s.name}`, { area: 'doors', noun: 'timer', name: s.name, value: s.when, ref: s.ref });
  dataEntries(facts, add);
  for (const c of facts.services.connects) add(`service:${c.name}`, { area: 'services', noun: 'outside service', name: c.name, value: null, ref: c.proof[0]?.ref ?? null });
  for (const b of facts.services.builtAddresses) add(`host:${b.host}`, { area: 'services', noun: 'site the code builds addresses on', name: b.host, value: null, ref: b.refs[0] ?? null });
  // a model that a setting holds is already reported with that setting
  for (const m of facts.ai.models) if (!m.changeWith) add(`model:${m.name}`, { area: 'ai', noun: 'AI model', name: m.name, value: null, ref: m.ref });
  for (const l of facts.libraries) add(`library:${l.ecosystem}:${l.name}`, { area: 'libraries', noun: l.onlyForDevelopment ? 'library for development' : 'library', name: l.name, value: l.version, ref: l.listedAt });
  if (facts.shape.license) add('license', { area: 'shape', noun: 'licence', name: facts.shape.license.name, value: facts.shape.license.name, ref: facts.shape.license.ref });
  return out;
}

const DOOR_NOUN: Partial<Record<Door['kind'], string>> = { address: 'address', command: 'command', action: 'action on screen', message: 'message it reacts to' };
const REACH = { 'this-computer': 'only this computer can reach it', network: 'other devices on the network can reach it', unknown: null } as const;

type Add = (key: string, e: Entry) => void;

function startEntries({ start }: ProjectFacts, add: Add): void {
  for (const s of start.starts) if (s.kind !== 'notebook') add(`start:${s.folder}:${s.command}`, { area: 'start', noun: 'way to start it', name: s.folder ? `${s.command} in ${s.folder}` : s.command, value: s.runs, ref: s.ref });
  for (const n of start.needs) add(`need:${n.program}`, { area: 'start', noun: 'program you need', name: n.program, value: n.version && versionWords(n.version), ref: n.ref });
  for (const p of start.ports) add(`port:${p.changeWith ?? p.port}`, { area: 'start', noun: 'port', name: p.changeWith ?? String(p.port), value: p.changeWith ? String(p.port) : null, ref: p.ref });
}

function dataEntries({ data }: ProjectFacts, add: Add): void {
  for (const d of data.databases) add(`database:${d.name}`, { area: 'data', noun: 'database', name: d.name, value: null, ref: d.places[0]?.ref ?? null });
  for (const t of data.tables) {
    const key = `table:${t.name}`;
    add(key, { area: 'data', noun: 'table', name: t.name, value: null, ref: t.ref });
    for (const f of t.fields) add(`${key}.${f.name}`, { area: 'data', noun: 'field', name: `${t.name}.${f.name}`, value: f.type, ref: t.ref, partOf: key });
  }
  for (const f of data.files.items) if (f.writtenAt.length) add(`file:${f.place}`, { area: 'data', noun: 'saved file', name: f.place, value: null, ref: f.writtenAt[0] });
  for (const b of data.browser) add(`browser:${b.area}:${b.key}`, { area: 'data', noun: 'value kept in the browser', name: b.key, value: null, ref: b.writtenAt[0] ?? b.readAt[0] ?? null });
}

/** what is used when a setting is missing, as a short value; a secret is never written out */
function missingText(s: SettingFact): string | null {
  const m = s.whenMissing;
  if (m.kind === 'value') return s.looksSecret || m.hidden ? null : m.value;
  return m.kind === 'other-setting' ? `the value of ${m.name}` : null;
}

/** check-up items that appeared or were solved; their sentence already says everything */
function checkChanges(from: ProjectFacts, to: ProjectFacts): FactChange[] {
  const worth = (f: ProjectFacts) => new Map(f.checks.filter((c) => c.group !== 'fine').map((c) => [c.id, c]));
  const before = worth(from);
  const after = worth(to);
  const added = [...after.values()].filter((c) => !before.has(c.id)).map((c): FactChange => ({ area: 'check', change: 'new', text: c.text, ref: c.refs[0] ?? null }));
  const solved = [...before.values()].filter((c) => !after.has(c.id)).map((c): FactChange => ({ area: 'check', change: 'gone', text: c.text, ref: null }));
  const changed = [...after.values()].flatMap((c): FactChange[] => {
    const old = before.get(c.id);
    return old && old.text !== c.text ? [{ area: 'check', change: 'changed', text: c.text, before: old.text, after: c.text, ref: c.refs[0] ?? null }] : [];
  });
  return [...added, ...solved, ...changed];
}
