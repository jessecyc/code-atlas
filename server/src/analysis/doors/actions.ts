/**
 * Things a person can do on screen. Controls that ask for the same changing address, or run the same function in the
 * browser, are one door: the most direct one gives it its name, the others are listed as more ways to do it.
 */
import type { Door, DoorEffect, EntryPoint, FactRef, ParsedUiHandler } from '@codeatlas/shared';
import { isPageOpening, isUserAction } from '../build/entrypoints.js';
import { basename } from '../build/util.js';
import { pairsIn } from '../flows/given.js';
import { addressOf, type RouteMatch } from '../flows/route-table.js';
import { capitalize } from '../flows/text.js';
import { pageArea } from './areas.js';
import { effectsOfAny, effectsWithout, mergeEffects, onlySometimes, refOf, versionEffects, type Behind, type DoorContext } from './context.js';
import type { UnrankedDoor } from './rank.js';

interface Control {
  ep: EntryPoint;
  fact: ParsedUiHandler;
  behind: Behind;
  /** "button in room.js" */
  place: string;
  isAction: boolean;
}

/** doors of addresses, to point at and to add the controls to */
export interface KnownAddresses {
  doorOf: Map<string, string>;
  byId: Map<string, UnrankedDoor>;
  versionsOf: Map<string, EntryPoint[]>;
}

