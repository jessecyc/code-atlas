/** Turns the parts that name a control into the exact text a person sees. */
import type { ParsedUiHandler } from '@codeatlas/shared';
import type { ControlLabel, LabelPart } from './controlTypes.js';
import type { Place, ValueReader } from './values.js';

export interface ReadLabel {
  text: string;
  from: NonNullable<ParsedUiHandler['labelFrom']>;
  options?: string[];
  partial?: boolean;
}

const MAX_TEXT = 80;
/** Parts of a page whose content is not their name. */
const CONTAINER = /^(aside|section|main|nav|header|footer|article|dialog|body|html|table|tbody|thead|ul|ol|svg|g|canvas|video|audio|iframe|document|window)$/;
const MAX_OPTIONS = 4;
const GAP = '\u0000';
/** A text that starts with a gap is a row of data ("<name> known"), not the name of a control. */
const STARTS_WITH_GAP = /^[\s\p{P}\p{S}]*\u0000/u;
/** A name has at least a short word or a number; "×" or "→" alone only counts when nothing else names the control. */
const HAS_WORD = /\p{L}{2,}|\p{Script=Han}|\p{L}\p{N}|\p{N}\p{L}|^[+-]?\d+$/u;

export class LabelReader {
  private readonly values: ValueReader;

  constructor(values: ValueReader) {
    this.values = values.withGap(GAP);
  }

  read(label: ControlLabel, tag: string, at: Place): ReadLabel | null {
    const field = /^(input|select|textarea)$/.test(tag);
    const attr = (name: string): LabelPart[] => label.attrs[name] ?? [];
    const pushButton = tag === 'input' && /^(submit|button|reset)$/i.test(this.join(attr('type'), at)[0] ?? '');
    const sources: [ReadLabel['from'], LabelPart[]][] = [
      field ? ['label', label.around] : ['text', CONTAINER.test(tag) ? [] : label.children],
      ['aria-label', attr('aria-label')],
      ['label', attr('label')],
      ['placeholder', attr('placeholder')],
      ['title', attr('title')],
      ['value', pushButton ? attr('value') : []],
      ['alt', attr('alt')],
    ];
    const found = sources.map(([from, parts]) => this.compose(parts, from, at)).filter((r): r is ReadLabel => r !== null);
    return found.find((r) => HAS_WORD.test(r.text)) ?? found.find((r) => !r.partial) ?? null;
  }

  private compose(parts: LabelPart[], from: ReadLabel['from'], at: Place): ReadLabel | null {
    const raw = this.join(parts, at);
    const texts = [...new Set(raw.filter((t) => !STARTS_WITH_GAP.test(t)).map(tidy))].filter((t) => t && t.length <= MAX_TEXT);
    if (!texts.length) return null;
    const partial = raw.some((t) => t.includes(GAP));
    return { text: texts.join(' / '), from, ...(texts.length > 1 ? { options: texts } : {}), ...(partial ? { partial } : {}) };
  }

  /** Every text the parts can form; parts filled in while running are marked with GAP. */
  private join(parts: LabelPart[], at: Place): string[] {
    let out = [''];
    for (const p of parts) {
      const options = this.optionsOf(p, at);
      out = out.length * options.length <= MAX_OPTIONS ? out.flatMap((o) => options.map((t) => o + t)) : out.map((o) => o + GAP);
    }
    return out;
  }

  private optionsOf(p: LabelPart, at: Place): string[] {
    if ('text' in p) return [p.text];
    if ('oneOf' in p) return p.oneOf.flatMap((o) => this.join(o, at));
    if ('prop' in p) return [GAP];
    return this.values.options(p.val, at).map((b) => (b.val.k === 'text' ? this.values.render(b.val, b.at)?.text : this.values.text(b.val, b.at)) ?? GAP);
  }
}

/**
 * Whitespace collapsed, and "…" for what is filled in while running. A count at the end, in brackets or after a colon, is left out
 * ("Internal calls (3)" -> "Internal calls"); a gap that continues the words stays ("Clear …").
 */
function tidy(raw: string): string {
  const spaced = (t: string): string => t.replace(/\s+/g, ' ').trim();
  const text = spaced(raw.replace(/(?:\([^()]*\u0000[^()]*\)|（[^（）]*\u0000[^（）]*）|\[[^[\]]*\u0000[^[\]]*\]|「\s*\u0000\s*」)(?=[\s\p{P}\p{S}\u0000]*$)/gu, ' '));
  if (!text.includes(GAP)) return text;
  const tail = /[\s\p{P}\p{S}\u0000]*$/u.exec(text)?.[0] ?? '';
  const kept = tail.includes(GAP) ? /^ ?["“'「]?\u0000["”'」]?/.exec(tail)?.[0] ?? '' : tail;
  return (text.slice(0, text.length - tail.length) + kept).replace(/\u0000+/g, '…');
}
