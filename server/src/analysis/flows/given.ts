/**
 * Values that are certain on one way through the code: a field a request is sent with, a setting a command hands over
 * by name, the argument another program is started with, what a function is called with. A check of such a value has a known outcome, so only one of
 * its sides belongs to this way. A check of anything else stays open.
 */
import type { KnownValue } from './known-arguments.js';
import { isElse, type CondInfo } from './structure.js';

export type Values = ReadonlyMap<string, string>;

export interface Given {
  /** `postJson(url, { kind: 'demo' })`: fields of the request, checked as `body.kind` */
  request?: Values;
  /** `load_settings(provider="hash")`: checked as `settings.provider` */
  settings?: Values;
  /** `node update.mjs apply`: the variable that holds the argument, in that file only */
  argument?: { path: string; values: Values };
  /** a request comes after the server has started: `if state["db"] is None` says nothing when the start fills it */
  filledAtStart?: (path: string, condition: string) => Outcome;
  /** the control was found by the one selector its handler looks for: `if (!event.target.closest(".row")) return;` never leaves */
  isDelegated?: boolean;
}

/** Where a check stands. */
export interface At {
  path: string;
  isModule: boolean;
  /** what a parameter of the function is certainly called with */
  known?: (name: string) => KnownValue | undefined;
}

/** null: the code does not say */
type Outcome = boolean | null;

