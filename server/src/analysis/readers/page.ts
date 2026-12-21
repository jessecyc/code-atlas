/** Web pages: the description the author gave them, and the menu people see. */
import { LineIndex, extname } from '../parsers/common.js';
import { decodeEntities } from './markdown.js';

export interface PageText {
  text: string;
  line: number;
}

const ATTRIBUTE = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;

function attributes(tag: string): Record<string, string> {
  return Object.fromEntries([...tag.matchAll(ATTRIBUTE)].map((m) => [m[1].toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')]));
}

/** <meta name="description" content="..."> */
export function pageDescription(html: string): PageText | null {
  const index = new LineIndex(html);
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attributes(m[0]);
    if (a.name?.toLowerCase() === 'description' && a.content?.trim()) return { text: a.content.trim(), line: index.line(m.index) };
  }
  return null;
}

const NAV = /<nav\b[^>]*>([\s\S]*?)<\/nav>/gi;
const NAV_LINK = /<(a|button|link|navlink|routerlink|router-link|nuxt-link|nuxtlink)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
/** { to: '/cases', label: 'Cases' }, in either order: how many apps write their menu */
const MENU_ENTRY = /\{[^{}]*?\b(?:to|href|path|url)\s*:\s*(['"`])([^'"`]+)\1[^{}]*\}/g;
const ENTRY_LABEL = /\b(?:label|title|name|text)\s*:\s*(?:"([^"]+)"|'([^']+)'|`([^`$]+)`)/;
const MAX_LABEL = 40;

/** The words of the page's menu, exactly as shown; empty when there is none or its words are put together while running. */
export function pageMenu(path: string, text: string): PageText[] {
  const index = new LineIndex(text);
  let best: PageText[] = [];
  for (const nav of text.matchAll(NAV)) {
    const links = navLinks(nav[1], nav.index + nav[0].indexOf(nav[1]), index);
    if (links.length > best.length) best = links;
  }
  if (best.length >= 2) return best;
  const isScript = ['.jsx', '.tsx', '.js', '.ts', '.vue', '.svelte'].includes(extname(path));
  return isScript && /<nav\b/i.test(text) ? menuEntries(text, index) : [];
}

function navLinks(inner: string, offset: number, index: LineIndex): PageText[] {
  const out: PageText[] = [];
  let pageLinks = 0;
  for (const m of inner.matchAll(NAV_LINK)) {
    const label = decodeEntities(m[3].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (!isLabel(label) || out.some((l) => l.text === label)) continue;
    const { href } = attributes(m[2]);
    // "#prices" jumps inside one page, "#/prices" is a page of its own
    if (href?.startsWith('#') && !/^#!?\//.test(href)) pageLinks++;
    out.push({ text: label, line: index.line(offset + m.index) });
  }
  return pageLinks === out.length ? [] : out;
}

function menuEntries(text: string, index: LineIndex): PageText[] {
  const out: PageText[] = [];
  for (const m of text.matchAll(MENU_ENTRY)) {
    const label = ENTRY_LABEL.exec(m[0]);
    const words = label?.[1] ?? label?.[2] ?? label?.[3];
    if (words && isLabel(words) && !/^(?:https?:|mailto:)/.test(m[2]) && !out.some((l) => l.text === words)) out.push({ text: words, line: index.line(m.index) });
  }
  return out;
}

const isLabel = (s: string) => s.length >= 2 && s.length <= MAX_LABEL && /\p{L}/u.test(s) && !/[{}<>]/.test(s);
