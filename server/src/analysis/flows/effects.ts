/**
 * What a way in changes, reads and contacts, read from its trace: complete, because a trace has no limit on steps.
 * Every effect names the line that has it and the functions that lead there, and says when it happens only under a
 * condition: in one arm of an `if`, after an error, in one of the classes the code picks while it runs, or in a node an
 * agent graph does not reach every time.
 */
import { happensEveryTime, OWN_FOLDER_FILES, type DoorEffect, type EffectKind, type FactRef } from '@codeatlas/shared';
import { resourceForAiProvider, resourceForUrl } from '../resources.js';
import { EveryWay, SENT } from './every-way.js';
import { displayUrl, plainUrl } from './match-route.js';
import type { RouteMatch } from './route-table.js';
import { capitalize, preview } from './text.js';
import { databaseChange, isUpkeep, sqlTable, sqlVerb } from './titles.js';
import { addressOfRequest, type TraceNode } from './trace.js';
import type { CallEvent, DataEvent, FactEvent, HttpEvent } from './types.js';
import type { Way } from './way.js';

export interface EffectOptions {
  /** addresses of this project that answer a request */
  answering: (ev: HttpEvent, path: string) => RouteMatch[];
  /** service a request goes to when its address is written somewhere else in the code */
  serviceAt?: (path: string, line: number) => string | null;
  /** what is certain on this way: what it rules out is left out */
  way: Way;
}

export interface Reach {
  effects: DoorEffect[];
  /** requests to the project's own server, in order; `sometimes` when each of them is sent only under a condition */
  asks: { matches: RouteMatch[]; ref: FactRef; sometimes?: true }[];
  notFollowed: { text: string; ref: FactRef }[];
}

/** what costs or changes most comes first */
const ORDER: EffectKind[] = ['asks-ai', 'deletes', 'saves', 'calls-service', 'sends-message', 'starts-program', 'browser-storage', 'opens-page', 'reads'];

export const inOrder = (effects: DoorEffect[]): DoorEffect[] => [...effects].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));

const LOCAL_MODEL = 'a model on this computer';

export function reachOf(roots: TraceNode[], options: EffectOptions): Reach {
  const collector = new ReachCollector(options);
  for (const root of roots) collector.add(root);
  return collector.result();
}

/** the same effect in two places is one effect */
export const effectKey = (e: Pick<DoorEffect, 'kind' | 'target' | 'ref'>): string => `${e.kind}|${e.target ?? `${e.ref.path}:${e.ref.line}`}`;

/** the same effect found twice on one way: it happens every time when one of the two does, in each server that has it */
export function joined(a: DoorEffect, b: DoorEffect): DoorEffect {
  const { sometimes: _, versions, ...rest } = a;
  const all = versions && b.versions ? [...new Set([...versions, ...b.versions])].sort() : undefined;
  const always = [a, b].filter((e) => !e.sometimes);
  const isSure = all ? all.every((v) => always.some((e) => e.versions!.includes(v))) : always.length > 0;
  return { ...rest, ...(isSure ? {} : { sometimes: true as const }), ...(all ? { versions: all } : {}) };
}

const askKey = (matches: RouteMatch[]): string => `ask|${matches[0].ep.id}`;

class ReachCollector {
  private readonly effects = new Map<string, DoorEffect>();
  private readonly asks: Reach['asks'] = [];
  private readonly notFollowed: Reach['notFollowed'] = [];
  private readonly picks = new Map<string, { what: string; ref: FactRef }[]>();
  /** effects and requests that happen every time, whatever the conditions on the way */
  private readonly always = new Set<string>();
  private readonly everyWay: EveryWay;

  constructor(private readonly options: EffectOptions) {
    this.everyWay = new EveryWay(options.way, (ev, node) => this.keyOf(ev, node, { path: node.scope.path, line: ev.line ?? node.scope.startLine }));
  }

  result(): Reach {
    for (const [key, e] of this.effects) if (!this.always.has(key)) this.effects.set(key, { ...e, sometimes: true });
    for (const a of this.asks) if (!this.always.has(askKey(a.matches))) a.sometimes = true;
    // the same kind of pick, again and again in one file, is one thing to know
    for (const [path, picks] of this.picks) {
      const [first] = picks;
      const text = picks.length === 1 ? `The code picks what to run here while it runs: ${first.what}` : `${picks.length} calls in ${path.split('/').pop()} are picked while the program runs, for example ${first.what}`;
      this.notFollowed.push({ text, ref: first.ref });
    }
    this.picks.clear();
    return { effects: inOrder([...this.effects.values()]), asks: this.asks, notFollowed: this.notFollowed };
  }

