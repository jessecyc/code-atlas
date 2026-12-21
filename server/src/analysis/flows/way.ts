/**
 * One way through the code with the values that are certain on it: which side of a check runs, which classes no object is
 * made of, and which requests a stand-in answers. What a way in does (effects.ts) and its list of steps (outline.ts) ask
 * the same way, so they cannot disagree.
 */
import { calleeName } from './classify.js';
import { armOutcomes, outcomeOf, settingsIn, type At, type Given } from './given.js';
import { KnownArguments } from './known-arguments.js';
import { wordsOf } from './one-line.js';
import type { InnerFunction } from './source-text.js';
import { wordIn, type ArmInfo, type CondEntry, type CondInfo, type Entry, type TryInfo } from './structure.js';
import { isPlainExit, isUpkeep } from './titles.js';
import { itemsOf, type TraceItem, type TraceNode } from './trace.js';
import type { FactProvider, ResponseEvent } from './types.js';

type CallItem = Extract<TraceItem, { kind: 'call' }>;

const NONE: ReadonlySet<string> = new Set();
const MAKES = /^(__init__|constructor)$/;
const classOf = ({ target }: CallItem): string | null => (target.symbol?.kind === 'class' ? target.symbol.id : (target.symbol?.parentId ?? null));
export const leavesFunction = (exits: string | null): boolean => exits === 'return' || exits === 'throw';

/**
 * A way on which the work ends before what follows is reached, although nothing went wrong: `if (cached) return cached;`,
 * and in a loop `if (known) continue;`.
 */
export interface WayOut {
  /** the checks that lead there, outermost first; none when it is certain */
  checks: { cond: CondInfo; arm: number }[];
  /** last line it skips: the end of a loop, or of a function that is handed over; null for the rest of the function */
  until: number | null;
  /** only an error leads on: `try { return load(); } catch { ... }` */
  exceptErrors?: true;
}

/** One entry with every way out that stands before it: it is reached only when none of them was taken. */
export interface Reached {
  entry: Entry<TraceItem>;
  unless: WayOut[];
  /** the event it waits for: `server.on("close", () => ...)`; "error" also for `.catch(() => ...)` */
  event: string | null;
}

export interface WayStart extends Given {
  /** a command or program: everything it uses is made on the way, so a class nobody makes an object of there does nothing */
  isProgram?: boolean;
}

export class Way {
  private readonly known: KnownArguments;
  private readonly outcomesAt = new WeakMap<CondInfo, (boolean | null)[]>();
  private readonly standIns: ReadonlySet<string>;
  private readonly notMade: ReadonlySet<string>;
  private readonly out = new WeakMap<Entry<TraceItem>, WayOut[]>();
  private readonly refusing = new Map<TraceNode, boolean>();

  constructor(private readonly p: FactProvider, roots: TraceNode[], private readonly start: WayStart = {}) {
    this.known = new KnownArguments(p, roots);
    this.standIns = this.known.answeredByStandIn((node, condition, line) => outcomeOf(condition, this.at(node, line), start));
    this.notMade = start.isProgram || start.request || start.settings ? this.classesNotMade(roots) : NONE;
  }

  /** which arms of a check can run: true for the one that does, false for one that does not, null when it is open */
  outcomes(node: TraceNode, cond: CondInfo): (boolean | null)[] {
    let known = this.outcomesAt.get(cond);
    if (!known) this.outcomesAt.set(cond, (known = this.isMissedControl(node, cond) ? cond.arms.map((_, i) => i > 0) : armOutcomes(cond, this.at(node, cond.line), this.start)));
    return known;
  }

  /** `if (!event.target.closest(".row")) return;` in the handler of the very control that selector finds */
  private isMissedControl(node: TraceNode, { condition, line, arms }: CondInfo): boolean {
    if (!this.start.isDelegated || node.parent || arms.length > 2) return false;
    const missing = /^!\s*(.+)$/.exec(condition.trim())?.[1];
    if (!missing || !/^[\w$]+$/.test(missing)) return missing !== undefined && LOOKS_FOR_CONTROL.test(missing);
    const held = new RegExp(`(?:^|\\s)${missing.replace(/\$/g, '\\$')}\\s*=(?!=)\\s*(.+?);?\\s*$`);
    for (let n = line - 1; n >= node.scope.startLine; n--) {
      const value = held.exec(this.text(node, n))?.[1];
      if (value) return LOOKS_FOR_CONTROL.test(value);
    }
    return false;
  }

