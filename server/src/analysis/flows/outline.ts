/**
 * A trace as a plain list: what starts it, what it checks, reads, saves, sends and answers, and the functions that
 * lead there. Functions that only prepare values are left out and counted. Texts are copied from the code (function,
 * table, file, condition, message); nothing is rephrased.
 *
 * Steps are one list. What happens inside a node of an agent graph, and each of several ways of which only one is taken,
 * has a level below the step it belongs to.
 */
import type { DoorStep, FactRef, StepWord } from '@codeatlas/shared';
import { resourceForAiProvider, resourceForUrl } from '../resources.js';
import { allOf, armCondition, classCheck, opposite } from './conditions.js';
import { withoutNames } from './effects.js';
import { EveryWay, SENT } from './every-way.js';
import { displayUrl, plainUrl } from './match-route.js';
import { caughtBy, leaves, type ArmInfo, type CondEntry, type CondInfo, type Entry, type TryEntry } from './structure.js';
import { preview, statusPhrase } from './text.js';
import { databaseChange, errorName, isPlainExit, isUpkeep, sqlTable, sqlVerb } from './titles.js';
import { addressOfRequest, type TraceItem, type TraceNode } from './trace.js';
import type { CallEvent, DataEvent, FactEvent, FactProvider, HttpEvent, KnownPick, ResponseEvent } from './types.js';
import type { Reached, Way, WayOut } from './way.js';

export interface Outline {
  steps: DoorStep[];
  helperSteps: number;
}

export interface OutlineStart {
  /** what starts it, as a person would see or type it */
  text: string;
  ref: FactRef;
}

export interface OutlineOptions {
  /** address of this project that answers a request ("POST /api/tasks"), or null */
  answeredBy: (ev: HttpEvent, path: string) => string | null;
  /** the framework sends what the handler returns */
  returnsAnswer: boolean;
  /** what is certain on this way: what it rules out is no step */
  way: Way;
}

/** text of a step whose file is put together while the program runs; the place is filled in when it is known */
export const PLACE_AT_RUNTIME = 'a file whose place is decided while it runs';
export const DATA_AT_RUNTIME = 'data chosen while it runs';
const AFTER_ERROR = 'an error happened';
/** `Base.metadata.create_all`: every table the code describes is made (or removed) at once */
const WHOLE_DATABASE = /^[\w.]+\.(create_all|drop_all)$/;

/** other classes a call could be made on that are worth a line although they do nothing to tell */
const MAX_QUIET_WAYS = 6;
const MAKES_AN_OBJECT = /^(constructor|__init__|__post_init__)$/;
/** names of functions that hand something back and are still a check; build() can refuse as well */
const CHECK_NAME = /^_*(check|parse|validate|verify|require|assert|ensure|guard|enforce|must|is|can|has)(?![a-z])|valid|OrThrow$|_or_(raise|fail)$/;

/** the steps being collected belong to a step above them */
interface Inside {
  level: number;
  /** conditions that are said at that step or above it */
  said: string[];
  /** which of several ways */
  way?: DoorStep['way'];
  /** what is picked there: the other calls on it are the other ways of the same pick */
  receiver?: string;
}

/** something the code does, with what it needs */
interface Work extends Pick<DoorStep, 'word' | 'text' | 'again'> {
  ref: FactRef;
  when: string[];
  /** the same for each place where it happens */
  needs: string[][];
}

type FactItem = Extract<TraceItem, { kind: 'fact' }>;
type CallItem = Extract<TraceItem, { kind: 'call' }>;
type Outcome = DoorStep['canGoWrong'][number];

export function outlineOf(p: FactProvider, start: OutlineStart, roots: TraceNode[], options: OutlineOptions): Outline {
  return new OutlineBuilder(p, options).build(start, roots);
}

class OutlineBuilder {
  private readonly steps: DoorStep[] = [];
  private helpers = 0;
  private readonly telling = new Map<TraceNode, boolean>();
  private readonly acting = new Map<TraceNode, boolean>();
  /** functions called directly by the way in, or by a node of a graph: everything they do is worth a line there */
  private readonly direct = new Map<TraceNode, Set<string>>();
  private readonly around: Inside[] = [];
  /** what each thing that is listed needs, at every place where it is */
  private readonly told = new Map<string, string[][]>();

  private readonly way: Way;
  private readonly everyWay: EveryWay;

  constructor(private readonly p: FactProvider, private readonly options: OutlineOptions) {
    this.way = options.way;
    this.everyWay = new EveryWay(options.way, (ev, node) => {
      if (ev.type === 'sent') return SENT;
      const work = this.worded(node, ev);
      return work && keyOf({ ...work, ref: { path: node.scope.path, line: ev.line } });
    });
  }

  build(start: OutlineStart, roots: TraceNode[]): Outline {
    this.add('Starts here', start.text, start.ref, start.ref.path, []);
    for (const root of roots) {
      this.direct.set(root, new Set());
      this.sequence(root, root.entries, [], null);
      this.impliedAnswer(root);
    }
    return { steps: eachOnce(this.steps).map((s, i) => ({ ...s, id: `step-${i + 1}` })), helperSteps: this.helpers };
  }

  private add(word: StepWord, text: string, ref: FactRef | null, place: string, when: string[], more: Partial<DoorStep> = {}): DoorStep {
    const inside = this.around.at(-1);
    const nested = inside && { level: inside.level, whenInside: conditionText(when.filter((c) => !inside.said.includes(c) && c !== inside.way?.when)), ...(inside.way ? { way: inside.way } : {}) };
    const step: DoorStep = { id: '', word, text, ref, place, when: conditionText(when), canGoWrong: [], decidedWhileRunning: [], ...nested, ...more };
    this.steps.push(step);
    this.told.set(keyOf(step), [...(this.told.get(keyOf(step)) ?? []), when]);
    return step;
  }

