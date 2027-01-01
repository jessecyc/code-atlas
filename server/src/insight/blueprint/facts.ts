/** What the stored analysis knows about each file, in the form the blueprint needs. */
import type { AnalysisBundle, ArchNode, FactRef, FileLink, SymbolInfo } from '@codeatlas/shared';
import { styleSheetUsers } from '../../analysis/readers/styling.js';

export type Insight = NonNullable<AnalysisBundle['insight']>;

export interface CodeIndex {
  bundle: AnalysisBundle;
  insight: Insight;
  symbols: Map<string, SymbolInfo>;
  /** functions of a file, in the order in which they are written */
  byPath: Map<string, SymbolInfo[]>;
  fileNodes: Map<string, ArchNode>;
  /** the big part (unit) a file belongs to */
  unitOf: (path: string) => string | null;
  /** innermost function around a line */
  functionAt: (path: string, line: number) => SymbolInfo | null;
  /** the name people read: "createTask", "Session.save", "on click (button)", "answer to POST /api/tasks" */
  nameOf: (s: SymbolInfo) => string;
  /** one line of the stored code, '' when it is not kept */
  lineAt: (path: string, line: number) => string;
  /** the first lines of a file: what it says about itself and what it imports */
  headOf: (path: string) => string;
}

const HEAD_LINES = 60;
/** a minified file has everything on one line */
const HEAD_CHARACTERS = 20_000;

const FUNCTION_KINDS = new Set(['function', 'method', 'component', 'route-handler', 'class']);
export const isFunction = (s: SymbolInfo): boolean => FUNCTION_KINDS.has(s.kind);

/** the stored text of a file, or null */
export type ReadFile = (path: string) => string | null;

export function indexCode(bundle: AnalysisBundle, insight: Insight, read: ReadFile): CodeIndex {
  const nodes = new Map(bundle.nodes.map((n) => [n.id, n]));
  const fileNodes = new Map<string, ArchNode>();
  for (const n of bundle.nodes) if (n.level === 'A3' && n.files.length === 1) fileNodes.set(n.files[0], n);
  const byPath = new Map<string, SymbolInfo[]>();
  for (const s of bundle.symbols) (byPath.get(s.path) ?? byPath.set(s.path, []).get(s.path)!).push(s);
  for (const list of byPath.values()) list.sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
  const unitOf = (path: string): string | null => {
    let n = fileNodes.get(path);
    for (let i = 0; n && n.level !== 'A1' && i < 20; i++) n = n.parentId ? nodes.get(n.parentId) : undefined;
    return n?.id ?? null;
  };
  const functionAt = (path: string, line: number): SymbolInfo | null => {
    let best: SymbolInfo | null = null;
    for (const s of byPath.get(path) ?? []) {
      if (s.startLine > line) break;
      if (s.endLine >= line && isFunction(s) && s.kind !== 'class' && (!best || s.endLine - s.startLine <= best.endLine - best.startLine)) best = s;
    }
    return best;
  };
  const symbols = new Map(bundle.symbols.map((s) => [s.id, s]));
  const answers = new Map(insight.doors.filter((d) => d.kind === 'address').flatMap((d) => d.answeredBy.map((a) => [`${a.ref.path}:${a.ref.line}`, d.literal])));
  const nameOf = (s: SymbolInfo): string => {
    const handler = /(?:<(\w+)> )?(\w+) handler/.exec(s.name);
    const address = handler && answers.get(`${s.path}:${s.startLine}`);
    if (address) return `answer to ${address}`;
    if (handler) return `on ${/^on[A-Z]/.test(handler[2]) ? handler[2].slice(2).toLowerCase() : handler[2]}${handler[1] ? ` (${handler[1]})` : ''}`;
    const parent = s.parentId ? symbols.get(s.parentId) : undefined;
    return parent?.kind === 'class' ? `${parent.name}.${s.name}` : s.name;
  };
  const texts = new Map<string, string[]>();
  const lineAt = (path: string, line: number): string => {
    const lines = texts.get(path) ?? texts.set(path, (read(path) ?? '').split('\n')).get(path)!;
    return lines[line - 1] ?? '';
  };
  const headOf = (path: string): string => {
    lineAt(path, 1);
    return texts.get(path)!.slice(0, HEAD_LINES).join('\n').slice(0, HEAD_CHARACTERS);
  };
  return { bundle, insight, symbols, byPath, fileNodes, unitOf, functionAt, nameOf, lineAt, headOf };
}

export const lineOf = (ref: FactRef): number => ref.line ?? 1;

const MAX_NAMES = 12;
const LOADS_STYLES = /\.(?:html?|vue|svelte|astro|ejs|hbs|njk|jinja2?|php|css|scss|less)$/i;

/** Which file uses which, with the functions that are called or the addresses that are asked. */
export function linksOf({ bundle, symbols, fileNodes }: CodeIndex, read: ReadFile): FileLink[] {
  const links = new Map<string, { link: FileLink; counts: Map<string, number> }>();
  const add = (from: string, to: string, kind: FileLink['kind'], name: string | null) => {
    if (from === to || !fileNodes.has(from) || !fileNodes.has(to)) return;
    const key = `${from}\n${to}\n${kind}`;
    const entry = links.get(key) ?? links.set(key, { link: { from, to, kind, names: [] }, counts: new Map() }).get(key)!;
    if (name) entry.counts.set(name, (entry.counts.get(name) ?? 0) + 1);
  };
  for (const s of bundle.symbols) {
    for (const id of s.calls) {
      const target = symbols.get(id);
      if (target) add(s.path, target.path, 'uses', target.name);
    }
  }
  const nodes = new Map(bundle.nodes.map((n) => [n.id, n]));
  const pathOf = (id: string): string | null => symbols.get(id)?.path ?? nodes.get(id)?.files[0] ?? null;
  for (const e of bundle.edges) {
    const [from, to] = [nodes.get(e.source), nodes.get(e.target)];
    if (e.kind === 'http' && e.source.startsWith('sym:')) {
      const [a, b] = [pathOf(e.source), pathOf(e.target)];
      if (a && b) add(a, b, 'asks', e.label);
    } else if (from?.level === 'A3' && to?.level === 'A3' && from.files[0] && to.files[0]) {
      if (e.kind === 'http') add(from.files[0], to.files[0], 'asks', null);
      else if (e.kind === 'imports' || e.kind === 'renders') add(from.files[0], to.files[0], 'uses', null);
    }
  }
  // a page loads its style sheet with a tag, which is no import; code that imports one has its line already
  if ([...fileNodes.keys()].some((p) => p.endsWith('.css'))) {
    const pages = new Map([...fileNodes.keys()].filter((p) => LOADS_STYLES.test(p)).map((p) => [p, read(p) ?? '']));
    for (const [sheet, users] of styleSheetUsers(pages)) for (const user of users) add(user, sheet, 'uses', null);
  }
  return [...links.values()].map(({ link, counts }) => ({
    ...link,
    names: [...counts].sort((a, b) => b[1] - a[1]).slice(0, MAX_NAMES).map(([name]) => name),
  }));
}
