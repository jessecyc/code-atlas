/**
 * Which handlers belong to a real control on the page, and what that control says.
 *
 *  - `h("button", { onclick })` counts when `h` creates the element it is told to (or comes from a package that does).
 *  - `<Button onClick>` counts when Button hands the handler on to a native element, also through other components.
 *    The text then comes from where it is written: inside the component, or from the place that uses it.
 *  - A handler that only runs a property of its component does what the one place that uses the component says.
 */
import type { ParsedUiHandler, SymbolInfo } from '@codeatlas/shared';
import type { Project, ProjectFile } from './callers.js';
import { GAP, USER_EVENTS, emptyLabel, type ComponentInfo, type ControlLabel, type LabelPart } from './controlTypes.js';
import { LabelReader } from './labels.js';
import type { ControlSite } from './linkTypes.js';
import { openPlace } from './values.js';

/** Packages whose function creates the element named by its first argument. */
const ELEMENT_PACKAGE = /^(react|preact|preact\/compat|vue|@vue\/runtime-dom|inferno|inferno-create-element|mithril|hyperscript|snabbdom|redom|@emotion\/react)$/;
/** Component libraries whose controls draw the native element their name says. */
const COMPONENT_PACKAGE = /^(@mui\/(material|lab|joy)|antd|react-bootstrap|@chakra-ui\/react|@mantine\/core|@nextui-org\/react|@heroui\/react|@fluentui\/react(-components)?|semantic-ui-react|@radix-ui\/themes|@headlessui\/react|react-router(-dom)?|next\/link|next)$/;
const LIBRARY_CONTROL: [RegExp, string][] = [
  [/(^|\.)([A-Z]\w*)?Button$|(^|\.)(ActionIcon|Fab|MenuItem)$/, 'button'],
  [/(^|\.)(Nav)?Link$/, 'a'],
  [/(^|\.)(TextField|\w*Input\w*|TextArea|Textarea|Checkbox|Switch|Radio|Slider)$/, 'input'],
  [/(^|\.)(Select|NativeSelect|Autocomplete)$/, 'select'],
  [/(^|\.)Form$/, 'form'],
];
/** Elements a person operates; a handler that reaches one of these and, say, a dialog's Escape key, is named after it. */
const OPERATED = /^(button|a|input|select|textarea|form|summary|label)$/;
const FIELD = /^(input|select|textarea)$/;
const MAX_DEPTH = 6;
/** A component whose property is called by more different controls than this has no name of its own. */
const MAX_NAMES = 3;

interface Found {
  tag: string;
  label: ControlLabel;
}
/** For each component: property -> the functions handed in for it, one per use. */
type Uses = Map<ComponentInfo, Map<string, (string | null)[]>>;

export function settleControls(project: Project): void {
  const labels = new LabelReader(project.values);
  const uses: Uses = new Map();
  for (const file of project.files) {
    const dropped = new Set<ParsedUiHandler>();
    for (const site of file.link.controls) {
      if (site.kind === 'helper' && !isElementHelper(project, file, site)) {
        dropped.add(site.ui);
        continue;
      }
      const found = site.kind === 'component' ? followComponent(project, file, site.target, site.prop, site.label, site.scope, 0) : [{ tag: site.ui.control ?? '', label: labelFor(project, file, site) }];
      if (found.length) name(labels, file, site, found);
    }
    if (dropped.size) file.pf.uiHandlers = file.pf.uiHandlers.filter((u) => !dropped.has(u));
    recordUses(project, file, uses);
  }
  for (const file of project.files) bindProperties(file, uses);
}

function isElementHelper(project: Project, file: ProjectFile, site: ControlSite): boolean {
  const target = project.symbolOf(file.link, site.target, site.scope);
  if (target) return target.file.link.elementHelpers.get(target.symbol) === site.tagIndex;
  const origin = project.packageOf(file.link, site.target, site.scope);
  return !!origin && ELEMENT_PACKAGE.test(origin.module);
}

// ---------------------------------------------------------------------------
// text
// ---------------------------------------------------------------------------