  /** collects steps one level below the last one; `when` is what is said there */
  private below(when: string[], collect: (own: Inside) => void, receiver?: string): void {
    const own: Inside = { level: (this.around.at(-1)?.level ?? 0) + 1, said: when, receiver };
    this.around.push(own);
    collect(own);
    this.around.pop();
  }

  /** FastAPI, Flask or Fastify answer with what the handler returns */
  private impliedAnswer(root: TraceNode): void {
    const { scope } = root;
    const isWritten = (s: DoorStep) => s.word === 'Answers' && (s.when === null || (s.ref?.path === scope.path && s.ref.line === scope.endLine));
    if (!this.options.returnsAnswer || this.steps.some(isWritten)) return;
    this.add('Answers', scope.symbol && /^[\w$]+$/.test(scope.name) ? `what ${scope.name}() returns` : 'what the function returns', { path: scope.path, line: scope.endLine }, scope.path, []);
  }

  // ------------------------------------------------------------------------------------------------------------
  // Sequence
  // ------------------------------------------------------------------------------------------------------------

  /** `inside` is the step of the function whose checks and errors belong to it; null in the function that starts it all */
  private sequence(node: TraceNode, entries: Entry<TraceItem>[], before: string[], inside: DoorStep | null): void {
    const list = [...this.way.inOrder(node, entries)];
    for (let i = 0; i < list.length; i++) {
      const { entry: e } = list[i];
      const when = [...before, ...needsBefore(list[i], (condition, line) => this.spelled(node, condition, line))];
      if (e.t === 'cond') {
        if (!this.pickedByClass(node, e, when, inside)) this.conditional(node, e, when, inside);
      } else if (e.t === 'try') this.attempt(node, e, when, inside);
      else if (e.item.kind === 'lost') this.lost(node, e.item.ev, when);
      else if (e.item.kind === 'fact') this.fact(node, e.item.ev, when, inside);
      else if (e.item.ev.visit) this.visit(e.item, when);
      else if (e.item.ev.choice) {
        const ways = [e.item];
        for (let next = list[i + 1]?.entry; next?.t === 'item' && next.item.kind === 'call' && isSamePick(next.item.ev, e.item.ev); next = list[i + 1]?.entry) {
          ways.push(next.item);
          i++;
        }
        const possible = ways.filter((w) => this.way.canRun(w));
        if (possible.length > 1) this.pick(node, possible, when);
        else if (possible.length) this.call(node, possible[0], when, inside);
      } else if (this.way.canRun(e.item)) this.call(node, e.item, when, inside);
    }
  }

  private call(node: TraceNode, item: CallItem, before: string[], inside: DoorStep | null): void {
    const { body, ev, target } = item;
    const when = ev.onlyWhen ? [...before, ev.onlyWhen] : before;
    const direct = this.direct.get(node);
    const isNew = direct !== undefined && !direct.has(target.id);
    direct?.add(target.id);
    if (!body) return this.again(node, isNew, item, when);
    if (!this.tells(body)) {
      this.helpers += 1 + this.countCalls(body);
      // it can still read something the list only knows under a condition: `call(effort or settings())` reads it again inside
      return this.listed(this.worksOf([{ node: body, when: [] }], when, 'new reads'), when);
    }
    const only = direct && !this.around.length ? null : this.onlyFact(body);
    if (only) {
      // functions that do nothing but lead to one read add nothing to "reads the file"
      this.helpers += 1 + this.countCalls(body);
      this.fact(only.node, only.ev, [...when, ...only.when], inside);
      return;
    }
    const request = inside?.word.startsWith('Asks') ? inside : this.requestSentBy(node, item);
    if (request) {
      // the helper that sends a request: its checks belong to the request
      this.helpers++;
      this.sequence(body, body.entries, when, request);
      return;
    }
    const later = body.background && !node.background;
    this.sequence(body, body.entries, when, this.functionStep(item, when, later ? 'Continues in the background' : this.isCheckOnly(body) ? 'Checks' : 'Runs'));
  }

  private functionStep({ body, seen, target }: CallItem, when: string[], word: StepWord): DoorStep {
    const scope = (body ?? seen)?.scope ?? target;
    const ref: FactRef = scope.isModule ? { path: scope.path, line: 1 } : { path: scope.path, line: target.startLine, endLine: target.endLine };
    return this.add(word, callText(target.qualifiedName, scope.name), ref, scope.path, when);
  }

  /** a node of an agent graph: always a step, under its own name, with what it does one level below */
  private visit(item: CallItem, before: string[]): void {
    const { ev, body, target } = item;
    const { step, when } = this.nodeStep(ev, { path: target.path, line: target.startLine, endLine: target.endLine }, before);
    if (body) this.direct.set(body, new Set());
    this.below(when, () => this.insideOf(item, when, step));
  }

  /** what a function does, or in short when it was followed before */
  private insideOf({ body, seen }: CallItem, when: string[], step: DoorStep): void {
    if (body) this.sequence(body, body.entries, when, step);
    else if (seen) this.listed(this.worksOf([{ node: seen, when: [] }], when, 'new reads'), when);
  }

  private nodeStep({ visit }: CallEvent, ref: FactRef, before: string[]): { step: DoorStep; when: string[] } {
    const { node, next, pickedBy, open, when: condition } = visit!;
    const when = condition ? [...before, condition] : before;
    return { step: this.add('Runs', node.name, ref, ref.path, when, { graph: { next, pickedBy, ...(open ? { open } : {}) } }), when };
  }

