/**
 * HTML pages and single-file components (.vue, .svelte):
 *  - inline <script> blocks are parsed by the JS/TS extractor on a masked copy of the
 *    file (everything outside the script replaced by spaces) so line numbers stay exact;
 *  - <script src> becomes an import (classic scripts share globals with the page);
 *  - inline event attributes (onclick="addTask()"), Vue `@click` / `v-on:`, Svelte `on:`
 *    become UI handlers; <form action method> becomes an HTTP call ("form").
 */
import ts from 'typescript';
import type { ParsedImport } from '@codeatlas/shared';
import { HTML_TAGS, LineIndex, PARSER, basename, collapse } from './common.js';
import type { ParseUnit } from './linkTypes.js';
import { resolveJsSpecifier, type ResolverContext } from './resolve.js';
import { JsExtractor } from './typescript.js';

interface ScriptBlock {
  attrs: Record<string, string>;
  start: number; // content start offset
  end: number; // content end offset
  tagOffset: number;
}

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([:@\w.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

function scriptBlocks(text: string): ScriptBlock[] {
  const out: ScriptBlock[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].indexOf('>') + 1;
    out.push({ attrs: parseAttrs(m[1]), start, end: start + m[2].length, tagOffset: m.index });
  }
  return out;
}

/** Same-length copy keeping only [start,end) ranges, other chars blanked (newlines kept). */
function mask(text: string, ranges: [number, number][]): string {
  const chars = text.split('');
  let r = 0;
  for (let i = 0; i < chars.length; i++) {
    while (r < ranges.length && i >= ranges[r][1]) r++;
    const inside = r < ranges.length && i >= ranges[r][0] && i < ranges[r][1];
    if (!inside && chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
  }
  return chars.join('');
}

const EVENT_ATTR = /\son([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

export function extractHtmlLike(path: string, text: string, language: string, ctx: ResolverContext): ParseUnit {
  const lower = path.toLowerCase();
  const isVue = lower.endsWith('.vue');
  const isSvelte = lower.endsWith('.svelte');
  const blocks = scriptBlocks(text).filter((b) => {
    const type = (b.attrs.type ?? '').toLowerCase();
    return !type || /javascript|module|babel|jsx|typescript|text\/ts/.test(type);
  });
  const inline = blocks.filter((b) => !('src' in b.attrs) && text.slice(b.start, b.end).trim());
  const tsLang = blocks.some((b) => /^(ts|tsx|typescript)$/.test(b.attrs.lang ?? ''));
  const masked = mask(text, inline.map((b) => [b.start, b.end] as [number, number]));
  const x = new JsExtractor(path, masked, ctx, {
    language,
    parser: PARSER.html,
    scriptKind: tsLang ? ts.ScriptKind.TS : ts.ScriptKind.JS,
  });
  const unit = x.run();
  const pf = unit.parsed;
  const link = unit.link;
  const idx = new LineIndex(text);
  // <script src="..."> -> imports; classic scripts share the page's global scope
  for (const b of blocks) {
    const src = b.attrs.src;
    if (!src) continue;
    // browser semantics: a bare src ("app.js") is relative to the page, not an npm package
    const spec = /^(?:[a-z][a-z0-9+.-]*:|\/|\.)/i.test(src) ? src : `./${src}`;
    const res = resolveJsSpecifier(ctx, path, spec);
    const imp: ParsedImport = { specifier: src, names: [], line: idx.line(b.tagOffset), kind: 'static', resolvedPath: res.resolvedPath, isExternal: res.isExternal, packageName: res.packageName, isDynamic: false };
    pf.imports.push(imp);
    if (res.resolvedPath) link.starImports.push(res.resolvedPath);
  }
  // inline handler attributes: <button onclick="addTask()">
  const tagAt = (offset: number): { tag: string; id: string | null; attrs: string; contentStart: number } => {
    const open = text.lastIndexOf('<', offset);
    const tm = /^<([\w-]+)((?:[^>"']|"[^"]*"|'[^']*')*)>?/.exec(text.slice(open, open + 600));
    const id = tm ? /\sid\s*=\s*["']([^"']+)["']/.exec(tm[2])?.[1] ?? null : null;
    return { tag: tm?.[1] ?? 'element', id, attrs: tm?.[2] ?? '', contentStart: tm ? open + tm[0].length : -1 };
  };
  const attrOf = (attrs: string, name: string): string | null => {
    const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
    const v = m ? (m[1] ?? m[2] ?? '').trim() : '';
    return v && !/[{}]/.test(v) ? collapse(v, 60) : null;
  };
  const lowerText = text.toLowerCase();
  /** visible text of a control: element text (tags stripped), aria-label, title, placeholder, value, alt */
  const labelOf = (tag: string, attrs: string, contentStart: number): string | null => {
    let inner: string | null = null;
    if (contentStart > 0 && !/^(input|img|br|hr|meta|link|area|source|track|wbr|col|embed|select|textarea)$/i.test(tag)) {
      const close = lowerText.indexOf(`</${tag.toLowerCase()}`, contentStart);
      if (close > contentStart && close - contentStart < 400) {
        const t = text.slice(contentStart, close).replace(/<[^>]*>/g, ' ').replace(/\{\{[^}]*\}\}|\{[^}]*\}/g, ' ').replace(/\s+/g, ' ').trim();
        if (t && t.length <= 60) inner = t;
      }
    }
    const buttonInput = /^input$/i.test(tag) && /^(submit|button|reset)$/i.test(attrOf(attrs, 'type') ?? '');
    return inner ?? attrOf(attrs, 'aria-label') ?? attrOf(attrs, 'title') ?? attrOf(attrs, 'placeholder') ?? (buttonInput ? attrOf(attrs, 'value') : null) ?? attrOf(attrs, 'alt');
  };
  const componentName = isVue || isSvelte ? basename(path).replace(/\.[^.]+$/, '') : null;
  const addUi = (event: string, code: string, offset: number) => {
    const { tag, id, attrs, contentStart } = tagAt(offset);
    const callee = /^\s*(?:return\s+)?([\w$.]+)\s*(?:\(|$)/.exec(code)?.[1] ?? null;
    // Vue/Svelte: <TaskItem @remove="..."> / <task-item @remove> are components; plain HTML pages only have DOM elements
    const intrinsic = isVue || isSvelte ? HTML_TAGS.has(tag.toLowerCase()) && !/[A-Z]/.test(tag) : true;
    // `@click="open = true"` / `count++`: local state only
    const localOnly = !code.includes('(') && /^\s*!?[\w$.[\]'"]+\s*(?:=(?!=)|\+\+|--|\+=|-=)/.test(code);
    const ui = {
      event,
      element: id ? `#${id}` : `<${tag}>`,
      handlerSymbolId: null as string | null,
      handlerText: collapse(code, 80),
      line: idx.line(offset),
      label: labelOf(tag, attrs, contentStart),
      intrinsic,
      componentName,
      significant: !localOnly,
    };
    pf.uiHandlers.push(ui);
    if (callee) {
      const local = x.byQName.get(callee) ?? x.byQName.get(`methods.${callee}`);
      if (local) ui.handlerSymbolId = local.id;
      else link.pendingRefs.push({ target: ui as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: callee, scope: null });
    }
  };
  const outside = (offset: number) => !inline.some((b) => offset >= b.start && offset < b.end);
  if (!isVue && !isSvelte) {
    for (const m of text.matchAll(EVENT_ATTR)) if (outside(m.index ?? 0)) addUi(m[1].toLowerCase(), m[2] ?? m[3] ?? '', m.index ?? 0);
  }
  if (isVue) {
    for (const m of text.matchAll(/\s(?:@|v-on:)([\w-]+)(?:\.[\w.]+)?\s*=\s*"([^"]*)"/g)) if (outside(m.index ?? 0)) addUi(m[1], m[2], m.index ?? 0);
  }
  if (isSvelte) {
    for (const m of text.matchAll(/\son:([\w-]+)(?:\|[\w|]+)?\s*=\s*\{([^}]*)\}/g)) if (outside(m.index ?? 0)) addUi(m[1], m[2], m.index ?? 0);
  }
  // <form action="/api/tasks" method="post">
  for (const m of text.matchAll(/<form\b([^>]*)>/gi)) {
    const a = parseAttrs(m[1]);
    if (a.action && !a.action.startsWith('javascript:')) {
      pf.httpCalls.push({ method: (a.method || 'GET').toUpperCase(), url: a.action, line: idx.line(m.index ?? 0), via: 'form', fromSymbolId: null });
    }
  }
  if (!isVue && !isSvelte) {
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1]?.trim();
    pf.moduleDoc = pf.moduleDoc ?? (title ? collapse(title, 200) : null);
    pf.isMainModule = /^index\.html?$/i.test(basename(path));
  }
  pf.extra = { ...(pf.extra ?? {}), scripts: blocks.map((b) => ({ src: b.attrs.src ?? null, type: b.attrs.type ?? null, line: idx.line(b.tagOffset), inline: !('src' in b.attrs) })) };
  return unit;
}
