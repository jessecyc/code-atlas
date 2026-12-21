/** Outside services, and the use of AI. */
import { aiModelText, builtAddressText, connectText, fetchedAndRunText, isContacted, opensText, pageLoadText, setInText, settingsFileAddressText, type AiUseFacts, type FactRef, type ProjectFacts, type ServiceFacts } from '@codeatlas/shared';
import { count, listText } from '../../../lib/words';
import { groupsWithContent, type FactGroup, type FactItem } from './types';

/** "The code sends a request to api.github.com": the address, and how it is known that the code goes there */
function connectItem(c: ServiceFacts['connects'][number]): FactItem {
  const details = (byDefault: boolean) => [...new Set(c.proof.filter((p) => (p.how === 'setting-default' || p.how === 'settings-file') === byDefault).map((p) => p.detail))];
  // a service that is only named has said where its address stands in the line itself
  const [ways, defaults] = isContacted(c) ? [details(false), details(true)] : [[], []];
  const note = [c.host && c.host !== c.name ? `${c.host}.` : '', ways.length ? `The code ${listText(ways)}.` : '', defaults.length ? `It is the ${listText(defaults)}.` : ''].filter(Boolean);
  const setIn = setInText(c.onlyWhen);
  return { id: c.name, text: connectText(c), note: [note.join(' '), ...(setIn ? [note.length ? ' ' : '', ...setIn] : [])], refs: c.proof.map((p) => p.ref) };
}

const pageLoads = (before: ProjectFacts['before']) => before?.pageLoads ?? [];

/** sites that nobody writes a program for: something is downloaded from them, or they are shown in the browser */
function visitedItems(before: ProjectFacts['before']): FactItem[] {
  const fetched = before?.fetchedAndRun ?? [];
  return [
    ...[...new Set(fetched.map((f) => f.host))].map((host) => ({ id: `fetched:${host}`, text: fetchedAndRunText(host), refs: fetched.filter((f) => f.host === host).map((f) => f.ref) })),
    ...(before?.opens ?? []).map((o) => ({ id: `opens:${o.host}`, text: opensText(o), refs: o.refs })),
  ];
}

export function serviceGroups({ services: s, before }: ProjectFacts): FactGroup[] {
  return groupsWithContent([
    { id: 'connects', title: 'Services it contacts', items: s.connects.map(connectItem) },
    { id: 'built', title: 'Addresses it puts together', about: 'Part of the address is filled in while the program runs.', items: s.builtAddresses.map((b) => ({ id: b.host, text: builtAddressText(b), refs: b.refs })) },
    { id: 'page', title: 'Loaded by its page', about: 'Scripts, styles, fonts or pictures that the browser fetches from another site when the page opens.', items: pageLoads(before).map((l) => ({ id: l.host, text: pageLoadText(l), refs: l.refs })) },
    { id: 'visited', title: 'Downloaded from, or opened in your browser', items: visitedItems(before) },
    { id: 'in-settings', title: 'Named in a settings file', items: s.inSettingsFiles.map((a) => ({ id: `${a.host}:${a.key}`, text: settingsFileAddressText(a), refs: [a.ref] })) },
    {
      id: 'other',
      title: 'Other sites written in the code',
      about: 'For example in links. Nothing here shows that the program contacts them, so they are not counted above.',
      items: s.otherAddresses.map((a) => ({ id: a.host, text: [{ strong: a.host }, a.count > 1 ? `, ${a.count} times` : ''], refs: [a.ref] })),
      folded: true,
    },
  ]);
}

export function serviceCount({ services: s, before }: ProjectFacts): { count: number; countText: string } {
  const n = s.connects.length + s.builtAddresses.length + s.inSettingsFiles.length + pageLoads(before).length + visitedItems(before).length;
  return { count: n, countText: count(n, 'service or site', 'services and sites') };
}

/** one line per file: "Anthropic, 4 places in this file" */
function callItems(calls: AiUseFacts['calls']): FactItem[] {
  const files = new Map<string, { provider: string; refs: FactRef[] }>();
  for (const { provider, ref } of calls) {
    const key = `${provider}|${ref.path}`;
    const file = files.get(key) ?? { provider, refs: [] };
    file.refs.push(ref);
    files.set(key, file);
  }
  return [...files].map(([id, f]) => ({ id, text: [{ strong: f.provider }, f.refs.length > 1 ? `, ${f.refs.length} places in this file` : ''], refs: f.refs }));
}

/** files whose text is sent to the model; several places in one file are one line */
function promptItems(places: FactRef[]): FactItem[] {
  return [...new Set(places.map((p) => p.path))].map((path) => ({ id: path, text: [{ code: path }], refs: places.filter((p) => p.path === path) }));
}

function modelItem(m: AiUseFacts['models'][number]): FactItem {
  const note = setInText(m.onlyWhen);
  return { id: m.name, text: aiModelText(m), ...(note ? { note } : {}), refs: [m.ref] };
}

export function aiGroups(ai: AiUseFacts): FactGroup[] {
  return groupsWithContent([
    { id: 'models', title: 'Which AI model', items: ai.models.map(modelItem) },
    { id: 'calls', title: 'Where the AI is called', items: callItems(ai.calls) },
    { id: 'prompts', title: 'Where its instructions are written', items: promptItems(ai.promptPlaces) },
    {
      id: 'other-models',
      title: 'Other model names in the code',
      about: 'Written somewhere, for example in a list to choose from.',
      items: ai.otherModelNames.map((m) => ({ id: m.name, text: [{ code: m.name }], refs: [m.ref] })),
      folded: true,
    },
  ]);
}

export function aiCount(ai: AiUseFacts): { count: number; countText: string } {
  if (ai.calls.length) return { count: ai.calls.length, countText: count(ai.calls.length, 'place that calls an AI', 'places that call an AI') };
  return { count: ai.models.length, countText: count(ai.models.length, 'AI model') };
}