  /** the step of the request this helper was called for */
  private requestSentBy(node: TraceNode, { ev, target }: CallItem): DoorStep | null {
    const sent = this.p.events(node.scope.id).some((e) => e.type === 'http' && e.line === ev.line && e.wrapper === target.id);
    return (sent && [...this.steps].reverse().find((s) => s.word.startsWith('Asks') && s.ref?.path === node.scope.path && s.ref.line === ev.line)) || null;
  }

  /**
   * A function called once more is named again, with what it changes, asks an AI and contacts: that may happen under
   * another condition here. What it reads is left out, unless the list says so far that it reads under a condition this
   * call does not need. Directly behind the way in, every call that matters is named, whatever was read before.
   */
  private again(node: TraceNode, isNew: boolean, item: CallItem, when: string[]): void {
    const { seen } = item;
    if (!seen) return;
    let around: TraceNode | null = node;
    while (around && around !== seen) around = around.parent;
    const isNamed = (this.acts(seen) || (isNew && this.tells(seen))) && !this.onlyFact(seen);
    if (isNamed) this.functionStep(item, when, 'Runs');
    // a function that calls itself does what the list is just telling
    if (!around) this.listed(this.worksOf([{ node: seen, when: [] }], when, isNamed ? 'changes' : isNew ? 'all' : 'new reads'), when);
  }

  private listed(works: Work[], when: string[]): void {
    for (const w of works) {
      this.add(w.word, w.text, w.ref, w.ref.path, [...when, ...w.when], w.again ? { again: true } : {});
      this.told.set(keyOf(w), [...(this.told.get(keyOf(w)) ?? []), ...w.needs.map((n) => [...when, ...n])]);
    }
  }

  /**
   * What functions that were followed before do and that has to be said again, each thing once, with what it needs
   * there: nothing when it happens on every way through them. `which`: what they change, ask or contact, with the reads
   * that always happen in them but were only said under another condition; also the other reads nothing was said about
   * under this condition; or all of it.
   */
  private worksOf(functions: { node: TraceNode; when: string[] }[], before: string[], which: 'changes' | 'new reads' | 'all' = 'changes'): Work[] {
    const found = new Map<string, Omit<Work, 'when'>>();
    for (const { node: root, when } of functions) {
      const always = this.everyWay.of(root);
      for (const { node, item } of this.way.items(root)) {
        if (item.kind !== 'fact') continue;
        const work = this.worded(node, item.ev);
        if (!work || !(REPEATED.has(work.word) || work.word === 'Reads' || (which !== 'changes' && work.word !== 'Could not be followed'))) continue;
        const ref: FactRef = { path: node.scope.path, line: item.ev.line };
        const key = keyOf({ ...work, ref });
        const known = found.get(key) ?? { ...work, ref, needs: [] };
        found.set(key, known);
        known.needs.push([...when, ...(always.has(key) ? [] : [...this.neededFor(key, root, item), ...this.neededToSend(node, item.ev)])]);
      }
    }
    const names = functions.map((f) => callText(f.node.scope.qualifiedName, f.node.scope.name));
    const undecided = `one of several checks in ${names.length === 1 ? names[0] : 'them'} says so`;
    const works = [...found].flatMap(([key, work]): Work[] => {
      const isEverywhere = functions.length > 1 && functions.every((f) => this.everyWay.of(f.node).has(key));
      const isTold = (need: string[]) => (this.told.get(key) ?? []).some((earlier) => earlier.every((c) => before.includes(c) || need.includes(c)));
      const when = isEverywhere ? [] : (commonNeed(work.needs) ?? [undecided]);
      const isKnown = work.word === 'Reads' && which !== 'all' && (work.needs.every(isTold) || (which === 'changes' && when.length > 0));
      return isKnown ? [] : [{ ...work, when }];
    });
    if (names.length > 1) return works;
    // a function that saves ten things is not listed twice: one line says that all of it happens again
    return [...new Set(works.map((w) => w.word))].flatMap((word): Work[] => {
      const same = works.filter((w) => w.word === word);
      if (same.length <= MAX_REPEATED || !(word in SAME_AGAIN) || (word === 'Reads' && which !== 'changes')) return same;
      const needs = same.some((w) => !w.when.length) ? [[]] : same.flatMap((w) => w.needs);
      return [{ word, text: `what ${names[0]} ${SAME_AGAIN[word]}, listed further up`, ref: same[0].ref, needs, when: commonNeed(needs) ?? [undecided], again: true }];
    });
  }

  // ------------------------------------------------------------------------------------------------------------
  // One of several ways
  // ------------------------------------------------------------------------------------------------------------

  /** a call that runs one of several functions: what is picked, and one level below each way with what it needs */
  private pick(node: TraceNode, ways: CallItem[], when: string[]): void {
    const tells = ({ body, seen }: CallItem) => (body ? this.tells(body) : seen !== null && this.acts(seen));
    const before = ways.flatMap((w) => (!w.body && w.seen ? [{ node: w.seen, when: [wayText(w.ev)] }] : []));
    if (!ways.some(tells)) {
      this.helpers += ways.reduce((n, { body }) => n + (body ? 1 + this.countCalls(body) : 0), 0);
      return this.listed(this.worksOf(before, when, 'new reads'), when);
    }
    const shown = ways.filter((w) => ways.length <= MAX_QUIET_WAYS || tells(w));
    const { by, receiver, line, options, known } = ways[0].ev.choice!;
    const outer = this.around.at(-1);
    // `if isinstance(system, Agent): ... else: system.answer()`: the ways behind the else belong to the same pick
    if (outer?.receiver === receiver) return this.eachWay(shown, outer);
    const step = this.pickStep(node, known, `${by}()`, line, options, when);
    // all of them were shown further up: what they do is said in short
    if (ways.every((w) => !w.body)) return this.listed(this.worksOf(before, when), when);
    step.ways = shown.length;
    this.below(when, (own) => this.eachWay(shown, own), receiver);
  }

