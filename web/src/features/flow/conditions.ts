/**
 * A condition of the code in words: `not rows` reads "rows is empty or false", `kind == "start"` reads "kind is "start"".
 * Only the simple forms that mean the same in words; everything else stays code. The exact text of the code stands in
 * the details of the step.
 */

/** a part of a sentence: words of ours, or a piece copied from the code */
export interface Piece {
  text: string;
  code: boolean;
}

/** conditions the server says in words itself */
const OUR_WORDS = /^(an error happened( \([\w .,]+\))?|the person .+|the event "[^"]+" happens|one of several checks in .+ says so|the client is made .+ of its own)$/;
export const isInWords = (condition: string): boolean => partsOf(condition, AND).length === 1 && OUR_WORDS.test(condition);

const AND = /^(?:&&|and(?![\w$]))/;
const OR = /^(?:\|\||or(?![\w$]))/;

/** a name, a field, an entry or a call, or a value that is written down */
const NAME = String.raw`(?:await )?(?:self\.|this\.)?[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*|\[(?:"[^"]*"|'[^']*'|\w+)\]|\([^()]*\))*`;
const VALUE = String.raw`(?:${NAME}|"[^"]*"|'[^']*'|-?\d+(?:\.\d+)?)`;
const term = (pattern: string): RegExp => new RegExp(`^${pattern}$`);
/** a call that asks something: its answer is a yes or a no */
const ASKS = /(?:^|[._\s])(?:is|has|can|should|exists|startswith|endswith|includes|matches|test|some|every|any|all|confirm|ask|ping|allows?)(?:[A-Z_][\w$]*)?\([^()]*\)$|(?:startsWith|endsWith|Exists|_exists|existsSync)\([^()]*\)$/;
/** a sign only JavaScript has */
const JAVASCRIPT = /!(?!=)|[!=]==|&&|\|\||\?\./;

/** what is not true (`not x`, `!x`), and what is (`x`): Python takes an empty list for false, JavaScript does not */
const NO = { python: 'is empty or false', javascript: 'is missing or false' };
const YES = { python: 'is neither empty nor false', javascript: 'is there and not false' };
const truth = (text: string, isTrue: boolean, isPython: boolean): Piece[] => {
  const list = LIST_LENGTH.exec(text)?.slice(1).find(Boolean);
  if (list) return [code(list), words(isTrue ? ' is not empty' : ' is empty')];
  return [code(text), words(ASKS.test(text) ? (isTrue ? ' says yes' : ' says no') : ` ${(isTrue ? YES : NO)[isPython ? 'python' : 'javascript']}`)];
};
const LIST_LENGTH = /^len\((.+)\)$|^(.+)\.length$/;
const COMPARED: Record<string, string> = { '<': 'is less than', '>': 'is more than', '<=': 'is at most', '>=': 'is at least' };

type Words = Piece[] | null;
const code = (text: string): Piece => ({ text, code: true });
const words = (text: string): Piece => ({ text, code: false });

/** `place`: the file the step is in, which says how a bare name is read */
export function conditionWords(condition: string, place: string): Piece[] {
  const isPython = (part: string) => /\.(pyi?|ipynb)$/i.test(place) && !JAVASCRIPT.test(part);
  const parts = partsOf(condition, AND);
  if (parts.length === 1) return either(condition, isPython(condition)) ?? [code(condition)];
  const out: Piece[] = [];
  for (const [i, part] of parts.entries()) {
    if (part === '…') continue;
    if (i > 0) out.push(words(parts[i - 1] === '…' ? ', and after more checks, ' : ' and '));
    const said = either(part, isPython(part)) ?? [code(part)];
    // "a and either b or c": without a word nobody knows what belongs together
    out.push(...(partsOf(withoutBrackets(part), OR).length > 1 && said.length > 1 ? [words('either '), ...said] : said));
  }
  return joined(out);
}

/** one condition, or several of which one is enough */
function either(condition: string, isPython: boolean): Words {
  const inside = withoutBrackets(condition);
  const parts = partsOf(inside, OR);
  if (parts.length === 1) return simple(inside, isPython);
  const said = parts.map((p) => simple(withoutBrackets(p), isPython));
  return said.every((s) => s !== null) ? joined(said.flatMap((s, i) => (i ? [words(' or '), ...s] : s))) : null;
}