export function actionDoors(cx: DoorContext, addresses: KnownAddresses): UnrankedDoor[] {
  const controls = cx.entryPoints.flatMap((ep): Control[] => {
    const fact = ep.kind === 'ui-event' ? cx.handlers.control(ep) : undefined;
    // a property handed to a component that is not drawn as a control is wiring, not something to click
    if (!fact || fact.intrinsic === false) return [];
    return [{ ep, fact, behind: cx.behindOf(ep), place: `${elementWord(fact)} in ${basename(ep.ref.path)}`, isAction: isUserAction(fact) }];
  });
  for (const c of controls) linkToAddresses(c, addresses, cx);
  const groups = new Map<string, Control[]>();
  for (const c of controls) {
    const key = groupKey(c, addresses, cx) ?? c.ep.id;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const ids = new Set<string>();
  return [...groups.values()].map((group) => actionDoor(cx, group, addresses, ids));
}

/** every address door says which controls lead to it */
function linkToAddresses(c: Control, { doorOf, byId }: KnownAddresses, cx: DoorContext): void {
  if (cx.isTooling(c.ep.ref.path) && !c.behind.reach.asks.some((a) => a.matches.some((m) => cx.isTooling(m.ep.ref.path)))) return;
  for (const match of c.behind.reach.asks.flatMap((a) => a.matches)) {
    const door = byId.get(doorOf.get(match.ep.id) ?? '');
    const use = usedBy(c);
    if (door && !door.usedBy.some((u) => u.label === use.label && u.ref.path === use.ref.path && u.ref.line === use.ref.line)) door.usedBy.push(use);
  }
}

const usedBy = (c: Control): { label: string; ref: FactRef } => ({ label: c.isAction ? (c.fact.label ?? c.place) : momentOf(c), ref: refOf(c.ep.ref) });

/** a listener in words: nobody clicked anything */
function momentOf(c: Control): string {
  const event = c.fact.event.replace(/^on/i, '').toLowerCase();
  if (isPageOpening(c.fact)) return 'when the page opens';
  if (/^(hashchange|popstate)$/.test(event)) return 'when the page changes';
  if (/^key/.test(event)) return 'when a key is pressed';
  return `${event} in ${basename(c.ep.ref.path)}`;
}

const ELEMENT_WORDS: Record<string, string> = { a: 'link', input: 'field', textarea: 'text field', select: 'list', form: 'form', button: 'button', summary: 'section', label: 'field' };

function elementWord(fact: ParsedUiHandler): string {
  const tag = fact.control ?? /^<([a-z][\w-]*)>$/.exec(fact.element ?? '')?.[1];
  return tag ? (ELEMENT_WORDS[tag] ?? 'area') : 'control';
}

/**
 * Two controls with the same key do the same thing: they ask the same address, and what can happen is the same. Two
 * controls may ask one address with different requests (a file, or `{ kind: 'demo' }`), and the server does different
 * things for them: those stay apart.
 */
function groupKey(c: Control, addresses: KnownAddresses, cx: DoorContext): string | null {
  if (!c.isAction || c.fact.significant === false) return null;
  const side = cx.isTooling(c.ep.ref.path) ? 'tool' : 'app';
  const changing = c.behind.reach.asks.filter((a) => (a.matches[0].ep.method ?? 'GET').toUpperCase() !== 'GET');
  const requests = changing.length ? changing : c.behind.reach.asks;
  const asked = [...new Set(requests.map((a) => addresses.doorOf.get(a.matches[0].ep.id) ?? a.matches[0].ep.id))].sort();
  // whether it happens every time may depend on what is on screen; what can happen may not differ
  const does = effectsOf(cx, c, addresses).map((e) => `${e.kind}:${e.target ?? `${e.ref.path}:${e.ref.line}`}`).sort();
  if (asked.length) return `${side} asks ${asked.join(' ')} and does ${does.join(' ')}`;
  const { effects, notFollowed } = c.behind.reach;
  if (!effects.length || notFollowed.length || effects.some((e) => e.target === null)) return null;
  // "Add", "Delete" and "Clear all" may all save the same list: only the same function makes them one thing
  return `${side} does ${effects.map((e) => `${e.kind}:${e.target}`).sort().join(' ')} in ${startOf(c, cx)}`;
}

/** the function a control runs: the one it names, or the one its few own lines call, with the places where the effects are */
function startOf(c: Control, cx: DoorContext): string {
  const start = cx.handlers.startOf(c.ep);
  const name = typeof start === 'string' ? undefined : start.scope.symbol?.name;
  const own = name && !/ handler$/.test(name) ? name : null;
  const called = [...new Set(c.behind.reach.effects.map((e) => e.via[0] ?? ''))];
  const fn = own ?? (called.length === 1 && called[0] ? called[0] : c.ep.id);
  return `${fn} ${c.behind.reach.effects.map((e) => `${e.ref.path}:${e.ref.line}`).sort().join(' ')}`;
}

/** a handler that is only a name, and nothing in the project was found under it */
function notFound(cx: DoorContext, ep: EntryPoint, fact: ParsedUiHandler): Door['notFollowed'] {
  const start = cx.handlers.startOf(ep);
  if (fact.handlerSymbolId || fact.bodyRange || (typeof start !== 'string' && !start.inferred && start.scope.symbol?.name !== fact.componentName)) return [];
  const name = /^[\w$.]+$/.exec(fact.handlerText)?.[0];
  return [{ text: name ? `Where ${name}() is written was not found.` : 'What this starts was not found.', ref: refOf(ep.ref) }];
}

/** the control says what it does with its own text; a title or a text for screen readers describes a picture */
const OWN_TEXT = /^(text|value)$/;
const LONGEST_CLEAR_LABEL = 40;

/**
 * The clearest control first: with a complete text that names what happens, a button or form before a field, and the
 * shortest way to the effect. "Retry" or "OK" says nothing without what was tried before.
 */
function clearestFirst(group: Control[]): Control[] {
  const distance = (c: Control) => Math.min(99, ...c.behind.reach.effects.map((e) => e.via.length));
  const unclear = ({ isAction, fact }: Control): number[] => {
    const label = fact.label ?? '';
    return [isAction ? 0 : 1, label ? 0 : 1, saysLittle(label) ? 1 : 0, PRESSED.test(fact.control ?? '') ? 0 : 1, fact.labelPartial ? 1 : 0, label.includes(' / ') ? 1 : 0, label.length > LONGEST_CLEAR_LABEL ? 1 : 0, OWN_TEXT.test(fact.labelFrom ?? 'text') ? 0 : 1];
  };
  const keyed = group.map((c) => ({ c, key: [...unclear(c), c.behind.reach.asks.length, distance(c)] }));
  return keyed.sort((a, b) => a.key.map((x, i) => x - b.key[i]).find((x) => x !== 0) ?? 0).map(({ c }) => c);
}

/** texts that only make sense where they stand on the screen */
const LITTLE = new Set([
  'retry', 'try again', 'again', 'repeat', 'ok', 'okay', 'yes', 'no', 'done', 'next', 'back', 'previous', 'continue', 'confirm', 'cancel', 'close', 'skip', 'more', 'go', 'submit', 'reset', 'undo', 'dismiss',
  '再試一次', '重試', '重试', '再试一次', '重新整理', '確定', '确定', '確認', '确认', '好', '是', '否', '取消', '關閉', '关闭', '下一步', '上一步', '返回', '繼續', '继续', '跳過', '跳过', '略過', '完成', '更多', '提交',
]);
/** one that may say little in one case and more in another ("Skip / Finish lesson") counts as clear */
const saysLittle = (label: string): boolean => label.split(' / ').every((text) => LITTLE.has(text.trim().toLowerCase().replace(/[.!…。！]+$/, '')) || !/[\p{L}]{2}|[\u4e00-\u9fff]/u.test(text));

const TEXTS_IN_LABEL = 3;

const PRESSED = /^(button|form|a)$/;

/**
 * "Save key · Remove saved key · Save token · 4 more": what stands on the controls, when there is more than one text.
 * Controls without a text count as more, so that "Retry" never stands alone for a group it does not describe.
 */
function labelOf(controls: Control[]): { label: string; texts: number } | null {
  const named = controls.filter((c) => c.isAction && c.fact.label);
  const unnamed = controls.filter((c) => c.isAction && !c.fact.label).length;
  const textsOf = (list: Control[]) => [...new Set(list.map((c) => c.fact.label!))];
  const texts = textsOf(named);
  if (!texts.length) return null;
  const clear = named.filter((c) => !saysLittle(c.fact.label!));
  const pressed = clear.filter((c) => PRESSED.test(c.fact.control ?? ''));
  const shown = textsOf(pressed.length ? pressed : clear.length ? clear : named).slice(0, TEXTS_IN_LABEL);
  const more = texts.length - shown.length + unnamed;
  return { label: [...shown, ...(more > 0 ? [`${more} more`] : [])].join(' · '), texts: texts.length };
}

function actionDoor(cx: DoorContext, group: Control[], addresses: KnownAddresses, ids: Set<string>): UnrankedDoor {
  const controls = clearestFirst(group);
  const [main] = controls;
  const { fact, ep } = main;
  const asks = asksOf(group, main, addresses);
  const asked = asks.flatMap((a) => (a.doorId ? [addresses.byId.get(a.doorId)!] : []));
  const named = main.isAction ? labelOf(controls) : null;
  const plain = `action:${ep.ref.path}#${fact.label ?? fact.element ?? fact.event}`;
  const id = ids.has(plain) ? `${plain}:${ep.ref.startLine}${ids.has(`${plain}:${ep.ref.startLine}`) ? `-${ep.factIndex}` : ''}` : plain;
  ids.add(id);
  const own = mergeEffects(group.map((c) => c.behind.reach.effects));
  const effects = effectsOfAny(group.map((c) => effectsOf(cx, c, addresses)));
  const leftOut = effectsWithout(asked.flatMap((d) => d.effects), effects);
  return {
    id,
    kind: 'action',
    label: named?.label ?? (main.isAction ? main.place : capitalize(momentOf(main))),
    labelFrom: named ? 'screen-text' : 'literal',
    labelHint: named ? (named.texts > 1 ? 'texts of the controls that do this' : hintOf(fact)) : null,
    labelRef: { path: fact.labelPath ?? ep.ref.path, line: fact.labelLine ?? fact.line },
    literal: main.place,
    area: pageArea(ep.ref.path),
    answeredBy: [cx.answeredBy(ep)],
    usedBy: controls.map(usedBy),
    asks,
    guards: [],
    effects,
    ...(leftOut.length ? { leftOut } : {}),
    answers: [],
    notFollowed: uniqueByText([...(own.length || asks.length ? [] : notFound(cx, ep, fact)), ...main.behind.reach.notFollowed, ...asked.flatMap((d) => d.notFollowed)]),
    hidden: hiddenReason(cx, main, own.length > 0 || asks.length > 0),
  };
}

/**
 * What one control does: its own code, and what the server does for the requests it sends, when it sends them. What the
 * server does only for other values of a field the request sets (`{ kind: 'demo' }`) does not happen.
 */
function effectsOf(cx: DoorContext, c: Control, { doorOf, byId, versionsOf }: KnownAddresses): DoorEffect[] {
  const asked = c.behind.reach.asks.map((a) => {
    const door = byId.get(doorOf.get(a.matches[0].ep.id) ?? '');
    if (!door) return [];
    const sends = sentValues(cx, a.ref);
    const reached = sends.size ? versionEffects((versionsOf.get(door.id) ?? []).map((ep) => cx.effectsFor(ep, sends))) : door.effects;
    return a.sometimes ? onlySometimes(reached) : reached;
  });
  return mergeEffects([c.behind.reach.effects, ...asked]);
}

const LINES_OF_A_REQUEST = 4;

/** `postJson(url, { kind: 'demo', demoId })`: the fields of the request that are written as text where it is sent */
function sentValues(cx: DoorContext, ref: FactRef): Map<string, string> {
  const lines = Array.from({ length: LINES_OF_A_REQUEST }, (_, i) => cx.provider.lineText(ref.path, (ref.line ?? 0) + i) ?? '');
  const end = lines.findIndex((l) => /\)\s*[;,]?\s*$/.test(l));
  const text = lines.slice(0, end < 0 ? 1 : end + 1).join(' ');
  return pairsIn(text);
}