  private eachWay(ways: CallItem[], own: Inside): void {
    for (const item of ways) {
      const here = this.nextWay(own, wayText(item.ev));
      const step = this.functionStep(item, here, 'Runs');
      this.below(here, () => this.insideOf(item, here, step));
    }
  }

  private nextWay(own: Inside, when: string): string[] {
    own.way = { number: (own.way?.number ?? 0) + 1, when };
    return [...own.said, when];
  }

  /** the value that decides, or that it could not be found; the options the code names beside it */
  private pickStep(node: TraceNode, known: KnownPick | undefined, call: string, line: number, options: string[], when: string[]): DoorStep {
    return this.add(known ? 'Checks' : 'Could not be followed', known?.by ?? call, { path: node.scope.path, line }, node.scope.path, when, { decidedWhileRunning: options });
  }

  /** `if isinstance(system, Agent): ... else: ...` behind `system = build_system(name)`: what picks is the name */
  private pickedByClass(node: TraceNode, e: CondEntry<TraceItem>, when: string[], inside: DoorStep | null): boolean {
    const check = e.arms.length === 2 && e.cond.exhaustive ? classCheck(e.cond.condition) : null;
    const known = check && this.p.pickOf?.(node.scope.id, check.receiver, e.cond.line);
    const needs = known?.when.get(check!.cls);
    if (!check || !known || !needs || known.when.size < 2 || !e.arms.some((a) => this.entriesTell(node, a.body))) return false;
    this.sequence(node, e.pre, when, inside);
    const step = this.pickStep(node, known, '', e.cond.line, [...known.when.keys()], when);
    const others = [...known.when].filter(([cls]) => cls !== check.cls);
    const otherwise = (others.length === 1 && others[0][1]) || armCondition(e.cond, 1);
    this.below(when, (own) => {
      this.sequence(node, e.arms[0].body, this.nextWay(own, needs), inside);
      const left = e.arms[1].body;
      const isPick = left.every((x) => x.t === 'item' && x.item.kind === 'call' && x.item.ev.choice?.receiver === check.receiver);
      this.sequence(node, left, isPick ? when : this.nextWay(own, otherwise), inside);
      step.ways = own.way!.number;
    }, check.receiver);
    return true;
  }

  private lost(node: TraceNode, ev: CallEvent, when: string[]): void {
    if (ev.visit) {
      const { when: here } = this.nodeStep(ev, ev.place!, when);
      return this.below(here, () => void this.add('Could not be followed', ev.callee, ev.place!, ev.place!.path, here));
    }
    const options = (ev.candidates ?? []).flatMap((id) => this.p.scope(id)?.qualifiedName ?? []);
    this.add('Could not be followed', `${ev.callee}()`, { path: node.scope.path, line: ev.line ?? node.scope.startLine }, node.scope.path, when, { decidedWhileRunning: options });
  }

  private conditional(node: TraceNode, e: CondEntry<TraceItem>, when: string[], inside: DoorStep | null): void {
    this.sequence(node, e.pre, when, inside);
    const ref: FactRef = { path: node.scope.path, line: e.cond.line };
    const outcomes = this.way.outcomes(node, e.cond);
    // `if (!ok) throw ...; else save();`: every way that does not end in an error goes through the other side
    const goOn = e.arms.flatMap((_, i) => (outcomes[i] !== false && this.way.endOf(node, e, i) !== 'error' ? [i] : []));
    for (const [i, { arm, body }] of e.arms.entries()) {
      if (outcomes[i] === false) continue;
      if (outcomes[i] || (e.cond.exhaustive && goOn.length === 1 && goOn[0] === i)) {
        this.sequence(node, body, when, inside);
        continue;
      }
      const stop = this.stopOf(node, i === 0 ? e.cond : null, arm, body);
      if (stop && inside) inside.canGoWrong.push(...fresh(inside, stop));
      else if (stop) this.add('Checks', this.spelled(node, armCondition(e.cond, i), e.cond.line), ref, node.scope.path, when, { canGoWrong: stop });
      else this.sequence(node, body, [...when, this.spelled(node, armCondition(e.cond, i), e.cond.line)], inside);
    }
    if (e.unknown.length) this.sequence(node, e.unknown, [...when, `${e.cond.condition} decides`], inside);
  }