  /** false for a method of a class of which no object is made on this way, although the code makes some elsewhere */
  canRun(item: CallItem): boolean {
    return !((this.start.isProgram || item.ev.choice) && this.notMade.has(classOf(item) ?? ''));
  }

  /** false for a request that never leaves the program */
  isSent(node: TraceNode): boolean {
    return !this.standIns.has(node.scope.symbol?.parentId ?? '');
  }

  /** Every item that can be reached, functions once. What stands behind a check that sends the way elsewhere is left out. */
  *items(root: TraceNode): Generator<{ node: TraceNode; item: TraceItem }> {
    yield* this.walk(root, (node, cond) => this.outcomes(node, cond), (item) => this.canRun(item));
  }

  /** The items of a function and of the functions followed from there, like itemsOf(), without what this way rules out. */
  *within(node: TraceNode, entries: Entry<TraceItem>[] = node.entries): Generator<{ node: TraceNode; item: TraceItem }> {
    for (const e of entries) {
      if (e.t === 'item') {
        if (e.item.kind === 'call' && !this.canRun(e.item)) continue;
        yield { node, item: e.item };
        if (e.item.kind === 'call' && e.item.body) yield* this.within(e.item.body);
      } else if (e.t === 'cond') {
        yield* this.within(node, e.pre);
        const outcomes = this.outcomes(node, e.cond);
        for (const [i, a] of e.arms.entries()) if (outcomes[i] !== false) yield* this.within(node, a.body);
        yield* this.within(node, e.unknown);
      } else {
        yield* this.within(node, e.body);
        for (const c of e.catches) yield* this.within(node, c.body);
        yield* this.within(node, e.fin);
      }
    }
  }

  // ------------------------------------------------------------------------------------------------------------
  // Where the work can end
  // ------------------------------------------------------------------------------------------------------------

  /** Entries one after the other, as far as they are reached at all, each with what has to be ruled out before it. */
  *inOrder(node: TraceNode, entries: Entry<TraceItem>[]): Generator<Reached> {
    const unless: WayOut[] = [];
    for (const entry of entries) {
      const line = lineOf(entry);
      yield { entry, unless: unless.filter((w) => w.until === null || (line !== null && line <= w.until)), event: line === null ? null : this.eventBefore(node, entry, line) };
      const out = this.waysOut(node, entry);
      if (out.some((w) => !w.checks.length && !w.exceptErrors && w.until === null)) return;
      unless.push(...out);
    }
  }

  /** the function ends on some sides of a check, and what stands behind it belongs to the others: nothing else decides */
  isFork(node: TraceNode, entry: CondEntry<TraceItem>): boolean {
    const out = this.waysOut(node, entry);
    return out.length > 0 && out.every((w) => w.until === null && w.checks.length === 1 && !w.exceptErrors);
  }

  private eventBefore(node: TraceNode, entry: Entry<TraceItem>, line: number): string | null {
    const around = (this.p.innerFunctions?.(node.scope.id, line) ?? []).filter((f) => f.event);
    const words = entry.t === 'item' ? wordsOf(entry.item.ev) : [];
    const isInside = (f: InnerFunction): boolean => {
      if (line > f.startLine && line < f.endLine) return true;
      // on its first and last line stands other code as well: `const r = await api(url).catch(() => null);`
      const beside = this.text(node, line).replace(f.text, '');
      const telling = words.find((w) => f.text.includes(w) !== beside.includes(w));
      return telling !== undefined && f.text.includes(telling);
    };
    return around.find(isInside)?.event ?? null;
  }

  private waysOut(node: TraceNode, entry: Entry<TraceItem>): WayOut[] {
    if (entry.t === 'item') return [];
    let known = this.out.get(entry);
    if (!known) this.out.set(entry, (known = this.findWaysOut(node, entry)));
    return known;
  }

