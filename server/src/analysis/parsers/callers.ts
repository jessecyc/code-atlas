/**
 * What the post-pass steps need to know about the whole project, and the one idea they share: a fact inside a helper
 * that depends on the helper's own parameters (`fetch(path)` in `api(path)`) belongs to every place that calls it.
 */
import type { ParsedFile, SymbolInfo } from '@codeatlas/shared';
import type { CallMeta, FileLink } from './linkTypes.js';
import type { ResolverContext } from './resolve.js';
import { openPlace, type Place, type Val, type ValueReader } from './values.js';

export interface ProjectFile {
  pf: ParsedFile;
  link: FileLink;
}

export interface CallSite {
  meta: CallMeta;
  file: ProjectFile;
}

export interface Project {
  files: ProjectFile[];
  file(path: string): ProjectFile | undefined;
  context: ResolverContext;
  /** text as written, with `${gaps}` */
  values: ValueReader;
  /** text for people: gaps are written as "…" */
  quotes: ValueReader;
  callersOf(symbolId: string): CallSite[];
  /** project function, method or class an expression names */
  symbolOf(file: FileLink, expr: string, scope: SymbolInfo | null): { file: ProjectFile; symbol: SymbolInfo } | null;
  /** options of the call an object was created with: `axios.create({ baseURL })`, `httpx.Client(base_url=...)` */
  creation(file: FileLink, expr: string, scope: SymbolInfo | null): { options: Val; at: Place } | null;
  /** package an object was created from: its module as imported and the imported name */
  packageOf(file: FileLink, expr: string, scope: SymbolInfo | null): PackageOrigin | null;
}

export interface PackageOrigin {
  /** module as written in the import: "@anthropic-ai/sdk", "google.genai" */
  module: string;
  /** imported name, '*' or '=' for the whole module */
  imported: string;
  /** the expression is the import itself, not an object made from it */
  direct: boolean;
}

/** A value read for one place; `open` while it still depends on a parameter of the function it was read in. */
export interface Reading {
  open: boolean;
}

/** `origin` is the fact as the parser recorded it, also for the callers it was followed to. */
export interface Site<T extends Reading, O> {
  file: ProjectFile;
  scope: SymbolInfo | null;
  origin: O;
  read(at: Place): T;
}

/** A helper that calls a helper that calls a helper; deeper chains are left as gaps. */
const MAX_LEVELS = 4;
const MAX_FOLLOWED = 20_000;

/** Read every open site again for each caller of its function, and again for their callers while it stays open. */
export function followToCallers<T extends Reading, O>(project: Project, sites: Site<T, O>[], found: (call: CallSite, site: Site<T, O>, value: T) => void): void {
  let open = sites.filter((s) => s.scope && s.read(openPlace(s.file.link, s.scope)).open);
  let budget = MAX_FOLLOWED;
  for (let level = 0; level < MAX_LEVELS && open.length; level++) {
    const next: Site<T, O>[] = [];
    for (const site of open) {
      for (const call of project.callersOf(site.scope!.id)) {
        if (call.meta.scope === site.scope || --budget < 0) continue;
        const read = (at: Place): T =>
          site.read({
            file: site.file.link,
            scope: site.scope,
            args: (call.meta.args ?? []).map((val) => ({ val, at })),
            named: call.meta.named ? Object.fromEntries(Object.entries(call.meta.named).map(([name, val]) => [name, { val, at }])) : null,
          });
        const value = read(openPlace(call.file.link, call.meta.scope));
        found(call, site, value);
        if (value.open && call.meta.scope) next.push({ file: call.file, scope: call.meta.scope, origin: site.origin, read });
      }
    }
    open = next;
  }
}