  add(root: TraceNode): void {
    for (const key of this.everyWay.of(root)) this.always.add(key);
    for (const { node, item } of this.options.way.items(root)) {
      if (item.kind === 'call' || item.ev.type === 'sent' || (item.kind === 'fact' && item.ev.type === 'http' && !this.options.way.isSent(node))) continue;
      const ref: FactRef = { path: node.scope.path, line: item.ev.line ?? node.scope.startLine };
      if (item.kind === 'lost') this.lost(item.ev, ref);
      else if (item.ev.type === 'dynamic') this.picks.set(ref.path, [...(this.picks.get(ref.path) ?? []), { what: preview(item.ev.description.replace(/^[^:]+:\s*/, ''), 120), ref }]);
      else if (item.ev.type !== 'http' || !this.ownRequest(item.ev, node, ref)) this.effect(item.ev, node, ref);
    }
  }

  private lost({ callee, visit, place }: CallEvent, ref: FactRef): void {
    if (visit) this.open(`The step ${visit.node.name} runs ${callee}, which could not be followed.`, place ?? ref);
    else this.open(`What ${callee}() runs is decided while the program runs.`, ref);
  }

  private open(text: string, ref: FactRef): void {
    if (!this.notFollowed.some((n) => n.text === text)) this.notFollowed.push({ text, ref });
  }

  /** true for a request that stays inside the project, and for one whose address is not written down */
  private ownRequest(ev: HttpEvent, node: TraceNode, ref: FactRef): boolean {
    if (this.serviceOf(ev, node, ref)) return false;
    const matches = this.options.answering(ev, ref.path);
    if (matches.length) this.asks.push({ matches, ref });
    else if (ev.url) this.open(`Who answers ${(ev.method ?? 'GET').toUpperCase()} ${displayUrl(ev.url).replace(/:param/g, '…')} was not found in this project.`, ref);
    else this.open('The address of this request is decided while the program runs.', ref);
    return true;
  }

  private serviceOf(ev: HttpEvent, node: TraceNode, ref: FactRef): string | null {
    return ev.service ?? resourceForUrl(plainUrl(addressOfRequest(ev, node)))?.name ?? this.options.serviceAt?.(ref.path, ev.line) ?? null;
  }

  private effect(ev: Exclude<FactEvent, { type: 'call' }>, node: TraceNode, ref: FactRef): void {
    const effect = this.kindOf(ev, node, ref);
    if (!effect) return;
    const key = effectKey({ ...effect, ref });
    const known = this.effects.get(key);
    if (!known || node.via.length < known.via.length) this.effects.set(key, { ...effect, ref, via: node.via });
  }

  /** the key an event has among the effects or the requests, without noting anything */
  private keyOf(ev: Exclude<FactEvent, { type: 'call' }>, node: TraceNode, ref: FactRef): string | null {
    if (ev.type === 'dynamic') return null;
    if (ev.type === 'sent') return SENT;
    if (ev.type === 'http' && !this.options.way.isSent(node)) return null;
    if (ev.type === 'http' && !this.serviceOf(ev, node, ref)) {
      const matches = this.options.answering(ev, ref.path);
      return matches.length ? askKey(matches) : null;
    }
    const effect = this.kindOf(ev, node, ref);
    return effect && effectKey({ ...effect, ref });
  }

  private kindOf(ev: Exclude<FactEvent, { type: 'call' }>, node: TraceNode, ref: FactRef): Pick<DoorEffect, 'kind' | 'target'> | null {
    switch (ev.type) {
      case 'data':
        return dataEffect(ev);
      case 'ai':
        return { kind: 'asks-ai', target: ev.runsLocally ? LOCAL_MODEL : (resourceForAiProvider(ev.provider)?.name ?? ev.provider) };
      case 'http':
        return { kind: 'calls-service', target: this.serviceOf(ev, node, ref) };
      case 'messaging':
        return ev.kind === 'publish' ? { kind: 'sends-message', target: ev.channel } : null;
      case 'process':
        return { kind: 'starts-program', target: ev.script ?? ev.program };
      case 'open':
        return { kind: 'opens-page', target: ev.target };
      default:
        return null;
    }
  }
}

