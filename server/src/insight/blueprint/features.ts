/** What the app can do, and the way each thing takes through the files. */
import type { BlueprintLayer, Door, DoorEffect, DoorStep, Feature, FeatureResponse, JourneyStop, SymbolInfo } from '@codeatlas/shared';
import type { RevisionScope } from '../../routes/helpers.js';
import { doorDetailResponse } from '../doors.js';
import { isFunction, lineOf, type CodeIndex } from './facts.js';
import { isAppData } from './layers.js';

/** the address a control asks for first of all: the one that changes something */
function mainAsk(door: Door): string | null {
  const asks = door.asks.filter((a) => a.doorId !== null);
  return (asks.find((a) => !a.literal.startsWith('GET ')) ?? asks[0])?.doorId ?? null;
}

const EFFECT: Partial<Record<DoorEffect['kind'], Feature['effects'][number]['kind']>> = { saves: 'saves', deletes: 'deletes', reads: 'reads', 'asks-ai': 'asks-ai', 'calls-service': 'contacts' };

function effectsOf(doors: Door[]): Feature['effects'] {
  const seen = new Map<string, Feature['effects'][number]>();
  for (const e of doors.flatMap((d) => d.effects)) {
    const kind = EFFECT[e.kind];
    if (!kind || !e.target || ((kind === 'reads' || kind === 'saves') && !isAppData(e.target))) continue;
    seen.set(`${kind} ${e.target}`, { kind, what: e.target });
  }
  const order = ['asks-ai', 'saves', 'deletes', 'contacts', 'reads'];
  return [...seen.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

export interface FeatureSource {
  feature: Feature;
  /** the door whose steps are followed */
  door: Door;
}

/**
 * Controls that ask the server for the same thing are one feature, named after what the server does. An address no
 * control asks for is a feature of its own: a request of another program, or data a screen loads when it opens.
 */
export function featuresOf(ix: CodeIndex, scope: RevisionScope, layers: Map<string, BlueprintLayer>, versions: number): FeatureSource[] {
  const doors = ix.insight.doors.filter((d) => d.hidden === null || d.hidden === 'unlabelled' || d.hidden === 'screen-only');
  const byId = new Map(doors.map((d) => [d.id, d]));
  const groups = new Map<string, { address: Door | null; doors: Door[] }>();
  for (const d of doors) {
    if (d.kind !== 'action' || (d.hidden === 'screen-only' && !d.notFollowed.length && A_FIELD.test(d.literal))) continue;
    const ask = mainAsk(d);
    const address = ask ? (byId.get(ask) ?? null) : null;
    const key = address?.id ?? d.id;
    (groups.get(key) ?? groups.set(key, { address, doors: [] }).get(key)!).doors.push(d);
  }
  const out: FeatureSource[] = [];
  for (const { address, doors: controls } of groups.values()) {
    const [first] = controls;
    const named = titleOf(first, address);
    const kind = controls.every((d) => d.hidden === 'screen-only' && !d.notFollowed.length) ? 'display' : 'screen';
    out.push(source(first, named, kind, controls.flatMap((d) => labelsOf(d)), address ? [...controls, address] : controls));
  }
  for (const d of doors) {
    if (d.kind === 'action' || d.hidden !== null || groups.has(d.id)) continue;
    const loads = d.kind === 'address' && d.literal.startsWith('GET ');
    const kind = d.kind === 'address' ? (loads ? 'load' : 'request') : d.kind === 'command' || d.kind === 'notebook' ? 'command' : 'automatic';
    const triggers = d.kind === 'address' ? [] : d.labelRef ? [{ label: d.literal, ref: d.labelRef }] : [];
    const typed = d.kind === 'command' && d.label !== d.literal;
    out.push(source(d, typed ? d.literal : d.label, kind, triggers, [d], typed ? d.label : null));
  }
  for (const s of out) {
    s.feature.files = Array.from({ length: s.door.answeredBy.length > 1 || versionsOf(s.door, byId) > 1 ? versions : 1 }, (_, v) => {
      const stops = journeyOf(ix, scope, s.door, v, layers).stops;
      return [...new Set(stops.map((x) => x.path))];
    });
  }
  return out.filter((s) => s.feature.files[0]?.length);
}

/** typing into a field changes nothing by itself */
const A_FIELD = /^(field|text field|list) in /;
/** words that need the rest of the screen: "Add" what? */
const NEEDS_A_THING = /^(add|create|new|save|update|edit|change|delete|remove|submit|send|go|ok|yes|done|confirm|apply|search|load|open|show|view|x|×|✕|✖|[+\-–])$/i;
/** of these, the ones that do say what is done: "Add" says more than "Notify", the name of a request that follows */
const SAYS_WHAT = /^(add|create|new|save|update|edit|change|delete|remove|search|load)$/i;
const IN_PROGRESS = /(\.\.\.|…)$/;

/** "Saving… / Save note": what stands on the button before it is pressed */
function beforePress(label: string): string {
  const texts = label.split(' / ');
  const resting = texts.filter((t) => !IN_PROGRESS.test(t));
  return texts.length === 2 && resting.length === 1 ? resting[0] : label; // "Sign up / Sign in" are two buttons in one
}

/** What people read on the control. What the server calls it is used when the control says too little by itself. */
function titleOf(door: Door, address: Door | null): string {
  const answered = address && (address.labelFrom !== 'literal' || door.hidden === 'unlabelled') ? address.label : null;
  const text = beforePress(firstLabel(door));
  const clear = door.hidden !== 'unlabelled' && !door.label.includes('…') && !NEEDS_A_THING.test(text.trim()) && /\p{L}{2}/u.test(text);
  const better = answered && (/\s/.test(answered.trim()) || door.hidden === 'unlabelled' || !SAYS_WHAT.test(text.trim()));
  return !clear && better ? answered : text;
}

const versionsOf = (door: Door, byId: Map<string, Door>): number => byId.get(mainAsk(door) ?? '')?.answeredBy.length ?? 1;
const firstLabel = (d: Door): string => (d.kind === 'action' && d.hidden !== 'unlabelled' ? d.label.split(' · ')[0] : d.label.replace(/^\w/, (c) => c.toUpperCase()));
const labelsOf = (d: Door): Feature['triggers'] => (d.usedBy.length ? d.usedBy.map((u) => ({ label: u.label, ref: u.ref })) : d.labelRef ? [{ label: firstLabel(d), ref: d.labelRef }] : []);

function source(door: Door, title: string, kind: Feature['kind'], triggers: Feature['triggers'], doors: Door[], about: string | null = null): FeatureSource {
  const unique = [...new Map(triggers.map((t) => [t.label, t])).values()];
  return { door, feature: { id: door.id, title, about, kind, triggers: unique.map((t) => ({ ...t, label: beforePress(t.label) })), files: [], effects: effectsOf(doors), open: [...new Map(doors.flatMap((d) => d.notFollowed).map((n) => [n.text, n])).values()] } };
}

// ---------------------------------------------------------------------------------------------------------------
// The way through the files
// ---------------------------------------------------------------------------------------------------------------

const DOES: Partial<Record<DoorStep['word'], JourneyStop['does'][number]['kind']>> = {
  Reads: 'reads',
  Saves: 'saves',
  Deletes: 'deletes',
  'Asks AI': 'asks-ai',
  'Asks an outside service': 'contacts',
  Answers: 'answers',
  'Stops with an error': 'other',
  'Could not be followed': 'other',
  'Continues in the background': 'other',
};

const setupText = (s: DoorStep): boolean => (s.word === 'Reads' || s.word === 'Saves') && !isAppData(s.text);

/** Consecutive steps in one file are one stop. What only looks up settings or shared helpers is named beside the drawing. */
export function journeyOf(ix: CodeIndex, scope: RevisionScope, door: Door, version: number, layers: Map<string, BlueprintLayer>): Pick<FeatureResponse, 'stops' | 'helpers'> {
  const steps = doorDetailResponse(scope, door.id, version)?.steps ?? [];
  const stops: JourneyStop[] = [];
  const helpers = new Set<string>();
  let via: string | null = null;
  /** the condition under which the server was asked: everything it does then stands under it, which the drawing shows already */
  let asked: string | null = null;
  const addresses = ix.insight.doors.filter((d) => d.kind === 'address');
  // a press runs the function that was named for it, not the one that connected the two when the page opened
  const pressed = door.kind === 'action' ? (door.answeredBy[version] ?? door.answeredBy[0])?.ref : undefined;
  for (const s of steps) {
    const path = s.ref?.path;
    const layer = path ? layers.get(path) : undefined;
    if (!path || !layer) continue;
    if (setupText(s) || (layer === 'helpers' && !['Saves', 'Deletes', 'Asks AI'].includes(s.word))) {
      if (layer === 'helpers') helpers.add(path);
      continue;
    }
    const last = stops.at(-1);
    let stop = last;
    if (!stop || stop.path !== path) {
      stop = { path, layer, runs: [], does: [], via };
      stops.push(stop);
      via = null;
    }
    const when = asked && s.when ? (s.when === asked ? null : s.when.startsWith(`${asked} and `) ? s.when.slice(asked.length + 5) : s.when) : s.when;
    if (s.word === 'Asks') {
      const caller = ix.functionAt(path, lineOf(s.ref!));
      if (caller) addRun(stop, ix.nameOf(caller), caller.startLine, caller.doc ?? null, null);
      const messenger = caller && messengerOf(ix, caller, ix.lineAt(path, lineOf(s.ref!)));
      if (messenger && layers.has(messenger.path) && messenger.path !== path) {
        stops.push({ path: messenger.path, layer: layers.get(messenger.path)!, runs: [{ name: ix.nameOf(messenger), line: messenger.startLine, doc: messenger.doc ?? null, when: null }], does: [], via: ix.nameOf(messenger) });
      }
      const door = addressOf(addresses, s.text);
      const answer = door && (door.answeredBy[version] ?? door.answeredBy[0]);
      if (answer && layers.has(answer.ref.path)) {
        asked = s.when;
        const handler = ix.functionAt(answer.ref.path, lineOf(answer.ref)) ?? (ix.byPath.get(answer.ref.path) ?? []).find((x) => x.startLine >= lineOf(answer.ref) && x.startLine <= lineOf(answer.ref) + 3);
        stops.push({ path: answer.ref.path, layer: layers.get(answer.ref.path)!, runs: handler ? [{ name: ix.nameOf(handler), line: handler.startLine, doc: handler.doc ?? null, when: null }] : [], does: [], via: s.text });
      }
      continue;
    }
    if (s.word === 'Runs' || s.word === 'Checks' || s.word === 'Starts here' || s.word === 'Prepares') {
      const ref = s.word === 'Starts here' && pressed?.path === path ? pressed : s.ref!;
      const at = (ix.byPath.get(path) ?? []).find((x) => isFunction(x) && x.startLine === ref.line && x.kind !== 'class') ?? ix.functionAt(path, lineOf(ref));
      if (at) addRun(stop, ix.nameOf(at), at.startLine, at.doc ?? null, when);
      continue;
    }
    const kind = DOES[s.word];
    if (!kind) continue;
    const around = ix.functionAt(path, lineOf(s.ref!));
    if (around && kind !== 'answers') addRun(stop, ix.nameOf(around), around.startLine, around.doc ?? null, when);
    const text = s.text;
    addDoes(stop, { kind, text, when, ref: s.ref });
  }
  return { stops: joined(stops), helpers: [...helpers] };
}

const spelling = (address: string): string => address.replace(/\{[^}]*\}|:[A-Za-z_]\w*|<[^>]+>/g, '{}');
const addressOf = (addresses: Door[], text: string): Door | undefined => addresses.find((d) => spelling(d.literal) === spelling(text));

/**
 * The function of another file that sends the request for a screen, such as api() of api.js. The analysis follows a
 * request through it to the screen, so it is read from the line that asks: `await api("/api/tasks")`.
 */
function messengerOf(ix: CodeIndex, caller: SymbolInfo, line: string): SymbolInfo | null {
  const called = new Set([...line.matchAll(/([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\(/g)].map((m) => m[1]));
  return caller.calls.flatMap((id) => ix.symbols.get(id) ?? []).find((s) => s.path !== caller.path && called.has(s.name)) ?? null;
}

/** What is done on two ways through the code is told once, and without a condition: neither of the two is the whole truth. */
function addDoes(stop: JourneyStop, done: JourneyStop['does'][number]): void {
  const same = stop.does.find((d) => d.kind === done.kind && d.text === done.text);
  if (!same) stop.does.push({ ...done });
  else if (same.when !== done.when) same.when = null;
}

function addRun(stop: JourneyStop, name: string, line: number, doc: string | null, when: string | null): void {
  const known = stop.runs.find((r) => r.name === name && r.line === line);
  if (known) known.when = known.when === when ? when : null;
  else stop.runs.push({ name, line, doc, when });
}

/** A file that is visited again right after one other file, only to do the same once more, does not get a second place. */
function joined(stops: JourneyStop[]): JourneyStop[] {
  const out: JourneyStop[] = [];
  const said = (s: JourneyStop) => `${s.path}|${s.runs.map((r) => r.name).join()}|${s.does.map((d) => d.kind + d.text).join()}`;
  const seen = new Set<string>();
  for (const s of stops) {
    const key = said(s);
    if (seen.has(key)) continue;
    seen.add(key);
    const last = out.at(-1);
    if (last && last.path === s.path) {
      for (const r of s.runs) addRun(last, r.name, r.line, r.doc, r.when);
      for (const d of s.does) addDoes(last, d);
    } else out.push(s);
  }
  return out;
}
