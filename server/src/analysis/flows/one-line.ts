/**
 * A whole condition on one line: `if (x) clear();`, `ok ? save(x) : fail(y)`, `x and os.remove(p)`. Line numbers cannot
 * tell the test from what depends on it, so the text of the line is taken apart and every event is looked up in it.
 */
import type { ParsedConditional } from '@codeatlas/shared';
import { calleeName } from './classify.js';
import type { FactEvent } from './types.js';

export interface LineParts {
  /** what is tested */
  test: string;
  /** the text of each arm that starts on the line, in order */
  arms: string[];
  /** what stands behind the last arm: `if (x) return; save();` */
  after: string;
}

/** where an event stands: in the test, in one of the arms, behind them; null when the text does not say */
export type LinePlace = 'test' | 'after' | number | null;

const OTHER_ARM = /^\s*else\b(\s*if\s*\()?/;

/** `arms`: how many arms start on the line of the condition */
export function partsOfLine(text: string | undefined, kind: ParsedConditional['kind'], condition: string, arms: number): LineParts | undefined {
  if (!text || !condition || arms === 0 || kind === 'switch' || kind === 'match') return undefined;
  if (kind === 'ternary') return ternaryParts(text, condition);
  const at = text.indexOf(condition);
  if (at < 0) return undefined;
  const behind = text.slice(at + condition.length);
  if (kind === 'logical') {
    const operator = /^\s*\)*\s*(?:&&|\|\||\?\?|and\b|or\b)/.exec(behind);
    return operator ? { test: condition, ...split(behind.slice(operator[0].length)) } : undefined;
  }
  const python = /^\s*\)*\s*:/.exec(behind);
  if (python) return { test: condition, arms: [behind.slice(python[0].length)], after: '' };
  const [bracket] = /^\s*\)/.exec(behind) ?? [];
  if (bracket === undefined) return undefined;
  const parts = split(behind.slice(bracket.length));
  for (let other = OTHER_ARM.exec(parts.after); other; other = OTHER_ARM.exec(parts.after)) {
    const next = parts.after.slice(other[0].length);
    const { arms: [arm], after } = split(other[1] ? next.slice(endOf(next, ')') + 1) : next);
    parts.arms.push(arm);
    parts.after = after;
  }
  return { test: condition, ...parts };
}

/** `ok ? save(x) : fail(y)` and `save(x) if ok else fail(y)` */
function ternaryParts(text: string, condition: string): LineParts | undefined {
  // the words of the condition can stand in a side as well: `load(user) if user else None`
  for (let at = text.indexOf(condition); at >= 0; at = text.indexOf(condition, at + 1)) {
    const other = /\bif\s*\(?\s*$/.test(text.slice(0, at)) ? /^\s*\)?\s*else\b(.*)$/.exec(text.slice(at + condition.length)) : null;
    if (other) return { test: condition, arms: [text.slice(0, at).replace(/\bif\s*\(?\s*$/, ''), other[1]], after: '' };
  }
  const at = text.indexOf(condition);
  if (at < 0) return undefined;
  const after = text.slice(at + condition.length);
  const question = /^\s*\)*\s*\?(?![.?])/.exec(after);
  if (!question) return undefined;
  const rest = after.slice(question[0].length);
  const colon = endOf(rest, ':', '?');
  return colon < rest.length ? { test: condition, arms: [rest.slice(0, colon), rest.slice(colon + 1)], after: '' } : undefined;
}

/** the first statement of a text, in braces or up to its semicolon, and what follows it */
function split(text: string): { arms: string[]; after: string } {
  const open = /^\s*\{/.exec(text);
  const end = open ? open[0].length + endOf(text.slice(open[0].length), '}') : endOf(text, ';');
  return { arms: [text.slice(0, end)], after: text.slice(end + 1) };
}

/** position of a sign that stands outside of brackets and quotation marks, or of a bracket that closes more than was opened */
function endOf(text: string, sign: string, opens = ''): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (depth === 0 && ch === sign) return i;
    else if (`([{${opens}`.includes(ch)) depth++;
    else if (`)]}${opens && sign}`.includes(ch) && --depth < 0) return i;
  }
  return text.length;
}

export function placeOf(ev: FactEvent, { test, arms, after }: LineParts): LinePlace {
  // the first word that stands in one place only decides: `if (get("key")) set("key")`
  for (const word of wordsOf(ev)) {
    const found: LinePlace[] = [...(test.includes(word) ? (['test'] as const) : []), ...arms.flatMap((a, i) => (a.includes(word) ? [i] : [])), ...(after.includes(word) ? (['after'] as const) : [])];
    if (found.length === 1) return found[0];
  }
  return null;
}

const lastName = (dotted: string): string => dotted.split('.').pop() ?? '';

/** what an event looks like in the text of its line */
export function wordsOf(ev: FactEvent): string[] {
  const words = (): string[] => {
    switch (ev.type) {
      case 'call':
        return [`${calleeName(ev.callee)}(`];
      case 'response':
        return [ev.status === null ? '' : String(ev.status), ev.message ?? ''];
      case 'data':
        return [(ev.statement ?? '').split(/[.\s(]/).pop() ?? '', /^[\w.]+/.exec(ev.statement ?? '')?.[0] ?? '', ev.target ?? ''];
      case 'throw':
        return [ev.text.replace(/^(throw|raise)\s+/, '').slice(0, 20)];
      case 'http':
        return [ev.url ?? '', `${ev.via}.`, `${lastName(ev.via)}(`, ev.wrapper ? `${ev.wrapper.split(/[#.]/).pop()}(` : ''];
      case 'ai':
        return [`${lastName(ev.operation ?? '')}(`];
      case 'process':
        return [`${lastName(ev.via)}(`];
      case 'messaging':
        return [ev.channel ?? ''];
      case 'open':
        return [ev.target ?? ''];
      default:
        return [];
    }
  };
  return words().filter((w) => w.length > 2);
}