const REQUEST = /(^|\.)(body|payload|data|input|json|form|params|args|request|req)$/;
const SETTINGS = /(^|\.)(settings|config|cfg|conf|options|opts)$/i;
const TEST = /^([\w$.]+)\s*(?:\bis\b|(===?|!==?))\s*(["'])([^"']*)\3$/;
/** `root is None`, `root !== null`, `root != undefined` */
const MISSING = /^([A-Za-z_$][\w$]*)\s*(?:is\s+(not\s+)?None|(?:==|(!)=)=?\s*(?:null|undefined|None))$/;
/** what runs only when the file is started as a program, and that is how it was reached */
const STARTED_AS_PROGRAM = /__name__\s*==\s*["']__main__["']|require\.main\s*===?\s*module|import\.meta\.main|process\.argv\[1\][\s\S]*import\.meta\.(url|filename)|import\.meta\.(url|filename)[\s\S]*process\.argv\[1\]/;

export function outcomeOf(condition: string, at: At, given: Given): Outcome {
  if (at.isModule && STARTED_AS_PROGRAM.test(condition)) return true;
  const either = split(condition, /^(\|\||or\b)/);
  if (either.length > 1) return join(either.map((c) => outcomeOf(c, at, given)), true);
  const all = split(condition, /^(&&|and\b)/);
  if (all.length > 1) return join(all.map((c) => outcomeOf(c, at, given)), false);
  const text = condition.trim();
  const negated = /^(?:!|not\s+)(?:\((.*)\)|([\w$.]+(?:\[["']\w+["']\])?))$/s.exec(text);
  if (negated) {
    const inner = outcomeOf(negated[1] ?? negated[2], at, given);
    return inner === null ? null : !inner;
  }
  const filled = given.filledAtStart?.(at.path, text) ?? null;
  if (filled !== null) return filled;
  const [, name, is, isnt] = MISSING.exec(text) ?? [];
  if (name) {
    const known = at.known?.(name);
    return known === undefined ? null : (known === 'none') !== Boolean(is ?? isnt);
  }
  if (/^[A-Za-z_$][\w$]*$/.test(text)) return isTrue(at.known?.(text));
  const [, left, operator, , value] = TEST.exec(text) ?? [];
  if (left === undefined) return null;
  const own = at.known?.(left);
  const known = typeof own === 'object' && 'text' in own ? own.text : valueOf(left, at.path, given);
  return known === undefined ? null : (known === value) !== Boolean(operator?.startsWith('!'));
}

/** whether a value counts as true; an object or list that is known to be there can be empty */
function isTrue(known: KnownValue | undefined): Outcome {
  if (typeof known === 'object') return 'text' in known ? known.text !== '' : null;
  return known === undefined || known === 'something' ? null : known === 'true';
}

/** which arms of a check can run: true for the one that does, false for one that does not, null when it is open */
export function armOutcomes(cond: CondInfo, at: At, given: Given): Outcome[] {
  const outcomes: Outcome[] = [];
  cond.arms.forEach((_, i) => {
    const text = armText(cond, i);
    if (outcomes.includes(true)) outcomes.push(false);
    else if (text) outcomes.push(outcomeOf(text, at, given));
    else outcomes.push(outcomes.length && outcomes.every((o) => o === false) ? true : null);
  });
  // behind an open arm nothing is certain any more, but what cannot run still cannot
  const open = outcomes.indexOf(null);
  return outcomes.map((o, i) => (o === true && open >= 0 && open < i ? null : o));
}

/** the condition of one arm in the words of the code; '' for an arm that only says "else" */
export function armText(cond: CondInfo, index: number): string {
  const label = cond.arms[index].label.trim();
  if (isElse(label)) return '';
  if (cond.kind === 'switch' || cond.kind === 'match') return `${cond.condition} is ${label.replace(/^case\s+/, '')}`;
  return label && label !== 'then' ? label : cond.condition;
}

function valueOf(left: string, path: string, { request, settings, argument }: Given): string | undefined {
  const dot = left.lastIndexOf('.');
  if (dot < 0) return argument?.path === path ? argument.values.get(left) : undefined;
  const object = left.slice(0, dot);
  const field = left.slice(dot + 1);
  return (REQUEST.test(object) ? request?.get(field) : undefined) ?? (SETTINGS.test(object) ? settings?.get(field) : undefined);
}

/** `decides`: the outcome one side is enough for */
function join(outcomes: Outcome[], decides: boolean): Outcome {
  if (outcomes.includes(decides)) return decides;
  return outcomes.every((o) => o === !decides) ? !decides : null;
}

/** parts between an operator that stands outside of brackets and quotation marks */
export function split(text: string, operator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (/["'`]/.test(ch)) quote = ch;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    else if (depth === 0 && (i === 0 || !/\w/.test(text[i - 1]) || !/\w/.test(ch))) {
      const found = operator.exec(text.slice(i))?.[0];
      if (!found) continue;
      parts.push(text.slice(from, i));
      from = i + found.length;
      i = from - 1;
    }
  }
  return [...parts, text.slice(from)].map((p) => p.trim());
}

// ---------------------------------------------------------------------------------------------------------------
// Reading the values
// ---------------------------------------------------------------------------------------------------------------

const PAIR = /(?<![\w$.'"])["']?([A-Za-z_]\w*)["']?\s*[:=]\s*(["'])([^"'\n]*)\2/g;

/** `kind: 'demo'`, `provider="hash"`; a name with two values is not certain */
export function pairsIn(text: string): Map<string, string> {
  const found = new Map<string, string>();
  const unclear = new Set<string>();
  for (const [, name, , value] of text.matchAll(PAIR)) {
    if (found.has(name) && found.get(name) !== value) unclear.add(name);
    found.set(name, value);
  }
  for (const name of unclear) found.delete(name);
  return found;
}

/** what a function hands to `load_settings(...)`, `Config(...)` by name */
export function settingsIn(text: string): Map<string, string> {
  const handed = [...text.matchAll(/[\w.]*(?:settings|config)\w*\(/gi)].map((m) => insideBrackets(text, m.index + m[0].length));
  return pairsIn(handed.join('\n'));
}

function insideBrackets(text: string, from: number): string {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    depth += '([{'.includes(text[i]) ? 1 : ')]}'.includes(text[i]) ? -1 : 0;
    if (depth === 0) return text.slice(from, i);
  }
  return '';
}

/** `const command = process.argv[2]`, `command = sys.argv[1]`: the variables that hold the first argument */
export function argumentNames(text: string): string[] {
  return [...text.matchAll(/(?:^|[\s;])(\w+)\s*=\s*(?:process\.argv\[2\]|sys\.argv\[1\])\s*;?\s*$/gm)].map((m) => m[1]);
}