function name(labels: LabelReader, file: ProjectFile, site: ControlSite, found: Found[]): void {
  const { ui } = site;
  ui.intrinsic = true;
  const candidates = first(
    /change|input/i.test(ui.event) ? found.filter((f) => FIELD.test(f.tag)) : [],
    found.filter((f) => OPERATED.test(f.tag)),
    found,
  );
  if (candidates[0].tag) ui.control = candidates[0].tag;
  const at = openPlace(file.link, site.scope);
  const read = candidates.map((f) => ({ label: labels.read(f.label, f.tag, at), line: f.label.line, path: f.label.path })).filter((r) => r.label !== null);
  if (!read[0]?.label || new Set(read.map((r) => r.label?.text)).size > MAX_NAMES) return;
  const options = [...new Set(read.flatMap((r) => r.label?.options ?? [r.label?.text ?? '']))];
  ui.label = options.join(' / ');
  ui.labelFrom = read[0].label.from;
  ui.labelLine = read[0].line;
  if (read[0].path && read[0].path !== file.pf.path) ui.labelPath = read[0].path;
  if (options.length > 1) ui.labelOptions = options;
  if (read.some((r) => r.label?.partial)) ui.labelPartial = true;
}

/** The first list that has something in it. */
function first<T>(...lists: T[][]): T[] {
  return lists.find((l) => l.length) ?? [];
}

/** The label written at a native control, or on the page element that a script finds by its id. */
function labelFor(project: Project, file: ProjectFile, site: ControlSite): ControlLabel {
  const id = /^#([\w-]+)$/.exec(site.target)?.[1];
  if (!id) return site.label;
  for (const page of project.files) {
    const element = page.link.elementsById.get(id);
    if (!element || !(page === file || reaches(project, page, file.pf.path))) continue;
    site.ui.control = element.tag;
    return { ...element.label, path: page.pf.path };
  }
  return site.label;
}

