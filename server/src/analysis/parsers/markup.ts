/**
 * A small tolerant reader for HTML: pages, Vue and Svelte templates, and HTML written inside JavaScript strings.
 * It keeps offsets into the original text, so every element can point to its line.
 */
import { GAP, emptyLabel, type ControlLabel, type LabelPart } from './controlTypes.js';

export interface MarkupAttr {
  name: string;
  value: string;
  offset: number;
}

export interface MarkupElement {
  tag: string;
  attrs: MarkupAttr[];
  offset: number;
  parent: MarkupElement | null;
  children: (MarkupElement | string)[];
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', times: '×', larr: '←', rarr: '→', copy: '©', middot: '·', bull: '•',
};

/** HTML and JSX text as a person sees it: `Save &amp; close` -> "Save & close". */
export function readable(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (whole, dec?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex ?? '', 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Marks a part of the text that is filled in while running (`${name}` in a JavaScript template). */
export const FILLED_IN = '\u0000';

const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;
const RAW_TEXT = /^(script|style)$/i;
const FIELD = /^(input|select|textarea|option|datalist)$/i;
const TOKEN = /<!--[\s\S]*?-->|<!\w[^>]*>|<\/([\w:.-]+)\s*>|<([A-Za-z][\w:.-]*)((?:[^>"'{}]|"[^"]*"|'[^']*'|\{(?:[^{}]|\{[^{}]*\})*\})*)>/g;
const ATTR = /([^\s=/>"'{}]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|\{((?:[^{}]|\{[^{}]*\})*)\}|([^\s>]+)))?|\{([^{}]+)\}/g;
/** `{{ name }}`, `{name}` */
const EXPRESSION = /\{\{([^}]*)\}\}|\{([^{}]*)\}|\u0000+/g;

export function parseMarkup(text: string): MarkupElement {
  const root: MarkupElement = { tag: '', attrs: [], offset: 0, parent: null, children: [] };
  let cur = root;
  let last = 0;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    if (m.index > last) cur.children.push(text.slice(last, m.index));
    last = TOKEN.lastIndex;
    const [whole, closing, opening, attrs] = m;
    if (closing) {
      let open: MarkupElement | null = cur;
      while (open && open.tag.toLowerCase() !== closing.toLowerCase()) open = open.parent;
      if (open?.parent) cur = open.parent;
      continue;
    }
    if (!opening) continue;
    const el: MarkupElement = { tag: opening, attrs: readAttrs(attrs, m.index + 1 + opening.length), offset: m.index, parent: cur, children: [] };
    cur.children.push(el);
    if (VOID.test(opening) || whole.endsWith('/>')) continue;
    if (RAW_TEXT.test(opening)) {
      const end = text.toLowerCase().indexOf(`</${opening.toLowerCase()}`, last);
      TOKEN.lastIndex = last = end < 0 ? text.length : end;
    }
    cur = el;
  }
  if (last < text.length) cur.children.push(text.slice(last));
  return root;
}

function readAttrs(source: string, offset: number): MarkupAttr[] {
  return [...source.matchAll(ATTR)].map((m) => {
    const shorthand = m[6]?.trim(); // Svelte: {onclick}
    return { name: shorthand ?? m[1], value: shorthand ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '', offset: offset + m.index };
  });
}

export function* allElements(of: MarkupElement): Generator<MarkupElement> {
  for (const c of of.children) {
    if (typeof c === 'string') continue;
    yield c;
    yield* allElements(c);
  }
}

export function attrOf(el: MarkupElement, name: string): string | null {
  return el.attrs.find((a) => a.name.toLowerCase() === name)?.value ?? null;
}

/** The function an inline handler calls: `addTask()`, `return remove(this)`, `save`. */
export function calledFunction(code: string): string | null {
  return /^\s*(?:return\s+)?([\w$.]+)\s*(?:\(|$)/.exec(code)?.[1] ?? null;
}

/** Reads `{{ expression }}` in a template; returns the property of the component it stands for, if any. */
export type ExpressionReader = (expression: string) => LabelPart;

/** Everything that can name a control: its text, attributes, and the <label> around it or for its id. */
export function labelOf(el: MarkupElement, line: number, root: MarkupElement, read: ExpressionReader = () => GAP): ControlLabel {
  const label = emptyLabel(line);
  for (const a of el.attrs) {
    const bound = /^(?::|v-bind:)(.+)$/.exec(a.name)?.[1];
    label.attrs[(bound ?? a.name).toLowerCase()] = bound ? [read(a.value)] : textParts(readable(a.value), read);
  }
  if (el.tag.toLowerCase() === 'form') label.children = submitText(el, read);
  else if (!FIELD.test(el.tag)) label.children = contentOf(el, read);
  label.around = labelAround(el, root, read);
  return label;
}

function textParts(text: string, read: ExpressionReader): LabelPart[] {
  const out: LabelPart[] = [];
  let last = 0;
  for (const m of text.matchAll(EXPRESSION)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    last = m.index + m[0].length;
    const expression = (m[1] ?? m[2] ?? '').trim();
    // Svelte block tags: {#if x}, {/if}, {:else}
    if (!/^[#/:@]/.test(expression) || expression === '@render children()') out.push(expression ? read(expression) : GAP);
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

function contentOf(el: MarkupElement, read: ExpressionReader): LabelPart[] {
  return el.children.flatMap((c): LabelPart[] => {
    if (typeof c === 'string') return textParts(readable(c), read);
    if (c.tag === 'slot') return [{ prop: 'children' }];
    return FIELD.test(c.tag) || RAW_TEXT.test(c.tag) ? [] : [{ text: ' ' }, ...contentOf(c, read), { text: ' ' }];
  });
}

/** Text of the button that submits a form: the first one that is not type="button". */
function submitText(form: MarkupElement, read: ExpressionReader): LabelPart[] {
  for (const el of allElements(form)) {
    const type = (attrOf(el, 'type') ?? '').toLowerCase();
    if (el.tag.toLowerCase() === 'button' && !/^(button|reset)$/.test(type)) return contentOf(el, read);
    if (el.tag.toLowerCase() === 'input' && type === 'submit') return textParts(attrOf(el, 'value') ?? '', read);
  }
  return [];
}

function labelAround(el: MarkupElement, root: MarkupElement, read: ExpressionReader): LabelPart[] {
  for (let p = el.parent; p; p = p.parent) if (p.tag.toLowerCase() === 'label') return contentOf(p, read);
  const id = attrOf(el, 'id');
  if (!id) return [];
  for (const other of allElements(root)) if (other.tag.toLowerCase() === 'label' && attrOf(other, 'for') === id) return contentOf(other, read);
  return [];
}