function asksOf(group: Control[], main: Control, { doorOf, byId }: KnownAddresses): Door['asks'] {
  const found = new Map<string, Door['asks'][number]>();
  const add = (m: RouteMatch) => {
    const doorId = doorOf.get(m.ep.id) ?? null;
    const literal = (doorId && byId.get(doorId)?.literal) || addressOf(m.ep);
    if (!found.has(literal)) found.set(literal, { doorId, literal });
  };
  for (const c of [main, ...group]) for (const a of c.behind.reach.asks) add(a.matches[0]);
  // what changes something says more than what is loaded again afterwards
  return [...found.values()].sort((a, b) => Number(a.literal.startsWith('GET ')) - Number(b.literal.startsWith('GET ')));
}

const HINTS: Record<NonNullable<ParsedUiHandler['labelFrom']>, string> = {
  text: 'text on the {}',
  value: 'text on the {}',
  label: 'text beside the {}',
  placeholder: 'text inside the empty {}',
  title: 'shown when the mouse rests on the {}',
  'aria-label': 'read aloud for the {} by a screen reader',
  alt: 'text of the picture on the {}',
};
const hintOf = (fact: ParsedUiHandler): string => HINTS[fact.labelFrom ?? 'text'].replace('{}', elementWord(fact));

function hiddenReason(cx: DoorContext, main: Control, works: boolean): UnrankedDoor['hidden'] {
  if (cx.isTooling(main.ep.ref.path)) return 'tooling';
  if (!main.isAction) return 'listener';
  if (!works) return 'screen-only';
  return main.fact.label ? null : 'unlabelled';
}

const uniqueByText = <T extends { text: string }>(list: T[]): T[] => list.filter((x, i) => list.findIndex((y) => y.text === x.text) === i);