/** `voice:${id}` -> "voice:…": the part that is filled in while running has no value to show; a name that is all filled in is none */
export const withoutNames = (target: string | null): string | null => {
  const shown = target?.replace(/\$?\{[^{}]*\}/g, '…') ?? null;
  return shown && /[\p{L}\p{N}]/u.test(shown.replace(/…/g, '')) ? shown : null;
};

function dataEffect(ev: DataEvent): Pick<DoorEffect, 'kind' | 'target'> | null {
  if (isUpkeep(ev)) return null;
  const target = databaseChange(ev.statement) ? null : withoutNames(ev.target ?? sqlTable(ev.statement));
  if (/^(local|session)Storage$|^indexedDB$/i.test(ev.via)) return { kind: 'browser-storage', target };
  const verb = sqlVerb(ev.statement);
  if (ev.deletes || verb === 'delete') return { kind: 'deletes', target };
  if (ev.access === 'write' || (verb !== null && verb !== 'select')) return { kind: 'saves', target };
  return ev.access === 'read' || verb === 'select' ? { kind: 'reads', target } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------------------------------------------

/** what is done every time, and the same when it happens only under a condition */
const WORDS: Record<EffectKind, [string, string]> = {
  'asks-ai': ['asks an AI model', 'can ask an AI model'],
  deletes: ['deletes data', 'can delete data'],
  saves: ['saves data', 'can save data'],
  'calls-service': ['contacts an outside service', 'can contact an outside service'],
  'sends-message': ['sends a message', 'can send a message'],
  'starts-program': ['starts another program', 'can start another program'],
  'browser-storage': ['remembers something in the browser', 'can remember something in the browser'],
  'opens-page': ['opens another page', 'can open another page'],
  reads: ['reads data', 'can read data'],
};
const MAX_WORDS = 3;

/** what leaves this computer first, then what changes data; a model on this computer after that */
const SENTENCE_ORDER = ['ai-online', 'calls-service', 'deletes', 'saves', 'sends-message', 'ai-here', 'starts-program', 'browser-storage', 'opens-page', 'reads'] as const;
type Part = (typeof SENTENCE_ORDER)[number];

const partOf = (e: DoorEffect): Part => (e.kind === 'asks-ai' ? (e.target === LOCAL_MODEL ? 'ai-here' : 'ai-online') : e.kind);

/** "Asks Claude (Anthropic), contacts sec.gov and saves data."; null when nothing is read, changed or contacted */
export function effectSentence(effects: DoorEffect[], programsFirst = false): string | null {
  const found = new Set(effects.map(partOf));
  const order: Part[] = programsFirst ? ['starts-program', ...SENTENCE_ORDER] : [...SENTENCE_ORDER];
  const parts = [...new Set(order)].filter((k) => found.has(k) && (k !== 'reads' || found.size === 1)).slice(0, MAX_WORDS);
  const phrases = parts.map((part) => {
    const all = effects.filter((e) => partOf(e) === part);
    const names = [...new Set(all.map((e) => e.target))];
    const [named] = names;
    const shown = part === 'ai-online' || (part === 'calls-service' && names.length === 1 && named) ? all.filter((e) => e.target === named) : all;
    const sometimes = !happensEveryTime(shown, effects);
    if (part === 'ai-here') return sometimes ? 'can run an AI model on this computer' : 'runs an AI model on this computer';
    if (part === 'ai-online') return `${sometimes ? 'can ask' : 'asks'} ${named ?? 'an AI model'}`;
    if (part === 'calls-service' && names.length === 1 && named) return `${sometimes ? 'can contact' : 'contacts'} ${named}`;
    // files of the app itself, such as an updater replaces: not the person's data
    if ((part === 'deletes' || part === 'saves') && names.every((n) => n === OWN_FOLDER_FILES)) return `${WORDS[part][sometimes ? 1 : 0].replace(/ data$/, '')} ${OWN_FOLDER_FILES}`;
    return WORDS[part][sometimes ? 1 : 0];
  });
  if (!phrases.length) return null;
  return `${capitalize(phrases.length > 1 ? `${phrases.slice(0, -1).join(', ')} and ${phrases.at(-1)}` : phrases[0])}.`;
}