function simple(text: string, isPython: boolean): Words {
  if (OUR_WORDS.test(text)) return [words(text)];
  const [, router, picked] = /^(.+) picks (\S+)$/.exec(text) ?? [];
  if (router) return picked === 'it' ? [code(router), words(' picks it')] : [code(router), words(' picks '), code(picked)];
  const [, maker, made] = /^(.+\)) returns ([A-Z][\w$]*)$/.exec(text) ?? [];
  if (maker) return [code(maker), words(' returns '), code(made)];
  const none = /^not \((.+)\)$/s.exec(text)?.[1];
  if (none && withoutBrackets(`(${none})`) === none) return noneOf(none, isPython);
  const no = term(`(?:!|not )(${NAME})`).exec(text)?.[1];
  if (no) return truth(no, false, isPython);
  const [, left, operator, right] = term(`(${VALUE})\\s*(===?|!==?|<=|>=|<|>| is not | is | not in | in )\\s*(${VALUE})`).exec(text) ?? [];
  if (operator) return comparison(left, operator.trim(), right);
  return term(NAME).test(text) ? truth(text, true, isPython) : null;
}

/** `not (a or b)`: none of them */
function noneOf(inside: string, isPython: boolean): Words {
  const parts = partsOf(inside, OR);
  if (partsOf(inside, AND).length > 1) return null;
  const said = parts.map((p) => simple(p, isPython) && simple(negated(p), isPython));
  return said.every((s) => s !== null) ? joined(said.flatMap((s, i) => (i ? [words(' and '), ...s] : s))) : null;
}

const OPPOSITE: Record<string, string> = { '===': '!==', '!==': '===', '==': '!=', '!=': '==', '<': '>=', '>=': '<', '>': '<=', '<=': '>', 'is not': 'is', is: 'is not', in: 'not in', 'not in': 'in' };
function negated(text: string): string {
  const [, left, operator, right] = term(`(${VALUE})\\s*(===?|!==?|<=|>=|<|>| is not | is | not in | in )\\s*(${VALUE})`).exec(text) ?? [];
  return operator ? `${left} ${OPPOSITE[operator.trim()]} ${right}` : /^(!|not )/.test(text) ? text.replace(/^(!|not )/, '') : `not ${text}`;
}

function comparison(left: string, operator: string, right: string): Words {
  const isNot = /^(!|is not|not in)/.test(operator);
  if (operator === 'in' || operator === 'not in') return [code(left), words(` is ${isNot ? 'not ' : ''}in `), code(right)];
  if (COMPARED[operator]) return [code(left), words(` ${COMPARED[operator]} `), code(right)];
  const list = LIST_LENGTH.exec(left)?.slice(1).find(Boolean);
  if (list && right === '0') return [code(list), words(` is ${isNot ? 'not ' : ''}empty`)];
  if (right === 'None' || (right === 'null' && operator.length === 2)) return [code(left), words(isNot ? ' has a value' : ' has no value')];
  if (right === 'undefined') return [code(left), words(isNot ? ' is set' : ' is not set')];
  return [code(left), words(` is ${isNot ? 'not ' : ''}`), code(right)];
}

/** `(a or b)` -> `a or b`, when the brackets belong together */
function withoutBrackets(text: string): string {
  if (!text.startsWith('(') || !text.endsWith(')')) return text;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0;
    if (depth === 0) return i === text.length - 1 ? text.slice(1, -1).trim() : text;
  }
  return text;
}

/** the parts between an operator that stands outside of brackets and quotation marks */
function partsOf(text: string, operator: RegExp): string[] {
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
    else if (depth === 0 && !/[\w$]/.test(text[i - 1] ?? ' ')) {
      const found = operator.exec(text.slice(i))?.[0];
      if (!found) continue;
      parts.push(text.slice(from, i).trim());
      from = i + found.length;
      i = from - 1;
    }
  }
  return [...parts, text.slice(from).trim()];
}

/** neighbours of one kind become one piece */
function joined(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const p of pieces) {
    const last = out.at(-1);
    if (last && !last.code && !p.code) last.text += p.text;
    else out.push({ ...p });
  }
  return out;
}

/** the whole condition as one line of text, for a label */
export const conditionLine = (condition: string, place: string): string => conditionWords(condition, place).map((p) => p.text).join('');
