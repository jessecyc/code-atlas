/**
 * HTML pages and single-file components (.vue, .svelte):
 *  - inline <script> blocks are parsed by the JS/TS extractor on a masked copy of the
 *    file (everything outside the script replaced by spaces) so line numbers stay exact;
 *  - <script src> becomes an import (classic scripts share globals with the page);
 *  - inline event attributes (onclick="addTask()"), Vue `@click` / `v-on:`, Svelte `on:`
 *    become UI handlers; <form action method> becomes an HTTP call ("form").
 */
import ts from 'typescript';
import type { ParsedImport, ParsedUiHandler } from '@codeatlas/shared';
import { HTML_TAGS, LineIndex, PARSER, basename, collapse } from './common.js';
import { GAP, type ComponentInfo, type ControlLabel } from './controlTypes.js';
import type { ParseUnit } from './linkTypes.js';
import { allElements, attrOf, calledFunction, labelOf, parseMarkup, type MarkupElement } from './markup.js';
import { resolveJsSpecifier, type ResolverContext } from './resolve.js';
import { TEMPLATE_FOLDER } from './templates.js';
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

/** The parts of a text between the given ranges. */
function outsideOf(ranges: [number, number][], length: number): [number, number][] {
  const starts = [0, ...ranges.map((r) => r[1])];
  return starts.map((s, i) => [s, ranges[i]?.[0] ?? length]);
}

/** Controls written in markup: plain pages (`onclick="..."`), Vue (`@click`) and Svelte (`on:click`, `onclick={...}`). */
class TemplateControls {
  private readonly component: string | null;

  constructor(
    private readonly x: JsExtractor,
    private readonly root: MarkupElement,
    private readonly lines: LineIndex,
    private readonly kind: 'page' | 'vue' | 'svelte',
  ) {
    this.component = kind === 'page' ? null : basename(x.path).replace(/\.[^.]+$/, '');
  }

  record(): void {
    const info: ComponentInfo = { name: 'default', named: [], elements: [] };
    const top = this.kind === 'vue' ? [...allElements(this.root)].find((e) => e.tag === 'template') : undefined;
    for (const el of allElements(this.root)) {
      const label = labelOf(el, this.lines.line(el.offset), this.root, (e) => (/^\w+$/.test(e) ? { prop: e } : GAP));
      const id = attrOf(el, 'id');
      if (id && this.kind === 'page') this.x.link.elementsById.set(id, { tag: el.tag.toLowerCase(), label });
      const handlers = this.handlersOf(el);
      for (const h of handlers) if (h.code) this.add(el, h, label);
      this.form(el, label, handlers.length > 0);
      if (this.kind !== 'page') this.componentElement(info, el, handlers, label, el.parent === top);
    }
    if (info.elements.length) this.x.link.components.set('default', info);
  }

  private handlersOf(el: MarkupElement): { event: string; code: string; offset: number }[] {
    const name = this.kind === 'page' ? /^on([a-z]+)$/i : this.kind === 'vue' ? /^(?:@|v-on:)([\w-]+)/ : /^on:?([a-z][\w-]*)/;
    return el.attrs.flatMap((a) => {
      const event = name.exec(a.name)?.[1];
      return event ? [{ event: this.kind === 'page' ? event.toLowerCase() : event, code: a.value, offset: a.offset }] : [];
    });
  }

