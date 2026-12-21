/**
 * What a function does every time it runs, whatever the conditions on the way: on every way through its code that does
 * not end with an error. The effects of a door and the steps of its list ask the same question here, each for what they
 * call the same thing.
 */
import type { GraphRun } from './graph-runs.js';
import type { Entry } from './structure.js';
import type { TraceItem, TraceNode } from './trace.js';
import type { CallEvent, FactEvent, HttpEvent } from './types.js';
import type { Way } from './way.js';

/** the name of what an event does; two events with one name do the same. Null when it is not worth a word */
export type KeyOf = (ev: Exclude<FactEvent, CallEvent>, node: TraceNode) => string | null;

/** the request inside a helper that is handed its address */
export const SENT = 'sent';

export class EveryWay {
  private readonly known = new Map<TraceNode, Set<string>>();

  constructor(private readonly way: Way, private readonly keyOf: KeyOf) {}

  /** the keys of everything a function does every time it runs */
  of(node: TraceNode): Set<string> {
    const known = this.known.get(node);
    if (known) return known;
    this.known.set(node, new Set()); // a function that calls itself adds nothing
    const found = this.in(node, node.entries);
    this.known.set(node, found);
    return found;
  }

  private in(node: TraceNode, entries: Entry<TraceItem>[]): Set<string> {
    const out = new Set<string>();
    const add = (keys: Iterable<string>) => {
      for (const k of keys) out.add(k);
    };
    /** one call per class the code can pick: only what every one of them does happens every time */
    const picked = new Map<string, Set<string>[]>();
    /** what each node of an agent graph does every time it runs */
    const visited = new Map<GraphRun, Map<string, Set<string>>>();
    for (const { entry: e, unless, event } of this.way.inOrder(node, entries)) {
      // `if (cached) return cached;`: what follows happens only on the other way
      if (unless.length || event) continue;
      if (e.t === 'cond') {
        add(this.in(node, e.pre));
        const outcomes = this.way.outcomes(node, e.cond);
        const taken = outcomes.indexOf(true);
        // a side that stops with an error is no other way of the work
        const arms = taken >= 0 ? [e.arms[taken]] : e.arms.filter((_, i) => outcomes[i] === null && this.way.endOf(node, e, i) !== 'error');
        if (taken < 0 && this.way.isFork(node, e)) {
          // `if (a) { save(); return; } save();`: both ways save, one of them in what follows
          const rest = this.in(node, entries.slice(entries.indexOf(e) + 1));
          const onArm = (a: (typeof arms)[number]) => (this.way.endOf(node, e, e.arms.indexOf(a)) === 'leaves' ? this.in(node, a.body) : new Set([...this.in(node, a.body), ...rest]));
          add(inAll([...arms.map(onArm), ...(e.cond.exhaustive ? [] : [rest])]));
          break;
        }
        if ((taken >= 0 || e.cond.exhaustive) && arms.length) add(inAll(arms.map((a) => this.in(node, a.body))));
      } else if (e.t === 'try') {
        add(this.in(node, e.body));
        add(this.in(node, e.fin));
      } else if (e.item.kind === 'call') {
        const called = e.item.body ?? e.item.seen;
        const keys = called ? this.of(called) : new Set<string>();
        const { choice, visit, onlyWhen } = e.item.ev;
        if (onlyWhen) continue;
        if (visit) {
          visited.set(visit.run, (visited.get(visit.run) ?? new Map<string, Set<string>>()).set(visit.node.name, keys));
          continue;
        }
        if (!this.way.canRun(e.item)) continue;
        if (choice) picked.set(`${choice.by}@${choice.line}`, [...(picked.get(`${choice.by}@${choice.line}`) ?? []), keys]);
        else add(keys);
      } else if (e.item.kind === 'fact') {
        const { ev } = e.item;
        const key = ev.type === 'http' && ev.onlyWhen ? null : this.keyOf(ev, node);
        if (key && !(ev.type === 'http' && this.helperThatMayNotSend(ev, entries))) out.add(key);
      }
    }
    for (const options of picked.values()) add(inAll(options));
    for (const [run, nodes] of visited) {
      const keys = new Set([...nodes.values()].flatMap((k) => [...k]));
      add([...keys].filter((k) => run.everyWay((name) => nodes.get(name)?.has(k) === true)));
    }
    return out;
  }

  /** `getJson(url)` that looks for a stored answer first: the helper that does not send the request every time; null for any other request */
  helperThatMayNotSend(ev: HttpEvent, entries: Entry<TraceItem>[]): TraceNode | null {
    const call = ev.wrapper ? callsIn(entries).find((item) => item.ev.line === ev.line && item.target.id === ev.wrapper) : undefined;
    const helper = call && (call.body ?? call.seen);
    return helper && [...this.way.items(helper)].some(({ item }) => item.kind === 'fact' && item.ev.type === 'sent') && !this.of(helper).has(SENT) ? helper : null;
  }
}

/** the calls of a function, also those behind its checks */
function callsIn(entries: Entry<TraceItem>[]): Extract<TraceItem, { kind: 'call' }>[] {
  return entries.flatMap((e) => {
    if (e.t === 'item') return e.item.kind === 'call' ? [e.item] : [];
    return e.t === 'cond' ? [...callsIn(e.pre), ...e.arms.flatMap((a) => callsIn(a.body)), ...callsIn(e.unknown)] : [...callsIn(e.body), ...e.catches.flatMap((c) => callsIn(c.body)), ...callsIn(e.fin)];
  });
}

/** what is in every one of the sets */
function inAll(sets: Set<string>[]): Set<string> {
  const [first, ...rest] = sets;
  return new Set([...(first ?? [])].filter((k) => rest.every((s) => s.has(k))));
}