  private findWaysOut(node: TraceNode, entry: Exclude<Entry<TraceItem>, { t: 'item' }>): WayOut[] {
    if (entry.t === 'try') {
      const out = entry.body.flatMap((e) => this.waysOut(node, e));
      return this.returnsAtEnd(node, entry.info) ? [...out, { checks: [], until: this.functionEnd(node, entry.info.bodyEnd), exceptErrors: true }] : out;
    }
    const { cond } = entry;
    const outcomes = this.outcomes(node, cond);
    return entry.arms
      .flatMap(({ arm, body }, i): WayOut[] => {
        if (outcomes[i] === false) return [];
        const end = this.endOf(node, entry, i);
        const own = end === 'leaves' || end === 'loop' ? [{ checks: [], until: end === 'loop' ? this.loopEnd(node, arm) : this.functionEnd(node, arm.endLine) }] : body.flatMap((e) => this.waysOut(node, e));
        return outcomes[i] ? own : own.map((w) => ({ ...w, checks: [{ cond, arm: i }, ...w.checks] }));
      })
      .filter((w) => w.until === null || w.until > cond.end);
  }

  /** how a side of a check ends: with an error, by leaving the function, by going on with the next round of a loop */
  endOf(node: TraceNode, { cond, arms, pre }: CondEntry<TraceItem>, index: number): 'error' | 'leaves' | 'loop' | null {
    const { arm, body } = arms[index];
    if (!arm.exits) return null;
    const own = body.flatMap((e) => (e.t === 'item' ? [e.item] : []));
    const isError = (item: TraceItem) => item.kind === 'fact' && (item.ev.type === 'throw' || (item.ev.type === 'response' && isErrorAnswer(item.ev)));
    if (own.some(isError)) return 'error';
    if (arm.exits === 'continue' || arm.exits === 'break') return 'loop';
    if (arm.exits === 'throw' || EXIT_CALL.test(this.lastLine(node, arm))) return this.isPlainEnd(node, arm) ? 'leaves' : 'error';
    // `return notFound(reply)`, `if (!allowed(request, reply)) return;`, `if refused := check(request): return refused`:
    // the called function has sent the refusal
    const refuses = (item: TraceItem) => item.kind === 'call' && this.onlyRefuses(item.body ?? item.seen);
    const returned = /\breturn\b\s*([^;}]*)/.exec(this.lastLine(node, arm))?.[1].trim() ?? '';
    const isNothing = /^(None|null|undefined|false|False)?$/.test(returned);
    const isLeftToCheck = isNothing || (/^[\w$]+$/.test(returned) && wordIn(returned, cond.condition));
    if (own.some(refuses) || (isLeftToCheck && pre.some((e) => e.t === 'item' && refuses(e.item)))) return 'error';
    return isNothing && returned !== '' && this.isRefusedByCaller(node) ? 'error' : 'leaves';
  }

  /** `if (!task) return null;` where whoever called says `if (!task) return res.status(404)...`: the work ends with that error */
  private isRefusedByCaller(node: TraceNode): boolean {
    const { parent, call, callLine } = node;
    if (!parent || !call || callLine === null || this.known.isCalledAgain(node)) return false;
    const line = this.text(parent, callLine);
    const name = calleeName(call.callee).replace(/\$/g, '\\$');
    if (new RegExp(`\\breturn\\s+(?:await\\s+)?[\\w$.]*\\b${name}\\(`).test(line)) return this.isRefusedByCaller(parent);
    const held = new RegExp(`^\\s*(?:(?:const|let|var)\\s+)?([A-Za-z_$][\\w$]*)\\s*(?::[^=]+)?=(?!=)\\s*(?:await\\s+)?[\\w$.]*\\b${name}\\(`).exec(line)?.[1].replace(/\$/g, '\\$');
    const missing = held
      ? new RegExp(`^(?:!\\s*${held}|not\\s+${held}|${held}\\s*(?:is\\s+None|===?\\s*(?:null|undefined|None)))$`)
      : new RegExp(`^(?:!|not\\s+)\\(?(?:await\\s+)?[\\w$.]*\\b${name}\\(.*\\)$`);
    const checks = condsIn(parent.entries).filter((e) => e.cond.kind === 'if' && e.cond.line >= callLine).sort((a, b) => a.cond.line - b.cond.line);
    // the check has to stand right behind the call, before anything else is done with the answer
    const [first] = held ? checks : checks.filter((e) => e.cond.line === callLine);
    return first !== undefined && missing.test(first.cond.condition.trim()) && this.endOf(parent, first, 0) === 'error';
  }

  /** all a function has to tell is an answer that says no */
  private onlyRefuses(node: TraceNode | null): boolean {
    if (!node) return false;
    let known = this.refusing.get(node);
    if (known === undefined) {
      const facts = [...this.within(node)].flatMap(({ item }) => (item.kind === 'fact' && !(item.ev.type === 'data' && isUpkeep(item.ev)) ? [item.ev] : []));
      const refuses = (ev: (typeof facts)[number]) => ev.type === 'response' && isErrorAnswer(ev);
      this.refusing.set(node, (known = facts.some(refuses) && facts.every((ev) => ev.type === 'throw' || ev.type === 'branch' || refuses(ev))));
    }
    return known;
  }

  /** `sys.exit()`, `raise typer.Exit(code)`, `process.exit(0)`: the program ends, but nothing says that something went wrong */
  private isPlainEnd(node: TraceNode, arm: ArmInfo): boolean {
    const line = this.lastLine(node, arm);
    const given = EXIT_CALL.exec(line)?.[1];
    return given === undefined ? isPlainExit(line) : !/^\s*([1-9]|-\d|[rbf]?["'`])/.test(given);
  }

  /** the line on which the last statement of a side begins */
  private lastLine(node: TraceNode, { startLine, endLine }: Pick<ArmInfo, 'startLine' | 'endLine'>): string {
    for (let n = endLine; n > startLine; n--) if (/^\s*(return|raise|throw|process\.exit|(sys\.|os\.)?_?exit)\b/.test(this.text(node, n))) return this.text(node, n);
    return this.text(node, startLine);
  }

  /** the last statement of a try block returns, so what stands behind it only follows an error */
  private returnsAtEnd(node: TraceNode, { start, bodyEnd }: TryInfo): boolean {
    if (start === bodyEnd) return /\btry\s*\{[^{}]*\breturn\b[^{}]*\}/.test(this.text(node, start));
    const lines = Array.from({ length: bodyEnd - start }, (_, i) => this.text(node, start + 1 + i)).filter((l) => l.trim() && !/^\s*(#|\/\/|\}\s*(catch|finally)\b|\}$)/.test(l));
    const outer = Math.min(...lines.map(indentOf));
    return /^\s*return\b/.test(lines.findLast((l) => indentOf(l) === outer && !/^\s*[)\]}]/.test(l)) ?? '');
  }

  private functionEnd(node: TraceNode, line: number): number | null {
    const around = this.p.innerFunctions?.(node.scope.id, line) ?? [];
    return around.length ? Math.min(...around.map((f) => f.endLine)) : null;
  }

  /** last line of the loop (or, for `break`, the switch) a side of a check stands in, by the indentation of the code */
  private loopEnd(node: TraceNode, { startLine, endLine, exits }: ArmInfo): number {
    const opens = exits === 'break' ? /^\s*(\w+:\s*)?(async\s+)?(for|while|do|switch)\b/ : /^\s*(\w+:\s*)?(async\s+)?(for|while|do)\b/;
    let depth = indentOf(this.text(node, startLine));
    if (opens.test(this.text(node, startLine))) return endLine;
    for (let n = startLine - 1; n >= node.scope.startLine; n--) {
      const line = this.text(node, n);
      if (!line.trim() || indentOf(line) >= depth) continue;
      depth = indentOf(line);
      if (!opens.test(line)) continue;
      let end = endLine;
      while (end < node.scope.endLine && (!this.text(node, end + 1).trim() || indentOf(this.text(node, end + 1)) > depth)) end++;
      return end;
    }
    return endLine;
  }

  private text(node: TraceNode, line: number): string {
    return this.p.lineText?.(node.scope.path, line) ?? '';
  }

  private at(node: TraceNode, line: number): At {
    return { path: node.scope.path, isModule: node.scope.isModule, known: (name) => this.known.valueOf(node, name, line) };
  }

  private *walk(root: TraceNode, outcomesOf: (node: TraceNode, cond: CondInfo) => (boolean | null)[], canRun: (item: CallItem) => boolean): Generator<{ node: TraceNode; item: TraceItem }> {
    const visited = new Set<TraceNode>([root]);
    /** false: the function was certainly left */
    function* through(node: TraceNode, entries: Entry<TraceItem>[]): Generator<{ node: TraceNode; item: TraceItem }, boolean> {
      for (const e of entries) {
        if (e.t === 'cond') {
          yield* through(node, e.pre);
          const outcomes = outcomesOf(node, e.cond);
          for (const [i, a] of e.arms.entries()) {
            if (outcomes[i] === false) continue;
            const goesOn = yield* through(node, a.body);
            if (outcomes[i] && (!goesOn || leavesFunction(a.arm.exits))) return false;
          }
          yield* through(node, e.unknown);
        } else if (e.t === 'try') {
          yield* through(node, e.body);
          for (const c of e.catches) yield* through(node, c.body);
          yield* through(node, e.fin);
        } else {
          const { item } = e;
          if (item.kind === 'call' && !canRun(item)) continue;
          yield { node, item };
          const called = item.kind === 'call' ? (item.body ?? item.seen) : null;
          if (!called || visited.has(called)) continue;
          visited.add(called);
          yield* through(called, called.entries);
        }
      }
      return true;
    }
    yield* through(root, root.entries);
  }

  /** classes of which an object is made somewhere below, but only where this way does not lead */
  private classesNotMade(roots: TraceNode[]): Set<string> {
    let isCut = false;
    const made = new Set<string>();
    const add = (to: Set<string>, item: TraceItem) => {
      if (item.kind === 'call' && (item.target.symbol?.kind === 'class' || MAKES.test(item.target.symbol?.name ?? ''))) to.add(classOf(item) ?? '');
    };
    const outcomesOf = (node: TraceNode, cond: CondInfo) => {
      const outcomes = this.outcomes(node, cond);
      isCut ||= outcomes.includes(false);
      return outcomes;
    };
    for (const root of roots) for (const { item } of this.walk(root, outcomesOf, () => true)) add(made, item);
    const all = new Set<string>();
    if (isCut) for (const root of roots) for (const { item } of itemsOf(root)) add(all, item);
    return new Set([...all].filter((c) => c && !made.has(c) && !this.p.isMadeOnLoad?.(c)));
  }
}