  private add(el: MarkupElement, h: { event: string; code: string; offset: number }, label: ControlLabel): void {
    const { link, pf } = this.x;
    // Vue/Svelte: <TaskItem @remove="..."> / <task-item @remove> are components; plain HTML pages only have DOM elements
    const intrinsic = this.kind === 'page' || (HTML_TAGS.has(el.tag.toLowerCase()) && !/[A-Z]/.test(el.tag));
    const id = attrOf(el, 'id');
    const ui: ParsedUiHandler = {
      event: h.event,
      element: id ? `#${id}` : `<${el.tag}>`,
      handlerSymbolId: null,
      handlerText: collapse(h.code, 80),
      line: this.lines.line(h.offset),
      label: null,
      intrinsic,
      ...(intrinsic ? { control: el.tag.toLowerCase() } : {}),
      componentName: this.component,
      // `@click="open = true"` / `count++`: local state only
      significant: h.code.includes('(') || !/^\s*!?[\w$.[\]'"]+\s*(?:=(?!=)|\+\+|--|\+=|-=)/.test(h.code),
    };
    pf.uiHandlers.push(ui);
    const target = intrinsic ? el.tag.toLowerCase() : el.tag.replace(/(?:^|-)(\w)/g, (_, c: string) => c.toUpperCase());
    link.controls.push({ ui, kind: intrinsic ? 'native' : 'component', target, tagIndex: 0, prop: h.event, label, scope: null });
    const callee = calledFunction(h.code);
    if (!callee) return;
    const local = this.x.byQName.get(callee) ?? this.x.byQName.get(`methods.${callee}`);
    if (local) ui.handlerSymbolId = local.id;
    else link.pendingRefs.push({ target: ui as unknown as Record<string, unknown>, field: 'handlerSymbolId', expr: callee, scope: null });
  }

  /** `<form action="/api/tasks" method="post">` sends a request itself. */
  private form(el: MarkupElement, label: ControlLabel, hasHandler: boolean): void {
    if (el.tag.toLowerCase() !== 'form' || (hasHandler && !attrOf(el, 'action'))) return;
    const action = attrOf(el, 'action')?.trim() ?? '';
    const method = (attrOf(el, 'method') || 'GET').toUpperCase();
    if (/^(javascript|vbscript|data):/i.test(action)) return; // runs or shows something here, sends nothing
    const line = this.lines.line(el.offset);
    const named = /^\{\{-?\s*url_for\(\s*['"]([\w.]+)['"]|^\{%-?\s*url\s+['"]([\w:-]+)['"]/.exec(action);
    const written = action.replace(/\{\{[^}]*\}\}|<%[^%]*%>/g, '{id}');
    if (named || !action || action === '#') {
      // without an address the browser sends a form to the page it stands on; only a server page takes that
      if (!named && (method === 'GET' || !TEMPLATE_FOLDER.test(this.x.path))) return;
      this.x.link.forms.push({ method, endpoint: named ? (named[1] ?? named[2]) : null, line });
    } else if (/^\{id\}|\{%/.test(written)) this.x.pf.httpCalls.push({ method, url: null, line, via: 'form', fromSymbolId: null });
    else this.x.pf.httpCalls.push({ method, url: written, line, via: 'form', fromSymbolId: null });
    if (hasHandler) return;
    const ui: ParsedUiHandler = { event: 'submit', element: '<form>', control: 'form', handlerSymbolId: null, handlerText: '', line, label: null, intrinsic: true, componentName: this.component, significant: true, bodyRange: { startLine: line, endLine: line } };
    this.x.pf.uiHandlers.push(ui);
    this.x.link.controls.push({ ui, kind: 'native', target: 'form', tagIndex: 0, prop: '', label, scope: null });
  }

  /** What this component does with the handlers it is given: passes them to an element, or sends its own event. */
  private componentElement(info: ComponentInfo, el: MarkupElement, handlers: { event: string; code: string }[], label: ControlLabel, isTop: boolean): void {
    const rest = this.kind === 'vue' ? isTop || el.attrs.some((a) => a.name === 'v-bind' && a.value === '$attrs') : el.attrs.some((a) => /^\.\.\.(\$\$restProps|\$\$props|rest|props)$/.test(a.name));
    const sent: Record<string, string[]> = {};
    for (const h of handlers) {
      const event = /(?:\$?emit|dispatch)\(\s*['"]([\w:-]+)['"]/.exec(h.code)?.[1];
      const passedOn = this.kind === 'svelte' ? (h.code ? /^\w+$/.exec(h.code)?.[0] : h.event) : undefined;
      if (event ?? passedOn) sent[h.event] = [(event ?? passedOn) as string];
    }
    const native = HTML_TAGS.has(el.tag);
    if ((rest && el.tag !== 'template') || Object.keys(sent).length) info.elements.push({ tag: el.tag, native, handlers: sent, rest, label });
  }
}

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
  for (const m of masked.matchAll(/\{%-?\s*(?:extends|include|import|from)\s+['"]([^'"]+)['"]/g)) link.templates.push({ name: m[1], line: idx.line(m.index), scope: null, part: true });
  const template = new TemplateControls(x, parseMarkup(mask(text, outsideOf(blocks.map((b) => [b.start, b.end]), text.length))), idx, isVue ? 'vue' : isSvelte ? 'svelte' : 'page');
  template.record();
  if (!isVue && !isSvelte) {
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1]?.trim();
    pf.moduleDoc = pf.moduleDoc ?? (title ? collapse(title, 200) : null);
    pf.isMainModule = /^index\.html?$/i.test(basename(path));
  }
  pf.extra = { ...(pf.extra ?? {}), scripts: blocks.map((b) => ({ src: b.attrs.src ?? null, type: b.attrs.type ?? null, line: idx.line(b.tagOffset), inline: !('src' in b.attrs) })) };
  return unit;
}