  /**
   * `if (!ok) return` after `const ok = await confirmDialog(...)`: the condition is what that call returned. The question
   * box of the browser (`confirm()`) is said in words.
   */
  private spelled(node: TraceNode, condition: string, line: number): string {
    const [, not, name] = /^(!\s*|not\s+)?([A-Za-z_$][\w$]*)$/.exec(condition.trim()) ?? [];
    if (!name || !this.p.lineText) return condition;
    const assigned = new RegExp(`(?:^|[\\s(,])${name.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=(?!=)\\s*(.*)$`);
    for (let n = line - 1; n >= Math.max(node.scope.startLine, line - LOOK_BACK); n--) {
      const value = assigned.exec(this.p.lineText(node.scope.path, n) ?? '')?.[1].trim();
      if (value === undefined) continue;
      // only a call and nothing else: `confirmDialog({`, `confirm("Delete?")`, not `str(code).strip()`
      const [head, call] = /^(?:await\s+)?((?:window\.)?[A-Za-z_$][\w$.]*)\s*\(/.exec(value) ?? [];
      if (!head || !call || !onlyTheCall(value.slice(head.length))) return condition;
      if (/^(window\.)?confirm$/.test(call)) return not ? 'the person does not press OK in the question box of the browser' : 'the person presses OK in the question box of the browser';
      return `${not ? (not.startsWith('!') ? '!' : 'not ') : ''}${call}()`;
    }
    return condition;
  }

  private attempt(node: TraceNode, e: TryEntry<TraceItem>, when: string[], inside: DoorStep | null): void {
    const before = this.steps.length;
    this.sequence(node, e.body, when, inside);
    const concerned = this.steps[before] ?? inside;
    for (const c of e.catches) {
      const answer = this.answersIn(node, c.body)[0];
      const ref: FactRef = { path: node.scope.path, line: answer?.line ?? c.region.catchLine };
      if (answer && concerned) concerned.canGoWrong.push(...fresh(concerned, [{ text: `If something here fails: ${answerText(answer)}`, ref }]));
      const rest = c.body.filter((x) => !(x.t === 'item' && x.item.ev.line === answer?.line));
      this.sequence(node, rest, [...when, `${AFTER_ERROR}${c.region.types ? ` (${c.region.types.join(' or ')})` : ''}`], inside);
    }
    this.sequence(node, e.fin, when, inside);
  }

  // ------------------------------------------------------------------------------------------------------------
  // Single facts
  // ------------------------------------------------------------------------------------------------------------

  /** what an event does in the words of the list; null for one that is no work: a check, an answer, an error */
  private worded(node: TraceNode, ev: FactItem['ev']): Pick<DoorStep, 'word' | 'text'> | null {
    switch (ev.type) {
      case 'data': {
        const word = dataWord(ev);
        return word && { word, text: dataText(ev) };
      }
      case 'http': {
        if (!this.way.isSent(node)) return null;
        const own = this.options.answeredBy(ev, node.scope.path);
        const service = ev.service ?? resourceForUrl(plainUrl(addressOfRequest(ev, node)))?.name;
        if (service) return { word: 'Asks an outside service', text: service };
        if (!own && !ev.url) return { word: 'Could not be followed', text: 'a request whose address is decided while it runs' };
        return { word: 'Asks', text: own ?? `${(ev.method ?? 'GET').toUpperCase()} ${displayUrl(ev.url!).replace(/:param/g, '…')}` };
      }
      case 'ai':
        return { word: 'Asks AI', text: aiText(ev) };
      case 'messaging':
        return ev.kind === 'publish' ? { word: 'Continues in the background', text: ev.channel ? `message "${ev.channel}"` : 'a message' } : null;
      case 'process':
        return { word: 'Runs', text: ev.command ?? ev.program ?? 'a program chosen while it runs' };
      case 'server':
        return { word: 'Runs', text: `the server in ${ev.path}` };
      case 'open':
        return { word: 'Shows', text: ev.target ?? 'another page' };
      case 'dynamic':
        return { word: 'Could not be followed', text: ev.description.replace(/^[^:]+:\s*/, '') };
      default:
        return null;
    }
  }

  private fact(node: TraceNode, ev: FactItem['ev'], when: string[], inside: DoorStep | null): void {
    const { path } = node.scope;
    const ref: FactRef = { path, line: ev.line };
    const add = (word: StepWord, text: string) => void this.add(word, text, ref, path, when);
    switch (ev.type) {
      case 'response':
        if (node.background) return undefined;
        if (!isError(ev)) return add('Answers', answerText(ev));
        return inside ? void inside.canGoWrong.push(...fresh(inside, [{ text: answerText(ev), ref }])) : add('Stops with an error', answerText(ev));
      case 'throw':
        if (this.isHandledOnTheWay(node, ev)) return undefined;
        return inside ? void inside.canGoWrong.push(...fresh(inside, [{ text: stopText(ev.text), ref }])) : add('Stops with an error', stopText(ev.text));
      default: {
        const work = this.worded(node, ev);
        return work ? void this.add(work.word, work.text, ref, path, [...when, ...this.neededToSend(node, ev)]) : undefined;
      }
    }
  }

  /** `getJson(url)` looks for a stored answer first: the request is only sent when there is none */
  private neededToSend(node: TraceNode, ev: FactItem['ev']): string[] {
    if (ev.type === 'http' && ev.onlyWhen) return [ev.onlyWhen];
    const helper = ev.type === 'http' ? this.everyWay.helperThatMayNotSend(ev, node.entries) : null;
    const sent = helper && [...this.way.items(helper)].find(({ item }) => item.kind === 'fact' && item.ev.type === 'sent');
    return (sent && this.neededFor(SENT, helper, sent.item)) || [];
  }

  /** what a function needs on the way to one thing it does; functions in between that always do it add nothing */
  private neededFor(key: string, root: TraceNode, item: TraceItem): string[] {
    return conditionsTo(root, item, this.way, root.entries, { isSure: (called) => this.everyWay.of(called).has(key), around: [root] }) ?? [];
  }

  /** the error never leaves the code below the way in: a function in between deals with it */
  private isHandledOnTheWay(node: TraceNode, ev: Extract<FactEvent, { type: 'throw' }>): boolean {
    const caught = caughtBy<TraceNode>(this.p, node, ev.line, errorName(ev.text));
    return !!caught && caught.frame.parent !== null && !/^\s*(throw|raise)\b/.test(caught.region.text.replace(/^.*?\{\s*/, ''));
  }

  // ------------------------------------------------------------------------------------------------------------
  // What a function is for
  // ------------------------------------------------------------------------------------------------------------

  /** something happens in there that a reader of the list wants to know */
  private tells(node: TraceNode): boolean {
    const known = this.telling.get(node);
    if (known !== undefined) return known;
    this.telling.set(node, false); // a function that calls itself adds nothing
    const tells = this.entriesTell(node, node.entries);
    this.telling.set(node, tells);
    return tells;
  }

  private entriesTell(node: TraceNode, entries: Entry<TraceItem>[]): boolean {
    return [...this.way.within(node, entries)].some(({ node: at, item }) => {
      if (item.ev.type === 'call' && item.ev.visit) return true;
      // a pick that cannot be followed is listed beside the rest, but is no reason to list a function; work that is picked is
      if (item.kind === 'fact') return item.ev.type !== 'dynamic' && this.isTelling(at, item.ev);
      return item.kind === 'lost' ? item.ev.runsPicked === true : item.seen !== null && this.acts(item.seen);
    });
  }

  /** it changes, sends or asks something */
  private acts(node: TraceNode): boolean {
    const known = this.acting.get(node);
    if (known !== undefined) return known;
    this.acting.set(node, false);
    const acts = [...this.way.within(node)].some(({ node: at, item }) =>
      item.kind === 'fact'
        ? (item.ev.type === 'http' && this.way.isSent(at)) || ['ai', 'messaging', 'process', 'open'].includes(item.ev.type) || (item.ev.type === 'data' && ['Saves', 'Deletes'].includes(dataWord(item.ev) ?? ''))
        : item.kind === 'call' && item.seen !== null && this.acts(item.seen),
    );
    this.acting.set(node, acts);
    return acts;
  }

  private isTelling(node: TraceNode, ev: FactItem['ev']): boolean {
    switch (ev.type) {
      case 'data':
        return dataWord(ev) !== null;
      case 'http':
        return this.way.isSent(node);
      case 'messaging':
        return ev.kind === 'publish';
      case 'throw':
        return !this.isHandledOnTheWay(node, ev);
      case 'branch':
        return ev.outcome === 'throw' && !this.isHandledOnTheWay(node, { type: 'throw', line: ev.line, text: ev.outcomeText ?? '' });
      case 'response':
        return !node.background;
      case 'sent':
        return false;
      default:
        return true;
    }
  }

  /** nothing but a check: it can refuse, and it hands nothing back or is called a check */
  private isCheckOnly(node: TraceNode): boolean {
    const { path, name, startLine, endLine } = node.scope;
    if (MAKES_AN_OBJECT.test(name) || !this.onlyChecks(node)) return false;
    if (CHECK_NAME.test(name) || !this.p.lineText) return true;
    for (let n = startLine; n <= endLine; n++) if (/(^|[\s;{)])return\s+(?!(None|null|undefined)\b)[^\s;}#/]|=>\s*[^\s{]/.test(this.p.lineText(path, n) ?? '')) return false;
    return true;
  }

  private onlyChecks(node: TraceNode): boolean {
    return [...this.way.within(node)].every(({ item }) => (item.kind === 'call' && !item.ev.visit && !(item.seen && this.acts(item.seen))) || (item.kind === 'fact' && (['throw', 'branch'].includes(item.ev.type) || (item.ev.type === 'response' && isError(item.ev)) || (item.ev.type === 'data' && isUpkeep(item.ev)))));
  }

  /** the one fact a function leads to, with the conditions on the way, when it has nothing else to tell */
  private onlyFact(node: TraceNode): { node: TraceNode; ev: FactItem['ev']; when: string[] } | null {
    const telling = [...this.way.within(node)].filter(({ node: at, item }) => item.kind === 'lost' || (item.kind === 'fact' && this.isTelling(at, item.ev)) || (item.kind === 'call' && (item.ev.visit !== undefined || (item.seen !== null && this.acts(item.seen)))));
    const [first] = telling;
    if (telling.length !== 1 || first.item.kind !== 'fact' || ['throw', 'branch', 'response', 'dynamic'].includes(first.item.ev.type)) return null;
    const when = conditionsTo(node, first.item, this.way);
    return when ? { node: first.node, ev: first.item.ev, when } : null;
  }

  private countCalls(node: TraceNode): number {
    let n = 0;
    for (const { item } of this.way.within(node)) if (item.kind === 'call' && item.body) n++;
    return n;
  }

  // ------------------------------------------------------------------------------------------------------------
  // Errors
  // ------------------------------------------------------------------------------------------------------------

  /** how an arm ends the work with an error and does nothing else; null for every other arm */
  private stopOf(node: TraceNode, cond: CondInfo | null, arm: ArmInfo, body: Entry<TraceItem>[]): Outcome[] | null {
    const works = [...this.way.within(node, body)].some(({ node: at, item }) => item.kind === 'fact' && ['data', 'http', 'ai', 'messaging', 'process', 'open'].includes(item.ev.type) && this.isTelling(at, item.ev));
    if (works) return null;
    const answers = this.answersIn(node, body).filter(isError);
    if (answers.length) return answers.map((a) => ({ text: answerText(a), ref: { path: node.scope.path, line: a.line } }));
    const branch = cond?.branch && leaves(cond.branch) ? cond.branch : undefined;
    const thrown = branch?.outcome === 'throw' ? { text: branch.outcomeText ?? '', line: branch.line } : throwIn(body);
    if (!thrown || isPlainExit(thrown.text) || (arm.exits !== 'throw' && branch?.outcome !== 'throw')) return null;
    if (this.isHandledOnTheWay(node, { type: 'throw', ...thrown })) return null;
    const answer = this.p.events(node.scope.id).find((e): e is ResponseEvent => e.type === 'response' && e.line === thrown.line && isError(e));
    return [{ text: answer ? answerText(answer) : stopText(thrown.text), ref: { path: node.scope.path, line: thrown.line } }];
  }

  /** answers written directly in these lines, not in functions called from there */
  private answersIn(node: TraceNode, entries: Entry<TraceItem>[]): ResponseEvent[] {
    if (node.background) return [];
    return entries.flatMap((e) => (e.t === 'item' && e.item.kind === 'fact' && e.item.ev.type === 'response' ? [e.item.ev] : []));
  }
}

/** what follows the opening bracket of a call closes it and ends the line, or goes on to the next line */
function onlyTheCall(rest: string): boolean {
  let depth = 1;
  const text = rest.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
  for (let i = 0; i < text.length; i++) {
    depth += '([{'.includes(text[i]) ? 1 : ')]}'.includes(text[i]) ? -1 : 0;
    if (depth === 0) return /^\s*;?\s*$/.test(text.slice(i + 1));
  }
  return true;
}

/** lines above a condition that are searched for the value it tests */
const LOOK_BACK = 30;

/** the outermost and the innermost condition; what lies between is found in the steps before */
function conditionText(when: string[]): string | null {
  const all = [...new Set(when)];
  if (all.length < 3) return allOf(all) || null;
  // three, so that a choice in the first or the last one gets its brackets
  return allOf([all[0], '…', all.at(-1)!]);
}

/**
 * What has to be true to get to a step: `if (known) return known;` before it was not the case, or the event came that it
 * waits for. Sides of one check that all leave are said together.
 */
function needsBefore({ unless, event }: Reached, spelled: (condition: string, line: number) => string = (c) => c): string[] {
  const out: string[] = event === null ? [] : [event === 'error' ? AFTER_ERROR : `the event "${event}" happens`];
  for (let i = 0; i < unless.length; i++) {
    const { checks, exceptErrors } = unless[i];
    if (!checks.length) {
      if (exceptErrors) out.push(AFTER_ERROR);
      continue;
    }
    const ways = [checks];
    const isSide = (w: WayOut | undefined) => w?.checks.length === 1 && w.checks[0].cond === checks[0].cond && !w.exceptErrors;
    if (isSide(unless[i])) while (isSide(unless[i + 1])) ways.push(unless[++i].checks);
    const told = ways.map((way) => allOf(way.map((c) => armCondition(c.cond, c.arm))));
    const past = told.length === 1 && checks.length === 1 ? spelled(opposite(told), checks[0].cond.line) : opposite(told);
    out.push(exceptErrors ? `${past} or ${AFTER_ERROR}` : past);
  }
  return out;
}

/** the same thing in two places is one thing; two places that are only known to be decided later are two */
const keyOf = ({ word, text, ref }: Pick<DoorStep, 'word' | 'text' | 'ref'>): string => `${word}|${text}${/…| while it runs$/.test(text) ? `|${ref?.path}:${ref?.line}` : ''}`;

/** said again each time, also of a function that was listed further up */
const REPEATED: ReadonlySet<StepWord> = new Set(['Asks AI', 'Saves', 'Deletes', 'Asks an outside service']);
const MAX_REPEATED = 2;
const SAME_AGAIN: Partial<Record<StepWord, string>> = { Reads: 'reads', 'Asks AI': 'asks', Saves: 'saves', Deletes: 'deletes', 'Asks an outside service': 'contacts' };
const LONGEST_CHOICE = 120;

/** What is needed for the same thing in several places: what the easiest of them needs, or one of two; null when it takes more words. */
function commonNeed(needs: string[][]): string[] | null {
  const wider = needs.filter((a, i) => !needs.some((b, k) => b.every((c) => a.includes(c)) && (b.length < a.length || k < i)));
  if (wider.length === 1) return wider[0];
  const either = wider.map((n) => allOf(n)).join(' or ');
  return wider.length === 2 && either.length <= LONGEST_CHOICE ? [either] : null;
}

const isError = (ev: ResponseEvent): boolean => ev.status !== null && ev.status >= 400;
/**
 * The same thing again right behind itself is one step, and so is a line that is reached twice (`exists(file) ?
 * read(file) : null` looks at the file twice). The step that stays needs only what both of them need.
 */
function eachOnce(steps: DoorStep[]): DoorStep[] {
  const kept: DoorStep[] = [];
  for (const s of steps) {
    const last = kept.at(-1);
    const isSame = last && last.word !== 'Starts here' && s.word === last.word && s.text === last.text && s.place === last.place && s.level === last.level && s.way?.number === last.way?.number && s.canGoWrong.length === 0;
    if (!isSame || !(s.when === last.when || (isSameLine(s.ref, last.ref) && (needsLess(s, last) || needsLess(last, s))))) kept.push(s);
    else if (needsLess(s, last)) {
      last.when = s.when;
      if (last.level) last.whenInside = s.whenInside;
    }
  }
  return kept;
}
const needsLess = (a: DoorStep, b: DoorStep): boolean => a.when === null || b.when?.startsWith(`${a.when} and `) === true;
const isSameLine = (a: FactRef | null, b: FactRef | null): boolean => a?.line != null && a.line === b?.line && a.path === b.path;
const fresh = (step: DoorStep, outcomes: Outcome[]): Outcome[] => outcomes.filter((o) => !step.canGoWrong.some((x) => x.text === o.text));

/** How far a way is followed: also through functions that were followed somewhere else, when `isSure` is given. */
interface Following {
  /** the function does it on every way through it: what it checks inside says nothing */
  isSure: (called: TraceNode) => boolean;
  around: TraceNode[];
}

/** What has to be true on the way to an item, through the functions in between; null when it is not reached this way. */
export function conditionsTo(node: TraceNode, wanted: TraceItem, way: Way, entries: Entry<TraceItem>[] = node.entries, following?: Following): string[] | null {
  const inside = (item: CallItem): string[] | null => {
    const called = item.body ?? (following ? item.seen : null);
    if (!called || following?.around.includes(called)) return null;
    const found = conditionsTo(called, wanted, way, called.entries, following && { ...following, around: [...following.around, called] });
    return found && following?.isSure(called) ? [] : found;
  };
  const to = (list: Entry<TraceItem>[]) => conditionsTo(node, wanted, way, list, following);
  const needs = (condition: string | null, found: string[] | null) => found && (condition ? [condition, ...found] : found);
  const through = (e: Entry<TraceItem>): string[] | null => {
    if (e.t === 'item') {
      if (e.item === wanted) return e.item.kind === 'fact' && e.item.ev.type === 'http' && e.item.ev.onlyWhen ? [e.item.ev.onlyWhen] : [];
      const found = e.item.kind === 'call' ? inside(e.item) : null;
      const { ev } = e.item;
      return found && ev.type === 'call' ? [ev.choice ? wayText(ev) : null, ev.visit?.when ?? null, ev.onlyWhen ?? null].flatMap((c) => c ?? []).concat(found) : found;
    }
    if (e.t === 'try') return to(e.body) ?? to(e.fin) ?? e.catches.reduce<string[] | null>((found, c) => found ?? needs(AFTER_ERROR, to(c.body)), null);
    const outcomes = way.outcomes(node, e.cond);
    const inArm = e.arms.reduce<string[] | null>((found, a, i) => found ?? (outcomes[i] === false ? null : needs(outcomes[i] ? null : armCondition(e.cond, i), to(a.body))), to(e.pre));
    return inArm ?? needs(`${e.cond.condition} decides`, to(e.unknown));
  };
  for (const reached of way.inOrder(node, entries)) {
    const found = through(reached.entry);
    if (found) return [...needsBefore(reached), ...found];
  }
  return null;
}

function throwIn(body: Entry<TraceItem>[]): { text: string; line: number } | null {
  for (const e of body) if (e.t === 'item' && e.item.kind === 'fact' && e.item.ev.type === 'throw') return { text: e.item.ev.text, line: e.item.ev.line };
  return null;
}


/** "getSession()", "Budget.record()"; code behind a button has no name of its own */
function callText(qualifiedName: string, name: string): string {
  if (!/^[\w$]+$/.test(name)) return name;
  const parts = qualifiedName.split('.');
  return `${parts.length > 1 && /^[A-Z]/.test(parts.at(-2)!) ? parts.slice(-2).join('.') : parts.at(-1)}()`;
}

const isSamePick = (a: CallEvent, b: CallEvent): boolean => a.choice !== undefined && a.choice.by === b.choice?.by && a.choice.line === b.choice.line;

/** what has to be true for one of several ways: "req.system == "agent"", "self.llm is Claude", "pick() returns Files" */
function wayText({ choice }: CallEvent): string {
  const { known, option, receiver } = choice!;
  return known?.when.get(option) || `${receiver} ${receiver.endsWith(')') ? 'returns' : 'is'} ${option}`;
}

/** null for a statement that only sets something up, and for one the code puts together elsewhere */
function dataWord(ev: DataEvent): StepWord | null {
  if (isUpkeep(ev)) return null;
  const verb = sqlVerb(ev.statement);
  if (ev.deletes || verb === 'delete') return 'Deletes';
  if (ev.access === 'write' || (verb !== null && verb !== 'select')) return 'Saves';
  return ev.access === 'read' || verb === 'select' ? 'Reads' : null;
}

function dataText(ev: DataEvent): string {
  const change = databaseChange(ev.statement);
  const named = change ? null : withoutNames(ev.target ?? sqlTable(ev.statement));
  if (/^(local|session)Storage$/i.test(ev.via)) return named ? `${named} (kept in the browser)` : 'something kept in the browser';
  if (named) return named;
  // `metadata.create_all`: every table at once
  const whole = change ?? (WHOLE_DATABASE.test(ev.statement ?? '') ? `${ev.statement}()` : null);
  if (whole) return preview(whole.replace(/\$?\{[^{}]*\}/g, '…'), 60);
  return ev.via === 'fs' || ev.via === 'open' ? PLACE_AT_RUNTIME : DATA_AT_RUNTIME;
}

function aiText(ev: { provider: string; model?: string | null; runsLocally?: boolean }): string {
  if (ev.runsLocally) return `a model on this computer (${ev.model ?? ev.provider})`;
  return `${resourceForAiProvider(ev.provider)?.name ?? ev.provider}${ev.model ? `, ${ev.model}` : ''}`;
}

/** `404 Not Found: "no such note"` */
export function answerText(ev: { status: number | null; message: string | null }): string {
  const status = ev.status === null ? '' : `${ev.status} ${statusPhrase(ev.status)}`.trim();
  if (ev.message) return status ? `${status}: "${ev.message}"` : `"${ev.message}"`;
  return status || 'a status decided while it runs';
}

/** the message of a raised error, or its type */
function stopText(text: string): string {
  const strings = [...text.matchAll(/(["'`])((?:(?!\1)[^\\]|\\.)+)\1/g)].map((m) => m[2]);
  // `new ApiError('not_found', 'No such note.')`: a code for programs stands before the sentence for people
  const message = strings.find((s) => /\s/.test(s)) ?? strings.find((s) => !/^[\w.:/-]+$/.test(s));
  const name = errorName(text);
  const code = /Exit\((?:code\s*=\s*)?(\d+)\)/.exec(text)?.[1];
  if (code) return `the program stops with code ${code}`;
  if (/^(Error|Exception)$/.test(name ?? '') && !message) return 'an error whose text is decided while it runs';
  if (message && /[\p{L}]{2}/u.test(message)) return `"${preview(message.replace(/\$\{[^}]*\}|\{[^}]*\}/g, '…'), 160)}"`;
  return name ?? 'an error whose text is decided while it runs';
}
