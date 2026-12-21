/** What has to be true for a side of a check to run, in the words of the code. */
import { split } from './given.js';
import { isElse, type CondInfo } from './structure.js';

/** the parser's name for the right side of `a ?? b()` */
const NOTHING_THERE = 'when null/undefined';

type Check = Pick<CondInfo, 'kind' | 'condition'> & { arms: Pick<CondInfo['arms'][number], 'label'>[] };

export function armCondition(cond: Check, index: number): string {
  const label = cond.arms[index].label.trim();
  if (label === NOTHING_THERE) return `${cond.condition} == null`;
  if (cond.kind === 'switch' || cond.kind === 'match') return isElse(label) ? `${cond.condition} is none of the other cases` : `${cond.condition} is ${label.replace(/(^|,\s*)case\s+/g, '$1')}`;
  if (!isElse(label)) return label && label !== 'then' ? label : cond.condition;
  const others = cond.arms.slice(0, index).map((a) => (a.label.trim() === 'then' || !a.label.trim() ? cond.condition : a.label.trim()));
  return opposite(others.length ? others : [cond.condition]);
}

/** a name, a call without anything nested in it, a text or a number */
const SIDE = String.raw`[\w$.]+(?:\[(?:"[^"]*"|'[^']*'|\w+)\])?(?:\([^()]*\))?|"[^"]*"|'[^']*'`;
const PLAIN = new RegExp(`^(?:${SIDE})$`);
const NEGATED = new RegExp(`^(?:!|not\\s+)(${SIDE})$`);
const COMPARED = new RegExp(`^(${SIDE})\\s*([!=]==?)\\s*(${SIDE})$`);
const IN_LIST = new RegExp(`^(${SIDE})\\s+(not\\s+)?in\\s+(${SIDE}|[({\\[][^()\\[\\]{}]*[)}\\]])$`);
const IS_NONE = new RegExp(`^(${SIDE})\\s+is\\s+(not\\s+)?None$`);

/** "not (a or b)"; `!found` the other way round is `found`, `a != b` is `a == b`, `x in list` is `x not in list` */
export function opposite(conditions: string[]): string {
  const only = conditions.length === 1 ? conditions[0].trim() : '';
  const negated = NEGATED.exec(only)?.[1];
  if (negated) return negated;
  const [, left, operator, right] = COMPARED.exec(only) ?? [];
  if (operator) return `${left} ${operator.startsWith('!') ? `=${operator.slice(1)}` : `!${operator.slice(1)}`} ${right}`;
  const [, member, notIn, list] = IN_LIST.exec(only) ?? [];
  if (list) return `${member} ${notIn ? '' : 'not '}in ${list}`;
  const [, subject, isNot] = IS_NONE.exec(only) ?? [];
  if (subject) return `${subject} is ${isNot ? '' : 'not '}None`;
  return PLAIN.test(only) ? `not ${only}` : `not (${conditions.join(' or ')})`;
}

/** several things that are all true; one that offers a choice keeps its brackets */
export function allOf(conditions: string[]): string {
  return conditions.length > 1 ? conditions.map((c) => (split(c, /^(\|\||\?\?|or\b)/).length > 1 ? `(${c})` : c)).join(' and ') : (conditions[0] ?? '');
}

/** `isinstance(x, Agent)`, `x instanceof Agent`: what is looked at, and the class it has to be of */
export function classCheck(condition: string): { receiver: string; cls: string } | null {
  const [, receiver, cls] = /^isinstance\(\s*([\w.]+)\s*,\s*(\w+)\s*\)$/.exec(condition) ?? /^([\w.$]+)\s+instanceof\s+(\w+)$/.exec(condition) ?? [];
  return cls ? { receiver, cls } : null;
}