/** `process.exit(1)`, `sys.exit()`, with what stands in the brackets */
const EXIT_CALL = /^\s*(?:if\b.*[:)]\s*\{?\s*)?(?:process\.exit|(?:sys\.|os\.)?_?exit)\((.*?)\)?\s*[;}\s]*$/;
const LOOKS_FOR_CONTROL = /^[\w$.]+\.(closest|matches)\((["'`])[^"'`]*(?:["'][^"'`]*)*\2\)$/;
const indentOf = (line: string): number => line.length - line.trimStart().length;

/** every check of a function, also those inside other checks */
function condsIn(entries: Entry<TraceItem>[]): CondEntry<TraceItem>[] {
  return entries.flatMap((e) => (e.t === 'item' ? [] : e.t === 'cond' ? [e, ...condsIn(e.pre), ...e.arms.flatMap((a) => condsIn(a.body))] : [...condsIn(e.body), ...e.catches.flatMap((c) => condsIn(c.body)), ...condsIn(e.fin)]));
}

const isErrorAnswer = (ev: ResponseEvent): boolean => ev.status !== null && ev.status >= 400;
const lineOf = (entry: Entry<TraceItem>): number | null => (entry.t === 'item' ? entry.item.ev.line : entry.t === 'cond' ? entry.cond.line : entry.info.start);

/** the way of a command, with the settings it hands over by name */
export function wayOf(p: FactProvider, roots: TraceNode[], kind: string, more: Given = {}): Way {
  const isProgram = ['cli', 'main', 'script', 'notebook'].includes(kind);
  const settings = kind === 'cli' && p.lineText ? settingsIn(roots.map(({ scope }) => Array.from({ length: scope.endLine - scope.startLine + 1 }, (_, i) => p.lineText!(scope.path, scope.startLine + i) ?? '').join('\n')).join('\n')) : null;
  const filledAtStart = kind === 'http-route' && p.filledAtStart ? { filledAtStart: (path: string, condition: string) => p.filledAtStart!(path, condition) } : {};
  return new Way(p, roots, { ...more, isProgram, ...(settings?.size ? { settings } : {}), ...filledAtStart });
}