/** The page loads the script, directly or through its imports. */
function reaches(project: Project, page: ProjectFile, path: string): boolean {
  const seen = new Set<string>([page.pf.path]);
  const queue = [page];
  for (let f = queue.shift(); f; f = queue.shift()) {
    for (const i of f.pf.imports) {
      if (!i.resolvedPath || seen.has(i.resolvedPath)) continue;
      if (i.resolvedPath === path) return true;
      seen.add(i.resolvedPath);
      const next = project.file(i.resolvedPath);
      if (next) queue.push(next);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// components
// ---------------------------------------------------------------------------

function componentOf(project: Project, file: ProjectFile, tag: string, scope: SymbolInfo | null): { file: ProjectFile; info: ComponentInfo } | null {
  const target = project.symbolOf(file.link, tag, scope);
  if (target) {
    const info = target.file.link.components.get(target.symbol.name);
    return info ? { file: target.file, info } : null;
  }
  // a .vue / .svelte file is one component, imported under any name
  const binding = file.link.bindings.get(tag);
  const imported = binding?.resolvedPath ? project.file(binding.resolvedPath) : undefined;
  const info = imported?.link.components.get('default') ?? file.link.components.get(tag);
  return info ? { file: imported ?? file, info } : null;
}

/** Native elements that get the handler given to a component as `prop`, with the text they show at this use. */
function followComponent(project: Project, file: ProjectFile, tag: string, prop: string, given: ControlLabel, scope: SymbolInfo | null, depth: number): Found[] {
  if (depth > MAX_DEPTH) return [];
  const component = componentOf(project, file, tag, scope);
  if (!component) return libraryControl(project, file, tag, given, scope);
  const { info } = component;
  const out: Found[] = [];
  for (const el of info.elements) {
    const isEvent = USER_EVENTS.has(prop.replace(/^on/, '').toLowerCase());
    const passedOn = el.rest && !info.named.includes(prop) && (!el.native || isEvent);
    const handlers = Object.keys(el.handlers).filter((h) => el.handlers[h].includes(prop));
    if (passedOn) handlers.push(prop);
    if (!handlers.length) continue;
    const label = fillIn(el.label, given, info, el.rest, component.file.pf.path);
    if (el.native) out.push({ tag: el.tag, label });
    else for (const h of handlers) out.push(...followComponent(project, component.file, el.tag, h, label, null, depth + 1));
  }
  return out;
}

function libraryControl(project: Project, file: ProjectFile, tag: string, label: ControlLabel, scope: SymbolInfo | null): Found[] {
  const origin = project.packageOf(file.link, tag, scope);
  if (!origin || !COMPONENT_PACKAGE.test(origin.module)) return [];
  const component = origin.imported === 'default' || origin.imported === '=' ? tag : origin.imported === '*' ? tag.split('.').slice(1).join('.') : `${origin.imported}${tag.includes('.') ? tag.slice(tag.indexOf('.')) : ''}`;
  const native = LIBRARY_CONTROL.find(([re]) => re.test(component))?.[1];
  return native ? [{ tag: native, label }] : [];
}

/** The label of an element inside a component, with the properties of the component replaced by what this use gives. */
function fillIn(inner: ControlLabel, given: ControlLabel, info: ComponentInfo, rest: boolean, innerPath: string): ControlLabel {
  const valueOf = (prop: string): LabelPart[] => (prop === 'children' ? given.children : given.attrs[prop] ?? []);
  const fill = (parts: LabelPart[]): LabelPart[] => parts.flatMap((p) => ('prop' in p ? orGap(valueOf(p.prop), p.prop) : [p]));
  const ownText = inner.children.some((p) => 'text' in p && p.text.trim());
  const out = emptyLabel(ownText ? inner.line : given.line);
  const path = ownText ? (inner.path ?? innerPath) : given.path;
  if (path) out.path = path;
  out.children = fill(inner.children);
  for (const [attr, parts] of Object.entries(inner.attrs)) out.attrs[attr] = fill(parts);
  out.around = inner.around.length ? fill(inner.around) : given.around;
  if (!rest) return out;
  for (const [attr, parts] of Object.entries(given.attrs)) if (!info.named.includes(attr)) out.attrs[attr] = parts;
  if (!out.children.length && !info.named.includes('children')) out.children = given.children;
  return out;
}

/** A text property that is not given stays out; what it would be otherwise is not written at this use. */
function orGap(parts: LabelPart[], prop: string): LabelPart[] {
  return parts.length || prop === 'children' ? parts : [GAP];
}

// ---------------------------------------------------------------------------
// handlers that are only a property of the component
// ---------------------------------------------------------------------------

function recordUses(project: Project, file: ProjectFile, uses: Uses): void {
  for (const use of file.link.componentUses) {
    const component = componentOf(project, file, use.component, use.scope);
    if (!component) continue;
    const byProp = uses.get(component.info) ?? new Map<string, (string | null)[]>();
    uses.set(component.info, byProp);
    for (const [prop, value] of Object.entries(use.given)) {
      const symbolId = value.ui ? value.ui.handlerSymbolId : project.symbolOf(file.link, value.expr ?? '', use.scope)?.symbol.id ?? null;
      byProp.set(prop, [...(byProp.get(prop) ?? []), symbolId]);
    }
  }
}

/** `onRetry()` inside a component runs the function that its only user hands in. */
function bindProperties(file: ProjectFile, uses: Uses): void {
  for (const info of file.link.components.values()) {
    const given = uses.get(info);
    if (!given) continue;
    const only = (prop: string): string | null => {
      const functions = given.get(prop) ?? [];
      return functions.length === 1 ? functions[0] : null;
    };
    for (const ui of file.pf.uiHandlers) {
      if (ui.componentName === info.name && ui.fromProp && !ui.handlerSymbolId) ui.handlerSymbolId = only(ui.fromProp);
    }
    for (const { call, scope } of file.link.calls) {
      if (call.resolvedSymbolId || !scope || !belongsTo(file, scope, info.name)) continue;
      const [, all, prop] = /^((?:this\.)?props\.)?([\w$]+)$/.exec(call.callee) ?? [];
      const target = prop && (all || info.named.includes(prop)) ? only(prop) : null;
      if (target && target !== scope.id) call.handedInSymbolId = target;
    }
  }
}

function belongsTo(file: ProjectFile, scope: SymbolInfo, component: string): boolean {
  for (let s: SymbolInfo | undefined = scope; s; s = file.pf.symbols.find((x) => x.id === s?.parentId)) if (s.name === component) return true;
  return false;
}
