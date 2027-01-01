/**
 * Documents as a list of blocks with line numbers: headings, paragraphs and list items. Enough of Markdown (and of
 * the HTML people put into a README) to quote the author from the right place; nothing is rendered.
 */
import { oneSpace } from '../parsers/common.js';

export interface Block {
  kind: 'heading' | 'paragraph' | 'item';
  /** the text as written, with its inline marks */
  raw: string;
  line: number;
  endLine: number;
  /** headings: 1-6; items: how deep the list is nested (0 = outermost) */
  level: number;
  /** items: true for "1." lists, which are steps and not a set of things */
  ordered: boolean;
  /** items: number of the list they belong to */
  list: number;
  /** paragraphs: written as a block quote, or centred with HTML; where taglines stand */
  setApart: boolean;
}

const FENCE = /^\s{0,3}(```+|~~~+)/;
const ATX = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const HTML_HEADING = /^\s*<h([1-6])\b[^>]*>/i;
/** a logo, a line break and the name; a tag that is never closed must not swallow the rest of the file */
const MAX_HEADING_LINES = 12;
/** <p align="center"> and similar: everything up to the closing tag is one paragraph */
const HTML_BLOCK = /^\s*<(p|div|center)\b/i;
const HTML_BLOCK_END = /<\/(p|div|center)>/i;
/** "> [!NOTE]": a notice, not the author's description */
const ALERT = /^\s*>\s*\[!\w+\]/;

class BlockReader {
  readonly blocks: Block[] = [];
  private open: Block | null = null;
  private lists = 0;

  start(kind: Block['kind'], raw: string, line: number, extra: Partial<Block> = {}): Block {
    this.close();
    this.open = { kind, raw, line, endLine: line, level: 0, ordered: false, list: 0, setApart: false, ...extra };
    return this.open;
  }

  extend(raw: string, line: number): void {
    if (!this.open) return;
    this.open.raw += `\n${raw}`;
    this.open.endLine = line;
  }

  close(): void {
    if (this.open?.raw.trim()) this.blocks.push(this.open);
    this.open = null;
  }

  get current(): Block | null {
    return this.open;
  }

  /** an underline of === or --- makes the line above it a heading */
  toHeading(level: number, endLine: number): void {
    Object.assign(this.open ?? {}, { kind: 'heading', level, endLine });
    this.close();
  }

  heading(level: number, raw: string, line: number, endLine = line): void {
    this.start('heading', raw, line, { level, endLine });
    this.close();
  }

  /** consecutive items (blank lines between them allowed) form one list */
  item(raw: string, line: number, indent: number, ordered: boolean): void {
    const last = this.open ?? this.blocks.at(-1);
    const sameList = last?.kind === 'item' && last.ordered === ordered;
    this.start('item', raw, line, { level: Math.floor(indent / 2), ordered, list: sameList ? last.list : ++this.lists });
  }
}

export function readBlocks(text: string): Block[] {
  const lines = text.split(/\r?\n/);
  const out = new BlockReader();
  let fence: string | null = null;
  let i = skipFrontMatter(lines);
  for (; i < lines.length; i++) {
    const raw = lines[i];
    const line = i + 1;
    const mark = FENCE.exec(raw)?.[1] ?? null;
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      continue;
    }
    if (mark) {
      out.close();
      fence = mark;
      continue;
    }
    if (/^\s*<!--/.test(raw)) {
      while (i < lines.length && !lines[i].includes('-->')) i++;
      continue;
    }
    const html = HTML_HEADING.exec(raw);
    if (html) {
      const end = lines.slice(i, i + MAX_HEADING_LINES).findIndex((l) => /<\/h[1-6]>/i.test(l));
      const last = i + Math.max(0, end);
      out.heading(Number(html[1]), lines.slice(i, last + 1).join(' '), line, last + 1);
      i = last;
      continue;
    }
    if (ALERT.test(raw)) {
      out.close();
      while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1])) i++;
      continue;
    }
    readLine(out, raw, line);
  }
  out.close();
  return out.blocks;
}

function readLine(out: BlockReader, raw: string, line: number): void {
  const open = out.current;
  const underline = /^\s{0,3}(=+|-+)\s*$/.exec(raw);
  if (underline && open?.kind === 'paragraph' && open.line === line - 1 && !open.setApart) {
    return out.toHeading(underline[1][0] === '=' ? 1 : 2, line);
  }
  const atx = ATX.exec(oneSpace(raw));
  if (atx) return out.heading(atx[1].length, atx[2], line);
  if (!raw.trim() || RULE.test(raw) || /^\s*\|/.test(raw) || /^\.\. /.test(raw)) return out.close();
  const item = ITEM.exec(raw);
  if (item) return out.item(item[3], line, item[1].length, /\d/.test(item[2]));

  const quoted = /^\s*>/.test(raw);
  const body = quoted ? raw.replace(/^\s*(>\s?)+/, '') : raw;
  if (quoted && !body.trim()) return out.close();
  const html = HTML_BLOCK.test(raw);
  const insideHtml = open?.setApart && HTML_BLOCK.test(open.raw) && !HTML_BLOCK_END.test(open.raw);
  if (open && (insideHtml || (!quoted && open.kind === 'item') || (!html && open.setApart === quoted))) return out.extend(body, line);
  if (!open && !quoted && /^(\s{2,}|\t)/.test(raw) && (out.blocks.at(-1)?.kind === 'item' || /^( {4}|\t)/.test(raw))) return; // more of a list item, or code
  out.start('paragraph', body, line, { setApart: quoted || html });
}

function skipFrontMatter(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return 0;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  return end < 0 ? 0 : end + 1;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '\u2014', ndash: '\u2013', middot: '\u00b7', copy: '\u00a9' };

export function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(\w{2,6}));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[String(name).toLowerCase()] ?? all;
    const point = dec ? Number(dec) : parseInt(String(hex), 16);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : all;
  });
}

/** The words a reader sees: without link targets, pictures, HTML tags and emphasis marks. */
export function plainInline(raw: string): string {
  const s = raw
    .replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g, '')
    .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\p{L}\p{N}*])\*(?=[^\s*])([^*]*[^\s*])\*(?![\p{L}\p{N}*])/gu, '$1$2')
    .replace(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_]*[^\s_])_(?![\p{L}\p{N}_])/gu, '$1$2')
    .replace(/~~(?=\S)(.*?\S)~~/g, '$1')
    .replace(/(`+)([\s\S]*?)\1/g, '$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1');
  return joinLines(decodeEntities(s));
}

const CJK = '\\u3000-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef';
const CJK_BREAK = new RegExp(`([${CJK}])\\s*\\n\\s*(?=[${CJK}])`, 'g');

/** A line break inside a paragraph reads as a space, except between two Chinese or Japanese characters. */
function joinLines(s: string): string {
  return s.replace(CJK_BREAK, '$1').replace(/\s+/g, ' ').trim();
}
